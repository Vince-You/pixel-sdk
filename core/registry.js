/**
 * 像素注册中心：保存各平台 handle、按需加载第三方脚本。
 * 等价于项目内 stores/pixels.ts，但去掉 Svelte store 依赖。
 */
import { isBrowser, scheduleIdle } from './env.js'
import { buildGoogleGtagConfig } from './integrations.js'
import { setPixelIdResolver } from './log.js'

const initialHandles = {
  ttq: null,
  fbq: null,
  nbpix: null,
  bge: null,
  snaq: null,
  megoaa: null,
  roai: null,
  axon: null,
  pintrk: null,
  gtag: null,
  snaptr: null,
  mintegralPixel: null,
}

/** handle 名 → 平台 key。 */
const HANDLE_KEY = {
  ttq: 'tiktok',
  fbq: 'facebook',
  nbpix: 'newsbreak',
  bge: 'bigo',
  snaq: 'smartnews',
  megoaa: 'mediago',
  roai: 'roai',
  axon: 'axon',
  pintrk: 'pinterest',
  gtag: 'google',
  snaptr: 'snapchat',
  mintegralPixel: 'mintegral',
}

const state = {
  handles: { ...initialHandles },
  initialized: false,
  config: null,
}

/** 进行中 / 已完成的加载 Promise，按平台 key 缓存。 */
const loadPromises = new Map()

function patchHandles(patch) {
  state.handles = { ...state.handles, ...patch }
}

/** 便宜的判断：避免为了判断而拉起 googleGtag 模块。 */
function mayNeedGoogleGtag(config) {
  if (config.googleGtag) return true
  const integrations = config.integrations
  if (!integrations || typeof integrations !== 'object') return false
  return Boolean(
    integrations.gids ||
      integrations.googleAdsIds ||
      integrations.googleAdsConversionSendTo ||
      integrations.google,
  )
}

function configuredPlatforms(config) {
  const keys = []
  if (config.tiktokPixels?.length) keys.push('tiktok')
  if (config.facebookPixels?.length) keys.push('facebook')
  if (config.newsbreakPixels?.length) keys.push('newsbreak')
  if (config.bigoPixels?.length) keys.push('bigo')
  if (config.smartNewsPixels?.length) keys.push('smartnews')
  if (config.mediaGoAdIds?.length) keys.push('mediago')
  if (config.roaiPixels?.length) keys.push('roai')
  if (config.applovinPixelEventKey) keys.push('axon')
  if (config.pinterestAccountId?.trim()) keys.push('pinterest')
  if (config.snapchatPixelId?.trim()) keys.push('snapchat')
  // Mintegral 无独立 Pixel ID，仅以后端开关为准
  if (config.isEnableMintegralPixel) keys.push('mintegral')
  if (mayNeedGoogleGtag(config)) keys.push('google')
  return keys
}

