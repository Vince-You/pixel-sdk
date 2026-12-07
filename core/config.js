/**
 * SDK 运行时配置。
 * 通过 configurePixelSdk() 注入；未注入时使用下列默认值。
 */
import { isBrowser } from './env.js'

const DEFAULTS = {
  /** 像素日志上报接口根地址（POST {base}/api/statistics/pixels/log） */
  statsApiBase: 'https://portal-api.ouyiuri.com',
  /** 日志批次里的 app / env 字段 */
  app: 'checkout-svelte',
  env: 'pro',
  /** 是否允许发送像素日志；false 时只做平台上报，不落日志 */
  enableLog: true,
  /** 日志请求签名密钥；留空则不带签名头 */
  signSecret: '',
  /** 额外请求头（如 shopify-id） */
  headers: {},
  /** 当前 shopId；也可通过 setShopId() 单独设置 */
  shopId: '',
  /** 统一接管底层网络请求（可注入自定义 fetch / 拦截器） */
  fetch: null,
}

const config = { ...DEFAULTS }

export function configurePixelSdk(options) {
  Object.assign(config, options || {})
  return getPixelSdkConfig()
}

export function getPixelSdkConfig() {
  return config
}

let shopId = ''

export function setShopId(id) {
  const next = String(id ?? '').trim()
  if (next) shopId = next
}

export function getShopId() {
  return shopId || String(config.shopId || '').trim()
}

let contextProvider = null

/**
 * 注入上下文读取函数：() => ({ checkoutId, orderId, contact, delivery, extra })
 * 未注入时上下文为空，事件调用方需自行传 checkoutId。
 */
export function setContextProvider(fn) {
  contextProvider = typeof fn === 'function' ? fn : null
}

export function readContext() {
  if (!contextProvider) return {}
  try {
    return contextProvider() || {}
  } catch (error) {
    console.warn('[pixel-sdk] contextProvider threw:', error)
    return {}
  }
}

/** 签名是否可用（有密钥 + 浏览器支持 WebCrypto）。 */
export function canSign() {
  return (
    Boolean(config.signSecret) &&
    isBrowser() &&
    typeof crypto !== 'undefined' &&
    typeof crypto.subtle !== 'undefined'
  )
}
