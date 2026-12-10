/**
 * Pixel SDK 核心门面层（对标 pixel-tracker/src/index.js 的统一 init / track / consent API，
 * 同时提供面向电商结账漏斗的语义化快捷方法）。
 */
import type {
  ConsentState,
  FlatShopIntegrations,
  InitPixelsOptions,
  MoneyInput,
  PixelDispatchEvent,
  PixelEventName,
  PixelEventParams,
  PixelProvider,
  RawLineItem,
  TrackOptions,
} from './types.js'
import {
  configurePixelSdk,
  getPixelSdkConfig,
  readContext,
  setContextProvider,
  setShopId,
} from './core/config.js'
import { claimPixelFire, pixelDedupeScopeId } from './core/dedupe.js'
import {
  dispatch,
  getConsent,
  setConsent,
  useProviders,
} from './core/dispatcher.js'
import { isBrowser, sleep, storageSet } from './core/env.js'
import { parseShopIntegrations } from './core/integrations.js'
import { installPixelLogFlushListeners, setAttributionReader } from './core/log.js'
import { pixelLogProps, resolveSearchQuery, roundMoney } from './core/normalize.js'
import { createProvidersFromIntegrations, readNewsBreakAttribution } from './providers/index.js'

/** 事件别名映射（兼容 pixel-tracker 与原有 pixel-sdk 命名）。 */
const EVENT_ALIAS_MAP: Record<string, string> = {
  pageview: 'page_view',
  initiate_checkout: 'begin_checkout',
  view_content: 'product_view',
}

/** 规范化事件名 → pixels/log 的 funnelEvent 映射。 */
function toFunnelEvent(canonicalName: string): string {
  if (canonicalName === 'place_an_order') return 'other'
  return canonicalName
}

function normalizeEventName(name: PixelEventName): string {
  const key = String(name).trim()
  return EVENT_ALIAS_MAP[key] ?? key
}

function resolveCheckoutId(explicit?: string): string {
  const fromArg = String(explicit ?? '').trim()
  if (fromArg) return fromArg
  return String(readContext().checkoutId ?? '').trim()
}

function resolveEventId(canonicalName: string, explicit?: string, checkoutId?: string): string {
  if (explicit?.trim()) return explicit.trim()
  if (canonicalName === 'purchase' && checkoutId?.trim()) return checkoutId.trim()
  return pixelDedupeScopeId() || String(checkoutId ?? '').trim()
}

let pageViewTracked = false

export function resetPageViewTracked(): void {
  pageViewTracked = false
}

/**
 * 初始化像素 SDK。
 *
 * 支持两种模式（也可组合使用）：
 * 1. pixel-tracker 风格：传入 `providers: [facebook({...}), tiktok({...})]`
 * 2. 店铺集成配置风格：传入 `integrations: shop.intergrations`，自动装配已配置的内置平台
 */
export async function initPixels(options: InitPixelsOptions = {}): Promise<void> {
  if (!isBrowser()) return

  if (options.sdk) configurePixelSdk(options.sdk)
  if (options.shopId !== undefined) setShopId(options.shopId)
  if (options.contextProvider) setContextProvider(options.contextProvider)

  setAttributionReader(readNewsBreakAttribution)
  installPixelLogFlushListeners()

  const list: PixelProvider[] = []

  if (options.integrations !== undefined) {
    const parsed = parseShopIntegrations(options.integrations)
    if (parsed) {
      list.push(...createProvidersFromIntegrations(parsed))
    } else if (!options.providers?.length) {
      console.warn('[pixel-sdk] 跳过像素初始化：integrations 为空或解析失败', {
        rawType: typeof options.integrations,
      })
      return
    }
  }

  if (options.providers?.length) {
    for (const p of options.providers) {
      if (p) list.push(p)
    }
  }

  // integrations 模式默认空闲懒加载，手动 providers 模式默认立即初始化
  const lazy = options.lazy ?? (options.integrations !== undefined && !options.providers?.length)

  useProviders(list, {
    consent: options.consent ?? 'granted',
    lazy,
    force: options.force ?? false,
  })
}

