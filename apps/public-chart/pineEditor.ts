import type { SyncStorage } from './cloud';
import { msg } from '../../src/core/i18n/message';
import { registerIcon, svg16 } from '../../src/core/icons';
import type { Vela } from '../../src/Vela';
import type { WorkspaceWidgetContext } from '../../src/workspace';
import { registerStatePersistence, registerSidePanel } from '../../src/plugin';

const DRAFT_KEY = 'chartise-pine-draft-v1';
const MAX_SOURCE = 30_000;

const engines = new WeakMap<Vela, Promise<void>>();
async function ensureEngine(chart: Vela): Promise<void> {
  let task = engines.get(chart);
  if (!task) {
    task = import('@luxalgo/vela-pinets').then(({ PineWorkerEngine }) => { chart.registerEngine('pine', new PineWorkerEngine()); });
    engines.set(chart, task);
    task.catch(() => engines.delete(chart));
  }
  await task;
}

// Only the user's own browser storage can restore scripts. Public share import/export
// strips this extension entry, so opening someone else's link never executes their code.
export function registerPinePersistence(): void {
  registerStatePersistence({
    key: 'chartise.pine',
    scope: 'cell',
    serialize: ({ chart }) => chart.indicators().filter(i => i.language === 'pine' && i.id.startsWith('chartise-pine-') && i.source).slice(0, 5).map(i => ({
      id: i.id, script: i.source, name: i.title, hidden: !i.visible
    })),
    restore(payload, ctx) {
      if (!Array.isArray(payload)) return;
      const scripts = payload.slice(0, 5).filter(x => x && typeof x.id === 'string' && /^chartise-pine-[a-z0-9-]+$/.test(x.id) && typeof x.script === 'string' && x.script.length <= MAX_SOURCE && x.script.trim());
      if (!scripts.length) return;
      void ensureEngine(ctx.chart).then(() => {
        for (const x of scripts) {
          if (ctx.chart.indicators().some(i => i.id === x.id)) continue;
          ctx.addIndicator({ id: x.id, script: x.script, name: typeof x.name === 'string' ? x.name.slice(0, 100) : 'Pine script', language: 'pine', hidden: x.hidden === true });
        }
      }).catch(e => console.warn('Pine indicator could not be restored', e));
    }
  });
}

