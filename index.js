/**
 * pixel-sdk —— 独立像素上报模块（纯 JS ESM，无框架依赖）。
 *
 * 需要上报的地方直接引入本文件即可：
 *
 *   import {
 *     initPixels,
 *     trackPageView,
 *     trackInitiateCheckout,
 *     trackViewContent,
 *     trackAddPaymentInfo,
 *     reportOrderPurchasePixels,
 *   } from '$lib/pixel-sdk/index.js'
 *
 * 目录结构：
 *   core/        基础设施（环境、ID、配置、规范化、integrations、去重、日志、守卫、注册中心）
 *   platforms/   12 个平台的脚本加载与底层上报
 *   events/      6 个业务事件的跨平台派发
 *   init.js      像素初始化
 *   bootstrap.js 结账漏斗 / 订单上报的业务封装
 */
import { isBrowser } from './core/env.js'
import { configurePixelSdk, setShopId, setContextProvider } from './core/config.js'
import { flushPixelLogs } from './core/log.js'
import { pixels, pixelIdForLog, isPlatformConfigured } from './core/registry.js'
import { parseShopIntegrations, parseGoogleGtagConfig } from './core/integrations.js'
import { claimPixelFire, hasPixelFired, pixelDedupeScopeId } from './core/dedupe.js'
import { initPixels } from './init.js'
import { trackPageView as trackPageViewRaw, resetPageViewTracked } from './events/pageView.js'
import { trackInitiateCheckout } from './events/initiateCheckout.js'
import { trackViewContent } from './events/viewContent.js'
import { trackAddPaymentInfo } from './events/addPaymentInfo.js'
import { trackPlaceAnOrder } from './events/placeAnOrder.js'
import { trackPurchase, trackPurchaseComplete, reportPurchasePixel } from './events/purchase.js'

export {
  initPixels,
  configurePixelSdk,
  setShopId,
  setContextProvider,
  flushPixelLogs,
  pixels,
  pixelIdForLog,
  isPlatformConfigured,
  parseShopIntegrations,
  parseGoogleGtagConfig,
  claimPixelFire,
  hasPixelFired,
  pixelDedupeScopeId,
  trackInitiateCheckout,
  trackViewContent,
  trackAddPaymentInfo,
  trackPlaceAnOrder,
  trackPurchase,
  trackPurchaseComplete,
  reportPurchasePixel,
  resetPageViewTracked,
}

export {
  roundMoney,
  extractLineItemFields,
  normalizePhone,
  normalizePhoneE164,
  sha256Hex,
} from './core/normalize.js'

export {
  bootstrapCheckoutPixels,
  ensurePixelsInitialized,
  trackAddPaymentInfoOnce,
  trackCheckoutPaymentPixels,
  reportOrderPurchasePixels,
  buildPurchasePayloadFromOrderLike,
} from './bootstrap.js'

/**
 * PageView 上报。内部做 session 级去重，重复调用安全。
 * （bootstrapCheckoutPixels 已自行 claim，这里再 claim 一次不会重复上报。）
 */
export async function trackPageView(params = {}) {
  if (!isBrowser()) return
  if (!pixelDedupeScopeId()) return
  if (!claimPixelFire('pageView')) return
  return trackPageViewRaw(params)
}