/** 统一事件上报入口（对标 pixel-tracker 的 track(name, params, opts)）。 */
export async function track(
  name: PixelEventName,
  params: PixelEventParams = {},
  options: TrackOptions = {},
): Promise<boolean> {
  if (!isBrowser()) return false

  const canonical = normalizeEventName(name)
  const checkoutId = resolveCheckoutId(options.checkoutId)
  const orderId =
    String(options.orderId ?? params.orderId ?? params.order_id ?? '').trim() || undefined
  const eventId = resolveEventId(canonical, options.eventId, checkoutId)
  const pageType =
    options.pageType ?? (canonical === 'purchase' ? 'order_details' : 'checkout')

  const event: PixelDispatchEvent = {
    name: canonical,
    funnelEvent: toFunnelEvent(canonical),
    eventId,
    checkoutId,
    orderId,
    pageType,
    params,
    logProps:
      canonical === 'page_view'
        ? {}
        : pixelLogProps({
            value: params.value,
            currency: params.currency || 'USD',
            subtotal: params.subtotal,
            shipping: params.shipping,
            tax: params.tax,
            payment_type: params.paymentType,
            search_string: resolveSearchQuery(params) || undefined,
            items: params.items,
          }),
    skipPlatforms: options.skipPlatforms?.length ? new Set(options.skipPlatforms) : undefined,
    ts: Date.now(),
  }

  return dispatch(event)
}

/** 更新隐私同意状态（granted / pending / denied）。 */
export function consent(state: ConsentState): Promise<void> {
  return setConsent(state)
}

export { getConsent }

/* ---------- 语义化电商漏斗事件快捷方法 ---------- */

/** 不含跨会话去重的原始 PageView 上报（保留进程内单次防抖，供 bootstrap 调用）。 */
export async function trackPageViewRaw(
  params: { checkoutId?: string; pageType?: string } = {},
): Promise<void> {
  if (!isBrowser() || pageViewTracked) return
  pageViewTracked = true
  await track('page_view', {}, { checkoutId: params.checkoutId, pageType: params.pageType })
}

/** PageView 上报（带 session 级去重，重复调用安全）。 */
export async function trackPageView(
  params: { checkoutId?: string; pageType?: string } = {},
): Promise<void> {
  if (!isBrowser()) return
  if (!pixelDedupeScopeId()) return
  if (!claimPixelFire('pageView')) return
  await trackPageViewRaw(params)
}

export async function trackInitiateCheckout(params: {
  value: MoneyInput
  currency?: string
  items?: RawLineItem[]
  checkoutId?: string
  pageType?: string
}): Promise<void> {
  await track(
    'begin_checkout',
    {
      value: roundMoney(params.value),
      currency: params.currency || 'USD',
      items: params.items ?? [],
    },
    { checkoutId: params.checkoutId, pageType: params.pageType },
  )
}

export async function trackViewContent(params: {
  value: MoneyInput
  currency?: string
  productId?: string
  productName?: string
  items?: RawLineItem[]
  checkoutId?: string
  pageType?: string
}): Promise<void> {
  await track(
    'product_view',
    {
      value: roundMoney(params.value),
      currency: params.currency || 'USD',
      productId: params.productId,
      productName: params.productName,
      items: params.items,
    },
    { checkoutId: params.checkoutId, pageType: params.pageType },
  )
}

export async function trackAddToCart(params: {
  value: MoneyInput
  currency?: string
  productId?: string
  productName?: string
  items?: RawLineItem[]
  checkoutId?: string
  pageType?: string
  skipPlatforms?: string[]
}): Promise<void> {
  await track(
    'add_to_cart',
    {
      value: roundMoney(params.value),
      currency: params.currency || 'USD',
      productId: params.productId,
      productName: params.productName,
      items: params.items,
    },
    {
      checkoutId: params.checkoutId,
      pageType: params.pageType,
      skipPlatforms: params.skipPlatforms,
    },
  )
}

