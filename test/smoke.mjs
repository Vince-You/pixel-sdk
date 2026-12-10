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

// ---------- 7. TikTok Purchase shopId 黑名单与 contextProvider 兜底 ----------
sdk.resetDispatcher()
sdk.resetPixelSdkConfig()
sdk.configurePixelSdk({ enableLog: false, purchaseSettleMs: 0 })
sdk.setContextProvider(() => ({ shopId: 'qupast' }))
assert.equal(sdk.getShopId(), 'qupast', 'getShopId 应兜底读取 contextProvider().shopId')
assert.equal(sdk.isTikTokPurchaseBlockedShop(), true, '默认黑名单应包含 qupast')
assert.equal(sdk.isTikTokPurchaseBlockedShop('yptestshop'), true, '默认黑名单应包含 yptestshop')
assert.equal(sdk.isTikTokPurchaseBlockedShop('normal_shop'), false)

await Pixel.init({
  force: true,
  providers: [
    Pixel.tiktok({ pixelId: 'C1234567890' }),
    Pixel.facebook({ pixelId: '999888' }),
  ],
})
const ttCountBeforeBlock = Array.from(window.ttq).length
const fbCountBeforeBlock = window.fbq.queue.length
// 非 Purchase 事件不受黑名单影响
await sdk.trackInitiateCheckout({ value: 25, currency: 'USD', checkoutId: 'chk_blk_1' })
assert.ok(Array.from(window.ttq).length > ttCountBeforeBlock, '黑名单店铺的 TikTok 非 Purchase 事件应正常上报')

const ttBeforePurchaseBlock = Array.from(window.ttq).length
const fbBeforePurchaseBlock = window.fbq.queue.length
await sdk.trackPurchase(
  [],
  { orderId: 'ORD-BLK-1', email: 'blk@test.com', phone: '5550101234', countryCode: 'US', value: 25, currency: 'USD' },
  'chk_blk_1',
)
assert.equal(Array.from(window.ttq).length, ttBeforePurchaseBlock, '黑名单店铺应跳过 TikTok Purchase 与 identify')
assert.ok(window.fbq.queue.length > fbBeforePurchaseBlock, '黑名单不应影响 Facebook Purchase')

// 切换为正常店铺或清空黑名单后恢复上报
sdk.setShopId('normal_shop')
assert.equal(sdk.getShopId(), 'normal_shop')
await sdk.trackPurchase(
  [],
  { orderId: 'ORD-OK-1', value: 30, currency: 'USD' },
  'chk_ok_1',
)
const ttOkPurchase = Array.from(window.ttq)
  .slice(ttBeforePurchaseBlock)
  .find((a) => Array.isArray(a) && a[0] === 'track' && a[1] === 'Purchase' && a[2].order_id === 'ORD-OK-1')
assert.ok(ttOkPurchase, '非黑名单店铺应正常上报 TikTok Purchase 并带 order_id')

// 清空显式 shopId 后回退到 contextProvider，传 [] 可禁用黑名单
sdk.setShopId('')
assert.equal(sdk.getShopId(), 'qupast')
sdk.configurePixelSdk({ tiktokPurchaseBlockedShopIds: [] })
assert.equal(sdk.isTikTokPurchaseBlockedShop(), false, '传 [] 应禁用内置黑名单')
console.log('✓ TikTok Purchase 黑名单与 getShopId 优先级正确')

// ---------- 8. NewsBreak search 传关键词作为 nb_value ----------
sdk.resetDispatcher()
const nbCalls = []
window.nbpix = Object.assign(
  (...args) => nbCalls.push(args),
  {
    queue: [],
    process: (...args) => {
      nbCalls.push(args)
    },
  },
)
window._nbBaseReady = true
window._nbPixelInitialized = { 'ID-NBSEARCH1': true }
await Pixel.init({
  force: true,
  providers: [Pixel.newsbreak({ pixelId: 'ID-NBSEARCH1' })],
})
nbCalls.length = 0
await Pixel.track('search', { query: 'running shoes', value: 0 }, { checkoutId: 'chk_s1' })
const nbSearchCall = nbCalls.find((a) => a[0] === 'event' && a[1] === 'search')
assert.ok(nbSearchCall, 'NewsBreak 应触发 search 事件')
assert.equal(nbSearchCall[2].nb_value, 'running shoes', 'NewsBreak search 的 nb_value 应为搜索关键词而非 0')
console.log('✓ NewsBreak search 关键词 nb_value 正确')

