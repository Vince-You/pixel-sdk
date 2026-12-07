/**
 * Purchase（购买完成）上报。
 * 分三层：
 *   trackPurchase         —— 单次多平台派发（platform 数组用于跳过已由后端上报的平台）
 *   trackPurchaseComplete —— 从订单响应里兜底取 email/phone/countryCode 后调用 trackPurchase
 *   reportPurchasePixel   —— 按后端上报开关决定跳过哪些平台
 */
import { withPixelFunnel, runPixel, isFn, hasMethod, isArray, patchPixelFunnelProps } from '../core/guard.js'
import {
  roundMoney,
  extractLineItemFields,
  buildGtagItem,
  buildSmartNewsContents,
  buildItemIds,
  buildAxonItem,
  buildPinterestLineItems,
  sumOrderQuantity,
  sha256Hex,
  normalizePhone,
  normalizePhoneE164,
  pixelLogProps,
} from '../core/normalize.js'
import {
  canReport,
  ensurePixelsReady,
  getPixelPlatform,
  getPixelHandles,
  getGtag,
  getPintrk,
  getSnaptr,
  getMintegralPixel,
  resolvePixelDedupeId,
  resolvePixelUserId,
  getShopIntegrations,
  getLineItems,
  getAxonCategoryBrandFromIntegrations,
  isNewsBreakProcessReady,
  waitForNewsBreakReady,
  waitForNewsBreakCompletePaymentPayload,
  trackNewsBreakEvent,
  trackSmartNewsEvent,
  trackMediaGoEvent,
  getBigoPixelIds,
  updatePinterestUserData,
  updateSnapchatUserData,
  buildMintegralItems,
  buildMintegralUserData,
  trackMintegralEvent,
  getGoogleGtagConfig,
  setGoogleGtagUserData,
  loadTikTokPixel,
  pixels,
} from './shared.js'
import { readContext } from '../core/config.js'

function fireGtagPurchase(params) {
  const gtag = getGtag()
  if (!gtag) return false
  try {
    const {
      checkoutId,
      orderId,
      email,
      phone,
      value,
      currency,
      productName,
      shipping,
      tax,
      lineItems,
    } = params
    setGoogleGtagUserData({ email, phone })
    const gtagItems =
      lineItems && lineItems.length > 0
        ? lineItems.map((item) => {
            const f = extractLineItemFields(item)
            return buildGtagItem({
              item_id: f.id || orderId,
              item_name: f.name,
              price: f.price,
              quantity: f.quantity,
            })
          })
        : [
            buildGtagItem({
              item_id: orderId,
              item_name: productName || 'Product',
              price: value,
              quantity: 1,
            }),
          ]
    gtag('event', 'purchase', {
      transaction_id: checkoutId,
      value,
      currency,
      items: gtagItems,
      shipping: shipping ?? 0,
      tax: tax ?? 0,
    })
    const conversionSendToList = getGoogleGtagConfig()?.conversionSendToList ?? []
    for (const sendTo of conversionSendToList) {
      gtag('event', 'conversion', {
        transaction_id: checkoutId,
        send_to: sendTo,
        value,
        currency,
      })
    }
    console.log('Google gtag purchase/conversion event tracked:', orderId)
    return true
  } catch (error) {
    console.error('Google gtag purchase tracking error:', error)
    return false
  }
}

/**
 * 多平台 Purchase 派发。
 * @param platform 已由后端上报、需要前端跳过的平台名数组
 * @param params 订单数据
 * @param checkoutId 去重键（同时作为各平台 event_id / transaction_id）
 */
