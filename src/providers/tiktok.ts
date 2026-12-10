/**
 * TikTok Pixel Provider。
 * 自包含官方 stub 注入、ID 校验、多像素加载、Advanced Matching(identify)、事件映射与隐私同意。
 */
import type {
  PixelDispatchEvent,
  PixelProvider,
  ProviderTrackResult,
  TtqGlobal,
  TtqInstance,
} from '../types.js'
import { debugLog, getPixelSdkConfig, getShopId } from '../core/config.js'
import { isBrowser, joinPixelIds, loadScript, toIdList } from '../core/env.js'
import {
  buildContents,
  extraParamsOf,
  extractLineItemFields,
  normalizePhoneE164,
  resolveLineItems,
  resolveSearchQuery,
  roundMoney,
  stripGid,
} from '../core/normalize.js'

const TIKTOK_SCRIPT_URL = 'https://analytics.tiktok.com/i18n/pixel/events.js'
const TIKTOK_ID_PATTERN = /^[A-Za-z0-9_-]{8,32}$/

const TTQ_METHODS = [
  'page',
  'track',
  'identify',
  'instances',
  'debug',
  'on',
  'off',
  'once',
  'ready',
  'alias',
  'group',
  'enableCookie',
  'disableCookie',
  'holdConsent',
  'revokeConsent',
  'grantConsent',
] as const

/** 额外支持的通用标准事件映射（与 pixel-tracker 对齐）。 */
const GENERIC_EVENT_MAP: Record<string, string> = {
  search: 'Search',
  add_to_cart: 'AddToCart',
  add_to_wishlist: 'AddToWishlist',
  lead: 'SubmitForm',
  complete_registration: 'CompleteRegistration',
  contact: 'Contact',
  subscribe: 'Subscribe',
  download: 'Download',
}

export interface TikTokProviderOptions {
  /** 单个或多个 TikTok Pixel ID */
  pixelId: string | string[]
  /** 增补或覆盖事件映射（例如将 purchase 改为 CompletePayment） */
  eventMap?: Record<string, string>
  /** 是否转发未映射的自定义事件，默认 false */
  forwardCustom?: boolean
  /**
   * 禁止前端上报 TikTok Purchase 的 shop.id 黑名单（可选，覆盖 SDK 级默认配置）。
   * 传 [] 可显式禁用黑名单。
   */
  purchaseBlockedShopIds?: string[]
  /**
   * 是否允许前端 TikTok Pixel 上报 Purchase 事件（对应后台 tikTokEnablePixelPurchaseEvent）。
   * 仅当显式为 false 时跳过 Purchase 上报；为 true 或空/未传时正常上报。
   */
  enablePixelPurchaseEvent?: boolean
  /** 后台原始字段别名（与 enablePixelPurchaseEvent 等价，优先级低于前者） */
  tikTokEnablePixelPurchaseEvent?: boolean
}

/**
 * 判断指定店铺（默认读取当前 getShopId()）是否命中 TikTok Purchase 黑名单。
 * 命中的店铺仅跳过前端 TikTok Purchase 上报，其他事件与其他平台不受影响。
 */
export function isTikTokPurchaseBlockedShop(
  shopId?: string,
  blockedShopIds?: readonly string[],
): boolean {
  const currentShopId = String(shopId ?? getShopId() ?? '').trim()
  if (!currentShopId) return false
  const list = blockedShopIds ?? getPixelSdkConfig().tiktokPurchaseBlockedShopIds
  if (!Array.isArray(list) || list.length === 0) return false
  return list.some((blocked) => String(blocked ?? '').trim() === currentShopId)
}

function attachDeferMethods(target: TtqInstance): void {
  const rec = target as unknown as Record<string, (...args: unknown[]) => void>
  for (const method of TTQ_METHODS) {
    rec[method] = (...args: unknown[]) => {
      target.push([method, ...args])
    }
  }
}

