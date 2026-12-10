/**
 * NewsBreak Pixel Provider。
 *
 * 保留完整的线上生产保障机制：
 * - 单 Pixel ID 选择策略（NEWSBREAK_FIRST_PIXEL_ONLY，避免多 ID 扇出被判重复）
 * - 官方 stub + 启动队列门闸（_nbBaseReady + _nbPixelInitialized）
 * - 广告归因 cookie 读取（__nbpix_nb / __nbpix_uid / __nbpix_utm）
 * - complete_payment 的 pixelv2 请求体抓包校验（回写 nb_pixelv2 至日志）
 */
import type {
  NbpixFunction,
  PixelProvider,
  ProviderTrackOutcome,
  ProviderTrackResult,
} from '../types.js'
import { debugLog } from '../core/config.js'
import { isBrowser, joinPixelIds, sleep, toIdList } from '../core/env.js'
import { normalizePhone, roundMoney, sha256Hex } from '../core/normalize.js'

const SCRIPT_SRC_BASE = 'https://static.newsbreak.com/business/tracking/nbpixel.js'
const PROCESS_WAIT_MS = 5000
const BASE_READY_WAIT_MS = 8000
const PIXEL_V2_WAIT_MS = 5000
const PIXEL_V2_PATH = '/tracking/pixelv2'
const COMPLETE_PAYMENT_EVENT = 'complete_payment'

/** 临时开关：仅初始化/上报配置列表里的第一个有效 Pixel ID。 */
const NEWSBREAK_FIRST_PIXEL_ONLY = true

const NB_COOKIE_NB = '__nbpix_nb'
const NB_COOKIE_UID = '__nbpix_uid'
const NB_COOKIE_UTM = '__nbpix_utm'
const NB_ID_KEYS = ['nb_cid', 'nb_aid', 'nb_fid'] as const
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_term', 'utm_content', 'utm_campaign'] as const

let pixelV2Hooked = false
let nbScriptLoadFailed = false
let pendingCompletePayment: { params: Record<string, string>; at: number } | null = null
const completePaymentWaiters: Array<(params: Record<string, string>) => void> = []

/** 内置通用事件映射（对齐 Checkout-v2 主题端与标准事件）。 */
const GENERIC_EVENT_MAP: Record<string, string> = {
  add_to_cart: 'add_to_cart',
}

export interface NewsBreakProviderOptions {
  /** NewsBreak Pixel ID（支持单值或数组；默认取首个有效 ID） */
  pixelId: string | string[]
  /** 增补自定义事件映射 */
  eventMap?: Record<string, string>
  /** 抓包 pixelv2 超时时间（ms），默认 5000；测试可设小 */
  pixelV2TimeoutMs?: number
}

function selectNewsBreakPixelIds(pixelIds: string[]): string[] {
  if (!NEWSBREAK_FIRST_PIXEL_ONLY) return pixelIds
  const first = pixelIds.find((id) => id.trim() !== '')
  return first ? [first] : []
}

function normalizePixelId(pixelId: string): string {
  const raw = pixelId.toLowerCase().trim().replace(/^id-/, '')
  return `ID-${raw.toUpperCase()}`
}

function ensureInitializedMap(): Record<string, boolean> {
  const cur = window._nbPixelInitialized
  if (cur instanceof Set) {
    const obj: Record<string, boolean> = {}
    cur.forEach((id) => {
      obj[id] = true
    })
    window._nbPixelInitialized = obj
    return obj
  }
  if (!cur || typeof cur !== 'object' || Array.isArray(cur)) {
    window._nbPixelInitialized = {}
  }
  return window._nbPixelInitialized as Record<string, boolean>
}

function listInitializedIds(): string[] {
  return Object.keys(ensureInitializedMap())
}

function toArgArray(input: unknown): unknown[] {
  if (Array.isArray(input)) return input
  if (input && typeof (input as ArrayLike<unknown>).length === 'number') {
    return Array.prototype.slice.call(input)
  }
  return []
}

function installOfficialStub(): NbpixFunction {
  if (typeof window.nbpix === 'function') return window.nbpix

  const p = function (...args: unknown[]) {
    return p.process ? p.process.apply(p, args) : p.queue.push(args)
  } as NbpixFunction
  p.queue = []
  p.t = Date.now()
  window.nbpix = p
  return p
}

