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
import {
  aggregateOhlcvBars,
  getAggregationSpec,
  type AggregatableTimeframe
} from './ohlcvAggregation';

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
  return map[raw] || map[raw.toUpperCase()] || null;
}

export function toChartiseTimeframe(velaTf: string): CanonicalPublicTimeframe {
  return parseChartiseTimeframe(velaTf) || '15m';
}

export function toVelaTimeframe(chartiseTf: string): string {
  const parsed = parseChartiseTimeframe(chartiseTf);
  if (!parsed) return '15';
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
    '1M': '1M'
  };
  return map[parsed];
}

export function mapFreshnessToStatus(
  freshnessRaw: string | undefined,
  hasBars: boolean
): FeedStatusSnapshot['status'] {
  if (!hasBars) return 'unavailable';
  const f = String(freshnessRaw || '').toUpperCase();
  if (f === 'LIVE' || f === 'FRESH') return 'live';
  if (f === 'DELAYED' || f === 'STALE') return 'delayed';
  return 'historical';
}

export class ChartisePublicProvider implements DataProvider {
  private readonly apiBase: string;
  private readonly onStatus?: (status: FeedStatusSnapshot) => void;
  private symbolsCache: ChartisePublicSymbolMeta[] | null = null;
  private catalogFromApi = false;
  private quoteCache = new Map<string, { at: number; value: { price: number; updatedAt: number; source: 'quote' | 'bar-close'; freshness: string } | null }>();
  private inFlightRequests = new Map<string, Promise<OHLCV[]>>();
  private statusBySeries = new Map<string, FeedStatusSnapshot>();
  private lastBarBySeries = new Map<string, OHLCV>();
  private nonPositiveSeries = new Set<string>();

  constructor(options: {
    apiBase: string;
    onStatus?: (status: FeedStatusSnapshot) => void;
  }) {
    this.apiBase = options.apiBase.replace(/\/+$/, '');
    this.onStatus = options.onStatus;
  }

