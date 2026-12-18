import { msg } from '../../src/core/i18n/message';
import { registerIcon, svg16 } from '../../src/core/icons';
import {
  registerSidePanel,
  type SidePanelHandle,
  type WidgetContext
} from '../../src/plugin';
import type { ChartisePublicProvider, ChartisePublicSymbolMeta } from './chartiseProvider';
import type { WorkspaceWidgetContext } from '../../src/workspace';
import { paperPnl, replayExit } from './paperMath';
import type { OHLCV } from '../../src/core/model/ohlcv';
import { isFreshQuote, type PublicQuote } from './marketData';

const WATCH_KEY = 'chartise-public-market-watch-v1';
const PAPER_KEY = 'chartise-public-paper-v1';

type Side = 'long' | 'short';
type EntryType = 'market' | 'limit' | 'stop';

interface PaperPosition {
  id: string;
  symbol: string;
  side: Side;
  quantity: number;
  entryPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  openedAt: number;
  feeBps?: number;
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
  feeBps?: number;
}
interface ClosedTrade extends PaperPosition {
  exitPrice: number;
  closedAt: number;
  pnl: number;
  reason: string;
}
interface PaperState {
  positions: PaperPosition[];
  pending: PendingOrder[];
  history: ClosedTrade[];
}

const labels = (ctx: WidgetContext, en: string, fa: string): string =>
  ctx.i18n.direction === 'rtl' ? fa : en;