export async function trackSearch(params: {
  query?: string
  search_string?: string
  currency?: string
  items?: RawLineItem[]
  checkoutId?: string
  pageType?: string
  skipPlatforms?: string[]
}): Promise<void> {
  const keyword = resolveSearchQuery(params)
  await track(
    'search',
    {
      value: 0,
      currency: params.currency || 'USD',
      query: keyword,
      search_string: keyword,
      items: params.items,
    },
    {
      checkoutId: params.checkoutId,
      pageType: params.pageType,
      skipPlatforms: params.skipPlatforms,
    },
  )
}

export async function trackAddPaymentInfo(params: {
  value: MoneyInput
  currency?: string
  paymentType?: string
  email?: string
  phone?: string
  items?: RawLineItem[]
  checkoutId?: string
  pageType?: string
}): Promise<void> {
  await track(
    'add_payment_info',
    {
      value: roundMoney(params.value),
      currency: params.currency || 'USD',
      paymentType: params.paymentType,
      email: params.email,
      phone: params.phone,
      items: params.items,
    },
    { checkoutId: params.checkoutId, pageType: params.pageType },
  )
}

export async function trackPlaceAnOrder(params: {
  value: MoneyInput
  currency?: string
  items?: RawLineItem[]
  checkoutId?: string
  pageType?: string
}): Promise<void> {
  await track(
    'place_an_order',
    {
      value: roundMoney(params.value),
      currency: params.currency || 'USD',
      items: params.items ?? [],
    },
    { checkoutId: params.checkoutId, pageType: params.pageType },
  )
}

export interface TrackPurchaseParams {
  orderId: string
  email?: string
  phone?: string
  countryCode?: string
  value: MoneyInput
  subtotal?: MoneyInput
  currency?: string
  productName?: string
  shipping?: MoneyInput
  tax?: MoneyInput
  externalId?: string
  lineItems?: RawLineItem[]
}

/**
 * 多平台 Purchase 派发。
 * @param skipPlatforms 已由后端上报、需要前端跳过的平台名数组
 * @param params 订单数据
 * @param checkoutId 去重键（同时作为各平台 event_id / transaction_id）
 */
export async function trackPurchase(
  skipPlatforms: string[],
  params: TrackPurchaseParams,
  checkoutId: string,
): Promise<void> {
  if (!isBrowser()) return

  const value = roundMoney(params.value)
  if (value <= 0 || !params.currency) {
    if (value <= 0) {
      console.warn('[pixel-sdk] purchase value should be > 0')
    }
  }

  const fired = await track(
    'purchase',
    {
      orderId: params.orderId,
      email: params.email,
      phone: params.phone,
      countryCode: params.countryCode,
      value,
      subtotal: params.subtotal != null ? roundMoney(params.subtotal) : undefined,
      currency: params.currency || 'USD',
      productName: params.productName,
      shipping: roundMoney(params.shipping ?? 0),
      tax: roundMoney(params.tax ?? 0),
      externalId: params.externalId,
      items: params.lineItems,
    },
    {
      checkoutId,
      orderId: params.orderId,
      eventId: checkoutId,
      pageType: 'order_details',
      skipPlatforms,
    },
  )

  const settleMs = getPixelSdkConfig().purchaseSettleMs
  if (fired && settleMs > 0) {
    await sleep(settleMs)
  }
}

type LooseRecord = Record<string, any>

