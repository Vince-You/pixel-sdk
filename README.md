# @oy/pixel-sdk

独立的像素上报模块。纯 JS ESM，**不依赖 Svelte / SvelteKit / 任何 store**，任何前端项目都能用。

12 个广告平台 × 6 个电商事件，含事件去重与 `pixels/log` 派发日志。

## 目录

```
pixel-sdk/
├── index.js            ← 唯一入口，需要上报的地方 import 这个
├── init.js             像素初始化（解析 shop.intergrations + 加载脚本）
├── bootstrap.js        业务封装（结账漏斗 / 订单 Purchase）
├── core/
│   ├── env.js            浏览器环境判断、安全的 window/storage 访问
│   ├── ids.js            visitorId / sessionId
│   ├── config.js         SDK 配置（configurePixelSdk / contextProvider）
│   ├── normalize.js      金额、商品字段、手机号、图片 URL 规范化
│   ├── integrations.js   shop.intergrations 展平 + Google gtag 配置解析
│   ├── dedupe.js         事件去重（session 级 / purchase 用 checkoutId）
│   ├── log.js            pixels/log 批量上报
│   ├── guard.js          runPixel 派发守卫 + 漏斗日志上下文
│   └── registry.js       平台 handle 注册中心 + 脚本按需加载
├── platforms/          12 个平台的加载器
│   ├── tiktok.js  facebook.js  newsbreak.js  bigo.js
│   ├── smartnews.js  mediago.js  roai.js  axon.js
│   └── pinterest.js  snapchat.js  mintegral.js  google.js
├── events/             6 个业务事件的跨平台派发
│   ├── shared.js         平台闸门、handle 读取、上下文取值
│   ├── pageView.js  initiateCheckout.js  viewContent.js
│   └── addPaymentInfo.js  placeAnOrder.js  purchase.js
└── test/smoke.mjs      冒烟测试（npm test）
```

## 在项目里引入

本包是源码直出的 ESM（无构建步骤），**推荐用 git 依赖安装**：宿主项目直接 `npm install` 即可，不需要 workspace、不需要相对路径。

### 方式一：git 依赖（推荐）

仓库地址：`https://github.com/Vince-You/pixel-sdk.git`（**公开仓库**，安装不需要任何凭据）。宿主项目里执行：

```bash
# 装指定 tag
npm install git+https://github.com/Vince-You/pixel-sdk.git#v1.0.0
# 或 pnpm
pnpm add git+https://github.com/Vince-You/pixel-sdk.git#v1.0.0
```

装了 SSH 密钥的话，把 `git+https://github.com/Vince-You/...` 换成 `git+ssh://git@github.com/Vince-You/...` 即可，其余不变。

装完直接 import：

```js
import { initPixels, trackPageView } from '@oy/pixel-sdk'
import { bootstrapCheckoutPixels } from '@oy/pixel-sdk/bootstrap'
```

也可以写进 `package.json`（等价，团队协作更清楚）：

```json
{
  "dependencies": {
    "@oy/pixel-sdk": "git+https://github.com/Vince-You/pixel-sdk.git#v1.0.0"
  }
}
```

要点：

- **必须带 `#tag`**（如 `#v1.0.0`）。不带 tag 时 npm/pnpm 装的是默认分支最新 commit，线上可能被改动打崩；用 `#main` 可以跟最新但同样不锁版本。
- **版本锁定**：`package-lock.json` / `pnpm-lock.yaml` 会记录具体 commit SHA，CI 上用 `npm ci` / `pnpm install --frozen-lockfile` 即完全可复现。
- **无需鉴权**：仓库是公开的，任何机器、任何 CI 直接装。如果将来改回私有，再配 SSH 部署密钥或 PAT（`git config --global url."https://x-access-token:$GH_TOKEN@github.com/".insteadOf "https://github.com/"`，别把 token 写进 `package.json` 或 lock 文件）。
- **需要宿主环境有 `git`**（CI 镜像里一般都有；`node:alpine` 需要 `apk add git`）。
- **`files` 字段对 git 依赖生效**：npm 克隆仓库后按 `files` 打包，所以新增顶层目录时记得同步更新 `package.json` 的 `files`，否则装出来会缺文件。
- 私有包 `private: true` 不影响 git 依赖安装，它只阻止 `npm publish`。

### 方式二：本地联调（开发期）

改 SDK 源码时不想反复 push，用本地路径：

```bash
pnpm add @oy/pixel-sdk@file:../pixel-sdk
# 或软链，改源码立即生效
pnpm add @oy/pixel-sdk@link:../pixel-sdk
```

**pnpm workspace**（Checkout-v2 用的是这种）—— 在项目根 `pnpm-workspace.yaml` 里加一行：

```yaml
packages:
  - '.'
  - 'packages/*'
  - '../pixel-sdk'
```

然后 `pnpm add @oy/pixel-sdk --workspace`。

## 快速接入

