# Chartise Public Charts (`chart.chartise.com`) — Embed & Deployment Guide

## 1. Standalone Build (from `MehdiSabourii/chartise-charts`)
```bash
npm ci
npm run build:public
```
Output directory: `dist-public/` (static SPA bundle built directly from the Vela `v0.11.2` fork).

## 2. Ready-to-Insert Embed Code for Main Site (`chartise.com/chart`)
Paste this responsive embed into `chartise.com/chart` (works with both standalone HTML/WordPress or React/Next.js):

```html
<section aria-label="چارت تحلیلی چارتایز" style="width:100%;max-width:1440px;margin:0 auto;">
  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px;flex-wrap:wrap;">
    <h2 style="margin:0;font-size:18px;font-weight:700;color:#f8fafc;">
      چارت تحلیلی زنده چارتایز (طلا، فارکس و شاخص‌ها)
    </h2>
    <a
      href="https://chart.chartise.com/?symbol=XAUUSD&tf=15m"
      target="_blank"
      rel="noopener noreferrer"
      style="display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:10px;background:#0781FE;color:#fff;font-size:13px;font-weight:700;text-decoration:none;"
    >
      باز کردن تمام‌صفحه ↗
    </a>
  </div>

  <div style="position:relative;width:100%;height:clamp(460px,74vh,780px);border-radius:16px;overflow:hidden;border:1px solid rgba(255,255,255,0.1);background:#080b11;">
    <iframe
      src="https://chart.chartise.com/?symbol=XAUUSD&tf=15m&embed=1"
      title="چارت تحلیلی رایگان چارتایز"
      loading="lazy"
      allow="clipboard-write; fullscreen"
      style="width:100%;height:100%;border:0;display:block;"
    ></iframe>
  </div>
</section>
```

## 3. Direct Link Format (for Abbasi Channel & Trading Panel)
- Gold 15m: `https://chart.chartise.com/?symbol=XAUUSD&tf=15m`
- EUR/USD 1h: `https://chart.chartise.com/?symbol=EURUSD&tf=1h`
- Explicit URL parameters (`symbol`, `tf`) always override the visitor's last saved symbol/timeframe while keeping their local drawings per symbol intact.

## 4. Nginx / Reverse Proxy Headers for `chart.chartise.com`
Serve `dist-public/` over HTTPS on `chart.chartise.com` with:
```nginx
add_header Content-Security-Policy "frame-ancestors 'self' https://chartise.com https://www.chartise.com https://app.chartise.com;" always;
add_header X-Content-Type-Options "nosniff" always;
```
(Do NOT set `X-Frame-Options: DENY` or `SAMEORIGIN`, otherwise `chartise.com/chart` cannot embed the chart.)

## 5. PineTS and corresponding source (release gate)
The standalone app uses the pinned `@luxalgo/vela-pinets@0.3.6` and
`pinets@0.13.1` under AGPL-3.0-only. The upstream Vela core retains its
Apache-2.0 notices. The editor loads PineTS only on demand; permit Blob web
workers in the production CSP (`worker-src 'self' blob:`).

Before publishing a new release, run `npm run build:public` from the exact clean
Git checkout used for the build. It invokes `npm run public:source` automatically.
This exports the app and core source and build files to
`dist-public/licenses/chartise-public-source.tar.gz`. Verify and publish the
corresponding upstream dependency source revisions as well, and confirm the
published archive is reachable from the footer. Do not deploy the combined
app until this source availability requirement is satisfied.

## 6. Simulation limitations
Paper fills are simulated in the browser, with bid/ask for live entries/exits,
a configurable per-side commission (basis points), and P/L in each symbol's
quote units. No real brokerage, margin account or currency conversion is provided.
The replay account is separate and session-only; only revealed candles drive
its fills. Stops use conservative OHLC handling, with stop priority on ambiguous
bars. Live paper execution is paused during replay or when the page is closed.
