/**
 * Mintegral Pixel Provider。
 * @see https://helpcenter.mintegral.com/en/docs/Mintegral-Pixel-Direct-Integration
 * 无独立 Pixel ID，由 enabled 开关启用（init 使用 setupType: 1）；含 _mtgtrk → mtgtrk first-party cookie 镜像。
 */
import type {
  MintegralPixelFunction,
  PixelProvider,
  ProviderTrackResult,
  RawLineItem,
} from '../types.js'
import { debugLog } from '../core/config.js'
import { isBrowser, loadScript } from '../core/env.js'
import {
  extractLineItemFields,
  normalizePhone,
  resolveLineItems,
  resolvePixelUserId,
  resolveSearchQuery,
  roundMoney,
} from '../core/normalize.js'

const MINTEGRAL_SCRIPT_SRC = 'https://cdn-static.mintegral.com/sdk/pixel.js'
const MINTEGRAL_SCRIPT_ID = 'mintegral_pixel_script'
const PLACEHOLDER_IMAGE =
  'https://cdn.shopify.com/s/files/1/0533/2089/files/placeholder-images-image_large.png'

const MINTEGRAL_CREDIT_CARD_TYPES = [
  'spreedly',
  'yunliancloud',
  'asiabill',
  'futurepay',
  'adyen',
  'olgateway',
  'fireantpay',
  'worldsxinpay',
  'adcd',
  'apgp',
  'dcc',
  'nova2pay',
  'credit_card',
]

export interface MintegralProviderOptions {
  /** 是否启用 Mintegral 像素（对应后端 isEnableMintegralPixel） */
  enabled?: boolean
}

function bootstrapMintegralPixel(): MintegralPixelFunction {
  if (typeof window.mintegralPixel === 'function') return window.mintegralPixel

  const fn = function (...args: unknown[]) {
    if (fn.performOperation) {
      fn.performOperation.apply(fn, args)
    } else {
      fn.operationQueue.push(args)
    }
  } as MintegralPixelFunction
  fn.operationQueue = []
  window.mintegralPixel = fn
  return fn
}

function getMintegralCookieDomain(): string | null {
  const hostname = window.location.hostname.replace(/^www\./i, '')
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    /^\d+\.\d+\.\d+\.\d+$/.test(hostname) ||
    hostname.includes(':')
  ) {
    return null
  }
  return hostname.includes('.') ? `.${hostname}` : null
}

/** 将 `_mtgtrk` 镜像为 `mtgtrk` 一年期 first-party cookie（官方推荐）。 */
function mirrorMtgTrkCookie(): void {
  if (typeof document === 'undefined') return
  const match = String(document.cookie || '').match(/(?:^|;\s*)_mtgtrk=([^;]*)/)
  const value = match?.[1]?.trim()
  if (!value) return

  const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toUTCString()
  const domain = getMintegralCookieDomain()
  const domainPart = domain ? ` Domain=${domain};` : ''
  document.cookie = `mtgtrk=${encodeURIComponent(value)}; Expires=${expires};${domainPart} Path=/; SameSite=Lax`
}

function buildMintegralUserData(params?: {
  email?: string
  phone?: string
  userId?: string
}): Record<string, string> | undefined {
  const userData: Record<string, string> = {}
  const email = params?.email?.trim().toLowerCase()
  const phone = params?.phone?.replace(/\D/g, '')
  const userId = params?.userId?.trim()
  if (email) userData.email = email
  if (phone) userData.phone = phone
  if (userId) userData.user_id = userId
  return Object.keys(userData).length > 0 ? userData : undefined
}

function buildMintegralItems(items?: RawLineItem[]): Array<Record<string, unknown>> {
  const result: Array<Record<string, unknown>> = []
  for (const item of items ?? []) {
    const fields = extractLineItemFields(item)
    const itemId = fields.id || '0'
    result.push({
      item_variant_id: String(item.variantId ?? itemId).split('/').pop() || itemId,
      item_id: itemId,
      item_name: fields.name || 'Product',
      price: fields.price,
      quantity: fields.quantity,
      image_url: fields.imageUrl || PLACEHOLDER_IMAGE,
      discount: 0,
      item_brand: fields.itemBrand || 'Unknown',
    })
  }
  return result
}

function mapMintegralPaymentType(paymentType?: string): string {
  if (!paymentType) return 'other'
  if (MINTEGRAL_CREDIT_CARD_TYPES.includes(paymentType)) return 'credit_card'
  if (paymentType === 'paypal') return 'paypal'
  if (paymentType === 'applePay' || paymentType === 'apple_pay') return 'apple_pay'
  if (paymentType === 'googlePay' || paymentType === 'google_pay') return 'google_pay'
  return 'other'
}