```js
import {
  initPixels,
  trackPageView,
  trackInitiateCheckout,
  trackViewContent,
  trackAddPaymentInfo,
  reportOrderPurchasePixels,
} from '@oy/pixel-sdk'

// 1. 初始化（拿到 shop.intergrations 之后调用一次）
await initPixels({
  integrations: shop.intergrations,   // JSON 字符串或对象都可以
  shopId: shop.id,
  sdk: {
    statsApiBase: 'https://portal-api.ouyiuri.com',
    signSecret: import.meta.env.VITE_API_SIGN_SECRET,
    app: 'checkout-svelte',
    env: 'pro',
    enableLog: import.meta.env.MODE === 'production',
  },
  // 上下文读取器：事件函数缺参数时从这里兜底
  contextProvider: () => ({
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

// 2. 需要上报的地方直接调
await trackPageView()
await trackInitiateCheckout({ value: 19.99, currency: 'USD', items })
await trackViewContent({ value: 19.99, productId, productName, items })
await trackAddPaymentInfo({ value: 19.99, currency: 'USD', paymentType: 'paypal', items })
await reportOrderPurchasePixels({ orderLike })   // upsell / thanks
```

也可以用 `bootstrap.js` 的业务封装（内部已含 session 级去重）：

```js
import {
  bootstrapCheckoutPixels,      // 初始化 + PageView/IC/VC（每会话一次）
  ensurePixelsInitialized,      // 只初始化（upsell / thanks）
  trackAddPaymentInfoOnce,      // AddPaymentInfo（每会话一次）
  trackCheckoutPaymentPixels,   // AddPaymentInfo + 下单兜底事件
  reportOrderPurchasePixels,    // Purchase（每 checkoutId 一次）
} from '@oy/pixel-sdk'
```

## 支持的平台与事件

| 平台 | PageView | InitiateCheckout | ViewContent | AddPaymentInfo | PlaceAnOrder | Purchase |
| --- | --- | --- | --- | --- | --- | --- |
| TikTok | ✅ | ✅ | ✅ | ✅ | — | ✅ |
| Facebook | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| NewsBreak | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Bigo | ✅ | — | — | — | — | ✅ |
| ROAI | ✅ | ✅ | — | ✅ | — | ✅ |
| Axon (AppLovin) | ✅ | ✅ | ✅ | ✅ | — | ✅ |
| Pinterest | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Google (GA4/Ads) | ✅ | ✅ | ✅ | ✅ | — | ✅ |
| SmartNews | ✅ | ✅ | ✅ | ✅ | — | ✅ |
| MediaGo | ✅ | ✅ | ✅ | ✅ | — | ✅ |
| Snapchat | ✅ | ✅ | ✅ | ✅ | — | ✅ |
| Mintegral | ✅ | ✅ | ✅ | ✅ | — | ✅ |

## 与 Checkout-v2 现有实现的关系

Checkout-v2 的 `src/lib/pixel/*`（TypeScript + Svelte store）保持不动，本包是它的框架无关版本。
两者可同域共存：`visitorId` / `sessionId` / 去重锁使用同一套 storage key，不会各报一次。

迁移时把 `src/lib/pixel/bootstrap.ts` 的调用点换成 `bootstrap.js` 的同名函数即可：

| Checkout-v2 现有 | 本包 |
| --- | --- |
| `bootstrapCheckoutPixels()` | `bootstrapCheckoutPixels()` |
| `ensurePixelsInitialized()` | `ensurePixelsInitialized()` |
| `trackAddPaymentInfoOnce()` | `trackAddPaymentInfoOnce()` |
| `trackCheckoutPaymentPixels()` | `trackCheckoutPaymentPixels()` |
| `reportOrderPurchasePixels()` | `reportOrderPurchasePixels()` |

差异：

- **无 store 依赖**：`checkout` / `cart` / `shop` 的读取改为 `contextProvider` 或函数参数。
- **无 `$app/environment`**：统一用 `isBrowser()` 判断。
- **无 `import.meta.env`**：日志开关、签名密钥等走 `configurePixelSdk()`。
- **无 Svelte 类型**：纯 JS，平台 handle 均为 `any`。
- 事件函数新增可选参数 `checkoutId` / `pageType`，不传时从 `contextProvider` 兜底。

## 测试

```bash
npm test          # 等价于 node test/smoke.mjs
```

覆盖：规范化纯函数、integrations 解析（含双重编码）、平台闸门、`runPixel` 守卫、
去重语义（含 `begin_checkout` 兼容锁）、`buildPurchasePayloadFromOrderLike`、
以及所有入口在无 `window`（SSR）时静默返回。

注意：测试跑在 Node 里，**浏览器真实上报未覆盖** —— 12 个平台的第三方脚本加载、
NewsBreak 的 `pixelv2` 抓取、`sendBeacon` / `fetch` 劫持只能在浏览器验证。
接入时建议先在测试店铺用各平台 Pixel Helper 确认事件正常。

## 日志上报

`core/log.js` 批量上报到 `{statsApiBase}/api/statistics/pixels/log`：
队列满 12 条或 600ms 后冲刷，`pagehide` / `visibilitychange(hidden)` 时冲刷。
`enableLog: false` 时只做平台上报、不落日志。

`signSecret` 需通过 `configurePixelSdk({ signSecret })` 显式传入，否则日志请求不带签名头。

## 去重语义

- 非 purchase 事件：按 `sessionId` 去重（`claimPixelFire(event)`）。
- purchase：按 `checkoutId` 去重（`claimPixelFire('purchase', checkoutId)`）。
- `initiateCheckout` 同时认 `begin_checkout:{sessionId}`（主题店写入的锁）。
- localStorage key：`pixel_dedupe:{event}:{scopeId}`、`pixel_tracking_id`。