  public hasNonPositiveBars(symbol: string, timeframe: string): boolean {
    const parsedTf = parseChartiseTimeframe(timeframe);
    if (!parsedTf) return false;
    return this.nonPositiveSeries.has(`${this.resolveAlias(symbol)}:${parsedTf}`);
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
      supportedTimeframes: ['1', '3', '5', '15', '30', '60', '120', '240', 'D', 'W', '1M'],
      capabilities: {
        enumerate: true,
        stream: true,
        symbolInfo: true
      }
    };
  }

  public async loadCatalog(): Promise<ChartisePublicSymbolMeta[]> {
    if (this.symbolsCache) return this.symbolsCache;
    try {
      const res = await fetch(`${this.apiBase}/api/v1/public/market-data/symbols`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json?.success && Array.isArray(json.items) && json.items.length > 0) {
        this.symbolsCache = json.items; this.catalogFromApi = true;
        return this.symbolsCache!;
      }
    } catch {
      // Fallback to minimal list if catalog endpoint is unreachable
    }
    return DEFAULT_FALLBACK_SYMBOLS;
  }

  public resolveAlias(rawSymbol: string): string {
    const clean = String(rawSymbol || 'XAUUSD')
      .trim()
      .replace(/^chartise:/i, '')
      .toUpperCase()
      .replace(/[\s/._-]+/g, '');
    const list = this.symbolsCache || DEFAULT_FALLBACK_SYMBOLS;
    for (const item of list) {
      if (item.symbol === clean) return item.symbol;
      if (item.aliases.some((a) => a.toUpperCase().replace(/[\s/._-]+/g, '') === clean)) {
        return item.symbol;
      }
    }
    if (clean === 'GOLD') return 'XAUUSD';
    return clean || 'XAUUSD';
  }

  public isCatalogFromApi(): boolean { return this.catalogFromApi; }

  public getSymbolMeta(symbol: string): ChartisePublicSymbolMeta | undefined {
    const canonical = this.resolveAlias(symbol);
    const list = this.symbolsCache || DEFAULT_FALLBACK_SYMBOLS;
    return list.find((s) => s.symbol === canonical);
  }

  public async getReferenceQuote(
    rawSymbol: string,
    maxAgeMs = 4_000,
    signal?: AbortSignal
  ): Promise<{ price: number; updatedAt: number; source: 'quote' | 'bar-close'; freshness: string } | null> {
    const symbol = this.resolveAlias(rawSymbol);
    const cached = this.quoteCache.get(symbol);
    if (cached && maxAgeMs > 0 && Date.now() - cached.at < maxAgeMs) {
      return cached.value;
    }

    try {
      const res = await fetch(
        `${this.apiBase}/api/v1/public/market-data/quote?symbol=${encodeURIComponent(symbol)}`,
        { signal }
      );
      if (res.ok) {
        const q = await res.json().catch(() => null);
        const price = Number(q?.bid ?? q?.last ?? q?.ask);
        if (q?.success && Number.isFinite(price) && price > 0) {
          const value = {
            price,
            updatedAt: Number(q.updatedAt || Date.now()),
            source: 'quote' as const,
            freshness: String(q.freshness || 'LIVE').toUpperCase()
          };
          this.quoteCache.set(symbol, { at: Date.now(), value });
          return value;
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return null;
    }

    // Fallback to latest real bar close when live quote endpoint is unavailable (e.g. 404)
    for (const tf of ['1m', '15m'] as const) {
      try {
        const res = await fetch(
          `${this.apiBase}/api/v1/public/market-data/bars?symbol=${encodeURIComponent(symbol)}&timeframe=${tf}&countBack=2`,
          { signal }
        );
        if (!res.ok) continue;
        const json = await res.json().catch(() => null);
        const bars = Array.isArray(json?.bars) ? json.bars : [];
        if (bars.length > 0) {
          const last = bars[bars.length - 1];
          const close = Number(last?.close);
          const ts = Number(last?.timestamp > 1e12 ? last.timestamp : last?.timestamp * 1000);
          if (Number.isFinite(close) && close > 0) {
            const value = {
              price: close,
              updatedAt: Number.isFinite(ts) ? ts : Date.now(),
              source: 'bar-close' as const,
              freshness: String(json?.freshness || 'DELAYED').toUpperCase()
            };
            this.quoteCache.set(symbol, { at: Date.now(), value });
            return value;
          }
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return null;
      }
    }

    this.quoteCache.set(symbol, { at: Date.now(), value: null });
    return null;
  }

  public async listSymbols(): Promise<SymbolDescriptor[]> {
    const catalog = await this.loadCatalog();
    return catalog.map((item) => ({
      ticker: item.symbol,
      description: `${item.displayName} — ${item.displayNameFa}${item.aliases?.length ? ` · ${item.aliases.slice(0, 4).join(', ')}` : ''}`,
      type: item.assetClass,
      market: item.assetClass,
      provider: 'chartise'
    }));
  }

  public resolveSymbolIcon(symbol: SymbolDescriptor): string | undefined {
    return getSymbolIconDataUri(symbol);
  }

  public async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    const canonical = this.resolveAlias(ticker);
    const catalog = await this.loadCatalog();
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
        list: meta.supportedTimeframes.map(toVelaTimeframe)
      },
      timezone: meta.assetClass === 'crypto' ? 'Etc/UTC' : 'America/New_York'
    };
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
        let res = await fetch(`${this.apiBase}/api/v1/public/market-data/bars?${params.toString()}`);
        let json = await res.json().catch(() => ({}));
        let aggregatedFromBase = false;
        const aggSpec = getAggregationSpec(chartiseTf);
        if (
          (!res.ok || !json?.success) &&
          aggSpec &&
          (res.status === 400 || json?.error === 'UNSUPPORTED_TIMEFRAME')
        ) {
          const baseParams = new URLSearchParams({
            symbol: canonicalSymbol,
            timeframe: aggSpec.baseTf,
            countBack: String(Math.min(2000, limit * aggSpec.multiplier))
          });
          if (range.from !== undefined) baseParams.set('from', String(range.from));
          if (range.to !== undefined) baseParams.set('to', String(range.to));
          res = await fetch(`${this.apiBase}/api/v1/public/market-data/bars?${baseParams.toString()}`);
          json = await res.json().catch(() => ({}));
          aggregatedFromBase = true;
        }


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

        const rawBars = Array.isArray(json.bars) ? json.bars : [];
        const rawOhlcv: OHLCV[] = rawBars
          .map((b: any) => ({
            time: Number(b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000),
            open: Number(b.open),
            high: Number(b.high),
            low: Number(b.low),
            close: Number(b.close),
            volume: b.volume !== undefined ? Number(b.volume) : 0
          }))
          .filter((b: OHLCV) => Number.isFinite(b.time) && Number.isFinite(b.open) && Number.isFinite(b.close))
          .sort((a: OHLCV, b: OHLCV) => a.time - b.time);

        const ohlcv: OHLCV[] = aggregatedFromBase ? aggregateOhlcvBars(rawOhlcv, chartiseTf as AggregatableTimeframe) : rawOhlcv;

        const freshness = String(json.freshness || 'UNKNOWN').toUpperCase();
        if (ohlcv.some((b) => b.low <= 0 || b.open <= 0 || b.close <= 0)) {
          this.nonPositiveSeries.add(seriesKey);
        } else if (!isBackfillChunk) {
          this.nonPositiveSeries.delete(seriesKey);
        }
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
            status: mapFreshnessToStatus(freshness, ohlcv.length > 0),
            sourceLabel: json.source || 'Chartise Reference Feed',
            provider: json.provider || 'mt5',
            freshness,
            updatedAt: Number(json.updatedAt || Date.now()),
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
    const canonicalSymbol = this.resolveAlias(ticker);
    const chartiseTf = parseChartiseTimeframe(timeframe);
    if (!chartiseTf) {
      return () => {};
    }

    const tfMsMap: Record<CanonicalPublicTimeframe, number> = {
      '1m': 60_000,
      '3m': 3 * 60_000,
      '5m': 5 * 60_000,
      '15m': 15 * 60_000,
      '30m': 30 * 60_000,
      '1h': 60 * 60_000,
      '2h': 2 * 60 * 60_000,
      '4h': 4 * 60 * 60_000,
      '1D': 24 * 60 * 60_000,
      '1W': 7 * 24 * 60 * 60_000,
      '1M': 30 * 24 * 60 * 60_000
    };
    const intervalMs = tfMsMap[chartiseTf];
    const seriesKey = `${canonicalSymbol}:${chartiseTf}`;
    let stopped = false;

    const pollLiveQuote = async () => {
      if (stopped) return;
      try {
        const res = await fetch(
          `${this.apiBase}/api/v1/public/market-data/quote?symbol=${encodeURIComponent(canonicalSymbol)}`
        );
        if (!res.ok || stopped) return;
        const q = await res.json().catch(() => null);
        if (!q?.success || stopped) return;

        const price = Number(q.bid ?? q.last ?? q.ask);
        const tsMs = Number(q.updatedAt || Date.now());
        if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(tsMs)) return;

        const bucketTime =
          chartiseTf === '1M'
            ? Date.UTC(new Date(tsMs).getUTCFullYear(), new Date(tsMs).getUTCMonth(), 1)
            : Math.floor(tsMs / intervalMs) * intervalMs;
        const prev = this.lastBarBySeries.get(seriesKey);

        let nextBar: OHLCV;
        if (prev && prev.time === bucketTime) {
          nextBar = {
            ...prev,
            high: Math.max(prev.high, price),
            low: Math.min(prev.low, price),
            close: price
          };
        } else if (!prev || bucketTime > prev.time) {
          nextBar = {
            time: bucketTime,
            open: prev ? prev.close : price,
            high: prev ? Math.max(prev.close, price) : price,
            low: prev ? Math.min(prev.close, price) : price,
            close: price,
            volume: 0
          };
        } else {
          return;
        }

        this.lastBarBySeries.set(seriesKey, nextBar);
        onBar(nextBar);

        const freshness = String(q.freshness || 'LIVE').toUpperCase();
        this.emitStatus({
          symbol: canonicalSymbol,
          timeframe: chartiseTf,
          status: mapFreshnessToStatus(freshness, true),
          sourceLabel: q.source || 'MT5 Terminal',
          provider: q.provider || 'mt5',
          freshness,
          updatedAt: tsMs
        });
      } catch {
        // Non-fatal background quote poll error
      }
    };

    const pollBarsBackup = async () => {
      if (stopped) return;
      try {
        const res = await fetch(
          `${this.apiBase}/api/v1/public/market-data/bars?symbol=${encodeURIComponent(canonicalSymbol)}&timeframe=${encodeURIComponent(chartiseTf)}&countBack=10`
        );
        if (!res.ok || stopped) return;
        const json = await res.json().catch(() => null);
        if (!json?.success || !Array.isArray(json.bars) || json.bars.length === 0 || stopped) return;
        const last = json.bars[json.bars.length - 1];
        const bar: OHLCV = {
          time: Number(last.timestamp > 1e12 ? last.timestamp : last.timestamp * 1000),
          open: Number(last.open),
          high: Number(last.high),
          low: Number(last.low),
          close: Number(last.close),
          volume: last.volume !== undefined ? Number(last.volume) : 0
        };
        if (Number.isFinite(bar.time) && Number.isFinite(bar.close)) {
          const current = this.lastBarBySeries.get(seriesKey);
          if (!current || bar.time >= current.time) {
            this.lastBarBySeries.set(seriesKey, bar);
            onBar(bar);
          }
        }
      } catch {
        // Non-fatal background poll error
      }
    };

    void pollLiveQuote();
    const quoteTimer = window.setInterval(pollLiveQuote, 2000);
    const barsTimer = window.setInterval(pollBarsBackup, 15000);
    return () => {
      stopped = true;
      window.clearInterval(quoteTimer);
      window.clearInterval(barsTimer);
    };
  }
}
