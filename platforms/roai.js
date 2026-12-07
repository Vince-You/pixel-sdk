/** ROAI(BrainX) Pixel 加载。 */
import { insertBeforeFirstScript } from '../core/env.js'

export function loadRoaiPixel(measurementIds) {
  return new Promise((resolve, reject) => {
    try {
      if (typeof window === 'undefined') {
        reject(new Error('ROAI Pixel can only be loaded in browser environment'))
        return
      }

      // 已加载：重新记录 measurement ID 后直接复用
      if (window.roai && window.trackingQueue) {
        window.__roaiMeasurementIds = measurementIds
        resolve(window.roai)
        return
      }

      window.trackingQueue = window.trackingQueue || []
      window.__roaiMeasurementIds = measurementIds

      const script = document.createElement('script')
      script.async = true
      script.src = 'https://cdn.roaitech.ai/dsp-sdk/js/BrainX-latest.min.js'

      script.onerror = (error) => {
        console.error('Failed to load ROAI Pixel script:', error)
        reject(error)
      }

      script.onload = () => {
        if (window.roai && typeof window.roai === 'function') {
          resolve(window.roai)
          return
        }

        // 外部脚本没有定义 window.roai 时，用内联脚本兜底
        const inlineScript = document.createElement('script')
        inlineScript.innerHTML = `
          window.trackingQueue = window.trackingQueue || [];
          function roai(){var e,n,o,t,a,r,i,c,u,s,h,p;if(window.trackingQueue.push(arguments),"config"===arguments[0])try{for(e=atob("aHR0cHM6Ly90cmFja2luZy5yb2FpdGVjaC5haS9hcGkvZXhwL2xvZw=="),n=null!=arguments[1]?String(arguments[1]):"",o=function(e){var n,o,t,a,r,i,c;for("?"===(e=e||"").charAt(0)&&(e=e.substring(1)),n=e.split("&"),o=[],t=0;t<n.length;t++)if(a=n[t]){i=(r=a.indexOf("="))>-1?a.substring(0,r):a,c=r>-1?a.substring(r+1):"";try{c=decodeURIComponent(c.split("+").join(" "))}catch(e){}o.push({key:i,value:c})}return o}(location.search),t=!1,a="",r=0;r<o.length;r++)if("bid_id"===o[r].key){t=!!o[r].value,a=o[r].value;break}if((i=[]).push("measurement_id="+encodeURIComponent(n)),i.push("location="+encodeURIComponent(location.href)),i.push("referrer="+encodeURIComponent(document.referrer||"")),i.push("event_name="+encodeURIComponent("page_view")),t)for(c=0;c<o.length;c++)i.push((u=o[c]).key+"="+encodeURIComponent(u.value||""));else i.push("bid_id="+encodeURIComponent(a));i.push("_r="+Date.now()),s=i.join("&"),h=!1,p=e+"?"+s;try{navigator&&"function"==typeof navigator.sendBeacon&&(h=navigator.sendBeacon(p))}catch(e){}h||((new Image).src=p)}catch(e){}}
          window.roai = roai;
          window.roai('config', '${measurementIds.join(',')}', {});
          window.roai('consent', 'update', {
            ad_user_data: 'granted',
            analytics_storage: 'granted'
          });
        `

        document.head.appendChild(inlineScript)

        setTimeout(() => {
          if (window.roai && typeof window.roai === 'function') {
            resolve(window.roai)
          } else {
            console.error('ROAI Pixel function not found after inline script execution')
            reject(new Error('ROAI Pixel function not found after inline script execution'))
          }
        }, 0)
      }

      insertBeforeFirstScript(script)
    } catch (error) {
      console.error('Failed to load ROAI Pixel:', error)
      reject(error)
    }
  })
}

export function isRoaiPixelLoaded() {
  if (typeof window === 'undefined') return false
  return !!(window.roai && window.trackingQueue && Array.isArray(window.trackingQueue))
}

export function getRoaiPixel() {
  if (typeof window === 'undefined') return null
  return window.roai || null
}
