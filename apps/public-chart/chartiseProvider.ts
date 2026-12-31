import type { OHLCV } from '../../src/core/model/ohlcv';
import type { BarRange, SymbolInfo } from '../../src/core/ports/MarketDataFeed';
import type {
  DataProvider,
  ProviderInfo,
  SymbolDescriptor
} from '../../src/core/ports/DataProvider';
import type { Unsubscribe } from '../../src/core/util/types';
import { DataUnavailableError } from '../../src/core/data-unavailable';
import { getSymbolIconDataUri } from './symbolIcons';
import { PublicRequestBudget } from './requestBudget';
import { decodeBars, decodeQuote, epochMs, isFreshQuote, updateFormingBar, validateBarCadence, type PublicQuote } from './marketData';

export interface ChartisePublicSymbolMeta {
  symbol: string;
  displayName: string;
  displayNameFa: string;
  aliases: string[];
  assetClass: 'metals' | 'forex' | 'crypto' | 'indices' | 'commodities' | 'stocks';
  exchange: string;
  pricescale: number;
  minmov: number;
  decimals: number;
  supportedTimeframes: string[];
}

export interface FeedStatusSnapshot {
  symbol: string;
  timeframe: string;
  status: 'loading' | 'live' | 'historical' | 'delayed' | 'unavailable' | 'error';
  sourceLabel: string;
  provider: string;
  freshness: string;
  updatedAt: number | null;
  message?: string | null;
}

export const PUBLIC_TIMEFRAMES = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1D', '1W', '1M'] as const;
export type CanonicalPublicTimeframe = (typeof PUBLIC_TIMEFRAMES)[number];

const DEFAULT_FALLBACK_SYMBOLS: ChartisePublicSymbolMeta[] = [
  {
    symbol: 'XAUUSD',
    displayName: 'Gold / US Dollar',
    displayNameFa: 'طلا / دلار (XAUUSD)',
    aliases: ['XAU/USD', 'GOLD'],
    assetClass: 'metals',
    exchange: 'COMMODITIES',
    pricescale: 100,
    minmov: 1,
    decimals: 2,
    supportedTimeframes: [...PUBLIC_TIMEFRAMES]
  },
  {
    symbol: 'EURUSD',
    displayName: 'Euro / US Dollar',
    displayNameFa: 'یورو / دلار (EURUSD)',
    aliases: ['EUR/USD'],
    assetClass: 'forex',
    exchange: 'FX',
    pricescale: 100000,
    minmov: 1,
    decimals: 5,
    supportedTimeframes: [...PUBLIC_TIMEFRAMES]
  }
];

/**
 * Strictly parses a Vela or user timeframe into a supported Chartise public timeframe.
 * Returns null if unsupported (never silently coerces 1W/1M to 15m).
 */
export function parseChartiseTimeframe(tf: string | null | undefined): CanonicalPublicTimeframe | null {
  const raw = String(tf || '').trim();
  if (!raw) return null;
  const map: Record<string, CanonicalPublicTimeframe> = {
    '1': '1m',
    '1m': '1m',
    M1: '1m',
    '3': '3m',
    '3m': '3m',
    M3: '3m',
    '5': '5m',
    '5m': '5m',
    M5: '5m',
    '15': '15m',
    '15m': '15m',
    M15: '15m',
    '30': '30m',
    '30m': '30m',
    M30: '30m',
    '60': '1h',
    '1h': '1h',
    '1H': '1h',
    H1: '1h',
    '120': '2h',
    '2h': '2h',
    '2H': '2h',
    H2: '2h',
    '240': '4h',
    '4h': '4h',
    '4H': '4h',
    H4: '4h',
    '1440': '1D',
    '10080': '1W',
    D: '1D',
    '1D': '1D',
    '1d': '1D',
    D1: '1D',
    W: '1W',
    '1W': '1W',
    '1w': '1W',
    W1: '1W',
    M: '1M',
    '1M': '1M',
    MN1: '1M',
    MN: '1M'
  };
  return Object.prototype.hasOwnProperty.call(map, raw) ? map[raw]! : Object.prototype.hasOwnProperty.call(map, raw.toUpperCase()) ? map[raw.toUpperCase()]! : null;
}

export function toChartiseTimeframe(velaTf: string): CanonicalPublicTimeframe | null {
  return parseChartiseTimeframe(velaTf);
}

