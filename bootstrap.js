/**
 * 业务封装层：结账漏斗 + 订单 Purchase 上报。
 *
 * 与项目内 lib/pixel/bootstrap.ts 行为一致，但不依赖 Svelte store ——
 * 上下文（checkoutId / contact / costs / cartItems / integrations）全部从
 * contextProvider 或函数参数读取。
 */
import { isBrowser } from './core/env.js'
import { readContext } from './core/config.js'
import { claimPixelFire, pixelDedupeScopeId } from './core/dedupe.js'
import { roundMoney } from './core/normalize.js'
import { parseShopIntegrations } from './core/integrations.js'
import { initPixels } from './init.js'
import { trackPageView as trackPageViewRaw } from './events/pageView.js'
import { trackInitiateCheckout } from './events/initiateCheckout.js'
import { trackViewContent } from './events/viewContent.js'
import { trackAddPaymentInfo } from './events/addPaymentInfo.js'
import { trackPlaceAnOrder } from './events/placeAnOrder.js'
import { reportPurchasePixel } from './events/purchase.js'
import { waitForNewsBreakReady, trackNewsBreakEvent } from './platforms/newsbreak.js'

function resolveCheckoutId(fallback) {
  return String(fallback || readContext().checkoutId || '').trim()
}

function buildPurchasePayload(overrides) {
  const ctx = readContext()
  const costs = ctx.costs || {}
  const items = ctx.cartItems || []
  const contact = ctx.contact || {}
  const delivery = ctx.delivery || {}
  const extra = ctx.extra || {}

  const responseData = {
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
  const orderDetails = {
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
export function buildPurchasePayloadFromOrderLike(payload) {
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

  const responseData = {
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

  const orderDetails = {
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

/** 初始化像素 + 每个会话报一次结账漏斗事件。 */
export async function bootstrapCheckoutPixels(options) {
  if (!isBrowser()) return

  const integrations = options?.integrations ?? readContext().integrations
  const flat = parseShopIntegrations(integrations)
  if (!flat) return
  const sessionId = pixelDedupeScopeId()
  if (!sessionId) return

  try {
    await initPixels({ integrations, force: options?.force })

    if (claimPixelFire('pageView')) {
      await trackPageViewRaw({ checkoutId: resolveCheckoutId() })
      if (!window._nbPageloadTracked) {
        await waitForNewsBreakReady()
        const checkoutId = resolveCheckoutId()
        if (
          await trackNewsBreakEvent(
            'pageload',
            checkoutId ? { event_id: checkoutId } : undefined,
          )
        ) {
          window._nbPageloadTracked = true
        }
      }
    }

    const costs = readContext().costs || {}
    const items = readContext().cartItems || []
    const value = roundMoney(costs.total || 0)
    const currency = costs.currencyCode || 'USD'

    if (claimPixelFire('initiateCheckout')) {
      await trackInitiateCheckout({ value, currency, items, checkoutId: resolveCheckoutId() })
    }
    if (claimPixelFire('viewContent')) {
      await trackViewContent({
        value,
        currency,
        productId: items[0]?.product?.id,
        productName: items[0]?.product?.title || items[0]?.title,
        items,
        checkoutId: resolveCheckoutId(),
      })
    }
  } catch (error) {
    console.warn('Pixel checkout bootstrap failed:', error)
  }
}

/** 只初始化像素（upsell / thanks），不报漏斗事件。 */
export async function ensurePixelsInitialized(options) {
  if (!isBrowser()) return
  const integrations = options?.integrations ?? readContext().integrations
  if (!integrations) return
  await initPixels({ integrations, force: options?.force })
}

/** 每个会话报一次 AddPaymentInfo。 */
export function trackAddPaymentInfoOnce(paymentType) {
  if (!isBrowser()) return
  if (!pixelDedupeScopeId()) return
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
      console.warn('Pixel add_payment_info failed:', error)
    }
  })()
}

/** 报 AddPaymentInfo + 下单兜底事件（FB/Pinterest），每会话一次。 */
export function trackCheckoutPaymentPixels(paymentType) {
  if (!isBrowser()) return
  if (!pixelDedupeScopeId()) return
  trackAddPaymentInfoOnce(paymentType)
  void (async () => {
    try {
      const ctx = readContext()
      const costs = ctx.costs || {}
      const items = ctx.cartItems || []
      const value = costs.total || 0
      const currency = costs.currencyCode || 'USD'
      if (claimPixelFire('placeAnOrder')) {
        await trackPlaceAnOrder({ items, value, currency, checkoutId: resolveCheckoutId() })
      }
    } catch (error) {
      console.warn('Pixel payment events failed:', error)
    }
  })()
}

/** 按 checkoutId 上报 Purchase（upsell / thanks 调用）。 */
export async function reportOrderPurchasePixels(params) {
  if (!isBrowser()) return

  const fromOrderLike = params?.orderLike
    ? buildPurchasePayloadFromOrderLike(params.orderLike)
    : null

  // Purchase: 必须有 checkoutId 才报，去重也只用 checkoutId（不用 session）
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

  // 必须拿到真实 orderId 才发 Purchase；checkout 页没有订单号，不发
  const orderId = String(
    fromOrderLike?.orderId ||
      params?.orderId ||
      built.orderDetails?.orderId ||
      built.responseData?.orderId ||
      '',
  ).trim()
  if (!orderId) return

  // 金额为 0 的 Purchase 直接拦截，不进入分发队列
  const value = Number(
    built.orderDetails?.total ?? built.responseData?.costs?.total ?? 0,
  )
  if (!(value > 0)) return

  // 同一个 checkout 只保留第一条 Purchase
  if (!claimPixelFire('purchase', checkoutId)) return

  try {
    await ensurePixelsInitialized({
      force: true,
      integrations: params?.orderLike?.shop?.intergrations ?? readContext().integrations,
    })
    // 统一写入真实订单号，避免 payload 里的空串导致日志对账缺 order_id
    await reportPurchasePixel(
      checkoutId,
      { ...built.responseData, orderId },
      { ...built.orderDetails, orderId },
    )
  } catch (error) {
    console.warn('Pixel purchase report failed:', error)
  }
}