function wrapNewsBreakProcess(nbpix: NbpixFunction): void {
  const raw = nbpix.process
  if (typeof raw !== 'function' || raw.__yxWrapped) return
  const wrapped = function (...args: unknown[]) {
    try {
      const ret = raw.apply(nbpix, args)
      if (ret && typeof (ret as Promise<unknown>).then === 'function') {
        return (ret as Promise<unknown>).catch((err) => {
          console.warn('NewsBreak process rejected:', err)
          return undefined
        })
      }
      return ret
    } catch (err) {
      console.warn('NewsBreak process threw:', err)
      return undefined
    }
  } as NonNullable<NbpixFunction['process']>
  wrapped.__yxWrapped = true
  nbpix.process = wrapped
}

/* ---------- 归因 Cookie 读取（供 pixels/log 使用） ---------- */

function readFirstCookie(name: string): string | null {
  const parts = String(document.cookie || '').split(';')
  const prefix = `${name}=`
  for (let i = 0; i < parts.length; i++) {
    let item = parts[i]
    while (item.charAt(0) === ' ') item = item.substring(1)
    if (!item.startsWith(prefix)) continue
    const raw = item.substring(prefix.length)
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }
  return null
}

function parseCookieObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    /* ignore */
  }
  return null
}

function clipAttr(value: unknown): string {
  if (value == null) return ''
  const text = String(value).trim()
  if (!text) return ''
  return text.length > 500 ? text.slice(0, 500) : text
}

/** 读取 NewsBreak SDK 写入的归因 Cookie（`__nbpix_nb` / `__nbpix_uid` / `__nbpix_utm`）。 */
export function readNewsBreakAttribution(): Record<string, string> {
  if (typeof document === 'undefined') return {}
  try {
    const out: Record<string, string> = {}
    const nb = parseCookieObject(readFirstCookie(NB_COOKIE_NB))
    if (nb) {
      for (const key of NB_ID_KEYS) {
        const value = clipAttr(nb[key])
        if (value) out[key] = value
      }
    }
    const uid = clipAttr(readFirstCookie(NB_COOKIE_UID))
    if (uid) out.nb_uid = uid
    const utm = parseCookieObject(readFirstCookie(NB_COOKIE_UTM))
    if (utm) {
      for (const key of UTM_KEYS) {
        const value = clipAttr(utm[key])
        if (value) out[key] = value
      }
    }
    return out
  } catch {
    return {}
  }
}

/* ---------- pixelv2 complete_payment 抓包 ---------- */

function isPixelV2Url(url: string): boolean {
  return url.includes('business.newsbreak.com') && url.includes(PIXEL_V2_PATH)
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if ('href' in input && typeof input.href === 'string') return input.href
  return (input as Request).url
}

async function readRequestBody(data: BodyInit | null | undefined): Promise<string | null> {
  if (data == null) return null
  if (typeof data === 'string') return data
  if (typeof URLSearchParams !== 'undefined' && data instanceof URLSearchParams) {
    return data.toString()
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    try {
      return await data.text()
    } catch {
      return null
    }
  }
  return null
}

function sanitizePixelV2(raw: Record<string, unknown>): Record<string, string> | null {
  if (String(raw.ev ?? '') !== COMPLETE_PAYMENT_EVENT) return null
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'ed_auto' || value == null) continue
    const text = String(value).trim()
    if (!text) continue
    out[key] = text.length > 2000 ? text.slice(0, 2000) : text
  }
  return Object.keys(out).length ? out : null
}

function notePixelV2Body(text: string): void {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
  const params = sanitizePixelV2(parsed as Record<string, unknown>)
  if (!params) return
  pendingCompletePayment = { params, at: Date.now() }
  const waiters = completePaymentWaiters.splice(0)
  for (const waiter of waiters) waiter(params)
}

