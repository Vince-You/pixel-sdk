// @oy/pixel-sdk 冒烟测试（Node ESM，测试编译产物 dist/）
// 用法：npm test  或  node test/smoke.mjs
import assert from 'node:assert/strict'

const distBase = new URL('../dist/', import.meta.url)

// ---------- 1. 规范化纯函数 ----------
const sdk = await import(new URL('index.js', distBase))

assert.equal(sdk.roundMoney(190.74000000000001), 190.74)
assert.equal(sdk.roundMoney({ amount: '12.345' }), 12.35)
assert.equal(sdk.roundMoney('abc'), 0)
assert.equal(sdk.roundMoney(undefined), 0)

assert.deepEqual(
  sdk.extractLineItemFields({
    product: {
      id: 'gid://shopify/Product/123',
      title: 'Tee',
      image: { url: 'https://x/a.png?v=1' },
      vendor: 'ACME',
    },
    variantId: 'gid://shopify/ProductVariant/9',
    price: { amount: '19.99' },
    quantity: 2,
  }),
  {
    id: '123',
    name: 'Tee',
    price: 19.99,
    quantity: 2,
    imageUrl: 'https://x/a.png',
    itemBrand: 'ACME',
  },
)

assert.equal(sdk.normalizePhone('(555) 010-1234', 'US'), '15550101234')
assert.equal(sdk.normalizePhone('05550101234', 'GB'), '445550101234')
assert.equal(sdk.normalizePhoneE164('5550101234', 'US'), '+15550101234')
assert.equal(sdk.normalizePhone('', 'US'), '')
assert.equal(sdk.sumOrderQuantity([{ quantity: 2 }, { quantity: 3 }]), 5)
assert.equal(sdk.sumOrderQuantity([]), 1)
assert.equal(sdk.mapAxonPaymentType('paypal'), 'wallet')
assert.equal(sdk.mapAxonPaymentType('adyen'), 'credit_card')
assert.equal(sdk.mapAxonPaymentType('zzz'), 'other')
assert.deepEqual(sdk.buildItemIds([{ product: { id: 'gid://shopify/Product/7' } }]), ['7'])
assert.equal(sdk.normalizeAxonImageUrl('//cdn.x/a.webp?v=1'), 'https://cdn.x/a.jpg')
console.log('✓ 规范化纯函数正确')

// ---------- 2. integrations 解析与自动装配 Providers ----------
const flat = sdk.parseShopIntegrations(
  JSON.stringify({
    facebook: { facebookPixels: ['fb1'], isEnableConversionAPI: true },
    tikTok: { tikTokPixels: ['TT12345678'] },
    newsBreak: { newsBreakPixels: ['nb1'] },
    bigo: { bigoPixels: ['bg1'], bigoEnablePostBackEvent: true },
    brainX: { roaiPixels: ['ro1'] },
    appLovin: { applovinPixelEventKey: 'ax1', extensionCode: '<script>axon()</script>' },
    pinterestPixel: { pinterestPixelInput: [{ pinterestPixelAccountId: 'pin1' }] },
    smartNewsPixel: { smartNewsPixelPixelTagId: 'sn1' },
    mediaGoPixel: { mediaGoPixelAdId: 'mg1', mediaGoPixelAccountName: 'acct' },
    snapchatPixel: { snapchatPixelId: 'sc1' },
    mintegralPixel: { isEnableMintegralPixel: true },
    googleAds: { googleAdsGId: 'G-ABC123', googleAdsSendTo: 'AW-999/label' },
  }),
)
assert.ok(flat)
assert.deepEqual(flat.facebookPixels, ['fb1'])
assert.deepEqual(flat.tikTokPixels, ['TT12345678'])
assert.deepEqual(flat.newsBreakPixels, ['nb1'])
assert.deepEqual(flat.bigoPixels, ['bg1'])
assert.equal(flat.isEnableBigoBackendReport, true)
assert.deepEqual(flat.roaiPixels, ['ro1'])
assert.equal(flat.applovinPixelEventKey, 'ax1')
assert.equal(flat.pinterestAccountId, 'pin1')
assert.deepEqual(flat.smartNewsPixelTagIds, ['sn1'])
assert.deepEqual(flat.mediaGoAdIds, ['mg1'])
assert.deepEqual(flat.mediaGoAccountNames, ['acct'])
assert.equal(flat.snapchatPixelId, 'sc1')
assert.equal(flat.isEnableMintegralPixel, true)

