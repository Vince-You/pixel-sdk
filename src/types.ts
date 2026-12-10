/**
 * @oy/pixel-sdk 公共类型定义。
 * 统一约束配置、标准事件、Provider 适配器、商品行项目与第三方全局句柄。
 */

/** 支持的 12 个内置广告平台标识。 */
export type PixelPlatformKey =
  | 'tiktok'
  | 'facebook'
  | 'newsbreak'
  | 'bigo'
  | 'smartnews'
  | 'mediago'
  | 'roai'
  | 'axon'
  | 'pinterest'
  | 'snapchat'
  | 'mintegral'
  | 'google'

/** 隐私同意状态（对齐 pixel-tracker）。 */
export type ConsentState = 'granted' | 'pending' | 'denied'

/** 规范化后的标准事件名。 */
export type StandardEventName =
  | 'page_view'
  | 'begin_checkout'
  | 'product_view'
  | 'add_payment_info'
  | 'place_an_order'
  | 'purchase'

/** 调用方允许传入的事件名（包含 pixel-tracker 别名与自定义事件）。 */
export type PixelEventName =
  | StandardEventName
  | 'pageview'
  | 'initiate_checkout'
  | 'view_content'
  | (string & {})

/** 去重事件名（兼容旧版 storage key）。 */
export type PixelDedupeEvent =
  | 'pageView'
  | 'initiateCheckout'
  | 'viewContent'
  | 'addPaymentInfo'
  | 'placeAnOrder'
  | 'purchase'

/** 金额输入兼容形态：数字、数字字符串、MoneyV2({amount}) 或 {value}。 */
export type MoneyInput =
  | number
  | string
  | { amount?: number | string | null; value?: number | string | null }
  | null
  | undefined

/** 原始购物车 / 订单商品行项目（兼容 Shopify / Checkout / 自定义格式）。 */
export interface RawLineItem {
  id?: string | number
  productId?: string | number
  variantId?: string | number
  name?: string
  title?: string
  price?: MoneyInput
  quantity?: number
  image?: string | { url?: string }
  imageUrl?: string
  brand?: string
  vendor?: string
  product?: {
    id?: string | number
    title?: string
    vendor?: string
    image?: { url?: string }
  }
  [key: string]: unknown
}

/** 规范化后的商品字段。 */
export interface NormalizedLineItem {
  id: string
  name: string
  price: number
  quantity: number
  imageUrl?: string
  itemBrand?: string
}

/** SDK 运行时配置（通过 configurePixelSdk() 或 init({ sdk }) 注入）。 */
export interface PixelSdkConfig {
  /** 像素日志上报接口根地址（POST {base}/api/statistics/pixels/log） */
  statsApiBase?: string
  /** 日志批次 app 字段 */
  app?: string
  /** 日志批次 env 字段 */
  env?: string
  /** 是否开启 pixels/log 日志上报 */
  enableLog?: boolean
  /** 日志请求 HMAC-SHA256 签名密钥 */
  signSecret?: string
  /** 额外请求头（如 shopify-id） */
  headers?: Record<string, string>
  /** 当前店铺 ID */
  shopId?: string
  /** 自定义 fetch 实现 */
  fetch?: typeof fetch | null
  /** 是否输出调试日志 */
  debug?: boolean
  /** Purchase 派发完成后的短暂缓冲等待（ms），用于跳转前留出请求发出窗口 */
  purchaseSettleMs?: number
  /**
   * 禁止前端上报 TikTok Purchase 的店铺 ID 黑名单（仅跳过 TikTok Purchase，
   * 不影响 TikTok 其他事件与其他广告平台）。默认内置 ['qupast', 'yptestshop']，
   * 传 [] 可禁用内置黑名单。
   */
  tiktokPurchaseBlockedShopIds?: string[]
  /**
   * 自定义日志接收器（可选）：注入后 logPixel() 将直接把标准化日志交给该回调处理，
   * 不再进入内置批量 fetch 队列（适用于主题侧桥接到 window.yxTrackingV3.logPixel）。
   */
  logSink?: ((entry: PixelLogInput) => void) | null
}

/** 宿主通过 contextProvider 注入的结账上下文。 */
export interface PixelContext {
  /** 当前店铺 ID（getShopId() 兜底读取，对齐 Checkout-v2 的 shop.get().id） */
  shopId?: string
  checkoutId?: string
  orderId?: string
  contact?: { email?: string; phone?: string }
  delivery?: { country?: string }
  costs?: {
    total?: MoneyInput
    subtotal?: MoneyInput
    shipping?: MoneyInput
    tax?: MoneyInput
    currencyCode?: string
  }
  cartItems?: RawLineItem[]
  extra?: Record<string, unknown>
  integrations?: unknown
  paymentMethod?: string
}