export function registerPineEditor(preferences:SyncStorage,cloud:boolean): void {
  registerIcon('chartise-pine', svg16('<path d="m6 4-4 4 4 4m4-8 4 4-4 4M9 2 7 14"/>'));
  registerSidePanel({
    id: 'chartise-pine-editor',
    title: msg('chartise.pine.title', 'Pine Editor'),
    icon: 'chartise-pine',
    order: 23,
    width: 400,
    resizable: true,
    minWidth: 280,
    maxWidth: 720,
    mount(ctx, body) {
      const doc = body.ownerDocument;
      const root = doc.createElement('section');
      root.className = 'cp-panel';
      const tr = (en: string, fa: string) => ctx.i18n.direction === 'rtl' ? fa : en;
      const source = doc.createElement('textarea');
      source.className = 'cp-input';
      source.dir = 'ltr';
      source.spellcheck = false;
      source.maxLength = MAX_SOURCE;
      source.setAttribute('aria-label', tr('Pine script source code', 'کد اسکریپت Pine'));
      source.style.cssText = 'min-height:180px;flex:1;resize:vertical;font:13px/1.6 monospace;white-space:pre;tab-size:4';
      try { source.value = preferences.get(DRAFT_KEY) ?? ''; } catch { /* unavailable */ }
      const note = doc.createElement('p');
      note.className = 'cp-muted';
      note.textContent = tr('PineTS compatibility varies by Pine version and function. Scripts execute in a worker; no TradingView library imports or guaranteed parity.', 'سازگاری PineTS به نسخه و توابع اسکریپت بستگی دارد. اجرا در Worker است؛ کتابخانه‌های TradingView و سازگاری کامل تضمین نشده‌اند.');
      const status = doc.createElement('div');
      status.setAttribute('role', 'status');
      const run = doc.createElement('button');
      run.type = 'button';
      run.className = 'cp-button cp-button-primary';
      run.textContent = tr('Add to chart', 'افزودن به چارت');
      const save = doc.createElement('button');
      save.type = 'button';
      save.className = 'cp-button';
      save.textContent = tr('Save draft', 'ذخیره پیش‌نویس');
      save.onclick = () => {
        try {
          preferences.set(DRAFT_KEY, source.value);
          status.textContent = cloud?tr('Cloud save queued; check account status.','ذخیره ابری در صف؛ وضعیت حساب را بررسی کنید.'):tr('Saved in this browser.', 'در همین مرورگر ذخیره شد.');
        } catch { status.textContent = tr('Could not save draft.', 'ذخیره پیش‌نویس ناموفق بود.'); }
      };
      const example = doc.createElement('button');
      example.type = 'button';
      example.className = 'cp-button';
      example.textContent = tr('SMA example', 'نمونه SMA');
      example.onclick = () => { if (!source.value.trim() || confirm(tr('Replace this draft?', 'پیش‌نویس جایگزین شود؟'))) source.value = '//@version=5\nindicator("Chartise SMA", overlay=true)\nplot(ta.sma(close, 20))'; };
      const strategyExample = doc.createElement('button');
      strategyExample.type = 'button'; strategyExample.className = 'cp-button';
      strategyExample.textContent = tr('Strategy example', 'نمونه استراتژی');
      strategyExample.onclick = () => {
        if (!source.value.trim() || confirm(tr('Replace this draft?', 'پیش‌نویس جایگزین شود؟'))) source.value = '//@version=5\nstrategy("Chartise Strategy Example", overlay=true, initial_capital=10000)\nfast = ta.sma(close, 5)\nslow = ta.sma(close, 20)\nif ta.crossover(fast, slow)\n    strategy.entry("Long", strategy.long)\nif ta.crossunder(fast, slow)\n    strategy.close("Long")';
      };
      let cleanup = () => {};
      run.onclick = async () => {
        const script = source.value.trim();
        if (!script || script.length > MAX_SOURCE) {
          status.textContent = tr('Enter a script (max 30,000 characters).', 'اسکریپت معتبر وارد کنید (حداکثر ۳۰ هزار کاراکتر).');
          return;
        }
        if ((ctx as WorkspaceWidgetContext).replay.state.active) {
          status.textContent = tr('Stop replay before executing Pine scripts.', 'برای اجرای اسکریپت پایـن ریپلی را متوقف کنید.');
          return;
        }
        const chart = ctx.chart;
        if (chart.indicators().filter(i => i.language === 'pine').length >= 5) {
          status.textContent = tr('Remove a Pine indicator first (maximum 5 per chart).', 'ابتدا یک اندیکاتور حذف کنید (حداکثر ۵ در هر چارت).');
          return;
        }
        const id = 'chartise-pine-' + crypto.randomUUID();
        run.disabled = true;
        status.textContent = tr('Running…', 'در حال اجرا…');
        const finish = (message: string) => { cleanup(); run.disabled = false; status.textContent = message; };
        let timer: ReturnType<typeof setTimeout>;
        const onError = chart.on('indicator:error', e => {
          if (e.id !== id) return;
          chart.indicators().find(i => i.id === id)?.remove();
          finish(e.error.message);
        });
        let onReady = () => {};
        cleanup = () => { onError(); onReady(); clearTimeout(timer); };
        timer = setTimeout(() => {
          chart.indicators().find(i => i.id === id)?.remove();
          finish(tr('Execution timed out or no bars are available.', 'زمان اجرا به پایان رسید یا کندلی در دسترس نبود.'));
        }, 30_000);
        try {
          await ensureEngine(chart);
          if (ctx.chart !== chart || !run.disabled || (ctx as WorkspaceWidgetContext).replay.state.active) { finish(tr('Chart changed. Please run again.', 'چارت تغییر کرد؛ دوباره اجرا کنید.')); return; }
          const titleMatch = /(?:indicator|strategy)\s*\(\s*(['"])([^'"]+)\1/.exec(script);
          const scriptName = titleMatch ? titleMatch[2].slice(0, 48) : 'Pine script';
          ctx.addIndicator({ id, name: scriptName, language: 'pine', script });
          const handle = chart.indicators().find(i => i.id === id);
          if (!handle) { finish(tr('Indicator could not be added.', 'افزودن اندیکاتور ناموفق بود.')); return; }
          onReady = handle.on('ready', () => finish(tr('Indicator added.', 'اندیکاتور اضافه شد.')));
        } catch (e) { finish(e instanceof Error ? e.message : String(e)); }
      };
      const controls = doc.createElement('div');
      controls.className = 'cp-toolbar';
      controls.append(run, save, example, strategyExample);
      root.append(note, source, controls, status);
      body.replaceChildren(root);
      return { destroy: () => cleanup() };
    }
  });
}
