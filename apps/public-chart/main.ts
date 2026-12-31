import { ChartCloud, browserPreferences } from './cloud';
import { registerAccountPanels } from './accountPanel';
import { registerStrategyTester } from './strategyTester';
import { registerPineEditor, registerPinePersistence } from './pineEditor';
import { VelaWorkspace } from '../../src/workspace';
import type { WidgetStorage } from '../../src/widget';
import {
  ChartisePublicProvider,
  type FeedStatusSnapshot,
  PUBLIC_TIMEFRAMES,
  parseChartiseTimeframe,
  toChartiseTimeframe,
  toVelaTimeframe
} from './chartiseProvider';
import { createChartiseGuestStorage } from './storage';
import { registerChartiseFaLocale } from './faLocale';
import { registerWidgetAction, registerRendererDefaults, type WidgetContext } from '../../src/plugin';
import { registerIcon, svg16 } from '../../src/core/icons';
import { msg } from '../../src/core/i18n/message';
import { registerChartisePublicPanels } from './extensions';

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
    if (hashValue.length > 200_000) return null;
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
    for (const cell of parsed.charts) if (cell?.ext && typeof cell.ext === 'object') delete cell.ext['chartise.pine'];
    return JSON.stringify(parsed);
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

function createPreviewEphemeralStorage(): WidgetStorage {
  const mem = new Map<string, string>();
  return {
    get: (key) => mem.get(key) ?? null,
    set: (key, value) => { mem.set(key, value); },
    remove: (key) => { mem.delete(key); }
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
    badge.title = [snap.sourceLabel, snap.provider, snap.freshness, snap.symbol, snap.timeframe, snap.message].filter(Boolean).join(' · ');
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
    const sourcePart = [snap.sourceLabel, snap.provider ? `(${snap.provider})` : ''].filter(Boolean).join(' ');
    const freshnessPart = snap.freshness ? snap.freshness : '';
    meta.textContent = [sourcePart, freshnessPart, timeText, snap.message].filter(Boolean).join(' • ');
  }
}