/** Google gtag（GA4 + Google Ads）配置。 */
export interface GoogleGtagConfig {
  measurementIds: string[]
  adsIds: string[]
  conversionSendToList: string[]
}

/** 展平后的 shop.intergrations 结构。 */
export interface FlatShopIntegrations {
  facebookPixels?: string[]
  facebookADM?: string
  facebookConversionApiTokens?: string[]
  isEnableConversionAPI?: boolean
  isEnablePostPurchaseEvent?: boolean
  isEnableShippingCostInPurchaseEvents?: boolean
  isEnableEventPixelDetails?: boolean

  tikTokPixels?: string[]
  tikTokADM?: string
  tikTokAccessTokens?: string[]
  tikTokEnablePostbackEvent?: boolean
  isEnableTikTokBackendReport?: boolean
  /** 是否允许前端 TikTok Pixel 上报 Purchase；仅显式为 false 时跳过，为 true 或空时默认上报 */
  tikTokEnablePixelPurchaseEvent?: boolean

  newsBreakPixels?: string[]
  isEnableNBConversionAPI?: boolean
  newsBreakPixelInputType?: unknown

  bigoPixels?: string[]
  isEnableBigoBackendReport?: boolean

  roaiPixels?: string[]

  applovinPixelInputs?: Array<{
    productCategory?: string | number
    productVendor?: string
    [key: string]: unknown
  }>
  applovinPixelEventKey?: string
  postbackValuePercentage?: number | string
  appLovinConversionApiToken?: string
  appLovinEnablePostbackEvent?: boolean
  isEnableApplovinBackendReport?: boolean
  extensionCode?: string

  googlePlacesApiKey?: string

  pinterestAccountId?: string
  pinterestPixelInput?: Array<{ pinterestPixelAccountId?: string; [key: string]: unknown }>
  pinterestPixelEnablePostbackEvent?: boolean
  isEnablePinterestBackendConversion?: boolean

  smartNewsPixelTagIds?: string[]
  smartNewsPixelAuthorization?: string
  smartNewsPixelPartnerName?: string
  smartNewsPixelEnablePostbackEvent?: boolean
  isEnableSmartNewsBackendConversion?: boolean

  mediaGoAdIds?: string[]
  mediaGoAccountNames?: string[]
  mediaGoPixelEnablePostbackEvent?: boolean
  isEnableMediaGoBackendConversion?: boolean

  snapchatPixelId?: string
  snapchatConversionApiToken?: string
  isEnableSnapchatBackendReport?: boolean

  isEnableMintegralPixel?: boolean

  gids?: string[]
  googleAnalyticsId?: string
  googleAnalyticsIds?: string[]
  googleAdsSendTo?: string
  googleAdsIds?: string[]
  googleAdsId?: string
  googleAdsConversionSendTo?: string[]
  googleAdsConversionSendToList?: string[]
  googleAdsEnablePostPurchaseEvent?: boolean
  googleGtag?: Partial<GoogleGtagConfig> & {
    measurementId?: string
    adsId?: string
    conversionSendTo?: string
  }

  [key: string]: unknown
}

/** 统一事件业务参数。 */
export interface PixelEventParams {
  value?: MoneyInput
  subtotal?: MoneyInput
  shipping?: MoneyInput
  tax?: MoneyInput
  currency?: string
  items?: RawLineItem[]
  productId?: string
  productName?: string
  paymentType?: string
  email?: string
  phone?: string
  countryCode?: string
  orderId?: string
  /** 自定义/标准订单号字段（与 orderId 互认，透传给 TikTok / Facebook 等平台） */
  order_id?: string
  externalId?: string
  name?: string
  query?: string
  /** 搜索关键词别名（与 query 互认，对齐主题侧 yx_analytics.js） */
  search_string?: string
  [key: string]: unknown
}

/** 派发给各 Provider 的标准化事件对象（对标 pixel-tracker 的 evt）。 */
export interface PixelDispatchEvent {
  /** 规范化后的事件名（如 page_view / begin_checkout / product_view / add_payment_info / place_an_order / purchase） */
  name: string
  /** 写入 pixels/log 的漏斗事件名 */
  funnelEvent: string
  /** 跨通道去重 ID（非 purchase 为 sessionId，purchase 为 checkoutId） */
  eventId: string
  /** 结账 ID */
  checkoutId: string
  /** 订单号（purchase 时存在） */
  orderId?: string
  /** 页面类型（checkout / order_details 等） */
  pageType: string
  /** 业务参数 */
  params: PixelEventParams
  /** 写入 pixels/log 的无 PII 快照参数 */
  logProps: Record<string, unknown>
  /** 本次需要跳过的平台列表（如后端已上报的平台） */
  skipPlatforms?: ReadonlySet<string>
  /** 触发时间戳（ms） */
  ts: number
}

