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
Guest paper fills are simulated in the browser using fresh bid/ask, configurable
per-side commission, virtual margin and USD conversion when rates are available.
The separate browser replay account is driven only by revealed candles; stops
use conservative OHLC handling, with stop priority on ambiguous bars. Browser
live execution pauses during replay or when the page is closed. Signed-in users
can additionally use a separate persistent server account (see below). Neither
account submits real brokerage orders; sampled fills may differ from actual
market execution.

## Authenticated chart service

The public chart continues to work without the service. Authenticated cloud documents,
server price alerts and the shared virtual account require the separate Node 24 API.
The existing local paper/replay panel is independent and remains available to guests.
Do not place platform JWTs, the platform JWT secret, or service credentials in the
static build. The two chart service secrets must be independently generated 32-byte
base64url values, provisioned only on the two cooperating servers.

### Service configuration

On the chart host, configure the following in a protected environment (not in Git):

- `CHART_ORIGIN=https://chart.chartise.com`
- `CHART_TRADE_ORIGIN=https://app.chartise.com`
- `CHART_API_PORT=5210` (loopback only)
- `CHART_DB_PATH=/var/lib/chartise-charts/chartise.sqlite`
- `CHARTISE_SSO_ISSUER_SECRET` and `CHARTISE_SSO_CLIENT_SECRET` (distinct secret values; configure the same pair on the platform API)

Run `npm run test:public-server` with Node 24 before deployment. Start the server
with `npm run start:public-server` under a dedicated non-root service account with
write access only to its private data directory. Back up the SQLite database using
its online backup facility or a stopped service; do not copy only the main file
while WAL mode is active. Run one worker instance against the database. Do not
share the database with the platform or with multiple chart worker instances.

Add a location to the existing chart virtual host, without changing the platform
virtual host or its unrelated network services:

```nginx
location ^~ /api/chart/ {
    proxy_pass http://127.0.0.1:5210;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header Origin $http_origin;
    proxy_read_timeout 20s;
    client_max_body_size 1m;
    proxy_cache off;
}
```

The platform must provide `GET/POST /api/v1/chart-sso` using its canonical
session validator. GET authorizes the browser; it sends only the stable user and
session identifiers and an independent one-time completion proof to the chart
API through the protected backchannel. The callback requires both that proof and
the initiating chart browser cookie; the state alone cannot authorize a session.
Configure access logs to omit query strings on both SSO paths. POST is
server-only session revalidation. Both hosts must use HTTPS. Chart cookies are
host-only, Secure, HttpOnly and SameSite=Lax. Cloud writes validate the request
origin, authenticated account and document version. The bridge is first-party
SSO, not a general OAuth or OpenID Connect provider.

### Operational behavior

- Keep the chart API's database, secret configuration and backups independent of
  the trading platform. The chart service does not query the platform database.
- Alerts are one-time sampled above/below/cross conditions. Events persist in
  the chart inbox; no email, push or Telegram messages are sent by this service.
- Server paper trading uses fresh bid/ask and explicit currency conversion;
  order execution is sampled, not tick-accurate or broker execution. Active
  server orders continue when the browser is closed, including while a separate
  local replay is open. Missing or stale quotes never execute orders.
- The service polls with a bounded 96-request/minute budget and at most 24
  distinct simultaneously monitored market/FX symbols across alerts and virtual
  positions. Capacity is explicitly rejected. Scale the feed and worker topology
  before increasing these limits.
- Cloud documents use per-document optimistic revisions. A conflict requires
  manual resolution; the browser can export its unsaved draft before reloading.
- Without the linked platform route and configured secrets, the guest chart is
  still usable, but account features must be treated as unavailable.

Before enabling authenticated features, test actual cross-domain sign-in from an
existing and a new platform session, two-account data isolation, a revoked
platform session, browser logout, cloud conflict, worker restart with an active
alert/order, and fresh real-market quotes. No production deployment is implied
by a passing local test.