function ensureTtqStub(): TtqGlobal {
  const key = 'ttq'
  window.TiktokAnalyticsObject = key
  if (!window.ttq) {
    window.ttq = [] as unknown as TtqGlobal
  }
  const q = window.ttq
  if (typeof q.load !== 'function') {
    q.methods = [...TTQ_METHODS]
    q.setAndDefer = (obj, method) => {
      ;(obj as unknown as Record<string, (...args: unknown[]) => void>)[method] = (
        ...args: unknown[]
      ) => {
        obj.push([method, ...args])
      }
    }
    attachDeferMethods(q)
    q.instance = (id: string) => {
      const inst = (q._i?.[id] ?? []) as TtqInstance
      attachDeferMethods(inst)
      return inst
    }
    q.load = (id: string, opts?: Record<string, unknown>) => {
      q._i = q._i || {}
      q._i[id] = [] as unknown as TtqInstance
      q._i[id]._u = TIKTOK_SCRIPT_URL
      q._t = q._t || {}
      q._t[id] = Date.now()
      q._o = q._o || {}
      q._o[id] = opts || {}
      loadScript(`${TIKTOK_SCRIPT_URL}?sdkid=${encodeURIComponent(id)}&lib=${key}`)
    }
  }
  return q
}

function toTikTokContents(event: PixelDispatchEvent): {
  contentId: string
  contents: Array<{
    content_id: string
    content_type: 'product'
    content_name: string
    quantity: number
    price: number
  }>
} {
  const p = event.params
  const items = p.items ?? []
  if (items.length > 0) {
    const contents = items.map((item) => {
      const f = extractLineItemFields(item)
      return {
        content_id: f.id,
        content_type: 'product' as const,
        content_name: f.name,
        quantity: f.quantity,
        price: f.price,
      }
    })
    return {
      contentId: stripGid(p.productId) || contents[0]?.content_id || '',
      contents,
    }
  }
  const cid = stripGid(p.productId)
  if (cid) {
    return {
      contentId: cid,
      contents: [
        {
          content_id: cid,
          content_type: 'product',
          content_name: p.productName ?? p.name ?? 'Product',
          quantity: 1,
          price: roundMoney(p.value),
        },
      ],
    }
  }
  return { contentId: '', contents: [] }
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
  const searchQuery = resolveSearchQuery(p)
  if (searchQuery) {
    out.search_string = searchQuery
    out.query = searchQuery
  }
  if (event.name !== 'search') {
    const { contentId, contents } = toTikTokContents(event)
    if (contents.length > 0) {
      out.content_type = 'product'
      out.contents = contents
    }
    if (contentId && out.content_id == null) {
      out.content_id = contentId
    }
    if ((p.productName || p.name) && out.content_name == null) {
      out.content_name = p.productName || p.name
    }
  }
  return out
}

