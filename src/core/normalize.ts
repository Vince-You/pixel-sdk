/**
 * 金额、商品行项目、手机号、哈希与跨平台参数规范化纯函数。
 * 所有 Provider 共用，保证各平台字段取值逻辑一致。
 */
import type { MoneyInput, NormalizedLineItem, PixelEventParams, RawLineItem } from '../types.js'
import { readContext } from './config.js'
import { pixelDedupeScopeId } from './dedupe.js'

/** 标准业务字段集合（用于 extraOf 透传自定义参数时排除，对齐 pixel-tracker）。 */
const CANONICAL_PARAM_KEYS = new Set([
  'value',
  'subtotal',
  'shipping',
  'tax',
  'currency',
  'items',
  'productId',
  'productName',
  'paymentType',
  'email',
  'phone',
  'countryCode',
  'orderId',
  'externalId',
  'name',
  'query',
  'search_string',
])

/** 读取搜索关键词（兼容 query 与 search_string 两种传参）。 */
export function resolveSearchQuery(params?: PixelEventParams | null): string {
  return String(params?.query ?? params?.search_string ?? '').trim()
}

/** 提取标准字段之外的自定义参数，供 Facebook / TikTok 等平台透传。 */
export function extraParamsOf(params: PixelEventParams): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(params)) {
    if (!CANONICAL_PARAM_KEYS.has(key) && val !== undefined) {
      out[key] = val
    }
  }
  return out
}

/** 兼容 number / 数字字符串 / MoneyV2({amount}) / {value}。 */
export function coerceMoneyAmount(value: MoneyInput): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return 0
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : 0
  }
  if (value && typeof value === 'object') {
    if ('amount' in value) return coerceMoneyAmount(value.amount)
    if ('value' in value) return coerceMoneyAmount(value.value)
  }
  return 0
}

/** 金额保留指定小数位（默认 2 位），避免浮点精度误差。 */
export function roundMoney(value: MoneyInput, digits = 2): number {
  const n = coerceMoneyAmount(value)
  const f = 10 ** digits
  return Math.round(n * f) / f
}

/** 去掉 Shopify GID 前缀，只保留末尾数字/ID 部分。 */
export function stripGid(rawId: string | number | null | undefined): string {
  return rawId != null ? String(rawId).split('/').pop() || '' : ''
}

/**
 * 从购物车行 / costs.productDiscounts / 订单行项目中统一提取像素商品字段：
 * - id：优先 product.id，其次 variantId / productId / id
 * - name：优先 product.title（原始 productDiscounts 的 title 常为规格名）
 * - price：兼容 number 与 { amount }
 * - imageUrl：兼容 product.image.url / image(.url) / imageUrl，并去除查询参数
 */
export function extractLineItemFields(item: RawLineItem | null | undefined): NormalizedLineItem {
  const rawId = item?.product?.id ?? item?.variantId ?? item?.productId ?? item?.id
  const id = stripGid(rawId)
  const name = item?.product?.title || item?.name || item?.title || 'Product'
  const priceNum = coerceMoneyAmount(item?.price)
  const rawImageUrl =
    item?.product?.image?.url ||
    (typeof item?.image === 'object' ? item?.image?.url : item?.image) ||
    item?.imageUrl ||
    undefined
  const imageUrl = rawImageUrl ? String(rawImageUrl).split('?')[0] : undefined
  const itemBrand = item?.product?.vendor || item?.brand || item?.vendor || undefined

  return {
    id,
    name,
    price: roundMoney(priceNum),
    quantity: item?.quantity ?? 1,
    imageUrl,
    itemBrand,
  }
}

/** 读取商品行列表：优先使用入参，空时从 contextProvider.cartItems 兜底。 */
export function resolveLineItems(items?: RawLineItem[]): RawLineItem[] {
  if (Array.isArray(items) && items.length > 0) return items
  const fallback = readContext().cartItems
  return Array.isArray(fallback) ? fallback : []
}

