/**
 * Facebook (Meta) Pixel Provider。
 * 自包含脚本加载、多像素初始化、事件映射、参数转换与隐私同意钩子。
 */
import type {
  FbqFunction,
  PixelDispatchEvent,
  PixelProvider,
  ProviderTrackResult,
} from '../types.js'
import { hasPixelFired } from '../core/dedupe.js'
import { isBrowser, joinPixelIds, loadScript, toIdList } from '../core/env.js'
import {
  buildContents,
  extraParamsOf,
  extractLineItemFields,
  resolveLineItems,
  resolveSearchQuery,
  roundMoney,
  stripGid,
} from '../core/normalize.js'

const FB_SCRIPT_SRC = 'https://connect.facebook.net/en_US/fbevents.js'

/** 额外支持的通用标准事件映射（与 pixel-tracker 对齐）。 */
const GENERIC_EVENT_MAP: Record<string, string> = {
  search: 'Search',
  add_to_cart: 'AddToCart',
  add_to_wishlist: 'AddToWishlist',
  lead: 'Lead',
  complete_registration: 'CompleteRegistration',
  contact: 'Contact',
  subscribe: 'Subscribe',
}

export interface FacebookProviderOptions {
  /** 单个或多个 Meta Pixel ID */
  pixelId: string | string[]
  /** 增补或覆盖标准事件映射 */
  eventMap?: Record<string, string>
  /** 是否将未映射的自定义事件通过 fbq('trackCustom') 转发，默认 false */
  forwardCustom?: boolean
  /** 高级匹配用户参数（在 fbq('init', id, advancedMatching) 时传入） */
  advancedMatching?: Record<string, unknown>
}

function ensureFbqStub(): FbqFunction {
  if (window.fbq) return window.fbq

  const n = function (...args: unknown[]) {
    if (n.callMethod) {
      n.callMethod.apply(n, args)
    } else {
      ;(n.queue as unknown[][]).push(args)
    }
  } as FbqFunction

  if (!window._fbq) window._fbq = n
  n.push = n
  n.loaded = true
  n.version = '2.0'
  n.queue = []
  window.fbq = n

  loadScript(FB_SCRIPT_SRC)
  return n
}

function resolveOrderId(event: PixelDispatchEvent): string {
  return String(event.params.order_id ?? event.orderId ?? '').trim()
}

function toGenericParams(event: PixelDispatchEvent): Record<string, unknown> {
  const p = event.params
  const out = extraParamsOf(p)
  const orderId = resolveOrderId(event)
  if (orderId) out.order_id = orderId
  if (p.value != null) out.value = roundMoney(p.value)
  if (p.currency) out.currency = p.currency
  if (p.name || p.productName) out.content_name = p.name || p.productName
  const searchQuery = resolveSearchQuery(p)
  if (searchQuery) out.search_string = searchQuery
  if (event.name !== 'search') {
    const items = p.items ?? []
    if (items.length) {
      const normalized = items.map(extractLineItemFields)
      out.content_type = 'product'
      out.content_ids = normalized.map((i) => i.id)
      out.contents = normalized.map((i) => ({ id: i.id, quantity: i.quantity, item_price: i.price }))
      out.num_items = normalized.reduce((sum, i) => sum + i.quantity, 0)
    }
  }
  return out
}

/** 创建 Facebook (Meta) Pixel Provider。 */
export function facebook(options: FacebookProviderOptions): PixelProvider | null {
  const ids = toIdList(options?.pixelId)
  if (!ids.length) return null

  const customMap = { ...GENERIC_EVENT_MAP, ...options.eventMap }

  return {
    name: 'facebook',
    pixelIdForLog: joinPixelIds(ids),

    init() {
      if (!isBrowser()) return
      const fbq = ensureFbqStub()
      const initialized = window.__fbInitializedIds ?? (window.__fbInitializedIds = new Set())
      for (const id of ids) {
        if (initialized.has(id)) continue
        if (options.advancedMatching) {
          fbq('init', id, options.advancedMatching)
        } else {
          fbq('init', id)
        }
        initialized.add(id)
      }
    },

    pageview(event): ProviderTrackResult {
      const fbq = window.fbq
      if (typeof fbq !== 'function') {
        return { status: 'sdk_missing', platformEvent: 'PageView', reason: 'handle_not_ready' }
      }
      fbq('track', 'PageView', {}, { eventID: event.eventId })
      return { status: 'success', platformEvent: 'PageView' }
    },

    track(event): ProviderTrackResult {
      const fbq = window.fbq
      if (typeof fbq !== 'function') {
        return { status: 'sdk_missing', platformEvent: event.name, reason: 'handle_not_ready' }
      }

      const p = event.params
      const value = roundMoney(p.value)
      const currency = p.currency || 'USD'
      const extra = extraParamsOf(p)
      const orderId = resolveOrderId(event)
      if (orderId) extra.order_id = orderId

      switch (event.name) {
        case 'begin_checkout': {
          const contents = buildContents(p.items)
          fbq(
            'track',
            'InitiateCheckout',
            { ...extra, value, currency, contents },
            { eventID: event.eventId },
          )
          return { status: 'success', platformEvent: 'InitiateCheckout' }
        }

        case 'product_view': {
          const contentIds = p.productId ? [stripGid(p.productId)] : []
          fbq(
            'track',
            'ViewContent',
            {
              ...extra,
              content_ids: contentIds,
              content_name: p.productName ?? p.name,
              value,
              currency,
            },
            { eventID: event.eventId },
          )
          return { status: 'success', platformEvent: 'ViewContent' }
        }

        case 'add_payment_info': {
          fbq(
            'track',
            'AddPaymentInfo',
            { ...extra, value, currency },
            { eventID: event.eventId },
          )
          return { status: 'success', platformEvent: 'AddPaymentInfo' }
        }

        case 'place_an_order': {
          // 若开始结账已上报过 InitiateCheckout，则不再复用同名事件避免重复计次
          if (hasPixelFired('initiateCheckout')) return false
          const contents = (p.items ?? []).map((item) => {
            const f = extractLineItemFields(item)
            return { id: f.id, quantity: f.quantity }
          })
          fbq(
            'track',
            'InitiateCheckout',
            { ...extra, contents, value, currency },
            { eventID: event.eventId },
          )
          return { status: 'success', platformEvent: 'PlaceAnOrder' }
        }

        case 'purchase': {
          const sourceItems = resolveLineItems(p.items)
          fbq(
            'track',
            'Purchase',
            {
              ...extra,
              contents: buildContents(sourceItems),
              content_type: 'product_group',
              value,
              currency,
            },
            { eventID: event.checkoutId || event.eventId },
          )
          return { status: 'success', platformEvent: 'Purchase' }
        }

        default: {
          const mapped = customMap[event.name]
          if (mapped) {
            fbq('track', mapped, toGenericParams(event), { eventID: event.eventId })
            return { status: 'success', platformEvent: mapped }
          }
          if (options.forwardCustom) {
            fbq('trackCustom', event.name, toGenericParams(event), { eventID: event.eventId })
            return { status: 'success', platformEvent: event.name }
          }
          return false
        }
      }
    },

    grant() {
      window.fbq?.('consent', 'grant')
    },

    revoke() {
      window.fbq?.('consent', 'revoke')
    },
  }
}
