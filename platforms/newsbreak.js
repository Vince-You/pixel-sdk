/**
 * NewsBreak Pixel 加载与事件上报。
 *
 * 官方 stub 使用 `arguments` + queue。nbpixel.js 启动时只回放当时的 queue：
 * 队列里的 init 才发 pixelinit，pageload 要单独再入队。这两次必须在脚本执行前同步调用。
 *
 * 上报门闸：
 * - `window._nbBaseReady`：init→pageload 启动队列回放完
 * - `window._nbPixelInitialized`：process 侧 init 真正成功后才写入
 * - 业务事件（含 complete_payment）必须两者都满足才可发
 *
 * TEMP：`NEWSBREAK_FIRST_PIXEL_ONLY` 为 true 时只 init / 上报配置列表里的第一个 pixelId
 * （NewsBreak 把多 ID 扇出视为重复上报）。官方优化后改回 false 即可恢复扇出。
 */
import { sleep } from '../core/env.js'

const SCRIPT_SRC_BASE = 'https://static.newsbreak.com/business/tracking/nbpixel.js'
const PROCESS_WAIT_MS = 5000
const BASE_READY_WAIT_MS = 8000
const NEWSBREAK_FIRST_PIXEL_ONLY = true

function selectNewsBreakPixelIds(pixelIds) {
  const list = Array.isArray(pixelIds) ? pixelIds : []
  if (!NEWSBREAK_FIRST_PIXEL_ONLY) return list
  for (let i = 0; i < list.length; i++) {
    if (String(list[i] ?? '').trim()) return [list[i]]
  }
  return []
}

function normalizePixelId(pixelId) {
  const raw = pixelId?.toLowerCase()?.trim()?.replace(/^id-/, '') || ''
  return `ID-${raw.toUpperCase()}`
}

/** 与主题共用 window._nbPixelInitialized（object map，兼容旧 Set）。 */
function ensureInitializedMap() {
  const win = window
  const cur = win._nbPixelInitialized
  if (cur && typeof cur.has === 'function' && typeof cur.forEach === 'function') {
    const obj = {}
    cur.forEach((id) => {
      obj[id] = true
    })
    win._nbPixelInitialized = obj
    return obj
  }
  if (!cur || typeof cur !== 'object' || Array.isArray(cur)) {
    win._nbPixelInitialized = {}
  }
  return win._nbPixelInitialized
}

function listInitializedIds() {
  return Object.keys(ensureInitializedMap())
}

/** 用经典脚本注入官方 stub，避免打包成模块后 `arguments` 在 Safari 上报错。 */
function installOfficialStub() {
  const win = window
  if (typeof win.nbpix === 'function') return win.nbpix

  const el = document.createElement('script')
  el.textContent =
    "!function(e,n,t,i){if(!e[i]){var p=e[i]=function(){p.process?p.process.apply(p,arguments):p.queue.push(arguments)};p.queue=[];p.t=+new Date}}(window,document,'script','nbpix');"
  ;(document.head || document.documentElement).appendChild(el)
  return win.nbpix
}

function toArgArray(input) {
  if (Array.isArray(input)) return input
  if (input && typeof input.length === 'number') return Array.prototype.slice.call(input)
  return []
}

/** process 是 regenerator 包的 Promise；队列项必须是真数组，且拒绝不能冒泡成 failed。 */
function wrapNewsBreakProcess(nbpix) {
  const raw = nbpix.process
  if (typeof raw !== 'function' || raw.__yxWrapped) return
  const wrapped = function () {
    const args = toArgArray(arguments)
    try {
      const ret = raw.apply(nbpix, args)
      if (ret && typeof ret.then === 'function') {
        return ret.catch((err) => {
          console.warn('NewsBreak process rejected:', err)
          return undefined
        })
      }
      return ret
    } catch (err) {
      console.warn('NewsBreak process threw:', err)
      return undefined
    }
  }
  wrapped.__yxWrapped = true
  nbpix.process = wrapped
}

const NB_COOKIE_NB = '__nbpix_nb'
const NB_COOKIE_UID = '__nbpix_uid'
const NB_COOKIE_UTM = '__nbpix_utm'
const NB_ID_KEYS = ['nb_cid', 'nb_aid', 'nb_fid']
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_term', 'utm_content', 'utm_campaign']

function readFirstCookie(name) {
  const parts = String(document.cookie || '').split(';')
  const prefix = `${name}=`
  for (let i = 0; i < parts.length; i++) {
    let item = parts[i]
    while (item.charAt(0) === ' ') item = item.substring(1)
    if (item.indexOf(prefix) !== 0) continue
    const raw = item.substring(prefix.length)
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }
  return null
}

function parseCookieObject(raw) {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {
    /* plain string cookie */
  }
  return null
}

