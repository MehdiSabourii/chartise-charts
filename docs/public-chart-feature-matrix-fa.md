# ماتریس وضعیت و مستندات چارت عمومی Chartise (`apps/public-chart`)

این سند نتیجهٔ ممیزی، پیاده‌سازی و راستی‌آزمایی چارت عمومی مستقل Chartise مبتنی بر هستهٔ Vela (`v0.11.2`, Apache-2.0) را مستند می‌کند. تمام تغییرات این مأموریت صرفاً در مخزن `MehdiSabourii/chartise-charts` (شاخهٔ `feat/public-chart-completion`) انجام شده است و هیچ تغییری در چارت داخل پلتفرم (`MehdiSabourii/trade`)، ژورنال، منتورشیپ یا Nox اعمال نشده است.

---

## ۱. وضعیت نهایی درخواست‌های کارفرما

| # | درخواست کارفرما | وضعیت | شاهد / فایل‌ها |
|---|---|---|---|
| 1 | فهرست نمادها و شاخص‌ها کامل و قابل جست‌وجو باشد | `DONE` | کاتالوگ واقعی ۱۰۲۸ نماد از `/api/v1/public/market-data/symbols`؛ اصلاح `TAB_TYPES` در `src/widget/symbol-picker.ts` و `src/widget/compare-picker.ts` برای پوشش `stocks`, `metals`, `commodities`, `indices`, `forex`, `crypto` |
| 2 | Symbol Search کار کند (جست‌وجو، نتیجه، انتخاب، بارگذاری، خطای نماد ناموجود) | `DONE` | `src/widget/symbol-picker.ts`, `apps/public-chart/chartiseProvider.ts` (افزودن aliasها به `description`، اتصال به `resolveAlias` و `getBars`، نمایش خطای `No symbols match` / `PUBLIC_SYMBOL_NOT_SUPPORTED`) |
| 3 | Market Watch کامل و کاربردی باشد | `DONE` | `apps/public-chart/extensions.ts` (حذف سقف ۲۰تایی تا ۲۰۰ نماد، فیلتر کلاس دارایی، جست‌وجو در کل کاتالوگ، دریافت قیمت از `/quote` با fallback به آخرین کندل واقعی `/bars` و برچسب `Bar`/`Live`/`No data`، polling محدود و لغو با `AbortController`) |
| 4 | تایم‌فریم‌های متداول کامل باشند (فقط در صورت ارائه داده صحیح) | `DONE` | `apps/public-chart/ohlcvAggregation.ts` و `apps/public-chart/chartiseProvider.ts`: پشتیبانی مستقیم از `1m, 5m, 15m, 30m, 1h, 4h, 1D` و تجمیع قطعی و بدون lookahead از کندل پایه واقعی برای `3m` (از `1m`)، `2h` (از `1h`)، `1W` (از `1D` دوشنبه UTC) و `1M` (از `1D` اول ماه UTC) |
| 5 | Compare چندنمادی کار کند و مقیاس مقایسه درست باشد | `DONE` | `src/core/native-indicators/compare/CompareIndicator.ts`, `src/widget/compare-picker.ts` (اصلاح دسته‌بندی `stocks`/`commodities`/`metals`، حالت‌های `Same % scale`, `New price scale`, `New pane`) |
| 6 | حالت مقیاس قیمت Linear، Logarithmic و Percentage روشن، قابل انتخاب و ماندگار باشد | `DONE` | `apps/public-chart/main.ts`, `apps/public-chart/index.html` (دکمهٔ تعاملی `#chartise-scale-mode` در فوتر با برچسب واضح `Linear`/`Logarithmic`/`Percentage`، جلوگیری از لگاریتمی روی قیمت `<= 0`، ذخیره در `rendererConfig` و لینک اشتراک) |
| 7 | قابلیت Replay چارت عمومی کامل و قابل اتکا باشد | `DONE` | `apps/public-chart/extensions.ts` (`chartise-trade-replay` مبتنی بر `ctx.chart.replay`: تاریخ انتخابی، `Jump to Start`, `-24h`, `-7d`, `Jump to End`, `Step`, `Play/Pause`, `Stop`, سرعت `0.5×..4×` ماندگار، فقط کندل‌به‌کندل بدون افشای آینده) |
| 8 | Paper Trading چارت عمومی کامل و صریحاً شبیه‌سازی‌شده باشد | `DONE` | `apps/public-chart/extensions.ts` (`chartise-paper-trading`: موجودی اولیه `$10,000`، Balance/Equity/Realized/Unrealized P&L، سفارش‌های Market/Limit/Stop، ویرایش SL/TP، بستن/لغو، دکمه Reset، precision نماد، بدون fill در نبود قیمت و برچسب صریح شبیه‌سازی محلی) |
| 9 | بکتست چارت عمومی مستقل از Replay و Paper باشد | `DONE` | `apps/public-chart/backtestEngine.ts`, `apps/public-chart/backtest.ts` (موتور قطعی و بدون lookahead با ۳ استراتژی `EMA Crossover`, `RSI Mean Reversion`, `Bollinger Breakout`، کارمزد/اسلیپیج، warm-up، گزارش معیارها با `N/A` برای مقادیر تعریف‌نشده و نمایش مارکرها روی چارت بدون تداخل با Paper/Journal) |
| 10 | اندیکاتورهای داخلی و ابزارهای اصلی Vela در UI قابل دسترس باشند | `DONE` | `VelaWorkspace` در `apps/public-chart/main.ts` (`drawingToolbar: true`, اندیکاتورهای بومی Vela، درخت اشیا، چندچارت، تنظیمات) |
| 11 | اندیکاتور سفارشی / Pine Script بررسی و با رعایت مجوز تکمیل شود | `BLOCKED_EXTERNAL` | `apps/public-chart/scriptingSeam.ts`: اتصال رسمی به پورت `ScriptingEngine` بدون افزودن وابستگی AGPL-3.0 (`pinets`). فعال‌سازی نیازمند تصمیم حقوقی/تجاری مالک دربارهٔ `@luxalgo/vela-pinets` است. |
| 12 | لوگوی Chartise پایین چارت درست و خوانا باشد | `DONE` | `apps/public-chart/index.html` و `apps/public-chart/styles.css` (`logo-white.png` در فوتر بدون هم‌پوشانی) |
| 13 | نوار برند و کنترل‌ها هماهنگ و Share/Copy در نوار اصلی Vela باشد | `DONE` | `apps/public-chart/main.ts` (`registerWidgetAction` در `topbar` با پشتیبانی موبایل برای زبان، کپی لینک نماد، اشتراک تحلیل و تمام‌صفحه) |
| 14 | مقایسه مستند با TradingView Basic رایگان | `DONE` | بخش ۳ همین سند |
| 15 | ارتفاع چارت منتورشیپ و خاموش‌کردن انیمیشن Nox | `OUT_OF_SCOPE` | مربوط به چارت داخل پلتفرم است و عمداً در این مأموریت تغییر داده نشد. |

