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
const LANG_KEY = 'chartise-charts:lang';
const PRODUCTION_API_BASE = 'https://app.chartise.com';

type UiLocale = 'en' | 'fa';

const UI_STRINGS: Record<
  UiLocale,
  {
    copyLink: string;
    copied: string;
    shareAnalysis: string;
    shareCopied: string;
    fullscreen: string;
    persistenceNote: string;
    toggleBtn: string;
    statusLive: string;
    statusHistorical: string;
    statusDelayed: string;
    statusLoading: string;
    statusUnavailable: string;
    sharedNotice: string;
    saveShared: string;
    backToMine: string;
    dismiss: string;
    unsupportedTf: (tf: string) => string;
  }
> = {
  en: {
    copyLink: 'Copy Link',
    copied: 'Copied ✓',
    shareAnalysis: 'Share Analysis',
    shareCopied: 'Analysis Copied ✓',
    fullscreen: 'Fullscreen',
    persistenceNote: 'Local browser persistence enabled',
    toggleBtn: 'FA',
    statusLive: 'Live',
    statusHistorical: 'Historical',
    statusDelayed: 'Delayed',
    statusLoading: 'Loading…',
    statusUnavailable: 'No Data',
    sharedNotice: 'Shared analysis preview (read-only — your edits will not affect the original link)',
    saveShared: 'Save to My Charts',
    backToMine: 'Back to My Chart',
    dismiss: 'Dismiss',
    unsupportedTf: (tf: string) =>
      `Timeframe "${tf}" is not supported on the public feed. Available: ${PUBLIC_TIMEFRAMES.join(', ')}`
  },
  fa: {
    copyLink: 'کپی لینک بازار',
    copied: 'کپی شد ✓',
    shareAnalysis: 'اشتراک‌گذاری تحلیل',
    shareCopied: 'لینک تحلیل کپی شد ✓',
    fullscreen: 'باز کردن تمام‌صفحه',
    persistenceNote: 'ذخیره محلی تحلیل در مرورگر فعال است',
    toggleBtn: 'EN',
    statusLive: 'زنده',
    statusHistorical: 'تاریخی',
    statusDelayed: 'با تأخیر',
    statusLoading: 'در حال دریافت…',
    statusUnavailable: 'بدون داده',
    sharedNotice: 'نمای تحلیل اشتراک‌گذاری‌شده (فقط‌خواندنی — تغییرات شما روی لینک اصلی ذخیره نمی‌شود)',
    saveShared: 'ذخیره در تحلیل‌های من',
    backToMine: 'بازگشت به چارت خودم',
    dismiss: 'بستن',
    unsupportedTf: (tf: string) =>
      `تایم‌فریم «${tf}» در فید عمومی پشتیبانی نمی‌شود. بازه‌های مجاز: ${PUBLIC_TIMEFRAMES.join('، ')}`
  }
};

function resolveInitialLocale(urlParams: URLSearchParams): UiLocale {
  const paramLang = urlParams.get('lang')?.toLowerCase();
  if (paramLang === 'fa' || paramLang === 'en') return paramLang;
  try {
    const saved = window.localStorage.getItem(LANG_KEY);
    if (saved === 'fa' || saved === 'en') return saved;
  } catch {
    // ignore storage errors
  }
  return 'en';
}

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
    set: () => {},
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