/** 有邮箱则取小写邮箱，否则用会话 ID（用于 Axon / Mintegral 等 user_id）。 */
export function resolvePixelUserId(email?: string): string {
  const em = String(email ?? '').trim().toLowerCase()
  return em || pixelDedupeScopeId()
}

/** 订单商品总件数（空数组返回 fallback）。 */
export function sumOrderQuantity(items?: RawLineItem[], fallback = 1): number {
  if (!items?.length) return fallback
  return items.reduce((sum, item) => sum + (item.quantity ?? 1), 0)
}

/** 对字符串做 SHA-256，返回小写十六进制；空值或不支持 WebCrypto 时返回 undefined。 */
export async function sha256Hex(value: string | null | undefined): Promise<string | undefined> {
  if (value == null || value.trim() === '') return undefined
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value.trim()))
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return undefined
  }
}

/** 常见国家/地区 2 位代码到电话国家码的映射。 */
const COUNTRY_DIAL_CODE: Record<string, string> = {
  US: '1',
  CA: '1',
  PR: '1',
  GB: '44',
  UK: '44',
  IE: '353',
  FR: '33',
  DE: '49',
  IT: '39',
  ES: '34',
  NL: '31',
  BE: '32',
  AT: '43',
  CH: '41',
  PL: '48',
  PT: '351',
  SE: '46',
  NO: '47',
  DK: '45',
  FI: '358',
  AU: '61',
  NZ: '64',
  JP: '81',
  KR: '82',
  CN: '86',
  HK: '852',
  SG: '65',
  IN: '91',
  MX: '52',
  BR: '55',
}

/**
 * 规范化手机号：移除符号与前导零，并确保带国家码（纯数字、无 +）。
 */
export function normalizePhone(phone: string | null | undefined, countryCode?: string): string {
  if (phone == null || phone.trim() === '') return ''
  const digitsOnly = phone.replace(/\D/g, '')
  const noLeadingZeros = digitsOnly.replace(/^0+/, '') || ''
  if (!noLeadingZeros) return ''

  const dialCode = countryCode
    ? /^\d+$/.test(countryCode.trim())
      ? countryCode.trim()
      : COUNTRY_DIAL_CODE[countryCode.trim().toUpperCase()] || ''
    : ''

  if (!dialCode) return noLeadingZeros
  if (noLeadingZeros.startsWith(dialCode)) return noLeadingZeros
  return dialCode + noLeadingZeros
}

/**
 * 规范化为 TikTok Advanced Matching 要求的 E.164：+{country}{number}。
 * 明文传入即可，TikTok Pixel 客户端会自动 SHA-256。
 */
export function normalizePhoneE164(phone: string | null | undefined, countryCode?: string): string {
  const digits = normalizePhone(phone, countryCode)
  return digits ? `+${digits}` : ''
}

/** pixels/log 的无 PII 属性快照（items 截断至 20 条）。 */
export function pixelLogProps(input: {
  value?: MoneyInput
  currency?: string
  subtotal?: MoneyInput
  shipping?: MoneyInput
  tax?: MoneyInput
  search_string?: string
  payment_type?: string
  items?: RawLineItem[]
  contents?: Array<Record<string, unknown>>
}): Record<string, unknown> {
  const items =
    input.contents?.slice(0, 20) ??
    (input.items ?? []).slice(0, 20).map((item) => {
      const f = extractLineItemFields(item)
      return { id: f.id, name: f.name, price: f.price, quantity: f.quantity }
    })

  return {
    ...(input.value != null ? { value: roundMoney(input.value) } : {}),
    ...(input.currency ? { currency: input.currency } : {}),
    ...(input.subtotal != null ? { subtotal: roundMoney(input.subtotal) } : {}),
    ...(input.shipping != null ? { shipping: roundMoney(input.shipping) } : {}),
    ...(input.tax != null ? { tax: roundMoney(input.tax) } : {}),
    ...(input.search_string ? { search_string: input.search_string } : {}),
    ...(input.payment_type ? { payment_type: input.payment_type } : {}),
    ...(items.length ? { items, item_count: items.length } : {}),
  }
}

