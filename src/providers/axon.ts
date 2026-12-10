/**
 * Axon (AppLovin) Pixel Provider。
 * @see https://support.axon.ai/zh/growth/promoting-your-websites/axon-pixel-integration/google-tag-manager/
 * 自包含 stub 加载、extensionCode 提取、_axwrt cookie 同步、商品/支付方式规范化与 postbackValuePercentage 折算。
 */
import type { AxonGlobalFunction, PixelProvider, ProviderTrackResult } from '../types.js'
import { appendScript, isBrowser, joinPixelIds, loadScript } from '../core/env.js'
import {
  buildAxonItems,
  mapAxonPaymentType,
  normalizePhone,
  resolvePixelUserId,
  resolveSearchQuery,
  roundMoney,
  stripGid,
} from '../core/normalize.js'

const AXON_SCRIPT_URLS = [
  'https://s.axon.ai/pixel.js',
  'https://res4.applovin.com/p/l/loader.iife.js',
] as const

export interface AxonProviderOptions {
  /** AppLovin Event Key */
  eventKey: string
  /** 可选扩展脚本代码（支持直接 JS 或包含 <script> 标签的 HTML 片段） */
  extensionCode?: string
  /** 商品类目 ID（来自 applovinPixelInputs[0].productCategory），默认 '166' */
  productCategory?: string | number
  /** 商品品牌（来自 applovinPixelInputs[0].productVendor），默认 'none' */
  productVendor?: string
  /** Purchase 回传金额百分比（默认 100） */
  postbackValuePercentage?: number | string
}

function getDomainForCookie(): string {
  const hostname = window.location.hostname
  const parts = hostname.split('.')
  return parts.length >= 2 ? '.' + parts.slice(-2).join('.') : '.' + hostname
}

function getCookie(name: string): string | null {
  const cookies = String(document.cookie || '').split('; ')
  for (const cookie of cookies) {
    const idx = cookie.indexOf('=')
    if (idx < 0) continue
    if (cookie.slice(0, idx) === name) {
      try {
        return decodeURIComponent(cookie.slice(idx + 1))
      } catch {
        return cookie.slice(idx + 1)
      }
    }
  }
  return null
}

function setCookie(name: string, value: string): void {
  const expirationDate = new Date()
  expirationDate.setDate(expirationDate.getDate() + 365)
  document.cookie = `${name}=${value}; expires=${expirationDate.toUTCString()}; domain=${getDomainForCookie()}; path=/; SameSite=Lax`
}

/** 将 _axwrt cookie 同步为主域名下的 axwrt cookie。 */
function syncAxwrtCookie(): void {
  try {
    const axwrtValue = getCookie('_axwrt')
    if (axwrtValue !== null) setCookie('axwrt', axwrtValue)
  } catch (err) {
    console.warn('[pixel-sdk] Sync axwrt cookie error:', err)
  }
}

/** 从可能包含 <script>…</script> 的 HTML 片段中提取纯内联 JS。 */
function normalizeInlineScriptCode(code?: string): string {
  const raw = String(code || '').trim()
  if (!raw) return ''
  if (raw.charAt(0) !== '<') return raw
  const parts: string[] = []
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(raw))) {
    const body = String(m[1] || '').trim()
    if (body) parts.push(body)
  }
  return parts.join('\n')
}

function ensureAxonStub(eventKey: string): AxonGlobalFunction {
  window.AXON_EVENT_KEY = eventKey
  if (window.axon) return window.axon

  const a = function (...args: unknown[]) {
    if (a.performOperation) {
      a.performOperation.apply(a, args)
    } else {
      a.operationQueue.push(args)
    }
  } as AxonGlobalFunction

  a.operationQueue = []
  a.ts = Date.now()
  a.eventKey = eventKey
  window.axon = a

  for (const src of AXON_SCRIPT_URLS) {
    loadScript(src)
  }

  a('init')
  return a
}

function callAxon(
  axonFn: AxonGlobalFunction,
  eventName: string,
  eventData?: Record<string, unknown>,
  options?: Record<string, unknown>,
): void {
  const data = eventData !== undefined ? eventData : {}
  if (options && Object.keys(options).length > 0) {
    axonFn('track', eventName, data, options)
  } else if (eventName === 'page_view') {
    axonFn('track', 'page_view')
  } else {
    axonFn('track', eventName, data)
  }
}

