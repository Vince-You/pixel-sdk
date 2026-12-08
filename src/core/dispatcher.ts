/**
 * 第三方像素核心分发引擎（参考 pixel-tracker/src/providers/core.js）：
 * 统一负责 Provider 注册、隐私同意管理（granted / pending / denied）、
 * 脚本按需/空闲初始化、异常隔离分发以及 pixels/log 结构化落库。
 */
import type {
  ConsentState,
  PixelDispatchEvent,
  PixelProvider,
  ProviderTrackOutcome,
  ProviderTrackResult,
} from '../types.js'
import { isBrowser, scheduleIdle } from './env.js'
import { logPixel, setPixelIdResolver } from './log.js'

const MAX_PENDING_BUFFER = 50

let providers: PixelProvider[] = []
let consentState: ConsentState = 'granted'
let started = false
const pendingBuffer: PixelDispatchEvent[] = []
/** 每个 provider 的初始化 Promise 缓存（保证只 init 一次，且 dispatch 可等待就绪）。 */
const initPromises = new Map<PixelProvider, Promise<void>>()

/** 定义自定义第三方平台 Provider（类型辅助函数，对齐 pixel-tracker）。 */
export function defineProvider<T extends PixelProvider>(provider: T): T {
  return provider
}

function safeSync(fn: () => void, label: string): void {
  try {
    fn()
  } catch (error) {
    console.warn(`[pixel-sdk] ${label} error:`, error)
  }
}

/** 确保单个 provider 完成 init（缓存 Promise，失败不阻断其他平台）。 */
function ensureProviderInit(provider: PixelProvider): Promise<void> {
  const existing = initPromises.get(provider)
  if (existing) return existing

  const promise = Promise.resolve()
    .then(() => provider.init())
    .catch((error) => {
      console.warn(`[pixel-sdk] provider "${provider.name}" init failed:`, error)
    })

  initPromises.set(provider, promise)
  return promise
}

/** 启动所有已注册的 provider 并回放 pending 期间缓存的事件。 */
async function startProviders(lazy: boolean): Promise<void> {
  if (started || !isBrowser()) return
  started = true

  const list = [...providers]
  if (lazy) {
    scheduleIdle(() => {
      for (const provider of list) {
        void ensureProviderInit(provider)
      }
    })
  } else {
    for (const provider of list) {
      void ensureProviderInit(provider)
    }
  }

  // 回放 pending 期间缓存的事件（串行按顺序回放，确保 PageView 先于业务事件）
  const buffered = pendingBuffer.splice(0)
  for (const evt of buffered) {
    await emitToProviders(evt)
  }
}

/** 将 Provider 返回值规范为统一的结构化结果数组。 */
function normalizeOutcomes(
  result: ProviderTrackResult,
  defaultEventName: string,
): ProviderTrackOutcome[] {
  if (result === false) {
    return [{ status: 'skipped' }]
  }
  if (result === undefined || result === true) {
    return [{ status: 'success', platformEvent: defaultEventName }]
  }
  return Array.isArray(result) ? result : [result]
}

/** 将单个 provider 的执行结果写入 pixels/log。 */
function recordOutcome(
  provider: PixelProvider,
  event: PixelDispatchEvent,
  outcome: ProviderTrackOutcome,
): void {
  if (outcome.status === 'skipped') return

  const props = outcome.extraLogProps
    ? { ...event.logProps, ...outcome.extraLogProps }
    : event.logProps

  logPixel({
    platform: provider.name,
    pixelId: provider.pixelIdForLog ?? null,
    funnelEvent: event.funnelEvent,
    platformEvent: outcome.platformEvent ?? event.name,
    status: outcome.status,
    reason: outcome.reason ?? null,
    eventId: event.eventId || null,
    pageType: event.pageType,
    checkoutId: event.checkoutId || undefined,
    orderId: event.orderId || undefined,
    props,
  })
}

