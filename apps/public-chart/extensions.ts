import { msg } from '../../src/core/i18n/message';
import { registerIcon, svg16 } from '../../src/core/icons';
import {
  registerSidePanel,
  type SidePanelHandle,
  type WidgetContext
} from '../../src/plugin';
import type { ChartisePublicProvider, ChartisePublicSymbolMeta } from './chartiseProvider';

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

function createQuoteReader(apiBase: string) {
  const cache = new Map<string, { at: number; price: number | null }>();
  return async (symbol: string, maxAgeMs = 4_000): Promise<number | null> => {
    const key = symbol.toUpperCase();
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < maxAgeMs) return cached.price;
    try {
      const response = await fetch(`${apiBase.replace(/\/+$/, '')}/api/v1/public/market-data/quote?symbol=${encodeURIComponent(key)}`);
      if (!response.ok) throw new Error('quote unavailable');
      const payload = await response.json();
      const price = Number(payload?.bid ?? payload?.last ?? payload?.ask);
      const value = payload?.success && Number.isFinite(price) && price > 0 ? price : null;
      cache.set(key, { at: Date.now(), price: value });
      return value;
    } catch {
      cache.set(key, { at: Date.now(), price: null });
      return null;
    }
  };
}

const fmtPrice = (price: number | null | undefined): string =>
  price == null || !Number.isFinite(price) ? '—' : price.toLocaleString('en-US', { maximumFractionDigits: 6 });