/** 创建 Axon (AppLovin) Pixel Provider。 */
export function axon(options: AxonProviderOptions): PixelProvider | null {
  const eventKey = String(options?.eventKey ?? '').trim()
  if (!eventKey) return null

  const categoryBrand = {
    item_category_id: String(options.productCategory ?? 166),
    item_brand: String(options.productVendor ?? 'none'),
  }
  const postbackRatio = Math.abs(Number(options.postbackValuePercentage || 100)) / 100

  return {
    name: 'axon',
    pixelIdForLog: joinPixelIds([eventKey]),

    init() {
      if (!isBrowser()) return

      if (window.axon?.performOperation) {
        syncAxwrtCookie()
        return
      }

      if (!window.__axonExtensionInjected) {
        const extensionJs = normalizeInlineScriptCode(options.extensionCode)
        if (extensionJs) {
          const extScript = document.createElement('script')
          extScript.type = 'text/javascript'
          extScript.text = extensionJs
          appendScript(extScript)
          window.__axonExtensionInjected = true
        } else if (options.extensionCode?.trim()) {
          console.warn(
            '[pixel-sdk] Axon extensionCode looks like HTML without extractable <script>; skipped',
          )
        }
      }

      ensureAxonStub(eventKey)
      syncAxwrtCookie()
      setTimeout(syncAxwrtCookie, 2000)
    },

    pageview(event): ProviderTrackResult {
      const fn = window.axon
      if (typeof fn !== 'function') {
        return { status: 'sdk_missing', platformEvent: 'page_view', reason: 'handle_not_ready' }
      }
      callAxon(fn, 'page_view', {}, { dedupe_id: event.eventId })
      return { status: 'success', platformEvent: 'page_view' }
    },

    track(event): ProviderTrackResult {
      const fn = window.axon
      if (typeof fn !== 'function') {
        return { status: 'sdk_missing', platformEvent: event.name, reason: 'handle_not_ready' }
      }

      const p = event.params
      const value = roundMoney(p.value)
      const currency = p.currency || 'USD'

      switch (event.name) {
        case 'begin_checkout': {
          const items = buildAxonItems(
            p.items,
            { id: '0', name: 'Product', price: value, quantity: 1 },
            categoryBrand,
          )
          const userId = resolvePixelUserId()
          callAxon(
            fn,
            'begin_checkout',
            {
              currency,
              value,
              items,
              ...(userId ? { user_data: { user_id: userId } } : {}),
            },
            { dedupe_id: event.eventId },
          )
          return { status: 'success', platformEvent: 'begin_checkout' }
        }

        case 'product_view': {
          const normalizedProductId = stripGid(p.productId) || p.productId || '0'
          const items = buildAxonItems(
            p.items,
            { id: normalizedProductId, name: p.productName || p.name || 'Product', price: value, quantity: 1 },
            categoryBrand,
          )
          const userId = resolvePixelUserId()
          callAxon(
            fn,
            'view_item',
            {
              currency,
              value,
              items,
              ...(userId ? { user_data: { user_id: userId } } : {}),
            },
            { dedupe_id: event.eventId },
          )
          return { status: 'success', platformEvent: 'view_item' }
        }

        case 'add_to_cart': {
          const normalizedProductId = stripGid(p.productId) || p.productId || '0'
          const items = buildAxonItems(
            p.items,
            { id: normalizedProductId, name: p.productName || p.name || 'Product', price: value, quantity: 1 },
            categoryBrand,
          )
          const userId = resolvePixelUserId(p.email)
          callAxon(
            fn,
            'add_to_cart',
            {
              currency,
              value,
              items,
              ...(userId ? { user_data: { user_id: userId } } : {}),
            },
            { dedupe_id: event.eventId },
          )
          return { status: 'success', platformEvent: 'add_to_cart' }
        }

        case 'search': {
          const searchPayload: Record<string, unknown> = {
            search_term: resolveSearchQuery(p),
          }
          if (p.items && p.items.length > 0) {
            const results = buildAxonItems(p.items, undefined, categoryBrand)
            // 无真实商品时不传占位 results（避免 item_id=0 污染）
            if (results.length > 0 && results[0].item_id !== '0') {
              searchPayload.results = results
            }
          }
          callAxon(fn, 'search', searchPayload, { dedupe_id: event.eventId })
          return { status: 'success', platformEvent: 'search' }
        }

        case 'add_payment_info': {
          const items = buildAxonItems(
            p.items,
            { id: '0', name: 'Product', price: value, quantity: 1 },
            categoryBrand,
          )
          const email = String(p.email || '').trim().toLowerCase()
          const userId = resolvePixelUserId(email)
          callAxon(
            fn,
            'add_payment_info',
            {
              currency,
              value,
              items,
              user_data: {
                ...(email ? { email } : {}),
                ...(p.phone ? { phone: p.phone } : {}),
                ...(userId ? { user_id: userId } : {}),
              },
              payment_type: mapAxonPaymentType(p.paymentType),
            },
            { dedupe_id: event.eventId },
          )
          return { status: 'success', platformEvent: 'add_payment_info' }
        }

        case 'purchase': {
          const items = buildAxonItems(
            p.items,
            {
              id: event.orderId || event.checkoutId || '0',
              name: p.productName || p.name || 'Product',
              price: value,
              quantity: 1,
            },
            categoryBrand,
          )
          const userData: Record<string, string> = {}
          const normalizedEmail = p.email?.trim().toLowerCase()
          if (normalizedEmail) userData.email = normalizedEmail
          const normalizedPhone = normalizePhone(p.phone, p.countryCode)
          if (normalizedPhone) userData.phone = normalizedPhone
          const userId = resolvePixelUserId(normalizedEmail)
          if (userId) userData.user_id = userId

          if (Object.keys(userData).length === 0) {
            console.warn('[pixel-sdk] Axon purchase user_data 为空（email/phone/user_id 均缺失）')
          }

          const transactionId = String(event.checkoutId || '').trim()
          if (!transactionId) {
            console.warn('[pixel-sdk] Axon purchase 缺少 transaction_id（checkoutId 为空），仍尝试上报')
          }

          callAxon(
            fn,
            'purchase',
            {
              currency,
              value: roundMoney(value * postbackRatio),
              transaction_id: transactionId,
              items,
              shipping: roundMoney(p.shipping ?? 0),
              tax: roundMoney(p.tax ?? 0),
              ...(Object.keys(userData).length > 0 ? { user_data: userData } : {}),
            },
            { dedupe_id: transactionId || event.eventId },
          )
          return { status: 'success', platformEvent: 'purchase' }
        }

        default:
          return false
      }
    },
  }
}