function updateFeedBanner(snap: FeedStatusSnapshot, locale: UiLocale) {
  const t = UI_STRINGS[locale];
  const badge = document.getElementById('feed-badge');
  const meta = document.getElementById('feed-meta');
  if (badge) {
    badge.className = `feed-badge status-${snap.status}`;
    badge.textContent =
      snap.status === 'live'
        ? t.statusLive
        : snap.status === 'historical'
          ? t.statusHistorical
          : snap.status === 'delayed'
            ? t.statusDelayed
            : snap.status === 'loading'
              ? t.statusLoading
              : t.statusUnavailable;
  }
  if (meta) {
    const timeText = snap.updatedAt
      ? new Date(snap.updatedAt).toLocaleTimeString(locale === 'fa' ? 'fa-IR' : 'en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        })
      : '';
    meta.textContent =
      snap.status === 'unavailable' || snap.status === 'error'
        ? [timeText, snap.message].filter(Boolean).join(' • ')
        : timeText;
  }
}

function applyShellLanguage(locale: UiLocale) {
  const t = UI_STRINGS[locale];
  document.documentElement.lang = locale;
  document.documentElement.dir = locale === 'fa' ? 'rtl' : 'ltr';

  const langBtn = document.getElementById('lang-toggle-btn');
  const copyBtn = document.getElementById('copy-link-btn');
  const shareBtn = document.getElementById('share-analysis-btn');
  const fsBtn = document.getElementById('fullscreen-link-btn');
  const noteEl = document.getElementById('attribution-note');

  if (langBtn) langBtn.textContent = t.toggleBtn;
  if (copyBtn) copyBtn.textContent = t.copyLink;
  if (shareBtn) shareBtn.textContent = t.shareAnalysis;
  if (fsBtn) fsBtn.textContent = t.fullscreen;
  if (noteEl) noteEl.textContent = t.persistenceNote;
}

async function bootstrap() {
  registerChartiseFaLocale();

  const urlParams = new URLSearchParams(window.location.search);
  let currentLocale: UiLocale = resolveInitialLocale(urlParams);
  applyShellLanguage(currentLocale);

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
  let lastStatusSnap: FeedStatusSnapshot | null = null;

  const provider = new ChartisePublicProvider({
    apiBase: getApiBase(),
    onStatus: (snap) => {
      const active = getActiveSeries();
      if (!active || (snap.symbol === active.symbol && snap.timeframe === active.timeframe)) {
        lastStatusSnap = snap;
        updateFeedBanner(snap, currentLocale);
      }
    }
  });

  await provider.loadCatalog();

  let initialSymbol = explicitSymbol ? provider.resolveAlias(explicitSymbol) : 'XAUUSD';
  let initialTimeframe = parsedExplicitTf ? toVelaTimeframe(parsedExplicitTf) : '15';

  if (rawExplicitTf && !parsedExplicitTf) {
    showNotice(UI_STRINGS[currentLocale].unsupportedTf(rawExplicitTf), [
      { label: UI_STRINGS[currentLocale].dismiss, onClick: hideNotice }
    ]);
  }

  if (!isSharedPreview) {
    const savedRaw = localGuestStorage.get(PERSIST_KEY);
    if (savedRaw) {
      try {
        const parsed = JSON.parse(savedRaw);
        let upgraded = false;
        const cellsToUpgrade: any[] = [];
        if (Array.isArray(parsed?.charts)) cellsToUpgrade.push(...parsed.charts);
        if (parsed?.cells && typeof parsed.cells === 'object') {
          cellsToUpgrade.push(...Object.values(parsed.cells));
        }
        for (const cell of cellsToUpgrade) {
          if (cell && typeof cell === 'object' && (!cell.bars || Number(cell.bars) < 50000)) {
            cell.bars = 50000;
            upgraded = true;
          }
        }
        if (upgraded) {
          localGuestStorage.set(PERSIST_KEY, JSON.stringify(parsed));
        }
        if (!explicitSymbol && !parsedExplicitTf) {
          const firstChart = parsed?.charts?.[0] || parsed?.cells?.main || parsed;
          if (firstChart?.symbol) initialSymbol = provider.resolveAlias(String(firstChart.symbol));
          if (firstChart?.timeframe && parseChartiseTimeframe(String(firstChart.timeframe))) {
            initialTimeframe = toVelaTimeframe(String(firstChart.timeframe));
          }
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
    bars: 50000,
    timeframes: ['1', '5', '15', '30', '60', '240', 'D'],
    live: true,
    theme: 'dark',
    locale: currentLocale,
    direction: currentLocale === 'fa' ? 'auto' : 'ltr',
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
    const t = UI_STRINGS[currentLocale];
    showNotice(t.sharedNotice, [
      {
        label: t.saveShared,
        primary: true,
        onClick: () => {
          localGuestStorage.set(PERSIST_KEY, sharedSnapshotJson);
          window.location.href = `${window.location.origin}${window.location.pathname}`;
        }
      },
      {
        label: t.backToMine,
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

  const langToggleBtn = document.getElementById('lang-toggle-btn') as HTMLButtonElement | null;
  if (langToggleBtn) {
    langToggleBtn.addEventListener('click', () => {
      currentLocale = currentLocale === 'en' ? 'fa' : 'en';
      try {
        window.localStorage.setItem(LANG_KEY, currentLocale);
      } catch {
        // ignore storage errors
      }
      applyShellLanguage(currentLocale);
      ws.setLocale({
        locale: currentLocale,
        direction: currentLocale === 'fa' ? 'auto' : 'ltr'
      });
      if (lastStatusSnap) {
        updateFeedBanner(lastStatusSnap, currentLocale);
      }
    });
  }

  const copyBtn = document.getElementById('copy-link-btn') as HTMLButtonElement | null;
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const shareUrl = buildMarketShareUrl();
      const t = UI_STRINGS[currentLocale];
      try {
        await navigator.clipboard.writeText(shareUrl);
        copyBtn.textContent = t.copied;
        setTimeout(() => {
          copyBtn.textContent = UI_STRINGS[currentLocale].copyLink;
        }, 1800);
      } catch {
        window.prompt(t.copyLink, shareUrl);
      }
    });
  }

  const shareAnalysisBtn = document.getElementById('share-analysis-btn') as HTMLButtonElement | null;
  if (shareAnalysisBtn) {
    shareAnalysisBtn.addEventListener('click', async () => {
      const t = UI_STRINGS[currentLocale];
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
        shareAnalysisBtn.textContent = t.shareCopied;
        setTimeout(() => {
          shareAnalysisBtn.textContent = UI_STRINGS[currentLocale].shareAnalysis;
        }, 2000);
      } catch {
        window.prompt(t.shareAnalysis, analysisUrl);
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
        lastStatusSnap = cachedStatus;
        updateFeedBanner(cachedStatus, currentLocale);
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