export async function trackPurchase(platform, params, checkoutId) {
  return withPixelFunnel(
    {
      funnelEvent: 'purchase',
      pageType: 'order_details',
      checkoutId,
      orderId: params.orderId,
      eventId: checkoutId,
      props: pixelLogProps({
        value: roundMoney(params.value),
        currency: params.currency || 'USD',
        subtotal: params.subtotal != null ? roundMoney(params.subtotal) : undefined,
        shipping: roundMoney(params.shipping ?? 0),
        tax: roundMoney(params.tax ?? 0),
        items: params.lineItems,
      }),
    },
    async () => {
      const {
        orderId,
        email,
        phone,
        countryCode,
        currency = 'USD',
        productName,
        externalId,
        lineItems,
      } = params
      const value = roundMoney(params.value)
      const subtotal = params.subtotal != null ? roundMoney(params.subtotal) : undefined
      const shipping = roundMoney(params.shipping ?? 0)
      const tax = roundMoney(params.tax ?? 0)
      await ensurePixelsReady()
      const currentPixelPlatform = getPixelPlatform()

      // Axon 像素追踪 - purchase
      runPixel(
        !platform.includes('axon') && canReport('axon', currentPixelPlatform.axon),
        getPixelHandles()?.axon,
        isFn,
        'Axon purchase',
        (axon) => {
          const intergrations = getShopIntegrations() || {}
          const applovinPixelInputs = intergrations?.applovinPixelInputs?.[0]
          const itemCategoryId = applovinPixelInputs?.productCategory || 166
          const itemBrand = applovinPixelInputs?.productVendor || 'none'

          const postbackValuePercentage =
            Math.abs(Number(intergrations?.postbackValuePercentage || 100)) / 100
          const axonPurchaseItems =
            lineItems && lineItems.length > 0
              ? lineItems.map((item) => {
                  const f = extractLineItemFields(item)
                  return buildAxonItem({
                    item_id: f.id || orderId,
                    item_name: f.name,
                    price: f.price,
                    quantity: f.quantity,
                    image_url: f.imageUrl,
                    item_category_id: itemCategoryId,
                    item_brand: itemBrand,
                  })
                })
              : [
                  buildAxonItem({
                    item_id: orderId,
                    item_name: productName || 'Product',
                    price: value,
                    quantity: 1,
                    item_category_id: itemCategoryId,
                    item_brand: itemBrand,
                  }),
                ]
          // user_data：与 value 同级，AppLovin 推荐随 purchase 上报（pixel 端自动哈希）
          const axonUserData = {}
          const normalizedAxonEmail = email?.trim().toLowerCase()
          if (normalizedAxonEmail) axonUserData.email = normalizedAxonEmail
          const normalizedAxonPhone = normalizePhone(phone, countryCode)
          if (normalizedAxonPhone) axonUserData.phone = normalizedAxonPhone
          const axonUserId = resolvePixelUserId(normalizedAxonEmail)
          if (axonUserId) axonUserData.user_id = axonUserId
          if (Object.keys(axonUserData).length === 0) {
            console.warn('[Axon] purchase user_data 为空（email/phone/user_id 均缺失）')
          }
          const axonTransactionId = String(checkoutId || '').trim()
          const axonPurchasePayload = {
            currency,
            value: roundMoney(value * postbackValuePercentage),
            transaction_id: axonTransactionId,
            items: axonPurchaseItems,
            shipping,
            tax,
            ...(Object.keys(axonUserData).length > 0 ? { user_data: axonUserData } : {}),
          }
          if (!axonTransactionId) {
            console.warn('[Axon] purchase 缺少 transaction_id（checkoutId 为空），仍尝试上报')
          }
          axon('purchase', axonPurchasePayload, {
            dedupe_id: axonTransactionId || resolvePixelDedupeId(checkoutId),
          })
          return true
        },
      )

      // TikTok 像素追踪（可能需 reload + 发送后短暂等待）
      if (
        !platform.includes('tiktok') &&
        canReport('tiktok', currentPixelPlatform.tiktok) &&
        getPixelHandles()?.ttq
      ) {
        console.log('backend pixel not found, frontend trackPurchase tiktok', platform)
        try {
          if (!hasMethod('identify')(getPixelHandles()?.ttq)) {
            const ttq = await loadTikTokPixel([])
            pixels.setHandle('ttq', ttq)
          }

          const ttEmail = email?.trim().toLowerCase() || ''
          const ttPhone = normalizePhoneE164(phone, countryCode)
          runPixel(
            !!(ttEmail || ttPhone),
            getPixelHandles()?.ttq,
            hasMethod('identify'),
            'TikTok identify',
            (ttq) => {
              const identifyData = {}
              if (ttEmail) identifyData.email = ttEmail
              if (ttPhone) identifyData.phone_number = ttPhone
              if (externalId) identifyData.external_id = String(externalId).trim()
              ttq.identify(identifyData)
              return true
            },
          )

          let tracked = false
          runPixel(
            true,
            getPixelHandles()?.ttq,
            hasMethod('track'),
            'TikTok Purchase',
            (ttq) => {
              const contentsSource =
                lineItems && lineItems.length > 0 ? lineItems : getLineItems()
              ttq.track(
                'Purchase',
                {
                  contents: contentsSource.map((item) => {
                    const f = extractLineItemFields(item)
                    return {
                      content_id: f.id,
                      content_name: f.name,
                      price: f.price,
                      quantity: f.quantity,
                    }
                  }),
                  content_type: 'product_group',
                  value,
                  currency,
                },
                { event_id: checkoutId },
              )
              tracked = true
              return true
            },
          )
          if (tracked) await new Promise((resolve) => setTimeout(resolve, 1000))
        } catch (error) {
          console.error('TikTok pixel tracking error:', error)
        }
      }

      // Facebook 像素追踪
      if (
        !platform.includes('facebook') &&
        canReport('facebook', currentPixelPlatform.facebook) &&
        getPixelHandles()?.fbq
      ) {
        console.log('backend pixel not found, frontend trackPurchase facebook', platform)
        let tracked = false
        runPixel(
          true,
          getPixelHandles()?.fbq,
          isFn,
          'Facebook Purchase',
          (fbq) => {
            const contentsSource =
              lineItems && lineItems.length > 0 ? lineItems : getLineItems()
            fbq(
              'track',
              'Purchase',
              {
                contents: contentsSource.map((item) => {
                  const f = extractLineItemFields(item)
                  return {
                    content_id: f.id,
                    content_name: f.name,
                    price: f.price,
                    quantity: f.quantity,
                  }
                }),
                content_type: 'product_group',
                value,
                currency,
              },
              { eventID: checkoutId },
            )
            tracked = true
            return true
          },
        )
        if (tracked) await new Promise((resolve) => setTimeout(resolve, 1000))
      }

      // NewsBreak 像素追踪 - 完成购买（email/phone SHA256；手机号带国家码）
      if (
        !platform.includes('newsbreak') &&
        canReport('newsbreak', currentPixelPlatform.newsbreak)
      ) {
        await waitForNewsBreakReady()
        const rawEmail = email?.trim().toLowerCase()
        const normalizedPhone = normalizePhone(phone, countryCode)
        const nbEmail = rawEmail ? await sha256Hex(rawEmail) : undefined
        const nbPhone = normalizedPhone ? await sha256Hex(normalizedPhone) : undefined
        await runPixel(
          true,
          getPixelHandles()?.nbpix,
          isNewsBreakProcessReady,
          'NewsBreak complete_payment',
          async () => {
            const fired = await trackNewsBreakEvent('complete_payment', {
              nb_value: value,
              nb_em: nbEmail,
              nb_ph: nbPhone,
              ...(checkoutId ? { event_id: checkoutId } : {}),
            })
            if (!fired) return false
            console.log('NewsBreak complete_payment event tracked:', value)
            const params2 = await waitForNewsBreakCompletePaymentPayload()
            if (params2) {
              patchPixelFunnelProps({ nb_pixelv2: params2 })
              return true
            }
            console.warn('NewsBreak complete_payment pixelv2 body not captured')
            return false
          },
        )
      }

      // Bigo 像素追踪 - 完成购买
      runPixel(
        !platform.includes('bigo') && canReport('bigo', currentPixelPlatform.bigo),
        getPixelHandles()?.bge,
        isFn,
        'Bigo ec_purchase',
        (bge) => {
          const pixelIds = getBigoPixelIds()
          if (pixelIds.length === 0) {
            console.warn('Bigo Pixel ID not found, skipping purchase event')
            return false
          }
          pixelIds.forEach((pixelId) => {
            bge('event', 'ec_purchase', { configId: pixelId, monetary: value })
          })
          console.log('Bigo ec_purchase event tracked:', pixelIds.join(', '))
          return true
        },
      )

      // ROAI 像素追踪 - 完成购买
      runPixel(
        canReport('roai', currentPixelPlatform.roai),
        getPixelHandles()?.roai,
        isFn,
        'ROAI purchase',
        (roai) => {
          roai('event', 'purchase', {
            order_id: orderId,
            value,
            currency,
            product_name: productName,
          })
          console.log('ROAI purchase event tracked:', orderId)
          return true
        },
      )

      // Pinterest 像素追踪 - checkout
      if (
        !platform.includes('pinterest') &&
        canReport('pinterest', currentPixelPlatform.pinterest) &&
        getPintrk()
      ) {
        let tracked = false
        runPixel(true, getPintrk(), isFn, 'Pinterest checkout', (pintrk) => {
          if (email || externalId) {
            updatePinterestUserData({ email, externalId })
          }
          const orderQuantity = sumOrderQuantity(lineItems)
          const pinterestLineItems =
            lineItems && lineItems.length > 0 ? buildPinterestLineItems(lineItems) : undefined
          pintrk('track', 'checkout', {
            value,
            order_quantity: orderQuantity,
            currency,
            event_id: checkoutId,
            order_id: orderId,
            ...(pinterestLineItems ? { line_items: pinterestLineItems } : {}),
          })
          tracked = true
          console.log('Pinterest checkout event tracked:', checkoutId)
          return true
        })
        if (tracked) await new Promise((resolve) => setTimeout(resolve, 1000))
      }

      // Google gtag - purchase（GA4）+ conversion（Google Ads）
      runPixel(
        !platform.includes('google') && canReport('google', currentPixelPlatform.google),
        getGtag(),
        isFn,
        'Google gtag purchase',
        () =>
          fireGtagPurchase({
            checkoutId,
            orderId,
            email,
            phone,
            value,
            currency,
            productName,
            shipping,
            tax,
            lineItems,
          }),
      )

      // SmartNews 像素追踪 - Purchase
      runPixel(
        !platform.includes('smartnews') &&
          canReport('smartnews', currentPixelPlatform.smartnews),
        getPixelHandles()?.snaq,
        isFn,
        'SmartNews Purchase',
        () => {
          const { content_ids, contents } = buildSmartNewsContents(lineItems)
          const fired = trackSmartNewsEvent('Purchase', {
            currency,
            value,
            content_type: 'product',
            quantity: sumOrderQuantity(lineItems),
            ...(content_ids.length > 0 ? { content_ids, contents } : {}),
          })
          if (fired) console.log('SmartNews Purchase event tracked:', orderId)
          return fired
        },
      )

      // MediaGo 像素追踪 - Purchase
      runPixel(
        !platform.includes('mediago') && canReport('mediago', currentPixelPlatform.mediago),
        getPixelHandles()?.megoaa,
        isArray,
        'MediaGo Purchase',
        () => {
          const fired = trackMediaGoEvent('purchase', {
            value,
            currency,
            importantInTotalConversion: 1,
            conversionType: 8,
          })
          if (fired) console.log('MediaGo Purchase event tracked:', orderId)
          return fired
        },
      )

      // Snapchat 像素追踪 - PURCHASE（price / currency / transaction_id 用于 ROAS）
      if (
        !platform.includes('snapchat') &&
        canReport('snapchat', currentPixelPlatform.snapchat) &&
        getSnaptr()
      ) {
        let tracked = false
        runPixel(true, getSnaptr(), isFn, 'Snapchat PURCHASE', (snaptr) => {
          if (email || phone) {
            updateSnapchatUserData({
              user_email: email,
              user_phone_number: phone ? normalizePhone(phone, countryCode) : undefined,
            })
          }
          const sourceItems = lineItems && lineItems.length > 0 ? lineItems : getLineItems()
          const itemIds = buildItemIds(sourceItems)
          snaptr('track', 'PURCHASE', {
            currency,
            price: value,
            transaction_id: String(orderId || checkoutId),
            client_dedup_id: checkoutId,
            ...(itemIds.length > 0 ? { item_ids: itemIds } : {}),
            number_items: sumOrderQuantity(sourceItems),
          })
          tracked = true
          console.log('Snapchat PURCHASE event tracked:', orderId)
          return true
        })
        if (tracked) await new Promise((resolve) => setTimeout(resolve, 1000))
      }

      // Mintegral 像素追踪 - purchase（value 不含 shipping/tax）
      runPixel(
        !platform.includes('mintegral') &&
          canReport('mintegral', currentPixelPlatform.mintegral),
        getMintegralPixel(),
        isFn,
        'Mintegral purchase',
        () => {
          const sourceItems = lineItems && lineItems.length > 0 ? lineItems : getLineItems()
          const purchaseItems = buildMintegralItems(sourceItems)
          if (purchaseItems.length === 0) return false
          const purchaseValue =
            subtotal != null ? subtotal : roundMoney(Math.max(0, value - shipping - tax))
          const fired = trackMintegralEvent('purchase', {
            currency,
            value: purchaseValue,
            items: purchaseItems,
            transaction_id: String(orderId || checkoutId),
            shipping,
            tax,
            user_data: buildMintegralUserData({
              email,
              phone: phone ? normalizePhone(phone, countryCode) : undefined,
              userId: resolvePixelUserId(email),
            }),
          })
          if (fired) console.log('Mintegral purchase event tracked:', orderId)
          return fired
        },
      )
    },
  )
}

