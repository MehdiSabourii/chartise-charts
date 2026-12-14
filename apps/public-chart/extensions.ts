import { msg } from '../../src/core/i18n/message';
import { registerIcon, svg16 } from '../../src/core/icons';
import {
  registerSidePanel,
  type SidePanelHandle,
  type WidgetContext
} from '../../src/plugin';
import type { ChartisePublicProvider, ChartisePublicSymbolMeta } from './chartiseProvider';
import { registerChartiseBacktestPanel } from './backtest';

const WATCH_KEY = 'chartise-public-market-watch-v1';
const PAPER_KEY = 'chartise-public-paper-v2';
const REPLAY_PREF_KEY = 'chartise-public-replay-v1';
const MAX_WATCHLIST_SYMBOLS = 200;
const QUOTE_CHUNK_SIZE = 6;

type Side = 'long' | 'short';
type EntryType = 'market' | 'limit' | 'stop';
type AssetFilter = 'all' | ChartisePublicSymbolMeta['assetClass'];

interface PaperPosition {
  id: string;
  symbol: string;
  side: Side;
  quantity: number;
  entryPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  openedAt: number;
}
interface PendingOrder {
  id: string;
  symbol: string;
  side: Side;
  type: Exclude<EntryType, 'market'>;
  quantity: number;
  triggerPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  createdAt: number;
}
interface ClosedTrade extends PaperPosition {
  exitPrice: number;
  closedAt: number;
  pnl: number;
  reason: string;
}
interface PaperState {
  initialBalance: number;
  balance: number;
  positions: PaperPosition[];
  pending: PendingOrder[];
  history: ClosedTrade[];
}

const DEFAULT_PAPER_STATE = (): PaperState => ({
  initialBalance: 10_000,
  balance: 10_000,
  positions: [],
  pending: [],
  history: []
});

const labels = (ctx: WidgetContext, en: string, fa: string): string =>
  ctx.i18n.direction === 'rtl' ? fa : en;

function panelStyle(doc: Document): void {
  if (doc.getElementById('chartise-public-panels-style')) return;
  const style = doc.createElement('style');
  style.id = 'chartise-public-panels-style';
  style.textContent = `
    .cp-panel { display:flex; flex-direction:column; gap:10px; height:100%; min-height:0; padding:12px; color:var(--vela-fg, #e2e8f0); font:12px/1.45 system-ui,sans-serif; }
    .cp-panel * { box-sizing:border-box; }
    .cp-row { display:flex; align-items:center; gap:8px; min-width:0; }
    .cp-row > * { min-width:0; }
    .cp-muted { color:#94a3b8; font-size:11px; }
    .cp-input,.cp-select { width:100%; min-height:32px; padding:5px 8px; border:1px solid rgba(148,163,184,.28); border-radius:6px; background:#17191e; color:inherit; font:inherit; }
    .cp-button { min-height:30px; padding:4px 9px; border:1px solid rgba(148,163,184,.28); border-radius:6px; background:#20232a; color:inherit; font:inherit; cursor:pointer; white-space:nowrap; }
    .cp-button:hover:not(:disabled) { background:#2c3039; }
    .cp-button:disabled { opacity:.45; cursor:not-allowed; }
    .cp-button-primary { border-color:rgba(7,129,254,.6); background:rgba(7,129,254,.2); }
    .cp-button-danger { color:#fb7185; }
    .cp-pills { display:flex; flex-wrap:wrap; gap:4px; }
    .cp-pill { padding:3px 7px; border:1px solid rgba(148,163,184,.22); border-radius:999px; background:transparent; color:#94a3b8; font:inherit; font-size:10px; cursor:pointer; }
    .cp-pill[aria-pressed="true"] { border-color:rgba(7,129,254,.7); background:rgba(7,129,254,.18); color:#e2e8f0; }
    .cp-list { display:flex; flex-direction:column; gap:4px; min-height:0; overflow:auto; }
    .cp-item { display:grid; grid-template-columns:minmax(0,1fr) auto auto; align-items:center; gap:6px; padding:7px; border:1px solid rgba(148,163,184,.12); border-radius:6px; }
    .cp-item-main { display:flex; flex-direction:column; min-width:0; cursor:pointer; background:transparent; border:0; color:inherit; text-align:start; padding:0; font:inherit; }
    .cp-ticker { font-weight:700; }
    .cp-desc { overflow:hidden; color:#94a3b8; text-overflow:ellipsis; white-space:nowrap; font-size:10px; }
    .cp-price { text-align:end; font-variant-numeric:tabular-nums; white-space:nowrap; }
    .cp-price-sub { display:block; font-size:9px; color:#94a3b8; }
    .cp-suggestions { display:flex; flex-direction:column; max-height:200px; overflow:auto; border:1px solid rgba(148,163,184,.14); border-radius:6px; }
    .cp-suggestions:empty { display:none; }
    .cp-suggestion { display:flex; justify-content:space-between; gap:8px; padding:6px 8px; border:0; border-bottom:1px solid rgba(148,163,184,.1); background:transparent; color:inherit; text-align:start; cursor:pointer; font:inherit; }
    .cp-suggestion:hover { background:rgba(148,163,184,.08); }
    .cp-grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
    .cp-field { display:flex; flex-direction:column; gap:3px; min-width:0; }
    .cp-field-label { font-size:10px; color:#94a3b8; }
    .cp-metrics-grid { display:grid; grid-template-columns:1fr 1fr; gap:6px; }
    .cp-metric { display:flex; flex-direction:column; gap:2px; padding:6px 8px; border:1px solid rgba(148,163,184,.14); border-radius:6px; background:rgba(255,255,255,.02); font-size:11px; }
    .cp-section { display:flex; flex-direction:column; gap:6px; }
    .cp-section-title { font-weight:700; font-size:11px; }
    .cp-scroll { min-height:0; overflow:auto; }
    .cp-positive { color:#34d399; }
    .cp-negative { color:#fb7185; }
    .cp-badge { padding:2px 6px; border:1px solid rgba(148,163,184,.2); border-radius:999px; color:#94a3b8; font-size:10px; white-space:nowrap; }
    .cp-empty { padding:12px 4px; color:#94a3b8; text-align:center; }
    .cp-toolbar { display:flex; flex-wrap:wrap; gap:6px; }
    .cp-actions-col { display:flex; gap:4px; align-items:center; }
  `;
  doc.head.append(style);
}