/** 单个 Provider 派发结果状态。 */
export type ProviderDispatchStatus = 'success' | 'skipped' | 'sdk_missing' | 'failed'

/** Provider 执行一次事件上报后的结构化反馈。 */
export interface ProviderTrackOutcome {
  status: ProviderDispatchStatus
  /** 平台侧事件名（写入 pixels/log 的 platformEvent） */
  platformEvent?: string
  /** 失败或缺失原因 */
  reason?: string
  /** 需要合并到日志 props 的扩展字段（如 NewsBreak 的 nb_pixelv2） */
  extraLogProps?: Record<string, unknown>
}

/** Provider.track / pageview 的返回值（支持简单 void/boolean 或结构化 outcome）。 */
export type ProviderTrackResult =
  | void
  | boolean
  | ProviderTrackOutcome
  | ProviderTrackOutcome[]

/**
 * 第三方广告平台 Provider 接口（参考 pixel-tracker 的插件化适配器设计）。
 * 每个平台自包含脚本加载、事件映射、参数转换与隐私同意逻辑。
 */
export interface PixelProvider {
  /** 平台唯一标识 */
  readonly name: PixelPlatformKey | (string & {})
  /** 写入 pixels/log 的像素 ID（逗号分隔，无独立 ID 时为 null） */
  readonly pixelIdForLog?: string | null
  /** 注入官方 stub 并按需加载第三方脚本 */
  init(): void | Promise<void>
  /** 页面浏览事件（可选；未定义时回退到 track） */
  pageview?(event: PixelDispatchEvent): ProviderTrackResult | Promise<ProviderTrackResult>
  /** 业务事件分发 */
  track(event: PixelDispatchEvent): ProviderTrackResult | Promise<ProviderTrackResult>
  /** 用户同意追踪（GDPR / CMP） */
  grant?(): void
  /** 用户拒绝或撤销追踪 */
  revoke?(): void
}

/** SDK 初始化参数：既支持直接传 providers[]（pixel-tracker 风格），也支持传 shop.intergrations。 */
export interface InitPixelsOptions {
  /** 手动装配的第三方平台 Provider 列表 */
  providers?: Array<PixelProvider | null | undefined>
  /** 后台 shop.intergrations（JSON 字符串或对象），会自动转换为对应的内置 Provider */
  integrations?: unknown
  /** 隐私同意初始状态，默认 'granted' */
  consent?: ConsentState
  /** 是否在浏览器空闲时懒加载脚本（默认 integrations 模式 true，手动 providers 模式 false） */
  lazy?: boolean
  /** 是否强制重新初始化 */
  force?: boolean
  /** 店铺 ID（写入日志请求头） */
  shopId?: string
  /** 业务上下文读取器 */
  contextProvider?: () => PixelContext
  /** SDK 运行时配置 */
  sdk?: PixelSdkConfig
}

/** track() 附加选项。 */
export interface TrackOptions {
  eventId?: string
  checkoutId?: string
  orderId?: string
  pageType?: string
  skipPlatforms?: string[]
}

/** 订单详情 / upsell 同构响应体。 */
export interface PurchaseOrderLike {
  checkoutId?: string
  orderId?: string
  costs?: {
    total?: MoneyInput
    subtotal?: MoneyInput
    shipping?: MoneyInput
    tax?: MoneyInput
    currencyCode?: string
    [key: string]: unknown
  } | null
  allLineItems?: RawLineItem[] | null
  contact?: { email?: string; phone?: string } | null
  shippingAddress?: {
    email?: string
    phone?: string
    countryCode?: string
    country?: string
    [key: string]: unknown
  } | null
  shop?: { intergrations?: unknown; [key: string]: unknown } | null
  currencyCode?: string
  [key: string]: unknown
}

/** pixels/log 状态枚举。 */
export type PixelLogStatus = 'success' | 'skipped' | 'failed' | 'sdk_missing' | 'no_config'

/** pixels/log 单条日志入参。 */
export interface PixelLogInput {
  ingestionId?: string
  platform: string
  pixelId?: string | null
  funnelEvent: string
  platformEvent?: string | null
  status: PixelLogStatus
  reason?: string | null
  eventId?: string | null
  pageUrl?: string
  pagePath?: string
  pageType?: string
  checkoutId?: string
  orderId?: string
  productId?: string
  variantId?: string
  props?: Record<string, unknown>
  adParams?: Record<string, string>
}