const g = sdk.parseGoogleGtagConfig(flat)
assert.deepEqual(g.measurementIds, ['G-ABC123'])
assert.deepEqual(g.adsIds, [], 'send_to 形式的 ID 不进 adsIds')
assert.deepEqual(g.conversionSendToList, ['AW-999/label'])
assert.deepEqual(sdk.resolveGoogleGtagConfig(g).adsIds, ['AW-999'], 'adsIds 由 send_to 推导')

assert.equal(sdk.parseShopIntegrations(null), null)
assert.equal(sdk.parseShopIntegrations('not json'), null)
assert.equal(sdk.parseShopIntegrations('[]'), null)
assert.deepEqual(
  sdk.parseShopIntegrations(JSON.stringify(JSON.stringify({ tikTokPixels: ['x'] }))).tikTokPixels,
  ['x'],
  '支持双重编码',
)

const assembled = sdk.createProvidersFromIntegrations(flat)
assert.equal(assembled.length, 12, '完整 integrations 应自动装配全部 12 个平台 Provider')
assert.equal(sdk.isPlatformConfiguredInFlat(null, 'tiktok'), false)
assert.equal(sdk.isPlatformConfiguredInFlat(flat, 'tiktok'), true)
assert.equal(sdk.isPlatformConfiguredInFlat(flat, 'mintegral'), true)
assert.equal(sdk.isPlatformConfiguredInFlat(flat, 'google'), true)
console.log('✓ integrations 解析与 12 平台自动装配正确')

// ---------- 3. SSR 安全：无 window 时所有入口静默返回 ----------
await sdk.initPixels({ integrations: flat })
await sdk.track('view_content', { value: 1 })
await sdk.trackPageView()
await sdk.trackInitiateCheckout({ value: 1, currency: 'USD', items: [] })
await sdk.trackViewContent({ value: 1, productId: 'p', productName: 'n', items: [] })
await sdk.trackAddPaymentInfo({ value: 1, currency: 'USD', paymentType: 'paypal', items: [] })
await sdk.trackPlaceAnOrder({ value: 1, currency: 'USD', items: [] })
await sdk.trackPurchase([], { orderId: 'o1', value: 1 }, 'c1')
await sdk.trackPurchaseComplete([], 'c1', {}, {})
await sdk.reportPurchasePixel('c1', {}, {})
await sdk.bootstrapCheckoutPixels({ integrations: flat })
await sdk.ensurePixelsInitialized({ integrations: flat })
sdk.trackAddPaymentInfoOnce('paypal')
sdk.trackCheckoutPaymentPixels('paypal')
await sdk.reportOrderPurchasePixels({
  orderLike: { checkoutId: 'c1', orderId: 'o1', costs: { total: 10 } },
})
await sdk.flushPixelLogs()
console.log('✓ SSR 安全：无 window 时所有入口静默返回')

