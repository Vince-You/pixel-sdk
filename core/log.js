/**
 * 像素派发日志（pixels/log）。
 * 批量队列 + keepalive，pagehide / visibilitychange 时冲刷。
 * 走 configurePixelSdk() 注入的 statsApiBase / signSecret / fetch。
 */
import { isBrowser } from './env.js'
import { getPixelSdkConfig, getShopId, canSign, readContext } from './config.js'
import {
  ensureSessionId,
  ensureVisitorId,
  newIngestionId,
  shopDomainFromLocation,
  touchSession,
} from './ids.js'

const LOG_PATH = '/api/statistics/pixels/log'

let queue = []
let flushTimer = null
let listenersInstalled = false
const noConfigOnce = new Set()

/** 由 registry 注入：按平台返回写入日志的 pixel_id。 */
let pixelIdResolver = null
/** 由 newsbreak 平台注入：读取广告归因 cookie。 */
let attributionReader = null

export function setPixelIdResolver(fn) {
  pixelIdResolver = typeof fn === 'function' ? fn : null
}

export function setAttributionReader(fn) {
  attributionReader = typeof fn === 'function' ? fn : null
}

function readAttribution() {
  if (!attributionReader) return {}
  try {
    return attributionReader() || {}
  } catch {
    return {}
  }
}

function canSend() {
  if (!isBrowser()) return false
  const config = getPixelSdkConfig()
  if (!config.enableLog) return false
  if (!config.statsApiBase) return false
  return true
}

function resolveFetch() {
  const injected = getPixelSdkConfig().fetch
  if (typeof injected === 'function') return injected
  if (typeof fetch === 'function') return (...args) => fetch(...args)
  return null
}

async function signHeaders(method, path) {
  const secret = getPixelSdkConfig().signSecret
  if (!secret || !canSign()) return {}
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const timestamp = Date.now()
  const nonce = Math.random().toString(36).substring(2)
  const message = `${method.toUpperCase()}:${path}:${timestamp}:${nonce}`
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message))
  const bytes = new Uint8Array(sig)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return {
    'X-Timestamp': String(timestamp),
    'X-Nonce': nonce,
    'X-Signature': btoa(binary),
  }
}

function buildBatch(logs) {
  const config = getPixelSdkConfig()
  const ctx = readContext()
  const shopId = getShopId()
  return {
    visitorId: ensureVisitorId(),
    sessionId: ensureSessionId(),
    shopId: shopId || undefined,
    shopDomain: shopDomainFromLocation(),
    app: config.app,
    env: config.env,
    logs: logs.map((l) => ({
      ...l,
      checkoutId: l.checkoutId || ctx.checkoutId || undefined,
      orderId: l.orderId || ctx.orderId || undefined,
    })),
  }
}

async function sendBatch(logs) {
  if (!logs.length || !canSend()) return false
  const doFetch = resolveFetch()
  if (!doFetch) return false
  const config = getPixelSdkConfig()
  const shopId = getShopId()
  try {
    const sign = await signHeaders('POST', LOG_PATH)
    const res = await doFetch(`${config.statsApiBase}${LOG_PATH}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(shopId ? { 'shopify-id': shopId } : {}),
        ...(config.headers || {}),
        ...sign,
      },
      body: JSON.stringify(buildBatch(logs)),
      keepalive: true,
      credentials: 'omit',
    })
    return Boolean(res?.ok)
  } catch {
    return false
  }
}

function scheduleFlush(delay = 600) {
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    void flushPixelLogs()
  }, delay)
}

export async function flushPixelLogs() {
  if (!queue.length) return
  const batch = queue.splice(0, 50)
  await sendBatch(batch)
  if (queue.length) scheduleFlush(150)
}

export function logPixel(input) {
  if (!canSend()) return
  if (input.status === 'no_config') {
    const key = `${input.platform}:${input.funnelEvent}:${ensureSessionId()}`
    if (noConfigOnce.has(key)) return
    noConfigOnce.add(key)
  }
  touchSession()
  const adParams = input.adParams ?? readAttribution()
  queue.push({
    ingestionId: input.ingestionId || newIngestionId('pix'),
    platform: input.platform,
    pixelId: input.pixelId || (pixelIdResolver ? pixelIdResolver(input.platform) : null) || null,
    funnelEvent: input.funnelEvent,
    platformEvent: input.platformEvent || null,
    status: input.status,
    reason: input.reason || null,
    eventId: input.eventId || null,
    pageUrl: input.pageUrl || window.location.href,
    pagePath: input.pagePath || window.location.pathname,
    pageType: input.pageType || undefined,
    checkoutId: input.checkoutId,
    orderId: input.orderId,
    productId: input.productId,
    variantId: input.variantId,
    props: input.props || {},
    ...(adParams && Object.keys(adParams).length ? { adParams } : {}),
    clientTs: new Date().toISOString(),
  })
  if (queue.length >= 12) void flushPixelLogs()
  else scheduleFlush()
}

export function installPixelLogFlushListeners() {
  if (listenersInstalled || !isBrowser()) return
  listenersInstalled = true
  window.addEventListener('pagehide', () => {
    void flushPixelLogs()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushPixelLogs()
  })
}
