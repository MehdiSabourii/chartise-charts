import { msg } from '../../src/core/i18n/message';
import { registerIcon, svg16 } from '../../src/core/icons';
import { registerSidePanel } from '../../src/plugin';
import type { Vela } from '../../src/Vela';
import type { WorkspaceWidgetContext } from '../../src/workspace';
import type { StrategyTrade } from '../../src/core/model/strategy';

const number = (value: number | undefined) => value == null || !Number.isFinite(value) ? '—' : value.toLocaleString('en-US', {maximumFractionDigits: 2});
export function strategyCsv(trades: readonly StrategyTrade[]): string {
  const csv = (value: string | number | undefined) => {
    let v = String(value ?? '');
    if (typeof value === 'string' && /^[\s]*[=+@-]/.test(v)) v = "'" + v;
    return '"' + v.replace(/"/g, '""') + '"';
  };
  return [['id','side','quantity','entry_time','entry_price','exit_time','exit_price','status','pnl','commission'], ...trades.map(t => [t.id,t.side,t.qty,t.entry.time,t.entry.price,t.exit?.time,t.exit?.price,t.open?'open':'closed',t.pnl,t.commission])].map(row => row.map(csv).join(',')).join('\r\n');
}

export function registerStrategyTester(): () => void {
  registerIcon('chartise-strategy', svg16('<path d="M2 13h12M3 10l3-4 3 2 4-5M10 3h3v3"/>'));
  return registerSidePanel({
    id: 'chartise-strategy-tester',
    title: msg('chartise.strategy.title', 'Strategy Tester'),
    icon: 'chartise-strategy', order: 24, width: 420, minWidth: 280, maxWidth: 720, resizable: true,
    mount(ctx, body) {
      const doc = body.ownerDocument;
      const tr = (en: string, fa: string) => ctx.i18n.direction === 'rtl' ? fa : en;
      const root = doc.createElement('section'); root.className = 'cp-panel'; root.style.overflowY = 'auto';
      const selector = doc.createElement('select'); selector.className = 'cp-select'; selector.setAttribute('aria-label', tr('Select Pine script', 'انتخاب اسکریپت پایـن'));
      const status = doc.createElement('div'); status.className = 'cp-muted'; status.setAttribute('role', 'status');
      const metrics = doc.createElement('div'); metrics.className = 'cp-grid';
      const ledger = doc.createElement('div'); ledger.className = 'cp-section';
      const exportButton = doc.createElement('button'); exportButton.type = 'button'; exportButton.className = 'cp-button'; exportButton.disabled = true;
      const refreshButton = doc.createElement('button'); refreshButton.type = 'button'; refreshButton.className = 'cp-button';
      const controls = doc.createElement('div'); controls.className = 'cp-row'; controls.append(refreshButton, exportButton);
      root.append(selector, controls, status, metrics, ledger); body.replaceChildren(root);
      let activeChart = ctx.chart, selected = '', result: StrategyTrade[] = [];
      let generation = 0, disposed = false, running = false, dirty = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let offs: (() => void)[] = [];
      const replay = (ctx as WorkspaceWidgetContext).replay;
      const refresh = async () => {
        if (disposed || !body.isConnected || body.getClientRects().length === 0) return;
        if (running) { dirty = true; return; }
        running = true;
        const rev = ++generation, chart = activeChart;
        try {
          refreshButton.textContent = tr('Refresh', 'به‌روزرسانی');
          exportButton.textContent = tr('Export trades CSV', 'خروجی CSV معاملات');
          metrics.replaceChildren(); ledger.replaceChildren(); result = []; exportButton.disabled = true;
          const scripts = chart.indicators().filter(i => i.language === 'pine' && i.source);
          const old = selected;
          selector.replaceChildren(...scripts.map(i => {
            const opt = doc.createElement('option'); opt.value = i.id; opt.textContent = /\b(?:strategy|indicator)\s*\(\s*["']([^"']+)/.exec(i.source ?? '')?.[1] ?? i.title; return opt;
          }));
          selected = scripts.some(i => i.id === old) ? old : scripts.find(i => /\bstrategy\s*\(/.test(i.source ?? ''))?.id ?? scripts[0]?.id ?? '';
          selector.value = selected;
          const handle = scripts.find(i => i.id === selected);
          if (replay.state.active) { status.textContent = tr('Stop replay to run Pine strategies.', 'برای اجرای استراتژی پایـن ریپلی را متوقف کنید.'); return; }
          if (!handle) { status.textContent = tr('Add a Pine strategy using the Pine Editor.', 'از ویرایشگر پایـن یک استراتژی اضافه کنید.'); return; }
          if (!handle.visible) { status.textContent = tr('Show this script on the chart before testing.', 'ابتدا اسکریپت را روی چارت نمایش دهید.'); return; }
          status.textContent = tr('Reading strategy results…', 'در حال خواندن نتایج استراتژی…');
          const snapshot = await handle.context(['strategy','trades','phase','barIndex','warnings']);
          if (disposed || generation !== rev || activeChart !== chart || selected !== handle.id || replay.state.active) return;
          if (!snapshot?.strategy) { status.textContent = tr('No strategy results yet. Indicators do not generate trades.', 'هنوز نتیجه استراتژی موجود نیست؛ اندیکاتورها معامله تولید نمی‌کنند.'); return; }
          const s = snapshot.strategy;
          const count = s.wins + s.losses + s.even;
          const fields: Array<[string, number | undefined, string?]> = [
            [tr('Initial capital','سرمایه اولیه'),s.initialCapital],[tr('Equity','ارزش حساب'),s.equity],
            [tr('Net P/L','سود/زیان خالص'),s.netPnl],[tr('Open P/L','سود/زیان باز'),s.openPnl],
            [tr('Closed trades','معاملات بسته'),count],[tr('Win rate','نرخ برد'),count>0 ? 100*s.wins/count : undefined,'%'],
            [tr('Profit factor','ضریب سود'),s.grossLoss!==0 ? s.grossProfit/Math.abs(s.grossLoss) : undefined],
            [tr('Max drawdown','بیشترین افت'),s.maxDrawdown],[tr('Max runup','بیشترین رشد'),s.maxRunup],
            [tr('Sharpe','شارپ'),s.sharpe],[tr('Sortino','سورتینو'),s.sortino],
            [tr('Buy & hold P/L','سود/زیان خرید و نگهداری'),s.buyHoldPnl],[tr('CAGR','رشد مرکب سالانه'),s.cagr,'%']
          ];
          for (const [label,value,suffix=''] of fields) {
            const el = doc.createElement('div'); el.className = 'cp-item-main';
            const name = doc.createElement('span'); name.className = 'cp-muted'; name.textContent = label;
            const amount = doc.createElement('strong'); amount.textContent = number(value) + (value == null ? '' : suffix);
            el.append(name,amount); metrics.append(el);
          }
          result = snapshot.trades ?? [];
          exportButton.disabled = !result.length;
          status.textContent = tr('Pine engine simulation on loaded chart history; account currency defined by script. Not a broker backtest.', 'شبیه‌سازی موتور پایـن روی تاریخچه بارگذاری‌شده؛ ارز حساب بر اساس اسکریپت. بک‌تست بروکر نیست.') +
            (snapshot.warnings?.length ? ' · ' + tr('Engine warnings: ', 'هشدارهای موتور: ') + snapshot.warnings.join(' | ') : '');
          const heading = doc.createElement('strong'); heading.textContent = tr('Trades','معاملات') + ' (' + result.length + ')'; ledger.append(heading);
          for (const trade of result.slice(-100).reverse()) {
            const row = doc.createElement('div'); row.className = 'cp-item';
            const desc = doc.createElement('span'); desc.className = 'cp-item-main'; desc.textContent = trade.side.toUpperCase() + ' ' + number(trade.qty) + ' @ ' + number(trade.entry.price) + ' → ' + number(trade.exit?.price);
            const date = doc.createElement('small'); date.className = 'cp-muted'; date.textContent = new Date(trade.entry.time).toLocaleString(); desc.append(date);
            const pnl = doc.createElement('span'); pnl.textContent = trade.open ? tr('Open','باز') : number(trade.pnl);
            row.append(desc,pnl); ledger.append(row);
          }
          if (result.length > 100) { const note = doc.createElement('small'); note.textContent = tr('Latest 100 shown; CSV includes all trades.', '۱۰۰ معامله اخیر نمایش داده شده؛ CSV شامل همه معاملات است.'); ledger.append(note); }
        } catch { if (!disposed && generation === rev) status.textContent = tr('Strategy results unavailable.', 'نتایج استراتژی در دسترس نیست.'); }
        finally { running = false; if (dirty) { dirty = false; schedule(); } }
      };
      const schedule = () => {
        if (disposed || timer) return;
        timer = setTimeout(() => { timer = null; void refresh(); }, 250);
      };
      selector.onchange = () => { selected = selector.value; generation++; schedule(); };
      refreshButton.onclick = () => void refresh();
      exportButton.onclick = () => {
        if (!result.length || replay.state.active) return;
        const manifestHeader = `# manifest: exportedAt=${new Date().toISOString()} trades=${result.length} scriptId=${selected || 'unknown'}\n`;
        const url = URL.createObjectURL(new Blob([manifestHeader + strategyCsv(result)], {type:'text/csv;charset=utf-8'}));
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const a = doc.createElement('a'); a.href = url; a.download = `chartise-strategy-trades-${stamp}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
      const bind = (chart: Vela) => {
        offs.forEach(off => off()); generation++; activeChart = chart; selected = ''; result = []; exportButton.disabled = true;
        offs = [chart.on('context:changed', schedule),chart.on('indicator:added', schedule),chart.on('indicator:removed',schedule),
          chart.on('indicator:visibility',schedule),chart.on('market:changed', () => { generation++; result = []; exportButton.disabled = true; schedule(); }),chart.on('locale:changed',schedule)];
        schedule();
      };
      const offStart = replay.on('replay:start', () => { generation++; result = []; exportButton.disabled = true; metrics.replaceChildren(); ledger.replaceChildren(); schedule(); });
      const offEnd = replay.on('replay:end',schedule);
      bind(ctx.chart);
      return {onChart:bind,onOpen:() => void refresh(),destroy() {disposed = true; generation++; offs.forEach(off=>off()); offStart(); offEnd(); if(timer)clearTimeout(timer);}};
    }
  });
}
