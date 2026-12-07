/**
 * Pinterest Tag (pintrk) 加载。
 * @see https://developers.pinterest.com/docs/track-conversions/pinterest-tag/
 */
import { insertBeforeFirstScript } from '../core/env.js'

function bootstrapPintrk() {
  if (window.pintrk) return window.pintrk

  const pintrk = function (...args) {
    pintrk.queue.push(Array.prototype.slice.call(args))
  }
  pintrk.queue = []
  pintrk.version = '3.0'
  window.pintrk = pintrk

  const script = document.createElement('script')
  script.async = true
  script.src = 'https://s.pinimg.com/ct/core.js'
  insertBeforeFirstScript(script)

  return pintrk
}

function buildLoadOptions(options) {
  const loadOptions = {}
  if (options?.email?.trim()) loadOptions.em = options.email.trim()
  if (options?.externalId?.trim()) loadOptions.external_id = options.externalId.trim()
  return Object.keys(loadOptions).length > 0 ? loadOptions : undefined
}

export function loadPinterestPixel(tagId, options) {
  return new Promise((resolve) => {
    const placeholder = () => {}

    if (typeof window === 'undefined' || !tagId?.trim()) {
      resolve(placeholder)
      return
    }

    try {
      const normalizedTagId = tagId.trim()
      const pintrk = bootstrapPintrk()
      const loadOptions = buildLoadOptions(options)

      if (!window._pinterestPixelLoaded) {
        if (loadOptions) {
          pintrk('load', normalizedTagId, loadOptions)
        } else {
          pintrk('load', normalizedTagId)
        }
        pintrk('page')
        window._pinterestPixelLoaded = true
        window._pinterestTagId = normalizedTagId
      } else if (loadOptions) {
        pintrk('load', window._pinterestTagId || normalizedTagId, loadOptions)
      }

      resolve(pintrk)
    } catch (error) {
      console.warn('Pinterest Pixel load failed:', error)
      resolve(placeholder)
    }
  })
}

/** 更新 Enhanced match 用户数据（email / external_id）。 */
export function updatePinterestUserData(options) {
  if (typeof window === 'undefined') return
  const tagId = window._pinterestTagId
  const pintrk = window.pintrk
  if (!tagId || typeof pintrk !== 'function') return

  const loadOptions = buildLoadOptions(options)
  if (!loadOptions) return
  pintrk('load', tagId, loadOptions)
}