function installNewsBreakPixelV2Capture(): void {
  if (pixelV2Hooked || !isBrowser()) return
  pixelV2Hooked = true
  const nav = window.navigator
  if (nav && typeof nav.sendBeacon === 'function') {
    const origBeacon = nav.sendBeacon.bind(nav)
    nav.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
      const href = String(url)
      if (isPixelV2Url(href)) {
        void readRequestBody(data).then((text) => {
          if (text) notePixelV2Body(text)
        })
      }
      return origBeacon(url, data)
    }
  }
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch.bind(window)
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const href = requestUrl(input)
      if (isPixelV2Url(href)) {
        void readRequestBody(init?.body).then((text) => {
          if (text) notePixelV2Body(text)
        })
      }
      return origFetch(input, init)
    }
  }
}

export function waitForNewsBreakCompletePaymentPayload(
  timeoutMs = PIXEL_V2_WAIT_MS,
): Promise<Record<string, string> | null> {
  installNewsBreakPixelV2Capture()
  if (pendingCompletePayment && Date.now() - pendingCompletePayment.at < timeoutMs) {
    const params = pendingCompletePayment.params
    pendingCompletePayment = null
    return Promise.resolve(params)
  }
  return new Promise((resolve) => {
    const onHit = (params: Record<string, string>) => {
      clearTimeout(timer)
      pendingCompletePayment = null
      resolve(params)
    }
    const timer = setTimeout(() => {
      const index = completePaymentWaiters.indexOf(onHit)
      if (index >= 0) completePaymentWaiters.splice(index, 1)
      resolve(null)
    }, timeoutMs)
    completePaymentWaiters.push(onHit)
  })
}

/* ---------- 启动门闸与调用封装 ---------- */

function addPreconnect(): void {
  if (document.querySelector?.('link[href="https://static.newsbreak.com"]')) return
  const link = document.createElement('link')
  link.rel = 'preconnect'
  link.href = 'https://static.newsbreak.com'
  link.crossOrigin = 'anonymous'
  ;(document.head || document.documentElement).appendChild(link)
}

function isNewsBreakBaseReady(): boolean {
  return isBrowser() && window._nbBaseReady === true
}

function markNewsBreakBaseReady(): void {
  if (isBrowser() && !window._nbBaseReady) {
    window._nbBaseReady = true
  }
}

function armNewsbreakQueueGate(nbpix: NbpixFunction): void {
  if (!nbpix || nbpix.__yxBaseGate) return
  const pending = (nbpix.queue && nbpix.queue.length) || 0
  if (pending <= 0 || typeof nbpix.process === 'function') {
    markNewsBreakBaseReady()
    return
  }
  nbpix.__yxBaseGate = 1
  let current: NbpixFunction['process']

  const wrap = (fn: NonNullable<NbpixFunction['process']>) => {
    let left = pending
    const wrapped = function (...args: unknown[]) {
      let ret: unknown
      try {
        ret = fn.apply(nbpix, toArgArray(args))
      } catch {
        ret = undefined
      }
      const done = () => {
        left -= 1
        if (left <= 0) {
          try {
            Object.defineProperty(nbpix, 'process', {
              configurable: true,
              writable: true,
              enumerable: true,
              value: wrapped,
            })
          } catch {
            /* ignore */
          }
          markNewsBreakBaseReady()
        }
      }
      if (ret && typeof (ret as Promise<unknown>).then === 'function') {
        void (ret as Promise<unknown>).then(done, done)
      } else {
        done()
      }
      return ret
    } as NonNullable<NbpixFunction['process']>
    wrapped.__yxBase = 1
    return wrapped
  }

  try {
    Object.defineProperty(nbpix, 'process', {
      configurable: true,
      enumerable: true,
      get() {
        return current
      },
      set(fn: NbpixFunction['process']) {
        if (!fn || fn.__yxBase) {
          current = fn
          return
        }
        current = wrap(fn)
      },
    })
  } catch {
    markNewsBreakBaseReady()
  }
}

function callNbpix(nbpix: NbpixFunction, args: unknown[]): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      if (typeof nbpix.process !== 'function') {
        resolve(false)
        return
      }
      wrapNewsBreakProcess(nbpix)
      const ret = nbpix.process.apply(nbpix, args)
      if (ret && typeof (ret as Promise<unknown>).then === 'function') {
        void (ret as Promise<unknown>).then(
          () => resolve(true),
          () => resolve(true),
        )
        return
      }
      resolve(true)
    } catch (err) {
      console.warn('NewsBreak call failed:', args[0], err)
      resolve(false)
    }
  })
}

