/**
 * 事件派发层共用工具：平台闸门、handle 读取、上下文取值。
 * 事件函数不再依赖任何 store，所有上下文都从参数 / contextProvider 读取。
 */
import { pixels } from '../core/registry.js'
import { pixelDedupeScopeId } from '../core/dedupe.js'
import { readContext } from '../core/config.js'
import { parseShopIntegrations } from '../core/integrations.js'
import { getGoogleGtag, getGoogleGtagConfig, setGoogleGtagUserData } from '../platforms/google.js'
import {
  isNewsBreakProcessReady,
  trackNewsBreakEvent,
  waitForNewsBreakCompletePaymentPayload,
  waitForNewsBreakReady,
} from '../platforms/newsbreak.js'
import { trackSmartNewsEvent } from '../platforms/smartnews.js'
import { trackMediaGoEvent } from '../platforms/mediago.js'
import { getBigoPixelIds } from '../platforms/bigo.js'
import { updatePinterestUserData } from '../platforms/pinterest.js'
import { updateSnapchatUserData } from '../platforms/snapchat.js'
import {
  buildMintegralItems,
  buildMintegralUserData,
  mapMintegralPaymentType,
  trackMintegralEvent,
} from '../platforms/mintegral.js'
import { loadTikTokPixel } from '../platforms/tiktok.js'

export {
  isNewsBreakProcessReady,
  trackNewsBreakEvent,
  waitForNewsBreakCompletePaymentPayload,
  waitForNewsBreakReady,
  trackSmartNewsEvent,
  trackMediaGoEvent,
  getBigoPixelIds,
  updatePinterestUserData,
  updateSnapchatUserData,
  buildMintegralItems,
  buildMintegralUserData,
  mapMintegralPaymentType,
  trackMintegralEvent,
  getGoogleGtagConfig,
  setGoogleGtagUserData,
  loadTikTokPixel,
  pixels,
}

/**
 * 是否允许向该平台派发：业务开关(flag) ∧ 店铺已配置像素条件。
 * - 有像素 ID / 账号 ID 的平台：必须已填
 * - Mintegral 等无独立 ID：看后端 isEnableMintegralPixel
 */
export function canReport(key, flag) {
  return Boolean(flag) && pixels.isConfigured(key)
}

/** 等已配置平台的第三方脚本加载完。 */
export async function ensurePixelsReady() {
  await pixels.ensureAll()
}

/** shop.intergrations（扁平化后的对象）。 */
export function getShopIntegrations() {
  return parseShopIntegrations(readContext().integrations)
}

/** 当前 checkoutId（参数优先，其次 contextProvider）。 */
export function resolveCheckoutId(explicit) {
  const fromArg = String(explicit ?? '').trim()
  if (fromArg) return fromArg
  return String(readContext().checkoutId ?? '').trim()
}

/**
 * 像素跨通道去重 ID（Axon dedupe_id / TikTok·Pinterest event_id /
 * Meta eventID / Snapchat client_dedup_id）。
 * 非 purchase：一律 sessionId；purchase 路径自己传 checkoutId。
 */
export function resolvePixelDedupeId(explicit) {
  return pixelDedupeScopeId() || String(explicit ?? '').trim()
}

/** 有邮箱则与 user_data.email 同值（像素侧再哈希）；否则用会话 id。 */
export function resolvePixelUserId(email) {
  const em = String(email ?? '').trim().toLowerCase()
  if (em) return em
  return pixelDedupeScopeId()
}

export function getPixelHandles() {
  return pixels.handles()
}

/** 兜底商品行：调用方未传 lineItems 时用 contextProvider 提供的 cartItems。 */
export function getLineItems() {
  const items = readContext().cartItems
  return Array.isArray(items) ? items : []
}

export function getGtag() {
  const handle = getPixelHandles().gtag
  return getGoogleGtag() ?? (typeof handle === 'function' ? handle : null)
}

export function getPintrk() {
  const fn = getPixelHandles().pintrk
  return typeof fn === 'function' ? fn : null
}

export function getSnaptr() {
  const fn = getPixelHandles().snaptr
  return typeof fn === 'function' ? fn : null
}

/** 以 window 为准：store 里初始 noop 也是 function，不能当作已加载。 */
export function getMintegralPixel() {
  if (typeof window === 'undefined') return null
  const fn = window.mintegralPixel
  return typeof fn === 'function' ? fn : null
}

/**
 * 业务开关：click-id 归因暂未启用，所有平台一律放行。
 * 实际上报闸门见 canReport() / pixels.isConfigured()。
 */
export function getPixelPlatform() {
  return {
    tiktok: true,
    facebook: true,
    newsbreak: true,
    bigo: true,
    roai: true,
    axon: true,
    google: true,
    pinterest: true,
    smartnews: true,
    mediago: true,
    snapchat: true,
    mintegral: true,
  }
}

/** 与 purchase 事件一致：从 shop.intergrations 的 applovinPixelInputs 读取类型、品牌。 */
export function getAxonCategoryBrandFromIntegrations() {
  try {
    const intergrations = getShopIntegrations() || {}
    const applovinPixelInputs = intergrations?.applovinPixelInputs?.[0]
    const category = applovinPixelInputs?.productCategory ?? 166
    return {
      item_category_id: String(category),
      item_brand: String(applovinPixelInputs?.productVendor ?? 'none'),
    }
  } catch {
    return { item_category_id: '166', item_brand: 'none' }
  }
}
