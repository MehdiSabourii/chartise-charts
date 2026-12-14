import { msg } from '../../src/core/i18n/message';
import { registerIcon, svg16 } from '../../src/core/icons';
import { registerSidePanel, type SidePanelHandle, type WidgetContext } from '../../src/plugin';
import {
  PUBLIC_TIMEFRAMES,
  toChartiseTimeframe,
  toVelaTimeframe,
  type ChartisePublicProvider
} from './chartiseProvider';
import {
  runDeterministicBacktest,
  type BacktestReport,
  type BacktestStrategyId
} from './backtestEngine';

const labels = (ctx: WidgetContext, en: string, fa: string): string =>
  ctx.i18n.direction === 'rtl' ? fa : en;

const fmtNum = (val: number | null | undefined, digits = 2): string =>
  val == null || !Number.isFinite(val)
    ? 'N/A'
    : val.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function registerChartiseBacktestPanel(provider: ChartisePublicProvider): () => void {
  registerIcon(
    'chartise-backtest',
    svg16('<path d="M2.5 12.5h11"/><path d="M4 10V6.5M8 10V3.5M12 10V5"/>')
  );

  return registerSidePanel({
    id: 'chartise-backtest',
    title: msg('chartise.backtest.title', 'Backtest'),
    icon: 'chartise-backtest',
    order: 23,
    width: 360,
    resizable: true,
    minWidth: 290,
    maxWidth: 540,
    mount(ctx, body) {
      const doc = body.ownerDocument;
      const root = doc.createElement('div');
      root.className = 'cp-panel';

      const form = doc.createElement('div');
      form.className = 'cp-grid';

      const symbolInput = doc.createElement('input');
      symbolInput.className = 'cp-input';
      symbolInput.type = 'text';
      let initialSym = 'XAUUSD';
      try { initialSym = provider.resolveAlias(ctx.symbol); } catch { /* no active cell yet */ }
      symbolInput.value = initialSym;

      const tfSelect = doc.createElement('select');
      tfSelect.className = 'cp-select';
      for (const tf of PUBLIC_TIMEFRAMES) {
        const opt = doc.createElement('option');
        opt.value = tf;
        opt.textContent = tf;
        tfSelect.append(opt);
      }
      let initialTf = '15m';
      try { initialTf = toChartiseTimeframe(ctx.timeframe); } catch { /* no active cell yet */ }
      tfSelect.value = initialTf;

      const barsSelect = doc.createElement('select');
      barsSelect.className = 'cp-select';
      for (const count of [300, 500, 1000, 2000]) {
        const opt = doc.createElement('option');
        opt.value = String(count);
        opt.textContent = `${count} bars`;
        barsSelect.append(opt);
      }
      barsSelect.value = '500';

      const strategySelect = doc.createElement('select');
      strategySelect.className = 'cp-select';
      const strategies: Array<[BacktestStrategyId, string]> = [
        ['ema-cross', 'EMA Crossover (9 / 21)'],
        ['rsi-reversion', 'RSI Mean Reversion (14)'],
        ['bb-breakout', 'Bollinger Breakout (20, 2)']
      ];
      for (const [id, title] of strategies) {
        const opt = doc.createElement('option');
        opt.value = id;
        opt.textContent = title;
        strategySelect.append(opt);
      }

      const capitalInput = doc.createElement('input');
      capitalInput.className = 'cp-input';
      capitalInput.type = 'number';
      capitalInput.min = '100';
      capitalInput.step = '100';
      capitalInput.value = '10000';

      const sizePctInput = doc.createElement('input');
      sizePctInput.className = 'cp-input';
      sizePctInput.type = 'number';
      sizePctInput.min = '1';
      sizePctInput.max = '100';
      sizePctInput.step = '1';
      sizePctInput.value = '10';

      const commInput = doc.createElement('input');
      commInput.className = 'cp-input';
      commInput.type = 'number';
      commInput.min = '0';
      commInput.step = '0.5';
      commInput.value = '2';

      const slipInput = doc.createElement('input');
      slipInput.className = 'cp-input';
      slipInput.type = 'number';
      slipInput.min = '0';
      slipInput.step = '0.5';
      slipInput.value = '1';

      const paramA = doc.createElement('input');
      paramA.className = 'cp-input';
      paramA.type = 'number';
      paramA.value = '9';

      const paramB = doc.createElement('input');
      paramB.className = 'cp-input';
      paramB.type = 'number';
      paramB.value = '21';

      const labeled = (labelText: string, el: HTMLElement) => {
        const wrap = doc.createElement('label');
        wrap.className = 'cp-field';
        const span = doc.createElement('span');
        span.className = 'cp-field-label';
        span.textContent = labelText;
        wrap.append(span, el);
        return wrap;
      };

      const fieldSymbol = labeled('', symbolInput);
      const fieldTf = labeled('', tfSelect);
      const fieldBars = labeled('', barsSelect);
      const fieldStrat = labeled('', strategySelect);
      const fieldCap = labeled('', capitalInput);
      const fieldSize = labeled('', sizePctInput);
      const fieldComm = labeled('', commInput);
      const fieldSlip = labeled('', slipInput);
      const fieldParamA = labeled('', paramA);
      const fieldParamB = labeled('', paramB);

      form.append(
        fieldSymbol,
        fieldTf,
        fieldStrat,
        fieldBars,
        fieldParamA,
        fieldParamB,
        fieldCap,
        fieldSize,
        fieldComm,
        fieldSlip
      );

      const actions = doc.createElement('div');
      actions.className = 'cp-toolbar';
      const runBtn = doc.createElement('button');
      runBtn.type = 'button';
      runBtn.className = 'cp-button cp-button-primary';
      const plotBtn = doc.createElement('button');
      plotBtn.type = 'button';
      plotBtn.className = 'cp-button';
      plotBtn.disabled = true;
      const clearBtn = doc.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'cp-button';
      actions.append(runBtn, plotBtn, clearBtn);

      const status = doc.createElement('div');
      status.className = 'cp-muted';
      const summary = doc.createElement('div');
      summary.className = 'cp-section';
      const ledger = doc.createElement('div');
      ledger.className = 'cp-section cp-scroll';

      root.append(form, actions, status, summary, ledger);
      body.replaceChildren(root);

      let lastReport: BacktestReport | null = null;
      let runGeneration = 0;
      let disposed = false;

      const syncStrategyParamLabels = () => {
        const s = strategySelect.value as BacktestStrategyId;
        const setLbl = (wrap: HTMLElement, en: string, fa: string) => {
          const span = wrap.querySelector('.cp-field-label');
          if (span) span.textContent = labels(ctx, en, fa);
        };
        setLbl(fieldSymbol, 'Symbol', 'نماد');
        setLbl(fieldTf, 'Timeframe', 'تایم‌فریم');
        setLbl(fieldStrat, 'Strategy', 'استراتژی');
        setLbl(fieldBars, 'History Bars', 'تعداد کندل');
        setLbl(fieldCap, 'Initial Capital', 'سرمایه اولیه');
        setLbl(fieldSize, 'Size %', 'حجم ٪');
        setLbl(fieldComm, 'Commission (bps)', 'کارمزد (bps)');
        setLbl(fieldSlip, 'Slippage (bps)', 'اسلیپیج (bps)');

        if (s === 'ema-cross') {
          setLbl(fieldParamA, 'Fast EMA', 'EMA سریع');
          setLbl(fieldParamB, 'Slow EMA', 'EMA کند');
        } else if (s === 'rsi-reversion') {
          setLbl(fieldParamA, 'RSI Period', 'دوره RSI');
          setLbl(fieldParamB, 'Oversold', 'اشباع فروش');
        } else {
          setLbl(fieldParamA, 'BB Period', 'دوره بولینگر');
          setLbl(fieldParamB, 'StdDev', 'انحراف معیار');
        }

        const stratNames = ctx.i18n.direction === 'rtl'
          ? ['تقاطع EMA', 'بازگشت RSI', 'شکست بولینگر']
          : ['EMA Crossover (9 / 21)', 'RSI Mean Reversion (14)', 'Bollinger Breakout (20, 2)'];
        [...strategySelect.options].forEach((opt, idx) => {
          opt.textContent = stratNames[idx] ?? opt.value;
        });
        runBtn.textContent = labels(ctx, 'Run Backtest', 'اجرای بکتست');
        plotBtn.textContent = labels(ctx, 'Plot on Chart', 'نمایش روی چارت');
        clearBtn.textContent = labels(ctx, 'Clear Marks', 'پاک‌کردن');
      };

      strategySelect.addEventListener('change', () => {
        const s = strategySelect.value as BacktestStrategyId;
        if (s === 'ema-cross') {
          paramA.value = '9';
          paramB.value = '21';
        } else if (s === 'rsi-reversion') {
          paramA.value = '14';
          paramB.value = '30';
        } else {
          paramA.value = '20';
          paramB.value = '2';
        }
        syncStrategyParamLabels();
      });

      const renderReport = () => {
        syncStrategyParamLabels();
        summary.replaceChildren();
        ledger.replaceChildren();

        if (!lastReport) {
          status.textContent = labels(
            ctx,
            'Independent historical strategy backtest. Runs deterministically with zero lookahead (signals on bar close, fills on next bar open). Never touches Paper Trading or your journal.',
            'بکتست تاریخی مستقل از ریپلی و پیپر تریدینگ. اجرای قطعی بدون نگاه به آینده (سیگنال روی بسته شدن کندل و اجرا روی باز شدن کندل بعدی).'
          );
          return;
        }

        if (!lastReport.ok) {
          status.textContent = lastReport.error || labels(ctx, 'Backtest failed.', 'اجرای بکتست ناموفق بود.');
          return;
        }

        const c = lastReport.coverage;
        const fromStr = c.firstBarTime ? new Date(c.firstBarTime).toISOString().slice(0, 16).replace('T', ' ') : '—';
        const toStr = c.lastBarTime ? new Date(c.lastBarTime).toISOString().slice(0, 16).replace('T', ' ') : '—';
        status.textContent = `${c.symbol} · ${c.timeframe} · ${c.barCount} bars (warm-up ${c.warmupBars}) · ${fromStr} → ${toStr} UTC · ${c.source}`;

        const metricsGrid = doc.createElement('div');
        metricsGrid.className = 'cp-metrics-grid';
        const addMetric = (title: string, value: string, tone: 'pos' | 'neg' | '' = '') => {
          const card = doc.createElement('div');
          card.className = 'cp-metric';
          const k = doc.createElement('span');
          k.className = 'cp-muted';
          k.textContent = title;
          const v = doc.createElement('strong');
          if (tone === 'pos') v.className = 'cp-positive';
          if (tone === 'neg') v.className = 'cp-negative';
          v.textContent = value;
          card.append(k, v);
          metricsGrid.append(card);
        };

        addMetric(labels(ctx, 'Trades', 'تعداد معامله'), String(lastReport.totalTrades));
        addMetric(
          labels(ctx, 'Net P&L', 'سود/زیان خالص'),
          `${lastReport.netPnl >= 0 ? '+' : ''}${fmtNum(lastReport.netPnl)} (${fmtNum(lastReport.returnPct)}%)`,
          lastReport.netPnl >= 0 ? 'pos' : 'neg'
        );
        addMetric(
          labels(ctx, 'Win Rate', 'نرخ برد'),
          lastReport.winRate == null ? 'N/A' : `${fmtNum(lastReport.winRate, 1)}%`
        );
        addMetric(
          labels(ctx, 'Max Drawdown', 'حداکثر افت سرمایه'),
          `${fmtNum(lastReport.maxDrawdownPct, 2)}%`
        );
        addMetric(
          labels(ctx, 'Expectancy', 'امید ریاضی'),
          lastReport.expectancy == null ? 'N/A' : fmtNum(lastReport.expectancy)
        );
        addMetric(
          labels(ctx, 'Profit Factor', 'ضریب سود'),
          lastReport.profitFactor == null ? 'N/A' : fmtNum(lastReport.profitFactor)
        );
        summary.append(metricsGrid);

        const title = doc.createElement('div');
        title.className = 'cp-section-title';
        title.textContent = labels(ctx, 'Trade Ledger', 'فهرست معاملات');
        ledger.append(title);

        if (!lastReport.trades.length) {
          const empty = doc.createElement('div');
          empty.className = 'cp-muted';
          empty.textContent = labels(ctx, 'No trades triggered in this date range.', 'در این بازه معامله‌ای فعال نشد.');
          ledger.append(empty);
          return;
        }

        const meta = provider.getSymbolMeta(c.symbol);
        const decimals = meta?.decimals ?? 2;
        for (const tr of [...lastReport.trades].reverse().slice(0, 50)) {
          const row = doc.createElement('div');
          row.className = 'cp-item';
          const main = doc.createElement('span');
          main.className = 'cp-item-main';
          const head = doc.createElement('span');
          head.className = 'cp-ticker';
          head.textContent = `#${tr.id} ${tr.side.toUpperCase()} (${tr.exitReason})`;
          const sub = doc.createElement('span');
          sub.className = 'cp-desc';
          sub.textContent = `${fmtNum(tr.entryPrice, decimals)} → ${fmtNum(tr.exitPrice, decimals)}`;
          main.append(head, sub);
          const pnlEl = doc.createElement('span');
          pnlEl.className = `cp-price ${tr.netPnl >= 0 ? 'cp-positive' : 'cp-negative'}`;
          pnlEl.textContent = `${tr.netPnl >= 0 ? '+' : ''}${fmtNum(tr.netPnl)}`;
          row.append(main, pnlEl);
          ledger.append(row);
        }
      };

      const runBacktest = async () => {
        const gen = ++runGeneration;
        const symbol = provider.resolveAlias(symbolInput.value || ctx.symbol);
        symbolInput.value = symbol;
        const tf = tfSelect.value;
        const limit = Number(barsSelect.value) || 500;
        const strategy = strategySelect.value as BacktestStrategyId;

        runBtn.disabled = true;
        plotBtn.disabled = true;
        status.textContent = labels(ctx, 'Loading historical bars…', 'در حال دریافت تاریخچه واقعی…');

        try {
          const bars = await provider.getBars(symbol, toVelaTimeframe(tf), { limit });
          if (disposed || gen !== runGeneration) return;
          if (!bars.length) {
            lastReport = null;
            status.textContent = labels(
              ctx,
              `No historical data available for ${symbol} (${tf}).`,
              `داده‌ای برای ${symbol} در تایم‌فریم ${tf} موجود نیست.`
            );
            return;
          }

          const meta = provider.getSymbolMeta(symbol);
          const snap = provider.getStatus(symbol, tf);
          const a = Number(paramA.value);
          const b = Number(paramB.value);

          lastReport = runDeterministicBacktest(bars, {
            symbol,
            timeframe: tf,
            source: snap?.sourceLabel || 'Chartise Reference Feed',
            timezone: meta?.assetClass === 'crypto' ? 'Etc/UTC' : 'America/New_York',
            strategy,
            initialCapital: Number(capitalInput.value) || 10000,
            positionSizePct: Number(sizePctInput.value) || 10,
            commissionBps: Number(commInput.value) || 0,
            slippageBps: Number(slipInput.value) || 0,
            fastPeriod: strategy === 'ema-cross' ? a : undefined,
            slowPeriod: strategy === 'ema-cross' ? b : undefined,
            rsiPeriod: strategy === 'rsi-reversion' ? a : undefined,
            oversold: strategy === 'rsi-reversion' ? b : undefined,
            overbought: strategy === 'rsi-reversion' ? 100 - b : undefined,
            bbPeriod: strategy === 'bb-breakout' ? a : undefined,
            bbStdDev: strategy === 'bb-breakout' ? b : undefined
          });
          plotBtn.disabled = !lastReport.ok || lastReport.trades.length === 0;
          renderReport();
        } catch (err) {
          if (disposed || gen !== runGeneration) return;
          status.textContent = err instanceof Error ? err.message : labels(ctx, 'Backtest failed.', 'خطا در اجرای بکتست.');
        } finally {
          if (!disposed && gen === runGeneration) runBtn.disabled = false;
        }
      };

      const plotOnChart = async () => {
        if (!lastReport || !lastReport.ok || !lastReport.trades.length) return;
        const targetSym = lastReport.coverage.symbol;
        const targetTf = toVelaTimeframe(lastReport.coverage.timeframe);
        if (provider.resolveAlias(ctx.symbol) !== targetSym) {
          ctx.setSymbol(targetSym);
        }
        if (toChartiseTimeframe(ctx.timeframe) !== lastReport.coverage.timeframe) {
          ctx.setTimeframe(targetTf);
        }
        const marks = lastReport.trades.flatMap((tr) => [
          {
            id: `bt-in-${tr.id}`,
            time: tr.entryTime,
            glyph: tr.side === 'long' ? '▲' : '▼',
            color: tr.side === 'long' ? '#34d399' : '#fb7185',
            title: `BT #${tr.id} ${tr.side.toUpperCase()} Entry @ ${tr.entryPrice.toFixed(2)}`,
            group: 'backtest'
          },
          {
            id: `bt-out-${tr.id}`,
            time: tr.exitTime,
            glyph: '×',
            color: tr.netPnl >= 0 ? '#38bdf8' : '#fbbf24',
            title: `BT #${tr.id} Exit @ ${tr.exitPrice.toFixed(2)} (${tr.netPnl >= 0 ? '+' : ''}${tr.netPnl.toFixed(2)})`,
            group: 'backtest'
          }
        ]);
        ctx.chart.marks.defineGroup({
          id: 'backtest',
          label: labels(ctx, 'Backtest Trades', 'معاملات بکتست')
        });
        ctx.chart.marks.set(marks);
      };

      runBtn.addEventListener('click', () => void runBacktest());
      plotBtn.addEventListener('click', () => void plotOnChart());
      clearBtn.addEventListener('click', () => ctx.chart.marks.clear());

      let offMarket: () => void = () => {};
      let offLocale: () => void = () => {};
      const bindChart = (chart: typeof ctx.chart) => {
        offMarket();
        offLocale();
        symbolInput.value = provider.resolveAlias(chart.market.symbol);
        tfSelect.value = toChartiseTimeframe(chart.market.timeframe);
        offMarket = chart.on('market:changed', () => {
          symbolInput.value = provider.resolveAlias(chart.market.symbol);
          tfSelect.value = toChartiseTimeframe(chart.market.timeframe);
        });
        offLocale = chart.on('locale:changed', renderReport);
      };
      try { bindChart(ctx.chart); } catch { /* onChart binds once active cell exists */ }

      renderReport();

      return {
        onChart(chart) {
          bindChart(chart);
        },
        destroy() {
          disposed = true;
          offMarket();
          offLocale();
        }
      } satisfies SidePanelHandle;
    }
  });
}