/** 从订单响应中兜底取 email/phone/countryCode 后上报 Purchase。 */
export async function trackPurchaseComplete(platform, checkoutId, responseData, orderDetails) {
  const trackingId = String(checkoutId ?? '').trim()
  if (!trackingId) return

  const ctx = readContext()
  const purchaseOrderId =
    responseData?.orderId ??
    orderDetails?.orderId ??
    orderDetails?.orderStats?.mainOrderId ??
    responseData?.orderDetails?.orderId ??
    responseData?.orderDetails?.orderStats?.mainOrderId ??
    checkoutId
  // email/phone/countryCode 多来源兜底，保证 AppLovin user_data 能取到值
  const purchaseEmail =
    orderDetails?.shippingAddress?.email ||
    orderDetails?.email ||
    responseData?.email ||
    responseData?.checkout?.email ||
    responseData?.checkout?.shippingAddress?.email ||
    responseData?.shippingAddress?.email ||
    ctx?.contact?.email ||
    ''
  const purchasePhone =
    orderDetails?.shippingAddress?.phone ||
    orderDetails?.phone ||
    responseData?.checkout?.shippingAddress?.phone ||
    responseData?.shippingAddress?.phone ||
    ctx?.contact?.phone ||
    ''
  const purchaseCountryCode =
    orderDetails?.shippingAddress?.countryCode ||
    responseData?.checkout?.shippingAddress?.countryCode ||
    responseData?.shippingAddress?.countryCode ||
    ctx?.delivery?.country ||
    ''

  await trackPurchase(
    platform,
    {
      orderId: purchaseOrderId,
      email: purchaseEmail,
      phone: purchasePhone,
      countryCode: purchaseCountryCode,
      value: orderDetails?.total || responseData?.costs?.total || 0,
      subtotal:
        orderDetails?.subtotal ??
        orderDetails?.orderSummary?.subtotal ??
        responseData?.costs?.subtotal,
      currency: orderDetails?.currency || responseData?.costs?.currency || 'USD',
      productName: responseData?.costs?.productDiscounts?.[0]?.product.title || 'Product',
      shipping: orderDetails?.shipping || 0,
      tax: orderDetails?.tax || 0,
      lineItems: responseData?.costs?.productDiscounts || [],
    },
    checkoutId,
  )

  try {
    localStorage.setItem('pixel_tracking_id', trackingId)
  } catch {
    /* ignore */
  }
}

