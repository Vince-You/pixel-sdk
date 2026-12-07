/**
 * MediaGo Pixel 加载与事件上报。
 * @see https://business.mediago.io/platform/helpCenter/conversionTrackingSection#qa100050
 * 后端字段：mediaGoAdIds -> acid；mediaGoAccountNames -> 与 Ad ID 一一对应的账号名
 */
import { insertBeforeFirstScript } from '../core/env.js'

const MEDIAGO_PIXEL_SCRIPT_SRC = 'https://cdn.mediago.io/js/pixel.js'
const MEDIAGO_SCRIPT_ID = 'pixel_megoaa_script'

/** S2S / 像素转化类型映射（官方 Table 1.1）。 */
export const MEDIAGO_CONVERSION_TYPE = {
  ViewContent: 1,
  AddToCart: 4,
  AddPaymentInfo: 5,
  StartCheckout: 7,
  Purchase: 8,
}

function ensureQueue() {
  if (!Array.isArray(window._megoaa)) window._megoaa = []
  return window._megoaa
}

function getAccounts() {
  if (typeof window === 'undefined') return []
  return window.__mediaGoAccounts || []
}

export function loadMediaGoPixel(adIds, accountNames = []) {
  return new Promise((resolve, reject) => {
    try {
      if (typeof window === 'undefined') {
        reject(new Error('MediaGo Pixel can only be loaded in browser environment'))
        return
      }

      const accounts = (adIds || [])
        .map((id, index) => ({
          acid: typeof id === 'string' ? id.trim() : String(id ?? '').trim(),
          accountName:
            typeof accountNames?.[index] === 'string' ? accountNames[index].trim() : '',
        }))
        .filter((a) => Boolean(a.acid))

      if (accounts.length === 0) {
        reject(new Error('MediaGo Ad IDs are required'))
        return
      }

      window.__mediaGoAccounts = accounts
      const queue = ensureQueue()

      const loaded = window.__mediaGoLoadedAcids || (window.__mediaGoLoadedAcids = new Set())

      accounts.forEach((account) => {
        if (loaded.has(account.acid)) return
        // base code：每个 acid 在加载时触发 pageview
        queue.push({ type: 'event', name: 'pageview', acid: account.acid })
        loaded.add(account.acid)
      })

      if (!document.getElementById(MEDIAGO_SCRIPT_ID)) {
        const script = document.createElement('script')
        script.async = true
        script.id = MEDIAGO_SCRIPT_ID
        script.src = `${MEDIAGO_PIXEL_SCRIPT_SRC}?acid=${encodeURIComponent(accounts[0].acid)}`
        insertBeforeFirstScript(script)
      }

      console.log(`MediaGo Pixel loaded: ${accounts.map((a) => a.acid).join(', ')}`)
      resolve(queue)
    } catch (error) {
      console.error('Failed to load MediaGo Pixel:', error)
      reject(error)
    }
  })
}

export function getMediaGoQueue() {
  if (typeof window === 'undefined') return null
  const queue = window._megoaa
  return Array.isArray(queue) ? queue : null
}

/** 对所有已配置的 acid 触发一次事件。 */
export function trackMediaGoEvent(eventName, params) {
  if (typeof window === 'undefined') return false
  const accounts = getAccounts()
  if (accounts.length === 0) return false

  const queue = ensureQueue()
  const cleanedParams = params
    ? Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
      )
    : {}

  let fired = false
  accounts.forEach((account) => {
    try {
      const payload = { type: 'event', acid: account.acid, ...cleanedParams }
      if (eventName) payload.name = eventName
      if (account.accountName) payload.accountname = account.accountName
      queue.push(payload)
      fired = true
    } catch (error) {
      console.error('MediaGo pixel track error:', error)
    }
  })
  return fired
}

export function isMediaGoPixelLoaded() {
  return getAccounts().length > 0 && getMediaGoQueue() != null
}