---

## ۲. قابلیت‌های Vela Core در برابر قابلیت‌های محصولی Chartise

- **هستهٔ Vela (`src/core`, `src/workspace`, `src/widget`, `src/renderers/native`)**:
  - رندر بومی Canvas با زوم/پن نرم، ۳ نوع مقیاس (`price`, `percent`, `indexed`) و `logScale`.
  - اندیکاتورهای داخلی (میانگین‌های متحرک، نوسانگرها، باندها، مقایسه چندنمادی `CompareIndicator`).
  - ۳۰+ ابزار ترسیم تعاملی، گروه ترسیم، ذخیرهٔ محلی وضعیت چارت و چیدمان چندنموداری (`VelaWorkspace`).
  - کنترلر ریپلی کندل‌به‌کندل (`WorkspaceReplay` / `chart.replay`) و لایهٔ مارکرهای تایم‌لاین (`chart.marks`).
  - پورت `ScriptingEngine` بدون موتور داخلی (برای حفظ مجوز Apache-2.0).
- **لایهٔ محصولی Chartise (`apps/public-chart/`)**:
  - `chartiseProvider.ts` و `ohlcvAggregation.ts`: اتصال به API عمومی Chartise، نگاشت aliasها، تجمیع کندل‌های `3m/2h/1W/1M`، و fallback قیمت مرجع از آخرین کندل در زمان نبود `/quote`.
  - `extensions.ts`: پنل‌های **Market Watch**، **Trade Replay** و **Paper Trading** با فارسی‌سازی RTL/LTR (`faLocale.ts`).
  - `backtestEngine.ts` و `backtest.ts`: پنل مستقل **Backtest** با موتور قطعی و دفتر معاملات.
  - `scriptingSeam.ts`: seam استاندارد `ScriptingEngine` آمادهٔ اتصال موتور مجاز.

---

## ۳. مقایسه با TradingView Basic (رایگان)

