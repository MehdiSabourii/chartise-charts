# Chartise Public Charts (`charts.chartise.com`) — Embed & Deployment Guide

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
      href="https://charts.chartise.com/?symbol=XAUUSD&tf=15m"
      target="_blank"
      rel="noopener noreferrer"
      style="display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:10px;background:#0781FE;color:#fff;font-size:13px;font-weight:700;text-decoration:none;"
    >
      باز کردن تمام‌صفحه ↗
    </a>
  </div>

  <div style="position:relative;width:100%;height:clamp(460px,74vh,780px);border-radius:16px;overflow:hidden;border:1px solid rgba(255,255,255,0.1);background:#080b11;">
    <iframe
      src="https://charts.chartise.com/?symbol=XAUUSD&tf=15m&embed=1"
      title="چارت تحلیلی رایگان چارتایز"
      loading="lazy"
      allow="clipboard-write; fullscreen"
      style="width:100%;height:100%;border:0;display:block;"
    ></iframe>
  </div>
</section>
```

## 3. Direct Link Format (for Abbasi Channel & Trading Panel)
- Gold 15m: `https://charts.chartise.com/?symbol=XAUUSD&tf=15m`
- EUR/USD 1h: `https://charts.chartise.com/?symbol=EURUSD&tf=1h`
- Explicit URL parameters (`symbol`, `tf`) always override the visitor's last saved symbol/timeframe while keeping their local drawings per symbol intact.

## 4. Nginx / Reverse Proxy Headers for `charts.chartise.com`
Serve `dist-public/` over HTTPS on `charts.chartise.com` with:
```nginx
add_header Content-Security-Policy "frame-ancestors 'self' https://chartise.com https://www.chartise.com https://app.chartise.com;" always;
add_header X-Content-Type-Options "nosniff" always;
```
(Do NOT set `X-Frame-Options: DENY` or `SAMEORIGIN`, otherwise `chartise.com/chart` cannot embed the chart.)