export function getNewsBreakPixel(): NbpixFunction | null {
  if (!isBrowser()) return null
  return typeof window.nbpix === 'function' ? window.nbpix : null
}

function hasNewsBreakProcess(handle?: NbpixFunction | null): boolean {
  const candidates = [handle, getNewsBreakPixel()]
  for (const cand of candidates) {
    if (!cand || typeof cand !== 'function' || typeof cand.process !== 'function') continue
    wrapNewsBreakProcess(cand)
    return true
  }
  return false
}

async function initPixelIds(nbpix: NbpixFunction, pixelIds: string[]): Promise<void> {
  if (typeof nbpix.process !== 'function') return
  const initialized = ensureInitializedMap()
  const list = selectNewsBreakPixelIds(pixelIds)
  for (const raw of list) {
    const pid = normalizePixelId(raw)
    if (!pid || pid === 'ID-' || initialized[pid]) continue
    const needsManualPixelInit = Object.keys(initialized).length > 0
    try {
      const sent = await callNbpix(nbpix, ['init', pid])
      if (!sent) continue
      initialized[pid] = true
      if (needsManualPixelInit) {
        await callNbpix(nbpix, ['event', 'pixelinit'])
      }
    } catch (err) {
      console.warn(`Failed to initialize NewsBreak Pixel ${pid}:`, err)
    }
  }
}

async function waitForNewsBreakProcess(timeoutMs = PROCESS_WAIT_MS): Promise<NbpixFunction | null> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const nbpix = getNewsBreakPixel()
    if (hasNewsBreakProcess(nbpix)) return nbpix
    await sleep(100)
  }
  return hasNewsBreakProcess() ? getNewsBreakPixel() : null
}

async function waitForNewsBreakBaseReady(timeoutMs = BASE_READY_WAIT_MS): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (isNewsBreakBaseReady()) return true
    const nbpix = getNewsBreakPixel()
    if (hasNewsBreakProcess(nbpix) && (!nbpix?.queue || nbpix.queue.length === 0)) {
      markNewsBreakBaseReady()
      return true
    }
    await sleep(50)
  }
  if (!isNewsBreakBaseReady()) markNewsBreakBaseReady()
  return isNewsBreakBaseReady()
}

/** 可上报门闸：process 已挂上 + base 队列回放完 + 至少一枚 pixel init 成功。 */
export function isNewsBreakProcessReady(handle?: NbpixFunction | null): boolean {
  return (
    hasNewsBreakProcess(handle) && isNewsBreakBaseReady() && listInitializedIds().length > 0
  )
}

/** 等待 NewsBreak SDK 进入可上报状态；超时或脚本已加载失败时返回 null。 */
export async function waitForNewsBreakReady(
  timeoutMs = PROCESS_WAIT_MS + BASE_READY_WAIT_MS,
): Promise<NbpixFunction | null> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const nbpix = getNewsBreakPixel()
    if (hasNewsBreakProcess(nbpix) && !isNewsBreakBaseReady()) {
      if (!nbpix?.queue || nbpix.queue.length === 0) markNewsBreakBaseReady()
    }
    if (isNewsBreakProcessReady(nbpix)) return nbpix
    if (nbScriptLoadFailed && !hasNewsBreakProcess(nbpix)) return null
    await sleep(100)
  }
  return isNewsBreakProcessReady() ? getNewsBreakPixel() : null
}

/** 仅在初始化成功后上报事件；未就绪或调用失败返回 false。 */
export async function trackNewsBreakEvent(
  eventName: string,
  params?: Record<string, unknown>,
): Promise<boolean> {
  installNewsBreakPixelV2Capture()
  const nbpix = getNewsBreakPixel()
  if (!nbpix || !isNewsBreakProcessReady(nbpix)) return false

  const payload = params && Object.keys(params).length > 0 ? params : undefined
  const ids = listInitializedIds()
  if (!ids.length) return false
  const targets = NEWSBREAK_FIRST_PIXEL_ONLY ? ids.slice(0, 1) : ids

  try {
    for (const id of targets) {
      const inited = await callNbpix(nbpix, ['init', id])
      if (!inited) return false
      const sent = await callNbpix(
        nbpix,
        payload !== undefined ? ['event', eventName, payload] : ['event', eventName],
      )
      if (!sent) return false
    }
    return true
  } catch (error) {
    console.warn(`NewsBreak ${eventName} pixel tracking error:`, error)
    return false
  }
}

