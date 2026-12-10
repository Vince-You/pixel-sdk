/**
 * MediaGo Pixel Provider。
 * @see https://business.mediago.io/platform/helpCenter/conversionTrackingSection#qa100050
 */
import type { PixelProvider, ProviderTrackResult } from '../types.js'
import { debugLog } from '../core/config.js'
import { isBrowser, joinPixelIds, loadScript, toIdList } from '../core/env.js'
import { roundMoney } from '../core/normalize.js'

const MEDIAGO_SCRIPT_SRC = 'https://cdn.mediago.io/js/pixel.js'
const MEDIAGO_SCRIPT_ID = 'pixel_megoaa_script'

/** S2S / 像素转化类型映射（官方 Table 1.1）。 */
export const MEDIAGO_CONVERSION_TYPE = {
  ViewContent: 1,
  AddToCart: 4,
  AddPaymentInfo: 5,
  StartCheckout: 7,
  Purchase: 8,
} as const

export interface MediaGoProviderOptions {
  /** MediaGo Ad ID 列表（acid） */
  adIds: string | string[]
  /** 与 adIds 一一对应的账号名列表 */
  accountNames?: string[]
}

interface MediaGoAccount {
  acid: string
  accountName: string
}

function ensureQueue(): Record<string, unknown>[] {
  if (!Array.isArray(window._megoaa)) window._megoaa = []
  return window._megoaa
}

function pushEvent(
  accounts: MediaGoAccount[],
  eventName: string | null,
  params: Record<string, unknown>,
): boolean {
  if (!isBrowser() || accounts.length === 0) return false
  const queue = ensureQueue()
  const cleaned = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  )

  let fired = false
  for (const account of accounts) {
    try {
      const payload: Record<string, unknown> = { type: 'event', acid: account.acid, ...cleaned }
      if (eventName) payload.name = eventName
      if (account.accountName) payload.accountname = account.accountName
      queue.push(payload)
      fired = true
    } catch (error) {
      console.error('[pixel-sdk] MediaGo track error:', error)
    }
  }
  return fired
}

/** 创建 MediaGo Pixel Provider。 */
export function mediago(options: MediaGoProviderOptions): PixelProvider | null {
  const adIds = toIdList(options?.adIds)
  if (!adIds.length) return null

  const names = options.accountNames ?? []
  const accounts: MediaGoAccount[] = adIds.map((acid, index) => ({
    acid,
    accountName: typeof names[index] === 'string' ? names[index].trim() : '',
  }))

  return {
    name: 'mediago',
    pixelIdForLog: joinPixelIds(adIds),

    init() {
      if (!isBrowser()) return
      window.__mediaGoAccounts = accounts
      const queue = ensureQueue()
      const loaded = window.__mediaGoLoadedAcids ?? (window.__mediaGoLoadedAcids = new Set())

      for (const account of accounts) {
        if (loaded.has(account.acid)) continue
        queue.push({ type: 'event', name: 'pageview', acid: account.acid })
        loaded.add(account.acid)
      }

      loadScript(`${MEDIAGO_SCRIPT_SRC}?acid=${encodeURIComponent(accounts[0].acid)}`, {
        id: MEDIAGO_SCRIPT_ID,
      })
      debugLog(`MediaGo Pixel loaded: ${adIds.join(', ')}`)
    },

    pageview(): ProviderTrackResult {
      if (!Array.isArray(window._megoaa)) {
        return { status: 'sdk_missing', platformEvent: 'pageview', reason: 'handle_not_ready' }
      }
      return { status: 'success', platformEvent: 'pageview' }
    },

    track(event): ProviderTrackResult {
      if (!Array.isArray(window._megoaa)) {
        return { status: 'sdk_missing', platformEvent: event.name, reason: 'handle_not_ready' }
      }

      const value = roundMoney(event.params.value)
      const currency = event.params.currency || 'USD'

      switch (event.name) {
        case 'begin_checkout': {
          // MediaGo 无独立 Start Checkout 名称，通过 conversionType=7 区分
          const fired = pushEvent(accounts, null, {
            value,
            currency,
            importantInTotalConversion: 0,
            conversionType: MEDIAGO_CONVERSION_TYPE.StartCheckout,
          })
          return fired ? { status: 'success', platformEvent: 'InitiateCheckout' } : false
        }

        case 'product_view': {
          const fired = pushEvent(accounts, 'view_content', {
            value,
            currency,
            importantInTotalConversion: 0,
            conversionType: MEDIAGO_CONVERSION_TYPE.ViewContent,
          })
          return fired ? { status: 'success', platformEvent: 'view_content' } : false
        }

        case 'add_to_cart': {
          const fired = pushEvent(accounts, 'add_to_cart', {
            value,
            currency,
            importantInTotalConversion: 0,
            conversionType: MEDIAGO_CONVERSION_TYPE.AddToCart,
          })
          return fired ? { status: 'success', platformEvent: 'add_to_cart' } : false
        }

        case 'add_payment_info': {
          const fired = pushEvent(accounts, 'add_payment_info', {
            value,
            currency,
            importantInTotalConversion: 0,
            conversionType: MEDIAGO_CONVERSION_TYPE.AddPaymentInfo,
          })
          return fired ? { status: 'success', platformEvent: 'add_payment_info' } : false
        }

        case 'purchase': {
          const fired = pushEvent(accounts, 'purchase', {
            value,
            currency,
            importantInTotalConversion: 1,
            conversionType: MEDIAGO_CONVERSION_TYPE.Purchase,
          })
          return fired ? { status: 'success', platformEvent: 'Purchase' } : false
        }

        default:
          return false
      }
    },
  }
}