function clipAttr(value) {
  if (value == null) return ''
  const text = String(value).trim()
  if (!text) return ''
  return text.length > 500 ? text.slice(0, 500) : text
}

/**
 * 广告归因以 SDK 写入的三个 cookie 为准（pixelv2 请求体也是从这里读的）：
 * `__nbpix_nb`、`__nbpix_uid`、`__nbpix_utm`。同名 cookie 取第一条，与 SDK get() 一致。
 */
export function readNewsBreakAttribution() {
  if (typeof document === 'undefined') return {}
  try {
    const out = {}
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

const PIXEL_V2_PATH = '/tracking/pixelv2'
const COMPLETE_PAYMENT_EVENT = 'complete_payment'
const PIXEL_V2_WAIT_MS = 5000

let pixelV2Hooked = false
let pendingCompletePayment = null
const completePaymentWaiters = []

function isPixelV2Url(url) {
  return url.includes('business.newsbreak.com') && url.includes(PIXEL_V2_PATH)
}

function requestUrl(input) {
  if (typeof input === 'string') return input
  if (typeof URL !== 'undefined' && input instanceof URL) return input.href
  return input.url
}

async function readRequestBody(data) {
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

/** pixelv2 的 params 全是字符串。丢掉 SDK 从表单扫出来的 ed_auto。 */
function sanitizePixelV2(raw) {
  const ev = String(raw.ev ?? '')
  if (ev !== COMPLETE_PAYMENT_EVENT) return null
  const out = {}
  for (const key of Object.keys(raw)) {
    if (key === 'ed_auto') continue
    const value = raw[key]
    if (value == null) continue
    const text = String(value).trim()
    if (!text) continue
    out[key] = text.length > 2000 ? text.slice(0, 2000) : text
  }
  return Object.keys(out).length ? out : null
}

function notePixelV2Body(text) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
  const params = sanitizePixelV2(parsed)
  if (!params) return
  pendingCompletePayment = { params, at: Date.now() }
  const waiters = completePaymentWaiters.splice(0)
  for (const waiter of waiters) waiter(params)
}

/** SDK 在发送时才读 sendBeacon / fetch，包一层就能看到 complete_payment 的请求体。 */
function installNewsBreakPixelV2Capture() {
  if (pixelV2Hooked || typeof window === 'undefined') return
  pixelV2Hooked = true
  const nav = window.navigator
  const origBeacon = nav.sendBeacon?.bind(nav)
  if (typeof origBeacon === 'function') {
    nav.sendBeacon = (url, data) => {
      const href = String(url)
      if (isPixelV2Url(href)) {
        void readRequestBody(data).then((text) => {
          if (text) notePixelV2Body(text)
        })
      }
      return origBeacon(url, data)
    }
  }
  const origFetch = window.fetch.bind(window)
  window.fetch = (input, init) => {
    const href = requestUrl(input)
    if (isPixelV2Url(href)) {
      void readRequestBody(init?.body).then((text) => {
        if (text) notePixelV2Body(text)
      })
    }
    return origFetch(input, init)
  }
}

/** 等下一次 complete_payment 的 pixelv2 请求体。超时返回 null，不阻断购买日志本身。 */
export function waitForNewsBreakCompletePaymentPayload(timeoutMs = PIXEL_V2_WAIT_MS) {
  installNewsBreakPixelV2Capture()
  if (pendingCompletePayment && Date.now() - pendingCompletePayment.at < timeoutMs) {
    const params = pendingCompletePayment.params
    pendingCompletePayment = null
    return Promise.resolve(params)
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      const index = completePaymentWaiters.indexOf(onHit)
      if (index >= 0) completePaymentWaiters.splice(index, 1)
      resolve(null)
    }, timeoutMs)
    function onHit(params) {
      clearTimeout(timer)
      pendingCompletePayment = null
      resolve(params)
    }
    completePaymentWaiters.push(onHit)
  })
}

function addPreconnect() {
  if (document.querySelector('link[href="https://static.newsbreak.com"]')) return
  const link = document.createElement('link')
  link.rel = 'preconnect'
  link.href = 'https://static.newsbreak.com'
  link.crossOrigin = 'anonymous'
  ;(document.head || document.documentElement).appendChild(link)
}

function isNewsBreakBaseReady() {
  if (typeof window === 'undefined') return false
  return window._nbBaseReady === true
}

function markNewsBreakBaseReady() {
  if (typeof window === 'undefined') return
  if (window._nbBaseReady) return
  window._nbBaseReady = true
}

/**
 * SDK 按队列回放 init → pageload。process 刚挂上就发业务事件会插队，
 * 所以等启动队列排空后再标 base ready。
 */
