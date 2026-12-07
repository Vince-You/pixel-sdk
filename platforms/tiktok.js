/** TikTok Pixel 动态加载。 */
import { appendScript } from '../core/env.js'

export function loadTikTokPixel(pixelIds, onLoad) {
  if (typeof window === 'undefined') return null

  if (window.ttq) {
    if (onLoad) onLoad()
    return window.ttq
  }

  // 过滤空或无效 ID（避免 TikTok 报 "Invalid pixel ID"）
  const raw = Array.isArray(pixelIds) ? pixelIds : [pixelIds]
  const pixelIdArray = raw
    .filter(
      (id) => typeof id === 'string' && id.trim() !== '' && /^[A-Za-z0-9_-]{8,32}$/.test(id.trim()),
    )
    .map((id) => id.trim())

  if (pixelIdArray.length === 0) return null

  const existingScript = document.querySelector('script[src*="analytics.tiktok.com"]')
  if (existingScript) {
    if (onLoad) {
      const checkInterval = setInterval(() => {
        if (window.ttq) {
          clearInterval(checkInterval)
          onLoad()
        }
      }, 100)
      setTimeout(() => clearInterval(checkInterval), 5000)
    }
    return window.ttq
  }

  const script = document.createElement('script')
  script.type = 'text/javascript'
  script.async = true

  const loadScripts = pixelIdArray.map((pixelId) => `ttq.load('${pixelId}');`).join('\n    ')
  script.innerHTML = `
    !function (w, d, t) {
      w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(
    var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e},ttq.load=function(e,n){var r="https://analytics.tiktok.com/i18n/pixel/events.js",o=n&&n.partner;ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=r,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};n=document.createElement("script")
    ;n.type="text/javascript",n.async=!0,n.src=r+"?sdkid="+e+"&lib="+t;e=document.getElementsByTagName("script")[0];e.parentNode.insertBefore(n,e)};

    ${loadScripts}
    ttq.page();

    if (window.tiktokPixelLoaded) {
      window.tiktokPixelLoaded();
    }
    }(window, document, 'ttq');
  `

  if (onLoad) window.tiktokPixelLoaded = onLoad

  script.onerror = (error) => {
    console.error('Failed to load TikTok pixel script:', error)
  }

  appendScript(script)

  script.onload = () => {
    if (onLoad) onLoad()
  }

  return window.ttq
}

export function isTikTokPixelLoaded() {
  if (typeof window === 'undefined') return false
  const ttq = window.ttq
  if (!ttq) return false
  if (typeof ttq.track !== 'function') return false
  if (!ttq._i || Object.keys(ttq._i).length === 0) return false
  return true
}

export function getTikTokPixel() {
  if (typeof window === 'undefined') return null
  return window.ttq
}
