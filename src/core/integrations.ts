/**
 * shop.intergrations 解析与 Google gtag 配置。
 * 纯函数，无外部依赖；支持嵌套格式展平、旧版扁平结构与双重 JSON 编码。
 */
import type { FlatShopIntegrations, GoogleGtagConfig, PixelPlatformKey } from '../types.js'

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null
}

/**
 * 解析“默认为开、仅显式 false 关闭”的布尔开关：
 * - undefined / null / 空字符串 → undefined（按默认 true 处理）
 * - false / 0 / 'false'（忽略大小写和空格）→ false
 * - 其余（true / 1 / 'true' 等）→ true
 */
function parseOptionalBoolean(value: unknown): boolean | undefined {
  if (value == null) return undefined
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase()
    if (!trimmed) return undefined
    if (trimmed === 'false' || trimmed === '0') return false
    if (trimmed === 'true' || trimmed === '1') return true
  }
  return Boolean(value)
}

function asStringList(value: unknown): string[] {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? [trimmed] : []
  }
  if (!Array.isArray(value)) return []
  return value
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((v) => v.trim())
}

function firstNonEmptyString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (Array.isArray(value)) {
      const hit = value.find((v) => typeof v === 'string' && v.trim() !== '')
      if (hit != null) return String(hit).trim()
    }
  }
  return ''
}

export function uniqStrings(ids: string[]): string[] {
  return [...new Set(ids)]
}

export function normalizeMeasurementId(id: string): string | null {
  const trimmed = id.trim()
  if (!trimmed) return null
  return /^G-[A-Z0-9]+$/i.test(trimmed) ? trimmed.toUpperCase() : null
}

export function normalizeAdsId(id: string): string | null {
  const trimmed = id.trim()
  if (!trimmed) return null
  return /^AW-\d+$/i.test(trimmed) ? trimmed.toUpperCase() : null
}

export function normalizeConversionSendTo(id: string): string | null {
  const trimmed = id.trim()
  if (!trimmed) return null
  return /^AW-\d+\/.+$/i.test(trimmed) ? trimmed : null
}

function adsIdsFromConversionSendTo(sendToList: string[]): string[] {
  return uniqStrings(
    sendToList
      .map((sendTo) => {
        const match = sendTo.match(/^(AW-\d+)/i)
        return match ? normalizeAdsId(match[1]) : null
      })
      .filter((v): v is string => v != null),
  )
}

function collectStrings(value: unknown, normalizer: (id: string) => string | null): string[] {
  if (typeof value === 'string') {
    const n = normalizer(value)
    return n ? [n] : []
  }
  if (!Array.isArray(value)) return []
  return uniqStrings(
    value
      .filter((v): v is string => typeof v === 'string')
      .map(normalizer)
      .filter((v): v is string => v != null),
  )
}

/**
 * 将后台嵌套的 shop.intergrations（facebook / tikTok / …）展平为统一字段。
 * 同时兼容旧版扁平结构；嵌套字段优先。
 */
