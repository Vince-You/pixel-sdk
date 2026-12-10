/**
 * @oy/pixel-sdk 唯一主入口（TypeScript · Provider 插件化架构）。
 *
 * 两种使用方式：
 * 1. pixel-tracker 风格（手动装配 Provider）：
 *    import Pixel, { facebook, tiktok, newsbreak } from '@oy/pixel-sdk'
 *    await Pixel.init({ providers: [facebook({ pixelId: '123' }), tiktok({ pixelId: 'C12345678' })] })
 *    await Pixel.track('purchase', { orderId: 'o1', value: 59.8, currency: 'USD', items })
 *
 * 2. 店铺集成配置风格（shop.intergrations 自动装配 12 个平台）：
 *    import { initPixels, trackPageView, reportOrderPurchasePixels } from '@oy/pixel-sdk'
 *    await initPixels({ integrations: shop.intergrations, shopId: shop.id, sdk, contextProvider })
 */

import {
  DEFAULT_TIKTOK_PURCHASE_BLOCKED_SHOP_IDS,
  configurePixelSdk,
  getPixelSdkConfig,
  getShopId,
  resetPixelSdkConfig,
  setContextProvider,
  setShopId,
} from './core/config.js'
import {
  claimPixelFire,
  hasPixelFired,
  pixelDedupeScopeId,
  resetPixelDedupeMemory,
} from './core/dedupe.js'
import {
  defineProvider,
  ensureAllProvidersReady,
  getConsent,
  getRegisteredProviders,
  hasRegisteredProvider,
  pixelIdForLog,
  resetDispatcher,
  setConsent,
} from './core/dispatcher.js'
import {
  buildGoogleGtagConfig,
  flattenShopIntegrations,
  isPlatformConfiguredInFlat,
  parseGoogleGtagConfig,
  parseShopIntegrations,
  resolveGoogleGtagConfig,
} from './core/integrations.js'
import { flushPixelLogs, resetPixelLogQueue } from './core/log.js'
import {
  buildAxonItem,
  buildAxonItems,
  buildContents,
  buildGtagItem,
  buildGtagItems,
  buildItemIds,
  buildPinterestLineItems,
  buildSmartNewsContents,
  coerceMoneyAmount,
  extractLineItemFields,
  mapAxonPaymentType,
  normalizeAxonImageUrl,
  normalizePhone,
  normalizePhoneE164,
  pixelLogProps,
  roundMoney,
  sha256Hex,
  stripGid,
  sumOrderQuantity,
} from './core/normalize.js'
import {
  axon,
  bigo,
  createProvidersFromIntegrations,
  facebook,
  google,
  isTikTokPurchaseBlockedShop,
  mediago,
  mintegral,
  newsbreak,
  pinterest,
  readNewsBreakAttribution,
  roai,
  smartnews,
  snapchat,
  tiktok,
} from './providers/index.js'
import {
  consent,
  initPixels,
  reportPurchasePixel,
  resetPageViewTracked,
  track,
  trackAddPaymentInfo,
  trackAddToCart,
  trackInitiateCheckout,
  trackPageView,
  trackPageViewRaw,
  trackPlaceAnOrder,
  trackPurchase,
  trackPurchaseComplete,
  trackSearch,
  trackViewContent,
} from './sdk.js'
import {
  bootstrapCheckoutPixels,
  buildPurchasePayloadFromOrderLike,
  ensurePixelsInitialized,
  reportOrderPurchasePixels,
  trackAddPaymentInfoOnce,
  trackCheckoutPaymentPixels,
} from './bootstrap.js'

export const VERSION = '2.0.0'

/* ---------- 核心初始化、分发与隐私同意 ---------- */
export {
  initPixels,
  initPixels as init,
  track,
  consent,
  setConsent,
  getConsent,
  defineProvider,
  ensureAllProvidersReady,
  getRegisteredProviders,
  hasRegisteredProvider,
  pixelIdForLog,
  resetDispatcher,
}

/* ---------- SDK 配置、日志与去重 ---------- */
export {
  DEFAULT_TIKTOK_PURCHASE_BLOCKED_SHOP_IDS,
  configurePixelSdk,
  getPixelSdkConfig,
  resetPixelSdkConfig,
  setShopId,
  getShopId,
  setContextProvider,
  flushPixelLogs,
  resetPixelLogQueue,
  claimPixelFire,
  hasPixelFired,
  pixelDedupeScopeId,
  resetPixelDedupeMemory,
}

/* ---------- Integrations 解析 ---------- */
export {
  flattenShopIntegrations,
  parseShopIntegrations,
  parseGoogleGtagConfig,
  resolveGoogleGtagConfig,
  buildGoogleGtagConfig,
  isPlatformConfiguredInFlat,
  createProvidersFromIntegrations,
}

/* ---------- 内置 12 个平台 Provider 工厂 ---------- */
export {
  facebook,
  tiktok,
  isTikTokPurchaseBlockedShop,
  newsbreak,
  bigo,
  smartnews,
  mediago,
  roai,
  axon,
  pinterest,
  snapchat,
  mintegral,
  google,
  readNewsBreakAttribution,
}

/* ---------- 语义化电商事件上报 ---------- */
export {
  trackPageView,
  trackPageViewRaw,
  resetPageViewTracked,
  trackInitiateCheckout,
  trackViewContent,
  trackAddToCart,
  trackSearch,
  trackAddPaymentInfo,
  trackPlaceAnOrder,
  trackPurchase,
  trackPurchaseComplete,
  reportPurchasePixel,
}

/* ---------- 业务封装层（结账漏斗 & 订单 Purchase） ---------- */
export {
  bootstrapCheckoutPixels,
  ensurePixelsInitialized,
  trackAddPaymentInfoOnce,
  trackCheckoutPaymentPixels,
  reportOrderPurchasePixels,
  buildPurchasePayloadFromOrderLike,
}

/* ---------- 规范化纯函数 ---------- */
export {
  coerceMoneyAmount,
  roundMoney,
  stripGid,
  extractLineItemFields,
  sumOrderQuantity,
  normalizePhone,
  normalizePhoneE164,
  sha256Hex,
  pixelLogProps,
  buildContents,
  buildGtagItem,
  buildGtagItems,
  buildSmartNewsContents,
  buildItemIds,
  buildAxonItem,
  buildAxonItems,
  buildPinterestLineItems,
  normalizeAxonImageUrl,
  mapAxonPaymentType,
}

/* ---------- 公共类型导出 ---------- */
export type * from './types.js'
export type {
  FacebookProviderOptions,
  TikTokProviderOptions,
  NewsBreakProviderOptions,
  BigoProviderOptions,
  SmartNewsProviderOptions,
  MediaGoProviderOptions,
  RoaiProviderOptions,
  AxonProviderOptions,
  PinterestProviderOptions,
  SnapchatProviderOptions,
  MintegralProviderOptions,
  GoogleProviderOptions,
} from './providers/index.js'
export type { TrackPurchaseParams } from './sdk.js'

/** 默认聚合对象（对标 pixel-tracker 的 `Pixel.init / Pixel.track / Pixel.consent / Pixel.facebook ...` 风格）。 */
const Pixel = {
  version: VERSION,
  init: initPixels,
  track,
  pageview: trackPageView,
  consent,
  getConsent,
  flush: flushPixelLogs,
  defineProvider,
  facebook,
  tiktok,
  newsbreak,
  bigo,
  smartnews,
  mediago,
  roai,
  axon,
  pinterest,
  snapchat,
  mintegral,
  google,
}

export default Pixel
