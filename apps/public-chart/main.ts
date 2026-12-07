import { VelaWorkspace } from '../../src/workspace';
import type { WidgetStorage } from '../../src/widget';
import {
  ChartisePublicProvider,
  FeedStatusSnapshot,
  PUBLIC_TIMEFRAMES,
  parseChartiseTimeframe,
  toChartiseTimeframe,
  toVelaTimeframe
} from './chartiseProvider';
import { createChartiseGuestStorage } from './storage';
import { registerChartiseFaLocale } from './faLocale';

const PERSIST_KEY = 'chartise-public-v1';
const PRODUCTION_API_BASE = 'https://app.chartise.com';

function getApiBase(): string {
  const isLocalDev =
    Boolean((import.meta as any).env?.DEV) ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';

  if (isLocalDev) {
    const params = new URLSearchParams(window.location.search);
    const override = params.get('apiBase');
    if (override && /^https?:\/\//i.test(override)) return override;
  }

  const envBase = (import.meta as any).env?.VITE_CHARTISE_API_BASE;
  if (envBase && /^https?:\/\//i.test(String(envBase))) return String(envBase);
  return PRODUCTION_API_BASE;
}

function encodeAnalysisPayload(json: string): string {
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeAnalysisPayload(hashValue: string): string | null {
  try {
    const b64 = hashValue.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const binary = atob(b64 + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(decoded);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.charts)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function createReadOnlySharedStorage(sharedJson: string): WidgetStorage {
  return {
    get: (key) => (key === PERSIST_KEY ? sharedJson : null),
    set: () => {
      // Read-only preview: student edits never overwrite mentor's snapshot or local storage
    },
    remove: () => {}
  };
}

function showNotice(
  message: string,
  actions: Array<{ label: string; onClick: () => void; primary?: boolean }> = []
) {
  const banner = document.getElementById('notice-banner');
  const textEl = document.getElementById('notice-text');
  const actionsEl = document.getElementById('notice-actions');
  if (!banner || !textEl || !actionsEl) return;

  textEl.textContent = message;
  actionsEl.innerHTML = '';

  for (const act of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = act.primary ? 'action-btn action-primary' : 'action-btn';
    btn.textContent = act.label;
    btn.addEventListener('click', act.onClick);
    actionsEl.appendChild(btn);
  }

  banner.style.display = 'flex';
}

function hideNotice() {
  const banner = document.getElementById('notice-banner');
  if (banner) banner.style.display = 'none';
}

function updateFeedBanner(snap: FeedStatusSnapshot) {
  const badge = document.getElementById('feed-badge');
  const meta = document.getElementById('feed-meta');
  if (badge) {
    badge.className = `feed-badge status-${snap.status}`;
    badge.textContent =
      snap.status === 'live'
        ? 'زنده'
        : snap.status === 'historical'
          ? 'تاریخی'
          : snap.status === 'delayed'
            ? 'با تأخیر'
            : snap.status === 'loading'
              ? 'در حال دریافت…'
              : 'بدون داده';
  }
  if (meta) {
    const timeText = snap.updatedAt
      ? new Date(snap.updatedAt).toLocaleTimeString('fa-IR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        })
      : '';
    meta.textContent = [snap.sourceLabel, timeText, snap.message].filter(Boolean).join(' • ');
  }
}

async function bootstrap() {
  registerChartiseFaLocale();

  const urlParams = new URLSearchParams(window.location.search);
  const explicitSymbol = urlParams.get('symbol');
  const rawExplicitTf = urlParams.get('tf') || urlParams.get('timeframe');
  const parsedExplicitTf = rawExplicitTf ? parseChartiseTimeframe(rawExplicitTf) : null;
  const isEmbed = urlParams.get('embed') === '1' || window.self !== window.top;

  const hashMatch = window.location.hash.match(/#analysis=([A-Za-z0-9_-]+)/);
  const sharedSnapshotJson = hashMatch?.[1] ? decodeAnalysisPayload(hashMatch[1]) : null;
  const isSharedPreview = Boolean(sharedSnapshotJson);

  const fullscreenBtn = document.getElementById('fullscreen-link-btn') as HTMLAnchorElement | null;
  if (fullscreenBtn && isEmbed) {
    fullscreenBtn.style.display = 'inline-flex';
  }

  const localGuestStorage = createChartiseGuestStorage();
  const activeStorage = sharedSnapshotJson
    ? createReadOnlySharedStorage(sharedSnapshotJson)
    : localGuestStorage;

  let getActiveSeries = (): { symbol: string; timeframe: string } | null => null;

  const provider = new ChartisePublicProvider({
    apiBase: getApiBase(),
    onStatus: (snap) => {
      const active = getActiveSeries();
      if (!active || (snap.symbol === active.symbol && snap.timeframe === active.timeframe)) {
        updateFeedBanner(snap);
      }
    }
  });

  await provider.loadCatalog();

  let initialSymbol = explicitSymbol ? provider.resolveAlias(explicitSymbol) : 'XAUUSD';
  let initialTimeframe = parsedExplicitTf ? toVelaTimeframe(parsedExplicitTf) : '15';

  if (rawExplicitTf && !parsedExplicitTf) {
    showNotice(
      `تایم‌فریم «${rawExplicitTf}» در فید عمومی پشتیبانی نمی‌شود. بازه‌های مجاز: ${PUBLIC_TIMEFRAMES.join('، ')}`,
      [{ label: 'بستن', onClick: hideNotice }]
    );
  }

  if (!isSharedPreview && !explicitSymbol && !parsedExplicitTf) {
    const savedRaw = localGuestStorage.get(PERSIST_KEY);
    if (savedRaw) {
      try {
        const parsed = JSON.parse(savedRaw);
        const firstChart = parsed?.charts?.[0] || parsed?.cells?.main || parsed;
        if (firstChart?.symbol) initialSymbol = provider.resolveAlias(String(firstChart.symbol));
        if (firstChart?.timeframe && parseChartiseTimeframe(String(firstChart.timeframe))) {
          initialTimeframe = toVelaTimeframe(String(firstChart.timeframe));
        }
      } catch {
        // Ignore malformed local state
      }
    }
  }

  const ws = new VelaWorkspace('#chart-root', {
    layout: '1',
    symbol: initialSymbol,
    timeframe: initialTimeframe,
    timeframes: ['1', '5', '15', '30', '60', '240', 'D'],
    live: true,
    theme: 'dark',
    locale: 'fa',
    direction: 'auto',
    autofocus: true,
    persist: PERSIST_KEY,
    storage: activeStorage,
    providers: {
      chartise: () => provider
    },
    drawingToolbar: true,
    bottombar: true,
    statusline: true,
    watermark: true
  });

  const getActiveCell = () => {
    try {
      return ws.active || ws.cells()[0];
    } catch {
      return ws.cells()[0];
    }
  };

  getActiveSeries = () => {
    const cell = getActiveCell();
    if (!cell) return null;
    return {
      symbol: provider.resolveAlias(cell.symbol || initialSymbol),
      timeframe: toChartiseTimeframe(cell.timeframe || initialTimeframe)
    };
  };

  if (!isSharedPreview && (explicitSymbol || parsedExplicitTf)) {
    const activeCellAtBoot = getActiveCell();
    if (activeCellAtBoot) {
      if (explicitSymbol) activeCellAtBoot.setSymbol(initialSymbol);
      if (parsedExplicitTf) activeCellAtBoot.setTimeframe(initialTimeframe);
    }
  }

  if (isSharedPreview && sharedSnapshotJson) {
    showNotice('نمای تحلیل اشتراک‌گذاری‌شده (فقط‌خواندنی — تغییرات شما روی لینک اصلی ذخیره نمی‌شود)', [
      {
        label: 'ذخیره در تحلیل‌های من',
        primary: true,
        onClick: () => {
          localGuestStorage.set(PERSIST_KEY, sharedSnapshotJson);
          window.location.href = `${window.location.origin}${window.location.pathname}`;
        }
      },
      {
        label: 'بازگشت به چارت خودم',
        onClick: () => {
          window.location.href = `${window.location.origin}${window.location.pathname}`;
        }
      }
    ]);
  }

  const buildMarketShareUrl = () => {
    const activeCell = getActiveCell();
    const currentSym = provider.resolveAlias(activeCell?.symbol || initialSymbol);
    const currentTf = toChartiseTimeframe(activeCell?.timeframe || initialTimeframe);
    return `${window.location.origin}${window.location.pathname}?symbol=${encodeURIComponent(currentSym)}&tf=${encodeURIComponent(currentTf)}`;
  };

  if (fullscreenBtn && isEmbed) {
    fullscreenBtn.href = buildMarketShareUrl();
  }

  const copyBtn = document.getElementById('copy-link-btn') as HTMLButtonElement | null;
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const shareUrl = buildMarketShareUrl();
      try {
        await navigator.clipboard.writeText(shareUrl);
        copyBtn.textContent = 'کپی شد ✓';
        setTimeout(() => {
          copyBtn.textContent = 'کپی لینک بازار';
        }, 1800);
      } catch {
        window.prompt('لینک مستقیم بازار:', shareUrl);
      }
    });
  }

  const shareAnalysisBtn = document.getElementById('share-analysis-btn') as HTMLButtonElement | null;
  if (shareAnalysisBtn) {
    shareAnalysisBtn.addEventListener('click', async () => {
      const snapshotJson =
        (isSharedPreview ? sharedSnapshotJson : localGuestStorage.get(PERSIST_KEY)) ||
        JSON.stringify({
          version: 1,
          layout: '1',
          charts: [
            {
              id: 'c1',
              symbol: getActiveCell()?.symbol || initialSymbol,
              timeframe: getActiveCell()?.timeframe || initialTimeframe
            }
          ]
        });
      const encoded = encodeAnalysisPayload(String(snapshotJson));
      const analysisUrl = `${buildMarketShareUrl()}#analysis=${encoded}`;
      try {
        await navigator.clipboard.writeText(analysisUrl);
        shareAnalysisBtn.textContent = 'لینک تحلیل کپی شد ✓';
        setTimeout(() => {
          shareAnalysisBtn.textContent = 'اشتراک‌گذاری تحلیل';
        }, 2000);
      } catch {
        window.prompt('لینک اشتراک‌گذاری تحلیل:', analysisUrl);
      }
    });
  }

  const syncActiveCellContext = () => {
    if (fullscreenBtn && isEmbed) {
      fullscreenBtn.href = buildMarketShareUrl();
    }
    const active = getActiveSeries();
    if (active) {
      const cachedStatus = provider.getStatus(active.symbol, active.timeframe);
      if (cachedStatus) {
        updateFeedBanner(cachedStatus);
      }
    }
  };

  for (const cell of ws.cells()) {
    cell.chart.on('market:changed', syncActiveCellContext);
  }
  ws.on('cell:created', ({ id }) => {
    ws.cell(id)?.chart.on('market:changed', syncActiveCellContext);
  });
  ws.on('cell:active', syncActiveCellContext);
}

void bootstrap();
