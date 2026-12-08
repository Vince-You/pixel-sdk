/**
 * 业务封装层：结账漏斗 + 订单 Purchase 上报。
 *
 * 与 Checkout-v2 的 lib/pixel/bootstrap.ts 行为保持一致，但完全无框架/store 依赖：
 * - 平台无关：不再直接引用任何具体广告平台，全由核心分发器统一调度
 * - 上下文全部来自 contextProvider 或函数入参
 */
import type { PurchaseOrderLike } from './types.js'
import { readContext } from './core/config.js'
import { claimPixelFire, pixelDedupeScopeId } from './core/dedupe.js'
import { isBrowser } from './core/env.js'
import { parseShopIntegrations } from './core/integrations.js'
import { roundMoney } from './core/normalize.js'
import {
  initPixels,
  reportPurchasePixel,
  trackAddPaymentInfo,
  trackInitiateCheckout,
  trackPageViewRaw,
  trackPlaceAnOrder,
  trackViewContent,
} from './sdk.js'

type LooseRecord = Record<string, any>

function resolveCheckoutId(fallback?: string): string {
  return String(fallback || readContext().checkoutId || '').trim()
}

function buildPurchasePayload(overrides?: {
  orderId?: string
  responseData?: LooseRecord
  orderDetails?: LooseRecord
}): { responseData: LooseRecord; orderDetails: LooseRecord } {
  const ctx = readContext()
  const costs = ctx.costs || {}
  const items = ctx.cartItems || []
  const contact = ctx.contact || {}
  const delivery = ctx.delivery || {}
  const extra = ctx.extra || {}

  const responseData: LooseRecord = {
    checkout: {
      extra,
      email: contact.email,
      shippingAddress: {
        email: contact.email,
        phone: contact.phone,
        countryCode: delivery.country,
      },
    },
    costs: {
      total: costs.total,
      subtotal: costs.subtotal,
      currency: costs.currencyCode,
      productDiscounts: items,
    },
    email: contact.email,
    orderId: overrides?.orderId || ctx.orderId,
    ...(overrides?.responseData ?? {}),
  }

  const orderDetails: LooseRecord = {
    orderId: overrides?.orderId || ctx.orderId,
    total: costs.total,
    subtotal: costs.subtotal,
    currency: costs.currencyCode,
    shipping: costs.shipping,
    tax: 0,
    email: contact.email,
    phone: contact.phone,
    shippingAddress: {
      email: contact.email,
      phone: contact.phone,
      countryCode: delivery.country,
    },
    ...(overrides?.orderDetails ?? {}),
  }

  return { responseData, orderDetails }
}

/**
 * 从 upsell / 订单详情同构响应构建 Purchase 上报数据。
 * 商品行：allLineItems；金额：costs；去重键：checkoutId。
 */
export function buildPurchasePayloadFromOrderLike(payload: PurchaseOrderLike): {
  checkoutId: string
  orderId: string
  responseData: LooseRecord
  orderDetails: LooseRecord
} {
  const costs = payload.costs ?? {}
  const contact = payload.contact ?? {}
  const shippingAddress = payload.shippingAddress ?? {}
  const lineItems = Array.isArray(payload.allLineItems) ? payload.allLineItems : []
  const email = String(contact.email ?? shippingAddress.email ?? '').trim()
  const phone = String(contact.phone ?? shippingAddress.phone ?? '').trim()
  const countryCode = String(shippingAddress.countryCode ?? shippingAddress.country ?? '').trim()
  const currency = String(costs.currencyCode ?? payload.currencyCode ?? 'USD').trim() || 'USD'
  const orderId = String(payload.orderId ?? '').trim()
  const total = roundMoney(costs.total ?? 0)
  const subtotal = roundMoney(costs.subtotal ?? total)
  const shipping = roundMoney(costs.shipping ?? 0)
  const tax = roundMoney(costs.tax ?? 0)

  const responseData: LooseRecord = {
    orderId,
    shop: payload.shop ?? undefined,
    contact,
    shippingAddress,
    costs: {
      total,
      subtotal,
      currency,
      shipping,
      tax,
      productDiscounts: lineItems,
    },
    email,
    checkout: {
      extra: readContext().extra,
      email,
      shippingAddress: { ...shippingAddress, email, phone, countryCode },
    },
  }

  const orderDetails: LooseRecord = {
    orderId,
    total,
    subtotal,
    currency,
    shipping,
    tax,
    email,
    phone,
    shippingAddress: { ...shippingAddress, email, phone, countryCode },
  }

  return {
    checkoutId: String(payload.checkoutId ?? '').trim(),
    orderId,
    responseData,
    orderDetails,
  }
}

