import { deviceStorage, type SyncStorage } from './cloud';
import { msg } from '../../src/core/i18n/message';
import { registerIcon, svg16 } from '../../src/core/icons';
import {
  registerSidePanel,
  type SidePanelHandle,
  type WidgetContext
} from '../../src/plugin';
import type { ChartisePublicProvider, ChartisePublicSymbolMeta } from './chartiseProvider';
import type { WorkspaceWidgetContext } from '../../src/workspace';
import { replayExit, type PaperSide } from './paperMath';
import { accountMetrics, applyMarginStopOut, cancelPending, closePosition as settlePosition, fillPending, newPaperAccount, openPosition, positionPnl, quoteCurrency, replayEntry, reserveOrder, restorePaperAccount, usdRate, validBrackets, type PaperAccount, type PaperMark, type PaperOrder, type PaperPosition } from './paperAccount';
import type { OHLCV } from '../../src/core/model/ohlcv';
import { isFreshQuote, type PublicQuote } from './marketData';

const WATCH_KEY = 'chartise-public-market-watch-v1';
const PAPER_KEY = 'chartise-public-paper-v2';
const REPLAY_PAPER_KEY = 'chartise-public-paper-replay-v2';
type Side = PaperSide;
type EntryType = PaperOrder['type'];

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
    .cp-muted { color:var(--vela-fg-muted, #94a3b8); }
    .cp-input,.cp-select { width:100%; min-height:34px; padding:6px 8px; border:1px solid var(--vela-border, rgba(148,163,184,.28)); border-radius:6px; background:var(--vela-bg-panel, #17191e); color:inherit; font:inherit; }
    .cp-button { min-height:32px; padding:5px 9px; border:1px solid var(--vela-border, rgba(148,163,184,.28)); border-radius:6px; background:var(--vela-bg-surface, #20232a); color:inherit; font:inherit; cursor:pointer; white-space:nowrap; }
    .cp-button:hover { background:var(--vela-bg-hover, #2c3039); }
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

function safeRead<T>(key: string, fallback: T, storage: Pick<Storage,'getItem'> = window.localStorage): T {
  try {
    const value = storage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown, storage: Pick<Storage,'setItem'> = window.localStorage): void {
  try { storage.setItem(key, JSON.stringify(value)); } catch { /* storage may be disabled */ }
}

const fmtPrice = (price: number | null | undefined): string =>
  price == null || !Number.isFinite(price) ? '—' : price.toLocaleString('en-US', { maximumFractionDigits: 6 });

export function registerChartisePublicPanels(provider: ChartisePublicProvider, preferences:SyncStorage, userId:string|null): () => void {
  const personalDevice=deviceStorage(userId);
  const preferenceIO={getItem:(key:string)=>preferences.get(key),setItem:(key:string,value:string)=>preferences.set(key,value)};
  const readPreference=<T>(key:string,fallback:T)=>safeRead(key,fallback,preferenceIO);
  const writePreference=(key:string,value:unknown)=>safeWrite(key,value,preferenceIO);
  const readPaper=<T>(key:string,fallback:T)=>safeRead(key,fallback,key===REPLAY_PAPER_KEY?preferenceIO:personalDevice);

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
      search.setAttribute('aria-label', labels(ctx, 'Search symbols', 'جستجوی نمادها'));
      const suggestions = doc.createElement('div');
      suggestions.className = 'cp-suggestions';
      const list = doc.createElement('div');
      list.className = 'cp-list cp-scroll';
      root.append(search, suggestions, list);
      body.replaceChildren(root);

      const catalogPromise = provider.loadCatalog();
      let symbols = readPreference<string[]>(WATCH_KEY, ['XAUUSD', 'EURUSD', 'BTCUSD', 'US30', 'NAS100']);
      symbols = Array.isArray(symbols) ? [...new Set(symbols.filter(s => typeof s === "string").map((s) => provider.resolveAlias(s)))].slice(0, 20) : ['XAUUSD', 'EURUSD', 'BTCUSD', 'US30', 'NAS100'];
      const listsKey = 'chartise-public-watchlists-v2';
      type WatchList = { name: string; symbols: string[] };
      const loaded = readPreference<WatchList[]>(listsKey, []);
      const watchlists: WatchList[] = Array.isArray(loaded) ? loaded.filter(x => x && typeof x.name === 'string' && Array.isArray(x.symbols)).slice(0, 8).map(x => ({
        name: x.name.slice(0, 40), symbols: [...new Set(x.symbols.filter(s => typeof s === 'string').map(s => provider.resolveAlias(s)))].slice(0, 20)
      })) : [];
      if (!watchlists.length) watchlists.push({ name: labels(ctx, 'Watchlist', 'دیده‌بان'), symbols });
      const prefsKey = 'chartise-public-watch-prefs-v1';
      const savedPrefs = readPreference<{ selectedList?: number; sort?: string }>(prefsKey, {});
      let selectedList = typeof savedPrefs?.selectedList === 'number' && savedPrefs.selectedList >= 0 && savedPrefs.selectedList < watchlists.length ? savedPrefs.selectedList : 0;
      symbols = watchlists[selectedList]!.symbols;
      let listRevision = 0;
      const savePrefs = () => writePreference(prefsKey, { selectedList, sort: sort.value });
      const saveLists = () => { watchlists[selectedList]!.symbols = symbols; writePreference(listsKey, watchlists); savePrefs(); };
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
      if (savedPrefs?.sort && ['manual', 'symbol', 'spread'].includes(savedPrefs.sort)) sort.value = savedPrefs.sort;
      sort.onchange = () => { savePrefs(); void renderRows(); };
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
          // CHUI-09: Compare relative spread ((ask - bid) / mid) so cross-asset sorting is meaningful.
          const spread = (symbol: string) => {
            const q = quotes.get(symbol);
            if (!q || q.ask == null || q.bid == null || !isFreshQuote(q)) return Infinity;
            const mid = (q.ask + q.bid) / 2;
            return mid > 0 ? (q.ask - q.bid) / mid : Infinity;
          };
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
          offMarket();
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
      date.setAttribute('aria-label', labels(ctx, 'Replay start date and time', 'تاریخ و ساعت شروع ریپلی'));
      const delay = doc.createElement('select');
      delay.className = 'cp-select';
      delay.setAttribute('aria-label', labels(ctx, 'Replay playback speed', 'سرعت پخش ریپلی'));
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
      status.setAttribute('role', 'status');
      const start = makeButton(doc, labels(ctx, 'Start from date', 'شروع از تاریخ'), () => void startReplay(), 'cp-button-primary');
      const step = makeButton(doc, labels(ctx, 'Step', 'یک کندل جلو'), () => { (ctx as WorkspaceWidgetContext).replay.step(); renderState(); });
      const play = makeButton(doc, labels(ctx, 'Play', 'پخش'), () => {
        const state = (ctx as WorkspaceWidgetContext).replay.state;
        if (state.playing) (ctx as WorkspaceWidgetContext).replay.pause();
        else (ctx as WorkspaceWidgetContext).replay.play(Number(delay.value));
        renderState();
      });
      const stop = makeButton(doc, labels(ctx, 'Stop', 'توقف'), () => { lastEndReason = 'manual'; (ctx as WorkspaceWidgetContext).replay.stop(); renderState(); }, 'cp-button-danger');
      const reset = makeButton(doc, labels(ctx, 'Reset', 'بازنشانی'), () => { if (lastFrom != null) void restartFrom(lastFrom); });
      reset.disabled = true;
      controls.append(start, step, play, reset, stop);
      root.append(range, date, delay, controls, status);
      body.replaceChildren(root);

      const replay = () => (ctx as WorkspaceWidgetContext).replay;
      let lastFrom: number | null = null;
      let lastEndReason: string | null = null;
      const toLocalInput = (ms: number) => {
        const d = new Date(ms);
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
      };
      let offChart: Array<() => void> = [];
      const renderState = () => {
        const state = replay().state;
        const bounds = replay().bounds;
        if (bounds) {
          date.min = toLocalInput(bounds.first);
          date.max = toLocalInput(bounds.last);
          range.textContent = labels(ctx, 'Loaded history', 'بازهٔ دادهٔ بارگذاری‌شده') + ': ' +
            new Date(bounds.first).toLocaleString() + ' — ' + new Date(bounds.last).toLocaleString();
        } else {
          date.min = '';
          date.max = '';
          range.textContent = labels(ctx, 'Waiting for chart history…', 'در انتظار دادهٔ چارت…');
        }
        start.textContent = labels(ctx, 'Start from date', 'شروع از تاریخ');
        step.textContent = labels(ctx, 'Step', 'یک کندل جلو');
        stop.textContent = labels(ctx, 'Stop', 'توقف');
        reset.textContent = labels(ctx, 'Reset', 'بازنشانی');
        play.textContent = state.playing ? labels(ctx, 'Pause', 'مکث') : labels(ctx, 'Play', 'پخش');
        play.disabled = !state.active || state.remaining <= 0;
        step.disabled = !state.active || state.remaining <= 0;
        reset.disabled = lastFrom == null;
        stop.disabled = !state.active;
        status.textContent = state.active
          ? `${labels(ctx, 'Replay', 'ریپلی')}: ${state.cursorTime ? new Date(state.cursorTime).toLocaleString() : '…'} · ${state.remaining} ${labels(ctx, 'bars left', 'کندل باقی‌مانده')}`
          : lastEndReason === 'complete' || lastEndReason === 'end'
            ? labels(ctx, 'Replay completed', 'ریپلی به پایان رسید')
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
          replay().on('replay:end', (ev: any) => { lastEndReason = ev?.reason || 'complete'; renderState(); }),
          chart.on('market:changed', renderState)
        ];
        renderState();
      };
      delay.addEventListener('change', () => { if (replay().state.playing) replay().play(Number(delay.value)); });
      const restartFrom = async (from: number) => {
        start.disabled = true;
        reset.disabled = true;
        lastEndReason = null;
        try {
          lastFrom = from;
          await replay().start({ from });
          renderState();
          if (!replay().state.active) status.textContent = labels(ctx, 'No history available at the selected time.', 'داده تاریخی برای زمان انتخابی موجود نیست.');
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : labels(ctx, 'Replay could not start.', 'ریپلی شروع نشد.');
        } finally {
          start.disabled = false;
          reset.disabled = lastFrom == null;
        }
      };
      const startReplay = async () => {
        const from = new Date(date.value).getTime();
        if (!Number.isFinite(from)) {
          status.textContent = labels(ctx, 'Choose a valid date and time.', 'تاریخ و ساعت معتبر انتخاب کنید.');
          return;
        }
        await restartFrom(from);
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
    title: userId ? msg('chartise.paper.localTitle','Local Paper & Replay') : msg('chartise.paper.title', 'Paper Trading'),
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
      status.className = 'cp-muted'; status.setAttribute('role', 'status');
      const accountNote = doc.createElement('div'); accountNote.className = 'cp-muted';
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
      const inputLabel = (label: string, input: HTMLElement) => {const e = doc.createElement('label'); e.className = 'cp-item-main'; e.textContent = label; e.append(input); return e;};
      controls.append(inputLabel(labels(ctx, 'Order type', 'نوع سفارش'), orderType), inputLabel(labels(ctx, 'Quantity (units)', 'حجم (واحد)'), quantity),
        inputLabel(labels(ctx, 'Trigger price', 'قیمت فعال‌سازی'), trigger), inputLabel(labels(ctx, 'Stop loss', 'حد ضرر'), sl),
        inputLabel(labels(ctx, 'Take profit', 'حد سود'), tp), inputLabel(labels(ctx, 'Commission (bps)', 'کارمزد (bps)'), fees));
      const syncTrigger = () => {trigger.disabled = orderType.value === 'market';};
      orderType.addEventListener('change', syncTrigger); syncTrigger();
      const tradeButtons = doc.createElement('div');
      tradeButtons.className = 'cp-row';
      tradeButtons.append(submitLong, submitShort);
      const accountSummary = doc.createElement('div');
      accountSummary.className = 'cp-grid';
      const settings = doc.createElement('div');
      settings.className = 'cp-grid';
      const initialBalance = doc.createElement('input');
      initialBalance.type = 'number'; initialBalance.className = 'cp-input'; initialBalance.min = '1'; initialBalance.max = '1000000000';
      initialBalance.setAttribute('aria-label', labels(ctx, 'Initial balance USD', 'موجودی اولیه دلار'));
      const leverage = doc.createElement('input');
      leverage.type = 'number'; leverage.className = 'cp-input'; leverage.min = '1'; leverage.max = '100'; leverage.step = '1';
      leverage.setAttribute('aria-label', labels(ctx, 'Leverage', 'اهرم'));
      const settingField = (title: string, input: HTMLInputElement) => {
        const label = doc.createElement('label'); label.textContent = title; label.append(input); return label;
      };
      settings.append(settingField(labels(ctx, 'Initial balance (USD)', 'موجودی اولیه (دلار)'), initialBalance),
        settingField(labels(ctx, 'Leverage (1–100)', 'اهرم (۱ تا ۱۰۰)'), leverage));
      const reset = makeButton(doc, labels(ctx, 'Reset virtual account', 'بازنشانی حساب مجازی'), () => {
        if (!canWrite() || inReplay || submitting || refreshing || !confirm(labels(ctx, 'Reset all orders, positions and history?', 'تمام سفارش‌ها، موقعیت‌ها و تاریخچه حذف شوند؟'))) return;
        try {
          liveState = state = newPaperAccount(Number(initialBalance.value), Number(leverage.value));
          generation++; marks.clear(); persist(); render();
        } catch { status.textContent = labels(ctx, 'Invalid account settings.', 'تنظیمات حساب نامعتبر است.'); }
      });
      const replayResult = doc.createElement('div'); replayResult.className = 'cp-muted';
      root.style.overflowY = 'auto';
      root.append(accountSummary, settings, reset, controls, tradeButtons, status, accountNote, positions, pending, history, replayResult);
      body.replaceChildren(root);

      let liveState = restorePaperAccount(readPaper<unknown>(PAPER_KEY, null));
      let state = liveState;
      initialBalance.value = String(state.initialBalance); leverage.value = String(state.leverage);
      let lastReplay: PaperAccount | null = readPaper<PaperAccount | null>(REPLAY_PAPER_KEY, null);
      if (lastReplay) lastReplay = restorePaperAccount(lastReplay);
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
      let writable = false;
      let releaseLease = () => {};
      const canWrite = () => {
        if (writable) return true;
        status.textContent = labels(ctx, 'Account is read-only. Close other chart tabs and reload, or use a browser with Web Locks and local storage.', 'حساب فقط خواندنی است. تب‌های دیگر را ببندید و بارگذاری کنید یا از مرورگری با Web Locks و ذخیره محلی استفاده کنید.');
        return false;
      };
      const savePaper = (key: string, value: PaperAccount) => {
        try { if(key===REPLAY_PAPER_KEY)preferences.set(key,JSON.stringify(value));else personalDevice.setItem(key, JSON.stringify(value)); }
        catch { writable = false; canWrite(); }
      };

      const fx = new Map<string, {pair: string; quote: PublicQuote}>();
      const rateFor = (currency: string, symbol: string, price: number): number | null => {
        const direct = usdRate(currency, symbol, price);
        if (direct != null || inReplay) return direct;
        const conversion = fx.get(currency);
        if (!conversion || !isFreshQuote(conversion.quote) || conversion.quote.bid == null || conversion.quote.ask == null) return null;
        return usdRate(currency, conversion.pair, (conversion.quote.bid + conversion.quote.ask) / 2);
      };
      const refreshFX = async (currency: string, symbol: string) => {
        if (currency === 'USD' || symbol === 'USD' + currency || inReplay) return;
        const cached = fx.get(currency);
        if (cached && isFreshQuote(cached.quote)) return;
        const catalog = await provider.loadCatalog();
        for (const pair of [currency + 'USD', 'USD' + currency]) {
          if (!catalog.some(item => item.symbol === pair && item.assetClass === 'forex')) continue;
          const quote = await readQuote(pair);
          if (isFreshQuote(quote) && quote.bid != null && quote.ask != null) { fx.set(currency, {pair, quote}); return; }
        }
        fx.delete(currency);
      };
      const positionMark = (position: PaperPosition): PaperMark | null => {
        const quote = marks.get(position.symbol);
        const price = inReplay ? (position.symbol === replaySymbol ? replayBar?.close ?? null : null)
          : isFreshQuote(quote ?? null) ? (position.side === 'long' ? quote!.bid : quote!.ask) : null;
        if (price == null) return null;
        const rate = rateFor(position.currency, position.symbol, price);
        return rate == null ? null : {price, rate};
      };
      const accountMarks = () => {
        const result = new Map<string, PaperMark>();
        for (const position of state.positions) { const mark = positionMark(position); if (mark) result.set(position.id, mark); }
        return result;
      };
      const persist = () => {
        if (!writable) return;
        savePaper(inReplay ? REPLAY_PAPER_KEY : PAPER_KEY, state);
      };
      const closePosition = (position: PaperPosition, price: number, reason: string) => {
        if (!canWrite()) return false;
        const rate = rateFor(position.currency, position.symbol, price);
        if (rate == null) return false;
        const closed = settlePosition(state, position.id, price, rate, inReplay ? replayBar!.time : Date.now(), reason);
        if (closed) persist();
        return !!closed;
      };
      const enforceMargin = () => {
        if (!writable) return;
        const closed = applyMarginStopOut(state, accountMarks(), inReplay ? replayBar!.time : Date.now());
        if (closed.length) {
          status.textContent = labels(ctx, 'Margin stop-out closed positions: ', 'توقف مارجین؛ تعداد موقعیت بسته‌شده: ') + closed.length;
          persist();
        }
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
        accountSummary.replaceChildren();
        const metrics = accountMetrics(state, accountMarks());
        for (const [label, value, suffix] of [
          [labels(ctx, 'Balance', 'موجودی'), metrics.balance, ' $'],
          [labels(ctx, 'Equity', 'ارزش حساب'), metrics.equity, ' $'],
          [labels(ctx, 'Free margin', 'مارجین آزاد'), metrics.freeMargin, ' $'],
          [labels(ctx, 'Used margin', 'مارجین مصرفی'), metrics.usedMargin, ' $'],
          [labels(ctx, 'Reserved margin', 'مارجین رزرو'), metrics.reservedMargin, ' $'],
          [labels(ctx, 'Unrealized P/L', 'سود/زیان باز'), metrics.unrealized, ' $'],
          [labels(ctx, 'Realized balance change', 'تغییر موجودی'), metrics.realized, ' $'],
          [labels(ctx, 'Margin level', 'سطح مارجین'), metrics.marginLevel, '%']
        ] as const) {
          const field = doc.createElement('div'); field.className = 'cp-item-main';
          const title = doc.createElement('span'); title.className = 'cp-muted'; title.textContent = label;
          const amount = doc.createElement('strong'); amount.textContent = value == null ? '—' : value.toLocaleString('en-US', {maximumFractionDigits: 2}) + suffix;
          field.append(title, amount); accountSummary.append(field);
        }
        reset.disabled = !writable || inReplay || submitting || refreshing;
        const replayMismatch = inReplay && (provider.resolveAlias(ctx.symbol) !== replaySymbol || (ctx.chart.market.timeframe ?? '') !== replayTimeframe);
        if (replayMismatch) {
          status.textContent = labels(ctx, `Replay active on ${replaySymbol} (${replayTimeframe}). Switch back to trade.`, `ریپلی روی ${replaySymbol} (${replayTimeframe}) فعال است؛ برای معامله برگردید.`);
        }
        submitLong.disabled = submitShort.disabled = !writable || submitting || replayMismatch;
        initialBalance.disabled = leverage.disabled = inReplay;
        replayResult.textContent = !inReplay && lastReplay ? labels(ctx, 'Last replay: ', 'آخرین ریپلی: ') + fmtPrice(lastReplay.balance) + ' USD · ' + lastReplay.history.length + labels(ctx, ' closed trades · ', ' معامله بسته · ') + lastReplay.positions.length + labels(ctx, ' open at end', ' باز در پایان') : '';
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
          const mark = positionMark(position);
          const pnl = mark == null ? null : positionPnl(position, mark);
          const row = doc.createElement('div');
          row.className = 'cp-item';
          const main = doc.createElement('span');
          main.className = 'cp-item-main';
          const name = doc.createElement('span');
          name.className = 'cp-ticker';
          name.textContent = `${position.side.toUpperCase()} ${position.symbol}`;
          const detail = doc.createElement('span');
          detail.className = 'cp-desc';
          detail.textContent = `${position.quantity} @ ${fmtPrice(position.entryPrice)} · SL ${fmtPrice(position.stopLoss)} · TP ${fmtPrice(position.takeProfit)} · M ${fmtPrice(position.margin)} USD`;
          main.append(name, detail);
          const result = doc.createElement('span');
          result.className = `cp-price ${pnl == null ? '' : pnl >= 0 ? 'cp-positive' : 'cp-negative'}`;
          result.textContent = pnl == null ? '—' : `${pnl >= 0 ? '+' : ''}${fmtPrice(pnl)} USD`;
          const close = makeButton(doc, labels(ctx, 'Close', 'بستن'), () => {
            if (!canWrite() || (inReplay && (provider.resolveAlias(ctx.symbol) !== replaySymbol || ctx.chart.market.timeframe !== replayTimeframe))) return;
            const current = positionMark(position);
            if (current && closePosition(position, current.price, 'manual')) { render(); }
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
            if (!canWrite()) return;
            cancelPending(state, order.id);
            persist();
            render();
          }, 'cp-button-danger');
          cancel.setAttribute('aria-label', labels(ctx, 'Cancel order', 'لغو سفارش'));
          row.append(text, cancel);
          pending.append(row);
        }
        const historyTitle = state.history.length > 20
          ? labels(ctx, `Recent closed trades (showing 20 of ${state.history.length})`, `معاملات بسته‌شدهٔ اخیر (نمایش ۲۰ از ${state.history.length})`)
          : labels(ctx, `Recent closed trades (${state.history.length})`, `معاملات بسته‌شدهٔ اخیر (${state.history.length})`);
        history.append(title(historyTitle));
        for (const trade of state.history.slice(0, 20)) {
          const row = doc.createElement('div');
          row.className = 'cp-item';
          const text = doc.createElement('span');
          text.className = 'cp-item-main';
          text.textContent = `${trade.side.toUpperCase()} ${trade.symbol} · ${fmtPrice(trade.entryPrice)} → ${fmtPrice(trade.exitPrice)} · ${trade.reason}`;
          const result = doc.createElement('span');
          result.className = `cp-price ${trade.pnl >= 0 ? 'cp-positive' : 'cp-negative'}`;
          result.textContent = `${trade.pnl >= 0 ? '+' : ''}${fmtPrice(trade.pnl)} USD`;
          row.append(text, result);
          history.append(row);
        }
        if (!state.history.length) {
          const empty = doc.createElement('div');
          empty.className = 'cp-muted';
          empty.textContent = labels(ctx, 'Closed trades will appear here.', 'معاملات بسته‌شده اینجا می‌آیند.');
          history.append(empty);
        }
        accountNote.textContent = inReplay
          ? labels(ctx, 'Separate replay account. Revealed OHLC only; stop wins ambiguous bars. Open-bar fills evaluate stop/target on the same bar; intrabar fills check stop conservatively on the same bar. No live FX conversion.', 'حساب مستقل ریپلی؛ فقط OHLC آشکارشده. حد ضرر در کندل مبهم مقدم است. سفارش‌های پرشده در بازشدن کندل همان کندل بررسی می‌شوند و سفارش‌های میانی به‌صورت محافظه‌کارانه حد ضرر همان کندل را چک می‌کنند. بدون تبدیل زنده ارز.')
          : labels(ctx, 'Virtual USD account, units (not lots), fixed entry margin, fees per side in bps. FX conversion uses fresh prices; stop-out at 50% margin level. Execution only while this page is open.', 'حساب مجازی دلاری؛ حجم واحد، نه لات؛ مارجین ثابت ورود و کارمزد هر سمت به bps. تبدیل ارز با قیمت معتبر؛ توقف مارجین در سطح ۵۰٪. اجرا فقط در صفحه باز.');
      };

      const submit = async (side: Side) => {
        if (submitting || !canWrite()) return;
        submitting = true; status.textContent = '';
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
        const catalog = await provider.loadCatalog();
        const meta = catalog.find(item => item.symbol === symbol);
        const currency = meta && quoteCurrency(meta.symbol, meta.assetClass, meta.exchange);
        if (!currency) { status.textContent = labels(ctx, 'USD valuation unavailable for this instrument.', 'ارزش‌گذاری دلاری این نماد موجود نیست.'); return; }
        const quote = inReplay ? null : await readQuote(symbol, 0);
        await refreshFX(currency, symbol);
        if (disposed || generationAtSubmit !== generation || provider.resolveAlias(ctx.symbol) !== symbol) return;
        const price = inReplay ? replayBar?.close ?? null : isFreshQuote(quote) ? (side === 'long' ? quote.ask : quote.bid) : null;
        const markPrice = inReplay ? price : isFreshQuote(quote) ? (side === 'long' ? quote.bid : quote.ask) : null;
        if (price == null || markPrice == null) { status.textContent = labels(ctx, 'A fresh two-sided quote is required.', 'مظنه معتبر خرید و فروش لازم است.'); return; }
        if (quote) marks.set(symbol, quote);
        const order: PaperOrder = {id: crypto.randomUUID(), symbol, currency, side, type: selectedType, quantity: qty,
          triggerPrice: selectedType === 'market' ? price : triggerPrice, feeBps, stopLoss, takeProfit, createdAt: inReplay ? replayBar!.time : Date.now()};
        const entry = selectedType === 'market' ? price : triggerPrice;
        const rate = rateFor(currency, symbol, entry);
        if (rate == null) { status.textContent = labels(ctx, 'Fresh USD conversion unavailable (cross currency in replay is unsupported).', 'تبدیل معتبر دلار موجود نیست؛ ارز متقاطع در ریپلی پشتیبانی نمی‌شود.'); return; }
        if (!validBrackets(order, entry)) { status.textContent = labels(ctx, 'Invalid stop or target for this side.', 'حد سود یا ضرر نامعتبر است.'); return; }
        if (selectedType !== 'market') {
          const correctSide = selectedType === 'limit' ? (side === 'long' ? triggerPrice < price : triggerPrice > price) : (side === 'long' ? triggerPrice > price : triggerPrice < price);
          if (!correctSide) { status.textContent = labels(ctx, 'Trigger is on the wrong side of the current quote.', 'قیمت فعال‌سازی در سمت نادرست مظنه است.'); return; }
        }
        const success = selectedType === 'market'
          ? openPosition(state, order, price, rate, markPrice, order.createdAt, accountMarks())
          : reserveOrder(state, order, rate, accountMarks());
        if (!success) { status.textContent = labels(ctx, 'Insufficient or unknown free margin.', 'مارجین آزاد ناکافی یا نامشخص است.'); return; }
        persist(); trigger.value = ''; render();
        } catch { status.textContent = labels(ctx, 'Execution data unavailable.', 'داده اجرای سفارش در دسترس نیست.'); } finally { submitting = false; submitLong.disabled = submitShort.disabled = !writable; reset.disabled = !writable || inReplay || refreshing; }
      };

      const refreshMarks = async () => {
        if (refreshing || inReplay || disposed || submitting || !writable) return;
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
        for (const item of [...state.positions, ...state.pending]) await refreshFX(item.currency, item.symbol);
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
          const markPrice = order.side === 'long' ? quote!.bid : quote!.ask;
          const rate = rateFor(order.currency, order.symbol, price);
          if (rate != null && markPrice != null && accountMetrics(state, accountMarks()).freeMargin != null)
            if (!fillPending(state, order.id, price, rate, markPrice, Date.now(), accountMarks())) status.textContent = labels(ctx, 'Pending order cancelled: margin or bracket invalid at execution.', 'سفارش به دلیل مارجین یا حد نامعتبر در قیمت اجرا لغو شد.') + ' ' + order.symbol;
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
        enforceMargin(); persist(); render();
        } finally { refreshing = false; reset.disabled = !writable || inReplay || submitting; }
      };

      const startReplayPaper = () => {
        generation++;
        inReplay = true;
        state = newPaperAccount(liveState.initialBalance, liveState.leverage);
        replayBar = null;
        replaySymbol = provider.resolveAlias(ctx.symbol);
        replayTimeframe = ctx.chart.market.timeframe ?? '';
        render();
      };
      const endReplayPaper = () => {
        generation++;
        if (!inReplay) return;
        lastReplay = state; if (writable) savePaper(REPLAY_PAPER_KEY, state);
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
          if (!writable || !inReplay || !revealed || revealed.time !== event.cursorTime || provider.resolveAlias(ctx.symbol) !== replaySymbol || chart.market.timeframe !== replayTimeframe || (replayBar && revealed.time <= replayBar.time)) return;
          const bar = revealed;
          replayBar = bar;
          for (const pos of [...state.positions]) {
            if (pos.openedAt >= bar.time) continue;
            const exit = replayExit(pos.side, bar, pos.stopLoss, pos.takeProfit);
            if (exit) closePosition(pos, exit.price, exit.reason);
          }
          for (const order of [...state.pending]) {
            const price = replayEntry(order, bar);
            if (price == null) continue;
            const rate = rateFor(order.currency, order.symbol, price);
            if (rate != null && fillPending(state, order.id, price, rate, price, bar.time, accountMarks())) {
              const filledPos = state.positions.find(p => p.id === order.id);
              if (filledPos) {
                if (price === bar.open) {
                  const sameBarExit = replayExit(filledPos.side, bar, filledPos.stopLoss, filledPos.takeProfit);
                  if (sameBarExit) closePosition(filledPos, sameBarExit.price, sameBarExit.reason);
                } else if (filledPos.stopLoss != null) {
                  // Intrabar fill: never exit at bar.open (precedes fill) and never claim ambiguous TP
                  const slHit = filledPos.side === 'long'
                    ? bar.low <= filledPos.stopLoss
                    : bar.high >= filledPos.stopLoss;
                  if (slHit) closePosition(filledPos, filledPos.stopLoss, 'stop-loss');
                }
              }
            }
          }
          enforceMargin(); persist();
          render();
        });
        offBar = () => { off(); stepOff(); };
      };
      const offStart = replay.on('replay:start', startReplayPaper);
      const offEnd = replay.on('replay:end', endReplayPaper);
      bindReplayChart(ctx.chart);
      timer = setInterval(() => void refreshMarks(), 15_000);
      if (navigator.locks) {
        void navigator.locks.request(userId?'chartise-paper:'+userId:PAPER_KEY, {ifAvailable:true}, async lock => {
          if (!lock || disposed) { if (!disposed) { canWrite(); render(); } return; }
          try {
            // Validate persistent storage before enabling mutations.
            personalDevice.setItem(PAPER_KEY + ':probe', '1'); personalDevice.removeItem(PAPER_KEY + ':probe');
            writable = true;
            liveState = restorePaperAccount(readPaper<unknown>(PAPER_KEY, null));
            if (!inReplay) { state = liveState; initialBalance.value = String(state.initialBalance); leverage.value = String(state.leverage); }
            status.textContent = readPaper<unknown>('chartise-public-paper-v1', null) ? labels(ctx, 'Legacy quote-unit orders were kept separately, not converted to USD.', 'سفارش‌های قدیمی بر حسب ارز مظنه جداگانه حفظ شدند و به دلار تبدیل نشده‌اند.') : '';
            render(); void refreshMarks();
            await new Promise<void>(resolve => { releaseLease = resolve; });
          } catch { writable = false; canWrite(); render(); }
        }).catch(() => { if (!disposed) { writable = false; canWrite(); render(); } });
      } else canWrite();
      const offLocale = ctx.chart.on('locale:changed', render);
      const offMarket = ctx.chart.on('market:changed', render);
      render();
      return {
        onChart: bindReplayChart,
        onOpen() { void refreshMarks(); },
        destroy() {
          disposed = true; writable = false; releaseLease();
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