function fireMintegral(type: string, data: Record<string, unknown>): boolean {
  const fn = window.mintegralPixel
  if (typeof fn !== 'function') return false
  const cleaned = Object.fromEntries(
    Object.entries(data).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  )
  fn('track', { type, data: cleaned })
  return true
}

/** 创建 Mintegral Pixel Provider。 */
export function mintegral(options: MintegralProviderOptions = { enabled: true }): PixelProvider | null {
  if (options.enabled === false) return null

  return {
    name: 'mintegral',
    pixelIdForLog: null,

    init() {
      if (!isBrowser()) return
      const fn = bootstrapMintegralPixel()
      mirrorMtgTrkCookie()
      loadScript(MINTEGRAL_SCRIPT_SRC, {
        id: MINTEGRAL_SCRIPT_ID,
        onLoad: () => mirrorMtgTrkCookie(),
        onError: () => mirrorMtgTrkCookie(),
      })
      if (!window.__mintegralInitialized) {
        fn('init', { setupType: 1 })
        window.__mintegralInitialized = true
      }
    },

    pageview(): ProviderTrackResult {
      if (typeof window.mintegralPixel !== 'function') {
        return { status: 'sdk_missing', platformEvent: 'page_view', reason: 'handle_not_ready' }
      }
      const fired = fireMintegral('page_view', {
        url: window.location.href,
        title: document.title,
      })
      return fired ? { status: 'success', platformEvent: 'page_view' } : false
    },

    track(event): ProviderTrackResult {
      if (typeof window.mintegralPixel !== 'function') {
        return { status: 'sdk_missing', platformEvent: event.name, reason: 'handle_not_ready' }
      }

      const p = event.params
      const value = roundMoney(p.value)
      const currency = p.currency || 'USD'

      switch (event.name) {
        case 'begin_checkout': {
          const sourceItems = resolveLineItems(p.items)
          let items = buildMintegralItems(sourceItems)
          if (items.length === 0) {
            items = buildMintegralItems([{ id: '0', name: 'Product', price: value, quantity: 1 }])
          }
          const fired = fireMintegral('begin_checkout', { currency, value, items })
          return fired ? { status: 'success', platformEvent: 'begin_checkout' } : false
        }

        case 'product_view': {
          const sourceItems =
            p.items && p.items.length > 0
              ? p.items
              : p.productId
                ? [{ id: p.productId, name: p.productName ?? p.name, quantity: 1 }]
                : []
          const items = buildMintegralItems(sourceItems)
          if (items.length === 0) return false
          const fired = fireMintegral('product_view', { currency, value, items })
          return fired ? { status: 'success', platformEvent: 'product_view' } : false
        }

        case 'add_to_cart': {
          const sourceItems =
            p.items && p.items.length > 0
              ? p.items
              : p.productId
                ? [{ id: p.productId, name: p.productName ?? p.name, price: value, quantity: 1 }]
                : []
          let items = buildMintegralItems(sourceItems)
          if (items.length === 0) {
            items = buildMintegralItems([{ id: '0', name: 'Product', price: value, quantity: 1 }])
          }
          const fired = fireMintegral('product_add_to_cart', { currency, value, items })
          return fired ? { status: 'success', platformEvent: 'product_add_to_cart' } : false
        }

        case 'search': {
          const fired = fireMintegral('search', { keywords: resolveSearchQuery(p) })
          return fired ? { status: 'success', platformEvent: 'search' } : false
        }

        case 'add_payment_info': {
          const items = buildMintegralItems(p.items)
          if (items.length === 0) return false
          const fired = fireMintegral('add_payment_info', {
            currency,
            value,
            items,
            payment_type: mapMintegralPaymentType(p.paymentType),
            user_data: buildMintegralUserData({
              email: p.email,
              phone: p.phone,
              userId: resolvePixelUserId(p.email),
            }),
          })
          return fired ? { status: 'success', platformEvent: 'add_payment_info' } : false
        }

        case 'purchase': {
          const sourceItems = resolveLineItems(p.items)
          const items = buildMintegralItems(sourceItems)
          if (items.length === 0) return false
          const shipping = roundMoney(p.shipping ?? 0)
          const tax = roundMoney(p.tax ?? 0)
          const purchaseValue =
            p.subtotal != null ? roundMoney(p.subtotal) : roundMoney(Math.max(0, value - shipping - tax))
          const fired = fireMintegral('purchase', {
            currency,
            value: purchaseValue,
            items,
            transaction_id: String(event.orderId || event.checkoutId),
            shipping,
            tax,
            user_data: buildMintegralUserData({
              email: p.email,
              phone: p.phone ? normalizePhone(p.phone, p.countryCode) : undefined,
              userId: resolvePixelUserId(p.email),
            }),
          })
          if (fired) debugLog('Mintegral purchase tracked:', event.orderId)
          return fired ? { status: 'success', platformEvent: 'purchase' } : false
        }

        default:
          return false
      }
    },
  }
}
