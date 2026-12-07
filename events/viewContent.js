/** ViewContent（查看内容）上报。 */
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

export async function trackViewContent(params) {
  const checkoutId = resolveCheckoutId(params.checkoutId)
  const pageType = params.pageType || 'checkout'

  return withPixelFunnel(
    {
      funnelEvent: 'product_view',
      pageType,
      checkoutId,
      eventId: resolvePixelDedupeId(),
      props: pixelLogProps({
        value: params.value,
        currency: params.currency || 'USD',
        items: params.items,
      }),
    },
    async () => {
      await ensurePixelsReady()
      const currentPixelPlatform = getPixelPlatform()
      const { productId, productName, currency = 'USD', items: cartItems } = params
      const value = roundMoney(params.value)
      const dedupeId = resolvePixelDedupeId()
      // 单条退化场景下的商品 ID：去掉 Shopify GID 前缀，与多条商品/其它像素保持一致
      const normalizedProductId = productId
        ? String(productId).split('/').pop() || productId
        : productId

      runPixel(
        canReport('tiktok', currentPixelPlatform.tiktok),
        getPixelHandles()?.ttq,
        hasMethod('track'),
        'TikTok ViewContent',
        (ttq) => {
          ttq.track(
            'ViewContent',
            {
              content_id: productId?.split('/')?.pop() || '',
              content_name: productName,
              value,
              currency,
            },
            { event_id: dedupeId },
          )
        },
      )

      runPixel(
        canReport('facebook', currentPixelPlatform.facebook),
        getPixelHandles()?.fbq,
        isFn,
        'Facebook ViewContent',
        (fbq) => {
          fbq(
            'track',
            'ViewContent',
            {
              content_ids: productId ? [productId?.split('/')?.pop() || ''] : [],
              content_name: productName,
              value,
              currency,
            },
            { eventID: dedupeId },
          )
        },
      )

      if (canReport('newsbreak', currentPixelPlatform.newsbreak)) {
        await waitForNewsBreakReady()
        await runPixel(
          true,
          getPixelHandles()?.nbpix,
          isNewsBreakProcessReady,
          'NewsBreak view_content',
          async () => {
            const fired = await trackNewsBreakEvent('view_content', {
              nb_value: value,
              ...(checkoutId ? { event_id: checkoutId } : {}),
            })
            if (fired) console.log('NewsBreak view_content event tracked:', value)
            return fired
          },
        )
      }

      runPixel(
        canReport('axon', currentPixelPlatform.axon),
        getPixelHandles()?.axon,
        isFn,
        'Axon view_item',
        (axon) => {
          const { item_category_id, item_brand } = getAxonCategoryBrandFromIntegrations()
          const axonViewItems =
            cartItems && cartItems.length > 0
              ? cartItems.map((item) => {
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
              : [
                  buildAxonItem({
                    item_id: normalizedProductId,
                    item_name: productName || 'Product',
                    price: value,
                    quantity: 1,
                    item_category_id,
                    item_brand,
                  }),
                ]
          const userId = resolvePixelUserId()
          axon(
            'view_item',
            {
              currency,
              value,
              items: axonViewItems,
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
        'Pinterest viewcontent',
        (pintrk) => {
          const pinterestLineItems =
            cartItems && cartItems.length > 0
              ? buildPinterestLineItems(cartItems)
              : buildPinterestLineItems([
                  { productId, name: productName, price: value, quantity: 1 },
                ])
          pintrk('track', 'viewcontent', {
            value,
            currency,
            order_quantity: sumOrderQuantity(cartItems, 1),
            line_items: pinterestLineItems,
            event_id: dedupeId,
          })
        },
      )

      runPixel(
        canReport('google', currentPixelPlatform.google),
        getGtag(),
        isFn,
        'Google gtag view_item',
        (gtag) => {
          const gtagViewItems =
            cartItems && cartItems.length > 0
              ? cartItems.map((item) => {
                  const f = extractLineItemFields(item)
                  return buildGtagItem({
                    item_id: f.id,
                    item_name: f.name,
                    price: f.price,
                    quantity: f.quantity,
                  })
                })
              : [
                  buildGtagItem({
                    item_id: normalizedProductId,
                    item_name: productName || 'Product',
                    price: value,
                    quantity: 1,
                  }),
                ]
          gtag('event', 'view_item', { currency, value, items: gtagViewItems })
        },
      )

      runPixel(
        canReport('smartnews', currentPixelPlatform.smartnews),
        getPixelHandles()?.snaq,
        isFn,
        'SmartNews ViewContent',
        () => {
          const { content_ids, contents } =
            cartItems && cartItems.length > 0
              ? buildSmartNewsContents(cartItems)
              : buildSmartNewsContents(productId ? [{ id: productId, quantity: 1 }] : [])
          const fired = trackSmartNewsEvent('ViewContent', {
            currency,
            value,
            content_type: 'product',
            ...(content_ids.length > 0 ? { content_ids, contents } : {}),
          })
          if (fired) console.log('SmartNews ViewContent event tracked:', productId)
          return fired
        },
      )

      runPixel(
        canReport('mediago', currentPixelPlatform.mediago),
        getPixelHandles()?.megoaa,
        isArray,
        'MediaGo view_content',
        () => {
          const fired = trackMediaGoEvent('view_content', {
            value,
            currency,
            importantInTotalConversion: 0,
            conversionType: 1,
          })
          if (fired) console.log('MediaGo view_content event tracked:', productId)
          return fired
        },
      )

      runPixel(
        canReport('snapchat', currentPixelPlatform.snapchat),
        getSnaptr(),
        isFn,
        'Snapchat VIEW_CONTENT',
        (snaptr) => {
          const itemIds =
            cartItems && cartItems.length > 0
              ? buildItemIds(cartItems)
              : normalizedProductId
                ? [normalizedProductId]
                : []
          snaptr('track', 'VIEW_CONTENT', {
            currency,
            price: value,
            client_dedup_id: dedupeId,
            ...(itemIds.length > 0 ? { item_ids: itemIds } : {}),
          })
        },
      )

      runPixel(
        canReport('mintegral', currentPixelPlatform.mintegral),
        getMintegralPixel(),
        isFn,
        'Mintegral product_view',
        () => {
          const sourceItems =
            cartItems && cartItems.length > 0
              ? cartItems
              : productId
                ? [{ id: productId, name: productName, quantity: 1 }]
                : []
          const mintegralItems = buildMintegralItems(sourceItems)
          if (mintegralItems.length === 0) return false
          return trackMintegralEvent('product_view', {
            currency,
            value,
            items: mintegralItems,
          })
        },
      )
    },
  )
}
