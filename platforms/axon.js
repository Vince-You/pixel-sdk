/**
 * Axon Pixel（AppLovin）动态加载。
 * 参考: https://support.axon.ai/zh/growth/promoting-your-websites/axon-pixel-integration/google-tag-manager/
 */
import { appendScript } from '../core/env.js'

const AXON_SCRIPT_URLS = [
  'https://s.axon.ai/pixel.js',
  'https://res4.applovin.com/p/l/loader.iife.js',
]

function getDomainForCookie() {
  const hostname = window.location.hostname
  const parts = hostname.split('.')
  return parts.length >= 2 ? '.' + parts.slice(-2).join('.') : '.' + hostname
}

function getCookie(name) {
  const cookies = document.cookie.split('; ')
  for (const cookie of cookies) {
    const [cookieName, cookieValue] = cookie.split('=')
    if (cookieName === name) return decodeURIComponent(cookieValue)
  }
  return null
}

function setCookie(name, value) {
  const expirationDate = new Date()
  expirationDate.setDate(expirationDate.getDate() + 365)
  document.cookie = `${name}=${value}; expires=${expirationDate.toUTCString()}; domain=${getDomainForCookie()}; path=/; SameSite=Lax`
}

/** 将 _axwrt cookie 同步到主域名下的 axwrt cookie。 */
function syncAxwrtCookie() {
  try {
    const axwrtValue = getCookie('_axwrt')
    if (axwrtValue !== null) setCookie('axwrt', axwrtValue)
  } catch (err) {
    console.warn('Sync axwrt cookie error:', err)
  }
}

/**
 * 后台 extensionCode 常粘贴整段 HTML（含 <script>…</script>）。
 * 原样写入 script.text 会报 Unexpected token '<'；提取内联 JS，无法识别则返回空。
 */
function normalizeInlineScriptCode(code) {
  const raw = String(code || '').trim()
  if (!raw) return ''
  if (raw.charAt(0) !== '<') return raw
  const parts = []
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi
  let m
  while ((m = re.exec(raw))) {
    const body = String(m[1] || '').trim()
    if (body) parts.push(body)
  }
  return parts.join('\n')
}

function callAxon(win, eventName, eventData, options) {
  const data = eventData !== undefined ? eventData : {}
  if (options && Object.keys(options).length > 0) {
    win.axon('track', eventName, data, options)
  } else if (eventName === 'page_view') {
    win.axon('track', 'page_view')
  } else {
    win.axon('track', eventName, data)
  }
}

export function loadAxonPixel(eventKey, extnsionCode, onLoad) {
  if (typeof window === 'undefined') {
    return Promise.resolve(() => {})
  }

  const win = window
  if (win.axon && win.axon.performOperation) {
    syncAxwrtCookie()
    if (onLoad) onLoad()
    return Promise.resolve((eventName, eventData, options) =>
      callAxon(win, eventName, eventData, options),
    )
  }

  if (!eventKey || eventKey.trim() === '') {
    return Promise.resolve(() => {})
  }

  return new Promise((resolve) => {
    const extensionJs = normalizeInlineScriptCode(extnsionCode)
    if (extensionJs) {
      const extScript = document.createElement('script')
      extScript.type = 'text/javascript'
      extScript.text = extensionJs
      appendScript(extScript)
    } else if (extnsionCode && extnsionCode.trim()) {
      console.warn('[axonPixel] extensionCode looks like HTML without extractable <script>; skipped')
    }

    win.AXON_EVENT_KEY = eventKey
    const loader = `!function(e,r){var t=${JSON.stringify(AXON_SCRIPT_URLS)};if(!e.axon){var a=e.axon=function(){a.performOperation?a.performOperation.apply(a,arguments):a.operationQueue.push(arguments)};a.operationQueue=[],a.ts=Date.now(),a.eventKey=AXON_EVENT_KEY;for(var n=r.getElementsByTagName("script")[0],o=0;o<t.length;o++){var i=r.createElement("script");i.async=!0,i.src=t[o],n.parentNode.insertBefore(i,n)}}}(window,document);axon("init");`
    const script = document.createElement('script')
    script.type = 'text/javascript'
    script.textContent = loader

    const track = (eventName, eventData, options) => {
      try {
        const data =
          eventData !== undefined && Object.keys(eventData || {}).length > 0 ? eventData : {}
        callAxon(win, eventName, data, options)
      } catch (err) {
        console.warn('Axon pixel track error:', err)
      }
    }

    // 内联脚本不会触发 onload，append 后同步执行完毕，直接 resolve 避免卡住
    appendScript(script)
    win.__axonTrack = track

    // 配置了 Axon 像素时同步 _axwrt → axwrt；SDK 异步写入，延迟再同步一次
    syncAxwrtCookie()
    setTimeout(syncAxwrtCookie, 2000)

    if (onLoad) onLoad()
    resolve(track)
  })
}

export function getAxonPixel() {
  if (typeof window === 'undefined') return null
  const win = window
  if (win.__axonTrack && typeof win.__axonTrack === 'function') return win.__axonTrack
  if (win.axon && typeof win.axon === 'function') {
    return (eventName, eventData, options) => callAxon(win, eventName, eventData, options)
  }
  return null
}
