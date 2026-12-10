/**
 * 内置 12 个广告平台 Provider 统一出口，以及从 shop.intergrations 自动装配 Provider 的工厂函数。
 */
import type { FlatShopIntegrations, PixelProvider } from '../types.js'
import { parseGoogleGtagConfig } from '../core/integrations.js'
import { axon, type AxonProviderOptions } from './axon.js'
import { bigo, type BigoProviderOptions } from './bigo.js'
import { facebook, type FacebookProviderOptions } from './facebook.js'
import { google, setGoogleGtagUserData, type GoogleProviderOptions } from './google.js'
import { mediago, MEDIAGO_CONVERSION_TYPE, type MediaGoProviderOptions } from './mediago.js'
import { mintegral, type MintegralProviderOptions } from './mintegral.js'
import {
  isNewsBreakProcessReady,
  newsbreak,
  readNewsBreakAttribution,
  trackNewsBreakEvent,
  waitForNewsBreakCompletePaymentPayload,
  waitForNewsBreakReady,
  type NewsBreakProviderOptions,
} from './newsbreak.js'
import { pinterest, updatePinterestUserData, type PinterestProviderOptions } from './pinterest.js'
import { roai, type RoaiProviderOptions } from './roai.js'
import { smartnews, type SmartNewsProviderOptions } from './smartnews.js'
import { snapchat, updateSnapchatUserData, type SnapchatProviderOptions } from './snapchat.js'
import { isTikTokPurchaseBlockedShop, tiktok, type TikTokProviderOptions } from './tiktok.js'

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
  MEDIAGO_CONVERSION_TYPE,
  readNewsBreakAttribution,
  isNewsBreakProcessReady,
  waitForNewsBreakReady,
  waitForNewsBreakCompletePaymentPayload,
  trackNewsBreakEvent,
  setGoogleGtagUserData,
  updatePinterestUserData,
  updateSnapchatUserData,
}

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
}

/**
 * 根据展平后的 shop.intergrations 自动创建所有已配置的广告平台 Provider。
 * 未配置像素 ID（或开关关闭）的平台不会生成 Provider，彻底杜绝空跑与错报。
 */
export function createProvidersFromIntegrations(flat: FlatShopIntegrations): PixelProvider[] {
  const applovinInput = flat.applovinPixelInputs?.[0]
  const googleConfig = parseGoogleGtagConfig(flat)

  const candidates: Array<PixelProvider | null> = [
    flat.tikTokPixels?.length
      ? tiktok({
          pixelId: flat.tikTokPixels,
          enablePixelPurchaseEvent: flat.tikTokEnablePixelPurchaseEvent,
        })
      : null,
    flat.facebookPixels?.length ? facebook({ pixelId: flat.facebookPixels }) : null,
    flat.newsBreakPixels?.length ? newsbreak({ pixelId: flat.newsBreakPixels }) : null,
    flat.bigoPixels?.length ? bigo({ pixelId: flat.bigoPixels }) : null,
    flat.smartNewsPixelTagIds?.length ? smartnews({ pixelTagId: flat.smartNewsPixelTagIds }) : null,
    flat.mediaGoAdIds?.length
      ? mediago({ adIds: flat.mediaGoAdIds, accountNames: flat.mediaGoAccountNames })
      : null,
    flat.roaiPixels?.length ? roai({ pixelId: flat.roaiPixels }) : null,
    flat.applovinPixelEventKey
      ? axon({
          eventKey: flat.applovinPixelEventKey,
          extensionCode: flat.extensionCode,
          productCategory: applovinInput?.productCategory,
          productVendor: applovinInput?.productVendor,
          postbackValuePercentage: flat.postbackValuePercentage,
        })
      : null,
    flat.pinterestAccountId ? pinterest({ accountId: flat.pinterestAccountId }) : null,
    flat.snapchatPixelId ? snapchat({ pixelId: flat.snapchatPixelId }) : null,
    flat.isEnableMintegralPixel ? mintegral({ enabled: true }) : null,
    googleConfig ? google(googleConfig) : null,
  ]

  return candidates.filter((p): p is PixelProvider => p !== null)
}
