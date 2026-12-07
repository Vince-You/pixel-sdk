/** Bigo Pixel 加载（每个 pixel ID 单独 init 并加载 events.js）。 */
import { appendScript } from '../core/env.js'

const DEFAULT_DM = 'tk.mowell.tech'

function getLoadedPixelIds() {
  if (!window.__bigoLoadedPixelIds) {
    window.__bigoLoadedPixelIds = new Set()
  }
  return window.__bigoLoadedPixelIds
}

function setupBge() {
  window.bgdataLayer = window.bgdataLayer || []
  if (!window.bge) {
    window.bge = function bge() {
      window.bgdataLayer.push(arguments)
    }
  }
  return window.bge
}

function loadBigoEventsScript(dm, pixelId) {
  return new Promise((resolve, reject) => {
    try {
      if (!dm) {
        resolve()
        return
      }
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('pixel_storage_dm', dm)
        }
      } catch {
        /* ignore */
      }

      const script = document.createElement('script')
      script.src = `https://${dm}/ad/events.js?pixel_id=${pixelId}`
      script.async = true
      script.setAttribute('data-pixel-script-dm', dm)
      script.onload = () => resolve()
      script.onerror = (error) => reject(error)
      appendScript(script)
    } catch (error) {
      reject(error)
    }
  })
}

export function loadBigoPixel(pixelIds) {
  return new Promise((resolve, reject) => {
    try {
      if (typeof window === 'undefined') {
        reject(new Error('Bigo Pixel can only be loaded in browser environment'))
        return
      }

      const validPixelIds = pixelIds.filter(Boolean)
      if (validPixelIds.length === 0) {
        reject(new Error('Bigo Pixel IDs are required'))
        return
      }

      const bge = setupBge()
      const loadedPixelIds = getLoadedPixelIds()
      const newPixelIds = validPixelIds.filter((id) => !loadedPixelIds.has(id))

      window.__bigoPixelIds = validPixelIds

      newPixelIds.forEach((pixelId) => {
        bge('init', pixelId)
        loadedPixelIds.add(pixelId)
      })

      if (newPixelIds.length === 0) {
        resolve(bge)
        return
      }

      Promise.all(newPixelIds.map((pixelId) => loadBigoEventsScript(DEFAULT_DM, pixelId)))
        .then(() => {
          console.log(`Bigo Pixel loaded successfully: ${newPixelIds.join(', ')}`)
          resolve(window.bge || bge)
        })
        .catch((error) => {
          console.error('Failed to load Bigo Pixel script:', error)
          reject(error)
        })
    } catch (error) {
      console.error('Failed to load Bigo Pixel:', error)
      reject(error)
    }
  })
}

export function isBigoPixelLoaded() {
  if (typeof window === 'undefined') return false
  return !!(window.bge && window.bgdataLayer && Array.isArray(window.bgdataLayer))
}

export function getBigoPixel() {
  if (typeof window === 'undefined') return null
  return window.bge || null
}

/** 已加载的 Bigo pixel ID（用于 ec_purchase 的 configId）。 */
export function getBigoPixelIds() {
  if (typeof window === 'undefined') return []
  const fromWindow = window.__bigoPixelIds
  if (Array.isArray(fromWindow) && fromWindow.length) return fromWindow
  return (window.bgdataLayer || [])
    .map((entry) => (Array.isArray(entry) ? entry[1] : entry?.[1]))
    .filter(Boolean)
}
