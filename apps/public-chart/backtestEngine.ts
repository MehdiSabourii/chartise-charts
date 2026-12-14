import type { OHLCV } from '../../src/core/model/ohlcv';

export type BacktestStrategyId = 'ema-cross' | 'rsi-reversion' | 'bb-breakout';

export interface BacktestParams {
  symbol: string;
  timeframe: string;
  source: string;
  timezone: string;
  strategy: BacktestStrategyId;
  initialCapital: number;
  positionSizePct: number;
  commissionBps: number;
  slippageBps: number;
  fastPeriod?: number;
  slowPeriod?: number;
  rsiPeriod?: number;
  oversold?: number;
  overbought?: number;
  bbPeriod?: number;
  bbStdDev?: number;
}

export interface BacktestTrade {
  id: number;
  side: 'long' | 'short';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnl: number;
  commission: number;
  netPnl: number;
  returnPct: number;
  exitReason: 'signal' | 'end-of-data';
}

export interface BacktestCoverage {
  symbol: string;
  timeframe: string;
  source: string;
  timezone: string;
  barCount: number;
  warmupBars: number;
  firstBarTime: number | null;
  lastBarTime: number | null;
  commissionBps: number;
  slippageBps: number;
}

export interface BacktestReport {
  ok: boolean;
  error?: string;
  coverage: BacktestCoverage;
  initialCapital: number;
  finalEquity: number;
  netPnl: number;
  returnPct: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number | null;
  maxDrawdownAbs: number;
  maxDrawdownPct: number;
  expectancy: number | null;
  profitFactor: number | null;
  trades: BacktestTrade[];
}

function computeEmaSeries(values: readonly number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period < 1 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i]!;
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i]! * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function computeRsiSeries(values: readonly number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period < 1 || values.length <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i]! - values[i - 1]!;
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i]! - values[i - 1]!;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeBollingerSeries(
  values: readonly number[],
  period: number,
  stdDevMult: number
): Array<{ mid: number; upper: number; lower: number } | null> {
  const out: Array<{ mid: number; upper: number; lower: number } | null> = new Array(values.length).fill(null);
  if (period < 2 || values.length < period) return out;
  for (let i = period - 1; i < values.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += values[j]!;
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = values[j]! - mean;
      sq += d * d;
    }
    const sd = Math.sqrt(sq / period);
    out[i] = { mid: mean, upper: mean + stdDevMult * sd, lower: mean - stdDevMult * sd };
  }
  return out;
}

function applySlippage(price: number, side: 'buy' | 'sell', slippageBps: number): number {
  const factor = Math.max(0, slippageBps) / 10_000;
  return side === 'buy' ? price * (1 + factor) : price * (1 - factor);
}

/**
 * Deterministic, zero-lookahead historical backtest runner on OHLCV bars.
 * Signals are evaluated strictly on bar `i` close; fills execute on bar `i + 1` open.
 */
