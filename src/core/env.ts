/**
 * 浏览器环境判断、安全存储访问与脚本注入工具。
 * 无任何框架依赖，在 SSR / Node 环境下可安全调用。
 */

export function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined'
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 在浏览器空闲时执行（不支持 requestIdleCallback 时退化为 setTimeout）。 */
export function scheduleIdle(fn: () => void): void {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => fn(), { timeout: 2500 })
  } else {
    setTimeout(fn, 1)
  }
}

/** 安全读取 Storage，隐私模式或 SSR 异常时返回 null。 */
export function storageGet(store: Storage | undefined | null, key: string): string | null {
  try {
    return store?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function storageSet(store: Storage | undefined | null, key: string, value: string): void {
  try {
    store?.setItem(key, value)
  } catch {
    /* ignore */
  }
}

export function storageRemove(store: Storage | undefined | null, key: string): void {
  try {
    store?.removeItem(key)
  } catch {
    /* ignore */
  }
}

/** 往 head 追加脚本，找不到 head 时退化到 body / documentElement。 */
export function appendScript(script: HTMLScriptElement): HTMLScriptElement {
  const target =
    document.head ||
    document.getElementsByTagName('head')[0] ||
    document.body ||
    document.documentElement
  target.appendChild(script)
  return script
}

/** 在第一个 <script> 之前插入（官方 base code 常用方式），否则追加到 head。 */
export function insertBeforeFirstScript(script: HTMLScriptElement): HTMLScriptElement {
  const first = document.getElementsByTagName('script')[0]
  if (first?.parentNode) {
    first.parentNode.insertBefore(script, first)
    return script
  }
  return appendScript(script)
}

export interface LoadScriptOptions {
  id?: string
  async?: boolean
  insertBeforeFirst?: boolean
  attrs?: Record<string, string>
  onLoad?: () => void
  onError?: (err: unknown) => void
}

/**
 * 统一加载第三方异步脚本（对标 pixel-tracker 的 loadScript）。
 * 若指定了 id 且页面中已存在，则直接跳过重复插入。
 */
export function loadScript(src: string, options: LoadScriptOptions = {}): HTMLScriptElement | null {
  if (!isBrowser()) return null
  if (options.id && document.getElementById(options.id)) {
    options.onLoad?.()
    return document.getElementById(options.id) as HTMLScriptElement | null
  }

  const script = document.createElement('script')
  script.async = options.async ?? true
  script.src = src
  if (options.id) script.id = options.id
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      script.setAttribute(key, value)
    }
  }
  if (options.onLoad) script.onload = () => options.onLoad?.()
  if (options.onError) script.onerror = (err) => options.onError?.(err)

  return options.insertBeforeFirst === false ? appendScript(script) : insertBeforeFirstScript(script)
}

/** 将数组/单值规范为去空后的字符串数组。 */
export function toIdList(input: string | string[] | null | undefined): string[] {
  const list = Array.isArray(input) ? input : input != null ? [input] : []
  return list.map((item) => String(item ?? '').trim()).filter(Boolean)
}

/** 拼接写入 pixels/log 的 pixel_id（最多 max 字符）。 */
export function joinPixelIds(ids: Array<string | null | undefined>, max = 200): string | null {
  const out: string[] = []
  let len = 0
  for (const raw of ids) {
    const id = String(raw ?? '').trim()
    if (!id) continue
    const next = out.length ? len + 1 + id.length : id.length
    if (next > max) break
    out.push(id)
    len = next
  }
  return out.length ? out.join(',') : null
}
