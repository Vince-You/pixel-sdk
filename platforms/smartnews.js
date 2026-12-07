/**
 * SmartNews Ads Pixel 加载与事件上报。
 * @see https://help-ads.smartnews.com/en/item-3056/
 * 调用方式：SmartnewsAds.p(pixelTagId, eventName, params?)
 */
import { insertBeforeFirstScript } from '../core/env.js'

const SMARTNEWS_PIXEL_SCRIPT_SRC = 'https://cdn.smartnews-ads.com/i/pixel.js'

/** 注入 base code 并返回 SmartnewsAds.p（与官方代码段一致，带队列占位）。 */
function setupSmartNewsAds() {
  const win = window
  win.SmartnewsAds = win.SmartnewsAds || {}
  if (!win.SmartnewsAds.p) {
    const p = function (...args) {
      p.callMethod ? p.callMethod.apply(p, args) : p.queue.push(args)
    }
    p.push = p
    p.version = '1.0.1'
    p.queue = []
    win.SmartnewsAds.p = p

    const script = document.createElement('script')
    script.async = true
    script.src = SMARTNEWS_PIXEL_SCRIPT_SRC
    insertBeforeFirstScript(script)
  }
  return win.SmartnewsAds.p
}

function getLoadedPixelTagIds() {
  if (!window.__smartNewsLoadedPixelTagIds) {
    window.__smartNewsLoadedPixelTagIds = new Set()
  }
  return window.__smartNewsLoadedPixelTagIds
}

export function loadSmartNewsPixel(pixelTagIds) {
  return new Promise((resolve, reject) => {
    try {
      if (typeof window === 'undefined') {
        reject(new Error('SmartNews Pixel can only be loaded in browser environment'))
        return
      }

      const validPixelTagIds = (pixelTagIds || [])
        .map((id) => (typeof id === 'string' ? id.trim() : ''))
        .filter(Boolean)
      if (validPixelTagIds.length === 0) {
        reject(new Error('SmartNews Pixel tag IDs are required'))
        return
      }

      const snaq = setupSmartNewsAds()
      window.__smartNewsPixelTagIds = validPixelTagIds

      const loaded = getLoadedPixelTagIds()
      validPixelTagIds.forEach((pixelTagId) => {
        if (!loaded.has(pixelTagId)) {
          // base code 要求每个像素在所有页面触发 PageView
          snaq(pixelTagId, 'PageView')
          loaded.add(pixelTagId)
        }
      })

      console.log(`SmartNews Pixel loaded: ${validPixelTagIds.join(', ')}`)
      resolve(snaq)
    } catch (error) {
      console.error('Failed to load SmartNews Pixel:', error)
      reject(error)
    }
  })
}

export function getSmartNewsPixelTagIds() {
  if (typeof window === 'undefined') return []
  return window.__smartNewsPixelTagIds || []
}

export function getSmartNewsPixel() {
  if (typeof window === 'undefined') return null
  const fn = window.SmartnewsAds?.p
  return typeof fn === 'function' ? fn : null
}

/** 对所有已配置的 pixel tag id 触发一次标准事件。 */
export function trackSmartNewsEvent(eventName, params) {
  const snaq = getSmartNewsPixel()
  if (typeof snaq !== 'function') return false
  const pixelTagIds = getSmartNewsPixelTagIds()
  if (pixelTagIds.length === 0) return false

  const cleanedParams = params
    ? Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== null),
      )
    : undefined

  let fired = false
  pixelTagIds.forEach((pixelTagId) => {
    try {
      if (cleanedParams && Object.keys(cleanedParams).length > 0) {
        snaq(pixelTagId, eventName, cleanedParams)
      } else {
        snaq(pixelTagId, eventName)
      }
      fired = true
    } catch (error) {
      console.error('SmartNews pixel track error:', error)
    }
  })
  return fired
}

export function isSmartNewsPixelLoaded() {
  return getSmartNewsPixel() != null
}
