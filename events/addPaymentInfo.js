/**
 * AddPaymentInfo（添加支付信息）上报。
 * 注意：TikTok / Facebook / Pinterest / Google 的回调返回 void，
 * runPixel 会把 void 记为 success（兼容旧行为）。SmartNews / MediaGo / Mintegral 返回 boolean。
 */
import { withPixelFunnel, runPixel, isFn, hasMethod, isArray } from '../core/guard.js'
import {
  roundMoney,
  extractLineItemFields,
  buildGtagItem,
  buildSmartNewsContents,
  buildItemIds,
  buildAxonItem,
  buildPinterestLineItems,
  sumOrderQuantity,
  mapAxonPaymentType,
  normalizePhone,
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
  resolveCheckoutId,
  resolvePixelDedupeId,
  resolvePixelUserId,
  getAxonCategoryBrandFromIntegrations,
  isNewsBreakProcessReady,
  waitForNewsBreakReady,
  trackNewsBreakEvent,
  trackSmartNewsEvent,
  trackMediaGoEvent,
  updatePinterestUserData,
  updateSnapchatUserData,
  buildMintegralItems,
  buildMintegralUserData,
  mapMintegralPaymentType,
  trackMintegralEvent,
  setGoogleGtagUserData,
} from './shared.js'

export async function trackAddPaymentInfo(params) {
  const checkoutId = resolveCheckoutId(params.checkoutId)
  const pageType = params.pageType || 'checkout'

  return withPixelFunnel(
    {
      funnelEvent: 'add_payment_info',
      pageType,
      checkoutId,
      eventId: resolvePixelDedupeId(),
      props: pixelLogProps({
        value: params.value,
        currency: params.currency || 'USD',
        payment_type: params.paymentType,
        items: params.items,
      }),
    },
    async () => {
      await ensurePixelsReady()
      const { value, currency = 'USD', paymentType, email, phone, items } = params
      const currentPixelPlatform = getPixelPlatform()
      const dedupeId = resolvePixelDedupeId()

      runPixel(
        canReport('tiktok', currentPixelPlatform.tiktok),
        getPixelHandles()?.ttq,
        hasMethod('track'),
        'TikTok AddPaymentInfo',
        (ttq) =>
          ttq.track('AddPaymentInfo', { value, currency }, { event_id: dedupeId }),
      )

      runPixel(
        canReport('facebook', currentPixelPlatform.facebook),
        getPixelHandles()?.fbq,
        isFn,
        'Facebook AddPaymentInfo',
        (fbq) =>
          fbq('track', 'AddPaymentInfo', { value, currency }, { eventID: dedupeId }),
      )

      if (canReport('newsbreak', currentPixelPlatform.newsbreak)) {
        await waitForNewsBreakReady()
        const nbPayload = {
          nb_value: value,
          ...(checkoutId ? { event_id: checkoutId } : {}),
        }
        await runPixel(
          true,
          getPixelHandles()?.nbpix,
          isNewsBreakProcessReady,
          'NewsBreak add_payment_info',
          async () => {
            const fired = await trackNewsBreakEvent('add_payment_info', nbPayload)
            if (fired) console.log('NewsBreak add_payment_info event tracked:', value)
            return fired
          },
        )
        await runPixel(
          true,
          getPixelHandles()?.nbpix,
          isNewsBreakProcessReady,
          'NewsBreak place_an_order',
          async () => {
            const fired = await trackNewsBreakEvent('place_an_order', nbPayload)
            if (fired) console.log('NewsBreak place_an_order event tracked:', value)
            return fired
          },
        )
      }

      runPixel(
        canReport('roai', currentPixelPlatform.roai),
        getPixelHandles()?.roai,
        isFn,
        'ROAI add_payment_info',
        (roai) => {
          roai('event', 'add_payment_info', { value, currency })
          console.log('ROAI add_payment_info event tracked:', value)
        },
      )

      runPixel(
        canReport('axon', currentPixelPlatform.axon),
        getPixelHandles()?.axon,
        isFn,
        'Axon add_payment_info',
        (axon) => {
          const { item_category_id, item_brand } = getAxonCategoryBrandFromIntegrations()
          const axonItems = (items || []).map((item) => {
            const f = extractLineItemFields(item)
            return buildAxonItem({
              item_id: f.id,
              item_name: f.name,
              price: f.price,
              quantity: f.quantity,
              image_url: f.imageUrl,
              item_category_id,
              item_brand,
            })
          })
          if (axonItems.length === 0) {
            axonItems.push(
              buildAxonItem({
                item_id: '0',
                item_name: 'Product',
                price: value,
                quantity: 1,
                item_category_id,
                item_brand,
              }),
            )
          }
          const userId = resolvePixelUserId(email)
          axon(
            'add_payment_info',
            {
              currency,
              value,
              items: axonItems,
              user_data: {
                ...(String(email || '').trim()
                  ? { email: String(email).trim().toLowerCase() }
                  : {}),
                ...(phone ? { phone } : {}),
                ...(userId ? { user_id: userId } : {}),
              },
              payment_type: mapAxonPaymentType(paymentType),
            },
            { dedupe_id: dedupeId },
          )
        },
      )

      runPixel(
        canReport('pinterest', currentPixelPlatform.pinterest),
        getPintrk(),
        isFn,
        'Pinterest addpaymentinfo',
        (pintrk) => {
          if (email) updatePinterestUserData({ email })
          const pinterestLineItems =
            items && items.length > 0 ? buildPinterestLineItems(items) : undefined
          pintrk('track', 'addpaymentinfo', {
            value,
            currency,
            order_quantity: sumOrderQuantity(items),
            event_id: dedupeId,
            ...(pinterestLineItems ? { line_items: pinterestLineItems } : {}),
          })
        },
      )

      runPixel(
        canReport('google', currentPixelPlatform.google),
        getGtag(),
        isFn,
        'Google gtag add_payment_info',
        (gtag) => {
          setGoogleGtagUserData({ email, phone })
          const gtagItems = (items || []).map((item) => {
            const f = extractLineItemFields(item)
            return buildGtagItem({
              item_id: f.id,
              item_name: f.name,
              price: f.price,
              quantity: f.quantity,
            })
          })
          if (gtagItems.length === 0) {
            gtagItems.push(
              buildGtagItem({ item_id: '0', item_name: 'Product', price: value, quantity: 1 }),
            )
          }
          gtag('event', 'add_payment_info', {
            currency,
            value,
            items: gtagItems,
            payment_type: paymentType,
          })
        },
      )

      runPixel(
        canReport('smartnews', currentPixelPlatform.smartnews),
        getPixelHandles()?.snaq,
        isFn,
        'SmartNews AddPaymentInfo',
        () => {
          const { content_ids, contents } = buildSmartNewsContents(items)
          const fired = trackSmartNewsEvent('AddPaymentInfo', {
            currency,
            value,
            content_type: 'product',
            ...(content_ids.length > 0 ? { content_ids, contents } : {}),
          })
          if (fired) console.log('SmartNews AddPaymentInfo event tracked:', value)
          return fired
        },
      )

      runPixel(
        canReport('mediago', currentPixelPlatform.mediago),
        getPixelHandles()?.megoaa,
        isArray,
        'MediaGo add_payment_info',
        () => {
          const fired = trackMediaGoEvent('add_payment_info', {
            value,
            currency,
            importantInTotalConversion: 0,
            conversionType: 5,
          })
          if (fired) console.log('MediaGo add_payment_info event tracked:', value)
          return fired
        },
      )

      runPixel(
        canReport('snapchat', currentPixelPlatform.snapchat),
        getSnaptr(),
        isFn,
        'Snapchat ADD_BILLING',
        (snaptr) => {
          if (email || phone) {
            updateSnapchatUserData({
              user_email: email,
              user_phone_number: phone ? normalizePhone(phone) : undefined,
            })
          }
          const itemIds = buildItemIds(items)
          snaptr('track', 'ADD_BILLING', {
            currency,
            price: value,
            payment_info_available: 1,
            client_dedup_id: dedupeId,
            ...(itemIds.length > 0 ? { item_ids: itemIds } : {}),
          })
        },
      )

      runPixel(
        canReport('mintegral', currentPixelPlatform.mintegral),
        getMintegralPixel(),
        isFn,
        'Mintegral add_payment_info',
        () => {
          const mintegralItems = buildMintegralItems(items || [])
          if (mintegralItems.length === 0) return false
          return trackMintegralEvent('add_payment_info', {
            currency,
            value,
            items: mintegralItems,
            payment_type: mapMintegralPaymentType(paymentType),
            user_data: buildMintegralUserData({
              email,
              phone,
              userId: resolvePixelUserId(email),
            }),
          })
        },
      )
    },
  )
}