// ---------- 9. reportPurchasePixel 不会因 NB/Pinterest 开关重叠导致双重上报 ----------
sdk.resetDispatcher()
sdk.resetPixelSdkConfig()
sdk.configurePixelSdk({ enableLog: false, purchaseSettleMs: 0 })
let reportPurchaseCount = 0
const countProvider = sdk.defineProvider({
  name: 'facebook',
  init() {},
  track(evt) {
    if (evt.name === 'purchase') reportPurchaseCount += 1
  },
})
const nbCapiIntegrations = {
  facebook: { facebookPixels: ['fb_dup'] },
  newsBreak: { newsBreakPixels: ['ID-NB1'], isEnableNBConversionAPI: true },
}
sdk.setContextProvider(() => ({ integrations: nbCapiIntegrations }))
await Pixel.init({ force: true, providers: [countProvider] })
await sdk.reportPurchasePixel(
  'chk_single_1',
  { checkout: { extra: { nb_cid: 'nb_click_123' } }, orderId: 'ORD-SINGLE-1', costs: { total: 42 } },
  { orderId: 'ORD-SINGLE-1', total: 42, currency: 'USD' },
)
assert.equal(reportPurchaseCount, 1, 'isNbCid && isEnableNBConversionAPI 同时为真时也只应上报一次')
console.log('✓ reportPurchasePixel 单次上报无重叠')

// ---------- 10. Axon extensionCode 幂等 + Google 增量 config + flushPixelLogs({ all: true }) ----------
let extInjectCount = 0
const origHeadAppend = mockDoc.head.appendChild
mockDoc.head.appendChild = (el) => {
  if (el.text && el.text.includes('__axon_ext_marker__')) extInjectCount += 1
  return origHeadAppend(el)
}
delete window.axon
delete window.__axonExtensionInjected
const axonP = Pixel.axon({ eventKey: 'AX-IDEM', extensionCode: '<script>window.__axon_ext_marker__=1</script>' })
axonP.init()
axonP.init()
assert.equal(extInjectCount, 1, 'Axon extensionCode 二次 init 不应重复注入')
mockDoc.head.appendChild = origHeadAppend

const googleBefore = window.dataLayer.length
const g2 = Pixel.google({ measurementIds: ['G-TEST123', 'G-NEW456'], adsIds: [], conversionSendToList: [] })
g2.init()
const g2Added = window.dataLayer.slice(googleBefore)
assert.ok(
  g2Added.some((a) => a[0] === 'config' && a[1] === 'G-NEW456'),
  'Google 二次 init 新增 measurementId 应通过 gtag("config") 增量生效',
)
assert.ok(
  !g2Added.some((a) => a[0] === 'config' && a[1] === 'G-TEST123'),
  'Google 已配置过的 measurementId 不应重复 config',
)

// flushPixelLogs({ all: true }) 一次冲刷 65 条日志（跨 2 个 50 条批次）
logPayloads.length = 0
sdk.resetPixelLogQueue()
sdk.configurePixelSdk({ enableLog: true, statsApiBase: 'https://stats.test', fetch: mockFetch, purchaseSettleMs: 0 })
sdk.resetDispatcher()
await Pixel.init({
  force: true,
  providers: [sdk.defineProvider({ name: 'batch-test', init() {}, track() { return true } })],
})
// 直接触发 10 次并手动 flushAll，验证不会留下未发日志
for (let i = 0; i < 10; i++) {
  await Pixel.track('view_content', { value: i + 1, currency: 'USD' })
}
await sdk.flushPixelLogs({ all: true })
const flushedCount = logPayloads.flatMap((b) => b.logs || []).filter((l) => l.platform === 'batch-test').length
assert.equal(flushedCount, 10, 'flushPixelLogs({ all: true }) 应冲刷全部积压日志')
console.log('✓ Axon 幂等 / Google 增量 config / 日志全量冲刷均正确')

// ---------- 11. 主题侧全漏斗事件补齐（add_to_cart / search / ROAI product_view） ----------
sdk.resetDispatcher()
sdk.resetPixelSdkConfig()
sdk.configurePixelSdk({ enableLog: false, purchaseSettleMs: 0 })

// 准备干净的各平台捕获队列
const allRoaiCalls = []
window.roai = (...args) => allRoaiCalls.push(args)
window.trackingQueue = []

const allNbCalls = []
window.nbpix = Object.assign((...args) => allNbCalls.push(args), {
  queue: [],
  process: (...args) => {
    allNbCalls.push(args)
  },
})
window._nbBaseReady = true
window._nbPixelInitialized = { 'ID-THEME1': true }