/** 创建 TikTok Pixel Provider。 */
export function tiktok(options: TikTokProviderOptions): PixelProvider | null {
  const rawIds = toIdList(options?.pixelId)
  const ids = rawIds.filter((id) => TIKTOK_ID_PATTERN.test(id))
  if (rawIds.length > ids.length) {
    debugLog(
      'TikTok ignored invalid pixel IDs:',
      rawIds.filter((id) => !TIKTOK_ID_PATTERN.test(id)),
    )
  }
  if (!ids.length) return null

  const customMap = { ...GENERIC_EVENT_MAP, ...options.eventMap }

  // 多像素时通过 ttq.instance(id) 分别发送；单像素直接调用 window.ttq（与 pixel-tracker 一致）
  const targets = (ttq: TtqGlobal): TtqInstance[] =>
    ids.length > 1 ? ids.map((id) => ttq.instance(id)) : [ttq]

  return {
    name: 'tiktok',
    pixelIdForLog: joinPixelIds(ids),

    init() {
      if (!isBrowser()) return
      const ttq = ensureTtqStub()
      for (const id of ids) {
        if (!ttq._i?.[id]) {
          ttq.load(id)
        }
      }
    },

    pageview(): ProviderTrackResult {
      const ttq = window.ttq
      if (!ttq || typeof ttq.page !== 'function') {
        return { status: 'sdk_missing', platformEvent: 'PageView', reason: 'handle_not_ready' }
      }
      // 使用官方 ttq.page() 触发标准 Pageview，确保 TikTok Pixel Helper 识别并正确初始化会话/Cookie
      targets(ttq).forEach((t) => t.page())
      return { status: 'success', platformEvent: 'PageView' }
    },

    track(event): ProviderTrackResult {
      const ttq = window.ttq
      if (!ttq || typeof ttq.track !== 'function') {
        return { status: 'sdk_missing', platformEvent: event.name, reason: 'handle_not_ready' }
      }

      const p = event.params
      const value = roundMoney(p.value)
      const currency = p.currency || 'USD'
      const extra = extraParamsOf(p)
      const orderId = resolveOrderId(event)
      if (orderId) extra.order_id = orderId
      const list = targets(ttq)

      switch (event.name) {
        case 'begin_checkout': {
          const contents = buildContents(p.items)
          list.forEach((t) =>
            t.track(
              'InitiateCheckout',
              { ...extra, contents, content_type: 'product_group', value, currency },
              { event_id: event.eventId },
            ),
          )
          return { status: 'success', platformEvent: 'InitiateCheckout' }
        }

        case 'product_view': {
          const { contentId, contents } = toTikTokContents(event)
          list.forEach((t) =>
            t.track(
              'ViewContent',
              {
                ...extra,
                ...(contentId ? { content_id: contentId } : {}),
                content_type: 'product',
                content_name: p.productName ?? p.name,
                ...(contents.length ? { contents } : {}),
                value,
                currency,
              },
              { event_id: event.eventId },
            ),
          )
          return { status: 'success', platformEvent: 'ViewContent' }
        }

        case 'add_payment_info': {
          list.forEach((t) =>
            t.track(
              'AddPaymentInfo',
              { ...extra, value, currency },
              { event_id: event.eventId },
            ),
          )
          return { status: 'success', platformEvent: 'AddPaymentInfo' }
        }

        case 'place_an_order': {
          // TikTok PlaceAnOrder 已被官方软废弃，仅保留 Purchase
          return false
        }

        case 'purchase': {
          const purchaseEvent = options.eventMap?.purchase ?? 'Purchase'
          const purchaseEventFlag =
            options.enablePixelPurchaseEvent ?? options.tikTokEnablePixelPurchaseEvent
          if (purchaseEventFlag === false) {
            debugLog('TikTok Purchase disabled by tikTokEnablePixelPurchaseEvent=false, skipped')
            return {
              status: 'skipped',
              platformEvent: purchaseEvent,
              reason: 'purchase_event_disabled',
            }
          }
          if (isTikTokPurchaseBlockedShop(undefined, options.purchaseBlockedShopIds)) {
            debugLog('TikTok Purchase blocked by shopId blacklist, skipped:', getShopId())
            return {
              status: 'skipped',
              platformEvent: purchaseEvent,
              reason: 'shop_blocked',
            }
          }

          const email = p.email?.trim().toLowerCase() || ''
          const phoneNumber = normalizePhoneE164(p.phone, p.countryCode)
          if (email || phoneNumber) {
            const identifyData: Record<string, string> = {}
            if (email) identifyData.email = email
            if (phoneNumber) identifyData.phone_number = phoneNumber
            if (p.externalId) identifyData.external_id = String(p.externalId).trim()
            list.forEach((t) => {
              if (typeof t.identify !== 'function') return
              try {
                t.identify(identifyData)
              } catch (err) {
                console.warn('[pixel-sdk] TikTok identify failed:', err)
              }
            })
          }

          const sourceItems = resolveLineItems(p.items)
          list.forEach((t) =>
            t.track(
              purchaseEvent,
              {
                ...extra,
                contents: buildContents(sourceItems),
                content_type: 'product_group',
                value,
                currency,
                ...(orderId ? { order_id: orderId } : {}),
              },
              { event_id: event.checkoutId || event.eventId },
            ),
          )
          return { status: 'success', platformEvent: purchaseEvent }
        }

        default: {
          const mapped = customMap[event.name] || (options.forwardCustom ? event.name : null)
          if (!mapped) return false
          list.forEach((t) => t.track(mapped, toGenericParams(event), { event_id: event.eventId }))
          return { status: 'success', platformEvent: mapped }
        }
      }
    },

    grant() {
      window.ttq?.grantConsent?.()
    },

    revoke() {
      window.ttq?.revokeConsent?.()
    },
  }
}