function armNewsbreakQueueGate(nbpix) {
  if (!nbpix || nbpix.__yxBaseGate) return
  const p = nbpix
  const pending = (p.queue && p.queue.length) || 0
  if (pending <= 0 || typeof p.process === 'function') {
    markNewsBreakBaseReady()
    return
  }
  p.__yxBaseGate = 1
  let current
  const wrap = (fn) => {
    let left = pending
    const wrapped = function () {
      let ret
      try {
        ret = fn.apply(nbpix, toArgArray(arguments))
      } catch {
        ret = undefined
      }
      const done = () => {
        left -= 1
        if (left <= 0) {
          try {
            Object.defineProperty(p, 'process', {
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
      if (ret && typeof ret.then === 'function') {
        void ret.then(done, done)
      } else {
        done()
      }
      return ret
    }
    wrapped.__yxBase = 1
    return wrapped
  }
  try {
    Object.defineProperty(p, 'process', {
      configurable: true,
      enumerable: true,
      get() {
        return current
      },
      set(fn) {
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

/** 仅在 process 已挂上时调用；未就绪返回 false。成功表示已真正进 SDK。 */
function callNbpix(nbpix, args) {
  return new Promise((resolve) => {
    try {
      if (typeof nbpix.process !== 'function') {
        resolve(false)
        return
      }
      wrapNewsBreakProcess(nbpix)
      const ret = nbpix.process.apply(nbpix, args)
      if (ret && typeof ret.then === 'function') {
        void ret.then(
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

/** 多 ID 必须全部 init；单个失败不中断。只有 process 调用成功才写入 _nbPixelInitialized。 */
async function initPixelIds(nbpix, pixelIds) {
  if (!nbpix || typeof nbpix !== 'function') return
  if (typeof nbpix.process !== 'function') return
  const initialized = ensureInitializedMap()
  const list = selectNewsBreakPixelIds(pixelIds)
  for (let i = 0; i < list.length; i++) {
    const raw = list[i]
    let pid = ''
    try {
      pid = normalizePixelId(String(raw ?? ''))
    } catch (err) {
      console.warn('Failed to normalize NewsBreak Pixel id:', raw, err)
      continue
    }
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

export function getNewsBreakPixel() {
  if (typeof window === 'undefined') return null
  const fn = window.nbpix
  return typeof fn === 'function' ? fn : null
}

/** SDK 已挂上 process（仅有占位队列不算）。加载阶段用这个，不是上报门闸。 */
function hasNewsBreakProcess(handle) {
  const candidates = [handle, getNewsBreakPixel()]
  for (const cand of candidates) {
    if (!cand || typeof cand !== 'function' || typeof cand.process !== 'function') continue
    wrapNewsBreakProcess(cand)
    return true
  }
  return false
}

async function waitForNewsBreakProcess(timeoutMs = PROCESS_WAIT_MS) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const nbpix = getNewsBreakPixel()
    if (hasNewsBreakProcess(nbpix)) return nbpix
    await sleep(100)
  }
  return hasNewsBreakProcess() ? getNewsBreakPixel() : null
}

async function waitForNewsBreakBaseReady(timeoutMs = BASE_READY_WAIT_MS) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (isNewsBreakBaseReady()) return true
    const nbpix = getNewsBreakPixel()
    // 队列已空且 process 已在：主题/结账都没挂 gate 时主动放行
    if (hasNewsBreakProcess(nbpix)) {
      const q = nbpix.queue
      if (!q || q.length === 0) {
        markNewsBreakBaseReady()
        return true
      }
    }
    await sleep(50)
  }
  if (!isNewsBreakBaseReady()) markNewsBreakBaseReady()
  return isNewsBreakBaseReady()
}

/** 可上报门闸：process 已挂上 + base 队列回放完 + 至少一枚 pixel init 成功。 */
export function isNewsBreakProcessReady(handle) {
  if (!hasNewsBreakProcess(handle)) return false
  if (!isNewsBreakBaseReady()) return false
  if (listInitializedIds().length === 0) return false
  return true
}

/** 等到可上报；超时返回 null，调用方不得强行 track。 */
export async function waitForNewsBreakReady(timeoutMs = PROCESS_WAIT_MS + BASE_READY_WAIT_MS) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const nbpix = getNewsBreakPixel()
    if (hasNewsBreakProcess(nbpix) && !isNewsBreakBaseReady()) {
      const q = nbpix.queue
      if (!q || q.length === 0) markNewsBreakBaseReady()
    }
    if (isNewsBreakProcessReady(nbpix)) return nbpix
    await sleep(100)
  }
  return isNewsBreakProcessReady() ? getNewsBreakPixel() : null
}

/** 仅在初始化成功后上报；未就绪 / init 失败返回 false。等 init→event 链式完成后再返回。 */
export async function trackNewsBreakEvent(eventName, params) {
  installNewsBreakPixelV2Capture()
  const nbpix = getNewsBreakPixel()
  if (!isNewsBreakProcessReady(nbpix)) return false

  const payload = params && Object.keys(params).length > 0 ? params : undefined
  const ids = listInitializedIds()
  if (!ids.length) return false
  const targets = NEWSBREAK_FIRST_PIXEL_ONLY ? ids.slice(0, 1) : ids

  try {
    for (const id of targets) {
      const inited = await callNbpix(nbpix, ['init', id])
      if (!inited) {
        console.warn(`NewsBreak ${eventName} skipped: init failed for ${id}`)
        return false
      }
      const sent = await callNbpix(
        nbpix,
        payload !== undefined ? ['event', eventName, payload] : ['event', eventName],
      )
      if (!sent) {
        console.warn(`NewsBreak ${eventName} skipped: event call failed for ${id}`)
        return false
      }
    }
    return true
  } catch (error) {
    console.warn(`NewsBreak ${eventName} pixel tracking error:`, error)
    return false
  }
}

function createNoopPlaceholder() {
  const placeholder = function () {
    /* SDK missing — ignore */
  }
  placeholder.queue = []
  placeholder.t = +new Date()
  return placeholder
}

/**
 * 加载 NewsBreak Pixel：
 * stub + 同步入队 init/pageload → 挂 base gate → 等 process → 等 base ready
 * → process 侧再 init 成功后才算可上报。
 */
export function loadNewsBreakPixel(pixelIds) {
  return new Promise((resolve) => {
    void (async () => {
      try {
        if (typeof window === 'undefined') {
          resolve(createNoopPlaceholder())
          return
        }

        const validIds = (pixelIds || []).map(String).map((s) => s.trim()).filter(Boolean)
        const nbpix = installOfficialStub()
        addPreconnect()
        installNewsBreakPixelV2Capture()

        const queuedId = normalizePixelId(String(selectNewsBreakPixelIds(validIds)[0] ?? ''))
        const win = window
        const baseWait = []
        if (queuedId && queuedId !== 'ID-' && typeof nbpix === 'function') {
          const initialized = ensureInitializedMap()
          const pushBase = (args) => {
            try {
              const ret = nbpix(...args)
              if (ret && typeof ret.then === 'function') baseWait.push(ret)
            } catch {
              /* ignore */
            }
          }
          // 仅入队，不在此处标 _nbPixelInitialized（等 process init 成功）
          if (!initialized[queuedId]) pushBase(['init', queuedId])
          if (!win._nbPageloadTracked) {
            pushBase(['event', 'pageload'])
            win._nbPageloadTracked = true
          }
        }

        if (baseWait.length) {
          void Promise.all(
            baseWait.map((p) => Promise.resolve(p).then(() => undefined, () => undefined)),
          ).then(markNewsBreakBaseReady, markNewsBreakBaseReady)
        } else {
          armNewsbreakQueueGate(nbpix)
        }

        const finishReady = async (handle) => {
          await waitForNewsBreakBaseReady(BASE_READY_WAIT_MS)
          if (hasNewsBreakProcess(handle)) {
            await initPixelIds(handle, validIds)
          }
          resolve(handle)
        }

        if (hasNewsBreakProcess(nbpix)) {
          await finishReady(nbpix)
          return
        }

        const existingScript = document.querySelector('script[src*="nbpixel.js"]')
        if (existingScript) {
          const ready = await waitForNewsBreakProcess(PROCESS_WAIT_MS)
          await finishReady(ready ?? getNewsBreakPixel() ?? nbpix)
          return
        }

        const script = document.createElement('script')
        script.async = true
        script.src = SCRIPT_SRC_BASE + '?t=' + 864e5 * Math.ceil(new Date().getTime() / 864e5)

        let settled = false
        const finish = (handle) => {
          if (settled) return
          settled = true
          void finishReady(handle)
        }

        const timeout = setTimeout(() => {
          console.warn('NewsBreak Pixel process wait timeout')
          finish(getNewsBreakPixel() ?? createNoopPlaceholder())
        }, 10000)

        script.onload = () => {
          void waitForNewsBreakProcess(PROCESS_WAIT_MS).then((ready) => {
            clearTimeout(timeout)
            finish(ready ?? getNewsBreakPixel() ?? createNoopPlaceholder())
          })
        }

        script.onerror = (error) => {
          clearTimeout(timeout)
          console.warn('NewsBreak Pixel script load failed:', error)
          if (script.parentNode) script.parentNode.removeChild(script)
          finish(createNoopPlaceholder())
        }

        const target = document.head || document.body || document.documentElement
        if (!target) {
          clearTimeout(timeout)
          finish(createNoopPlaceholder())
          return
        }
        target.appendChild(script)
      } catch (error) {
        console.warn('Failed to load NewsBreak Pixel:', error)
        resolve(createNoopPlaceholder())
      }
    })()
  })
}
