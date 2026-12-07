/**
 * 派发守卫：把「开关 ∧ handle 就绪 ∧ try/catch」的样板收敛到一处。
 * 漏斗上下文激活时，每次尝试都会写入 pixels/log。
 */
import { logPixel } from './log.js'

export function isFn(value) {
  return typeof value === 'function'
}

/** handle[method] 是函数（ttq.track / ttq.page 等）。 */
export function hasMethod(method) {
  return (handle) => !!handle && typeof handle[method] === 'function'
}

export function isArray(handle) {
  return Array.isArray(handle)
}

const funnelStack = []

export function beginPixelFunnel(ctx) {
  funnelStack.push(ctx)
}

export function endPixelFunnel() {
  funnelStack.pop()
}

export async function withPixelFunnel(ctx, fn) {
  beginPixelFunnel(ctx)
  try {
    return await fn()
  } finally {
    endPixelFunnel()
  }
}

function currentFunnel() {
  return funnelStack[funnelStack.length - 1] ?? null
}

/**
 * runPixel 开始时绑住的漏斗。complete_payment 会等 pixelv2 再落日志，
 * 这几秒里感谢页可能又压入 add_payment_info，不能到写日志时再读栈顶。
 */
const boundFunnels = []

function releaseFunnel(funnel) {
  if (!funnel) return
  const index = boundFunnels.lastIndexOf(funnel)
  if (index >= 0) boundFunnels.splice(index, 1)
}

/** 从 runPixel 的 label 推断 platform + platformEvent。 */
function parseLabel(label) {
  const l = label.trim()
  const lower = l.toLowerCase()
  if (lower.includes('identify')) return { platform: 'other', platformEvent: l, skip: true }

  const rules = [
    { re: /tiktok/i, platform: 'tiktok' },
    { re: /facebook|meta|fbq/i, platform: 'facebook' },
    { re: /google|gtag|ga4/i, platform: 'google' },
    { re: /axon|applovin/i, platform: 'axon' },
    { re: /newsbreak|nbpix/i, platform: 'newsbreak' },
    { re: /bigo/i, platform: 'bigo' },
    { re: /roai|brainx/i, platform: 'roai' },
    { re: /pinterest|pintrk/i, platform: 'pinterest' },
    { re: /snapchat|snaptr/i, platform: 'snapchat' },
    { re: /smartnews/i, platform: 'smartnews' },
    { re: /mediago|mego/i, platform: 'mediago' },
    { re: /mintegral/i, platform: 'mintegral' },
  ]
  for (const r of rules) {
    if (r.re.test(l)) {
      const parts = l.split(/\s+/)
      const platformEvent = parts.length > 1 ? parts.slice(1).join(' ') : l
      return { platform: r.platform, platformEvent }
    }
  }
  return { platform: 'other', platformEvent: l }
}

export function patchPixelFunnelProps(extra) {
  const funnel = boundFunnels[boundFunnels.length - 1] ?? currentFunnel()
  if (!funnel || !extra) return
  funnel.props = { ...(funnel.props || {}), ...extra }
}

function emitLog(status, label, extra, funnel = currentFunnel()) {
  if (!funnel) return
  const parsed = parseLabel(label)
  if (parsed.skip) return
  logPixel({
    platform: parsed.platform,
    funnelEvent: funnel.funnelEvent,
    platformEvent: parsed.platformEvent,
    status,
    reason: extra?.reason || null,
    eventId: extra?.eventId ?? funnel.eventId ?? null,
    pageType: funnel.pageType,
    checkoutId: funnel.checkoutId,
    orderId: funnel.orderId,
    props: funnel.props || {},
  })
}

/**
 * 平台开关打开且 handle 就绪时执行回调。
 * 错误只打印带 label 的 warn，一个平台失败不影响其它平台。
 *
 * 回调返回值：
 * - true  → 已真正调用 SDK 上报 → success
 * - false → 内层判断后未上报 → 不写日志（不算派发）
 * - void  → 兼容旧调用，仍记 success（建议逐步改为显式 true/false）
 * - Promise → 等它落定后再写日志（complete_payment 要等 pixelv2 请求体）
 */
export function runPixel(enabled, handle, ready, label, run) {
  // enabled=false 可能是未配置或后端已报，避免刷屏；仅记录真实尝试
  if (!enabled) return
  const funnel = currentFunnel()
  const log = (status, extra) => emitLog(status, label, extra, funnel)
  if (!ready(handle)) {
    log('sdk_missing', { reason: 'handle_not_ready' })
    return
  }
  const finish = (fired) => {
    // 内层跳过：不写日志，避免「派发」被空跑刷高；金额统计只认 success
    if (fired === false) return
    log('success')
  }
  const fail = (error) => {
    const reason = error instanceof Error ? error.message.slice(0, 200) : 'throw'
    log('failed', { reason })
    console.error(`${label} pixel tracking error:`, error)
  }
  if (funnel) boundFunnels.push(funnel)
  let pending = false
  try {
    const fired = run(handle)
    if (fired && typeof fired.then === 'function') {
      pending = true
      return Promise.resolve(fired)
        .then(finish, fail)
        .finally(() => {
          releaseFunnel(funnel)
        })
    }
    finish(fired)
  } catch (error) {
    fail(error)
  } finally {
    if (!pending) releaseFunnel(funnel)
  }
}