/** TikTok / Facebook 共用的 contents 结构。 */
export function buildContents(items?: RawLineItem[]): Array<{
  content_id: string
  content_name: string
  price: number
  quantity: number
}> {
  return (items ?? []).map((item) => {
    const f = extractLineItemFields(item)
    return {
      content_id: f.id,
      content_name: f.name,
      price: f.price,
      quantity: f.quantity,
    }
  })
}

export interface GtagItem {
  item_id: string
  item_name: string
  price: number
  quantity: number
}

/** GA4 电商单个商品项。 */
export function buildGtagItem(item: Partial<GtagItem>): GtagItem {
  return {
    item_id: item.item_id || '0',
    item_name: item.item_name || 'Product',
    price: item.price ?? 0,
    quantity: item.quantity ?? 1,
  }
}

/** GA4(gtag) 商品列表（空数组时用 fallback 构造兜底商品）。 */
export function buildGtagItems(
  items: RawLineItem[] | undefined,
  fallback: { id?: string; name?: string; price?: number; quantity?: number } = {
    id: '0',
    name: 'Product',
    price: 0,
    quantity: 1,
  },
): GtagItem[] {
  if (items && items.length > 0) {
    return items.map((item) => {
      const f = extractLineItemFields(item)
      return buildGtagItem({
        item_id: f.id || fallback.id || '0',
        item_name: f.name,
        price: f.price,
        quantity: f.quantity,
      })
    })
  }
  return [
    buildGtagItem({
      item_id: fallback.id || '0',
      item_name: fallback.name || 'Product',
      price: fallback.price ?? 0,
      quantity: fallback.quantity ?? 1,
    }),
  ]
}

/** SmartNews 的 content_ids / contents（id 取数字部分）。 */
export function buildSmartNewsContents(items?: RawLineItem[]): {
  content_ids: string[]
  contents: Array<{ id: string; quantity: number }>
} {
  const content_ids: string[] = []
  const contents: Array<{ id: string; quantity: number }> = []
  for (const item of items ?? []) {
    const rawId = item.product?.id || item.id || item.productId || ''
    const id = stripGid(rawId)
    if (!id) continue
    content_ids.push(id)
    contents.push({ id, quantity: item.quantity ?? 1 })
  }
  return { content_ids, contents }
}

/** Snapchat 的 item_ids。 */
export function buildItemIds(items?: RawLineItem[]): string[] {
  const ids: string[] = []
  for (const item of items ?? []) {
    const rawId = item.product?.id || item.id || item.productId || ''
    const id = stripGid(rawId)
    if (id) ids.push(id)
  }
  return ids
}

const AXON_PLACEHOLDER_IMAGE =
  'https://cdn.shopify.com/s/files/1/0533/2089/files/placeholder-images-image_large.jpg'

/**
 * 规范化 AppLovin(Axon) 商品图片 URL：
 * - 协议相对 //cdn… → https://cdn…
 * - 站内相对路径 /cdn/… → 拼当前 origin
 * - http:// → https://
 * - 去掉查询参数并统一转为 .jpg 后缀
 */
export function normalizeAxonImageUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined
  let base = String(url).trim().split('?')[0]
  if (base.startsWith('//')) {
    base = 'https:' + base
  } else if (base.startsWith('/') && typeof window !== 'undefined' && window.location?.origin) {
    base = window.location.origin + base
  } else if (base.startsWith('http://')) {
    base = 'https://' + base.slice('http://'.length)
  }
  const lower = base.toLowerCase()
  if (lower.endsWith('.jpg')) return base
  if (lower.endsWith('.jpeg')) return base.slice(0, -5) + '.jpg'
  const lastDot = base.lastIndexOf('.')
  const lastSlash = base.lastIndexOf('/')
  return lastDot > lastSlash ? base.slice(0, lastDot) + '.jpg' : base + '.jpg'
}