export function toVelaTimeframe(chartiseTf: string): string | null {
  const parsed = parseChartiseTimeframe(chartiseTf);
  if (!parsed) return null;
  const map: Record<CanonicalPublicTimeframe, string> = {
    '1m': '1',
    '3m': '3',
    '5m': '5',
    '15m': '15',
    '30m': '30',
    '1h': '60',
    '2h': '120',
    '4h': '240',
    '1D': 'D',
    '1W': 'W',
    '1M': 'M'
  };
  return map[parsed];
}

export function mapFreshnessToStatus(
  freshnessRaw: string | undefined,
  hasBars: boolean,
  updatedAt?: number | null,
  now = Date.now()
): FeedStatusSnapshot['status'] {
  if (!hasBars) return 'unavailable';
  const f = String(freshnessRaw || '').toUpperCase();
  if (f === 'LIVE' || f === 'FRESH') return updatedAt != null && updatedAt <= now + 5_000 && now - updatedAt <= 30_000 ? 'live' : 'delayed';
  if (f === 'DELAYED' || f === 'STALE') return 'delayed';
  return 'historical';
}

export class ChartisePublicProvider implements DataProvider {
  private readonly apiBase: string;
  private readonly onStatus?: (status: FeedStatusSnapshot) => void;
  private symbolsCache: ChartisePublicSymbolMeta[] | null = null;
  private inFlightRequests = new Map<string, Promise<OHLCV[]>>();
  private statusBySeries = new Map<string, FeedStatusSnapshot>();
  private lastBarBySeries = new Map<string, OHLCV>();
  private readonly budget = new PublicRequestBudget();
  private readonly quotes = new Map<string, { at: number; value: PublicQuote | null }>();
  private readonly quoteRequests = new Map<string, Promise<PublicQuote | null>>();
  private readonly subscriptions = new Map<string, { callbacks: Set<(bar: OHLCV) => void>; dispose: () => void }>();
  private catalogRequest: Promise<ChartisePublicSymbolMeta[]> | null = null;

  async getQuote(rawSymbol: string, maxAgeMs = 5000): Promise<PublicQuote | null> {
    const symbol = this.resolveAlias(rawSymbol);
    const cached = this.quotes.get(symbol);
    if (cached && Date.now() - cached.at < Math.max(1000, maxAgeMs)) return cached.value;
    const existing = this.quoteRequests.get(symbol);
    if (existing) return existing;
    const task = (async () => {
      try {
        const response = await this.budget.request(`${this.apiBase}/api/v1/public/market-data/quote?symbol=${encodeURIComponent(symbol)}`, true);
        if (!response?.ok) { this.quotes.set(symbol, {at: Date.now(), value: null}); return null; }
        const value = decodeQuote(symbol, await response.json());
        this.quotes.set(symbol, { at: Date.now(), value });
        return value;
      } catch { return null; }
    })();
    this.quoteRequests.set(symbol, task);
    try { return await task; } finally { this.quoteRequests.delete(symbol); }
  }

  constructor(options: {
    apiBase: string;
    onStatus?: (status: FeedStatusSnapshot) => void;
  }) {
    this.apiBase = options.apiBase.replace(/\/+$/, '');
    this.onStatus = options.onStatus;
  }

  public getStatus(symbol: string, timeframe: string): FeedStatusSnapshot | undefined {
    const parsedTf = parseChartiseTimeframe(timeframe);
    if (!parsedTf) return undefined;
    const key = `${this.resolveAlias(symbol)}:${parsedTf}`;
    return this.statusBySeries.get(key);
  }

  private emitStatus(snap: FeedStatusSnapshot): void {
    const key = `${snap.symbol}:${snap.timeframe}`;
    this.statusBySeries.set(key, snap);
    this.onStatus?.(snap);
  }

  public info(): ProviderInfo {
    return {
      name: 'chartise',
      displayName: 'Chartise Market Data',
      requiresApiKey: false,
      supportedTimeframes: ['1', '3', '5', '15', '30', '60', '120', '240', 'D', 'W', 'M'],
      capabilities: {
        enumerate: true,
        stream: true,
        symbolInfo: true
      }
    };
  }