export function flattenShopIntegrations(raw: UnknownRecord): FlatShopIntegrations {
  const facebook = asRecord(raw.facebook)
  const tikTok = asRecord(raw.tikTok)
  const newsBreak = asRecord(raw.newsBreak)
  const bigo = asRecord(raw.bigo)
  const brainX = asRecord(raw.brainX)
  const appLovin = asRecord(raw.appLovin)
  const googlePlaces = asRecord(raw.googlePlaces)
  const pinterestPixel = asRecord(raw.pinterestPixel)
  const smartNewsPixel = asRecord(raw.smartNewsPixel)
  const mediaGoPixel = asRecord(raw.mediaGoPixel)
  const googleAds = asRecord(raw.googleAds)
  const snapchat = asRecord(raw.snapchatPixel) ?? asRecord(raw.snapchat)
  const mintegral = asRecord(raw.mintegralPixel)

  const flat: FlatShopIntegrations = { ...raw }

  if (facebook) {
    flat.facebookPixels = asStringList(facebook.facebookPixels ?? flat.facebookPixels)
    flat.facebookADM = firstNonEmptyString(facebook.facebookADM, flat.facebookADM) || 'Disabled'
    flat.facebookConversionApiTokens = asStringList(
      facebook.facebookConversionApiTokens ?? flat.facebookConversionApiTokens,
    )
    if (facebook.isEnableConversionAPI != null) {
      flat.isEnableConversionAPI = Boolean(facebook.isEnableConversionAPI)
    }
    if (facebook.isEnablePostPurchaseEvent != null) {
      flat.isEnablePostPurchaseEvent = Boolean(facebook.isEnablePostPurchaseEvent)
    }
    if (facebook.isEnableShippingCostInPurchaseEvents != null) {
      flat.isEnableShippingCostInPurchaseEvents = Boolean(
        facebook.isEnableShippingCostInPurchaseEvents,
      )
    }
    if (facebook.isEnableEventPixelDetails != null) {
      flat.isEnableEventPixelDetails = Boolean(facebook.isEnableEventPixelDetails)
    }
  }

  if (tikTok) {
    flat.tikTokPixels = asStringList(tikTok.tikTokPixels ?? flat.tikTokPixels)
    flat.tikTokADM = firstNonEmptyString(tikTok.tikTokADM, flat.tikTokADM) || 'Disabled'
    flat.tikTokAccessTokens = asStringList(tikTok.tikTokAccessTokens ?? flat.tikTokAccessTokens)
    const tikTokPostback = tikTok.tikTokEnablePostbackEvent ?? tikTok.isEnableTikTokBackendReport
    if (tikTokPostback != null) {
      const enabled = Boolean(tikTokPostback)
      flat.tikTokEnablePostbackEvent = enabled
      flat.isEnableTikTokBackendReport = enabled
    }
  }
  const tikTokPixelPurchaseFlag = parseOptionalBoolean(
    tikTok?.tikTokEnablePixelPurchaseEvent ?? raw.tikTokEnablePixelPurchaseEvent,
  )
  if (tikTokPixelPurchaseFlag !== undefined) {
    flat.tikTokEnablePixelPurchaseEvent = tikTokPixelPurchaseFlag
  } else {
    delete flat.tikTokEnablePixelPurchaseEvent
  }

  if (newsBreak) {
    flat.newsBreakPixels = asStringList(newsBreak.newsBreakPixels ?? flat.newsBreakPixels)
    if (newsBreak.isEnableNBConversionAPI != null) {
      flat.isEnableNBConversionAPI = Boolean(newsBreak.isEnableNBConversionAPI)
    }
    if (newsBreak.newsBreakPixelInputType != null) {
      flat.newsBreakPixelInputType = newsBreak.newsBreakPixelInputType
    }
  }

  if (bigo) {
    flat.bigoPixels = asStringList(bigo.bigoPixels ?? flat.bigoPixels)
    const bigoBackend = bigo.isEnableBigoBackendReport ?? bigo.bigoEnablePostBackEvent
    if (bigoBackend != null) {
      flat.isEnableBigoBackendReport = Boolean(bigoBackend)
    }
  }

  if (brainX) {
    flat.roaiPixels = asStringList(brainX.roaiPixels ?? flat.roaiPixels)
  }

  if (appLovin) {
    if (Array.isArray(appLovin.applovinPixelInputs)) {
      flat.applovinPixelInputs = appLovin.applovinPixelInputs as FlatShopIntegrations['applovinPixelInputs']
    }
    flat.applovinPixelEventKey = firstNonEmptyString(
      appLovin.applovinPixelEventKey,
      flat.applovinPixelEventKey,
    )
    if (appLovin.postbackValuePercentage != null) {
      flat.postbackValuePercentage = appLovin.postbackValuePercentage as number | string
    }
    if (typeof appLovin.appLovinConversionApiToken === 'string') {
      flat.appLovinConversionApiToken = appLovin.appLovinConversionApiToken
    }
    const applovinPostback =
      appLovin.appLovinEnablePostbackEvent ?? appLovin.isEnableApplovinBackendReport
    if (applovinPostback != null) {
      const enabled = Boolean(applovinPostback)
      flat.appLovinEnablePostbackEvent = enabled
      flat.isEnableApplovinBackendReport = enabled
    }
    if (typeof appLovin.extensionCode === 'string' && !flat.extensionCode) {
      flat.extensionCode = appLovin.extensionCode
    }
  }

  const placesKey = firstNonEmptyString(googlePlaces?.googlePlacesApiKey, flat.googlePlacesApiKey)
  if (placesKey) flat.googlePlacesApiKey = placesKey

  if (pinterestPixel) {
    const inputs = Array.isArray(pinterestPixel.pinterestPixelInput)
      ? (pinterestPixel.pinterestPixelInput as Array<{ pinterestPixelAccountId?: string }>)
      : []
    const accountIds = inputs
      .map((item) => firstNonEmptyString(item?.pinterestPixelAccountId))
      .filter(Boolean)
    flat.pinterestAccountId = firstNonEmptyString(...accountIds, flat.pinterestAccountId)
    if (inputs.length) flat.pinterestPixelInput = inputs
    if (pinterestPixel.pinterestPixelEnablePostbackEvent != null) {
      const enabled = Boolean(pinterestPixel.pinterestPixelEnablePostbackEvent)
      flat.pinterestPixelEnablePostbackEvent = enabled
      flat.isEnablePinterestBackendConversion = enabled
    }
  }

  if (smartNewsPixel) {
    const tagId = firstNonEmptyString(smartNewsPixel.smartNewsPixelPixelTagId)
    flat.smartNewsPixelTagIds = tagId ? [tagId] : asStringList(flat.smartNewsPixelTagIds)
    flat.smartNewsPixelAuthorization = firstNonEmptyString(
      smartNewsPixel.smartNewsPixelAuthorization,
      flat.smartNewsPixelAuthorization,
    )
    flat.smartNewsPixelPartnerName = firstNonEmptyString(
      smartNewsPixel.smartNewsPixelPartnerName,
      flat.smartNewsPixelPartnerName,
    )
    if (smartNewsPixel.smartNewsPixelEnablePostbackEvent != null) {
      const enabled = Boolean(smartNewsPixel.smartNewsPixelEnablePostbackEvent)
      flat.smartNewsPixelEnablePostbackEvent = enabled
      flat.isEnableSmartNewsBackendConversion = enabled
    }
  }

  if (mediaGoPixel) {
    const adId = firstNonEmptyString(mediaGoPixel.mediaGoPixelAdId)
    const accountName = firstNonEmptyString(mediaGoPixel.mediaGoPixelAccountName)
    flat.mediaGoAdIds = adId ? [adId] : asStringList(flat.mediaGoAdIds)
    flat.mediaGoAccountNames = accountName
      ? [accountName]
      : asStringList(flat.mediaGoAccountNames)
    if (mediaGoPixel.mediaGoPixelEnablePostbackEvent != null) {
      const enabled = Boolean(mediaGoPixel.mediaGoPixelEnablePostbackEvent)
      flat.mediaGoPixelEnablePostbackEvent = enabled
      flat.isEnableMediaGoBackendConversion = enabled
    }
  }

  if (snapchat) {
    flat.snapchatPixelId = firstNonEmptyString(snapchat.snapchatPixelId, flat.snapchatPixelId)
    flat.snapchatConversionApiToken = firstNonEmptyString(
      snapchat.snapchatConversionApiToken,
      flat.snapchatConversionApiToken,
    )
    if (snapchat.isEnableSnapchatBackendReport != null) {
      flat.isEnableSnapchatBackendReport = Boolean(snapchat.isEnableSnapchatBackendReport)
    }
  }

  if (mintegral && mintegral.isEnableMintegralPixel != null) {
    flat.isEnableMintegralPixel = Boolean(mintegral.isEnableMintegralPixel)
  }

  if (googleAds) {
    const gid = firstNonEmptyString(googleAds.googleAdsGId)
    const sendTo = firstNonEmptyString(googleAds.googleAdsSendTo)
    if (gid) {
      flat.gids = uniqStrings([...asStringList(flat.gids), gid])
      flat.googleAnalyticsId = gid
    }
    if (sendTo) {
      flat.googleAdsSendTo = sendTo
      flat.googleAdsIds = uniqStrings([...asStringList(flat.googleAdsIds), sendTo])
      flat.googleAdsConversionSendTo = uniqStrings([
        ...asStringList(flat.googleAdsConversionSendTo),
        sendTo,
      ])
    }
    if (googleAds.googleAdsEnablePostPurchaseEvent != null) {
      flat.googleAdsEnablePostPurchaseEvent = Boolean(googleAds.googleAdsEnablePostPurchaseEvent)
    }
  }

  return flat
}