/** 从订单响应中兜底读取 email/phone/countryCode 后上报 Purchase，并写入兼容去重键。 */
export async function trackPurchaseComplete(
  skipPlatforms: string[],
  checkoutId: string,
  responseData?: LooseRecord,
  orderDetails?: LooseRecord,
): Promise<void> {
  const trackingId = String(checkoutId ?? '').trim()
  if (!trackingId) return

  const ctx = readContext()
  const purchaseOrderId = String(
    responseData?.orderId ??
      orderDetails?.orderId ??
      orderDetails?.orderStats?.mainOrderId ??
      responseData?.orderDetails?.orderId ??
      responseData?.orderDetails?.orderStats?.mainOrderId ??
      checkoutId,
  )
  const purchaseEmail: string =
    orderDetails?.shippingAddress?.email ||
    orderDetails?.email ||
    responseData?.email ||
    responseData?.checkout?.email ||
    responseData?.checkout?.shippingAddress?.email ||
    responseData?.shippingAddress?.email ||
    ctx.contact?.email ||
    ''
  const purchasePhone: string =
    orderDetails?.shippingAddress?.phone ||
    orderDetails?.phone ||
    responseData?.checkout?.shippingAddress?.phone ||
    responseData?.shippingAddress?.phone ||
    ctx.contact?.phone ||
    ''
  const purchaseCountryCode: string =
    orderDetails?.shippingAddress?.countryCode ||
    responseData?.checkout?.shippingAddress?.countryCode ||
    responseData?.shippingAddress?.countryCode ||
    ctx.delivery?.country ||
    ''

  await trackPurchase(
    skipPlatforms,
    {
      orderId: purchaseOrderId,
      email: purchaseEmail,
      phone: purchasePhone,
      countryCode: purchaseCountryCode,
      value: orderDetails?.total || responseData?.costs?.total || 0,
      subtotal:
        orderDetails?.subtotal ??
        orderDetails?.orderSummary?.subtotal ??
        responseData?.costs?.subtotal,
      currency: orderDetails?.currency || responseData?.costs?.currency || 'USD',
      productName: responseData?.costs?.productDiscounts?.[0]?.product?.title || 'Product',
      shipping: orderDetails?.shipping || 0,
      tax: orderDetails?.tax || 0,
      lineItems: responseData?.costs?.productDiscounts || [],
    },
    checkoutId,
  )

  storageSet(typeof localStorage !== 'undefined' ? localStorage : null, 'pixel_tracking_id', trackingId)
}

/** 按店铺后端回传开关决定跳过哪些平台，再触发 Purchase 上报。 */
export async function reportPurchasePixel(
  checkoutId: string,
  responseData?: LooseRecord,
  orderDetails?: LooseRecord,
): Promise<void> {
  try {
    const integrations: FlatShopIntegrations =
      parseShopIntegrations(readContext().integrations) ?? {}
    const extra = responseData?.checkout?.extra ?? {}
    const isNbCid = Boolean(extra.nb_cid || extra.newsbreak_cid)
    const isEpik = Boolean(extra.epik)
    const isSandbox = Boolean(extra.sandbox)

    const enableNbPostback = Boolean(integrations.isEnableNBConversionAPI)
    const enablePinterestBackend = Boolean(integrations.isEnablePinterestBackendConversion)

    const canReportWithBackendSkips =
      (!isNbCid || (enableNbPostback && isNbCid)) && (!isEpik || enablePinterestBackend)

    if (canReportWithBackendSkips) {
      const skipPlatforms: string[] = [
        ...(integrations.isEnableBigoBackendReport ? ['bigo'] : []),
        ...(integrations.isEnableSmartNewsBackendConversion ? ['smartnews'] : []),
        ...(integrations.isEnableMediaGoBackendConversion ? ['mediago'] : []),
        ...(integrations.isEnableSnapchatBackendReport ? ['snapchat'] : []),
      ]
      await trackPurchaseComplete(skipPlatforms, checkoutId, responseData, orderDetails)
    } else if ((isNbCid || isEpik) && !isSandbox) {
      // NewsBreak / Pinterest 广告流量且未开启对应后端回传时，走前端全量上报
      await trackPurchaseComplete([], checkoutId, responseData, orderDetails)
    }
  } catch (error) {
    console.warn('[pixel-sdk] reportPurchasePixel failed, falling back to all platforms:', error)
    await trackPurchaseComplete([], checkoutId, responseData, orderDetails)
  }
}