export function registerChartisePublicPanels(provider: ChartisePublicProvider, apiBase: string): () => void {
  const readQuote = createQuoteReader(apiBase);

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
      symbols = Array.isArray(symbols) ? [...new Set(symbols.map((s) => provider.resolveAlias(s)))].slice(0, 40) : ['XAUUSD', 'EURUSD', 'BTCUSD', 'US30', 'NAS100'];
      let quotes = new Map<string, number | null>();
      let timer: ReturnType<typeof setInterval> | null = null;
      let disposed = false;

      const refreshQuotes = async () => {
        const snapshot = [...symbols];
        const next = new Map<string, number | null>();
        await Promise.all(snapshot.map(async (symbol) => next.set(symbol, await readQuote(symbol, 15_000))));
        if (disposed) return;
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
              safeWrite(WATCH_KEY, symbols);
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
        for (const symbol of symbols) {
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
          price.textContent = fmtPrice(quotes.get(symbol));
          const remove = makeButton(doc, '×', () => {
            symbols = symbols.filter((item) => item !== symbol);
            safeWrite(WATCH_KEY, symbols);
            renderRows();
          }, 'cp-button-danger');
          remove.setAttribute('aria-label', labels(ctx, `Remove ${symbol}`, `حذف ${symbol}`));
          row.append(main, price, remove);
          list.append(row);
        }
      };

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
      for (const [ms, title] of [[2000, '0.5×'], [1000, '1×'], [500, '2×'], [250, '4×']]) {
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
      const step = makeButton(doc, labels(ctx, 'Step', 'یک کندل جلو'), () => { ctx.chart.replay.step(); renderState(); });
      const play = makeButton(doc, labels(ctx, 'Play', 'پخش'), () => {
        const state = ctx.chart.replay.state;
        if (state.playing) ctx.chart.replay.pause();
        else ctx.chart.replay.play(Number(delay.value));
        renderState();
      });
      const stop = makeButton(doc, labels(ctx, 'Stop', 'توقف'), () => { ctx.chart.replay.stop(); renderState(); }, 'cp-button-danger');
      controls.append(start, step, play, stop);
      root.append(range, date, delay, controls, status);
      body.replaceChildren(root);

      const replay = () => ctx.chart.replay;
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
          chart.on('replay:start', renderState),
          chart.on('replay:step', renderState),
          chart.on('replay:play', renderState),
          chart.on('replay:pause', renderState),
          chart.on('replay:end', renderState),
          chart.on('market:changed', renderState)
        ];
        renderState();
      };
      const startReplay = async () => {
        const from = new Date(date.value).getTime();
        if (!Number.isFinite(from)) {
          status.textContent = labels(ctx, 'Choose a valid date and time.', 'تاریخ و ساعت معتبر انتخاب کنید.');
          return;
        }
        start.disabled = true;
        try {
          await replay().start({ from });
          status.textContent = labels(ctx, 'Replay ready.', 'ریپلی آماده است.');
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : labels(ctx, 'Replay could not start.', 'ریپلی شروع نشد.');
        } finally {
          start.disabled = false;
          renderState();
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
      for (const [value, title] of [['market', 'Market order'], ['limit', 'Limit order'], ['stop', 'Stop order']]) {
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
      controls.append(orderType, quantity, trigger, sl, tp);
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
      let marks = new Map<string, number | null>();
      let timer: ReturnType<typeof setInterval> | null = null;
      let disposed = false;

      const pnlFor = (position: PaperPosition, price: number): number =>
        (position.side === 'long' ? price - position.entryPrice : position.entryPrice - price) * position.quantity;
      const persist = () => safeWrite(PAPER_KEY, state);
      const closePosition = (position: PaperPosition, price: number, reason: string) => {
        const pnl = pnlFor(position, price);
        state.positions = state.positions.filter((item) => item.id !== position.id);
        state.history = [{ ...position, exitPrice: price, closedAt: Date.now(), pnl, reason }, ...state.history].slice(0, 100);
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
          detail.textContent = `${position.quantity} @ ${fmtPrice(position.entryPrice)} · SL ${fmtPrice(position.stopLoss)} · TP ${fmtPrice(position.takeProfit)}`;
          main.append(name, detail);
          const result = doc.createElement('span');
          result.className = `cp-price ${pnl == null ? '' : pnl >= 0 ? 'cp-positive' : 'cp-negative'}`;
          result.textContent = pnl == null ? '—' : `${pnl >= 0 ? '+' : ''}${fmtPrice(pnl)}`;
          const close = makeButton(doc, labels(ctx, 'Close', 'بستن'), () => {
            if (mark != null) closePosition(position, mark, 'manual');
            render();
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
        status.textContent = labels(ctx, 'Paper data is saved in this browser. P/L is price difference × quantity, in the symbol quote units; fees and currency conversion are not included.', 'داده‌ها در همین مرورگر ذخیره می‌شوند. سود و زیان برابر اختلاف قیمت × حجم و برحسب واحد مظنهٔ نماد است؛ کارمزد و تبدیل ارز محاسبه نمی‌شود.');
      };

      const submit = async (side: Side) => {
        const qty = Number(quantity.value);
        if (!Number.isFinite(qty) || qty <= 0) {
          status.textContent = labels(ctx, 'Enter a quantity greater than zero.', 'حجم باید بیشتر از صفر باشد.');
          return;
        }
        const symbol = provider.resolveAlias(ctx.symbol);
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
        const id = `paper-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        if (selectedType === 'market') {
          const price = await readQuote(symbol, 0);
          if (price == null) {
            status.textContent = labels(ctx, 'No quote is available for this symbol.', 'برای این نماد مظنه‌ای دریافت نشد.');
            return;
          }
          state.positions = [...state.positions, {
            id, symbol, side, quantity: qty, entryPrice: price, stopLoss, takeProfit, openedAt: Date.now()
          }];
          marks.set(symbol, price);
          persist();
          render();
          return;
        }
        state.pending = [...state.pending, {
          id, symbol, side, type: selectedType,
          quantity: qty, triggerPrice, stopLoss, takeProfit, createdAt: Date.now()
        }];
        persist();
        trigger.value = '';
        render();
      };

      const refreshMarks = async () => {
        const symbols = [...new Set([
          ...state.positions.map((item) => item.symbol),
          ...state.pending.map((item) => item.symbol)
        ])];
        if (!symbols.length) return;
        const next = await Promise.all(symbols.map(async (symbol) => [symbol, await readQuote(symbol, 0)] as const));
        if (disposed) return;
        for (const [symbol, price] of next) if (price != null) marks.set(symbol, price);
        for (const order of [...state.pending]) {
          const price = marks.get(order.symbol);
          if (price == null) continue;
          const shouldFill =
            order.type === 'limit'
              ? order.side === 'long' ? price <= order.triggerPrice : price >= order.triggerPrice
              : order.side === 'long' ? price >= order.triggerPrice : price <= order.triggerPrice;
          if (!shouldFill) continue;
          state.pending = state.pending.filter((item) => item.id !== order.id);
          state.positions = [...state.positions, {
            id: order.id, symbol: order.symbol, side: order.side, quantity: order.quantity,
            entryPrice: price, stopLoss: order.stopLoss, takeProfit: order.takeProfit, openedAt: Date.now()
          }];
        }
        for (const position of [...state.positions]) {
          const price = marks.get(position.symbol);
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
      };

      const refreshTimer = () => {
        const open = ctx.panels.openId() === 'chartise-paper-trading';
        if (open && !timer) {
          timer = setInterval(() => void refreshMarks(), 15_000);
          void refreshMarks();
        } else if (!open && timer) {
          clearInterval(timer);
          timer = null;
        }
      };
      const offPanels = ctx.panels.onDidChange(refreshTimer);
      const offLocale = ctx.chart.on('locale:changed', render);
      refreshTimer();
      render();
      return {
        onOpen() { void refreshMarks(); },
        destroy() {
          disposed = true;
          offPanels();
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
