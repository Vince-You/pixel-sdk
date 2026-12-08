/**
 * Bigo Ads Pixel Provider。
 * 每个 Pixel ID 单独 init 并加载 events.js；支持 PageView 与 ec_purchase。
 */
import type { BgeFunction, PixelProvider, ProviderTrackResult } from '../types.js'
import { debugLog } from '../core/config.js'
import { appendScript, isBrowser, joinPixelIds, storageSet, toIdList } from '../core/env.js'
import { roundMoney } from '../core/normalize.js'

const DEFAULT_DM = 'tk.mowell.tech'

export interface BigoProviderOptions {
  /** 单个或多个 Bigo Pixel ID */
  pixelId: string | string[]
  /** 收集脚本域名，默认 tk.mowell.tech */
  domain?: string
}

function setupBge(): BgeFunction {
  window.bgdataLayer = window.bgdataLayer || []
  if (!window.bge) {
    window.bge = function bge(...args: unknown[]) {
      window.bgdataLayer?.push(args)
    }
  }
  return window.bge
}

function loadBigoEventsScript(dm: string, pixelId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!dm) {
      resolve()
      return
    }
    storageSet(typeof localStorage !== 'undefined' ? localStorage : null, 'pixel_storage_dm', dm)

    const script = document.createElement('script')
    script.src = `https://${dm}/ad/events.js?pixel_id=${encodeURIComponent(pixelId)}`
    script.async = true
    script.setAttribute('data-pixel-script-dm', dm)
    script.onload = () => resolve()
    script.onerror = (error) => reject(error)
    appendScript(script)
  })
}

/** 创建 Bigo Pixel Provider。 */
export function bigo(options: BigoProviderOptions): PixelProvider | null {
  const ids = toIdList(options?.pixelId)
  if (!ids.length) return null

  const domain = options.domain || DEFAULT_DM

  return {
    name: 'bigo',
    pixelIdForLog: joinPixelIds(ids),

    async init() {
      if (!isBrowser()) return
      const bge = setupBge()
      const loaded = window.__bigoLoadedPixelIds ?? (window.__bigoLoadedPixelIds = new Set())
      const newIds = ids.filter((id) => !loaded.has(id))
      window.__bigoPixelIds = ids

      for (const pixelId of newIds) {
        bge('init', pixelId)
        loaded.add(pixelId)
      }

      if (newIds.length > 0) {
        await Promise.all(newIds.map((pixelId) => loadBigoEventsScript(domain, pixelId)))
        debugLog(`Bigo Pixel loaded: ${newIds.join(', ')}`)
      }
    },

    pageview(): ProviderTrackResult {
      const bge = window.bge
      if (typeof bge !== 'function') {
        return { status: 'sdk_missing', platformEvent: 'PageView', reason: 'handle_not_ready' }
      }
      bge('event', 'PageView')
      return { status: 'success', platformEvent: 'PageView' }
    },

    track(event): ProviderTrackResult {
      if (event.name !== 'purchase') return false
      const bge = window.bge
      if (typeof bge !== 'function') {
        return { status: 'sdk_missing', platformEvent: 'ec_purchase', reason: 'handle_not_ready' }
      }
      const value = roundMoney(event.params.value)
      for (const pixelId of ids) {
        bge('event', 'ec_purchase', { configId: pixelId, monetary: value })
      }
      debugLog('Bigo ec_purchase tracked:', ids.join(', '))
      return { status: 'success', platformEvent: 'ec_purchase' }
    },
  }
}
