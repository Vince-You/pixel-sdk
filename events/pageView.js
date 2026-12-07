/**
 * PageView 上报。
 * 同一页面会话内只报一次（进程内标记），重复调用直接跳过。
 */
import { withPixelFunnel, runPixel, isFn, hasMethod, isArray } from '../core/guard.js'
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
  isNewsBreakProcessReady,
  trackMintegralEvent,
} from './shared.js'

// 页面浏览追踪标记（防止重复追踪）
let pageViewTracked = false

export function resetPageViewTracked() {
  pageViewTracked = false
}

export async function trackPageView(params = {}) {
  if (pageViewTracked) {
    console.log('PageView already tracked, skipping...')
    return
  }

  const checkoutId = resolveCheckoutId(params.checkoutId)
  const pageType = params.pageType || 'checkout'

  return withPixelFunnel(
    {
      funnelEvent: 'page_view',
      pageType,
      checkoutId,
      eventId: resolvePixelDedupeId(),
    },
    async () => {
      await ensurePixelsReady()
      const currentPixelPlatform = getPixelPlatform()
      const dedupeId = resolvePixelDedupeId()

      console.log('Tracking PageView...')

      runPixel(
        canReport('tiktok', currentPixelPlatform.tiktok),
        getPixelHandles()?.ttq,
        hasMethod('track'),
        'TikTok PageView',
        (ttq) => {
          // page() 不支持 event_id；用 track + event_id 与 Events API 对齐
          ttq.track('Pageview', {}, { event_id: dedupeId })
        },
      )

      runPixel(
        canReport('facebook', currentPixelPlatform.facebook),
        getPixelHandles()?.fbq,
        isFn,
        'Facebook PageView',
        (fbq) => fbq('track', 'PageView', {}, { eventID: dedupeId }),
      )

      // NewsBreak pageload 已在初始化时入队；仅在 init 成功后门闸打开时记 funnel 日志
      runPixel(
        canReport('newsbreak', currentPixelPlatform.newsbreak),
        getPixelHandles()?.nbpix,
        isNewsBreakProcessReady,
        'NewsBreak pageload',
        () => true,
      )

      runPixel(
        canReport('bigo', currentPixelPlatform.bigo),
        getPixelHandles()?.bge,
        isFn,
        'Bigo PageView',
        (bge) => bge('event', 'PageView'),
      )

      runPixel(
        canReport('axon', currentPixelPlatform.axon),
        getPixelHandles()?.axon,
        isFn,
        'Axon page_view',
        (axon) => axon('page_view', {}, { dedupe_id: dedupeId }),
      )

      // SmartNews / MediaGo / ROAI：page view 已在各像素 base code 加载时触发；这里只记 funnel 日志
      runPixel(
        canReport('smartnews', currentPixelPlatform.smartnews),
        getPixelHandles()?.snaq,
        isFn,
        'SmartNews PageView',
        () => true,
      )

      runPixel(
        canReport('mediago', currentPixelPlatform.mediago),
        getPixelHandles()?.megoaa,
        isArray,
        'MediaGo pageview',
        () => true,
      )

      runPixel(
        canReport('roai', currentPixelPlatform.roai),
        getPixelHandles()?.roai,
        isFn,
        'ROAI page_view',
        () => true,
      )

      runPixel(
        canReport('pinterest', currentPixelPlatform.pinterest),
        getPintrk(),
        isFn,
        'Pinterest pagevisit',
        (pintrk) => pintrk('track', 'pagevisit', { event_id: dedupeId }),
      )

      runPixel(
        canReport('google', currentPixelPlatform.google),
        getGtag(),
        isFn,
        'Google gtag page_view',
        (gtag) => gtag('event', 'page_view'),
      )

      runPixel(
        canReport('snapchat', currentPixelPlatform.snapchat),
        getSnaptr(),
        isFn,
        'Snapchat PAGE_VIEW',
        (snaptr) => snaptr('track', 'PAGE_VIEW', { client_dedup_id: dedupeId }),
      )

      runPixel(
        canReport('mintegral', currentPixelPlatform.mintegral),
        getMintegralPixel(),
        isFn,
        'Mintegral page_view',
        () =>
          trackMintegralEvent('page_view', {
            url: typeof window !== 'undefined' ? window.location.href : '',
            title: typeof document !== 'undefined' ? document.title : '',
          }),
      )

      pageViewTracked = true
    },
  )
}