  public async loadCatalog(): Promise<ChartisePublicSymbolMeta[]> {
    if (this.symbolsCache) return this.symbolsCache;
    if (this.catalogRequest) return this.catalogRequest;
    const task = (async () => {
      try {
        const res = await this.budget.request(`${this.apiBase}/api/v1/public/market-data/symbols`);
        if (!res?.ok) throw new Error('Catalog unavailable');
        const json = await res.json();
        if (json?.success && Array.isArray(json.items) && json.items.length) {
          const items = json.items.filter((item: ChartisePublicSymbolMeta) => item && typeof item.symbol === 'string' && typeof item.displayName === 'string' && typeof item.displayNameFa === 'string' && Array.isArray(item.aliases) && item.aliases.every(a => typeof a === 'string') && Array.isArray(item.supportedTimeframes));
          if (items.length) { this.symbolsCache = items; return items; }
        }
      } catch { /* Retry on the next catalog request. */ }
      return DEFAULT_FALLBACK_SYMBOLS;
    })();
    this.catalogRequest = task;
    try { return await task; } finally { this.catalogRequest = null; }
  }

  public resolveAlias(rawSymbol: string): string {
    const trimmed = String(rawSymbol ?? '').trim();
    if (!trimmed) return '';
    const clean = trimmed
      .replace(/^chartise:/i, '')
      .toUpperCase()
      .replace(/[\s/._-]+/g, '');
    if (!clean) return '';
    const list = this.symbolsCache || DEFAULT_FALLBACK_SYMBOLS;
    for (const item of list) {
      if (item.symbol === clean) return item.symbol;
      if (item.aliases.some((a) => a.toUpperCase().replace(/[\s/._-]+/g, '') === clean)) {
        return item.symbol;
      }
    }
    if (clean === 'GOLD') return 'XAUUSD';
    return clean;
  }

  public async listSymbols(): Promise<SymbolDescriptor[]> {
    const catalog = await this.loadCatalog();
    return catalog.map((item) => ({
      ticker: item.symbol,
      description: `${item.displayName} — ${item.displayNameFa}`,
      type: item.assetClass,
      market: item.assetClass,
      provider: 'chartise'
    }));
  }

  public resolveSymbolIcon(symbol: SymbolDescriptor): string | undefined {
    return getSymbolIconDataUri(symbol);
  }

  public async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    const catalog = await this.loadCatalog();
    const canonical = this.resolveAlias(ticker);
    if (!canonical) return undefined;
    const meta = catalog.find((s) => s.symbol === canonical);
    if (!meta) return undefined;

