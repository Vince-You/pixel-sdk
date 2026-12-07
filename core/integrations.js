/**
 * shop.intergrations 解析与 Google gtag 配置。
 * 纯函数，无外部依赖；与项目内 googleGtagPixel.ts 行为一致。
 */

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function asStringList(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? [trimmed] : []
  }
  if (!Array.isArray(value)) return []
  return value.filter((v) => typeof v === 'string' && v.trim() !== '').map((v) => v.trim())
}

function firstNonEmptyString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (Array.isArray(value)) {
      const hit = value.find((v) => typeof v === 'string' && String(v).trim())
      if (hit != null) return String(hit).trim()
    }
  }
  return ''
}

function uniqStrings(ids) {
  return [...new Set(ids)]
}

function normalizeMeasurementId(id) {
  const trimmed = id.trim()
  if (!trimmed) return null
  return /^G-[A-Z0-9]+$/i.test(trimmed) ? trimmed.toUpperCase() : null
}

function normalizeAdsId(id) {
  const trimmed = id.trim()
  if (!trimmed) return null
  return /^AW-\d+$/i.test(trimmed) ? trimmed.toUpperCase() : null
}

function normalizeConversionSendTo(id) {
  const trimmed = id.trim()
  if (!trimmed) return null
  return /^AW-\d+\/.+$/i.test(trimmed) ? trimmed : null
}

function adsIdsFromConversionSendTo(sendToList) {
  return uniqStrings(
    sendToList
      .map((sendTo) => {
        const match = sendTo.match(/^(AW-\d+)/i)
        return match ? normalizeAdsId(match[1]) : null
      })
      .filter((v) => v != null),
  )
}

function collectStrings(value, normalizer) {
  if (typeof value === 'string') {
    const n = normalizer(value)
    return n ? [n] : []
  }
  if (!Array.isArray(value)) return []
  return uniqStrings(
    value
      .filter((v) => typeof v === 'string')
      .map(normalizer)
      .filter((v) => v != null),
  )
}

/**
 * 将后台嵌套的 shop.intergrations（facebook / tikTok / …）展平为像素代码使用的扁平字段。
 * 同时兼容旧版扁平结构；嵌套字段优先。
 */
export function flattenShopIntegrations(raw) {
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

  const flat = { ...raw }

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
    if (appLovin.applovinPixelInputs != null) {
      flat.applovinPixelInputs = appLovin.applovinPixelInputs
    }
    flat.applovinPixelEventKey = firstNonEmptyString(
      appLovin.applovinPixelEventKey,
      flat.applovinPixelEventKey,
    )
    if (appLovin.postbackValuePercentage != null) {
      flat.postbackValuePercentage = appLovin.postbackValuePercentage
    }
    if (appLovin.appLovinConversionApiToken != null) {
      flat.appLovinConversionApiToken = appLovin.appLovinConversionApiToken
    }
    const applovinPostback =
      appLovin.appLovinEnablePostbackEvent ?? appLovin.isEnableApplovinBackendReport
    if (applovinPostback != null) {
      const enabled = Boolean(applovinPostback)
      flat.appLovinEnablePostbackEvent = enabled
      flat.isEnableApplovinBackendReport = enabled
    }
    if (appLovin.extensionCode != null && !flat.extensionCode) {
      flat.extensionCode = appLovin.extensionCode
    }
  }

  const placesKey = firstNonEmptyString(
    googlePlaces?.googlePlacesApiKey,
    flat.googlePlacesApiKey,
  )
  if (placesKey) flat.googlePlacesApiKey = placesKey

  if (pinterestPixel) {
    const inputs = Array.isArray(pinterestPixel.pinterestPixelInput)
      ? pinterestPixel.pinterestPixelInput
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

  if (mintegral) {
    if (mintegral.isEnableMintegralPixel != null) {
      flat.isEnableMintegralPixel = Boolean(mintegral.isEnableMintegralPixel)
    }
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
export function parseShopIntegrations(intergrations) {
  if (intergrations == null) return null

  let parsed = intergrations
  for (let i = 0; i < 2 && typeof parsed === 'string'; i++) {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return null
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  return flattenShopIntegrations(parsed)
}

function hasGoogleGtagConfig(config) {
  if (!config) return false
  return (
    config.measurementIds.length > 0 ||
    config.adsIds.length > 0 ||
    config.conversionSendToList.length > 0
  )
}

/** 从 shop.intergrations 解析 Google gtag 配置（gids / googleAdsIds / googleAdsConversionSendTo）。 */
export function parseGoogleGtagConfig(integrations) {
  if (!integrations || typeof integrations !== 'object') return null

  const nested = integrations.googleGtag

  const config = {
    measurementIds: uniqStrings([
      ...collectStrings(nested?.measurementIds, normalizeMeasurementId),
      ...collectStrings(nested?.measurementId, normalizeMeasurementId),
      ...collectStrings(integrations.gids, normalizeMeasurementId),
      ...collectStrings(integrations.googleAnalyticsIds, normalizeMeasurementId),
      ...collectStrings(integrations.googleAnalyticsId, normalizeMeasurementId),
    ]),
    adsIds: uniqStrings([
      ...collectStrings(nested?.adsIds, normalizeAdsId),
      ...collectStrings(nested?.adsId, normalizeAdsId),
      ...collectStrings(integrations.googleAdsIds, normalizeAdsId),
      ...collectStrings(integrations.googleAdsId, normalizeAdsId),
    ]),
    conversionSendToList: uniqStrings([
      ...collectStrings(nested?.conversionSendToList, normalizeConversionSendTo),
      ...collectStrings(nested?.conversionSendTo, normalizeConversionSendTo),
      ...collectStrings(integrations.googleAdsConversionSendTo, normalizeConversionSendTo),
      ...collectStrings(integrations.googleAdsConversionSendToList, normalizeConversionSendTo),
    ]),
  }

  return hasGoogleGtagConfig(config) ? config : null
}

/** 规范化并补全 Ads ID（可从 conversion send_to 推导）。 */
export function resolveGoogleGtagConfig(config) {
  const conversionSendToList = uniqStrings(
    config.conversionSendToList.map(normalizeConversionSendTo).filter((v) => v != null),
  )
  return {
    measurementIds: uniqStrings(
      config.measurementIds.map(normalizeMeasurementId).filter((v) => v != null),
    ),
    adsIds: uniqStrings([
      ...config.adsIds.map(normalizeAdsId).filter((v) => v != null),
      ...adsIdsFromConversionSendTo(conversionSendToList),
    ]),
    conversionSendToList,
  }
}

/** 合并 integrations 与显式传入的 googleGtag 配置。 */
export function buildGoogleGtagConfig(input) {
  if (!input) return null

  const fromIntegrations = input.integrations ? parseGoogleGtagConfig(input.integrations) : null

  if (input.googleGtag && hasGoogleGtagConfig(input.googleGtag)) {
    const resolved = resolveGoogleGtagConfig(input.googleGtag)
    if (!fromIntegrations) return resolved
    return {
      measurementIds: uniqStrings([
        ...fromIntegrations.measurementIds,
        ...resolved.measurementIds,
      ]),
      adsIds: uniqStrings([...fromIntegrations.adsIds, ...resolved.adsIds]),
      conversionSendToList: uniqStrings([
        ...fromIntegrations.conversionSendToList,
        ...resolved.conversionSendToList,
      ]),
    }
  }

  return fromIntegrations
}

export { uniqStrings, normalizeMeasurementId, normalizeAdsId, normalizeConversionSendTo }
