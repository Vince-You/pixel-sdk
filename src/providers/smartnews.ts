/**
 * SmartNews Ads Pixel Provider。
 * @see https://help-ads.smartnews.com/en/item-3056/
 * 调用方式：SmartnewsAds.p(pixelTagId, eventName, params?)
 */
import type { PixelProvider, ProviderTrackResult, SmartNewsPFunction } from '../types.js'
import { debugLog } from '../core/config.js'
import { isBrowser, joinPixelIds, loadScript, toIdList } from '../core/env.js'
import {
  buildSmartNewsContents,
  resolveSearchQuery,
  roundMoney,
  sumOrderQuantity,
} from '../core/normalize.js'

const SMARTNEWS_SCRIPT_SRC = 'https://cdn.smartnews-ads.com/i/pixel.js'

export interface SmartNewsProviderOptions {
  /** 单个或多个 SmartNews Pixel Tag ID */
  pixelTagId: string | string[]
}

function setupSmartNewsAds(): SmartNewsPFunction {
  window.SmartnewsAds = window.SmartnewsAds || {}
  if (!window.SmartnewsAds.p) {
    const p = function (...args: unknown[]) {
      if (p.callMethod) {
        p.callMethod.apply(p, args)
      } else {
        p.queue.push(args)
      }
    } as SmartNewsPFunction
    p.push = p
    p.version = '1.0.1'
    p.queue = []
    window.SmartnewsAds.p = p
    loadScript(SMARTNEWS_SCRIPT_SRC)
  }
  return window.SmartnewsAds.p
}

function fireAllTags(
  tagIds: string[],
  eventName: string,
  params?: Record<string, unknown>,
): boolean {
  const snaq = window.SmartnewsAds?.p
  if (typeof snaq !== 'function' || tagIds.length === 0) return false

  const cleaned = params
    ? Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null))
    : undefined

  let fired = false
  for (const tagId of tagIds) {
    try {
      if (cleaned && Object.keys(cleaned).length > 0) {
        snaq(tagId, eventName, cleaned)
      } else {
        snaq(tagId, eventName)
      }
      fired = true
    } catch (error) {
      console.error('[pixel-sdk] SmartNews track error:', error)
    }
  }
  return fired
}

/** 创建 SmartNews Ads Pixel Provider。 */
export function smartnews(options: SmartNewsProviderOptions): PixelProvider | null {
  const tagIds = toIdList(options?.pixelTagId)
  if (!tagIds.length) return null

  return {
    name: 'smartnews',
    pixelIdForLog: joinPixelIds(tagIds),

    init() {
      if (!isBrowser()) return
      const snaq = setupSmartNewsAds()
      window.__smartNewsPixelTagIds = tagIds
      const loaded =
        window.__smartNewsLoadedPixelTagIds ?? (window.__smartNewsLoadedPixelTagIds = new Set())
      for (const tagId of tagIds) {
        if (!loaded.has(tagId)) {
          // 官方 base code 要求每个像素在加载时触发 PageView
          snaq(tagId, 'PageView')
          loaded.add(tagId)
        }
      }
      debugLog(`SmartNews Pixel loaded: ${tagIds.join(', ')}`)
    },

    pageview(): ProviderTrackResult {
      // PageView 已在 init 加载时触发，此处校验句柄状态并记录漏斗日志
      if (typeof window.SmartnewsAds?.p !== 'function') {
        return { status: 'sdk_missing', platformEvent: 'PageView', reason: 'handle_not_ready' }
      }
      return { status: 'success', platformEvent: 'PageView' }
    },

    track(event): ProviderTrackResult {
      if (typeof window.SmartnewsAds?.p !== 'function') {
        return { status: 'sdk_missing', platformEvent: event.name, reason: 'handle_not_ready' }
      }

      const p = event.params
      const value = roundMoney(p.value)
      const currency = p.currency || 'USD'

      switch (event.name) {
        case 'begin_checkout': {
          const { content_ids, contents } = buildSmartNewsContents(p.items)
          const fired = fireAllTags(tagIds, 'InitiateCheckout', {
            currency,
            value,
            content_type: 'product',
            quantity: sumOrderQuantity(p.items),
            ...(content_ids.length > 0 ? { content_ids, contents } : {}),
          })
          return fired ? { status: 'success', platformEvent: 'InitiateCheckout' } : false
        }

        case 'product_view': {
          const { content_ids, contents } =
            p.items && p.items.length > 0
              ? buildSmartNewsContents(p.items)
              : buildSmartNewsContents(p.productId ? [{ id: p.productId, quantity: 1 }] : [])
          const fired = fireAllTags(tagIds, 'ViewContent', {
            currency,
            value,
            content_type: 'product',
            ...(content_ids.length > 0 ? { content_ids, contents } : {}),
          })
          return fired ? { status: 'success', platformEvent: 'ViewContent' } : false
        }

        case 'add_to_cart': {
          const { content_ids, contents } =
            p.items && p.items.length > 0
              ? buildSmartNewsContents(p.items)
              : buildSmartNewsContents(p.productId ? [{ id: p.productId, quantity: 1 }] : [])
          const fired = fireAllTags(tagIds, 'AddToCart', {
            currency,
            value,
            content_type: 'product',
            ...(content_ids.length > 0 ? { content_ids, contents } : {}),
          })
          return fired ? { status: 'success', platformEvent: 'AddToCart' } : false
        }

        case 'search': {
          const fired = fireAllTags(tagIds, 'Search', {
            currency,
            value,
            content_type: 'product',
            search_string: resolveSearchQuery(p),
          })
          return fired ? { status: 'success', platformEvent: 'Search' } : false
        }

        case 'add_payment_info': {
          const { content_ids, contents } = buildSmartNewsContents(p.items)
          const fired = fireAllTags(tagIds, 'AddPaymentInfo', {
            currency,
            value,
            content_type: 'product',
            ...(content_ids.length > 0 ? { content_ids, contents } : {}),
          })
          return fired ? { status: 'success', platformEvent: 'AddPaymentInfo' } : false
        }

        case 'purchase': {
          const { content_ids, contents } = buildSmartNewsContents(p.items)
          const fired = fireAllTags(tagIds, 'Purchase', {
            currency,
            value,
            content_type: 'product',
            quantity: sumOrderQuantity(p.items),
            ...(content_ids.length > 0 ? { content_ids, contents } : {}),
          })
          return fired ? { status: 'success', platformEvent: 'Purchase' } : false
        }

        default:
          return false
      }
    },
  }
}