/** 按后端上报开关决定跳过哪些平台，然后上报 Purchase。 */
export async function reportPurchasePixel(checkoutId, responseData, orderDetails) {
  try {
    // NewsBreak 上报不走后端，直接前端上报
    const intergrations = getShopIntegrations() || {}
    const isNbCid =
      responseData?.checkout?.extra?.nb_cid || responseData?.checkout?.extra?.newsbreak_cid
    const isEpik = Boolean(responseData?.checkout?.extra?.epik)
    const isSandbox = responseData?.checkout?.extra?.sandbox || false
    const enableNbPostback = intergrations?.isEnableNBConversionAPI || false
    const enablePinterestBackend =
      intergrations?.isEnablePinterestBackendConversion || false
    const isEnableBigoBackendReport = intergrations?.isEnableBigoBackendReport || false
    const isEnableSmartNewsBackendConversion =
      intergrations?.isEnableSmartNewsBackendConversion || false
    const isEnableMediaGoBackendConversion =
      intergrations?.isEnableMediaGoBackendConversion || false
    const isEnableSnapchatBackendReport =
      intergrations?.isEnableSnapchatBackendReport || false
    // Pinterest：前端始终上报（event_id 与后端去重），有 epik 时走前端
    if ((isNbCid || isEpik) && !isSandbox) {
      await trackPurchaseComplete([], checkoutId, responseData, orderDetails)
    }
    if ((!isNbCid || (enableNbPostback && isNbCid)) && (!isEpik || enablePinterestBackend)) {
      // 跳过已由后端 conversion 上报的平台
      const platform = [
        ...(isEnableBigoBackendReport ? ['bigo'] : []),
        ...(isEnableSmartNewsBackendConversion ? ['smartnews'] : []),
        ...(isEnableMediaGoBackendConversion ? ['mediago'] : []),
        ...(isEnableSnapchatBackendReport ? ['snapchat'] : []),
      ]
      await trackPurchaseComplete(platform, checkoutId, responseData, orderDetails)
    }
  } catch (error) {
    console.warn('reportPurchasePixel failed, falling back to all platforms:', error)
    await trackPurchaseComplete([], checkoutId, responseData, orderDetails)
  }
}