export interface AxonItem {
  item_id: string
  item_variant_id: string
  item_name: string
  price: number
  quantity: number
  image_url: string
  item_category_id?: string | number
  item_brand?: string
}

/** Axon 要求的单个商品项格式。 */
export function buildAxonItem(item: {
  item_id?: string
  item_variant_id?: string
  item_name?: string
  price: number
  quantity: number
  image_url?: string
  item_category_id?: string | number
  item_brand?: string
}): AxonItem {
  const id = item.item_id || item.item_variant_id || '0'
  return {
    item_id: id,
    item_variant_id: item.item_variant_id || id,
    item_name: item.item_name || 'Product',
    price: item.price,
    quantity: item.quantity,
    image_url: normalizeAxonImageUrl(item.image_url) || AXON_PLACEHOLDER_IMAGE,
    item_category_id: item.item_category_id,
    item_brand: item.item_brand,
  }
}

/** Axon 商品列表（空数组时用 fallback 构造兜底商品）。 */
export function buildAxonItems(
  items: RawLineItem[] | undefined,
  fallback: { id?: string; name?: string; price?: number; quantity?: number } = {
    id: '0',
    name: 'Product',
    price: 0,
    quantity: 1,
  },
  categoryBrand: { item_category_id: string | number; item_brand: string } = {
    item_category_id: '166',
    item_brand: 'none',
  },
): AxonItem[] {
  const { item_category_id, item_brand } = categoryBrand
  if (items && items.length > 0) {
    return items.map((item) => {
      const f = extractLineItemFields(item)
      const productId =
        stripGid(item?.product?.id ?? item?.productId ?? item?.id) || f.id || fallback.id || '0'
      const variantId = stripGid(item?.variantId) || productId
      return buildAxonItem({
        item_id: productId,
        item_variant_id: variantId,
        item_name: f.name,
        price: f.price,
        quantity: f.quantity,
        image_url: f.imageUrl,
        item_category_id,
        item_brand: f.itemBrand || item_brand,
      })
    })
  }
  return [
    buildAxonItem({
      item_id: fallback.id || '0',
      item_name: fallback.name || 'Product',
      price: fallback.price ?? 0,
      quantity: fallback.quantity ?? 1,
      item_category_id,
      item_brand,
    }),
  ]
}

export interface PinterestLineItem {
  product_name: string
  product_id: string
  product_price: number | string
  product_quantity: number
}

/** Pinterest line_items 格式。 */
export function buildPinterestLineItems(items?: RawLineItem[]): PinterestLineItem[] {
  return (items ?? []).map((item) => {
    const rawId = item.product?.id ?? item.variantId ?? item.productId ?? item.id
    const rawPrice = item.price
    const productPrice =
      typeof rawPrice === 'object' && rawPrice != null
        ? (rawPrice.amount ?? 0)
        : (rawPrice ?? 0)
    return {
      product_name: item.product?.title || item.name || item.title || 'Product',
      product_id: rawId != null ? String(rawId).split('/').pop() || '0' : '0',
      product_price: productPrice,
      product_quantity: item.quantity ?? 1,
    }
  })
}

const AXON_CREDIT_CARD_TYPES = [
  'spreedly',
  'yunliancloud',
  'asiabill',
  'futurepay',
  'adyen',
  'olgateway',
  'fireantpay',
  'worldsxinpay',
  'adcd',
  'apgp',
  'dcc',
  'nova2pay',
  'credit_card',
]
const AXON_WALLET_TYPES = ['klarna', 'kl', 'googlePay', 'google_pay', 'applePay', 'apple_pay', 'paypal']

/** Axon add_payment_info 的 payment_type 映射。 */
export function mapAxonPaymentType(paymentType?: string): 'credit_card' | 'wallet' | 'other' {
  if (paymentType && AXON_CREDIT_CARD_TYPES.includes(paymentType)) return 'credit_card'
  if (paymentType && AXON_WALLET_TYPES.includes(paymentType)) return 'wallet'
  return 'other'
}