/** 向单个 provider 派发事件（先确保该 provider 已 init，再隔离执行并记日志）。 */
async function emitToOne(provider: PixelProvider, event: PixelDispatchEvent): Promise<boolean> {
  if (event.skipPlatforms?.has(provider.name)) return false

  await ensureProviderInit(provider)

  try {
    const rawResult =
      event.name === 'page_view' && typeof provider.pageview === 'function'
        ? await provider.pageview(event)
        : await provider.track(event)

    const outcomes = normalizeOutcomes(rawResult, event.name)
    let anySuccess = false
    for (const outcome of outcomes) {
      if (outcome.status === 'success') anySuccess = true
      recordOutcome(provider, event, outcome)
    }
    return anySuccess
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 200) : 'throw'
    console.error(`[pixel-sdk] ${provider.name} ${event.name} tracking error:`, error)
    recordOutcome(provider, event, {
      status: 'failed',
      platformEvent: event.name,
      reason,
    })
    return false
  }
}

/** 并发派发事件给所有已注册的 providers，返回是否有至少一个平台成功上报。 */
async function emitToProviders(event: PixelDispatchEvent): Promise<boolean> {
  if (!providers.length) return false
  const results = await Promise.all(providers.map((provider) => emitToOne(provider, event)))
  return results.some(Boolean)
}

/** 注册 Provider 列表与初始同意状态（由 init / initPixels 调用）。 */
export function useProviders(
  list: Array<PixelProvider | null | undefined>,
  options: { consent?: ConsentState; lazy?: boolean; force?: boolean } = {},
): void {
  const force = options.force ?? false
  if (started && !force) return

  providers = (list ?? []).filter((p): p is PixelProvider => Boolean(p))
  consentState = options.consent ?? 'granted'
  started = false
  initPromises.clear()
  if (consentState === 'denied') pendingBuffer.length = 0

  if (consentState === 'granted') {
    void startProviders(options.lazy ?? false)
  }
}

/** 动态更新用户隐私同意状态（granted / pending / denied）。 */
export async function setConsent(next: ConsentState): Promise<void> {
  if (next === consentState) return
  consentState = next

  if (next === 'granted') {
    if (started) {
      providers.forEach((p) => p.grant && safeSync(() => p.grant?.(), `${p.name}.grant`))
    } else {
      await startProviders(false)
    }
  } else if (next === 'denied') {
    pendingBuffer.length = 0
    if (started) {
      providers.forEach((p) => p.revoke && safeSync(() => p.revoke?.(), `${p.name}.revoke`))
    }
  }
}

export function getConsent(): ConsentState {
  return consentState
}

/** 派发标准化事件：根据 consent 状态决定丢弃、缓存或立即分发。返回是否有平台成功上报。 */
export async function dispatch(event: PixelDispatchEvent): Promise<boolean> {
  if (!isBrowser() || !providers.length || consentState === 'denied') return false
  if (consentState === 'pending') {
    if (pendingBuffer.length < MAX_PENDING_BUFFER) {
      pendingBuffer.push(event)
    }
    return false
  }
  if (!started) {
    await startProviders(false)
  }
  return emitToProviders(event)
}

/** 确保所有已注册平台完成初始化（仅在 consent=granted 时触发）。 */
export async function ensureAllProvidersReady(): Promise<void> {
  if (!isBrowser() || consentState !== 'granted') return
  await Promise.all(providers.map((provider) => ensureProviderInit(provider)))
}

/** 查询当前已注册的平台列表。 */
export function getRegisteredProviders(): readonly PixelProvider[] {
  return providers
}

/** 判断指定平台是否已在当前实例中注册启用。 */
export function hasRegisteredProvider(name: string): boolean {
  return providers.some((p) => p.name === name)
}

/** 获取指定平台写入 pixels/log 的 pixel_id。 */
export function pixelIdForLog(platform: string): string | null {
  const hit = providers.find((p) => p.name === platform)
  return hit?.pixelIdForLog ?? null
}

/** 重置分发器状态（用于测试或强制重新初始化）。 */
export function resetDispatcher(): void {
  providers = []
  consentState = 'granted'
  started = false
  pendingBuffer.length = 0
  initPromises.clear()
}

// 将 pixelId 解析器注入日志模块
setPixelIdResolver(pixelIdForLog)