export function runDeterministicBacktest(
  rawBars: readonly OHLCV[],
  params: BacktestParams
): BacktestReport {
  const bars = [...rawBars]
    .filter(
      (b) =>
        Number.isFinite(b.time) &&
        Number.isFinite(b.open) &&
        b.open > 0 &&
        Number.isFinite(b.close) &&
        b.close > 0
    )
    .sort((a, b) => a.time - b.time);

  const initialCapital = Math.max(1, params.initialCapital);
  const posPct = Math.min(100, Math.max(1, params.positionSizePct)) / 100;
  const commRate = Math.max(0, params.commissionBps) / 10_000;
  const slippageBps = Math.max(0, params.slippageBps);

  const fastPeriod = Math.max(2, Math.floor(params.fastPeriod ?? 9));
  const slowPeriod = Math.max(fastPeriod + 1, Math.floor(params.slowPeriod ?? 21));
  const rsiPeriod = Math.max(2, Math.floor(params.rsiPeriod ?? 14));
  const oversold = Math.min(49, Math.max(5, params.oversold ?? 30));
  const overbought = Math.max(51, Math.min(95, params.overbought ?? 70));
  const bbPeriod = Math.max(5, Math.floor(params.bbPeriod ?? 20));
  const bbStdDev = Math.max(0.5, params.bbStdDev ?? 2);

  const warmupBars =
    params.strategy === 'ema-cross'
      ? slowPeriod + 1
      : params.strategy === 'rsi-reversion'
        ? rsiPeriod + 1
        : bbPeriod + 1;

  const baseCoverage: BacktestCoverage = {
    symbol: params.symbol,
    timeframe: params.timeframe,
    source: params.source,
    timezone: params.timezone,
    barCount: bars.length,
    warmupBars,
    firstBarTime: bars[0]?.time ?? null,
    lastBarTime: bars[bars.length - 1]?.time ?? null,
    commissionBps: params.commissionBps,
    slippageBps: params.slippageBps
  };

  if (bars.length <= warmupBars + 2) {
    return {
      ok: false,
      error: `Insufficient historical bars (${bars.length}) for strategy warm-up (${warmupBars} bars required).`,
      coverage: baseCoverage,
      initialCapital,
      finalEquity: initialCapital,
      netPnl: 0,
      returnPct: 0,
      totalTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRate: null,
      maxDrawdownAbs: 0,
      maxDrawdownPct: 0,
      expectancy: null,
      profitFactor: null,
      trades: []
    };
  }

  const closes = bars.map((b) => b.close);
  const fastEma = params.strategy === 'ema-cross' ? computeEmaSeries(closes, fastPeriod) : [];
  const slowEma = params.strategy === 'ema-cross' ? computeEmaSeries(closes, slowPeriod) : [];
  const rsi = params.strategy === 'rsi-reversion' ? computeRsiSeries(closes, rsiPeriod) : [];
  const bb = params.strategy === 'bb-breakout' ? computeBollingerSeries(closes, bbPeriod, bbStdDev) : [];

  let equity = initialCapital;
  let peakEquity = initialCapital;
  let maxDrawdownAbs = 0;
  let maxDrawdownPct = 0;

  let openPos: {
    side: 'long' | 'short';
    entryTime: number;
    entryPrice: number;
    quantity: number;
    entryCommission: number;
  } | null = null;

  const trades: BacktestTrade[] = [];
  let tradeSeq = 1;

  const updateDrawdown = (markEquity: number) => {
    if (markEquity > peakEquity) peakEquity = markEquity;
    const ddAbs = Math.max(0, peakEquity - markEquity);
    const ddPct = peakEquity > 0 ? (ddAbs / peakEquity) * 100 : 0;
    if (ddAbs > maxDrawdownAbs) maxDrawdownAbs = ddAbs;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
  };

  const closeOpen = (fillPrice: number, exitTime: number, reason: 'signal' | 'end-of-data') => {
    if (!openPos) return;
    const grossPnl =
      (openPos.side === 'long' ? fillPrice - openPos.entryPrice : openPos.entryPrice - fillPrice) *
      openPos.quantity;
    const exitCommission = fillPrice * openPos.quantity * commRate;
    const totalComm = openPos.entryCommission + exitCommission;
    const netPnl = grossPnl - totalComm;
    const notional = openPos.entryPrice * openPos.quantity;
    const returnPct = notional > 0 ? (netPnl / notional) * 100 : 0;

    equity += netPnl;
    trades.push({
      id: tradeSeq++,
      side: openPos.side,
      entryTime: openPos.entryTime,
      exitTime,
      entryPrice: openPos.entryPrice,
      exitPrice: fillPrice,
      quantity: openPos.quantity,
      grossPnl,
      commission: totalComm,
      netPnl,
      returnPct,
      exitReason: reason
    });
    openPos = null;
    updateDrawdown(equity);
  };

  // Evaluate signal at bar `i` close -> execute on bar `i + 1` open (zero lookahead)
  for (let i = warmupBars; i < bars.length - 1; i++) {
    let targetSide: 'long' | 'short' | 'flat' | null = null;

    if (params.strategy === 'ema-cross') {
      const fPrev = fastEma[i - 1];
      const sPrev = slowEma[i - 1];
      const fCurr = fastEma[i];
      const sCurr = slowEma[i];
      if (fPrev != null && sPrev != null && fCurr != null && sCurr != null) {
        if (fPrev <= sPrev && fCurr > sCurr) targetSide = 'long';
        else if (fPrev >= sPrev && fCurr < sCurr) targetSide = 'short';
      }
    } else if (params.strategy === 'rsi-reversion') {
      const rPrev = rsi[i - 1];
      const rCurr = rsi[i];
      if (rPrev != null && rCurr != null) {
        if (rPrev <= oversold && rCurr > oversold) targetSide = 'long';
        else if (rPrev >= overbought && rCurr < overbought) targetSide = 'short';
      }
    } else if (params.strategy === 'bb-breakout') {
      const bCurr = bb[i];
      const cPrev = closes[i - 1]!;
      const cCurr = closes[i]!;
      const bPrev = bb[i - 1];
      if (bCurr && bPrev) {
        if (cPrev <= bPrev.upper && cCurr > bCurr.upper) targetSide = 'long';
        else if (cPrev >= bPrev.lower && cCurr < bCurr.lower) targetSide = 'short';
        else if (openPos?.side === 'long' && cCurr < bCurr.mid) targetSide = 'flat';
        else if (openPos?.side === 'short' && cCurr > bCurr.mid) targetSide = 'flat';
      }
    }

    const nextBar = bars[i + 1]!;
    if (targetSide === 'flat' && openPos) {
      const fill = applySlippage(
        nextBar.open,
        openPos.side === 'long' ? 'sell' : 'buy',
        slippageBps
      );
      closeOpen(fill, nextBar.time, 'signal');
    } else if ((targetSide === 'long' || targetSide === 'short') && (!openPos || (openPos as { side: string }).side !== targetSide)) {
      if (openPos) {
        const exitFill = applySlippage(
          nextBar.open,
          openPos.side === 'long' ? 'sell' : 'buy',
          slippageBps
        );
        closeOpen(exitFill, nextBar.time, 'signal');
      }
      if (equity > 0) {
        const entryFill = applySlippage(
          nextBar.open,
          targetSide === 'long' ? 'buy' : 'sell',
          slippageBps
        );
        const allocation = equity * posPct;
        const quantity = allocation / entryFill;
        if (Number.isFinite(quantity) && quantity > 0) {
          openPos = {
            side: targetSide,
            entryTime: nextBar.time,
            entryPrice: entryFill,
            quantity,
            entryCommission: entryFill * quantity * commRate
          };
        }
      }
    }

    if (openPos) {
      const unrealized =
        (openPos.side === 'long'
          ? nextBar.close - openPos.entryPrice
          : openPos.entryPrice - nextBar.close) * openPos.quantity;
      updateDrawdown(equity + unrealized - openPos.entryCommission);
    }
  }

  if (openPos) {
    const lastBar = bars[bars.length - 1]!;
    const fill = applySlippage(
      lastBar.close,
      openPos.side === 'long' ? 'sell' : 'buy',
      slippageBps
    );
    closeOpen(fill, lastBar.time, 'end-of-data');
  }

  const totalTrades = trades.length;
  const winningTrades = trades.filter((t) => t.netPnl > 0).length;
  const losingTrades = trades.filter((t) => t.netPnl < 0).length;
  const grossProfit = trades.filter((t) => t.netPnl > 0).reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.netPnl < 0).reduce((s, t) => s + t.netPnl, 0));

  const netPnl = equity - initialCapital;
  const returnPct = (netPnl / initialCapital) * 100;

  return {
    ok: true,
    coverage: baseCoverage,
    initialCapital,
    finalEquity: equity,
    netPnl,
    returnPct,
    totalTrades,
    winningTrades,
    losingTrades,
    winRate: totalTrades > 0 ? (winningTrades / totalTrades) * 100 : null,
    maxDrawdownAbs,
    maxDrawdownPct,
    expectancy: totalTrades > 0 ? netPnl / totalTrades : null,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
    trades
  };
}
