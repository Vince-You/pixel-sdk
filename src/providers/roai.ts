/**
 * ROAI (BrainX) Pixel Provider。
 * 加载 BrainX SDK（并在外部脚本未暴露 window.roai 时提供兜底队列实现）。
 */
import type { PixelProvider, ProviderTrackResult, RoaiFunction } from '../types.js'
import { debugLog } from '../core/config.js'
import { isBrowser, joinPixelIds, loadScript, toIdList } from '../core/env.js'
import { roundMoney } from '../core/normalize.js'

const ROAI_SCRIPT_SRC = 'https://cdn.roaitech.ai/dsp-sdk/js/BrainX-latest.min.js'
const ROAI_FALLBACK_ENDPOINT = 'https://tracking.roaitech.ai/api/exp/log'
const ROAI_LOAD_TIMEOUT_MS = 5000

export interface RoaiProviderOptions {
  /** 单个或多个 ROAI Measurement ID */
  pixelId: string | string[]
}

/** 兜底的 window.roai 实现（替代原先的内联字符串脚本，避免 CSP 限制且类型安全）。 */
function installFallbackRoai(measurementIds: string[]): RoaiFunction {
  window.trackingQueue = window.trackingQueue || []

  const roaiFn: RoaiFunction = function (...args: unknown[]) {
    window.trackingQueue?.push(args)
    if (args[0] !== 'config') return
    try {
      const measurementId = args[1] != null ? String(args[1]) : ''
      const params = new URLSearchParams(window.location.search)
      const bidId = params.get('bid_id') || ''
      const query = new URLSearchParams()
      query.set('measurement_id', measurementId)
      query.set('location', window.location.href)
      query.set('referrer', document.referrer || '')
      query.set('event_name', 'page_view')
      if (bidId) {
        params.forEach((v, k) => query.set(k, v))
      } else {
        query.set('bid_id', '')
      }
      query.set('_r', String(Date.now()))

      const url = `${ROAI_FALLBACK_ENDPOINT}?${query.toString()}`
      let sent = false
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          sent = navigator.sendBeacon(url)
        }
      } catch {
        /* ignore */
      }
      if (!sent && typeof Image !== 'undefined') {
        const img = new Image()
        img.src = url
      }
    } catch {
      /* ignore */
    }
  }

  window.roai = roaiFn
  roaiFn('config', measurementIds.join(','), {})
  roaiFn('consent', 'update', {
    ad_user_data: 'granted',
    analytics_storage: 'granted',
  })
  return roaiFn
}

async function loadRoaiScript(measurementIds: string[]): Promise<void> {
  if (!isBrowser()) return

  if (typeof window.roai === 'function' && window.trackingQueue) {
    window.__roaiMeasurementIds = measurementIds
    return
  }

  window.trackingQueue = window.trackingQueue || []
  window.__roaiMeasurementIds = measurementIds

  await new Promise<void>((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (typeof window.roai !== 'function') {
        installFallbackRoai(measurementIds)
      }
      resolve()
    }
    const timer = setTimeout(() => {
      debugLog('ROAI Pixel script load timeout, installing fallback')
      finish()
    }, ROAI_LOAD_TIMEOUT_MS)

    loadScript(ROAI_SCRIPT_SRC, {
      onLoad: finish,
      onError: (err) => {
        console.warn('[pixel-sdk] Failed to load ROAI Pixel script, falling back:', err)
        finish()
      },
    })
  })
}

/** 创建 ROAI (BrainX) Pixel Provider。 */
export function roai(options: RoaiProviderOptions): PixelProvider | null {
  const ids = toIdList(options?.pixelId)
  if (!ids.length) return null

  return {
    name: 'roai',
    pixelIdForLog: joinPixelIds(ids),

    init() {
      return loadRoaiScript(ids)
    },

    pageview(): ProviderTrackResult {
      if (typeof window.roai !== 'function') {
        return { status: 'sdk_missing', platformEvent: 'page_view', reason: 'handle_not_ready' }
      }
      return { status: 'success', platformEvent: 'page_view' }
    },

    track(event): ProviderTrackResult {
      const fn = window.roai
      if (typeof fn !== 'function') {
        return { status: 'sdk_missing', platformEvent: event.name, reason: 'handle_not_ready' }
      }

      const p = event.params
      const value = roundMoney(p.value)
      const currency = p.currency || 'USD'

      switch (event.name) {
        case 'product_view': {
          fn('event', 'product_view', { value, currency, items: p.items ?? [] })
          debugLog('ROAI product_view tracked:', value)
          return { status: 'success', platformEvent: 'product_view' }
        }

        case 'add_to_cart': {
          fn('event', 'add_to_cart', { value, currency, items: p.items ?? [] })
          debugLog('ROAI add_to_cart tracked:', value)
          return { status: 'success', platformEvent: 'add_to_cart' }
        }

        case 'begin_checkout': {
          fn('event', 'begin_checkout', { value, currency, items: p.items ?? [] })
          debugLog('ROAI begin_checkout tracked:', value)
          return { status: 'success', platformEvent: 'begin_checkout' }
        }

        case 'add_payment_info': {
          fn('event', 'add_payment_info', { value, currency })
          debugLog('ROAI add_payment_info tracked:', value)
          return { status: 'success', platformEvent: 'add_payment_info' }
        }

        case 'purchase': {
          fn('event', 'purchase', {
            order_id: event.orderId || event.checkoutId,
            value,
            currency,
            product_name: p.productName || p.name || 'Product',
          })
          debugLog('ROAI purchase tracked:', event.orderId)
          return { status: 'success', platformEvent: 'purchase' }
        }

        default:
          return false
      }
    },

    grant() {
      window.roai?.('consent', 'update', {
        ad_user_data: 'granted',
        analytics_storage: 'granted',
      })
    },

    revoke() {
      window.roai?.('consent', 'update', {
        ad_user_data: 'denied',
        analytics_storage: 'denied',
      })
    },
  }
}