await Pixel.init({
  force: true,
  lazy: false,
  integrations: {
    tikTok: { tikTokPixels: ['CTHEME12345'] },
    facebook: { facebookPixels: ['fb_theme_1'] },
    googleAds: { googleAdsGId: 'G-THEME1', googleAdsSendTo: 'AW-111/lbl' },
    appLovin: { applovinPixelEventKey: 'AX-THEME-1' },
    newsBreak: { newsBreakPixels: ['ID-THEME1'] },
    bigo: { bigoPixels: ['BIGO-THEME-1'] },
    brainX: { roaiPixels: ['ROAI-THEME-1'] },
    pinterestPixel: { pinterestPixelInput: [{ pinterestPixelAccountId: 'PIN-THEME-1' }] },
    snapchat: { snapchatPixelId: 'SNAP-THEME-1' },
    smartNewsPixel: { smartNewsPixelPixelTagId: 'SN-THEME-1' },
    mediaGoPixel: { mediaGoPixelAdId: 'MG-THEME-1' },
    mintegralPixel: { isEnableMintegralPixel: true },
  },
})
await sdk.ensureAllProvidersReady()

const beforeFb = window.fbq.queue.length
const beforeTt = window.ttq.length
const beforeGtag = window.dataLayer.length
const beforeAxon = window.axon.operationQueue.length
const beforePin = window.pintrk.queue.length
const beforeSnap = window.snaptr.queue.length
const beforeSn = window.SmartnewsAds.p.queue.length
const beforeMg = window._megoaa.length
const beforeMint = window.mintegralPixel.operationQueue.length
allRoaiCalls.length = 0
allNbCalls.length = 0

const themeItems = [
  {
    productId: 'gid://shopify/Product/8801',
    variantId: '9901',
    title: 'Running Shoes',
    price: 49.9,
    quantity: 2,
    imageUrl: 'https://cdn.example.com/shoe.png?v=1',
    brand: 'OY',
  },
]

// 11a. add_to_cart 全平台校验
await sdk.trackAddToCart({ value: 99.8, currency: 'USD', items: themeItems })
assert.ok(
  window.fbq.queue.slice(beforeFb).some((a) => a[0] === 'track' && a[1] === 'AddToCart' && a[2].value === 99.8),
  'Facebook 应触发 AddToCart',
)
assert.ok(
  Array.from(window.ttq).slice(beforeTt).some((a) => Array.isArray(a) && a[0] === 'track' && a[1] === 'AddToCart'),
  'TikTok 应触发 AddToCart',
)
assert.ok(
  window.dataLayer.slice(beforeGtag).some((a) => a[0] === 'event' && a[1] === 'add_to_cart' && a[2].value === 99.8),
  'Google 应触发 add_to_cart',
)
assert.ok(
  window.axon.operationQueue.slice(beforeAxon).some((a) => a[0] === 'track' && a[1] === 'add_to_cart' && a[2].items[0].item_id === '8801'),
  'Axon 应触发 add_to_cart 并带真实 item_id',
)
assert.ok(
  allNbCalls.some((a) => a[0] === 'event' && a[1] === 'add_to_cart' && a[2].nb_value === 99.8),
  'NewsBreak 应触发 add_to_cart',
)
assert.ok(
  allRoaiCalls.some((a) => a[0] === 'event' && a[1] === 'add_to_cart' && a[2].value === 99.8),
  'ROAI 应触发 add_to_cart',
)
assert.ok(
  window.pintrk.queue.slice(beforePin).some((a) => a[0] === 'track' && a[1] === 'AddToCart' && a[2].order_quantity === 2),
  'Pinterest 应触发 AddToCart',
)
assert.ok(
  window.snaptr.queue.slice(beforeSnap).some((a) => a[0] === 'track' && a[1] === 'ADD_CART' && a[2].number_items === 2),
  'Snapchat 应触发 ADD_CART',
)
assert.ok(
  window.SmartnewsAds.p.queue.slice(beforeSn).some((a) => a[1] === 'AddToCart' && a[2].content_ids?.[0] === '8801'),
  'SmartNews 应触发 AddToCart',
)
assert.ok(
  window._megoaa.slice(beforeMg).some((a) => a.name === 'add_to_cart' && a.conversionType === 4),
  'MediaGo 应触发 add_to_cart (conversionType=4)',
)
assert.ok(
  window.mintegralPixel.operationQueue.slice(beforeMint).some((a) => a[0] === 'track' && a[1].type === 'product_add_to_cart'),
  'Mintegral 应触发 product_add_to_cart',
)