async function loadNewsBreakScript(validIds: string[]): Promise<void> {
  if (!isBrowser()) return
  nbScriptLoadFailed = false
  const nbpix = installOfficialStub()
  addPreconnect()
  installNewsBreakPixelV2Capture()

  const firstId = selectNewsBreakPixelIds(validIds)[0]
  const queuedId = firstId ? normalizePixelId(firstId) : ''
  const baseWait: unknown[] = []

  if (queuedId && queuedId !== 'ID-') {
    const initialized = ensureInitializedMap()
    const pushBase = (args: unknown[]) => {
      try {
        const ret = nbpix(...args)
        if (ret && typeof (ret as Promise<unknown>).then === 'function') baseWait.push(ret)
      } catch {
        /* ignore */
      }
    }
    if (!initialized[queuedId]) pushBase(['init', queuedId])
    if (!window._nbPageloadTracked) {
      pushBase(['event', 'pageload'])
      window._nbPageloadTracked = true
    }
  }

  if (baseWait.length) {
    void Promise.all(
      baseWait.map((p) => Promise.resolve(p).then(() => undefined, () => undefined)),
    ).then(markNewsBreakBaseReady, markNewsBreakBaseReady)
  } else {
    armNewsbreakQueueGate(nbpix)
  }

  const finishReady = async (handle: NbpixFunction | null) => {
    await waitForNewsBreakBaseReady(BASE_READY_WAIT_MS)
    if (handle && hasNewsBreakProcess(handle)) {
      await initPixelIds(handle, validIds)
    }
  }

  if (hasNewsBreakProcess(nbpix)) {
    await finishReady(nbpix)
    return
  }

  const existingScript = document.querySelector?.('script[src*="nbpixel.js"]')
  if (existingScript) {
    const ready = await waitForNewsBreakProcess(PROCESS_WAIT_MS)
    await finishReady(ready ?? getNewsBreakPixel() ?? nbpix)
    return
  }

  await new Promise<void>((resolve) => {
    const script = document.createElement('script')
    script.async = true
    script.src = `${SCRIPT_SRC_BASE}?t=${864e5 * Math.ceil(Date.now() / 864e5)}`

    let settled = false
    const finish = (handle: NbpixFunction | null) => {
      if (settled) return
      settled = true
      void finishReady(handle).finally(resolve)
    }

    const timeout = setTimeout(() => {
      console.warn('NewsBreak Pixel process wait timeout')
      finish(getNewsBreakPixel())
    }, 10000)

    script.onload = () => {
      void waitForNewsBreakProcess(PROCESS_WAIT_MS).then((ready) => {
        clearTimeout(timeout)
        finish(ready ?? getNewsBreakPixel())
      })
    }

    script.onerror = (error) => {
      clearTimeout(timeout)
      nbScriptLoadFailed = true
      console.warn('NewsBreak Pixel script load failed:', error)
      script.parentNode?.removeChild(script)
      finish(null)
    }

    const target = document.head || document.body || document.documentElement
    if (!target) {
      clearTimeout(timeout)
      finish(null)
      return
    }
    target.appendChild(script)
  })
}