/** 解析 shop.intergrations（支持 JSON 字符串、对象、双重编码；嵌套结构会展平）。 */
export function parseShopIntegrations(intergrations: unknown): FlatShopIntegrations | null {
  if (intergrations == null) return null

  let parsed: unknown = intergrations
  for (let i = 0; i < 2 && typeof parsed === 'string'; i++) {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return null
    }
  }

  const record = asRecord(parsed)
  if (!record) return null
  return flattenShopIntegrations(record)
}

export function hasGoogleGtagConfig(config: GoogleGtagConfig | null | undefined): boolean {
  if (!config) return false
  return (
    config.measurementIds.length > 0 ||
    config.adsIds.length > 0 ||
    config.conversionSendToList.length > 0
  )
}

/** 从 shop.intergrations 解析 Google gtag 配置（gids / googleAdsIds / googleAdsConversionSendTo）。 */
export function parseGoogleGtagConfig(integrations: unknown): GoogleGtagConfig | null {
  const raw = asRecord(integrations)
  if (!raw) return null

  const nested = asRecord(raw.googleGtag)

  const config: GoogleGtagConfig = {
    measurementIds: uniqStrings([
      ...collectStrings(nested?.measurementIds, normalizeMeasurementId),
      ...collectStrings(nested?.measurementId, normalizeMeasurementId),
      ...collectStrings(raw.gids, normalizeMeasurementId),
      ...collectStrings(raw.googleAnalyticsIds, normalizeMeasurementId),
      ...collectStrings(raw.googleAnalyticsId, normalizeMeasurementId),
    ]),
    adsIds: uniqStrings([
      ...collectStrings(nested?.adsIds, normalizeAdsId),
      ...collectStrings(nested?.adsId, normalizeAdsId),
      ...collectStrings(raw.googleAdsIds, normalizeAdsId),
      ...collectStrings(raw.googleAdsId, normalizeAdsId),
    ]),
    conversionSendToList: uniqStrings([
      ...collectStrings(nested?.conversionSendToList, normalizeConversionSendTo),
      ...collectStrings(nested?.conversionSendTo, normalizeConversionSendTo),
      ...collectStrings(raw.googleAdsConversionSendTo, normalizeConversionSendTo),
      ...collectStrings(raw.googleAdsConversionSendToList, normalizeConversionSendTo),
    ]),
  }

  return hasGoogleGtagConfig(config) ? config : null
}

