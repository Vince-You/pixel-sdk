/**
 * 像素派发日志（pixels/log）。
 * 批量队列 + keepalive + HMAC 签名，pagehide / visibilitychange 时自动冲刷。
 */
import type { PixelLogInput } from '../types.js'
import { canSign, debugLog, getPixelSdkConfig, getShopId, readContext } from './config.js'
import { isBrowser } from './env.js'
import {
  ensureSessionId,
  ensureVisitorId,
  newIngestionId,
  shopDomainFromLocation,
  touchSession,
} from './ids.js'

const LOG_PATH = '/api/statistics/pixels/log'

interface QueuedPixelLog {
  ingestionId: string
  platform: string
  pixelId: string | null
  funnelEvent: string
  platformEvent: string | null
  status: PixelLogInput['status']
  reason: string | null
  eventId: string | null
  pageUrl: string
  pagePath: string
  pageType?: string
  checkoutId?: string
  orderId?: string
  productId?: string
  variantId?: string
  props: Record<string, unknown>
  adParams?: Record<string, string>
  clientTs: string
}

let queue: QueuedPixelLog[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null
let listenersInstalled = false
const noConfigOnce = new Set<string>()

/** 由 dispatcher 注入：按平台返回写入日志的 pixel_id。 */
let pixelIdResolver: ((platform: string) => string | null) | null = null
/** 由 newsbreak 平台注入：读取广告归因 cookie。 */
let attributionReader: (() => Record<string, string>) | null = null

export function setPixelIdResolver(fn: ((platform: string) => string | null) | null): void {
  pixelIdResolver = typeof fn === 'function' ? fn : null
}

export function setAttributionReader(fn: (() => Record<string, string>) | null): void {
  attributionReader = typeof fn === 'function' ? fn : null
}

function readAttribution(): Record<string, string> {
  if (!attributionReader) return {}
  try {
    return attributionReader() || {}
  } catch {
    return {}
  }
}

function canSend(): boolean {
  if (!isBrowser()) return false
  const config = getPixelSdkConfig()
  if (!config.enableLog) return false
  return Boolean(config.logSink || config.statsApiBase)
}

function resolveFetch(): typeof fetch | null {
  const injected = getPixelSdkConfig().fetch
  if (typeof injected === 'function') return injected
  if (typeof fetch === 'function') return (...args) => fetch(...args)
  return null
}

async function signHeaders(method: string, path: string): Promise<Record<string, string>> {
  const secret = getPixelSdkConfig().signSecret
  if (!secret || !canSign()) return {}
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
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

function buildBatch(logs: QueuedPixelLog[]): Record<string, unknown> {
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

async function sendBatch(logs: QueuedPixelLog[]): Promise<boolean> {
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
    if (!res?.ok) {
      debugLog('pixels/log batch rejected:', res?.status)
    }
    return Boolean(res?.ok)
  } catch (err) {
    debugLog('pixels/log batch network error:', err)
    return false
  }
}

function scheduleFlush(delay = 600): void {
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    void flushPixelLogs()
  }, delay)
}

export async function flushPixelLogs(options?: { all?: boolean }): Promise<void> {
  if (!queue.length) return
  if (options?.all) {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    const batches: QueuedPixelLog[][] = []
    while (queue.length > 0) {
      batches.push(queue.splice(0, 50))
    }
    await Promise.all(batches.map((batch) => sendBatch(batch)))
    return
  }
  const batch = queue.splice(0, 50)
  await sendBatch(batch)
  if (queue.length) scheduleFlush(150)
}

export function logPixel(input: PixelLogInput): void {
  if (!canSend()) return
  if (input.status === 'no_config') {
    const key = `${input.platform}:${input.funnelEvent}:${ensureSessionId()}`
    if (noConfigOnce.has(key)) return
    noConfigOnce.add(key)
  }
  touchSession()
  const adParams = input.adParams ?? readAttribution()
  const entry: QueuedPixelLog = {
    ingestionId: input.ingestionId || newIngestionId('pix'),
    platform: input.platform,
    pixelId: input.pixelId ?? (pixelIdResolver ? pixelIdResolver(input.platform) : null) ?? null,
    funnelEvent: input.funnelEvent,
    platformEvent: input.platformEvent ?? null,
    status: input.status,
    reason: input.reason ?? null,
    eventId: input.eventId ?? null,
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
  }

  const sink = getPixelSdkConfig().logSink
  if (typeof sink === 'function') {
    try {
      sink(entry)
    } catch (err) {
      debugLog('pixels/log logSink error:', err)
    }
    return
  }

  queue.push(entry)
  if (queue.length >= 12) void flushPixelLogs()
  else scheduleFlush()
}

export function installPixelLogFlushListeners(): void {
  if (listenersInstalled || !isBrowser()) return
  listenersInstalled = true
  window.addEventListener('pagehide', () => {
    void flushPixelLogs({ all: true })
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushPixelLogs({ all: true })
  })
}

/** 测试辅助：清空内存日志队列。 */
export function resetPixelLogQueue(): void {
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
  queue = []
  noConfigOnce.clear()
}