بررسی‌شده بر اساس مشخصات رسمی پلن TradingView Basic رایگان:

| قابلیت | TradingView Basic (رایگان) | چارت عمومی Chartise | وضعیت / توضیح |
|---|---|---|---|
| چارت در هر تب / چیدمان | ۱ چارت | چندچارت (`VelaWorkspace` تا چند پنل) | برتر در چارت عمومی Chartise |
| سقف اندیکاتور روی چارت | ۲ اندیکاتور | نامحدود (اندیکاتورهای داخلی Vela) | برتر برای اندیکاتورهای داخلی |
| ابزارهای ترسیم | محدود (حدود ۳۰ ابزار) | ۳۰+ ابزار ترسیم بومی + گروه ترسیم | `DONE` |
| Market Watch | ۱ لیست (حداکثر ۳۰ نماد) | ۱ لیست محلی تا ۲۰۰ نماد با فیلتر کلاس دارایی | برتر از سقف ۳۰تایی |
| تایم‌فریم‌ها | ۱m تا ۱M | `1m, 3m, 5m, 15m, 30m, 1h, 2h, 4h, 1D, 1W, 1M` | `DONE` (۴ بازه با تجمیع واقعی) |
| Compare چندنمادی | فعال | فعال (`Same % scale`, `New price scale`, `New pane`) | `DONE` |
| Bar Replay | فقط روزانه / هفتگی / ماهانه (Intraday پولی) | روزانه و Intraday روی تاریخچهٔ بارگذاری‌شده | برتر از Basic در Intraday |
| Paper Trading | شبیه‌سازی داخلی | شبیه‌سازی محلی مرورگر (Market/Limit/Stop, SL/TP) | `DONE` (ذخیرهٔ محلی) |
| Backtest استراتژی | نیازمند Pine / محدودیت پلن | موتور مستقل داخلی با ۳ استراتژی و گزارش کامل | `DONE` (بدون Pine دلخواه) |
| هشدار قیمت (Alerts) | ۳ هشدار فعال | در نسخهٔ عمومی بدون حساب کاربری غیرفعال | `OUT_OF_SCOPE` (نیازمند بک‌اند کاربر) |
| Pine Script دلخواه | فعال | غیرفعال تا تعیین تکلیف مجوز `AGPL-3.0` | `BLOCKED_EXTERNAL` |
| تبلیغات | دارای تبلیغات نمایشی | بدون تبلیغات | برتر |

---

## ۴. منبع داده، پوشش و محدودیت‌های واقعی

- **کاتالوگ نمادها (`/api/v1/public/market-data/symbols`)**: در بررسی زنده ۱۰۲۸ نماد برگردانده شد (`stocks: 615`, `forex: 303`, `metals: 53`, `crypto: 25`, `indices: 21`, `commodities: 11`)، از جمله `DXY`, `NAS100`, `XAUUSD`, `BTCUSD`, `AAPL`, `WTI`.
- **وضعیت `/quote` در برابر `/bars`**: در بررسی زنده، `/api/v1/public/market-data/quote` برای نمادهای تست‌شده خطای `404 QUOTE_UNAVAILABLE` برمی‌گرداند، در حالی که `/bars` دادهٔ واقعی (`dukascopy`, وضعیت `LIVE` یا `STALE`) ارائه می‌دهد. به همین دلیل در `ChartisePublicProvider.getReferenceQuote`، در صورت خطای `/quote`، قیمت مرجع از آخرین کندل واقعی `/bars` خوانده می‌شود و در UI با برچسب `Bar` از `Live` متمایز می‌گردد.
- **تایم‌فریم‌ها**: سرور عمومی `1m, 5m, 15m, 30m, 1h, 4h, 1D` را مستقیماً سرو می‌کند. تایم‌فریم‌های `3m`, `2h`, `1W`, `1M` در کلاینت از کندل‌های پایهٔ واقعی (`1m`, `1h`, `1D`) با مرزبندی استاندارد UTC تجمیع می‌شوند.

---

## ۵. جدایی مفهومی Replay، Paper Trading و Backtest