/** 初始化像素 + 每个会话报一次结账漏斗事件（PageView / InitiateCheckout / ViewContent）。 */
export async function bootstrapCheckoutPixels(options?: {
  force?: boolean
  integrations?: unknown
}): Promise<void> {
  if (!isBrowser()) return

  const integrations = options?.integrations ?? readContext().integrations
  const flat = parseShopIntegrations(integrations)
  if (!flat) return
  if (!pixelDedupeScopeId()) return

  try {
    await initPixels({ integrations, force: options?.force })

    const checkoutId = resolveCheckoutId()

    if (claimPixelFire('pageView')) {
      await trackPageViewRaw({ checkoutId })
    }

    const ctx = readContext()
    const costs = ctx.costs || {}
    const items = ctx.cartItems || []
    const value = roundMoney(costs.total || 0)
    const currency = costs.currencyCode || 'USD'

    if (claimPixelFire('initiateCheckout')) {
      await trackInitiateCheckout({ value, currency, items, checkoutId })
    }
    if (claimPixelFire('viewContent')) {
      await trackViewContent({
        value,
        currency,
        productId: items[0]?.product?.id != null ? String(items[0].product.id) : undefined,
        productName: items[0]?.product?.title || items[0]?.title,
        items,
        checkoutId,
      })
    }
  } catch (error) {
    console.warn('[pixel-sdk] checkout bootstrap failed:', error)
  }
}

/** 只初始化像素（upsell / thanks 页面使用），不触发结账漏斗事件。 */
export async function ensurePixelsInitialized(options?: {
  force?: boolean
  integrations?: unknown
}): Promise<void> {
  if (!isBrowser()) return
  const integrations = options?.integrations ?? readContext().integrations
  if (!integrations) return
  await initPixels({ integrations, force: options?.force })
}

/** 每个会话报一次 AddPaymentInfo。 */
export function trackAddPaymentInfoOnce(paymentType?: string): void {
  if (!isBrowser() || !pixelDedupeScopeId()) return
  void (async () => {
    try {
      const ctx = readContext()
      const costs = ctx.costs || {}
      const contact = ctx.contact || {}
      if (!claimPixelFire('addPaymentInfo')) return
      await trackAddPaymentInfo({
        value: costs.total || 0,
        currency: costs.currencyCode || 'USD',
        paymentType: paymentType || ctx.paymentMethod || 'paypal',
        email: contact.email || '',
        phone: contact.phone || '',
        items: ctx.cartItems || [],
        checkoutId: resolveCheckoutId(),
      })
    } catch (error) {
      console.warn('[pixel-sdk] add_payment_info failed:', error)
    }
  })()
}

/** 报 AddPaymentInfo + 下单兜底事件（Facebook / Pinterest），每会话一次。 */
export function trackCheckoutPaymentPixels(paymentType?: string): void {
  if (!isBrowser() || !pixelDedupeScopeId()) return
  trackAddPaymentInfoOnce(paymentType)
  void (async () => {
    try {
      const ctx = readContext()
      const costs = ctx.costs || {}
      const items = ctx.cartItems || []
      const value = costs.total || 0
      const currency = costs.currencyCode || 'USD'
      if (claimPixelFire('placeAnOrder')) {
        await trackPlaceAnOrder({
          items,
          value,
          currency,
          checkoutId: resolveCheckoutId(),
        })
      }
    } catch (error) {
      console.warn('[pixel-sdk] payment events failed:', error)
    }
  })()
}

/** 按 checkoutId 上报 Purchase（upsell / thanks 页调用）。 */
export async function reportOrderPurchasePixels(params?: {
  checkoutId?: string
  orderId?: string
  responseData?: LooseRecord
  orderDetails?: LooseRecord
  orderLike?: PurchaseOrderLike
}): Promise<void> {
  if (!isBrowser()) return

  const fromOrderLike = params?.orderLike
    ? buildPurchasePayloadFromOrderLike(params.orderLike)
    : null

  // Purchase 必须有 checkoutId 才报，且仅按 checkoutId 去重
  const checkoutId = resolveCheckoutId(params?.checkoutId || fromOrderLike?.checkoutId)
  if (!checkoutId) return

  const built = fromOrderLike
    ? {
        responseData: {
          ...fromOrderLike.responseData,
          ...(params?.responseData ?? {}),
        },
        orderDetails: {
          ...fromOrderLike.orderDetails,
          ...(params?.orderDetails ?? {}),
        },
      }
    : buildPurchasePayload({
        orderId: params?.orderId,
        responseData: params?.responseData,
        orderDetails: params?.orderDetails,
      })

  // 必须有真实 orderId 才发 Purchase
  const orderId = String(
    fromOrderLike?.orderId ||
      params?.orderId ||
      built.orderDetails?.orderId ||
      built.responseData?.orderId ||
      '',
  ).trim()
  if (!orderId) return

  // 金额 <= 0 直接拦截
  const value = Number(built.orderDetails?.total ?? built.responseData?.costs?.total ?? 0)
  if (!(value > 0)) return

  // 同一 checkoutId 仅保留首次 Purchase
  if (!claimPixelFire('purchase', checkoutId)) return

  try {
    await ensurePixelsInitialized({
      force: true,
      integrations: params?.orderLike?.shop?.intergrations ?? readContext().integrations,
    })
    await reportPurchasePixel(
      checkoutId,
      { ...built.responseData, orderId },
      { ...built.orderDetails, orderId },
    )
  } catch (error) {
    console.warn('[pixel-sdk] purchase report failed:', error)
  }
}
