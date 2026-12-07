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
  let getActiveSeries = (): { symbol: string; timeframe: string } | null => null;

  const provider = new ChartisePublicProvider({
    apiBase: getApiBase(),
    onStatus: (snap) => {
      const active = getActiveSeries();
      if (!active || (snap.symbol === active.symbol && snap.timeframe === active.timeframe)) {
        updateFeedBanner(snap);
      }
    }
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
    layout: '1',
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
    drawingToolbar: true,
    bottombar: true,
    statusline: true,
    watermark: true
  });

  const getActiveCell = () => {
    try {
      return ws.active || ws.cells()[0];
    } catch {
      return ws.cells()[0];
    }
  };

  getActiveSeries = () => {
    const cell = getActiveCell();
    if (!cell) return null;
    return {
      symbol: provider.resolveAlias(cell.symbol || initialSymbol),
      timeframe: toChartiseTimeframe(cell.timeframe || initialTimeframe)
    };
  };

  // Enforce explicit URL symbol/timeframe on the active cell after workspace restores persisted state
  const activeCellAtBoot = getActiveCell();
  if (activeCellAtBoot && (explicitSymbol || explicitTf)) {
    if (explicitSymbol) {
      activeCellAtBoot.setSymbol(initialSymbol);
    }
    if (explicitTf) {
      activeCellAtBoot.setTimeframe(initialTimeframe);
    }
  }

  // Keep URL query synchronized with the active chart cell in single or multi-chart mode
  const buildShareUrl = () => {
    const activeCell = getActiveCell();
    const currentSym = provider.resolveAlias(activeCell?.symbol || initialSymbol);
    const currentTf = toChartiseTimeframe(activeCell?.timeframe || initialTimeframe);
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

  const syncActiveCellContext = () => {
    if (fullscreenBtn && isEmbed) {
      fullscreenBtn.href = buildShareUrl();
    }
    const active = getActiveSeries();
    if (active) {
      const cachedStatus = provider.getStatus(active.symbol, active.timeframe);
      if (cachedStatus) {
        updateFeedBanner(cachedStatus);
      }
    }
  };

  for (const cell of ws.cells()) {
    cell.chart.on('market:changed', syncActiveCellContext);
  }
  ws.on('cell:created', ({ id }) => {
    ws.cell(id)?.chart.on('market:changed', syncActiveCellContext);
  });
  ws.on('active:changed', syncActiveCellContext);
}

void bootstrap();
