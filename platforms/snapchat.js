/**
 * Snapchat Pixel (snaptr) 加载。
 * @see https://businesshelp.snapchat.com/s/article/pixel-direct-implementation
 * 用户参数只能在 init 中传递（官方要求）。
 */
import { insertBeforeFirstScript } from '../core/env.js'

const SNAPCHAT_PIXEL_SCRIPT_SRC = 'https://sc-static.net/scevent.min.js'

function bootstrapSnaptr() {
  const win = window
  if (typeof win.snaptr === 'function') return win.snaptr

  const snaptr = function (...args) {
    snaptr.handleRequest ? snaptr.handleRequest.apply(snaptr, args) : snaptr.queue.push(args)
  }
  snaptr.queue = []
  win.snaptr = snaptr

  const script = document.createElement('script')
  script.async = true
  script.src = SNAPCHAT_PIXEL_SCRIPT_SRC
  insertBeforeFirstScript(script)

  return snaptr
}

function getLoadedPixelIds() {
  if (!window.__snapchatLoadedPixelIds) {
    window.__snapchatLoadedPixelIds = new Set()
  }
  return window.__snapchatLoadedPixelIds
}

function buildUserParams(userData) {
  const params = {}
  const email = userData?.user_email?.trim()
  const phone = userData?.user_phone_number?.replace(/\D/g, '')
  if (email) params.user_email = email
  if (phone) params.user_phone_number = phone
  return Object.keys(params).length > 0 ? params : undefined
}

/** base code 只注入一次，只 init 单个 Pixel ID。 */
export function loadSnapchatPixel(pixelId, userData) {
  return new Promise((resolve) => {
    const placeholder = () => {}
    if (typeof window === 'undefined') {
      resolve(placeholder)
      return
    }

    const normalizedId = typeof pixelId === 'string' ? pixelId.trim() : ''
    if (!normalizedId) {
      resolve(placeholder)
      return
    }

    try {
      const snaptr = bootstrapSnaptr()
      const loaded = getLoadedPixelIds()
      const userParams = buildUserParams(userData)
      window.__snapchatPixelId = normalizedId

      if (!loaded.has(normalizedId) || userParams) {
        if (userParams) {
          snaptr('init', normalizedId, userParams)
        } else {
          snaptr('init', normalizedId)
        }
        loaded.add(normalizedId)
      }

      resolve(snaptr)
    } catch (error) {
      console.warn('Snapchat Pixel load failed:', error)
      resolve(placeholder)
    }
  })
}

/** 用户邮箱/手机号就绪后再次 init，用于 Advanced Matching。 */
export function updateSnapchatUserData(userData) {
  if (typeof window === 'undefined') return
  const snaptr = window.snaptr
  const pixelId = window.__snapchatPixelId
  if (typeof snaptr !== 'function' || !pixelId) return
  const userParams = buildUserParams(userData)
  if (!userParams) return
  snaptr('init', pixelId, userParams)
}
