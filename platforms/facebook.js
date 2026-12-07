/** Facebook(Meta) Pixel 动态加载。不自动触发 PageView，由调用方决定时机。 */
import { appendScript } from '../core/env.js'

export function loadFacebookPixel(pixelIds, onLoad) {
  if (typeof window === 'undefined') return null

  if (window.fbq) {
    if (onLoad) onLoad()
    return window.fbq
  }

  if (!pixelIds || pixelIds.length === 0) return null

  const existingScript = document.querySelector('script[src*="fbevents.js"]')
  if (existingScript) {
    if (onLoad) {
      const checkInterval = setInterval(() => {
        if (window.fbq) {
          clearInterval(checkInterval)
          onLoad()
        }
      }, 100)
      setTimeout(() => clearInterval(checkInterval), 5000)
    }
    return window.fbq
  }

  const script = document.createElement('script')
  script.type = 'text/javascript'
  script.async = true
  const initScripts = pixelIds.map((pixelId) => `fbq('init', '${pixelId}');`).join('\n')
  script.innerHTML = `
    (function() {
      if (window.fbq && window.fbq._fbPixelInitialized_${pixelIds.join('_')}) {
        if (window.facebookPixelLoaded) {
          window.facebookPixelLoaded();
        }
        return;
      }

      !function(f,b,e,v,n,t,s)
      {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
      n.callMethod.apply(n,arguments):n.queue.push(arguments)};
      if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
      n.queue=[];t=b.createElement(e);t.async=!0;
      t.src=v;s=b.getElementsByTagName(e)[0];
      s.parentNode.insertBefore(t,s)}(window, document,'script',
      'https://connect.facebook.net/en_US/fbevents.js');

      ${initScripts}
      // 不在这里自动触发 PageView：时机由调用方控制，避免重复触发

      if (!window.fbq._fbPixelInitialized) {
        window.fbq._fbPixelInitialized = {};
      }
      window.fbq._fbPixelInitialized_${pixelIds.join('_')} = true;

      if (window.facebookPixelLoaded) {
        window.facebookPixelLoaded();
      }
    })();
  `

  if (onLoad) window.facebookPixelLoaded = onLoad

  script.onerror = (error) => {
    console.error('Failed to load Facebook pixel script:', error)
  }

  // 不加 noscript：它会被 Pixel Helper 判为额外的 PageView
  appendScript(script)

  script.onload = () => {
    if (onLoad) onLoad()
  }

  return window.fbq
}

export function isFacebookPixelLoaded() {
  if (typeof window === 'undefined') return false
  const fbq = window.fbq
  if (!fbq) return false
  if (typeof fbq.track !== 'function') return false
  if (!fbq.loaded) return false
  return true
}

export function getFacebookPixel() {
  if (typeof window === 'undefined') return null
  return window.fbq
}
