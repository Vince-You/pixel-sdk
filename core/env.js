/**
 * 浏览器环境判断与安全访问。
 * 独立模块不依赖 SvelteKit 的 $app/environment。
 */

export const isBrowser = () =>
  typeof window !== 'undefined' && typeof document !== 'undefined'

/** 读取 window 上的属性（无 window 时返回 undefined）。 */
export function win(key) {
  if (typeof window === 'undefined') return undefined
  return window[key]
}

/** 写入 window 上的属性。 */
export function setWin(key, value) {
  if (typeof window === 'undefined') return
  window[key] = value
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 空闲时执行（不支持 requestIdleCallback 时退化为 setTimeout）。 */
export function scheduleIdle(fn) {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => fn(), { timeout: 2500 })
  } else {
    setTimeout(fn, 1)
  }
}

/** 读取 localStorage，异常（隐私模式 / SSR）时返回 null。 */
export function storageGet(store, key) {
  try {
    return store?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function storageSet(store, key, value) {
  try {
    store?.setItem(key, value)
  } catch {
    /* ignore */
  }
}

/** 往 head 追加脚本，找不到 head 时退到 body / documentElement。 */
export function appendScript(script) {
  const target =
    document.head ||
    document.getElementsByTagName('head')[0] ||
    document.body ||
    document.documentElement
  target.appendChild(script)
  return script
}

/** 在第一个 <script> 之前插入（部分官方 base code 要求），否则追加到 head。 */
export function insertBeforeFirstScript(script) {
  const first = document.getElementsByTagName('script')[0]
  if (first?.parentNode) {
    first.parentNode.insertBefore(script, first)
    return script
  }
  return appendScript(script)
}