/** 规范化并补全 Ads ID（可从 conversion send_to 推导）。 */
export function resolveGoogleGtagConfig(config: GoogleGtagConfig): GoogleGtagConfig {
  const conversionSendToList = uniqStrings(
    config.conversionSendToList
      .map(normalizeConversionSendTo)
      .filter((v): v is string => v != null),
  )
  return {
    measurementIds: uniqStrings(
      config.measurementIds.map(normalizeMeasurementId).filter((v): v is string => v != null),
    ),
    adsIds: uniqStrings([
      ...config.adsIds.map(normalizeAdsId).filter((v): v is string => v != null),
      ...adsIdsFromConversionSendTo(conversionSendToList),
    ]),
    conversionSendToList,
  }
}

/** 合并 integrations 与显式传入的 googleGtag 配置。 */
export function buildGoogleGtagConfig(input: {
  integrations?: unknown
  googleGtag?: GoogleGtagConfig | null
} | null | undefined): GoogleGtagConfig | null {
  if (!input) return null

  const fromIntegrations = input.integrations ? parseGoogleGtagConfig(input.integrations) : null

  if (input.googleGtag && hasGoogleGtagConfig(input.googleGtag)) {
    const resolved = resolveGoogleGtagConfig(input.googleGtag)
    if (!fromIntegrations) return resolved
    return {
      measurementIds: uniqStrings([...fromIntegrations.measurementIds, ...resolved.measurementIds]),
      adsIds: uniqStrings([...fromIntegrations.adsIds, ...resolved.adsIds]),
      conversionSendToList: uniqStrings([
        ...fromIntegrations.conversionSendToList,
        ...resolved.conversionSendToList,
      ]),
    }
  }

  return fromIntegrations
}

/** 判断某扁平配置对象是否已配置指定平台（纯函数，可用于前端闸门与单测）。 */
export function isPlatformConfiguredInFlat(
  flat: FlatShopIntegrations | null | undefined,
  key: PixelPlatformKey | string,
): boolean {
  if (!flat) return false
  switch (key) {
    case 'tiktok':
      return Boolean(flat.tikTokPixels?.length)
    case 'facebook':
      return Boolean(flat.facebookPixels?.length)
    case 'newsbreak':
      return Boolean(flat.newsBreakPixels?.length)
    case 'bigo':
      return Boolean(flat.bigoPixels?.length)
    case 'smartnews':
      return Boolean(flat.smartNewsPixelTagIds?.length)
    case 'mediago':
      return Boolean(flat.mediaGoAdIds?.length)
    case 'roai':
      return Boolean(flat.roaiPixels?.length)
    case 'axon':
      return Boolean(flat.applovinPixelEventKey?.trim())
    case 'pinterest':
      return Boolean(flat.pinterestAccountId?.trim())
    case 'snapchat':
      return Boolean(flat.snapchatPixelId?.trim())
    case 'mintegral':
      return Boolean(flat.isEnableMintegralPixel)
    case 'google':
      return parseGoogleGtagConfig(flat) !== null
    default:
      return false
  }
}
