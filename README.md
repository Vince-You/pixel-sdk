# @oy/pixel-sdk

独立的 TypeScript 广告像素上报 SDK（无框架依赖），采用与 `pixel-tracker` 一致的 **Provider 插件化适配器架构**，覆盖 12 个广告平台 × 电商标准事件，内置隐私同意管理（Consent）、L1 事件去重与 `pixels/log` 结构化派发日志。

## 架构设计

采用清晰的 4 层无环分层架构，每个广告平台完全自包含于单个 Provider 文件中：

```
pixel-sdk/
├── tsconfig.json
├── package.json
├── src/
│   ├── types.ts             公共 TypeScript 类型与第三方全局脚本声明
│   ├── index.ts             唯一主入口（导出默认 Pixel 对象与所有命名 API）
│   ├── sdk.ts               核心门面层（init / track / consent + 语义化电商事件）
│   ├── bootstrap.ts         业务封装层（结账漏斗 / 订单 Purchase 上报）
│   ├── core/                基础设施层（不依赖任何具体广告平台）
│   │   ├── env.ts           浏览器环境判断、安全 Storage、统一 loadScript
│   │   ├── ids.ts           visitorId / sessionId（兼容既有 storage key）
│   │   ├── config.ts        SDK 运行时配置（statsApiBase / signSecret / contextProvider）
│   │   ├── normalize.ts     金额、商品行、手机号、SHA-256、跨平台参数规范化
│   │   ├── integrations.ts  shop.intergrations 展平解析 + Google gtag 配置解析
│   │   ├── dedupe.ts        L1 事件去重（session 级 / purchase 按 checkoutId）
│   │   ├── log.ts           pixels/log 批量队列 + HMAC 签名 + 页面卸载冲刷
│   │   └── dispatcher.ts    核心分发引擎（Provider 生命周期 / Consent / 异常隔离 / 统一落日志）
│   └── providers/           12 个自包含广告平台 Provider 适配器
│       ├── index.ts         导出全部内置 Provider 工厂 + createProvidersFromIntegrations()
│       ├── facebook.ts      Facebook (Meta) Pixel
│       ├── tiktok.ts        TikTok Pixel
│       ├── newsbreak.ts     NewsBreak Pixel（含队列门闸、归因 Cookie 与 pixelv2 抓包）
│       ├── google.ts        Google gtag (GA4 + Google Ads)
│       ├── bigo.ts          Bigo Ads Pixel
│       ├── smartnews.ts     SmartNews Ads Pixel
│       ├── mediago.ts       MediaGo Pixel
│       ├── roai.ts          ROAI (BrainX) Pixel
│       ├── axon.ts          Axon (AppLovin) Pixel
│       ├── pinterest.ts     Pinterest Tag
│       ├── snapchat.ts      Snapchat Pixel
│       └── mintegral.ts     Mintegral Pixel
└── test/
    └── smoke.mjs            冒烟测试（纯函数 / 12 平台装配 / Consent / 分发 / 去重 / SSR）
```

## 快速开始

```bash
pnpm install
pnpm run test        # 编译并启动可视化像素测试台（默认 http://localhost:3456）
pnpm run test:smoke  # 运行 Node 命令行冒烟测试
pnpm run build       # 编译 src/*.ts → dist/*.js + dist/*.d.ts
pnpm run typecheck   # 仅执行 TypeScript 类型检查
```

启动 `pnpm run test` 后，在浏览器打开 `http://localhost:3456` 即可进行可视化测试：
- 支持 **Provider 表单模式** 与 **`shop.intergrations` JSON 模式** 一键初始化全部 12 个平台
- 支持切换 `consent`（`granted` / `pending` / `denied`）、清空去重锁、勾选 Purchase `skipPlatforms`
- 右侧实时展示：本地服务收到的 `pixels/log`（SSE 实时推送）、Provider 分发流，以及浏览器 `window` 上 12 个平台的真实队列检查器

## 接入方式

### 方式一：Provider 插件化风格（推荐，与 `pixel-tracker` 一致）

```ts
import Pixel, { facebook, tiktok, newsbreak, defineProvider } from '@oy/pixel-sdk'

await Pixel.init({
  consent: 'pending', // 可选：'granted'（默认）| 'pending' | 'denied'
  providers: [
    facebook({ pixelId: ['123456789', '987654321'] }),
    tiktok({ pixelId: 'C1234567890' }),
    newsbreak({ pixelId: 'ID-1234567890' }),
  ],
  sdk: {
    statsApiBase: 'https://portal-api.ouyiuri.com',
    enableLog: true,
  },
})

// 统一事件名上报（兼容 pixel-tracker 别名与电商漏斗名）
await Pixel.track('view_content', {
  productId: 'gid://shopify/Product/101',
  productName: 'Blue Shirt',
  value: 29.9,
  currency: 'USD',
  items: [{ id: '101', name: 'Blue Shirt', price: 29.9, quantity: 1 }],
})

// 用户同意隐私弹窗后加载脚本并回放缓存事件
await Pixel.consent('granted')
```

### 方式二：店铺 `shop.intergrations` 自动装配（兼容既有结账业务）