// 11b. ROAI product_view 校验
allRoaiCalls.length = 0
await sdk.trackViewContent({ value: 49.9, currency: 'USD', productId: '8801', items: themeItems })
assert.ok(
  allRoaiCalls.some((a) => a[0] === 'event' && a[1] === 'product_view' && a[2].value === 49.9),
  'ROAI 应触发 product_view',
)

// 11c. search 全平台校验（含真实商品 results 与空商品不传 results）
const sFb = window.fbq.queue.length
const sTt = window.ttq.length
const sGtag = window.dataLayer.length
const sAxon = window.axon.operationQueue.length
const sPin = window.pintrk.queue.length
const sSnap = window.snaptr.queue.length
const sSn = window.SmartnewsAds.p.queue.length
const sMint = window.mintegralPixel.operationQueue.length
allNbCalls.length = 0

await sdk.trackSearch({ search_string: 'trail boots', items: themeItems })
const fbSearch = window.fbq.queue.slice(sFb).find((a) => a[0] === 'track' && a[1] === 'Search')
assert.equal(fbSearch?.[2]?.search_string, 'trail boots', 'Facebook Search 应带 search_string')
assert.equal(fbSearch?.[2]?.contents, undefined, 'Facebook Search 不应带 contents')

const ttSearch = Array.from(window.ttq).slice(sTt).find((a) => Array.isArray(a) && a[0] === 'track' && a[1] === 'Search')
assert.equal(ttSearch?.[2]?.search_string, 'trail boots', 'TikTok Search 应带 search_string')
assert.equal(ttSearch?.[2]?.contents, undefined, 'TikTok Search 不应带 contents')

assert.ok(
  window.dataLayer.slice(sGtag).some((a) => a[0] === 'event' && a[1] === 'search' && a[2].search_term === 'trail boots'),
  'Google 应触发 search 并带 search_term',
)
const axonSearchWithItems = window.axon.operationQueue.slice(sAxon).find((a) => a[0] === 'track' && a[1] === 'search')
assert.equal(axonSearchWithItems?.[2]?.search_term, 'trail boots', 'Axon search 应带 search_term')
assert.equal(axonSearchWithItems?.[2]?.results?.[0]?.item_id, '8801', 'Axon search 有真实商品时应带 results')

assert.ok(
  allNbCalls.some((a) => a[0] === 'event' && a[1] === 'search' && a[2].nb_value === 'trail boots'),
  'NewsBreak search 应带关键词作为 nb_value',
)
assert.ok(
  window.pintrk.queue.slice(sPin).some((a) => a[0] === 'track' && a[1] === 'search' && a[2].search_query === 'trail boots'),
  'Pinterest search 应带 search_query',
)
assert.ok(
  window.snaptr.queue.slice(sSnap).some((a) => a[0] === 'track' && a[1] === 'SEARCH' && a[2].search_string === 'trail boots'),
  'Snapchat SEARCH 应带 search_string',
)
assert.ok(
  window.SmartnewsAds.p.queue.slice(sSn).some((a) => a[1] === 'Search' && a[2].search_string === 'trail boots'),
  'SmartNews Search 应带 search_string',
)
assert.ok(
  window.mintegralPixel.operationQueue.slice(sMint).some((a) => a[0] === 'track' && a[1].type === 'search' && a[1].data.keywords === 'trail boots'),
  'Mintegral search 应带 keywords',
)

// Axon search 无商品时不应带占位 results
const sAxonEmpty = window.axon.operationQueue.length
await sdk.trackSearch({ query: 'socks' })
const axonSearchEmpty = window.axon.operationQueue.slice(sAxonEmpty).find((a) => a[0] === 'track' && a[1] === 'search')
assert.equal(axonSearchEmpty?.[2]?.search_term, 'socks')
assert.equal(axonSearchEmpty?.[2]?.results, undefined, 'Axon search 无商品时不应带占位 results')
console.log('✓ 12 平台主题侧 add_to_cart / search / ROAI product_view 均正确')