1. **Trade Replay (`chartise-trade-replay`)**: صرفاً مرور تاریخی کندل‌به‌کندل روی نمودار است؛ هیچ سفارشی ثبت نمی‌کند و هیچ دادهٔ آینده‌ای را نشان نمی‌دهد.
2. **Paper Trading (`chartise-paper-trading`)**: شبیه‌ساز محلی سفارش‌های Market/Limit/Stop روی قیمت فعلی/مرجع است؛ در `localStorage` مرورگر نگهداری می‌شود و به ژورنال واقعی یا بک‌اند ارسال نمی‌شود.
3. **Backtest (`chartise-backtest`)**: موتور آزمایش تاریخی مستقل است که روی آرایهٔ کندل‌های واقعی اجرا می‌شود (سیگنال روی بسته شدن کندل `i`، اجرا روی باز شدن کندل `i+1`) و خروجی آن با Paper Trading و حساب واقعی ترکیب نمی‌شود.

---

## ۶. تصمیم و وضعیت مجوز Pine Script

- پکیج رسمی `@luxalgo/vela-pinets` به `pinets` با مجوز **AGPL-3.0** وابسته است، در حالی که `chartise-charts` با مجوز **Apache-2.0** منتشر می‌شود و قانون lint این مخزن وارد کردن `pinets` را مسدود کرده است.
- بدون دریافت تأیید حقوقی/تجاری کارفرما برای پذیرش الزامات AGPL-3.0 (یا خرید/ساخت موتور سازگار با Apache-2.0/MIT)، کد AGPL وارد چارت عمومی نشده و گزینهٔ آمادهٔ Pine در UI نمایش داده نمی‌شود.
- زیرساخت فنی از طریق `apps/public-chart/scriptingSeam.ts` روی پورت رسمی `ScriptingEngine` آماده است.

---

## ۷. فایل‌های تغییرکرده، Gateها و بررسی مرورگر

- **مخزن و شاخه**: `MehdiSabourii/chartise-charts` — شاخهٔ `feat/public-chart-completion` (مبتنی بر `origin/main` `f88f6e9`). مخزن `MehdiSabourii/trade` بدون تغییر باقی ماند.
- **فایل‌های اصلی تغییریافته/افزوده‌شده**:
  - `src/widget/symbol-picker.ts`, `src/widget/compare-picker.ts`
  - `apps/public-chart/ohlcvAggregation.ts` (جدید)
  - `apps/public-chart/backtestEngine.ts` (جدید)
  - `apps/public-chart/backtest.ts` (جدید)
  - `apps/public-chart/scriptingSeam.ts` (جدید)
  - `apps/public-chart/chartiseProvider.ts`, `apps/public-chart/extensions.ts`, `apps/public-chart/main.ts`, `apps/public-chart/index.html`, `apps/public-chart/styles.css`, `apps/public-chart/faLocale.ts`
  - `src/locales/en.json`, `src/locales/catalog.d.ts`
  - `test/public-chart-provider.test.ts`, `test/public-chart-backtest.test.ts`
- **نتایج Gateها**:
  - `npm run i18n:check`: PASS (`2679` کلید انگلیسی همگام با `en.json` و `catalog.d.ts`)
  - `npm run typecheck`: PASS (`0` خطا)
  - `npm run lint`: PASS (`eslint .` + `stylelint` بدون خطای جدید)
  - `npm run build` و `npm run build:public`: PASS (`dist-public/` تولید شد)
  - `npx vitest run test/public-chart-provider.test.ts test/public-chart-backtest.test.ts test/i18n-catalog.test.ts test/every-label-translates.test.ts`: PASS (`4` فایل، `22` تست)
- **نتایج تست مرورگر (Chrome واقعی با Playwright)**:
  - نسخهٔ زنده (`https://chart.chartise.com`): جست‌وجوی `DXY` نتیجه نشان داد و انتخاب آن وضعیت `Delayed` بارگذاری کرد.
  - نسخهٔ لوکال (`http://localhost:5195`): لوگوی فوتر (`1200px` طبیعی، بدون هم‌پوشانی با چارت)، تب `Stocks` (`100` ردیف صفحه‌بندی‌شده از `615` نماد)، تب `Commodities` (`64` نماد شامل فلزات و کالاها)، جست‌وجوی نامعتبر `INVALIDXYZ` (`0` نتیجه)، تغییر به `NAS100`، چرخش مقیاس `Linear → Logarithmic → Percentage` و ماندگاری پس از رفرش، Market Watch (`6` نماد پیش‌فرض)، Replay (`-24h` و `92 bars left`)، Paper Trading (ثبت سفارش Market Long با fallback قیمت کندل)، Backtest (`6` معیار خروجی)، حالت فارسی RTL (`dir="rtl"`) و موبایل (`390×844` بدون اسکرول افقی) همگی تأیید شدند.
