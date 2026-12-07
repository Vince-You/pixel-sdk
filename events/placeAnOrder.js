/**
 * PlaceAnOrder（点击支付按钮）上报。
 *
 * TikTok PlaceAnOrder 已于 2025-05-01 被官方软废弃（2027 下线），且这里是点击支付按钮时
 * 就报、不是支付成功，容易多算转化 —— 所以 TikTok 只保留 Purchase。
 * Facebook / Pinterest 仍复用点击时机上报各自事件。
 */
import { withPixelFunnel, runPixel, isFn } from '../core/guard.js'
import { hasPixelFired } from '../core/dedupe.js'
import {
  extractLineItemFields,
  buildPinterestLineItems,
  sumOrderQuantity,
  pixelLogProps,
} from '../core/normalize.js'
import {
  canReport,
  ensurePixelsReady,
  getPixelPlatform,
  getPixelHandles,
  getPintrk,
  resolveCheckoutId,
  resolvePixelDedupeId,
} from './shared.js'

export async function trackPlaceAnOrder(params) {
  const checkoutId = resolveCheckoutId(params.checkoutId)
  const pageType = params.pageType || 'checkout'

  return withPixelFunnel(
    {
      funnelEvent: 'other',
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
      const { items, value, currency = 'USD' } = params
      const currentPixelPlatform = getPixelPlatform()
      const dedupeId = resolvePixelDedupeId()

      // 开始结账已经打过 InitiateCheckout 时，这里不再复用同名事件，避免再记一次。
      if (!hasPixelFired('initiateCheckout')) {
        // Facebook 没有 PlaceAnOrder，复用 InitiateCheckout
        runPixel(
          canReport('facebook', currentPixelPlatform.facebook),
          getPixelHandles()?.fbq,
          isFn,
          'Facebook PlaceAnOrder',
          (fbq) => {
            fbq(
              'track',
              'InitiateCheckout',
              {
                contents: items.map((item) => {
                  const f = extractLineItemFields(item)
                  return { id: f.id, quantity: f.quantity }
                }),
                value,
                currency,
              },
              { eventID: dedupeId },
            )
          },
        )

        // Pinterest 无 PlaceAnOrder 标准事件，复用 initiatecheckout
        runPixel(
          canReport('pinterest', currentPixelPlatform.pinterest),
          getPintrk(),
          isFn,
          'Pinterest place order',
          (pintrk) => {
            const pinterestLineItems =
              items.length > 0 ? buildPinterestLineItems(items) : undefined
            pintrk('track', 'initiatecheckout', {
              value,
              order_quantity: sumOrderQuantity(items),
              currency,
              event_id: dedupeId,
              ...(pinterestLineItems ? { line_items: pinterestLineItems } : {}),
            })
          },
        )
      }
    },
  )
}