// ---------- 4. buildPurchasePayloadFromOrderLike ----------
const builtOrder = sdk.buildPurchasePayloadFromOrderLike({
  checkoutId: 'c1',
  orderId: 'o1',
  costs: { total: 30.005, subtotal: 25, shipping: 5.005, tax: 0, currencyCode: 'EUR' },
  allLineItems: [{ id: 'gid://shopify/Product/1', price: 25, quantity: 1 }],
  contact: { email: ' A@B.com ', phone: '555' },
  shippingAddress: { countryCode: 'US' },
})
assert.equal(builtOrder.checkoutId, 'c1')
assert.equal(builtOrder.orderId, 'o1')
assert.equal(builtOrder.orderDetails.total, 30.01)
assert.equal(builtOrder.orderDetails.subtotal, 25)
assert.equal(builtOrder.orderDetails.shipping, 5.01)
assert.equal(builtOrder.orderDetails.currency, 'EUR')
assert.equal(builtOrder.orderDetails.email, 'A@B.com')
assert.equal(builtOrder.responseData.costs.productDiscounts.length, 1)
console.log('✓ buildPurchasePayloadFromOrderLike 正确')

// ---------- 5. 最小化浏览器 DOM 模拟：测试 pixel-tracker 风格分发、Consent、去重与日志 ----------
function makeStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  }
}

const injectedScripts = []
const elementsById = new Map()
const logPayloads = []

function makeNode(tag) {
  const el = {
    tagName: String(tag || 'script').toUpperCase(),
    async: false,
    src: '',
    id: '',
    textContent: '',
    text: '',
    attrs: {},
    setAttribute(k, v) {
      this.attrs[k] = v
    },
    onload: null,
    onerror: null,
    parentNode: null,
  }
  return el
}

function recordElement(el) {
  if (el.id) elementsById.set(el.id, el)
  if (el.src) injectedScripts.push(el.src)
  if (typeof el.onload === 'function') {
    queueMicrotask(() => el.onload?.())
  }
  return el
}

const mockDoc = {
  cookie: '_mtgtrk=mtg_abc',
  title: 'Checkout Test',
  referrer: '',
  visibilityState: 'visible',
  addEventListener() {},
  createElement: (tag) => makeNode(tag),
  getElementById: (id) => elementsById.get(id) ?? null,
  querySelector: () => null,
  head: { appendChild: (el) => recordElement(el) },
  documentElement: { appendChild: (el) => recordElement(el) },
  getElementsByTagName: () => [
    {
      parentNode: {
        insertBefore: (el) => recordElement(el),
      },
    },
  ],
}

globalThis.window = globalThis
Object.assign(globalThis, {
  location: {
    hostname: 'shop.example.com',
    origin: 'https://shop.example.com',
    href: 'https://shop.example.com/checkout',
    pathname: '/checkout',
    search: '',
  },
  document: mockDoc,
  localStorage: makeStorage(),
  sessionStorage: makeStorage(),
  addEventListener() {},
})

const mockFetch = async (_url, init) => {
  logPayloads.push(JSON.parse(String(init?.body ?? '{}')))
  return { ok: true, status: 200 }
}

const Pixel = sdk.default

// 5.1 consent=pending：同意前不加载第三方脚本，事件进入缓存
sdk.resetDispatcher()
sdk.configurePixelSdk({
  enableLog: true,
  statsApiBase: 'https://stats.test',
  fetch: mockFetch,
  purchaseSettleMs: 0,
})

const customCalls = []
const customProvider = sdk.defineProvider({
  name: 'custom-demo',
  pixelIdForLog: 'custom-1',
  init() {},
  pageview(evt) {
    customCalls.push(['pageview', evt.name, evt.eventId])
  },
  track(evt) {
    customCalls.push(['track', evt.name, evt.params.value])
  },
})

const throwingProvider = sdk.defineProvider({
  name: 'broken-provider',
  init() {},
  track() {
    throw new Error('simulated crash')
  },
})

await Pixel.init({
  consent: 'pending',
  force: true,
  providers: [
    Pixel.facebook({ pixelId: ['111', '222'] }),
    Pixel.tiktok({ pixelId: 'C1234567890' }),
    Pixel.smartnews({ pixelTagId: 'SN-1' }),
    Pixel.mediago({ adIds: ['MG-1'], accountNames: ['acc1'] }),
    Pixel.pinterest({ accountId: 'PIN-1' }),
    Pixel.snapchat({ pixelId: 'SC-1' }),
    Pixel.mintegral({ enabled: true }),
    Pixel.google({
      measurementIds: ['G-TEST123'],
      adsIds: [],
      conversionSendToList: ['AW-100/conv'],
    }),
    customProvider,
    throwingProvider,
  ],
})