/** 创建 NewsBreak Pixel Provider。 */
export function newsbreak(options: NewsBreakProviderOptions): PixelProvider | null {
  const validIds = toIdList(options?.pixelId)
  const selected = selectNewsBreakPixelIds(validIds)
  if (!selected.length) return null

  const customMap = { ...GENERIC_EVENT_MAP, ...(options.eventMap ?? {}) }

  async function fireSimpleEvent(
    eventName: string,
    payload: Record<string, unknown>,
  ): Promise<ProviderTrackOutcome> {
    if (!isNewsBreakProcessReady()) {
      return { status: 'sdk_missing', platformEvent: eventName, reason: 'handle_not_ready' }
    }
    const fired = await trackNewsBreakEvent(eventName, payload)
    if (!fired) return { status: 'skipped', platformEvent: eventName }
    debugLog(`NewsBreak ${eventName} tracked:`, payload.nb_value)
    return { status: 'success', platformEvent: eventName }
  }

  return {
    name: 'newsbreak',
    pixelIdForLog: joinPixelIds(selected),

    init() {
      return loadNewsBreakScript(validIds)
    },

    async pageview(event): Promise<ProviderTrackResult> {
      // pageload 已在 init 时同步入队；若尚未追踪则补发一次
      if (!window._nbPageloadTracked) {
        await waitForNewsBreakReady()
        const fired = await trackNewsBreakEvent(
          'pageload',
          event.checkoutId ? { event_id: event.checkoutId } : undefined,
        )
        if (fired) {
          window._nbPageloadTracked = true
          return { status: 'success', platformEvent: 'pageload' }
        }
        return { status: 'sdk_missing', platformEvent: 'pageload', reason: 'handle_not_ready' }
      }
      if (!isNewsBreakProcessReady()) {
        return { status: 'sdk_missing', platformEvent: 'pageload', reason: 'handle_not_ready' }
      }
      return { status: 'success', platformEvent: 'pageload' }
    },

    async track(event): Promise<ProviderTrackResult> {
      const p = event.params
      const value = roundMoney(p.value)
      const basePayload: Record<string, unknown> = {
        nb_value: value,
        ...(event.checkoutId ? { event_id: event.checkoutId } : {}),
      }

      switch (event.name) {
        case 'begin_checkout': {
          await waitForNewsBreakReady()
          return fireSimpleEvent('initiate_checkout', basePayload)
        }

        case 'product_view': {
          await waitForNewsBreakReady()
          return fireSimpleEvent('view_content', basePayload)
        }

        case 'add_payment_info': {
          await waitForNewsBreakReady()
          const r1 = await fireSimpleEvent('add_payment_info', basePayload)
          const r2 = await fireSimpleEvent('place_an_order', basePayload)
          return [r1, r2]
        }

        case 'place_an_order': {
          return false
        }

        case 'purchase': {
          await waitForNewsBreakReady()
          if (!isNewsBreakProcessReady()) {
            return {
              status: 'sdk_missing',
              platformEvent: 'complete_payment',
              reason: 'handle_not_ready',
            }
          }
          const rawEmail = p.email?.trim().toLowerCase()
          const normalizedPhone = normalizePhone(p.phone, p.countryCode)
          const nbEmail = rawEmail ? await sha256Hex(rawEmail) : undefined
          const nbPhone = normalizedPhone ? await sha256Hex(normalizedPhone) : undefined

          const fired = await trackNewsBreakEvent('complete_payment', {
            nb_value: value,
            nb_em: nbEmail,
            nb_ph: nbPhone,
            ...(event.checkoutId ? { event_id: event.checkoutId } : {}),
          })
          if (!fired) return false

          debugLog('NewsBreak complete_payment tracked:', value)
          const pixelv2 = await waitForNewsBreakCompletePaymentPayload(
            options.pixelV2TimeoutMs ?? PIXEL_V2_WAIT_MS,
          )
          if (!pixelv2) {
            console.warn('NewsBreak complete_payment pixelv2 body not captured')
            return false
          }
          return {
            status: 'success',
            platformEvent: 'complete_payment',
            extraLogProps: { nb_pixelv2: pixelv2 },
          }
        }

        case 'search': {
          // 同步 Checkout-v2：search 的 nb_value 传搜索关键词，金额 0 不会被记成一次搜索
          const keyword = String(p.query ?? p.search_string ?? '').trim()
          await waitForNewsBreakReady()
          const searchPayload: Record<string, unknown> = {
            ...(keyword ? { nb_value: keyword } : {}),
            ...(event.checkoutId ? { event_id: event.checkoutId } : {}),
          }
          return fireSimpleEvent(customMap.search || 'search', searchPayload)
        }

        default: {
          const mapped = customMap[event.name]
          if (!mapped) return false
          await waitForNewsBreakReady()
          return fireSimpleEvent(mapped, {
            ...(p.value != null ? { nb_value: value } : {}),
            ...(event.checkoutId ? { event_id: event.checkoutId } : {}),
          })
        }
      }
    },
  }
}
