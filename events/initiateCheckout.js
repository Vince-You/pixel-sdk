/** InitiateCheckout（开始结账）上报。 */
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
  getLineItems,
  resolveCheckoutId,
  resolvePixelDedupeId,
  resolvePixelUserId,
  getAxonCategoryBrandFromIntegrations,
  isNewsBreakProcessReady,
  waitForNewsBreakReady,
  trackNewsBreakEvent,
  trackSmartNewsEvent,
  trackMediaGoEvent,
  buildMintegralItems,
  trackMintegralEvent,
} from './shared.js'

export async function trackInitiateCheckout(params) {
  const checkoutId = resolveCheckoutId(params.checkoutId)
  const pageType = params.pageType || 'checkout'

  return withPixelFunnel(
    {
      funnelEvent: 'begin_checkout',
      pageType,
      checkoutId,
      eventId: resolvePixelDedupeId(),
      props: pixelLogProps({
        value: roundMoney(params.value),
        currency: params.currency || 'USD',
        items: params.items,
      }),
    },
    async () => {
      await ensurePixelsReady()
      const currentPixelPlatform = getPixelPlatform()
      const value = roundMoney(params.value)
      const currency = params.currency || 'USD'
      const items = params.items
      const lineItems = items || []
      const dedupeId = resolvePixelDedupeId()
      const contents = lineItems.map((i) => {
        const f = extractLineItemFields(i)
        return {
          content_id: f.id,
          content_name: f.name,
          price: f.price,
          quantity: f.quantity,
        }
      })

      runPixel(
        canReport('tiktok', currentPixelPlatform.tiktok),
        getPixelHandles()?.ttq,
        hasMethod('track'),
        'TikTok InitiateCheckout',
        (ttq) => {
          ttq.track(
            'InitiateCheckout',
            { contents, content_type: 'product_group', value, currency },
            { event_id: dedupeId },
          )
        },
      )

      runPixel(
        canReport('facebook', currentPixelPlatform.facebook),
        getPixelHandles()?.fbq,
        isFn,
        'Facebook InitiateCheckout',
        (fbq) => {
          fbq(
            'track',
            'InitiateCheckout',
            { value, currency, contents },
            { eventID: dedupeId },
          )
        },
      )

      // NewsBreak：等 init 成功（_nbBaseReady + pixel id）再发
      if (canReport('newsbreak', currentPixelPlatform.newsbreak)) {
        await waitForNewsBreakReady()
        await runPixel(
          true,
          getPixelHandles()?.nbpix,
          isNewsBreakProcessReady,
          'NewsBreak initiate_checkout',
          async () => {
            const fired = await trackNewsBreakEvent('initiate_checkout', {
              nb_value: value,
              ...(checkoutId ? { event_id: checkoutId } : {}),
            })
            if (fired) console.log('NewsBreak initiate_checkout event tracked:', value)
            return fired
          },
        )
      }

      runPixel(
        canReport('roai', currentPixelPlatform.roai),
        getPixelHandles()?.roai,
        isFn,
        'ROAI begin_checkout',
        (roai) => {
          roai('event', 'begin_checkout', { value, currency, items: lineItems })
          console.log('ROAI begin_checkout event tracked:', value)
        },
      )

      runPixel(
        canReport('axon', currentPixelPlatform.axon),
        getPixelHandles()?.axon,
        isFn,
        'Axon begin_checkout',
        (axon) => {
          const { item_category_id, item_brand } = getAxonCategoryBrandFromIntegrations()
          const axonItems = lineItems.map((item) => {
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
          const userId = resolvePixelUserId()
          axon(
            'begin_checkout',
            {
              currency,
              value,
              items: axonItems,
              ...(userId ? { user_data: { user_id: userId } } : {}),
            },
            { dedupe_id: dedupeId },
          )
        },
      )

      runPixel(
        canReport('pinterest', currentPixelPlatform.pinterest),
        getPintrk(),
        isFn,
        'Pinterest initiatecheckout',
        (pintrk) => {
          const pinterestLineItems =
            lineItems.length > 0 ? buildPinterestLineItems(lineItems) : undefined
          pintrk('track', 'initiatecheckout', {
            value,
            order_quantity: sumOrderQuantity(lineItems),
            currency,
            event_id: dedupeId,
            ...(pinterestLineItems ? { line_items: pinterestLineItems } : {}),
          })
        },
      )

      runPixel(
        canReport('google', currentPixelPlatform.google),
        getGtag(),
        isFn,
        'Google gtag begin_checkout',
        (gtag) => {
          const gtagItems = lineItems.map((item) => {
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
          gtag('event', 'begin_checkout', { currency, value, items: gtagItems })
        },
      )

      runPixel(
        canReport('smartnews', currentPixelPlatform.smartnews),
        getPixelHandles()?.snaq,
        isFn,
        'SmartNews InitiateCheckout',
        () => {
          const { content_ids, contents: snContents } = buildSmartNewsContents(lineItems)
          const fired = trackSmartNewsEvent('InitiateCheckout', {
            currency,
            value,
            content_type: 'product',
            quantity: sumOrderQuantity(lineItems),
            ...(content_ids.length > 0 ? { content_ids, contents: snContents } : {}),
          })
          if (fired) console.log('SmartNews InitiateCheckout event tracked:', value)
          return fired
        },
      )

      // MediaGo 无独立 Start Checkout 标准事件；conversionType=7
      runPixel(
        canReport('mediago', currentPixelPlatform.mediago),
        getPixelHandles()?.megoaa,
        isArray,
        'MediaGo InitiateCheckout',
        () => {
          const fired = trackMediaGoEvent(null, {
            value,
            currency,
            importantInTotalConversion: 0,
            conversionType: 7,
          })
          if (fired) console.log('MediaGo StartCheckout event tracked:', value)
          return fired
        },
      )

      runPixel(
        canReport('snapchat', currentPixelPlatform.snapchat),
        getSnaptr(),
        isFn,
        'Snapchat START_CHECKOUT',
        (snaptr) => {
          const itemIds = buildItemIds(lineItems)
          snaptr('track', 'START_CHECKOUT', {
            currency,
            price: value,
            client_dedup_id: dedupeId,
            ...(itemIds.length > 0 ? { item_ids: itemIds } : {}),
            number_items: sumOrderQuantity(lineItems),
          })
        },
      )

      runPixel(
        canReport('mintegral', currentPixelPlatform.mintegral),
        getMintegralPixel(),
        isFn,
        'Mintegral begin_checkout',
        () => {
          // 与 gtag 一致：购物车为空时仍发事件（用占位 item），避免静默跳过
          const sourceItems = lineItems.length > 0 ? lineItems : getLineItems()
          let mintegralItems = buildMintegralItems(sourceItems)
          if (mintegralItems.length === 0) {
            mintegralItems = buildMintegralItems([
              { id: '0', name: 'Product', price: value, quantity: 1 },
            ])
          }
          return trackMintegralEvent('begin_checkout', {
            currency,
            value,
            items: mintegralItems,
          })
        },
      )
    },
  )
}