async function loadPlatform(key, config) {
  switch (key) {
    case 'tiktok': {
      if (!config.tiktokPixels?.length) return patchHandles({ ttq: null })
      try {
        const { loadTikTokPixel } = await import('../platforms/tiktok.js')
        patchHandles({ ttq: (await loadTikTokPixel(config.tiktokPixels)) ?? null })
      } catch (error) {
        console.warn('TikTok Pixel load failed:', error)
        patchHandles({ ttq: null })
      }
      return
    }
    case 'facebook': {
      if (!config.facebookPixels?.length) return patchHandles({ fbq: null })
      try {
        // 仅在本店配置了 Meta 像素时加载；不复用主题侧残留 fbq（避免未配置仍上报）
        const { loadFacebookPixel } = await import('../platforms/facebook.js')
        patchHandles({ fbq: (await loadFacebookPixel(config.facebookPixels)) ?? null })
      } catch (error) {
        console.warn('Facebook Pixel load failed:', error)
        patchHandles({ fbq: null })
      }
      return
    }
    case 'newsbreak': {
      if (!config.newsbreakPixels?.length) return patchHandles({ nbpix: null })
      try {
        const { loadNewsBreakPixel } = await import('../platforms/newsbreak.js')
        patchHandles({ nbpix: (await loadNewsBreakPixel(config.newsbreakPixels)) ?? null })
      } catch (error) {
        console.warn('NewsBreak Pixel load failed:', error)
        patchHandles({ nbpix: null })
      }
      return
    }
    case 'bigo': {
      if (!config.bigoPixels?.length) return patchHandles({ bge: null })
      try {
        const { loadBigoPixel } = await import('../platforms/bigo.js')
        patchHandles({ bge: (await loadBigoPixel(config.bigoPixels)) ?? null })
      } catch (error) {
        console.warn('Bigo Pixel load failed:', error)
        patchHandles({ bge: null })
      }
      return
    }
    case 'smartnews': {
      if (!config.smartNewsPixels?.length) return patchHandles({ snaq: null })
      try {
        const { loadSmartNewsPixel } = await import('../platforms/smartnews.js')
        patchHandles({ snaq: (await loadSmartNewsPixel(config.smartNewsPixels)) ?? null })
      } catch (error) {
        console.warn('SmartNews Pixel load failed:', error)
        patchHandles({ snaq: null })
      }
      return
    }
    case 'mediago': {
      if (!config.mediaGoAdIds?.length) return patchHandles({ megoaa: null })
      try {
        const { loadMediaGoPixel } = await import('../platforms/mediago.js')
        patchHandles({
          megoaa:
            (await loadMediaGoPixel(config.mediaGoAdIds, config.mediaGoAccountNames || [])) ??
            null,
        })
      } catch (error) {
        console.warn('MediaGo Pixel load failed:', error)
        patchHandles({ megoaa: null })
      }
      return
    }
    case 'roai': {
      if (!config.roaiPixels?.length) return patchHandles({ roai: null })
      if (typeof window !== 'undefined' && window.roai) {
        patchHandles({ roai: window.roai })
        return
      }
      try {
        const { loadRoaiPixel } = await import('../platforms/roai.js')
        patchHandles({ roai: (await loadRoaiPixel(config.roaiPixels)) ?? null })
      } catch (error) {
        console.warn('ROAI Pixel load failed:', error)
        patchHandles({ roai: null })
      }
      return
    }
    case 'axon': {
      if (!config.applovinPixelEventKey) return patchHandles({ axon: null })
      try {
        const { loadAxonPixel } = await import('../platforms/axon.js')
        patchHandles({
          axon:
            (await loadAxonPixel(config.applovinPixelEventKey, config.extensionCode ?? '')) ??
            null,
        })
      } catch (error) {
        console.warn('Axon Pixel load failed:', error)
        patchHandles({ axon: null })
      }
      return
    }
    case 'pinterest': {
      if (!config.pinterestAccountId?.trim()) return patchHandles({ pintrk: null })
      try {
        const { loadPinterestPixel } = await import('../platforms/pinterest.js')
        patchHandles({ pintrk: (await loadPinterestPixel(config.pinterestAccountId)) ?? null })
      } catch (error) {
        console.warn('Pinterest Pixel load failed:', error)
        patchHandles({ pintrk: null })
      }
      return
    }
    case 'snapchat': {
      if (!config.snapchatPixelId?.trim()) return patchHandles({ snaptr: null })
      try {
        const { loadSnapchatPixel } = await import('../platforms/snapchat.js')
        patchHandles({ snaptr: (await loadSnapchatPixel(config.snapchatPixelId)) ?? null })
      } catch (error) {
        console.warn('Snapchat Pixel load failed:', error)
        patchHandles({ snaptr: null })
      }
      return
    }
    case 'mintegral': {
      // 无独立 Pixel ID：以后端 isEnableMintegralPixel 开关为准
      if (!config.isEnableMintegralPixel) return patchHandles({ mintegralPixel: null })
      try {
        const { loadMintegralPixel } = await import('../platforms/mintegral.js')
        patchHandles({ mintegralPixel: (await loadMintegralPixel()) ?? null })
      } catch (error) {
        console.warn('Mintegral Pixel load failed:', error)
        patchHandles({ mintegralPixel: null })
      }
      return
    }
    case 'google': {
      const { loadGoogleGtagPixel } = await import('../platforms/google.js')
      const googleGtagConfig = buildGoogleGtagConfig({
        integrations: config.integrations,
        googleGtag: config.googleGtag,
      })
      if (!googleGtagConfig) {
        patchHandles({ gtag: null })
        return
      }
      try {
        patchHandles({ gtag: (await loadGoogleGtagPixel(googleGtagConfig)) ?? null })
      } catch (error) {
        console.warn('Google gtag load failed:', error)
        patchHandles({ gtag: null })
      }
      return
    }
    default:
      return
  }
}