function applyShellLanguage(locale: UiLocale) {
  const t = UI_STRINGS[locale];
  document.documentElement.lang = locale;
  document.documentElement.dir = locale === 'fa' ? 'rtl' : 'ltr';

  const noteEl = document.getElementById('attribution-note');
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

  const localGuestStorage = createChartiseGuestStorage();
  const rawPreferences = browserPreferences();
  const guestDocuments:WidgetStorage = {
    get:key=>key===PERSIST_KEY?localGuestStorage.get(key):rawPreferences.get(key),
    set:(key,value)=>key===PERSIST_KEY?localGuestStorage.set(key,value):rawPreferences.set(key,value)
  };
  const cloudPromise = isEmbed?Promise.resolve(ChartCloud.guest()):ChartCloud.connect();


  let getActiveSeries = (): { symbol: string; timeframe: string } | null => null;
  let replayActive = false;
  let lastStatusSnap: FeedStatusSnapshot | null = null;

  const provider = new ChartisePublicProvider({
    apiBase: getApiBase(),
    onStatus: (snap) => {
      const active = getActiveSeries();
      if (replayActive) return;
      if (!active || (snap.symbol === active.symbol && snap.timeframe === active.timeframe)) {
        lastStatusSnap = snap;
        updateFeedBanner(snap, currentLocale);
      }
    }
  });

  const [,cloud] = await Promise.all([provider.loadCatalog(),cloudPromise]);
  const accountStorage = cloud.userId?cloud.storage:localGuestStorage;
  const preferenceStorage = isSharedPreview ? createPreviewEphemeralStorage() : (cloud.userId ? cloud.storage : rawPreferences);
  const activeStorage = sharedSnapshotJson ? createReadOnlySharedStorage(sharedSnapshotJson) : accountStorage;
  const persistenceNote = () => {
    const node=document.getElementById('attribution-note');
    if(!node||!cloud.userId)return;
    const fa=currentLocale==='fa';
    const status=cloud.status;
    node.textContent=status==='saved'?(fa?'ذخیره ابری فعال':'Cloud saved'):status==='pending'?(fa?'در حال ذخیره ابری…':'Cloud saving…'):(fa?'ذخیره ابری تأیید نشده':'Cloud save unconfirmed');
  };
  cloud.onChange(persistenceNote);persistenceNote();
  window.addEventListener('beforeunload',event=>{if(cloud.hasUnsaved){event.preventDefault();event.returnValue='';}});


  let initialSymbol = explicitSymbol ? provider.resolveAlias(explicitSymbol) : 'XAUUSD';
  let initialTimeframe = (parsedExplicitTf && toVelaTimeframe(parsedExplicitTf)) || '15';

  if (rawExplicitTf && !parsedExplicitTf) {
    showNotice(UI_STRINGS[currentLocale].unsupportedTf(rawExplicitTf), [
      { label: UI_STRINGS[currentLocale].dismiss, onClick: hideNotice }
    ]);
  }

  if (!isSharedPreview) {
    const savedRaw = await accountStorage.get(PERSIST_KEY);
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
          accountStorage.set(PERSIST_KEY, JSON.stringify(parsed));
        }
        if (!explicitSymbol && !parsedExplicitTf) {
          const firstChart = parsed?.charts?.[0] || parsed?.cells?.main || parsed;
          if (firstChart?.symbol) initialSymbol = provider.resolveAlias(String(firstChart.symbol));
          if (firstChart?.timeframe && parseChartiseTimeframe(String(firstChart.timeframe))) {
            initialTimeframe = toVelaTimeframe(String(firstChart.timeframe)) ?? initialTimeframe;
          }
        }
      } catch {
        // Ignore malformed local state
      }
    }
  }

  registerPinePersistence();
  registerRendererDefaults({
    attribution: '<a href="https://chartise.com" aria-label="Chartise" target="_blank" rel="noopener"><img src="./logo-white.png" alt="Chartise" style="height:16px;width:auto;display:inline-block"/></a><a href="https://velacharts.dev" target="_blank" rel="noopener" style="margin-inline-start:8px;font-size:10px;color:inherit">Charting by Vela</a>'
  });
  const ws = new VelaWorkspace('#chart-root', {
    layout: '1',
    symbol: initialSymbol,
    timeframe: initialTimeframe,
    bars: 50000,
    timeframes: ['1', '3', '5', '15', '30', '60', '120', '240', 'D', 'W', 'M'],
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

  // Contributed panels require an active chart; mount them after the workspace builds its cells.
  registerChartisePublicPanels(provider, preferenceStorage, isSharedPreview ? null : cloud.userId);
  registerPineEditor(preferenceStorage, !isSharedPreview && !!cloud.userId);
  registerAccountPanels(cloud,guestDocuments,provider,isEmbed,isSharedPreview);
  if(cloud.userId&&!isEmbed&&!isSharedPreview){const {registerServerPaperPanel}=await import('./serverPaperPanel');registerServerPaperPanel(cloud,provider,isEmbed,isSharedPreview);}
  registerStrategyTester();
  ws.refreshActions();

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
      timeframe: toChartiseTimeframe(cell.timeframe || initialTimeframe) ?? cell.timeframe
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
          void (async () => {
            const msgConfirm = currentLocale === 'fa'
              ? 'با ذخیره این تحلیل مشترک، طرح فعلی شما با یک نسخه پشتیبان موقت جایگزین می‌شود. ادامه می‌دهید؟'
              : 'Saving this shared analysis will replace your current layout (a backup copy will be kept). Continue?';
            const existing = await accountStorage.get(PERSIST_KEY);
            if (existing && !window.confirm(msgConfirm)) return;
            if (existing) {
              try { await accountStorage.set(`${PERSIST_KEY}:backup`, existing); } catch { /* ignore backup quota */ }
            }
            await accountStorage.set(PERSIST_KEY, sharedSnapshotJson);
            if (cloud.userId && !await cloud.flush()) {
              showNotice(currentLocale === 'fa' ? 'ذخیره ابری تأیید نشد.' : 'Cloud save not confirmed.');
              return;
            }
            window.location.href = `${window.location.origin}${window.location.pathname}`;
          })();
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
    const currentTf = toChartiseTimeframe(activeCell?.timeframe || initialTimeframe) ?? (activeCell?.timeframe || initialTimeframe);
    return `${window.location.origin}${window.location.pathname}?symbol=${encodeURIComponent(currentSym)}&tf=${encodeURIComponent(currentTf)}`;
  };

  const registerActionIcon = () => {
    registerIcon('chartise-copy-link', svg16('<rect x="5.5" y="2.5" width="7" height="9.5" rx="1"/><path d="M3.5 5.5v7a1 1 0 0 0 1 1h6"/>'));
    registerIcon('chartise-share-analysis', svg16('<circle cx="12.5" cy="3.5" r="1.8"/><circle cx="3.5" cy="8" r="1.8"/><circle cx="12.5" cy="12.5" r="1.8"/><path d="m5.2 7.2 5.6-2.9M5.2 8.8l5.6 2.9"/>'));
    registerIcon('chartise-language', svg16('<circle cx="8" cy="8" r="6.2"/><path d="M1.9 8h12.2M8 1.8c1.7 1.7 2.5 3.8 2.5 6.2s-.8 4.5-2.5 6.2C6.3 12.5 5.5 10.4 5.5 8S6.3 3.5 8 1.8Z"/>'));
  };
  registerActionIcon();

  const toggleLocale = (ctx: WidgetContext) => {
    currentLocale = currentLocale === 'en' ? 'fa' : 'en';
    try {
      window.localStorage.setItem(LANG_KEY, currentLocale);
    } catch {
      // ignore storage errors
    }
    // CHUI-06: Keep URL lang parameter synchronized so reload preserves the selected language.
    try {
      const nextUrl = new URL(window.location.href);
      if (nextUrl.searchParams.has('lang')) {
        nextUrl.searchParams.set('lang', currentLocale);
        window.history.replaceState({}, '', nextUrl.toString());
      }
    } catch {
      // ignore history errors
    }
    applyShellLanguage(currentLocale);persistenceNote();
    ws.setLocale({
      locale: currentLocale,
      direction: currentLocale === 'fa' ? 'auto' : 'ltr'
    });
    if (lastStatusSnap) updateFeedBanner(lastStatusSnap, currentLocale);
    ws.refreshActions();
    ctx.toast(currentLocale === 'fa' ? 'زبان فارسی فعال شد' : 'English enabled', 'success');
  };

  registerWidgetAction({
    id: 'chartise-language',
    target: 'topbar',
    label: msg('chartise.action.language', 'Switch language'),
    icon: 'chartise-language',
    iconOnly: true,
    mobile: 'menu',
    order: 20,
    run: toggleLocale
  });
  registerWidgetAction({
    id: 'chartise-copy-link',
    target: 'topbar',
    label: msg('chartise.action.copyLink', 'Copy symbol link'),
    icon: 'chartise-copy-link',
    iconOnly: true,
    mobile: 'menu',
    order: 21,
    run: async (ctx) => {
      const url = buildMarketShareUrl();
      try {
        await navigator.clipboard.writeText(url);
        ctx.toast(UI_STRINGS[currentLocale].copied, 'success');
      } catch {
        window.prompt(UI_STRINGS[currentLocale].copyLink, url);
      }
    }
  });
  registerWidgetAction({
    id: 'chartise-share-analysis',
    target: 'topbar',
    label: msg('chartise.action.shareAnalysis', 'Share analysis'),
    icon: 'chartise-share-analysis',
    iconOnly: true,
    mobile: 'menu',
    order: 22,
    run: async (ctx) => {
      const snapshot = ws.getState();
      // Sharing a layout must not share executable user scripts or auto-run them.
      for (const cell of snapshot.charts) if (cell.ext) delete cell.ext['chartise.pine'];
      const snapshotJson = JSON.stringify(snapshot);
      // CHUI-02: Validate the encoded Base64URL length against the exact decoder limit (200,000),
      // so multi-byte Persian UTF-8 payloads can never report a false copy success that fails to decode.
      const encoded = encodeAnalysisPayload(snapshotJson);
      if (encoded.length > 200_000) {
        ctx.toast(
          currentLocale === 'fa'
            ? 'حجم تحلیل برای اشتراک‌گذاری با لینک بیش از حد مجاز است.'
            : 'Analysis is too large to share as a URL.',
          'error'
        );
        return;
      }
      const url = `${buildMarketShareUrl()}#analysis=${encoded}`;
      try {
        await navigator.clipboard.writeText(url);
        ctx.toast(UI_STRINGS[currentLocale].shareCopied, 'success');
      } catch {
        window.prompt(UI_STRINGS[currentLocale].shareAnalysis, url);
      }
    }
  });
  if (isEmbed) {
    registerWidgetAction({
      id: 'chartise-fullscreen',
      target: 'topbar',
      label: msg('chartise.action.fullscreen', 'Fullscreen'),
      icon: 'maximize',
      iconOnly: true,
      mobile: 'menu',
      order: 23,
      run: (ctx) => ctx.fullscreen.set(true)
    });
  }
  ws.refreshActions();

  const replayBanner = () => {
    const badge = document.getElementById('feed-badge');
    const meta = document.getElementById('feed-meta');
    if (badge) { badge.className = 'feed-badge status-historical'; badge.textContent = currentLocale === 'fa' ? 'ریپلی' : 'Replay'; }
    if (meta) meta.textContent = ws.replay.state.cursorTime ? new Date(ws.replay.state.cursorTime).toLocaleString() : '';
  };
  const pausedPine = new Set<ReturnType<typeof ws.chart.indicators>[number]>();
  const pausePine = () => {
    for (const cell of ws.cells()) for (const i of cell.chart.indicators()) if (i.language === 'pine' && i.visible) {
      pausedPine.add(i);
      i.setVisible(false);
    }
  };
  ws.replay.on('replay:start', () => { replayActive = true; pausePine(); replayBanner(); });
  ws.replay.on('replay:step', () => { pausePine(); replayBanner(); });
  ws.replay.on('replay:end', () => { replayActive = false; for (const i of pausedPine) { try { i.setVisible(true); } catch { /* removed */ } } pausedPine.clear(); syncActiveCellContext(); });
  const syncActiveCellContext = () => {
    const activeCell = getActiveCell();
    const scaleEl = document.getElementById('chartise-scale-mode');
    if (activeCell) {
      const themeVal = String((activeCell.chart.renderer.get('theme') as string | undefined) || 'dark').toLowerCase();
      document.documentElement.dataset.theme = themeVal.includes('light') ? 'light' : 'dark';
    }
    if (scaleEl && activeCell) {
      const scaleMode = String(activeCell.chart.renderer.get('scaleMode') || 'price');
      const isLog = Boolean(activeCell.chart.renderer.get('logScale'));
      const chartType = String(activeCell.chart.renderer.get('seriesType') || activeCell.chart.renderer.get('chartType') || 'candles');
      const label = isLog
        ? (currentLocale === 'fa' ? 'مقیاس: لگاریتمی' : 'Scale: Logarithmic')
        : scaleMode === 'percent'
          ? (currentLocale === 'fa' ? 'مقیاس: درصدی' : 'Scale: Percent')
          : scaleMode === 'indexed'
            ? (currentLocale === 'fa' ? 'مقیاس: شاخص ۱۰۰' : 'Scale: Indexed to 100')
            : (currentLocale === 'fa' ? 'مقیاس: عادی' : 'Scale: Regular');
      scaleEl.textContent = `${chartType} · ${label}`;
    }
    if (replayActive) { replayBanner(); return; }
    const active = getActiveSeries();
    if (active) {
      const cachedStatus = provider.getStatus(active.symbol, active.timeframe);
      if (cachedStatus) {
        lastStatusSnap = cachedStatus;
        updateFeedBanner(cachedStatus, currentLocale);
      }
    }
  };

  const bindActiveCellContext = (cell: { chart: typeof ws.chart }) => {
    cell.chart.on('market:changed', syncActiveCellContext);
    cell.chart.renderer.onConfigChanged(syncActiveCellContext);
  };
  for (const cell of ws.cells()) bindActiveCellContext(cell);
  let multiChartWarned = false;
  ws.on('cell:created', ({ id }) => {
    const cell = ws.cell(id);
    if (cell) bindActiveCellContext(cell);
    if (!multiChartWarned && ws.cells().length >= 4) {
      multiChartWarned = true;
      showNotice(
        currentLocale === 'fa'
          ? 'حالت چندچارت فعال است: همه پنل‌ها از سقف مشترک ۹۶ درخواست در دقیقه استفاده می‌کنند.'
          : 'Multi-chart active: all panels share the 96 requests/minute feed budget.'
      );
    }
  });
  ws.on('cell:active', syncActiveCellContext);
  syncActiveCellContext();
  if(urlParams.get('account')==='failed') {
    showNotice(currentLocale==='fa'?'ورود مشترک ناموفق بود. دوباره از پنل حساب تلاش کنید.':'Shared sign-in failed. Try again from the account panel.');
  }
  if(urlParams.has('account')) {
    const clean=new URL(window.location.href);clean.searchParams.delete('account');history.replaceState(null,'',clean.href);
  }
}

void bootstrap();
