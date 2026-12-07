/**
 * 金额与商品字段规范化。
 * 所有平台共用，避免各平台字段读取不一致。
 */

/** 兼容 number / 数字字符串 / MoneyV2({amount}) / {value}。 */
export function coerceMoneyAmount(value) {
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

/** 金额保留两位小数，避免 190.74000000000001 这类浮点误差。 */
export function roundMoney(value, digits = 2) {
  const n = coerceMoneyAmount(value)
  const f = 10 ** digits
  return Math.round(n * f) / f
}

/** 去掉 Shopify GID 前缀，只保留数字部分。 */
export function stripGid(rawId) {
  return rawId != null ? String(rawId).split('/').pop() || '' : ''
}

/**
 * 从购物车行 / costs.productDiscounts / mapProductDiscountsToLineItems 输出中
 * 统一提取像素商品字段：
 * - id：优先 product.id（Shopify GID），其次 variantId/productId/id
 * - name：优先 product.title（原始 productDiscounts 的 title 是规格名而非商品名）
 * - price：兼容 number 与 { amount }
 * - imageUrl：兼容 product.image.url / image(.url) / imageUrl，去掉查询参数
 */
export function extractLineItemFields(item) {
  const rawId = item?.product?.id ?? item?.variantId ?? item?.productId ?? item?.id
  const id = stripGid(rawId)
  const name = item?.product?.title || item?.name || item?.title || 'Product'
  const rawPrice = item?.price
  const priceNum =
    typeof rawPrice === 'object' && rawPrice != null
      ? Number(rawPrice.amount ?? 0)
      : Number(rawPrice ?? 0)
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
    price: roundMoney(Number.isFinite(priceNum) ? priceNum : 0),
    quantity: item?.quantity ?? 1,
    imageUrl,
    itemBrand,
  }
}

/** 订单商品总件数（空数组返回 fallback）。 */
export function sumOrderQuantity(items, fallback = 1) {
  if (!items?.length) return fallback
  return items.reduce((sum, item) => sum + (item.quantity ?? 1), 0)
}

/** 对字符串做 SHA256，返回小写十六进制；空值或不支持时返回 undefined。 */
export async function sha256Hex(value) {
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
const COUNTRY_DIAL_CODE = {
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
 * @param phone 原始号码
 * @param countryCode 国家码，如 'US' 或 '1'；不传则不补国家码
 */
export function normalizePhone(phone, countryCode) {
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
export function normalizePhoneE164(phone, countryCode) {
  const digits = normalizePhone(phone, countryCode)
  return digits ? `+${digits}` : ''
}

/** pixels/log 的 props 快照：items 截断到 20 条，不含 PII。 */
export function pixelLogProps(input) {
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

/** GA4 电商 items 格式。 */
export function buildGtagItem(item) {
  return {
    item_id: item.item_id || '0',
    item_name: item.item_name || 'Product',
    price: item.price ?? 0,
    quantity: item.quantity ?? 1,
  }
}

/** SmartNews 的 content_ids / contents（id 取数字部分）。 */
export function buildSmartNewsContents(items) {
  const list = items ?? []
  const content_ids = []
  const contents = []
  for (const item of list) {
    const rawId = item.product?.id || item.id || item.productId || ''
    const id = stripGid(rawId)
    if (!id) continue
    content_ids.push(id)
    contents.push({ id, quantity: item.quantity ?? 1 })
  }
  return { content_ids, contents }
}

/** Snapchat 的 item_ids。 */
export function buildItemIds(items) {
  const ids = []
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
 * - 去掉查询参数
 * - 非 .jpg 后缀或无后缀统一改为 .jpg（AppLovin 不接受空图片）
 */
export function normalizeAxonImageUrl(url) {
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

/** Axon 要求的商品项格式。 */
export function buildAxonItem(item) {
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

/** Pinterest line_items 格式。 */
export function buildPinterestLineItems(items) {
  return (items ?? []).map((item) => {
    const rawId = item.product?.id ?? item.variantId ?? item.productId ?? item.id
    return {
      product_name: item.product?.title || item.name || item.title || 'Product',
      product_id: rawId != null ? String(rawId).split('/').pop() || '0' : '0',
      product_price:
        typeof item.price === 'object' && item.price != null
          ? (item.price.amount ?? 0)
          : (item.price ?? 0),
      product_quantity: item.quantity ?? 1,
    }
  })
}

/** Axon add_payment_info 的 payment_type 映射。 */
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
]
const AXON_WALLET_TYPES = ['klarna', 'googlePay', 'applePay', 'paypal']

export function mapAxonPaymentType(paymentType) {
  if (paymentType && AXON_CREDIT_CARD_TYPES.includes(paymentType)) return 'credit_card'
  if (paymentType && AXON_WALLET_TYPES.includes(paymentType)) return 'wallet'
  return 'other'
}