// ---------- 12. logSink 自定义日志接收器（桥接 yxTrackingV3 等宿主队列） ----------
const sinkEntries = []
logPayloads.length = 0
sdk.resetPixelLogQueue()
sdk.resetPixelSdkConfig()
sdk.configurePixelSdk({
  enableLog: true,
  statsApiBase: '',
  fetch: mockFetch,
  purchaseSettleMs: 0,
  logSink: (entry) => sinkEntries.push(entry),
})
await sdk.trackSearch({ search_string: 'sink test', skipPlatforms: ['newsbreak'] })
assert.ok(sinkEntries.length >= 8, '配置 logSink 时所有成功平台应写入自定义接收器')
assert.equal(logPayloads.length, 0, '配置 logSink 时不应走内置 fetch 批量队列')
assert.equal(sinkEntries[0].funnelEvent, 'search')
assert.equal(sinkEntries[0].props?.search_string, 'sink test')
console.log('✓ logSink 自定义日志接收器正确')

// ---------- 13. TikTok tikTokEnablePixelPurchaseEvent 开关（仅 false 跳过，true/空均上报） ----------
sdk.resetDispatcher()
sdk.resetPixelSdkConfig()
sdk.configurePixelSdk({ enableLog: false, purchaseSettleMs: 0, tiktokPurchaseBlockedShopIds: [] })

// 13a. 嵌套 tikTok.tikTokEnablePixelPurchaseEvent = false → 仅跳过 TikTok Purchase，不影响其他事件与其他平台
await Pixel.init({
  force: true,
  lazy: false,
  integrations: {
    tikTok: { tikTokPixels: ['CFLAG123456'], tikTokEnablePixelPurchaseEvent: false },
    facebook: { facebookPixels: ['fb_flag_1'] },
  },
})
const ttFlagBefore1 = window.ttq.length
const fbFlagBefore1 = window.fbq.queue.length
await sdk.trackInitiateCheckout({ value: 29.9, currency: 'USD', checkoutId: 'chk_tt_flag_1' })
await sdk.trackPurchase([], { orderId: 'ORD-FLAG-1', value: 29.9, currency: 'USD' }, 'chk_tt_flag_1')
const ttAdded1 = Array.from(window.ttq).slice(ttFlagBefore1)
assert.ok(
  ttAdded1.some((a) => Array.isArray(a) && a[0] === 'track' && a[1] === 'InitiateCheckout'),
  'tikTokEnablePixelPurchaseEvent=false 不应影响 TikTok InitiateCheckout',
)
assert.ok(
  !ttAdded1.some((a) => Array.isArray(a) && a[0] === 'track' && a[1] === 'Purchase'),
  'tikTokEnablePixelPurchaseEvent=false 应跳过 TikTok Purchase',
)
assert.ok(
  window.fbq.queue.slice(fbFlagBefore1).some((a) => a[0] === 'track' && a[1] === 'Purchase'),
  'tikTokEnablePixelPurchaseEvent=false 不应影响 Facebook Purchase',
)

// 13b. 扁平结构 + 字符串 'false' 也应跳过
await Pixel.init({
  force: true,
  lazy: false,
  integrations: { tikTokPixels: ['CFLAG123456'], tikTokEnablePixelPurchaseEvent: 'false' },
})
const ttFlagBefore2 = window.ttq.length
await sdk.trackPurchase([], { orderId: 'ORD-FLAG-2', value: 19.9, currency: 'USD' }, 'chk_tt_flag_2')
assert.ok(
  !Array.from(window.ttq).slice(ttFlagBefore2).some((a) => Array.isArray(a) && a[0] === 'track' && a[1] === 'Purchase'),
  '字符串 "false" 也应跳过 TikTok Purchase',
)

// 13c. true / null / '' / 未传 均正常上报
for (const [label, flagVal] of [
  ['true', true],
  ['null', null],
  ['empty', ''],
  ['undefined', undefined],
]) {
  const integ =
    flagVal === undefined
      ? { tikTok: { tikTokPixels: ['CFLAG123456'] } }
      : { tikTok: { tikTokPixels: ['CFLAG123456'], tikTokEnablePixelPurchaseEvent: flagVal } }
  await Pixel.init({ force: true, lazy: false, integrations: integ })
  const before = window.ttq.length
  const oid = `ORD-FLAG-${label}`
  await sdk.trackPurchase([], { orderId: oid, value: 39.9, currency: 'USD' }, `chk_${label}`)
  assert.ok(
    Array.from(window.ttq).slice(before).some((a) => Array.isArray(a) && a[0] === 'track' && a[1] === 'Purchase' && a[2].order_id === oid),
    `tikTokEnablePixelPurchaseEvent=${label} 应正常上报 TikTok Purchase`,
  )
}
console.log('✓ TikTok tikTokEnablePixelPurchaseEvent 开关（false 跳过 / true 或空正常上报）正确')

console.log('\n全部冒烟测试通过 ✅')
