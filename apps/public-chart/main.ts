import { VelaWorkspace } from '../../src/workspace';
import {
  ChartisePublicProvider,
  FeedStatusSnapshot,
  toChartiseTimeframe,
  toVelaTimeframe
} from './chartiseProvider';
import { createChartiseGuestStorage } from './storage';

const PERSIST_KEY = 'chartise-public-v1';

function getApiBase(): string {
  const params = new URLSearchParams(window.location.search);
  const override = params.get('apiBase');
  if (override && /^https?:\/\//i.test(override)) return override;
  const envBase = (import.meta as any).env?.VITE_CHARTISE_API_BASE;
  if (envBase) return String(envBase);
  return 'https://app.chartise.com';
}

function updateFeedBanner(snap: FeedStatusSnapshot) {
  const badge = document.getElementById('feed-badge');
  const meta = document.getElementById('feed-meta');
  if (badge) {
    badge.className = `feed-badge status-${snap.status}`;
    badge.textContent =
      snap.status === 'live'
        ? 'زنده'
        : snap.status === 'historical'
          ? 'تاریخی'
          : snap.status === 'delayed'
            ? 'با تأخیر'
            : snap.status === 'loading'
              ? 'در حال دریافت…'
              : 'بدون داده';
  }
  if (meta) {
    const timeText = snap.updatedAt
      ? new Date(snap.updatedAt).toLocaleTimeString('fa-IR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        })
      : '';
    meta.textContent = [snap.sourceLabel, timeText, snap.message].filter(Boolean).join(' • ');
  }
}

async function bootstrap() {
  const urlParams = new URLSearchParams(window.location.search);
  const explicitSymbol = urlParams.get('symbol');
  const explicitTf = urlParams.get('tf') || urlParams.get('timeframe');
  const isEmbed = urlParams.get('embed') === '1' || window.self !== window.top;

  const fullscreenBtn = document.getElementById('fullscreen-link-btn') as HTMLAnchorElement | null;
  if (fullscreenBtn && isEmbed) {
    fullscreenBtn.style.display = 'inline-flex';
  }

  const storage = createChartiseGuestStorage();
  const provider = new ChartisePublicProvider({
    apiBase: getApiBase(),
    onStatus: updateFeedBanner
  });

  // Load central Chartise symbol catalog before mounting workspace
  await provider.loadCatalog();

  // Direct URL parameters (?symbol=XAUUSD&tf=15m) always take priority over persisted state
  let initialSymbol = explicitSymbol ? provider.resolveAlias(explicitSymbol) : 'XAUUSD';
  let initialTimeframe = explicitTf ? toVelaTimeframe(explicitTf) : '15';

  if (!explicitSymbol && !explicitTf) {
    const savedRaw = storage.get(PERSIST_KEY);
    if (savedRaw) {
      try {
        const parsed = JSON.parse(savedRaw);
        const cell = parsed?.cells?.main || parsed;
        if (cell?.symbol) initialSymbol = provider.resolveAlias(String(cell.symbol).replace(/^chartise:/i, ''));
        if (cell?.timeframe) initialTimeframe = toVelaTimeframe(String(cell.timeframe));
      } catch {
        // Ignore malformed local state
      }
    }
  }

  const ws = new VelaWorkspace('#chart-root', {
    layout: false,
    symbol: initialSymbol,
    timeframe: initialTimeframe,
    timeframes: ['1', '5', '15', '30', '60', '240', 'D'],
    live: true,
    theme: 'dark',
    autofocus: true,
    persist: PERSIST_KEY,
    storage,
    providers: {
      chartise: () => provider
    },
    topbar: {
      left: ['symbol', 'timeframes', 'style', 'undo-redo'],
      right: ['screenshot', 'fullscreen']
    },
    drawingToolbar: true,
    bottombar: true,
    statusline: true,
    watermark: true
  });

  // Enforce explicit URL symbol/timeframe after workspace restores persisted document
  if (explicitSymbol || explicitTf) {
    const mainCell = ws.cells()[0];
    if (mainCell) {
      if (explicitSymbol) {
        mainCell.chart.setSymbol(initialSymbol);
      }
      if (explicitTf) {
        mainCell.chart.setTimeframe(initialTimeframe);
      }
    }
  }

  // Keep URL query synchronized cleanly & wire Copy Link / Open Fullscreen buttons
  const buildShareUrl = () => {
    const mainCell = ws.cells()[0];
    const currentSym = provider.resolveAlias(mainCell?.chart.symbol?.() || initialSymbol);
    const currentTf = toChartiseTimeframe(mainCell?.chart.timeframe?.() || initialTimeframe);
    const url = new URL(window.location.href);
    url.searchParams.delete('embed');
    url.searchParams.set('symbol', currentSym);
    url.searchParams.set('tf', currentTf);
    return url.toString();
  };

  if (fullscreenBtn && isEmbed) {
    fullscreenBtn.href = buildShareUrl();
  }

  const copyBtn = document.getElementById('copy-link-btn') as HTMLButtonElement | null;
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const shareUrl = buildShareUrl();
      try {
        await navigator.clipboard.writeText(shareUrl);
        copyBtn.textContent = 'کپی شد ✓';
        setTimeout(() => {
          copyBtn.textContent = 'کپی لینک';
        }, 1800);
      } catch {
        window.prompt('لینک مستقیم تحلیل:', shareUrl);
      }
    });
  }

  // Update fullscreen link href when symbol/timeframe changes
  const mainCell = ws.cells()[0];
  if (mainCell && fullscreenBtn) {
    mainCell.chart.on('symbol:changed', () => {
      fullscreenBtn.href = buildShareUrl();
    });
    mainCell.chart.on('timeframe:changed', () => {
      fullscreenBtn.href = buildShareUrl();
    });
  }
}

void bootstrap();
