/**
 * SDK 运行时配置与宿主上下文读取。
 * 通过 configurePixelSdk() 或 initPixels({ sdk }) 注入；未注入时使用默认值。
 */
import type { PixelContext, PixelSdkConfig } from '../types.js'
import { isBrowser } from './env.js'

const DEFAULTS: Required<PixelSdkConfig> = {
  statsApiBase: 'https://portal-api.ouyiuri.com',
  app: 'checkout-svelte',
  env: 'pro',
  enableLog: true,
  signSecret: '',
  headers: {},
  shopId: '',
  fetch: null,
  debug: false,
  purchaseSettleMs: 1000,
}

const config: Required<PixelSdkConfig> = { ...DEFAULTS }
let shopId = ''
let contextProvider: (() => PixelContext) | null = null

export function debugLog(...args: unknown[]): void {
  if (config.debug) console.log('[pixel-sdk]', ...args)
}

export function configurePixelSdk(options?: PixelSdkConfig): Required<PixelSdkConfig> {
  if (options) {
    Object.assign(config, options)
  }
  return getPixelSdkConfig()
}

export function getPixelSdkConfig(): Required<PixelSdkConfig> {
  return config
}

export function resetPixelSdkConfig(): void {
  Object.assign(config, DEFAULTS)
  shopId = ''
  contextProvider = null
}

export function setShopId(id: string): void {
  const next = String(id ?? '').trim()
  if (next) shopId = next
}

export function getShopId(): string {
  return shopId || String(config.shopId || '').trim()
}

/**
 * 注入宿主上下文读取函数：() => ({ checkoutId, orderId, contact, delivery, costs, cartItems, extra, integrations })
 * 未注入时返回空对象，调用方可直接通过事件参数传值。
 */
export function setContextProvider(fn: (() => PixelContext) | null): void {
  contextProvider = typeof fn === 'function' ? fn : null
}

export function readContext(): PixelContext {
  if (!contextProvider) return {}
  try {
    return contextProvider() || {}
  } catch (error) {
    console.warn('[pixel-sdk] contextProvider threw:', error)
    return {}
  }
}

/** 签名是否可用（有密钥 + 浏览器支持 WebCrypto）。 */
export function canSign(): boolean {
  return (
    Boolean(config.signSecret) &&
    isBrowser() &&
    typeof crypto !== 'undefined' &&
    typeof crypto.subtle !== 'undefined'
  )
}
