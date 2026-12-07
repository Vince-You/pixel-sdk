// @oy/pixel-sdk 冒烟测试（Node）
// 用法：node test/smoke.mjs   或   npm test
import assert from 'node:assert/strict'

const base = new URL('../', import.meta.url)

// ---------- 1. 纯函数 ----------
const n = await import(new URL('core/normalize.js', base))
const i = await import(new URL('core/integrations.js', base))

assert.equal(n.roundMoney(190.74000000000001), 190.74)
assert.equal(n.roundMoney({ amount: '12.345' }), 12.35)
assert.equal(n.roundMoney('abc'), 0)
assert.equal(n.roundMoney(undefined), 0)

assert.deepEqual(
  n.extractLineItemFields({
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
  { id: '123', name: 'Tee', price: 19.99, quantity: 2, imageUrl: 'https://x/a.png', itemBrand: 'ACME' },
)

assert.equal(n.normalizePhone('(555) 010-1234', 'US'), '15550101234')
assert.equal(n.normalizePhone('05550101234', 'GB'), '445550101234')
assert.equal(n.normalizePhoneE164('5550101234', 'US'), '+15550101234')
assert.equal(n.normalizePhone('', 'US'), '')
assert.equal(n.sumOrderQuantity([{ quantity: 2 }, { quantity: 3 }]), 5)
assert.equal(n.sumOrderQuantity([]), 1)
assert.equal(n.mapAxonPaymentType('paypal'), 'wallet')
assert.equal(n.mapAxonPaymentType('adyen'), 'credit_card')
assert.equal(n.mapAxonPaymentType('zzz'), 'other')
assert.deepEqual(n.buildItemIds([{ product: { id: 'gid://shopify/Product/7' } }]), ['7'])
assert.equal(n.normalizeAxonImageUrl('//cdn.x/a.webp?v=1'), 'https://cdn.x/a.jpg')
console.log('✓ 规范化纯函数正确')

// ---------- 2. integrations 解析 ----------
const flat = i.parseShopIntegrations(
  JSON.stringify({
    facebook: { facebookPixels: ['fb1'], isEnableConversionAPI: true },
    tikTok: { tikTokPixels: ['tt1'] },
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
assert.deepEqual(flat.facebookPixels, ['fb1'])
assert.deepEqual(flat.tikTokPixels, ['tt1'])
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

const g = i.parseGoogleGtagConfig(flat)
assert.deepEqual(g.measurementIds, ['G-ABC123'])
assert.deepEqual(g.adsIds, [], 'send_to 形式的 ID 不进 adsIds')
assert.deepEqual(g.conversionSendToList, ['AW-999/label'])
assert.deepEqual(i.resolveGoogleGtagConfig(g).adsIds, ['AW-999'], 'adsIds 由 send_to 推导')

assert.equal(i.parseShopIntegrations(null), null)
assert.equal(i.parseShopIntegrations('not json'), null)
assert.equal(i.parseShopIntegrations('[]'), null)
assert.deepEqual(
  i.parseShopIntegrations(JSON.stringify(JSON.stringify({ tikTokPixels: ['x'] }))).tikTokPixels,
  ['x'],
  '支持双重编码',
)
console.log('✓ integrations 解析正确')

// ---------- 3. SSR 安全：无 window 时所有入口静默返回 ----------
const sdk = await import(new URL('index.js', base))
await sdk.initPixels({ integrations: flat })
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
console.log('✓ SSR 安全：所有入口在无 window 时静默返回')

// ---------- 4. buildPurchasePayloadFromOrderLike ----------
const p = sdk.buildPurchasePayloadFromOrderLike({
  checkoutId: 'c1',
  orderId: 'o1',
  costs: { total: 30.005, subtotal: 25, shipping: 5.005, tax: 0, currencyCode: 'EUR' },
  allLineItems: [{ id: 'gid://shopify/Product/1', price: 25, quantity: 1 }],
  contact: { email: ' A@B.com ', phone: '555' },
  shippingAddress: { countryCode: 'US' },
})
assert.equal(p.checkoutId, 'c1')
assert.equal(p.orderId, 'o1')
assert.equal(p.orderDetails.total, 30.01)
assert.equal(p.orderDetails.subtotal, 25)
assert.equal(p.orderDetails.shipping, 5.01)
assert.equal(p.orderDetails.currency, 'EUR')
assert.equal(p.orderDetails.email, 'A@B.com')
assert.equal(p.responseData.costs.productDiscounts.length, 1)
console.log('✓ buildPurchasePayloadFromOrderLike 正确')

// ---------- 5. 平台闸门 ----------
const r = await import(new URL('core/registry.js', base))
assert.equal(r.isPlatformConfigured(null, 'tiktok'), false)
assert.equal(r.isPlatformConfigured({ tiktokPixels: ['a'] }, 'tiktok'), true)
assert.equal(r.isPlatformConfigured({ tiktokPixels: [] }, 'tiktok'), false)
assert.equal(r.isPlatformConfigured({ isEnableMintegralPixel: true }, 'mintegral'), true)
assert.equal(r.isPlatformConfigured({ isEnableMintegralPixel: false }, 'mintegral'), false)
assert.equal(r.isPlatformConfigured({ integrations: { gids: ['G-X'] } }, 'google'), true)
assert.equal(r.isPlatformConfigured({ integrations: {} }, 'google'), false)
console.log('✓ 平台闸门正确')

// ---------- 6. 守卫：runPixel 语义 ----------
const { runPixel, withPixelFunnel } = await import(new URL('core/guard.js', base))
let called = 0
runPixel(false, () => {}, () => true, 'X y', () => { called++ })
assert.equal(called, 0, 'enabled=false 不执行')
runPixel(true, null, () => false, 'X y', () => { called++ })
assert.equal(called, 0, 'handle 未就绪不执行')
runPixel(true, () => {}, () => true, 'X y', () => { called++ })
assert.equal(called, 1)
await withPixelFunnel({ funnelEvent: 't' }, async () => {
  await runPixel(true, () => {}, () => true, 'X y', async () => { called++; return true })
})
assert.equal(called, 2, 'Promise 回调被执行')
console.log('✓ runPixel 守卫语义正确')

// ---------- 7. 去重（装最小浏览器环境） ----------
function makeStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  }
}
globalThis.window = { location: { hostname: 'shop.test', href: 'https://shop.test/', pathname: '/' } }
globalThis.document = { cookie: '', addEventListener() {} }
globalThis.localStorage = makeStorage()
globalThis.sessionStorage = makeStorage()

const d = await import(new URL('core/dedupe.js', base))
const sessionId = d.pixelDedupeScopeId()
assert.match(sessionId, /^ses_/)
assert.equal(d.pixelDedupeScopeId(), sessionId, '同会话 sessionId 稳定')

assert.equal(d.claimPixelFire('pageView'), true, '首次抢占成功')
assert.equal(d.claimPixelFire('pageView'), false, '同会话第二次被拒')
assert.equal(d.hasPixelFired('pageView'), true)
assert.equal(d.claimPixelFire('initiateCheckout'), true)
assert.equal(
  localStorage.getItem(`pixel_dedupe:begin_checkout:${sessionId}`),
  '1',
  'initiateCheckout 同时写 begin_checkout 锁（兼容主题店）',
)

d.resetPixelDedupeMemory()
assert.equal(d.hasPixelFired('pageView'), true, 'localStorage 锁仍在，内存重置不放行')
localStorage.clear()
d.resetPixelDedupeMemory()
assert.equal(d.hasPixelFired('pageView'), false, '清空存储后放行')

assert.equal(d.claimPixelFire('purchase', 'c1'), true)
assert.equal(d.claimPixelFire('purchase', 'c2'), true, '不同 checkoutId 互不影响')
assert.equal(d.claimPixelFire('purchase', 'c1'), false)
assert.equal(d.claimPixelFire('purchase', ''), false, '无 checkoutId 不允许上报')
console.log('✓ 去重语义正确')

console.log('\n全部冒烟测试通过 ✅')