await Pixel.track('view_content', {
  productId: 'gid://shopify/Product/88',
  productName: 'Blue Shirt',
  value: 29.9,
  currency: 'USD',
  items: [{ id: 'gid://shopify/Product/88', name: 'Blue Shirt', price: 29.9, quantity: 1 }],
})

assert.equal(injectedScripts.length, 0, 'consent=pending 时不应加载任何第三方脚本')
assert.equal(window.fbq, undefined, 'consent=pending 时不应初始化 fbq')
assert.equal(customCalls.length, 0, 'consent=pending 时不应立即派发事件')
console.log('✓ consent=pending: 同意前零脚本加载、事件安全缓存')

// 5.2 consent('granted')：按需加载全部脚本并自动回放缓存事件
await Pixel.consent('granted')

assert.ok(injectedScripts.some((s) => s.includes('connect.facebook.net/en_US/fbevents.js')))
assert.ok(injectedScripts.some((s) => s.includes('analytics.tiktok.com/i18n/pixel/events.js?sdkid=C1234567890')))
assert.ok(injectedScripts.some((s) => s.includes('cdn.smartnews-ads.com/i/pixel.js')))
assert.ok(injectedScripts.some((s) => s.includes('cdn.mediago.io/js/pixel.js?acid=MG-1')))
assert.ok(injectedScripts.some((s) => s.includes('s.pinimg.com/ct/core.js')))
assert.ok(injectedScripts.some((s) => s.includes('sc-static.net/scevent.min.js')))
assert.ok(injectedScripts.some((s) => s.includes('cdn-static.mintegral.com/sdk/pixel.js')))
assert.ok(injectedScripts.some((s) => s.includes('googletagmanager.com/gtag/js?id=G-TEST123')))

// 验证 Facebook 队列（init x2 + 回放的 ViewContent）
const fbQueue = Array.from(window.fbq.queue)
assert.deepEqual(fbQueue.slice(0, 2), [
  ['init', '111'],
  ['init', '222'],
])
const fbVc = fbQueue.find((a) => a[1] === 'ViewContent')
assert.ok(fbVc)
assert.deepEqual(fbVc[2].content_ids, ['88'])
assert.equal(fbVc[2].value, 29.9)

// 验证 TikTok 队列（回放的 ViewContent）
const ttQueue = Array.from(window.ttq).filter(Array.isArray)
const ttVc = ttQueue.find((a) => a[0] === 'track' && a[1] === 'ViewContent')
assert.ok(ttVc)
assert.equal(ttVc[2].content_id, '88')

// 验证自定义 provider 收到回放且未受 throwingProvider 异常影响
assert.deepEqual(customCalls, [['track', 'product_view', 29.9]])

// 验证 TikTok pageview 调用官方 ttq.page() 以及 add_to_cart 携带 content_id / contents
await Pixel.track('page_view')
assert.ok(Array.from(window.ttq).some((a) => Array.isArray(a) && a[0] === 'page'), 'TikTok pageview 应调用 ttq.page()')
await Pixel.track('add_to_cart', {
  order_id: 'ORD-ATC-1',
  value: 19.9,
  currency: 'USD',
  items: [{ id: '10086', name: 'Shirt', price: 19.9, quantity: 1 }],
})
const ttAtc = Array.from(window.ttq).find((a) => Array.isArray(a) && a[0] === 'track' && a[1] === 'AddToCart')
assert.ok(ttAtc)
assert.equal(ttAtc[2].content_id, '10086')
assert.equal(ttAtc[2].content_type, 'product')
assert.equal(ttAtc[2].order_id, 'ORD-ATC-1')
assert.equal(ttAtc[2].contents[0].content_id, '10086')
console.log('✓ consent=granted: 全部平台脚本加载、事件回放、异常隔离均正确')

