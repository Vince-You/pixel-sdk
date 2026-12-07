/** Google gtag.js（GA4 + Google Ads）加载与用户数据设置。 */
import { resolveGoogleGtagConfig } from '../core/integrations.js'

const GTAG_SCRIPT_ID = 'google-gtag-js'
const GTAG_INLINE_SCRIPT_ID = 'google-gtag-inline'

function ensureDataLayer() {
  window.dataLayer = window.dataLayer || []
  if (typeof window.gtag !== 'function') {
    window.gtag = function gtag(...args) {
      window.dataLayer.push(args)
    }
  }
  return window.gtag
}

function hasGoogleGtagConfig(config) {
  if (!config) return false
  return (
    config.measurementIds.length > 0 ||
    config.adsIds.length > 0 ||
    config.conversionSendToList.length > 0
  )
}

/** 转义后写入内联 script，防止注入。 */
function escapeIdForInlineScript(id) {
  return id.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

/** 注入与 Google 官方一致的内联脚本（页面中可见 gtag('config', ...)）。 */
function buildInlineGtagScriptContent(config) {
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

function injectInlineGtagScript(config) {
  const head = document.head || document.getElementsByTagName('head')[0]
  if (!head) throw new Error('document.head not found')

  const content = buildInlineGtagScriptContent(config)
  let inline = document.getElementById(GTAG_INLINE_SCRIPT_ID)

  if (inline) {
    inline.textContent = content
  } else {
    inline = document.createElement('script')
    inline.id = GTAG_INLINE_SCRIPT_ID
    inline.textContent = content
    head.appendChild(inline)
  }

  // CSP / 动态内联可能不执行 `function gtag()`；JS 队列保证 handle 一定是 function
  return ensureDataLayer()
}

/**
 * 动态加载 gtag.js（官方两段式：async js + 内联 gtag('config')）。
 * 仅需 measurementIds 或 adsIds 之一即可。
 */
export function loadGoogleGtagPixel(config) {
  if (typeof window === 'undefined') return Promise.resolve(null)
  if (!config || !hasGoogleGtagConfig(config)) return Promise.resolve(null)

  const normalized = resolveGoogleGtagConfig(config)

  if (normalized.measurementIds.length === 0 && normalized.adsIds.length === 0) {
    return Promise.resolve(null)
  }

  const head = document.head || document.getElementsByTagName('head')[0]
  if (!head) {
    console.error('[Google gtag] document.head 不存在，无法注入脚本')
    return Promise.resolve(null)
  }

  let gtag
  try {
    gtag = injectInlineGtagScript(normalized)
    window.__googleGtagConfig = normalized
  } catch (err) {
    console.error('[Google gtag] 内联脚本注入失败:', err)
    return Promise.resolve(null)
  }

  const loadId = normalized.measurementIds[0] || normalized.adsIds[0]
  const existing = document.getElementById(GTAG_SCRIPT_ID)
  if (existing) return Promise.resolve(gtag)

  return new Promise((resolve) => {
    const script = document.createElement('script')
    script.id = GTAG_SCRIPT_ID
    script.async = true
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(loadId)}`
    script.onload = () => resolve(gtag)
    script.onerror = (err) => {
      console.error('[Google gtag] gtag.js 加载失败:', err)
      // 内联 config 已写入 dataLayer，仍返回 gtag 供事件上报
      resolve(gtag)
    }
    head.appendChild(script)
  })
}

/** 设置增强型转化 user_data（email / phone）。 */
export function setGoogleGtagUserData(params) {
  if (typeof window === 'undefined') return
  const gtag = window.gtag
  if (typeof gtag !== 'function') return

  const userData = {}
  const email = params.email?.trim().toLowerCase()
  if (email) userData.email = email
  const phone = params.phone?.replace(/\D/g, '')
  if (phone) userData.phone_number = phone

  if (Object.keys(userData).length > 0) {
    gtag('set', 'user_data', userData)
  }
}

export function getGoogleGtag() {
  if (typeof window === 'undefined') return null
  const gtag = window.gtag
  return typeof gtag === 'function' ? gtag : null
}

export function getGoogleGtagConfig() {
  if (typeof window === 'undefined') return null
  return window.__googleGtagConfig ?? null
}

export function isGoogleGtagLoaded() {
  return getGoogleGtag() != null && !!document.getElementById(GTAG_INLINE_SCRIPT_ID)
}