function makeButton(doc: Document, text: string, onClick: () => void, kind = ''): HTMLButtonElement {
  const el = doc.createElement('button');
  el.type = 'button';
  el.className = `cp-button ${kind}`.trim();
  el.textContent = text;
  el.addEventListener('click', onClick);
  return el;
}

function safeRead<T>(key: string, fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage may be disabled or full
  }
}

const fmtPrice = (price: number | null | undefined, decimals = 5): string =>
  price == null || !Number.isFinite(price)
    ? '—'
    : price.toLocaleString('en-US', {
        minimumFractionDigits: Math.min(2, decimals),
        maximumFractionDigits: decimals
      });

export function registerChartisePublicPanels(provider: ChartisePublicProvider): () => void {
  registerIcon(
    'chartise-market-watch',
    svg16('<path d="M2 3.5h12M2 8h8M2 12.5h6"/><circle cx="12" cy="11.5" r="2.2"/><path d="M13.6 13.1 15 14.5"/>')
  );
  registerIcon(
    'chartise-paper-trading',
    svg16('<path d="M2 4.5h12v8H2z"/><path d="M5 2.5v2M11 2.5v2M4 8.5h3M4 10.5h6"/>')
  );

  const unregisterWatch = registerSidePanel({
    id: 'chartise-market-watch',
    title: msg('chartise.marketWatch.title', 'Market Watch'),
    icon: 'chartise-market-watch',
    order: 20,
    width: 320,
    resizable: true,
    minWidth: 260,
    maxWidth: 460,
    mount(ctx, body) {
      panelStyle(body.ownerDocument);
      const doc = body.ownerDocument;
      const root = doc.createElement('div');
      root.className = 'cp-panel';

      const search = doc.createElement('input');
      search.className = 'cp-input';
      search.type = 'search';
      search.placeholder = labels(ctx, 'Search 1000+ symbols or aliases…', 'جستجو در تمام نمادها و نام‌های جایگزین…');

      const pills = doc.createElement('div');
      pills.className = 'cp-pills';

      const suggestions = doc.createElement('div');
      suggestions.className = 'cp-suggestions';

      const list = doc.createElement('div');
      list.className = 'cp-list cp-scroll';

      root.append(search, pills, suggestions, list);
      body.replaceChildren(root);

      const catalogPromise = provider.loadCatalog();
      let symbols = safeRead<string[]>(WATCH_KEY, ['XAUUSD', 'EURUSD', 'BTCUSD', 'US30', 'NAS100', 'DXY']);
      symbols = Array.isArray(symbols)
        ? [...new Set(symbols.map((s) => provider.resolveAlias(s)))].slice(0, MAX_WATCHLIST_SYMBOLS)
        : ['XAUUSD', 'EURUSD', 'BTCUSD', 'US30', 'NAS100', 'DXY'];

      let activeFilter: AssetFilter = 'all';
      let quotes = new Map<string, { price: number; source: 'quote' | 'bar-close' } | null>();
      let timer: ReturnType<typeof setInterval> | null = null;
      let activeAbort: AbortController | null = null;
      let disposed = false;

      const FILTER_OPTIONS: Array<{ id: AssetFilter; en: string; fa: string }> = [
        { id: 'all', en: 'All', fa: 'همه' },
        { id: 'forex', en: 'FX', fa: 'فارکس' },
        { id: 'metals', en: 'Metals', fa: 'فلزات' },
        { id: 'indices', en: 'Indices', fa: 'شاخص‌ها' },
        { id: 'crypto', en: 'Crypto', fa: 'کریپتو' },
        { id: 'commodities', en: 'Commodities', fa: 'کالا' },
        { id: 'stocks', en: 'Stocks', fa: 'سهام' }
      ];

      const renderPills = () => {
        pills.replaceChildren();
        for (const opt of FILTER_OPTIONS) {
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'cp-pill';
          btn.setAttribute('aria-pressed', String(activeFilter === opt.id));
          btn.textContent = labels(ctx, opt.en, opt.fa);
          btn.addEventListener('click', () => {
            activeFilter = opt.id;
            renderPills();
            void renderSuggestions();
            void renderRows();
          });
          pills.append(btn);
        }
      };

      const refreshQuotes = async () => {
        if (disposed) return;
        activeAbort?.abort();
        const controller = new AbortController();
        activeAbort = controller;

        const snapshot = [...symbols];
        const next = new Map<string, { price: number; source: 'quote' | 'bar-close' } | null>(quotes);

        for (let i = 0; i < snapshot.length; i += QUOTE_CHUNK_SIZE) {
          if (disposed || controller.signal.aborted) return;
          const chunk = snapshot.slice(i, i + QUOTE_CHUNK_SIZE);
          await Promise.all(
            chunk.map(async (symbol) => {
              const q = await provider.getReferenceQuote(symbol, 15_000, controller.signal);
              if (!controller.signal.aborted) {
                next.set(symbol, q ? { price: q.price, source: q.source } : null);
              }
            })
          );
        }

        if (disposed || controller.signal.aborted) return;
        quotes = next;
        void renderRows();
      };

      const renderSuggestions = async () => {
        suggestions.replaceChildren();
        const query = search.value.trim().toUpperCase();
        if (query.length < 1 && activeFilter === 'all') return;
        const catalog = await catalogPromise;
        if (disposed) return;

        const matches = catalog
          .filter((item) => {
            if (activeFilter !== 'all' && item.assetClass !== activeFilter) return false;
            if (!query) return true;
            return (
              item.symbol.toUpperCase().includes(query) ||
              item.displayName.toUpperCase().includes(query) ||
              item.displayNameFa.includes(search.value.trim()) ||
              item.aliases.some((alias) => alias.toUpperCase().includes(query))
            );
          })
          .slice(0, 25);

        for (const item of matches) {
          const row = doc.createElement('button');
          row.type = 'button';
          row.className = 'cp-suggestion';
          const title = doc.createElement('span');
          title.textContent = item.symbol;
          const description = doc.createElement('span');
          description.className = 'cp-muted';
          description.textContent =
            ctx.i18n.direction === 'rtl' ? item.displayNameFa : item.displayName;
          row.append(title, description);
          row.addEventListener('click', () => {
            if (!symbols.includes(item.symbol) && symbols.length < MAX_WATCHLIST_SYMBOLS) {
              symbols = [...symbols, item.symbol];
              safeWrite(WATCH_KEY, symbols);
            }
            search.value = '';
            suggestions.replaceChildren();
            void renderRows();
            void refreshQuotes();
          });
          suggestions.append(row);
        }

        if (!matches.length) {
          const empty = doc.createElement('div');
          empty.className = 'cp-empty';
          empty.textContent = labels(ctx, 'No matching symbols', 'نمادی پیدا نشد');
          suggestions.append(empty);
        }
      };

      const renderRows = async () => {
        const catalog = await catalogPromise;
        if (disposed) return;
        list.replaceChildren();
        const visibleSymbols =
          activeFilter === 'all'
            ? symbols
            : symbols.filter((s) => catalog.find((item) => item.symbol === s)?.assetClass === activeFilter);

        if (!visibleSymbols.length) {
          const empty = doc.createElement('div');
          empty.className = 'cp-empty';
          empty.textContent = labels(
            ctx,
            'Your watchlist is empty for this filter. Search or pick a symbol above.',
            'فهرست این بخش خالی است؛ از بالا نماد اضافه کنید.'
          );
          list.append(empty);
          return;
        }

        for (const symbol of visibleSymbols) {
          const meta = catalog.find((item) => item.symbol === symbol);
          const q = quotes.get(symbol);
          const row = doc.createElement('div');
          row.className = 'cp-item';

          const main = doc.createElement('button');
          main.type = 'button';
          main.className = 'cp-item-main';
          const ticker = doc.createElement('span');
          ticker.className = 'cp-ticker';
          ticker.textContent = symbol;
          const desc = doc.createElement('span');
          desc.className = 'cp-desc';
          desc.textContent =
            ctx.i18n.direction === 'rtl' ? (meta?.displayNameFa ?? '') : (meta?.displayName ?? '');
          main.append(ticker, desc);
          main.addEventListener('click', () => ctx.setSymbol(symbol));

          const priceWrap = doc.createElement('span');
          priceWrap.className = 'cp-price';
          priceWrap.textContent = q ? fmtPrice(q.price, meta?.decimals ?? 4) : '—';
          const sub = doc.createElement('span');
          sub.className = 'cp-price-sub';
          sub.textContent = q
            ? q.source === 'bar-close'
              ? labels(ctx, 'Bar', 'کندل')
              : labels(ctx, 'Live', 'زنده')
            : labels(ctx, 'No data', 'بدون داده');
          priceWrap.append(sub);

          const remove = makeButton(
            doc,
            '×',
            () => {
              symbols = symbols.filter((item) => item !== symbol);
              safeWrite(WATCH_KEY, symbols);
              void renderRows();
            },
            'cp-button-danger'
          );
          remove.setAttribute('aria-label', labels(ctx, `Remove ${symbol}`, `حذف ${symbol}`));
          row.append(main, priceWrap, remove);
          list.append(row);
        }
      };

      search.addEventListener('input', () => void renderSuggestions());
      let offLocale: () => void = () => {};
      const bindChart = (chart: typeof ctx.chart) => {
        offLocale();
        offLocale = chart.on('locale:changed', () => {
          search.placeholder = labels(ctx, 'Search 1000+ symbols or aliases…', 'جستجو در تمام نمادها و نام‌های جایگزین…');
          renderPills();
          void renderRows();
          void renderSuggestions();
        });
      };
      try { bindChart(ctx.chart); } catch { /* onChart binds once active cell exists */ }
      const offPanels = ctx.panels.onDidChange(() => {
        if (ctx.panels.openId() === 'chartise-market-watch') {
          if (!timer) timer = setInterval(() => void refreshQuotes(), 30_000);
          void refreshQuotes();
        } else {
          activeAbort?.abort();
          if (timer) {
            clearInterval(timer);
            timer = null;
          }
        }
      });

      renderPills();
      void renderRows();
      if (ctx.panels.openId() === 'chartise-market-watch') {
        timer = setInterval(() => void refreshQuotes(), 30_000);
        void refreshQuotes();
      }

      return {
        onChart(chart) {
          bindChart(chart);
        },
        onOpen() {
          void refreshQuotes();
        },
        destroy() {
          disposed = true;
          activeAbort?.abort();
          offPanels();
          offLocale();
          if (timer) clearInterval(timer);
        }
      } satisfies SidePanelHandle;
    }
  });

  const unregisterReplay = registerSidePanel({
    id: 'chartise-trade-replay',
    title: msg('chartise.replay.title', 'Trade Replay'),
    icon: 'replay',
    order: 21,
    width: 310,
    resizable: true,
    minWidth: 260,
    maxWidth: 440,
    mount(ctx, body) {
      panelStyle(body.ownerDocument);
      const doc = body.ownerDocument;
      const root = doc.createElement('div');
      root.className = 'cp-panel';

      const range = doc.createElement('div');
      range.className = 'cp-muted';

      const date = doc.createElement('input');
      date.className = 'cp-input';
      date.type = 'datetime-local';

      const savedPref = safeRead<{ delayMs?: number }>(REPLAY_PREF_KEY, {});
      const delay = doc.createElement('select');
      delay.className = 'cp-select';
      for (const [ms, title] of [
        [2000, '0.5×'],
        [1000, '1×'],
        [500, '2×'],
        [250, '4×']
      ]) {
        const option = doc.createElement('option');
        option.value = String(ms);
        option.textContent = title;
        delay.append(option);
      }
      delay.value = String(savedPref.delayMs || 1000);
      delay.addEventListener('change', () => {
        safeWrite(REPLAY_PREF_KEY, { delayMs: Number(delay.value) || 1000 });
      });

      const quickRow = doc.createElement('div');
      quickRow.className = 'cp-toolbar';

      const controls = doc.createElement('div');
      controls.className = 'cp-toolbar';

      const status = doc.createElement('div');
      status.className = 'cp-muted';
      const note = doc.createElement('div');
      note.className = 'cp-muted';

      const replay = () => ctx.chart.replay;

      const startAtMs = async (from: number) => {
        if (!Number.isFinite(from)) {
          status.textContent = labels(ctx, 'Choose a valid date and time.', 'تاریخ و ساعت معتبر انتخاب کنید.');
          return;
        }
        start.disabled = true;
        try {
          await replay().start({ from });
          status.textContent = labels(ctx, 'Replay ready.', 'ریپلی آماده است.');
        } catch (error) {
          status.textContent =
            error instanceof Error
              ? error.message
              : labels(ctx, 'Replay could not start.', 'ریپلی شروع نشد.');
        } finally {
          start.disabled = false;
          renderState();
        }
      };

      const jumpStart = makeButton(doc, '|<', () => {
        const b = replay().bounds;
        if (b) void startAtMs(b.first);
      });
      const back24h = makeButton(doc, '-24h', () => {
        const b = replay().bounds;
        if (b) void startAtMs(Math.max(b.first, b.last - 24 * 3_600_000));
      });
      const back7d = makeButton(doc, '-7d', () => {
        const b = replay().bounds;
        if (b) void startAtMs(Math.max(b.first, b.last - 7 * 86_400_000));
      });
      const jumpEnd = makeButton(doc, '>|', () => {
        replay().stop();
        renderState();
      });
      quickRow.append(jumpStart, back24h, back7d, jumpEnd);

      const start = makeButton(
        doc,
        labels(ctx, 'Start from date', 'شروع از تاریخ'),
        () => void startAtMs(new Date(date.value).getTime()),
        'cp-button-primary'
      );
      const step = makeButton(doc, labels(ctx, 'Step', 'یک کندل جلو'), () => {
        ctx.chart.replay.step();
        renderState();
      });
      const play = makeButton(doc, labels(ctx, 'Play', 'پخش'), () => {
        const state = ctx.chart.replay.state;
        if (state.playing) ctx.chart.replay.pause();
        else ctx.chart.replay.play(Number(delay.value));
        renderState();
      });
      const stop = makeButton(
        doc,
        labels(ctx, 'Stop', 'توقف'),
        () => {
          ctx.chart.replay.stop();
          renderState();
        },
        'cp-button-danger'
      );

      controls.append(start, step, play, stop);
      root.append(range, date, quickRow, delay, controls, status, note);
      body.replaceChildren(root);

      let offChart: Array<() => void> = [];
      const renderState = () => {
        const state = replay().state;
        const bounds = replay().bounds;
        if (bounds) {
          range.textContent =
            labels(ctx, 'Loaded history', 'بازهٔ دادهٔ بارگذاری‌شده') +
            ': ' +
            new Date(bounds.first).toLocaleString() +
            ' — ' +
            new Date(bounds.last).toLocaleString();
        } else {
          range.textContent = labels(ctx, 'Waiting for chart history…', 'در انتظار دادهٔ چارت…');
        }
        jumpStart.disabled = !bounds;
        back24h.disabled = !bounds;
        back7d.disabled = !bounds;
        jumpEnd.disabled = !state.active;
        play.textContent = state.playing ? labels(ctx, 'Pause', 'مکث') : labels(ctx, 'Play', 'پخش');
        step.disabled = !state.active || state.remaining <= 0;
        stop.disabled = !state.active;
        status.textContent = state.active
          ? `${labels(ctx, 'Replay', 'ریپلی')}: ${state.cursorTime ? new Date(state.cursorTime).toLocaleString() : '…'} · ${state.remaining} ${labels(ctx, 'bars left', 'کندل باقی‌مانده')}`
          : labels(ctx, 'Replay is stopped', 'ریپلی متوقف است');
        note.textContent = labels(
          ctx,
          'Bar-based replay over loaded real history. No future bars are shown past the cursor. Speed preference is saved locally; active replay cursor resets on page reload.',
          'ریپلی کندل‌به‌کندل روی تاریخچهٔ واقعی است و هیچ کندل آینده‌ای نمایش داده نمی‌شود. سرعت انتخابی ذخیره می‌شود؛ پس از رفرش صفحه ریپلی به حالت زنده برمی‌گردد.'
        );
      };

      let offLocale: () => void = () => {};
      const bindChart = (chart: typeof ctx.chart) => {
        offChart.forEach((off) => off());
        offLocale();
        offLocale = chart.on('locale:changed', renderState);
        offChart = [
          chart.on('replay:start', renderState),
          chart.on('replay:step', renderState),
          chart.on('replay:play', renderState),
          chart.on('replay:pause', renderState),
          chart.on('replay:end', renderState),
          chart.on('market:changed', renderState)
        ];
        renderState();
      };

      try { bindChart(ctx.chart); } catch { /* onChart binds once active cell exists */ }
      return {
        onChart: (chart) => bindChart(chart),
        onOpen: renderState,
        destroy() {
          offChart.forEach((off) => off());
          offLocale();
        }
      } satisfies SidePanelHandle;
    }
  });

  const unregisterPaper = registerSidePanel({
    id: 'chartise-paper-trading',
    title: msg('chartise.paper.title', 'Paper Trading'),
    icon: 'chartise-paper-trading',
    order: 22,
    width: 370,
    resizable: true,
    minWidth: 300,
    maxWidth: 540,
    mount(ctx, body) {
      panelStyle(body.ownerDocument);
      const doc = body.ownerDocument;
      const root = doc.createElement('div');
      root.className = 'cp-panel';

      const accountBox = doc.createElement('div');
      accountBox.className = 'cp-metrics-grid';

      const orderType = doc.createElement('select');
      orderType.className = 'cp-select';
      for (const [value, title] of [
        ['market', 'Market order'],
        ['limit', 'Limit order'],
        ['stop', 'Stop order']
      ]) {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = title;
        orderType.append(option);
      }

      const quantity = doc.createElement('input');
      quantity.className = 'cp-input';
      quantity.type = 'number';
      quantity.min = '0.0001';
      quantity.step = 'any';
      quantity.value = '1';
      quantity.setAttribute('aria-label', labels(ctx, 'Quantity', 'حجم'));

      const trigger = doc.createElement('input');
      trigger.className = 'cp-input';
      trigger.type = 'number';
      trigger.step = 'any';

      const sl = doc.createElement('input');
      sl.className = 'cp-input';
      sl.type = 'number';
      sl.step = 'any';

      const tp = doc.createElement('input');
      tp.className = 'cp-input';
      tp.type = 'number';
      tp.step = 'any';

      const status = doc.createElement('div');
      status.className = 'cp-muted';
      const positions = doc.createElement('div');
      positions.className = 'cp-section cp-scroll';
      const pending = doc.createElement('div');
      pending.className = 'cp-section cp-scroll';
      const history = doc.createElement('div');
      history.className = 'cp-section cp-scroll';

      const submitLong = makeButton(
        doc,
        labels(ctx, 'Buy / Long', 'خرید / لانگ'),
        () => void submit('long'),
        'cp-button-primary'
      );
      const submitShort = makeButton(
        doc,
        labels(ctx, 'Sell / Short', 'فروش / شورت'),
        () => void submit('short')
      );
      const resetBtn = makeButton(
        doc,
        labels(ctx, 'Reset Paper', 'ریست حساب'),
        () => {
          state = DEFAULT_PAPER_STATE();
          persist();
          render();
        },
        'cp-button-danger'
      );

      const controls = doc.createElement('div');
      controls.className = 'cp-grid';
      controls.append(orderType, quantity, trigger, sl, tp);
      const tradeButtons = doc.createElement('div');
      tradeButtons.className = 'cp-row';
      tradeButtons.append(submitLong, submitShort, resetBtn);
      root.append(accountBox, controls, tradeButtons, status, positions, pending, history);
      body.replaceChildren(root);

      let state = safeRead<PaperState>(PAPER_KEY, DEFAULT_PAPER_STATE());
      if (!state || typeof state !== 'object') state = DEFAULT_PAPER_STATE();
      if (!Number.isFinite(state.initialBalance) || state.initialBalance <= 0) state.initialBalance = 10_000;
      if (!Number.isFinite(state.balance)) state.balance = state.initialBalance;
      if (!Array.isArray(state.positions)) state.positions = [];
      if (!Array.isArray(state.pending)) state.pending = [];
      if (!Array.isArray(state.history)) state.history = [];

      const marks = new Map<string, number | null>();
      let timer: ReturnType<typeof setInterval> | null = null;
      let activeAbort: AbortController | null = null;
      let disposed = false;

      const pnlFor = (position: PaperPosition, price: number): number =>
        (position.side === 'long' ? price - position.entryPrice : position.entryPrice - price) *
        position.quantity;
      const persist = () => safeWrite(PAPER_KEY, state);

      const closePosition = (position: PaperPosition, price: number, reason: string) => {
        const pnl = pnlFor(position, price);
        state.balance += pnl;
        state.positions = state.positions.filter((item) => item.id !== position.id);
        state.history = [
          { ...position, exitPrice: price, closedAt: Date.now(), pnl, reason },
          ...state.history
        ].slice(0, 100);
        persist();
      };

      const localizeControls = () => {
        const optionLabels =
          ctx.i18n.direction === 'rtl'
            ? ['سفارش بازار', 'سفارش محدود', 'سفارش توقف']
            : ['Market order', 'Limit order', 'Stop order'];
        [...orderType.options].forEach((option, index) => {
          option.textContent = optionLabels[index] ?? option.value;
        });
        trigger.disabled = orderType.value === 'market';
        trigger.placeholder = labels(ctx, 'Limit / stop price', 'قیمت سفارش محدود/توقف');
        sl.placeholder = labels(ctx, 'Stop loss (optional)', 'حد ضرر (اختیاری)');
        tp.placeholder = labels(ctx, 'Take profit (optional)', 'حد سود (اختیاری)');
        submitLong.textContent = labels(ctx, 'Buy / Long', 'خرید / لانگ');
        submitShort.textContent = labels(ctx, 'Sell / Short', 'فروش / شورت');
        resetBtn.textContent = labels(ctx, 'Reset Paper', 'ریست حساب');
      };

      orderType.addEventListener('change', localizeControls);

      const render = () => {
        localizeControls();
        accountBox.replaceChildren();
        positions.replaceChildren();
        pending.replaceChildren();
        history.replaceChildren();

        const realizedPnl = state.history.reduce((sum, item) => sum + (Number.isFinite(item.pnl) ? item.pnl : 0), 0);
        let unrealizedPnl = 0;
        let hasAllMarks = true;
        for (const pos of state.positions) {
          const mark = marks.get(pos.symbol);
          if (mark == null) hasAllMarks = false;
          else unrealizedPnl += pnlFor(pos, mark);
        }
        const equity = state.balance + unrealizedPnl;

        const addMetric = (label: string, val: string, tone = '') => {
          const card = doc.createElement('div');
          card.className = 'cp-metric';
          const k = doc.createElement('span');
          k.className = 'cp-muted';
          k.textContent = label;
          const v = doc.createElement('strong');
          if (tone) v.className = tone;
          v.textContent = val;
          card.append(k, v);
          accountBox.append(card);
        };
        addMetric(labels(ctx, 'Balance', 'موجودی'), fmtPrice(state.balance, 2));
        addMetric(
          labels(ctx, 'Equity (Sim)', 'اکوئیتی (شبیه‌سازی)'),
          hasAllMarks || !state.positions.length ? fmtPrice(equity, 2) : `${fmtPrice(equity, 2)}*`
        );
        addMetric(
          labels(ctx, 'Realized P&L', 'سود/زیان قطعی'),
          `${realizedPnl >= 0 ? '+' : ''}${fmtPrice(realizedPnl, 2)}`,
          realizedPnl >= 0 ? 'cp-positive' : 'cp-negative'
        );
        addMetric(
          labels(ctx, 'Unrealized P&L', 'سود/زیان شناور'),
          `${unrealizedPnl >= 0 ? '+' : ''}${fmtPrice(unrealizedPnl, 2)}`,
          unrealizedPnl >= 0 ? 'cp-positive' : 'cp-negative'
        );

        const title = (text: string) => {
          const el = doc.createElement('div');
          el.className = 'cp-section-title';
          el.textContent = text;
          return el;
        };

        positions.append(title(labels(ctx, 'Open positions', 'موقعیت‌های باز')));
        if (!state.positions.length) {
          const empty = doc.createElement('div');
          empty.className = 'cp-muted';
          empty.textContent = labels(ctx, 'No open positions.', 'موقعیت بازی نیست.');
          positions.append(empty);
        }
        for (const position of state.positions) {
          const dec = provider.getSymbolMeta(position.symbol)?.decimals ?? 4;
          const mark = marks.get(position.symbol) ?? null;
          const pnl = mark == null ? null : pnlFor(position, mark);
          const row = doc.createElement('div');
          row.className = 'cp-item';
          const main = doc.createElement('span');
          main.className = 'cp-item-main';
          const name = doc.createElement('span');
          name.className = 'cp-ticker';
          name.textContent = `${position.side.toUpperCase()} ${position.symbol}`;
          const detail = doc.createElement('span');
          detail.className = 'cp-desc';
          detail.textContent = `${position.quantity} @ ${fmtPrice(position.entryPrice, dec)} · SL ${fmtPrice(position.stopLoss, dec)} · TP ${fmtPrice(position.takeProfit, dec)}`;
          main.append(name, detail);

          const result = doc.createElement('span');
          result.className = `cp-price ${pnl == null ? '' : pnl >= 0 ? 'cp-positive' : 'cp-negative'}`;
          result.textContent = pnl == null ? '—' : `${pnl >= 0 ? '+' : ''}${fmtPrice(pnl, 2)}`;

          const actionsCol = doc.createElement('div');
          actionsCol.className = 'cp-actions-col';
          const editSlTp = makeButton(doc, 'SL/TP', () => {
            const nextSlRaw = window.prompt(
              labels(ctx, `Stop Loss for ${position.symbol} (empty to clear):`, `حد ضرر برای ${position.symbol} (خالی = حذف):`),
              position.stopLoss == null ? '' : String(position.stopLoss)
            );
            if (nextSlRaw === null) return;
            const nextTpRaw = window.prompt(
              labels(ctx, `Take Profit for ${position.symbol} (empty to clear):`, `حد سود برای ${position.symbol} (خالی = حذف):`),
              position.takeProfit == null ? '' : String(position.takeProfit)
            );
            if (nextTpRaw === null) return;
            const nSl = nextSlRaw.trim() === '' ? null : Number(nextSlRaw);
            const nTp = nextTpRaw.trim() === '' ? null : Number(nextTpRaw);
            position.stopLoss = nSl != null && Number.isFinite(nSl) && nSl > 0 ? nSl : null;
            position.takeProfit = nTp != null && Number.isFinite(nTp) && nTp > 0 ? nTp : null;
            persist();
            render();
          });
          const close = makeButton(doc, labels(ctx, 'Close', 'بستن'), () => {
            if (mark != null) {
              closePosition(position, mark, 'manual');
              render();
            } else {
              status.textContent = labels(ctx, 'Cannot close: live/bar price unavailable.', 'قیمت برای بستن در دسترس نیست.');
            }
          });
          actionsCol.append(editSlTp, close);
          row.append(main, result, actionsCol);
          positions.append(row);
        }

        pending.append(title(labels(ctx, 'Pending orders', 'سفارش‌های در انتظار')));
        if (!state.pending.length) {
          const empty = doc.createElement('div');
          empty.className = 'cp-muted';
          empty.textContent = labels(ctx, 'No pending orders.', 'سفارش انتظاری نیست.');
          pending.append(empty);
        }
        for (const order of state.pending) {
          const dec = provider.getSymbolMeta(order.symbol)?.decimals ?? 4;
          const row = doc.createElement('div');
          row.className = 'cp-item';
          const text = doc.createElement('span');
          text.className = 'cp-item-main';
          text.textContent = `${order.type.toUpperCase()} ${order.side.toUpperCase()} ${order.symbol} · ${order.quantity} @ ${fmtPrice(order.triggerPrice, dec)}`;
          const cancel = makeButton(
            doc,
            '×',
            () => {
              state.pending = state.pending.filter((item) => item.id !== order.id);
              persist();
              render();
            },
            'cp-button-danger'
          );
          cancel.setAttribute('aria-label', labels(ctx, 'Cancel order', 'لغو سفارش'));
          row.append(text, cancel);
          pending.append(row);
        }

        history.append(title(labels(ctx, 'Recent closed trades', 'معاملات بسته‌شدهٔ اخیر')));
        for (const trade of state.history.slice(0, 20)) {
          const dec = provider.getSymbolMeta(trade.symbol)?.decimals ?? 4;
          const row = doc.createElement('div');
          row.className = 'cp-item';
          const text = doc.createElement('span');
          text.className = 'cp-item-main';
          text.textContent = `${trade.side.toUpperCase()} ${trade.symbol} · ${fmtPrice(trade.entryPrice, dec)} → ${fmtPrice(trade.exitPrice, dec)} (${trade.reason})`;
          const result = doc.createElement('span');
          result.className = `cp-price ${trade.pnl >= 0 ? 'cp-positive' : 'cp-negative'}`;
          result.textContent = `${trade.pnl >= 0 ? '+' : ''}${fmtPrice(trade.pnl, 2)}`;
          row.append(text, result);
          history.append(row);
        }
        if (!state.history.length) {
          const empty = doc.createElement('div');
          empty.className = 'cp-muted';
          empty.textContent = labels(ctx, 'Closed trades will appear here.', 'معاملات بسته‌شده اینجا می‌آیند.');
          history.append(empty);
        }

        status.textContent = labels(
          ctx,
          'Simulated Paper Trading (local browser storage only; never sent to a broker or mixed with Backtest/Journal). P/L = price diff × qty in quote units; fees/currency conversion excluded.',
          'شبیه‌ساز پیپر تریدینگ (فقط ذخیره محلی مرورگر؛ هرگز به بروکر یا ژورنال/بکتست ارسال نمی‌شود). سود/زیان بر اساس اختلاف قیمت × حجم بدون کارمزد و تبدیل ارز محاسبه می‌شود.'
        );
      };

      const submit = async (side: Side) => {
        const qty = Number(quantity.value);
        if (!Number.isFinite(qty) || qty <= 0) {
          status.textContent = labels(ctx, 'Enter a quantity greater than zero.', 'حجم باید بیشتر از صفر باشد.');
          return;
        }
        const symbol = provider.resolveAlias(ctx.symbol);
        if (state.positions.length + state.pending.length >= 40) {
          status.textContent = labels(ctx, 'The paper account is limited to 40 active orders or positions.', 'حساب پیپر حداکثر ۴۰ سفارش یا موقعیت فعال دارد.');
          return;
        }
        const selectedType = orderType.value as EntryType;
        const triggerPrice = Number(trigger.value);
        const slValue = Number(sl.value);
        const tpValue = Number(tp.value);
        const stopLoss = Number.isFinite(slValue) && sl.value ? slValue : null;
        const takeProfit = Number.isFinite(tpValue) && tp.value ? tpValue : null;

        if (selectedType !== 'market' && (!Number.isFinite(triggerPrice) || triggerPrice <= 0)) {
          status.textContent = labels(ctx, 'Enter a valid trigger price.', 'قیمت فعال‌سازی معتبر وارد کنید.');
          return;
        }

        const id = `paper-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        if (selectedType === 'market') {
          const ref = await provider.getReferenceQuote(symbol, 0);
          if (!ref) {
            status.textContent = labels(ctx, 'No quote or bar price is available for this symbol.', 'مظنه یا کندل معتبری برای این نماد دریافت نشد.');
            return;
          }
          state.positions = [
            ...state.positions,
            {
              id,
              symbol,
              side,
              quantity: qty,
              entryPrice: ref.price,
              stopLoss,
              takeProfit,
              openedAt: Date.now()
            }
          ];
          marks.set(symbol, ref.price);
          persist();
          render();
          return;
        }

        state.pending = [
          ...state.pending,
          {
            id,
            symbol,
            side,
            type: selectedType,
            quantity: qty,
            triggerPrice,
            stopLoss,
            takeProfit,
            createdAt: Date.now()
          }
        ];
        persist();
        trigger.value = '';
        render();
      };

      const refreshMarks = async () => {
        if (disposed) return;
        const syms = [
          ...new Set([
            ...state.positions.map((item) => item.symbol),
            ...state.pending.map((item) => item.symbol)
          ])
        ];
        if (!syms.length) return;
        activeAbort?.abort();
        const controller = new AbortController();
        activeAbort = controller;

        const next = await Promise.all(
          syms.map(async (symbol) => [symbol, await provider.getReferenceQuote(symbol, 0, controller.signal)] as const)
        );
        if (disposed || controller.signal.aborted) return;

        for (const [symbol, ref] of next) {
          if (ref) marks.set(symbol, ref.price);
        }
        for (const order of [...state.pending]) {
          const price = marks.get(order.symbol);
          if (price == null) continue;
          const shouldFill =
            order.type === 'limit'
              ? order.side === 'long'
                ? price <= order.triggerPrice
                : price >= order.triggerPrice
              : order.side === 'long'
                ? price >= order.triggerPrice
                : price <= order.triggerPrice;
          if (!shouldFill) continue;
          state.pending = state.pending.filter((item) => item.id !== order.id);
          state.positions = [
            ...state.positions,
            {
              id: order.id,
              symbol: order.symbol,
              side: order.side,
              quantity: order.quantity,
              entryPrice: price,
              stopLoss: order.stopLoss,
              takeProfit: order.takeProfit,
              openedAt: Date.now()
            }
          ];
        }
        for (const position of [...state.positions]) {
          const price = marks.get(position.symbol);
          if (price == null) continue;
          const stopped =
            position.side === 'long'
              ? position.stopLoss != null && price <= position.stopLoss
              : position.stopLoss != null && price >= position.stopLoss;
          const targeted =
            position.side === 'long'
              ? position.takeProfit != null && price >= position.takeProfit
              : position.takeProfit != null && price <= position.takeProfit;
          if (stopped || targeted) closePosition(position, price, stopped ? 'stop-loss' : 'take-profit');
        }
        persist();
        render();
      };

      const refreshTimer = () => {
        const open = ctx.panels.openId() === 'chartise-paper-trading';
        if (open && !timer) {
          timer = setInterval(() => void refreshMarks(), 15_000);
          void refreshMarks();
        } else if (!open && timer) {
          activeAbort?.abort();
          clearInterval(timer);
          timer = null;
        }
      };

      const offPanels = ctx.panels.onDidChange(refreshTimer);
      let offLocale: () => void = () => {};
      const bindChart = (chart: typeof ctx.chart) => {
        offLocale();
        offLocale = chart.on('locale:changed', render);
      };
      try { bindChart(ctx.chart); } catch { /* onChart binds once active cell exists */ }
      refreshTimer();
      render();

      return {
        onChart(chart) {
          bindChart(chart);
        },
        onOpen() {
          void refreshMarks();
        },
        destroy() {
          disposed = true;
          activeAbort?.abort();
          offPanels();
          offLocale();
          if (timer) clearInterval(timer);
        }
      } satisfies SidePanelHandle;
    }
  });

  const unregisterBacktest = registerChartiseBacktestPanel(provider);

  return () => {
    unregisterWatch();
    unregisterReplay();
    unregisterPaper();
    unregisterBacktest();
  };
}