    return {
      ticker: meta.symbol,
      name: meta.symbol,
      description: meta.displayName,
      type: meta.assetClass,
      exchange: meta.exchange,
      pricescale: meta.pricescale,
      minmov: meta.minmov,
      has_intraday: true,
      has_daily: true,
      timeframes: {
        finest: '1',
        default: '15',
        list: meta.supportedTimeframes.map(toVelaTimeframe).filter((tf): tf is string => tf !== null)
      },
      timezone: meta.assetClass === 'crypto' ? 'Etc/UTC' : 'America/New_York'
    };
  }

  public async getCalendar(
    ticker: string,
    range: { from: number; to: number; session?: string }
  ): Promise<ReadonlyArray<readonly [number, number]>> {
    if (!Number.isFinite(range.from) || !Number.isFinite(range.to) || range.to <= range.from) {
      return [];
    }
    const canonical = this.resolveAlias(ticker);
    const catalog = await this.loadCatalog();
    const meta = catalog.find((item) => item.symbol === canonical);
    if (meta?.assetClass === 'crypto') {
      return [[range.from, range.to]];
    }
    // FX / Metals standard UTC session windows (Sun 22:00 UTC -> Fri 22:00 UTC)
    const HOUR_MS = 3_600_000;
    const windows: Array<readonly [number, number]> = [];
    let cursor = Math.floor(range.from / HOUR_MS) * HOUR_MS;
    let windowStart: number | null = null;
    while (cursor < range.to) {
      const d = new Date(cursor);
      const day = d.getUTCDay();
      const hour = d.getUTCHours();
      const month = d.getUTCMonth();
      const date = d.getUTCDate();
      const isHoliday = (month === 0 && date === 1) || (month === 11 && date === 25);
      const isClosed = isHoliday || day === 6 || (day === 0 && hour < 22) || (day === 5 && hour >= 22);
      const segStart = Math.max(cursor, range.from);
      const segEnd = Math.min(cursor + HOUR_MS, range.to);
      if (!isClosed) {
        if (windowStart === null) windowStart = segStart;
      } else if (windowStart !== null) {
        windows.push([windowStart, segStart]);
        windowStart = null;
      }
      cursor = segEnd === cursor ? cursor + HOUR_MS : segEnd;
    }
    if (windowStart !== null && windowStart < range.to) {
      windows.push([windowStart, range.to]);
    }
    return windows;
  }

  public async getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
    const canonicalSymbol = this.resolveAlias(ticker);
    const chartiseTf = parseChartiseTimeframe(timeframe);

    if (!chartiseTf) {
      this.emitStatus({
        symbol: canonicalSymbol,
        timeframe: String(timeframe),
        status: 'unavailable',
        sourceLabel: 'Chartise Reference Feed',
        provider: 'chartise',
        freshness: 'UNAVAILABLE',
        updatedAt: Date.now(),
        message: `تایم‌فریم «${timeframe}» پشتیبانی نمی‌شود`
      });
      throw new DataUnavailableError(
        { reason: 'timeframe', finest: '1', default: '15' },
        `Timeframe ${timeframe} is not available on the public feed.`
      );
    }

    const limit = Math.min(2000, Math.max(50, range.limit || 500));
    const reqKey = `${canonicalSymbol}:${chartiseTf}:${limit}:${range.from ?? ''}:${range.to ?? ''}`;

    // Share identical in-flight requests across concurrent cells (e.g. two XAUUSD 15m charts)
    const existingInFlight = this.inFlightRequests.get(reqKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const isBackfillChunk = range.to !== undefined;
    const seriesKey = `${canonicalSymbol}:${chartiseTf}`;
    if (!isBackfillChunk) {
      this.emitStatus({
        symbol: canonicalSymbol,
        timeframe: chartiseTf,
        status: 'loading',
        sourceLabel: 'Chartise Reference Feed',
        provider: 'chartise',
        freshness: 'LOADING',
        updatedAt: null
      });
    }

    const params = new URLSearchParams({
      symbol: canonicalSymbol,
      timeframe: chartiseTf,
      countBack: String(limit)
    });
    if (range.from !== undefined) params.set('from', String(range.from));
    if (range.to !== undefined) params.set('to', String(range.to));

    const fetchPromise = (async (): Promise<OHLCV[]> => {
      try {
        const res = await this.budget.request(`${this.apiBase}/api/v1/public/market-data/bars?${params.toString()}`);
        if (!res) return [];
        const json = await res.json().catch(() => ({}));

        if (!res.ok || !json?.success) {
          if (!isBackfillChunk || !this.statusBySeries.has(seriesKey)) {
            this.emitStatus({
              symbol: canonicalSymbol,
              timeframe: chartiseTf,
              status: 'unavailable',
              sourceLabel: 'Chartise Reference Feed',
              provider: json?.provider || 'chartise',
              freshness: 'UNAVAILABLE',
              updatedAt: Date.now(),
              message: json?.error || `HTTP ${res.status}`
            });
          }
          return [];
        }

        if (typeof json.symbol !== 'string' || !json.symbol.trim() || this.resolveAlias(json.symbol) !== canonicalSymbol ||
            typeof json.timeframe !== 'string' || parseChartiseTimeframe(json.timeframe) !== chartiseTf) {
          throw new Error('Market data response identity mismatch');
        }
        const decodedAll = decodeBars(json.bars, { allowNegativePrices: false });
        if (!validateBarCadence(decodedAll, chartiseTf)) {
          throw new Error('Market data bar cadence mismatch');
        }
        const ohlcv = decodedAll.filter(bar => (range.from === undefined || bar.time >= range.from) && (range.to === undefined || bar.time <= range.to));
        if (false) {
          throw new Error('Market data bar cadence mismatch');
        }

        const freshness = String(json.freshness || 'UNKNOWN').toUpperCase();
        if (ohlcv.length > 0 && !isBackfillChunk) {
          const newest = ohlcv[ohlcv.length - 1]!;
          const existing = this.lastBarBySeries.get(seriesKey);
          if (!existing || newest.time >= existing.time) {
            this.lastBarBySeries.set(seriesKey, { ...newest });
          }
        }
        if (!isBackfillChunk || !this.statusBySeries.has(seriesKey)) {
          this.emitStatus({
            symbol: canonicalSymbol,
            timeframe: chartiseTf,
            status: mapFreshnessToStatus(freshness, ohlcv.length > 0, epochMs(json.updatedAt)),
            sourceLabel: json.source || 'Chartise Reference Feed',
            provider: json.provider || 'mt5',
            freshness,
            updatedAt: epochMs(json.updatedAt),
            message: json.warning || null
          });
        }

        return ohlcv;
      } catch (err: any) {
        if (!isBackfillChunk || !this.statusBySeries.has(seriesKey)) {
          this.emitStatus({
            symbol: canonicalSymbol,
            timeframe: chartiseTf,
            status: 'error',
            sourceLabel: 'Chartise Reference Feed',
            provider: 'chartise',
            freshness: 'DISCONNECTED',
            updatedAt: Date.now(),
            message: err?.message || 'ارتباط با سرویس داده برقرار نشد'
          });
        }
        return [];
      } finally {
        this.inFlightRequests.delete(reqKey);
      }
    })();

    this.inFlightRequests.set(reqKey, fetchPromise);
    return fetchPromise;
  }

  public subscribe(ticker: string, timeframe: string, onBar: (bar: OHLCV) => void): Unsubscribe {
    const symbol = this.resolveAlias(ticker);
    const tf = parseChartiseTimeframe(timeframe);
    if (!tf) return () => {};
    const key = `${symbol}:${tf}`;
    let stream = this.subscriptions.get(key);
    if (!stream) {
      const callbacks = new Set<(bar: OHLCV) => void>();
      let stopped = false, quoteBusy = false, barsBusy = false;
      let lastQuoteTime = 0;
      const broadcast = (bar: OHLCV) => { for (const cb of callbacks) cb({ ...bar }); };
      const reportQuote = (q: PublicQuote | null) => {
        const previous = this.statusBySeries.get(key);
        const freshness = q?.freshness ?? (previous?.freshness === 'MARKET_CLOSED' ? 'MARKET_CLOSED' : 'DISCONNECTED');
        this.emitStatus({ symbol, timeframe: tf, status: isFreshQuote(q) && this.lastBarBySeries.has(key) ? 'live' : !q && previous?.freshness === 'MARKET_CLOSED' ? 'historical' : previous?.updatedAt || q ? 'delayed' : 'unavailable', sourceLabel: q?.source ?? previous?.sourceLabel ?? 'Chartise Reference Feed', provider: q?.provider ?? 'chartise', freshness, updatedAt: q?.updatedAt ?? previous?.updatedAt ?? null, message: q ? null : previous?.message ?? null });
      };
      const pollQuote = async () => {
        if (stopped || quoteBusy) return;
        quoteBusy = true;
        try {
          const q = await this.getQuote(symbol);
          if (stopped) return;
          if (q && q.updatedAt < lastQuoteTime) { reportQuote(null); return; }
          reportQuote(q);
          if (!isFreshQuote(q)) return;
          lastQuoteTime = q.updatedAt;
          const prev = this.lastBarBySeries.get(key);
          const next = prev ? updateFormingBar(prev, q, tf) : null;
          if (next) { this.lastBarBySeries.set(key, next); broadcast(next); }
        } finally { quoteBusy = false; }
      };
      const pollBars = async () => {
        if (stopped || barsBusy) return;
        barsBusy = true;
        try {
          const res = await this.budget.request(`${this.apiBase}/api/v1/public/market-data/bars?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(tf)}&countBack=10`, true);
          if (!res?.ok || stopped) return;
          const json = await res.json();
          if (!json?.success || stopped) return;
          if (typeof json.symbol !== 'string' || !json.symbol.trim() || this.resolveAlias(json.symbol) !== symbol || typeof json.timeframe !== 'string' || parseChartiseTimeframe(json.timeframe) !== tf) return;
          const bars = decodeBars(json.bars, { allowNegativePrices: false });
          if (!validateBarCadence(bars, tf)) return;
          const current = this.lastBarBySeries.get(key);
          for (const bar of bars) {
            if (!current || bar.time >= current.time) {
              this.lastBarBySeries.set(key, bar);
              broadcast(bar);
            }
          }
        } catch { /* The quote path owns connectivity status. */ }
        finally { barsBusy = false; }
      };
      const quoteTimer = setInterval(() => void pollQuote(), 5000);
      const barsTimer = setInterval(() => void pollBars(), 15000);
      stream = { callbacks, dispose: () => { stopped = true; clearInterval(quoteTimer); clearInterval(barsTimer); } };
      this.subscriptions.set(key, stream);
      void pollQuote();
    }
    stream.callbacks.add(onBar);
    const active = stream;
    return () => {
      active.callbacks.delete(onBar);
      if (!active.callbacks.size) { active.dispose(); this.subscriptions.delete(key); }
    };
  }
}