```ts
import {
  initPixels,
  bootstrapCheckoutPixels,
  trackAddPaymentInfoOnce,
  trackCheckoutPaymentPixels,
  reportOrderPurchasePixels,
} from '@oy/pixel-sdk'

await initPixels({
  integrations: shop.intergrations, // 自动按配置装配 12 个内置平台
  shopId: shop.id,
  sdk: {
    statsApiBase: 'https://portal-api.ouyiuri.com',
    signSecret: import.meta.env.VITE_API_SIGN_SECRET,
    app: 'checkout-svelte',
    env: 'pro',
    enableLog: import.meta.env.MODE === 'production',
    // 可选：覆盖禁止前端上报 TikTok Purchase 的 shopId 黑名单（默认 ['qupast', 'yptestshop']，传 [] 禁用）
    tiktokPurchaseBlockedShopIds: ['qupast', 'yptestshop'],
  },
  contextProvider: () => ({
    shopId: shop.get().id,
    checkoutId: checkout.get().checkoutId,
    orderId: checkout.get().orderId,
    contact: checkout.get().contact,
    delivery: checkout.get().delivery,
    costs: checkout.get().costs,
    cartItems: cart.get().cartItems,
    extra: checkout.get().extra,
    integrations: shop.get().intergrations,
    paymentMethod: checkout.get().paymentMethod,
  }),
})
```

### 自定义扩展新平台

通过 `defineProvider` 即可接入任意新广告平台，无需修改 SDK 核心代码：

```ts
import Pixel, { defineProvider } from '@oy/pixel-sdk'

const myPlatform = defineProvider({
  name: 'my-platform',
  pixelIdForLog: 'MP-001',
  init() {
    // 注入官方 base code
  },
  pageview(event) {
    // 处理页面浏览
  },
  track(event) {
    // 根据 event.name / event.params / event.eventId 上报
  },
})

await Pixel.init({ providers: [myPlatform] })
```

## 支持的平台与标准事件

| 平台 | `page_view` | `product_view` | `add_to_cart` | `search` | `begin_checkout` | `add_payment_info` | `place_an_order` | `purchase` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TikTok | ✅ (`Pageview`) | ✅ (`ViewContent`) | ✅ (`AddToCart`) | ✅ (`Search`) | ✅ (`InitiateCheckout`) | ✅ (`AddPaymentInfo`) | — | ✅ (`Purchase` + `order_id` + `identify`，支持 `tikTokEnablePixelPurchaseEvent` 开关与店铺黑名单) |
| Facebook | ✅ (`PageView`) | ✅ (`ViewContent`) | ✅ (`AddToCart`) | ✅ (`Search`) | ✅ (`InitiateCheckout`) | ✅ (`AddPaymentInfo`) | ✅ (兜底 `InitiateCheckout`) | ✅ (`Purchase`) |
| NewsBreak | ✅ (`pageload`) | ✅ (`view_content`) | ✅ (`add_to_cart`) | ✅ (`search`，关键词写入 `nb_value`) | ✅ (`initiate_checkout`) | ✅ (`add_payment_info` + `place_an_order`) | — | ✅ (`complete_payment` + `pixelv2`) |
| Bigo | ✅ (`PageView`) | — | — | — | — | — | — | ✅ (`ec_purchase`) |
| ROAI | ✅ (`page_view`) | ✅ (`product_view`) | ✅ (`add_to_cart`) | — | ✅ (`begin_checkout`) | ✅ (`add_payment_info`) | — | ✅ (`purchase`) |
| Axon (AppLovin) | ✅ (`page_view`) | ✅ (`view_item`) | ✅ (`add_to_cart`) | ✅ (`search` + `search_term` / `results`) | ✅ (`begin_checkout`) | ✅ (`add_payment_info`) | — | ✅ (`purchase`) |
| Pinterest | ✅ (`pagevisit`) | ✅ (`viewcontent`) | ✅ (`AddToCart`) | ✅ (`search` + `search_query`) | ✅ (`initiatecheckout`) | ✅ (`addpaymentinfo`) | ✅ (兜底 `initiatecheckout`) | ✅ (`checkout`) |
| Google (GA4/Ads) | ✅ (`page_view`) | ✅ (`view_item`) | ✅ (`add_to_cart`) | ✅ (`search` + `search_term`) | ✅ (`begin_checkout`) | ✅ (`add_payment_info`) | — | ✅ (`purchase` + `conversion`) |
| SmartNews | ✅ (`PageView`) | ✅ (`ViewContent`) | ✅ (`AddToCart`) | ✅ (`Search`) | ✅ (`InitiateCheckout`) | ✅ (`AddPaymentInfo`) | — | ✅ (`Purchase`) |
| MediaGo | ✅ (`pageview`) | ✅ (`view_content`) | ✅ (`add_to_cart`, `convType=4`) | — | ✅ (`convType=7`) | ✅ (`add_payment_info`) | — | ✅ (`purchase`) |
| Snapchat | ✅ (`PAGE_VIEW`) | ✅ (`VIEW_CONTENT`) | ✅ (`ADD_CART`) | ✅ (`SEARCH`) | ✅ (`START_CHECKOUT`) | ✅ (`ADD_BILLING`) | — | ✅ (`PURCHASE`) |
| Mintegral | ✅ (`page_view`) | ✅ (`product_view`) | ✅ (`product_add_to_cart`) | ✅ (`search` + `keywords`) | ✅ (`begin_checkout`) | ✅ (`add_payment_info`) | — | ✅ (`purchase`) |

> 别名兼容：`track('pageview')` 等价于 `page_view`、`track('initiate_checkout')` 等价于 `begin_checkout`、`track('view_content')` 等价于 `product_view`。同时支持 `sdk.logSink` 自定义日志接收器（便于 Shopify 主题侧桥接到既有日志队列）。
