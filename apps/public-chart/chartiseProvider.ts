import type { OHLCV } from '../../src/core/model/ohlcv';
import type { BarRange, SymbolInfo } from '../../src/core/ports/MarketDataFeed';
import type {
  DataProvider,
  ProviderInfo,
  SymbolDescriptor
} from '../../src/core/ports/DataProvider';
import type { Unsubscribe } from '../../src/core/util/types';

export interface ChartisePublicSymbolMeta {
  symbol: string;
  displayName: string;
  displayNameFa: string;
  aliases: string[];
  assetClass: 'metals' | 'forex' | 'crypto' | 'indices';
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
    supportedTimeframes: ['1m', '5m', '15m', '30m', '1h', '4h', '1D']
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
    supportedTimeframes: ['1m', '5m', '15m', '30m', '1h', '4h', '1D']
  }
];

export function toChartiseTimeframe(velaTf: string): string {
  const raw = String(velaTf || '15').trim();
  const map: Record<string, string> = {
    '1': '1m',
    '1m': '1m',
    '5': '5m',
    '5m': '5m',
    '15': '15m',
    '15m': '15m',
    '30': '30m',
    '30m': '30m',
    '60': '1h',
    '1h': '1h',
    '240': '4h',
    '4h': '4h',
    D: '1D',
    '1D': '1D',
    '1d': '1D'
  };
  return map[raw] || '15m';
}

export function toVelaTimeframe(chartiseTf: string): string {
  const raw = String(chartiseTf || '15m').trim();
  const map: Record<string, string> = {
    '1m': '1',
    '1': '1',
    '5m': '5',
    '5': '5',
    '15m': '15',
    '15': '15',
    '30m': '30',
    '30': '30',
    '1h': '60',
    '60': '60',
    '4h': '240',
    '240': '240',
    '1D': 'D',
    '1d': 'D',
    D: 'D'
  };
  return map[raw] || '15';
}

export class ChartisePublicProvider implements DataProvider {
  private readonly apiBase: string;
  private readonly onStatus?: (status: FeedStatusSnapshot) => void;
  private symbolsCache: ChartisePublicSymbolMeta[] | null = null;
  private seriesRequests = new Map<string, { controller: AbortController; gen: number }>();
  private statusBySeries = new Map<string, FeedStatusSnapshot>();
  private globalGen = 0;

  constructor(options: {
    apiBase: string;
    onStatus?: (status: FeedStatusSnapshot) => void;
  }) {
    this.apiBase = options.apiBase.replace(/\/+$/, '');
    this.onStatus = options.onStatus;
  }

  public getStatus(symbol: string, timeframe: string): FeedStatusSnapshot | undefined {
    const key = `${this.resolveAlias(symbol)}:${toChartiseTimeframe(timeframe)}`;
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
      supportedTimeframes: ['1', '5', '15', '30', '60', '240', 'D'],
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
        this.symbolsCache = json.items;
        return this.symbolsCache!;
      }
    } catch {
      // Fallback to minimal list if catalog endpoint is unreachable
    }
    return DEFAULT_FALLBACK_SYMBOLS;
  }

  public resolveAlias(rawSymbol: string): string {
    const clean = String(rawSymbol || 'XAUUSD').trim().toUpperCase().replace(/[\s/._-]+/g, '');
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
    const chartiseTf = toChartiseTimeframe(timeframe);
    const seriesKey = `${canonicalSymbol}:${chartiseTf}`;

    // Abort only an older in-flight request for the SAME symbol+timeframe (never cancel another chart cell!)
    const prev = this.seriesRequests.get(seriesKey);
    if (prev) {
      prev.controller.abort();
    }
    const controller = new AbortController();
    const myGen = ++this.globalGen;
    this.seriesRequests.set(seriesKey, { controller, gen: myGen });

    this.emitStatus({
      symbol: canonicalSymbol,
      timeframe: chartiseTf,
      status: 'loading',
      sourceLabel: 'Chartise Reference Feed',
      provider: 'chartise',
      freshness: 'LOADING',
      updatedAt: null
    });

    const params = new URLSearchParams({
      symbol: canonicalSymbol,
      timeframe: chartiseTf,
      countBack: String(Math.min(2000, Math.max(50, range.limit || 500)))
    });
    if (range.from !== undefined) params.set('from', String(range.from));
    if (range.to !== undefined) params.set('to', String(range.to));

    try {
      const res = await fetch(`${this.apiBase}/api/v1/public/market-data/bars?${params.toString()}`, {
        signal: controller.signal
      });
      const json = await res.json().catch(() => ({}));

      // Ignore stale response if a newer request for THIS series was already issued
      if (this.seriesRequests.get(seriesKey)?.gen !== myGen) {
        return [];
      }

      if (!res.ok || !json?.success) {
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
        return [];
      }

      const rawBars = Array.isArray(json.bars) ? json.bars : [];
      const ohlcv: OHLCV[] = rawBars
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

      const freshness = String(json.freshness || 'UNKNOWN').toUpperCase();
      const mappedStatus: FeedStatusSnapshot['status'] =
        ohlcv.length === 0
          ? 'unavailable'
          : freshness === 'LIVE' || freshness === 'FRESH'
            ? 'live'
            : freshness === 'DELAYED' || freshness === 'STALE'
              ? 'delayed'
              : 'historical';

      this.emitStatus({
        symbol: canonicalSymbol,
        timeframe: chartiseTf,
        status: mappedStatus,
        sourceLabel: json.source || 'Chartise Reference Feed',
        provider: json.provider || 'mt5',
        freshness,
        updatedAt: Number(json.updatedAt || Date.now()),
        message: json.warning || null
      });

      return ohlcv;
    } catch (err: any) {
      if (err?.name === 'AbortError' || this.seriesRequests.get(seriesKey)?.gen !== myGen) {
        return [];
      }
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
      return [];
    }
  }

  public subscribe(ticker: string, timeframe: string, onBar: (bar: OHLCV) => void): Unsubscribe {
    const canonicalSymbol = this.resolveAlias(ticker);
    const chartiseTf = toChartiseTimeframe(timeframe);
    let stopped = false;

    const pollLatest = async () => {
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
          onBar(bar);
          this.emitStatus({
            symbol: canonicalSymbol,
            timeframe: chartiseTf,
            status: String(json.freshness || '').toUpperCase() === 'LIVE' ? 'live' : 'historical',
            sourceLabel: json.source || 'Chartise Reference Feed',
            provider: json.provider || 'mt5',
            freshness: String(json.freshness || 'LIVE'),
            updatedAt: Number(json.updatedAt || Date.now())
          });
        }
      } catch {
        // Non-fatal background poll error
      }
    };

    const timer = window.setInterval(pollLatest, 5000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }
}