/* ---------- 第三方全局脚本类型声明 ---------- */

export interface FbqFunction {
  (...args: unknown[]): void
  callMethod?: (...args: unknown[]) => void
  push?: FbqFunction
  loaded?: boolean
  version?: string
  queue: IArguments[] | unknown[][]
}

export interface TtqInstance extends Array<unknown> {
  page: (...args: unknown[]) => void
  track: (...args: unknown[]) => void
  identify: (...args: unknown[]) => void
  instances: (...args: unknown[]) => void
  debug: (...args: unknown[]) => void
  on: (...args: unknown[]) => void
  off: (...args: unknown[]) => void
  once: (...args: unknown[]) => void
  ready: (...args: unknown[]) => void
  alias: (...args: unknown[]) => void
  group: (...args: unknown[]) => void
  enableCookie: (...args: unknown[]) => void
  disableCookie: (...args: unknown[]) => void
  holdConsent: (...args: unknown[]) => void
  revokeConsent: (...args: unknown[]) => void
  grantConsent: (...args: unknown[]) => void
  _u?: string
}

export interface TtqGlobal extends TtqInstance {
  methods?: string[]
  setAndDefer?: (target: TtqInstance, method: string) => void
  instance: (id: string) => TtqInstance
  load: (id: string, opts?: Record<string, unknown>) => void
  _i?: Record<string, TtqInstance>
  _t?: Record<string, number>
  _o?: Record<string, Record<string, unknown>>
}

export interface NbpixFunction {
  (...args: unknown[]): unknown
  process?: ((...args: unknown[]) => unknown) & { __yxWrapped?: boolean; __yxBase?: number }
  queue: Array<IArguments | unknown[]>
  t?: number
  __yxBaseGate?: number
}

export interface SmartNewsPFunction {
  (...args: unknown[]): void
  callMethod?: (...args: unknown[]) => void
  push?: SmartNewsPFunction
  version?: string
  queue: unknown[][]
}

export interface AxonGlobalFunction {
  (...args: unknown[]): void
  performOperation?: (...args: unknown[]) => void
  operationQueue: Array<IArguments | unknown[]>
  ts?: number
  eventKey?: string
}

export interface PintrkFunction {
  (...args: unknown[]): void
  queue: unknown[][]
  version?: string
}

export interface SnaptrFunction {
  (...args: unknown[]): void
  handleRequest?: (...args: unknown[]) => void
  queue: unknown[][]
}

export interface MintegralPixelFunction {
  (...args: unknown[]): void
  performOperation?: (...args: unknown[]) => void
  operationQueue: unknown[][]
}

export type GtagFunction = (...args: unknown[]) => void
export type BgeFunction = (...args: unknown[]) => void
export type RoaiFunction = (...args: unknown[]) => void

declare global {
  interface Window {
    fbq?: FbqFunction
    _fbq?: FbqFunction
    __fbInitializedIds?: Set<string>

    TiktokAnalyticsObject?: string
    ttq?: TtqGlobal

    nbpix?: NbpixFunction
    _nbBaseReady?: boolean
    _nbPageloadTracked?: boolean
    _nbPixelInitialized?: Record<string, boolean> | Set<string>

    bgdataLayer?: unknown[]
    bge?: BgeFunction
    __bigoLoadedPixelIds?: Set<string>
    __bigoPixelIds?: string[]

    SmartnewsAds?: { p?: SmartNewsPFunction }
    __smartNewsLoadedPixelTagIds?: Set<string>
    __smartNewsPixelTagIds?: string[]

    _megoaa?: Record<string, unknown>[]
    __mediaGoAccounts?: Array<{ acid: string; accountName: string }>
    __mediaGoLoadedAcids?: Set<string>

    roai?: RoaiFunction
    trackingQueue?: unknown[]
    __roaiMeasurementIds?: string[]

    axon?: AxonGlobalFunction
    AXON_EVENT_KEY?: string
    __axonExtensionInjected?: boolean

    pintrk?: PintrkFunction
    _pinterestPixelLoaded?: boolean
    _pinterestTagId?: string

    snaptr?: SnaptrFunction
    __snapchatLoadedPixelIds?: Set<string>
    __snapchatPixelId?: string

    mintegralPixel?: MintegralPixelFunction
    __mintegralInitialized?: boolean

    dataLayer?: unknown[]
    gtag?: GtagFunction
    __googleGtagConfig?: GoogleGtagConfig
    __googleConfiguredIds?: Set<string>
  }
}