// 5.3 Purchase 派发与 skipPlatforms 过滤
const fbLenBefore = window.fbq.queue.length
await sdk.trackPurchase(
  ['facebook'],
  {
    orderId: 'ORD-100',
    email: 'Buyer@Test.com',
    phone: '555-010-9999',
    countryCode: 'US',
    value: 99.5,
    subtotal: 89.5,
    shipping: 10,
    tax: 0,
    currency: 'USD',
    lineItems: [{ id: 'gid://shopify/Product/88', name: 'Blue Shirt', price: 89.5, quantity: 1 }],
  },
  'chk_100',
)
assert.equal(window.fbq.queue.length, fbLenBefore, 'skipPlatforms 包含 facebook 时应跳过')
const ttAfter = Array.from(window.ttq).filter(Array.isArray)
assert.ok(ttAfter.some((a) => a[0] === 'identify' && a[1].email === 'buyer@test.com' && a[1].phone_number === '+15550109999'))
assert.ok(ttAfter.some((a) => a[0] === 'track' && a[1] === 'Purchase' && a[2].order_id === 'ORD-100' && a[3].event_id === 'chk_100'))
assert.ok(window.dataLayer.some((a) => a[0] === 'event' && a[1] === 'purchase' && a[2].transaction_id === 'chk_100'))
assert.ok(window.dataLayer.some((a) => a[0] === 'event' && a[1] === 'conversion' && a[2].send_to === 'AW-100/conv'))
console.log('✓ Purchase 多平台派发、skipPlatforms 过滤、TikTok identify 与 Google Ads conversion 正确')

// 5.4 验证 pixels/log 批量落库内容
await sdk.flushPixelLogs()
assert.ok(logPayloads.length >= 1, '应发送 pixels/log 批次')
const allLogs = logPayloads.flatMap((b) => b.logs || [])
assert.ok(allLogs.some((l) => l.platform === 'tiktok' && l.funnelEvent === 'purchase' && l.status === 'success' && l.pixelId === 'C1234567890'))
assert.ok(allLogs.some((l) => l.platform === 'broken-provider' && l.status === 'failed' && l.reason === 'simulated crash'))
console.log('✓ pixels/log 结构化日志记录正确（含 success 与 failed 隔离）')

// 5.5 consent('denied')：通知平台撤销，且后续不再外发
await Pixel.consent('denied')
assert.deepEqual(window.fbq.queue[window.fbq.queue.length - 1], ['consent', 'revoke'])
assert.ok(Array.from(window.ttq).some((a) => Array.isArray(a) && a[0] === 'revokeConsent'))
const customCountBefore = customCalls.length
await Pixel.track('begin_checkout', { value: 10, currency: 'USD' })
assert.equal(customCalls.length, customCountBefore, 'denied 后不应再派发事件')
console.log('✓ consent=denied: 已通知平台撤销并拦截后续事件')

// 5.6 Bigo / ROAI / Axon 平台分发验证
sdk.resetDispatcher()
await Pixel.init({
  force: true,
  providers: [
    Pixel.bigo({ pixelId: 'BG-1' }),
    Pixel.roai({ pixelId: 'RO-1' }),
    Pixel.axon({ eventKey: 'AX-KEY', postbackValuePercentage: 50 }),
  ],
})
await sdk.trackPurchase(
  [],
  { orderId: 'ORD-200', value: 100, currency: 'USD', email: 'u@test.com' },
  'chk_200',
)
assert.ok(window.bgdataLayer.some((a) => a[0] === 'event' && a[1] === 'ec_purchase' && a[2].configId === 'BG-1'))
assert.ok(window.trackingQueue.some((a) => a[0] === 'event' && a[1] === 'purchase' && a[2].order_id === 'ORD-200'))
assert.ok(
  window.axon.operationQueue.some(
    (a) => a[0] === 'track' && a[1] === 'purchase' && a[2].value === 50 && a[2].transaction_id === 'chk_200',
  ),
  'Axon 应按 postbackValuePercentage=50 折算金额',
)
console.log('✓ Bigo / ROAI / Axon 派发与折算逻辑正确')

