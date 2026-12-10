/**
 * Google gtag.js（GA4 + Google Ads）Provider。
 * 支持测量 ID（G-XXX）、广告 ID（AW-XXX）、转化标签（AW-XXX/label）与增强型转化 user_data。
 */
import type {
  GoogleGtagConfig,
  GtagFunction,
  PixelProvider,
  ProviderTrackResult,
} from '../types.js'
import { debugLog } from '../core/config.js'
import { isBrowser, joinPixelIds, loadScript } from '../core/env.js'
import { hasGoogleGtagConfig, resolveGoogleGtagConfig } from '../core/integrations.js'
import { buildGtagItems, resolveSearchQuery, roundMoney, stripGid } from '../core/normalize.js'

const GTAG_SCRIPT_ID = 'google-gtag-js'
const GTAG_INLINE_SCRIPT_ID = 'google-gtag-inline'

export type GoogleProviderOptions = GoogleGtagConfig

function ensureDataLayer(): GtagFunction {
  window.dataLayer = window.dataLayer || []
  if (typeof window.gtag !== 'function') {
    window.gtag = function gtag(...args: unknown[]) {
      window.dataLayer?.push(args)
    }
  }
  return window.gtag
}

function escapeIdForInlineScript(id: string): string {
  return id.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

function buildInlineGtagScriptContent(config: GoogleGtagConfig): string {
  const lines = [
    'window.dataLayer = window.dataLayer || [];',
    'function gtag(){dataLayer.push(arguments);}',
    "gtag('js', new Date());",
  ]
  for (const measurementId of config.measurementIds) {
    lines.push(`gtag('config', '${escapeIdForInlineScript(measurementId)}');`)
  }
  for (const adsId of config.adsIds) {
    lines.push(
      `gtag('config', '${escapeIdForInlineScript(adsId)}', { allow_enhanced_conversions: true });`,
    )
  }
  return lines.join('\n')
}

function injectInlineGtagScript(config: GoogleGtagConfig): GtagFunction {
  const head = document.head || document.getElementsByTagName('head')[0]
  if (!head) throw new Error('document.head not found')

  const configured = window.__googleConfiguredIds ?? (window.__googleConfiguredIds = new Set())
  const existingInline = document.getElementById(GTAG_INLINE_SCRIPT_ID)

  if (!existingInline) {
    const inline = document.createElement('script')
    inline.id = GTAG_INLINE_SCRIPT_ID
    inline.textContent = buildInlineGtagScriptContent(config)
    head.appendChild(inline)
    config.measurementIds.forEach((id) => configured.add(id))
    config.adsIds.forEach((id) => configured.add(id))
    return ensureDataLayer()
  }

  // 内联脚本已注入过：对新增的 measurementId / adsId 通过 gtag('config', ...) 增量生效
  const gtag = ensureDataLayer()
  for (const measurementId of config.measurementIds) {
    if (configured.has(measurementId)) continue
    gtag('config', measurementId)
    configured.add(measurementId)
  }
  for (const adsId of config.adsIds) {
    if (configured.has(adsId)) continue
    gtag('config', adsId, { allow_enhanced_conversions: true })
    configured.add(adsId)
  }
  return gtag
}

/** 设置增强型转化 user_data（email / phone）。 */
export function setGoogleGtagUserData(params: { email?: string; phone?: string }): void {
  if (!isBrowser()) return
  const gtag = window.gtag
  if (typeof gtag !== 'function') return

  const userData: Record<string, string> = {}
  const email = params.email?.trim().toLowerCase()
  if (email) userData.email = email
  const phone = params.phone?.replace(/\D/g, '')
  if (phone) userData.phone_number = phone

  if (Object.keys(userData).length > 0) {
    gtag('set', 'user_data', userData)
  }
}

function loadGoogleGtag(normalized: GoogleGtagConfig): void {
  if (!isBrowser()) return
  if (normalized.measurementIds.length === 0 && normalized.adsIds.length === 0) return

  const head = document.head || document.getElementsByTagName('head')[0]
  if (!head) return

  injectInlineGtagScript(normalized)
  window.__googleGtagConfig = normalized

  const loadId = normalized.measurementIds[0] || normalized.adsIds[0]
  // gtag / dataLayer 队列已同步就绪，外部 gtag.js 非阻塞加载，避免网络慢或被拦截时卡住事件派发
  loadScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(loadId)}`, {
    id: GTAG_SCRIPT_ID,
    insertBeforeFirst: false,
    onError: (err) => {
      console.warn('[pixel-sdk] Google gtag.js 加载失败:', err)
    },
  })
}

/** 创建 Google gtag（GA4 + Google Ads）Provider。 */
export function google(options: GoogleProviderOptions): PixelProvider | null {
  if (!options || !hasGoogleGtagConfig(options)) return null
  const normalized = resolveGoogleGtagConfig(options)
  if (normalized.measurementIds.length === 0 && normalized.adsIds.length === 0) return null

  return {
    name: 'google',
    pixelIdForLog: joinPixelIds([...normalized.measurementIds, ...normalized.adsIds]),

    init() {
      return loadGoogleGtag(normalized)
    },

    pageview(): ProviderTrackResult {
      const gtag = window.gtag
      if (typeof gtag !== 'function') {
        return { status: 'sdk_missing', platformEvent: 'page_view', reason: 'handle_not_ready' }
      }
      gtag('event', 'page_view')
      return { status: 'success', platformEvent: 'page_view' }
    },

    track(event): ProviderTrackResult {
      const gtag = window.gtag
      if (typeof gtag !== 'function') {
        return { status: 'sdk_missing', platformEvent: event.name, reason: 'handle_not_ready' }
      }

      const p = event.params
      const value = roundMoney(p.value)
      const currency = p.currency || 'USD'

      switch (event.name) {
        case 'begin_checkout': {
          const items = buildGtagItems(p.items, { id: '0', name: 'Product', price: value, quantity: 1 })
          gtag('event', 'begin_checkout', { currency, value, items })
          return { status: 'success', platformEvent: 'begin_checkout' }
        }

        case 'product_view': {
          const id = stripGid(p.productId) || p.productId || '0'
          const items = buildGtagItems(p.items, {
            id,
            name: p.productName || p.name || 'Product',
            price: value,
            quantity: 1,
          })
          gtag('event', 'view_item', { currency, value, items })
          return { status: 'success', platformEvent: 'view_item' }
        }

        case 'add_to_cart': {
          const id = stripGid(p.productId) || p.productId || '0'
          const items = buildGtagItems(p.items, {
            id,
            name: p.productName || p.name || 'Product',
            price: value,
            quantity: 1,
          })
          gtag('event', 'add_to_cart', { currency, value, items })
          return { status: 'success', platformEvent: 'add_to_cart' }
        }

        case 'search': {
          gtag('event', 'search', { search_term: resolveSearchQuery(p) })
          return { status: 'success', platformEvent: 'search' }
        }

        case 'add_payment_info': {
          setGoogleGtagUserData({ email: p.email, phone: p.phone })
          const items = buildGtagItems(p.items, { id: '0', name: 'Product', price: value, quantity: 1 })
          gtag('event', 'add_payment_info', {
            currency,
            value,
            items,
            payment_type: p.paymentType,
          })
          return { status: 'success', platformEvent: 'add_payment_info' }
        }

        case 'purchase': {
          setGoogleGtagUserData({ email: p.email, phone: p.phone })
          const transactionId = event.checkoutId || event.orderId || event.eventId
          const items = buildGtagItems(p.items, {
            id: event.orderId || transactionId || '0',
            name: p.productName || p.name || 'Product',
            price: value,
            quantity: 1,
          })
          gtag('event', 'purchase', {
            transaction_id: transactionId,
            value,
            currency,
            items,
            shipping: roundMoney(p.shipping ?? 0),
            tax: roundMoney(p.tax ?? 0),
          })

          for (const sendTo of normalized.conversionSendToList) {
            gtag('event', 'conversion', {
              transaction_id: transactionId,
              send_to: sendTo,
              value,
              currency,
            })
          }
          debugLog('Google gtag purchase/conversion tracked:', event.orderId)
          return { status: 'success', platformEvent: 'purchase' }
        }

        default:
          return false
      }
    },
  }
}
