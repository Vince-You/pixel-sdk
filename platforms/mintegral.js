/**
 * Mintegral Pixel 加载与事件上报。
 * @see https://helpcenter.mintegral.com/en/docs/Mintegral-Pixel-Direct-Integration
 * 后端字段：isEnableMintegralPixel -> 是否启用（init 仅需 setupType: 1，无独立 Pixel ID）
 */
import { insertBeforeFirstScript } from '../core/env.js'
import { extractLineItemFields } from '../core/normalize.js'

const MINTEGRAL_SCRIPT_SRC = 'https://cdn-static.mintegral.com/sdk/pixel.js'
const MINTEGRAL_SCRIPT_ID = 'mintegral_pixel_script'
const PLACEHOLDER_IMAGE =
  'https://cdn.shopify.com/s/files/1/0533/2089/files/placeholder-images-image_large.png'

function bootstrapMintegralPixel() {
  const win = window
  if (typeof win.mintegralPixel === 'function') return win.mintegralPixel

  const fn = function (...args) {
    fn.performOperation ? fn.performOperation.apply(fn, args) : fn.operationQueue.push(args)
  }
  fn.operationQueue = []
  win.mintegralPixel = fn
  return fn
}

function injectScript(onLoad) {
  if (document.getElementById(MINTEGRAL_SCRIPT_ID)) {
    onLoad?.()
    return
  }

  const script = document.createElement('script')
  script.async = true
  script.id = MINTEGRAL_SCRIPT_ID
  script.src = MINTEGRAL_SCRIPT_SRC
  if (onLoad) {
    script.onload = onLoad
    script.onerror = onLoad
  }
  insertBeforeFirstScript(script)
}

/** 计算 cookie Domain：多租户子域用当前 host；localhost / IP 不设 Domain。 */
function getMintegralCookieDomain() {
  const hostname = window.location.hostname.replace(/^www\./i, '')
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    /^\d+\.\d+\.\d+\.\d+$/.test(hostname) ||
    hostname.includes(':')
  ) {
    return null
  }
  // 每个店铺独立子域，cookie 限定在当前 host，避免跨店铺共享
  return hostname.includes('.') ? `.${hostname}` : null
}

/** 将 `_mtgtrk` 镜像为 `mtgtrk` 一年期 first-party cookie（官方推荐）。 */
function mirrorMtgTrkCookie() {
  if (typeof document === 'undefined') return
  const match = document.cookie.match(/(?:^|;\s*)_mtgtrk=([^;]*)/)
  const value = match?.[1]?.trim()
  if (!value) return

  const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toUTCString()
  const domain = getMintegralCookieDomain()
  const domainPart = domain ? ` Domain=${domain};` : ''
  document.cookie = `mtgtrk=${encodeURIComponent(value)}; Expires=${expires};${domainPart} Path=/; SameSite=Lax`
}

export function loadMintegralPixel() {
  return new Promise((resolve) => {
    const placeholder = () => {}
    if (typeof window === 'undefined') {
      resolve(placeholder)
      return
    }

    try {
      const mintegralPixel = bootstrapMintegralPixel()
      // 落地时 _mtgtrk 已存在则立即镜像；SDK 加载完成后再镜像一次
      mirrorMtgTrkCookie()
      injectScript(() => mirrorMtgTrkCookie())

      if (!window.__mintegralInitialized) {
        mintegralPixel('init', { setupType: 1 })
        window.__mintegralInitialized = true
      }

      resolve(mintegralPixel)
    } catch (error) {
      console.warn('Mintegral Pixel load failed:', error)
      resolve(placeholder)
    }
  })
}

export function trackMintegralEvent(type, data) {
  if (typeof window === 'undefined') return false
  const fn = window.mintegralPixel
  if (typeof fn !== 'function') return false

  const cleaned = data
    ? Object.fromEntries(
        Object.entries(data).filter(
          ([, value]) => value !== undefined && value !== null && value !== '',
        ),
      )
    : {}

  try {
    fn('track', { type, data: cleaned })
    return true
  } catch (error) {
    console.error('Mintegral pixel track error:', error)
    return false
  }
}

export function isMintegralPixelLoaded() {
  return typeof window !== 'undefined' && Boolean(window.__mintegralInitialized)
}

export function buildMintegralUserData(params) {
  const userData = {}
  const email = params?.email?.trim().toLowerCase()
  const phone = params?.phone?.replace(/\D/g, '')
  const userId = params?.userId?.trim()
  if (email) userData.email = email
  if (phone) userData.phone = phone
  if (userId) userData.user_id = userId
  return Object.keys(userData).length > 0 ? userData : undefined
}

/** 将 checkout 行项目转为 Mintegral items[] 格式。 */
export function buildMintegralItems(items) {
  const result = []
  for (const item of items ?? []) {
    const fields = extractLineItemFields(item)
    const itemId = fields.id || '0'
    result.push({
      item_variant_id: String(item.variantId ?? itemId).split('/').pop() || itemId,
      item_id: itemId,
      item_name: fields.name || 'Product',
      price: fields.price,
      quantity: fields.quantity,
      image_url: fields.imageUrl || PLACEHOLDER_IMAGE,
      discount: 0,
      item_brand: fields.itemBrand || 'Unknown',
    })
  }
  return result
}

const MINTEGRAL_CREDIT_CARD_TYPES = [
  'spreedly',
  'yunliancloud',
  'asiabill',
  'futurepay',
  'adyen',
  'olgateway',
  'fireantpay',
  'worldsxinpay',
  'adcd',
  'apgp',
  'dcc',
  'nova2pay',
  'credit_card',
]

/** 将内部 paymentType 映射为 Mintegral 标准 payment_type。 */
export function mapMintegralPaymentType(paymentType) {
  if (!paymentType) return 'other'
  if (MINTEGRAL_CREDIT_CARD_TYPES.includes(paymentType)) return 'credit_card'
  if (paymentType === 'paypal') return 'paypal'
  if (paymentType === 'applePay') return 'apple_pay'
  if (paymentType === 'googlePay') return 'google_pay'
  if (paymentType === 'klarna') return 'other'
  return 'other'
}
