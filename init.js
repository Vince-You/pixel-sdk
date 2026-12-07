/**
 * 像素初始化：配置 SDK + 解析 shop.intergrations + 加载各平台脚本。
 *
 * 独立成文件，供 index.js 与 bootstrap.js 共用，避免两者循环依赖。
 */
import { isBrowser } from './core/env.js'
import { configurePixelSdk, setShopId, setContextProvider } from './core/config.js'
import { installPixelLogFlushListeners, setAttributionReader } from './core/log.js'
import { readNewsBreakAttribution } from './platforms/newsbreak.js'
import { pixels } from './core/registry.js'
import { parseShopIntegrations, parseGoogleGtagConfig } from './core/integrations.js'

/**
 * @param options.integrations shop.intergrations（JSON 字符串或对象）
 * @param options.force 是否强制重新初始化
 * @param options.shopId 店铺 ID（写入日志请求头）
 * @param options.contextProvider () => ({ checkoutId, orderId, contact, delivery, costs, cartItems, extra, integrations })
 * @param options.sdk SDK 配置（statsApiBase / signSecret / app / env / enableLog / headers / fetch）
 */
export async function initPixels(options = {}) {
  if (!isBrowser()) return

  if (options.sdk) configurePixelSdk(options.sdk)
  if (options.shopId) setShopId(options.shopId)
  if (options.contextProvider) setContextProvider(options.contextProvider)

  setAttributionReader(readNewsBreakAttribution)
  installPixelLogFlushListeners()

  const parsed = parseShopIntegrations(options.integrations)
  if (!parsed) {
    console.warn('[pixel-sdk] 跳过像素初始化：integrations 为空或解析失败', {
      rawType: typeof options.integrations,
    })
    return
  }

  const googleGtag = parseGoogleGtagConfig(parsed)

  await pixels.initialize(
    {
      tiktokPixels: parsed.tikTokPixels || [],
      facebookPixels: parsed.facebookPixels || [],
      newsbreakPixels: parsed.newsBreakPixels || [],
      bigoPixels: parsed.bigoPixels || [],
      smartNewsPixels: parsed.smartNewsPixelTagIds || [],
      mediaGoAdIds: parsed.mediaGoAdIds || [],
      mediaGoAccountNames: parsed.mediaGoAccountNames || [],
      roaiPixels: parsed.roaiPixels || [],
      applovinPixelEventKey: parsed.applovinPixelEventKey,
      extensionCode: parsed.extensionCode ?? '',
      pinterestAccountId: parsed.pinterestAccountId || '',
      snapchatPixelId: parsed.snapchatPixelId || '',
      isEnableMintegralPixel: Boolean(parsed.isEnableMintegralPixel),
      integrations: parsed,
      googleGtag: googleGtag ?? undefined,
    },
    options.force ?? false,
  )
  // 脚本通过 requestIdleCallback 懒加载；track* 内部会 await pixels.ensureAll()
}