// 5.7 bootstrap 业务封装端到端验证（结账漏斗 + 订单 Purchase）
localStorage.clear()
sdk.resetPixelDedupeMemory()
sdk.resetPageViewTracked()
sdk.resetDispatcher()
const bootIntegrations = {
  facebook: { facebookPixels: ['fb_boot'] },
  snapchatPixel: { snapchatPixelId: 'sc_boot' },
}
sdk.setContextProvider(() => ({
  checkoutId: 'chk_boot_1',
  costs: { total: 49.9, currencyCode: 'USD' },
  cartItems: [{ product: { id: 'gid://shopify/Product/5', title: 'Hat' }, price: 49.9, quantity: 1 }],
  integrations: bootIntegrations,
}))
await sdk.bootstrapCheckoutPixels({ force: true, integrations: bootIntegrations })
assert.equal(sdk.hasPixelFired('pageView'), true)
assert.equal(sdk.hasPixelFired('initiateCheckout'), true)
assert.equal(sdk.hasPixelFired('viewContent'), true)

await sdk.reportOrderPurchasePixels({
  orderLike: {
    checkoutId: 'chk_boot_1',
    orderId: 'ORD-BOOT-1',
    costs: { total: 49.9, currencyCode: 'USD' },
    allLineItems: [{ product: { id: 'gid://shopify/Product/5', title: 'Hat' }, price: 49.9, quantity: 1 }],
    shop: { intergrations: bootIntegrations },
  },
})
assert.equal(sdk.hasPixelFired('purchase', 'chk_boot_1'), true)
assert.equal(localStorage.getItem('pixel_tracking_id'), 'chk_boot_1')
console.log('✓ bootstrapCheckoutPixels / reportOrderPurchasePixels 端到端正确')

// ---------- 6. 去重语义 ----------
localStorage.clear()
sdk.resetPixelDedupeMemory()
const sessionId = sdk.pixelDedupeScopeId()
assert.match(sessionId, /^ses_/)
assert.equal(sdk.pixelDedupeScopeId(), sessionId, '同会话 sessionId 稳定')

assert.equal(sdk.claimPixelFire('pageView'), true, '首次抢占成功')
assert.equal(sdk.claimPixelFire('pageView'), false, '同会话第二次被拒')
assert.equal(sdk.hasPixelFired('pageView'), true)
assert.equal(sdk.claimPixelFire('initiateCheckout'), true)
assert.equal(
  localStorage.getItem(`pixel_dedupe:begin_checkout:${sessionId}`),
  '1',
  'initiateCheckout 同时写 begin_checkout 锁（兼容主题店）',
)

sdk.resetPixelDedupeMemory()
assert.equal(sdk.hasPixelFired('pageView'), true, 'localStorage 锁仍在，内存重置不放行')
localStorage.clear()
sdk.resetPixelDedupeMemory()
assert.equal(sdk.hasPixelFired('pageView'), false, '清空存储后放行')

assert.equal(sdk.claimPixelFire('purchase', 'c1'), true)
assert.equal(sdk.claimPixelFire('purchase', 'c2'), true, '不同 checkoutId 互不影响')
assert.equal(sdk.claimPixelFire('purchase', 'c1'), false)
assert.equal(sdk.claimPixelFire('purchase', ''), false, '无 checkoutId 不允许上报')
console.log('✓ 去重语义正确')

console.log('\n全部冒烟测试通过 ✅')