function panelStyle(doc: Document): void {
  if (doc.getElementById('chartise-public-panels-style')) return;
  const style = doc.createElement('style');
  style.id = 'chartise-public-panels-style';
  style.textContent = `
    .cp-panel { display:flex; flex-direction:column; gap:12px; height:100%; min-height:0; padding:12px; color:var(--vela-fg, #e2e8f0); font:12px/1.45 system-ui,sans-serif; }
    .cp-panel * { box-sizing:border-box; }
    .cp-row { display:flex; align-items:center; gap:8px; min-width:0; }
    .cp-row > * { min-width:0; }
    .cp-muted { color:#94a3b8; }
    .cp-input,.cp-select { width:100%; min-height:34px; padding:6px 8px; border:1px solid rgba(148,163,184,.28); border-radius:6px; background:#17191e; color:inherit; font:inherit; }
    .cp-button { min-height:32px; padding:5px 9px; border:1px solid rgba(148,163,184,.28); border-radius:6px; background:#20232a; color:inherit; font:inherit; cursor:pointer; white-space:nowrap; }
    .cp-button:hover { background:#2c3039; }
    .cp-button-primary { border-color:rgba(7,129,254,.6); background:rgba(7,129,254,.2); }
    .cp-button-danger { color:#fb7185; }
    .cp-list { display:flex; flex-direction:column; gap:4px; min-height:0; overflow:auto; }
    .cp-item { display:grid; grid-template-columns:minmax(0,1fr) auto auto; align-items:center; gap:6px; padding:7px; border:1px solid rgba(148,163,184,.12); border-radius:6px; }
    .cp-item-main { display:flex; flex-direction:column; min-width:0; cursor:pointer; }
    .cp-ticker { font-weight:700; }
    .cp-desc { overflow:hidden; color:#94a3b8; text-overflow:ellipsis; white-space:nowrap; font-size:10px; }
    .cp-price { text-align:end; font-variant-numeric:tabular-nums; white-space:nowrap; }
    .cp-suggestions { display:flex; flex-direction:column; max-height:190px; overflow:auto; }
    .cp-suggestion { display:flex; justify-content:space-between; gap:8px; padding:6px; border:0; border-bottom:1px solid rgba(148,163,184,.12); background:transparent; color:inherit; text-align:start; cursor:pointer; }
    .cp-grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
    .cp-section { display:flex; flex-direction:column; gap:8px; }
    .cp-section-title { font-weight:700; }
    .cp-scroll { min-height:0; overflow:auto; }
    .cp-positive { color:#34d399; }
    .cp-negative { color:#fb7185; }
    .cp-badge { padding:2px 6px; border:1px solid rgba(148,163,184,.2); border-radius:999px; color:#94a3b8; font-size:10px; white-space:nowrap; }
    .cp-empty { padding:12px 4px; color:#94a3b8; text-align:center; }
    .cp-toolbar { display:flex; flex-wrap:wrap; gap:6px; }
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
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be disabled */ }
}

const fmtPrice = (price: number | null | undefined): string =>
  price == null || !Number.isFinite(price) ? '—' : price.toLocaleString('en-US', { maximumFractionDigits: 6 });

export function registerChartisePublicPanels(provider: ChartisePublicProvider): () => void {
  const readQuote = async (symbol: string, maxAgeMs = 5000) => provider.getQuote(symbol, maxAgeMs);

  registerIcon('chartise-market-watch', svg16('<path d="M2 3.5h12M2 8h8M2 12.5h6"/><circle cx="12" cy="11.5" r="2.2"/><path d="M13.6 13.1 15 14.5"/>'));
  registerIcon('chartise-paper-trading', svg16('<path d="M2 4.5h12v8H2z"/><path d="M5 2.5v2M11 2.5v2M4 8.5h3M4 10.5h6"/>'));

  const unregisterWatch = registerSidePanel({
    id: 'chartise-market-watch',
    title: msg('chartise.marketWatch.title', 'Market Watch'),
    icon: 'chartise-market-watch',
    order: 20,
    width: 310,
    resizable: true,
    minWidth: 250,
    maxWidth: 440,
    mount(ctx, body) {
      panelStyle(body.ownerDocument);
      const doc = body.ownerDocument;
      const root = doc.createElement('div');
      root.className = 'cp-panel';
      const search = doc.createElement('input');
      search.className = 'cp-input';
      search.type = 'search';
      search.placeholder = labels(ctx, 'Search symbols', 'جستجوی نمادها');
      const suggestions = doc.createElement('div');
      suggestions.className = 'cp-suggestions';
      const list = doc.createElement('div');
      list.className = 'cp-list cp-scroll';
      root.append(search, suggestions, list);
      body.replaceChildren(root);

      const catalogPromise = provider.loadCatalog();
      let symbols = safeRead<string[]>(WATCH_KEY, ['XAUUSD', 'EURUSD', 'BTCUSD', 'US30', 'NAS100']);
      symbols = Array.isArray(symbols) ? [...new Set(symbols.filter(s => typeof s === "string").map((s) => provider.resolveAlias(s)))].slice(0, 20) : ['XAUUSD', 'EURUSD', 'BTCUSD', 'US30', 'NAS100'];
      const listsKey = 'chartise-public-watchlists-v2';
      type WatchList = { name: string; symbols: string[] };
      const loaded = safeRead<WatchList[]>(listsKey, []);
      const watchlists: WatchList[] = Array.isArray(loaded) ? loaded.filter(x => x && typeof x.name === 'string' && Array.isArray(x.symbols)).slice(0, 8).map(x => ({
        name: x.name.slice(0, 40), symbols: [...new Set(x.symbols.filter(s => typeof s === 'string').map(s => provider.resolveAlias(s)))].slice(0, 20)
      })) : [];
      if (!watchlists.length) watchlists.push({ name: labels(ctx, 'Watchlist', 'دیده‌بان'), symbols });
      let selectedList = 0;
      symbols = watchlists[0]!.symbols;
      let listRevision = 0;
      const saveLists = () => { watchlists[selectedList]!.symbols = symbols; safeWrite(listsKey, watchlists); };
      const listPicker = doc.createElement('select');
      listPicker.className = 'cp-select';
      listPicker.setAttribute('aria-label', labels(ctx, 'Watchlists', 'دیده‌بان‌ها'));
      const sort = doc.createElement('select');
      sort.className = 'cp-select';
      sort.setAttribute('aria-label', labels(ctx, 'Sort symbols', 'مرتب‌سازی نمادها'));
      for (const [value, name] of [['manual', labels(ctx, 'Added order', 'ترتیب افزودن')], ['symbol', labels(ctx, 'Symbol A–Z', 'نام نماد')], ['spread', labels(ctx, 'Spread (low first)', 'اسپرد (کم به زیاد)')]] as const) {
        const option = doc.createElement('option'); option.value = value; option.textContent = name; sort.append(option);
      }
      const renderLists = () => {
        listPicker.replaceChildren(...watchlists.map((entry, i) => { const o = doc.createElement('option'); o.value = String(i); o.textContent = entry.name; return o; }));
        listPicker.value = String(selectedList);
      };
      const switchList = () => { symbols = watchlists[selectedList]!.symbols; listRevision++; quotes.clear(); renderLists(); void renderRows(); void refreshQuotes(); };
      listPicker.onchange = () => { saveLists(); selectedList = Number(listPicker.value); switchList(); };
      sort.onchange = () => void renderRows();
      const createList = makeButton(doc, '+', () => {
        if (watchlists.length >= 8) { ctx.toast(labels(ctx, 'Maximum 8 lists.', 'حداکثر ۸ دیده‌بان.'), 'error'); return; }
        const name = window.prompt(labels(ctx, 'Watchlist name', 'نام دیده‌بان'))?.trim().slice(0, 40);
        if (!name || watchlists.some(x => x.name === name)) return;
        saveLists(); watchlists.push({ name, symbols: [] }); selectedList = watchlists.length - 1; switchList(); saveLists();
      });
      createList.setAttribute('aria-label', labels(ctx, 'Create watchlist', 'ایجاد دیده‌بان'));
      const deleteList = makeButton(doc, '×', () => {
        if (watchlists.length < 2 || !window.confirm(labels(ctx, 'Delete this watchlist?', 'این دیده‌بان حذف شود؟'))) return;
        watchlists.splice(selectedList, 1); selectedList = 0; switchList(); saveLists();
      });
      deleteList.setAttribute('aria-label', labels(ctx, 'Delete watchlist', 'حذف دیده‌بان'));
      const listControls = doc.createElement('div'); listControls.className = 'cp-row'; listControls.append(listPicker, createList, deleteList);
      root.prepend(listControls, sort); renderLists();
      let quotes = new Map<string, PublicQuote | null>();
      let watchBusy = false;
      let watchOffset = 0;
      const workspaceReplay = (ctx as WorkspaceWidgetContext).replay;
      let timer: ReturnType<typeof setInterval> | null = null;
      let disposed = false;

      const refreshQuotes = async () => {
        if (watchBusy || disposed || workspaceReplay.state.active) return;
        watchBusy = true;
        const revision = listRevision;
        const snapshot = [...symbols.slice(watchOffset), ...symbols.slice(0, watchOffset)];
        watchOffset = (watchOffset + 6) % Math.max(symbols.length, 1);
        const next = new Map<string, PublicQuote | null>();
        try {
          for (let i = 0; i < snapshot.length; i += 3) await Promise.all(snapshot.slice(i, i + 3).map(async (symbol) => next.set(symbol, await readQuote(symbol, 15_000))));
        } finally { watchBusy = false; }
        if (disposed) return;
        if (revision !== listRevision) { void refreshQuotes(); return; }
        quotes = next;
        renderRows();
      };

      const renderSuggestions = async () => {
        suggestions.replaceChildren();
        const query = search.value.trim().toUpperCase();
        if (query.length < 1) return;
        const catalog = await catalogPromise;
        const matches = catalog.filter((item) =>
          item.symbol.toUpperCase().includes(query) ||
          item.displayName.toUpperCase().includes(query) ||
          item.displayNameFa.includes(query) ||
          item.aliases.some((alias) => alias.toUpperCase().includes(query))
        ).slice(0, 12);
        for (const item of matches) {
          const row = doc.createElement('button');
          row.type = 'button';
          row.className = 'cp-suggestion';
          const title = doc.createElement('span');
          title.textContent = item.symbol;
          const description = doc.createElement('span');
          description.className = 'cp-muted';
          description.textContent = ctx.i18n.direction === 'rtl' ? item.displayNameFa : item.displayName;
          row.append(title, description);
          row.addEventListener('click', () => {
            if (!symbols.includes(item.symbol) && symbols.length < 20) {
              symbols = [...symbols, item.symbol];
              saveLists();
              search.value = '';
              suggestions.replaceChildren();
              renderRows();
              void refreshQuotes();
            }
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
        list.replaceChildren();
        if (!symbols.length) {
          const empty = doc.createElement('div');
          empty.className = 'cp-empty';
          empty.textContent = labels(ctx, 'Your watchlist is empty. Search to add a symbol.', 'فهرست خالی است؛ برای افزودن نماد جستجو کنید.');
          list.append(empty);
          return;
        }
        const sorted = [...symbols];
        if (sort.value === 'symbol') sorted.sort((a,b) => a.localeCompare(b));
        if (sort.value === 'spread' && !workspaceReplay.state.active) {
          const spread = (symbol: string) => { const q = quotes.get(symbol); return q?.ask != null && q.bid != null && isFreshQuote(q) ? q.ask - q.bid : Infinity; };
          sorted.sort((a,b) => spread(a) - spread(b));
        }
        for (const symbol of sorted) {
          const meta: ChartisePublicSymbolMeta | undefined = catalog.find((item) => item.symbol === symbol);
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
          desc.textContent = ctx.i18n.direction === 'rtl' ? meta?.displayNameFa ?? '' : meta?.displayName ?? '';
          main.append(ticker, desc);
          main.addEventListener('click', () => ctx.setSymbol(symbol));
          const price = doc.createElement('span');
          price.className = 'cp-price';
          const quote = workspaceReplay.state.active ? null : quotes.get(symbol);
          price.textContent = fmtPrice(quote?.bid ?? quote?.last) + (quote && !isFreshQuote(quote) ? ' · ' + labels(ctx, 'stale', 'قدیمی') : '');
          const detail = doc.createElement('span');
          detail.className = 'cp-desc';
          detail.textContent = workspaceReplay.state.active ? labels(ctx, 'Live quotes hidden during replay', 'قیمت زنده در ریپلی مخفی است') : `Bid ${fmtPrice(quote?.bid)} · Ask ${fmtPrice(quote?.ask)} · Δ ${fmtPrice(quote?.bid != null && quote.ask != null ? quote.ask - quote.bid : null)}`;
          detail.style.gridColumn = '1 / -1';
          if (quote) {
            price.title = `Bid ${fmtPrice(quote.bid)} · Ask ${fmtPrice(quote.ask)} · Spread ${fmtPrice(quote.bid != null && quote.ask != null ? quote.ask - quote.bid : null)} · ${new Date(quote.updatedAt).toLocaleString()}`;
            if (!isFreshQuote(quote)) price.classList.add('cp-muted');
          }
          const remove = makeButton(doc, '×', () => {
            symbols = symbols.filter((item) => item !== symbol);
            saveLists();
            renderRows();
          }, 'cp-button-danger');
          remove.setAttribute('aria-label', labels(ctx, `Remove ${symbol}`, `حذف ${symbol}`));
          row.append(main, price, remove, detail);
          list.append(row);
        }
      };

      const offReplayStart = workspaceReplay.on('replay:start', () => void renderRows());
      const offReplayEnd = workspaceReplay.on('replay:end', () => void refreshQuotes());
      search.addEventListener('input', () => void renderSuggestions());
      const offLocale = ctx.chart.on('locale:changed', () => {
        search.placeholder = labels(ctx, 'Search symbols', 'جستجوی نمادها');
        void renderRows();
        void renderSuggestions();
      });
      const offPanels = ctx.panels.onDidChange(() => {
        if (ctx.panels.openId() === 'chartise-market-watch') {
          if (!timer) timer = setInterval(() => void refreshQuotes(), 30_000);
          void refreshQuotes();
        } else if (timer) {
          clearInterval(timer);
          timer = null;
        }
      });
      void renderRows();
      if (ctx.panels.openId() === 'chartise-market-watch') {
        timer = setInterval(() => void refreshQuotes(), 30_000);
        void refreshQuotes();
      }

      return {
        onOpen() { void refreshQuotes(); },
        destroy() {
          disposed = true;
          offPanels();
          offReplayStart(); offReplayEnd();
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
    width: 300,
    resizable: true,
    minWidth: 260,
    maxWidth: 420,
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
      const delay = doc.createElement('select');
      delay.className = 'cp-select';
      for (const [ms, title] of ([[2000, '0.5×'], [1000, '1×'], [500, '2×'], [250, '4×'], [125, '8×']] as const)) {
        const option = doc.createElement('option');
        option.value = String(ms);
        option.textContent = title;
        delay.append(option);
      }
      const controls = doc.createElement('div');
      controls.className = 'cp-toolbar';
      const status = doc.createElement('div');
      status.className = 'cp-muted';
      const start = makeButton(doc, labels(ctx, 'Start from date', 'شروع از تاریخ'), () => void startReplay(), 'cp-button-primary');
      const step = makeButton(doc, labels(ctx, 'Step', 'یک کندل جلو'), () => { (ctx as WorkspaceWidgetContext).replay.step(); renderState(); });
      const play = makeButton(doc, labels(ctx, 'Play', 'پخش'), () => {
        const state = (ctx as WorkspaceWidgetContext).replay.state;
        if (state.playing) (ctx as WorkspaceWidgetContext).replay.pause();
        else (ctx as WorkspaceWidgetContext).replay.play(Number(delay.value));
        renderState();
      });
      const stop = makeButton(doc, labels(ctx, 'Stop', 'توقف'), () => { (ctx as WorkspaceWidgetContext).replay.stop(); renderState(); }, 'cp-button-danger');
      controls.append(start, step, play, stop);
      root.append(range, date, delay, controls, status);
      body.replaceChildren(root);

      const replay = () => (ctx as WorkspaceWidgetContext).replay;
      let offChart: Array<() => void> = [];
      const renderState = () => {
        const state = replay().state;
        const bounds = replay().bounds;
        if (bounds) {
          range.textContent = labels(ctx, 'Loaded history', 'بازهٔ دادهٔ بارگذاری‌شده') + ': ' +
            new Date(bounds.first).toLocaleString() + ' — ' + new Date(bounds.last).toLocaleString();
        } else {
          range.textContent = labels(ctx, 'Waiting for chart history…', 'در انتظار دادهٔ چارت…');
        }
        play.textContent = state.playing ? labels(ctx, 'Pause', 'مکث') : labels(ctx, 'Play', 'پخش');
        step.disabled = !state.active || state.remaining <= 0;
        stop.disabled = !state.active;
        status.textContent = state.active
          ? `${labels(ctx, 'Replay', 'ریپلی')}: ${state.cursorTime ? new Date(state.cursorTime).toLocaleString() : '…'} · ${state.remaining} ${labels(ctx, 'bars left', 'کندل باقی‌مانده')}`
          : labels(ctx, 'Replay is stopped', 'ریپلی متوقف است');
      };
      let offLocale: () => void = () => {};
      const bindChart = (chart: typeof ctx.chart) => {
        offChart.forEach((off) => off());
        offLocale();
        offLocale = chart.on('locale:changed', renderState);
        offChart = [
          replay().on('replay:start', renderState),
          replay().on('replay:step', renderState),
          replay().on('replay:play', renderState),
          replay().on('replay:pause', renderState),
          replay().on('replay:end', renderState),
          chart.on('market:changed', renderState)
        ];
        renderState();
      };
      delay.addEventListener('change', () => { if (replay().state.playing) replay().play(Number(delay.value)); });
      const startReplay = async () => {
        const from = new Date(date.value).getTime();
        if (!Number.isFinite(from)) {
          status.textContent = labels(ctx, 'Choose a valid date and time.', 'تاریخ و ساعت معتبر انتخاب کنید.');
          return;
        }
        start.disabled = true;
        try {
          await replay().start({ from });
          renderState();
          if (!replay().state.active) status.textContent = labels(ctx, 'No history available at the selected time.', 'داده تاریخی برای زمان انتخابی موجود نیست.');
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : labels(ctx, 'Replay could not start.', 'ریپلی شروع نشد.');
        } finally {
          start.disabled = false;
        }
      };
      bindChart(ctx.chart);
      const onChart = (chart: typeof ctx.chart) => bindChart(chart);
      return {
        onChart,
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
    width: 360,
    resizable: true,
    minWidth: 290,
    maxWidth: 520,
    mount(ctx, body) {
      panelStyle(body.ownerDocument);
      const doc = body.ownerDocument;
      const root = doc.createElement('div');
      root.className = 'cp-panel';
      const orderType = doc.createElement('select');
      orderType.className = 'cp-select';
      for (const [value, title] of ([['market', 'Market order'], ['limit', 'Limit order'], ['stop', 'Stop order']] as const)) {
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
      trigger.placeholder = labels(ctx, 'Limit / stop price', 'قیمت سفارش محدود/توقف');
      const fees = doc.createElement('input');
      fees.className = 'cp-input'; fees.type = 'number'; fees.min = '0'; fees.max = '1000'; fees.step = 'any'; fees.value = '0';
      fees.title = labels(ctx, 'Commission (basis points per side)', 'کارمزد هر سمت (واحد پایه)');
      fees.setAttribute('aria-label', fees.title);
      const sl = doc.createElement('input');
      sl.className = 'cp-input';
      sl.type = 'number';
      sl.step = 'any';
      sl.placeholder = labels(ctx, 'Stop loss (optional)', 'حد ضرر (اختیاری)');
      const tp = doc.createElement('input');
      tp.className = 'cp-input';
      tp.type = 'number';
      tp.step = 'any';
      tp.placeholder = labels(ctx, 'Take profit (optional)', 'حد سود (اختیاری)');
      const status = doc.createElement('div');
      status.className = 'cp-muted';
      const positions = doc.createElement('div');
      positions.className = 'cp-section cp-scroll';
      const pending = doc.createElement('div');
      pending.className = 'cp-section cp-scroll';
      const history = doc.createElement('div');
      history.className = 'cp-section cp-scroll';
      const submitLong = makeButton(doc, labels(ctx, 'Buy / Long', 'خرید / لانگ'), () => void submit('long'), 'cp-button-primary');
      const submitShort = makeButton(doc, labels(ctx, 'Sell / Short', 'فروش / شورت'), () => void submit('short'));
      const controls = doc.createElement('div');
      controls.className = 'cp-grid';
      controls.append(orderType, quantity, trigger, sl, tp, fees);
      const tradeButtons = doc.createElement('div');
      tradeButtons.className = 'cp-row';
      tradeButtons.append(submitLong, submitShort);
      root.append(controls, tradeButtons, status, positions, pending, history);
      body.replaceChildren(root);

      let state = safeRead<PaperState>(PAPER_KEY, { positions: [], pending: [], history: [] });
      if (!state || typeof state !== 'object') state = { positions: [], pending: [], history: [] };
      if (!Array.isArray(state.positions)) state.positions = [];
      if (!Array.isArray(state.pending)) state.pending = [];
      if (!Array.isArray(state.history)) state.history = [];
      const liveState = state;
      let inReplay = false;
      let replayBar: OHLCV | null = null;
      let replaySymbol = '';
      let replayTimeframe = '';
      let submitting = false;
      let refreshing = false;
      let generation = 0;
      const replay = (ctx as WorkspaceWidgetContext).replay;
      let marks = new Map<string, PublicQuote>();
      let timer: ReturnType<typeof setInterval> | null = null;
      let disposed = false;

      const pnlFor = (position: PaperPosition, price: number): number =>
        paperPnl(position.side, position.quantity, position.entryPrice, price, position.feeBps ?? 0);
      const persist = () => { if (!inReplay) safeWrite(PAPER_KEY, state); };
      const closePosition = (position: PaperPosition, price: number, reason: string) => {
        if (!state.positions.some(p => p.id === position.id)) return;
        const pnl = pnlFor(position, price);
        state.positions = state.positions.filter((item) => item.id !== position.id);
        state.history = [{ ...position, exitPrice: price, closedAt: inReplay ? replayBar!.time : Date.now(), pnl, reason }, ...state.history].slice(0, 100);
        persist();
      };

      const localizeControls = () => {
        const optionLabels = ctx.i18n.direction === 'rtl'
          ? ['سفارش بازار', 'سفارش محدود', 'سفارش توقف']
          : ['Market order', 'Limit order', 'Stop order'];
        [...orderType.options].forEach((option, index) => { option.textContent = optionLabels[index] ?? option.value; });
        trigger.placeholder = labels(ctx, 'Limit / stop price', 'قیمت سفارش محدود/توقف');
        sl.placeholder = labels(ctx, 'Stop loss (optional)', 'حد ضرر (اختیاری)');
        tp.placeholder = labels(ctx, 'Take profit (optional)', 'حد سود (اختیاری)');
        submitLong.textContent = labels(ctx, 'Buy / Long', 'خرید / لانگ');
        submitShort.textContent = labels(ctx, 'Sell / Short', 'فروش / شورت');
      };

      const render = () => {
        localizeControls();
        positions.replaceChildren();
        pending.replaceChildren();
        history.replaceChildren();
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
          const quote = marks.get(position.symbol);
          const mark = inReplay ? (position.symbol === replaySymbol ? replayBar?.close ?? null : null) : isFreshQuote(quote ?? null) ? (position.side === 'long' ? quote!.bid : quote!.ask) : null;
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
          detail.textContent = `${position.quantity} @ ${fmtPrice(position.entryPrice)} · SL ${fmtPrice(position.stopLoss)} · TP ${fmtPrice(position.takeProfit)}`;
          main.append(name, detail);
          const result = doc.createElement('span');
          result.className = `cp-price ${pnl == null ? '' : pnl >= 0 ? 'cp-positive' : 'cp-negative'}`;
          result.textContent = pnl == null ? '—' : `${pnl >= 0 ? '+' : ''}${fmtPrice(pnl)}`;
          const close = makeButton(doc, labels(ctx, 'Close', 'بستن'), () => {
            const current = marks.get(position.symbol);
            const closePrice = inReplay ? (position.symbol === replaySymbol ? replayBar?.close ?? null : null) : isFreshQuote(current ?? null) ? (position.side === 'long' ? current!.bid : current!.ask) : null;
            if (closePrice != null) { closePosition(position, closePrice, 'manual'); render(); }
            else status.textContent = labels(ctx, 'No fresh execution price.', 'قیمت معتبر برای بستن موجود نیست.');
          });
          row.append(main, result, close);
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
          const row = doc.createElement('div');
          row.className = 'cp-item';
          const text = doc.createElement('span');
          text.className = 'cp-item-main';
          text.textContent = `${order.type.toUpperCase()} ${order.side.toUpperCase()} ${order.symbol} · ${order.quantity} @ ${fmtPrice(order.triggerPrice)}`;
          const cancel = makeButton(doc, '×', () => {
            state.pending = state.pending.filter((item) => item.id !== order.id);
            persist();
            render();
          }, 'cp-button-danger');
          cancel.setAttribute('aria-label', labels(ctx, 'Cancel order', 'لغو سفارش'));
          row.append(text, cancel);
          pending.append(row);
        }
        history.append(title(labels(ctx, 'Recent closed trades', 'معاملات بسته‌شدهٔ اخیر')));
        for (const trade of state.history.slice(0, 20)) {
          const row = doc.createElement('div');
          row.className = 'cp-item';
          const text = doc.createElement('span');
          text.className = 'cp-item-main';
          text.textContent = `${trade.side.toUpperCase()} ${trade.symbol} · ${fmtPrice(trade.entryPrice)} → ${fmtPrice(trade.exitPrice)}`;
          const result = doc.createElement('span');
          result.className = `cp-price ${trade.pnl >= 0 ? 'cp-positive' : 'cp-negative'}`;
          result.textContent = `${trade.pnl >= 0 ? '+' : ''}${fmtPrice(trade.pnl)}`;
          row.append(text, result);
          history.append(row);
        }
        if (!state.history.length) {
          const empty = doc.createElement('div');
          empty.className = 'cp-muted';
          empty.textContent = labels(ctx, 'Closed trades will appear here.', 'معاملات بسته‌شده اینجا می‌آیند.');
          history.append(empty);
        }
        status.textContent = inReplay
          ? labels(ctx, 'Separate replay simulation. Step one candle before placing a market order. Uses revealed OHLC only; stop wins ambiguous bars. Live account is paused. Replay orders are session-only.', 'شبیه‌سازی مستقل ریپلی؛ پیش از سفارش بازار یک کندل جلو بروید. فقط OHLC آشکارشده؛ در کندل مبهم حد ضرر مقدم است. حساب زنده متوقف است و سفارش‌های ریپلی فقط در نشست فعلی هستند.')
          : labels(ctx, 'Browser-only simulation, not a broker. Quantity in units, fee in basis points per side. P/L in symbol quote units; no conversion. Execution runs while page is open.', 'شبیه‌سازی مرورگری، نه کارگزاری. حجم به واحد و کارمزد به واحد پایه در هر سمت. سود و زیان در واحد مظنهٔ نماد؛ بدون تبدیل ارز. اجرا فقط در صفحه باز.');
      };

      const submit = async (side: Side) => {
        if (submitting) return;
        submitting = true;
        submitLong.disabled = submitShort.disabled = true;
        try {
        const generationAtSubmit = generation;
        const feeBps = Number(fees.value);
        if (!Number.isFinite(feeBps) || feeBps < 0 || feeBps > 1000) { status.textContent = labels(ctx, 'Invalid commission.', 'کارمزد نامعتبر.'); return; }
        const qty = Number(quantity.value);
        if (!Number.isFinite(qty) || qty <= 0 || qty > 1e9) {
          status.textContent = labels(ctx, 'Enter a quantity greater than zero.', 'حجم باید بیشتر از صفر باشد.');
          return;
        }
        const symbol = provider.resolveAlias(ctx.symbol);
        if (inReplay && (symbol !== replaySymbol || ctx.chart.market.timeframe !== replayTimeframe || !replayBar)) { status.textContent = labels(ctx, 'Step one candle in the original replay market first.', 'ابتدا در بازار اصلی ریپلی یک کندل جلو بروید.'); return; }
        if (state.positions.length + state.pending.length >= 20) {
          status.textContent = labels(ctx, 'The paper account is limited to 20 active orders or positions.', 'حساب پیپر حداکثر ۲۰ سفارش یا موقعیت فعال دارد.');
          return;
        }
        const activeSymbols = new Set([...state.positions.map((item) => item.symbol), ...state.pending.map((item) => item.symbol)]);
        if (!activeSymbols.has(symbol) && activeSymbols.size >= 10) {
          status.textContent = labels(ctx, 'The paper account can track up to 10 symbols at once.', 'حساب پیپر هم‌زمان حداکثر ۱۰ نماد را دنبال می‌کند.');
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
        if ((stopLoss != null && stopLoss <= 0) || (takeProfit != null && takeProfit <= 0)) { status.textContent = labels(ctx, 'Stops must be positive.', 'حد سود و ضرر باید مثبت باشند.'); return; }
        const validStops = (entry: number) => (stopLoss == null || (side === 'long' ? stopLoss < entry : stopLoss > entry)) && (takeProfit == null || (side === 'long' ? takeProfit > entry : takeProfit < entry));
        if (selectedType !== 'market' && !validStops(triggerPrice)) { status.textContent = labels(ctx, 'Invalid stop or target for this side.', 'حد سود یا ضرر نامعتبر است.'); return; }
        const id = crypto.randomUUID();
        if (selectedType === 'market') {
          const quote = inReplay ? null : await readQuote(symbol, 0);
          if (disposed || generationAtSubmit !== generation || provider.resolveAlias(ctx.symbol) !== symbol) return;
          const price = inReplay ? replayBar?.close ?? null : isFreshQuote(quote) ? (side === 'long' ? quote.ask : quote.bid) : null;
          if (price == null) {
            status.textContent = labels(ctx, 'No quote is available for this symbol.', 'برای این نماد مظنه‌ای دریافت نشد.');
            return;
          }
          if (!validStops(price)) { status.textContent = labels(ctx, 'Invalid stop or target for this side.', 'حد سود یا ضرر نامعتبر است.'); return; }
          state.positions = [...state.positions, {
            id, symbol, side, quantity: qty, entryPrice: price, stopLoss, takeProfit, feeBps, openedAt: inReplay ? replayBar!.time : Date.now()
          }];
          if (quote) marks.set(symbol, quote);
          persist();
          render();
          return;
        }
        state.pending = [...state.pending, {
          id, symbol, side, type: selectedType,
          quantity: qty, triggerPrice, stopLoss, takeProfit, feeBps, createdAt: inReplay ? replayBar!.time : Date.now()
        }];
        persist();
        trigger.value = '';
        render();
        } finally { submitting = false; submitLong.disabled = submitShort.disabled = false; }
      };

      const refreshMarks = async () => {
        if (refreshing || inReplay || disposed) return;
        refreshing = true;
        const generationAtRefresh = generation;
        try {
        const symbols = [...new Set([
          ...state.positions.map((item) => item.symbol),
          ...state.pending.map((item) => item.symbol)
        ])];
        if (!symbols.length) return;
        const next: Array<readonly [string, PublicQuote | null]> = [];
        for (let i = 0; i < symbols.length; i += 3) next.push(...await Promise.all(symbols.slice(i, i + 3).map(async (symbol) => [symbol, await readQuote(symbol, 0)] as const)));
        if (disposed || inReplay || generationAtRefresh !== generation) return;
        for (const [symbol, quote] of next) { if (isFreshQuote(quote)) marks.set(symbol, quote); else marks.delete(symbol); }
        for (const order of [...state.pending]) {
          const quote = marks.get(order.symbol);
          const price = isFreshQuote(quote ?? null) ? (order.side === 'long' ? quote!.ask : quote!.bid) : null;
          if (price == null) continue;
          const shouldFill =
            order.type === 'limit'
              ? order.side === 'long' ? price <= order.triggerPrice : price >= order.triggerPrice
              : order.side === 'long' ? price >= order.triggerPrice : price <= order.triggerPrice;
          if (!shouldFill) continue;
          state.pending = state.pending.filter((item) => item.id !== order.id);
          state.positions = [...state.positions, {
            id: order.id, symbol: order.symbol, side: order.side, quantity: order.quantity,
            entryPrice: price, stopLoss: order.stopLoss, takeProfit: order.takeProfit, feeBps: order.feeBps, openedAt: Date.now()
          }];
        }
        for (const position of [...state.positions]) {
          const quote = marks.get(position.symbol);
          const price = isFreshQuote(quote ?? null) ? (position.side === 'long' ? quote!.bid : quote!.ask) : null;
          if (price == null) continue;
          const stopped = position.side === 'long'
            ? position.stopLoss != null && price <= position.stopLoss
            : position.stopLoss != null && price >= position.stopLoss;
          const targeted = position.side === 'long'
            ? position.takeProfit != null && price >= position.takeProfit
            : position.takeProfit != null && price <= position.takeProfit;
          if (stopped || targeted) closePosition(position, price, stopped ? 'stop-loss' : 'take-profit');
        }
        persist();
        render();
        } finally { refreshing = false; }
      };

      const startReplayPaper = () => {
        generation++;
        inReplay = true;
        state = { positions: [], pending: [], history: [] };
        replayBar = null;
        replaySymbol = provider.resolveAlias(ctx.symbol);
        replayTimeframe = ctx.chart.market.timeframe ?? '';
        render();
      };
      const endReplayPaper = () => {
        generation++;
        inReplay = false;
        replayBar = null;
        state = liveState;
        marks.clear();
        render();
        void refreshMarks();
      };
      let offBar = () => {};
      const bindReplayChart = (chart: typeof ctx.chart) => {
        offBar();
        let revealed: OHLCV | null = null;
        const off = chart.on('bar', bar => { if (inReplay && chart.replay.state.active) revealed = bar; });
        const stepOff = chart.on('replay:step', event => {
          if (!inReplay || !revealed || revealed.time !== event.cursorTime || provider.resolveAlias(ctx.symbol) !== replaySymbol || chart.market.timeframe !== replayTimeframe || (replayBar && revealed.time <= replayBar.time)) return;
          const bar = revealed;
          replayBar = bar;
          for (const pos of [...state.positions]) {
            if (pos.openedAt >= bar.time) continue;
            const exit = replayExit(pos.side, bar, pos.stopLoss, pos.takeProfit);
            if (exit) closePosition(pos, exit.price, exit.reason);
          }
          // Pending fills use the next revealed candle close, not its unseen intra-bar path.
          for (const order of [...state.pending]) {
            const price = bar.close;
            const hit = order.type === 'limit' ? (order.side === 'long' ? price <= order.triggerPrice : price >= order.triggerPrice) : (order.side === 'long' ? price >= order.triggerPrice : price <= order.triggerPrice);
            if (!hit || order.createdAt >= bar.time) continue;
            state.pending = state.pending.filter(p => p.id !== order.id);
            state.positions.push({ ...order, openedAt: bar.time, entryPrice: price });
          }
          render();
        });
        offBar = () => { off(); stepOff(); };
      };
      const offStart = replay.on('replay:start', startReplayPaper);
      const offEnd = replay.on('replay:end', endReplayPaper);
      bindReplayChart(ctx.chart);
      timer = setInterval(() => void refreshMarks(), 15_000);
      void refreshMarks();
      const offLocale = ctx.chart.on('locale:changed', render);
      render();
      return {
        onChart: bindReplayChart,
        onOpen() { void refreshMarks(); },
        destroy() {
          disposed = true;
          offStart(); offEnd(); offBar();
          offLocale();
          if (timer) clearInterval(timer);
        }
      } satisfies SidePanelHandle;
    }
  });

  return () => {
    unregisterWatch();
    unregisterReplay();
    unregisterPaper();
  };
}