function joinPixelIds(ids, max = 200) {
  const out = []
  let len = 0
  for (const raw of ids) {
    const id = String(raw ?? '').trim()
    if (!id) continue
    const next = out.length ? len + 1 + id.length : id.length
    if (next > max) break
    out.push(id)
    len = next
  }
  return out.length ? out.join(',') : null
}

/** 写入 pixels/log 的 pixel_id。NewsBreak 目前只发第一个 ID。 */
export function pixelIdForLog(platform) {
  const config = state.config
  if (!config) return null
  switch (platform) {
    case 'tiktok':
      return joinPixelIds(config.tiktokPixels || [])
    case 'facebook':
      return joinPixelIds(config.facebookPixels || [])
    case 'newsbreak': {
      const first = (config.newsbreakPixels || []).find((id) => String(id ?? '').trim())
      return joinPixelIds(first ? [first] : [])
    }
    case 'bigo':
      return joinPixelIds(config.bigoPixels || [])
    case 'smartnews':
      return joinPixelIds(config.smartNewsPixels || [])
    case 'mediago':
      return joinPixelIds(config.mediaGoAdIds || [])
    case 'roai':
      return joinPixelIds(config.roaiPixels || [])
    case 'axon':
      return joinPixelIds([config.applovinPixelEventKey])
    case 'pinterest':
      return joinPixelIds([config.pinterestAccountId])
    case 'snapchat':
      return joinPixelIds([config.snapchatPixelId])
    case 'google':
      return joinPixelIds([
        ...(config.googleGtag?.measurementIds || []),
        ...(config.googleGtag?.adsIds || []),
      ])
    default:
      return null
  }
}

setPixelIdResolver(pixelIdForLog)

/** 店铺是否已具备该平台前端上报条件（有像素 ID / 账号，或后端开启开关）。 */
export function isPlatformConfigured(config, key) {
  if (!config) return false
  return configuredPlatforms(config).includes(key)
}

export const pixels = {
  get state() {
    return state
  },

  handles() {
    return state.handles
  },

  getConfig() {
    return state.config
  },

  setHandle(name, value) {
    state.handles = { ...state.handles, [name]: value }
  },

  /** 当前店铺配置是否允许上报该平台（未配置则不应调用 SDK / 不写 success 日志）。 */
  isConfigured(key) {
    return isPlatformConfigured(state.config, key)
  },

  /**
   * 只存配置，不阻塞在第三方脚本上。
   * 已配置的平台在 idle 时预热；需要立即拿到 handle 的调用方应 await pixels.ensure(platform)。
   */
  async initialize(pixelConfig, force = false) {
    if (!isBrowser()) return

    if (state.initialized && !force) return
    if (force) loadPromises.clear()

    state.config = pixelConfig ?? null
    state.initialized = true
    if (force) state.handles = { ...initialHandles }

    if (!pixelConfig) return

    const keys = configuredPlatforms(pixelConfig)
    scheduleIdle(() => {
      for (const key of keys) {
        void pixels.ensure(key)
      }
    })
  },

  /** 加载单个平台（去重）。initialize 前后调用都安全。 */
  async ensure(key) {
    if (!isBrowser()) return

    const existing = loadPromises.get(key)
    if (existing) return existing

    const config = state.config
    if (!config) {
      // 还没有配置 —— 立即 resolve；initialize() 会安排真正的加载
      return
    }

    // 未配置的平台不加载，并清空残留 handle
    if (!isPlatformConfigured(config, key)) {
      loadPromises.delete(key)
      for (const [handleName, platformKey] of Object.entries(HANDLE_KEY)) {
        if (platformKey === key) patchHandles({ [handleName]: null })
      }
      return
    }

    const promise = loadPlatform(key, config).catch((error) => {
      console.warn(`Pixel ensure(${key}) failed:`, error)
      loadPromises.delete(key)
    })
    loadPromises.set(key, promise)
    return promise
  },

  /** 确保所有已配置平台都加载完（多平台上报前调用）。 */
  async ensureAll() {
    if (!isBrowser()) return
    const config = state.config
    if (!config) return
    await Promise.all(configuredPlatforms(config).map((key) => pixels.ensure(key)))
  },

  /** 测试 / 强制重新初始化时重置。 */
  reset() {
    loadPromises.clear()
    state.handles = { ...initialHandles }
    state.initialized = false
    state.config = null
  },
}
