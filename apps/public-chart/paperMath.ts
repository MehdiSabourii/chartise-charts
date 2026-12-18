import type { OHLCV } from '../../src/core/model/ohlcv';

export type PaperSide = 'long' | 'short';
export function paperPnl(side: PaperSide, quantity: number, entry: number, exit: number, feeBps = 0): number {
  return ((side === 'long' ? exit - entry : entry - exit) - (entry + exit) * feeBps / 10_000) * quantity;
}
/** Candle-only execution: no hidden ticks. For an ambiguous stop and target, stop wins.
 * Gap stop executes at the open when worse; limit/target never claims a better unseen fill. */
export function replayExit(side: PaperSide, bar: OHLCV, stop: number | null, target: number | null): { price: number; reason: string } | null {
  if (stop != null && (side === 'long' ? bar.low <= stop : bar.high >= stop)) {
    return { price: side === 'long' ? Math.min(stop, bar.open) : Math.max(stop, bar.open), reason: 'stop-loss' };
  }
  if (target != null && (side === 'long' ? bar.high >= target : bar.low <= target)) return { price: target, reason: 'take-profit' };
  return null;
}
