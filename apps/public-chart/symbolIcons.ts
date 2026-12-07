import type { SymbolDescriptor } from '../../src/core/ports/DataProvider';

const iconCache = new Map<string, string>();

function encodeSvgDataUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg.replace(/\s+/g, ' ').trim())}`;
}

function currencyBadgeContent(code: string): string {
  switch (code) {
    case 'USD':
      return `
        <rect width="32" height="32" fill="#B22234"/>
        <rect y="4.5" width="32" height="3" fill="#FFFFFF"/>
        <rect y="10.5" width="32" height="3" fill="#FFFFFF"/>
        <rect y="16.5" width="32" height="3" fill="#FFFFFF"/>
        <rect y="22.5" width="32" height="3" fill="#FFFFFF"/>
        <rect y="28.5" width="32" height="3.5" fill="#FFFFFF"/>
        <rect width="16" height="16.5" fill="#3C3B6E"/>
        <circle cx="4.5" cy="4.5" r="1.1" fill="#FFFFFF"/>
        <circle cx="9.5" cy="4.5" r="1.1" fill="#FFFFFF"/>
        <circle cx="7" cy="8.2" r="1.1" fill="#FFFFFF"/>
        <circle cx="4.5" cy="12" r="1.1" fill="#FFFFFF"/>
        <circle cx="9.5" cy="12" r="1.1" fill="#FFFFFF"/>
      `;
    case 'EUR':
      return `
        <rect width="32" height="32" fill="#003399"/>
        <circle cx="16" cy="7.5" r="1.2" fill="#FFCC00"/>
        <circle cx="20.2" cy="8.8" r="1.2" fill="#FFCC00"/>
        <circle cx="23.2" cy="12" r="1.2" fill="#FFCC00"/>
        <circle cx="24.5" cy="16" r="1.2" fill="#FFCC00"/>
        <circle cx="23.2" cy="20" r="1.2" fill="#FFCC00"/>
        <circle cx="20.2" cy="23.2" r="1.2" fill="#FFCC00"/>
        <circle cx="16" cy="24.5" r="1.2" fill="#FFCC00"/>
        <circle cx="11.8" cy="23.2" r="1.2" fill="#FFCC00"/>
        <circle cx="8.8" cy="20" r="1.2" fill="#FFCC00"/>
        <circle cx="7.5" cy="16" r="1.2" fill="#FFCC00"/>
        <circle cx="8.8" cy="12" r="1.2" fill="#FFCC00"/>
        <circle cx="11.8" cy="8.8" r="1.2" fill="#FFCC00"/>
      `;
    case 'GBP':
      return `
        <rect width="32" height="32" fill="#012169"/>
        <path d="M0 0L32 32M32 0L0 32" stroke="#FFFFFF" stroke-width="5.5"/>
        <path d="M0 0L32 32M32 0L0 32" stroke="#C8102E" stroke-width="2.5"/>
        <path d="M16 0V32M0 16H32" stroke="#FFFFFF" stroke-width="8"/>
        <path d="M16 0V32M0 16H32" stroke="#C8102E" stroke-width="4.5"/>
      `;
    case 'JPY':
      return `
        <rect width="32" height="32" fill="#FFFFFF"/>
        <circle cx="16" cy="16" r="8.5" fill="#BC002D"/>
      `;
    case 'CHF':
      return `
        <rect width="32" height="32" fill="#D52B1E"/>
        <rect x="13" y="7" width="6" height="18" rx="0.8" fill="#FFFFFF"/>
        <rect x="7" y="13" width="18" height="6" rx="0.8" fill="#FFFFFF"/>
      `;
    case 'CAD':
      return `
        <rect width="32" height="32" fill="#FFFFFF"/>
        <rect width="8.5" height="32" fill="#FF0000"/>
        <rect x="23.5" width="8.5" height="32" fill="#FF0000"/>
        <path d="M16 8L17.8 12.5L21 11.5L19.2 15.5L22 17L17.2 18.5L17.6 23H14.4L14.8 18.5L10 17L12.8 15.5L11 11.5L14.2 12.5Z" fill="#FF0000"/>
      `;
    case 'AUD':
      return `
        <rect width="32" height="32" fill="#00008B"/>
        <rect width="15" height="14" fill="#012169"/>
        <path d="M0 0L15 14M15 0L0 14" stroke="#FFFFFF" stroke-width="2.5"/>
        <path d="M7.5 0V14M0 7H15" stroke="#FFFFFF" stroke-width="4"/>
        <path d="M7.5 0V14M0 7H15" stroke="#C8102E" stroke-width="2"/>
        <circle cx="23" cy="10" r="1.5" fill="#FFFFFF"/>
        <circle cx="26" cy="16" r="1.4" fill="#FFFFFF"/>
        <circle cx="22" cy="22" r="1.6" fill="#FFFFFF"/>
        <circle cx="10" cy="23" r="2.2" fill="#FFFFFF"/>
      `;
    case 'NZD':
      return `
        <rect width="32" height="32" fill="#00247D"/>
        <rect width="15" height="14" fill="#012169"/>
        <path d="M0 0L15 14M15 0L0 14" stroke="#FFFFFF" stroke-width="2.5"/>
        <path d="M7.5 0V14M0 7H15" stroke="#FFFFFF" stroke-width="4"/>
        <path d="M7.5 0V14M0 7H15" stroke="#C8102E" stroke-width="2"/>
        <circle cx="23" cy="9" r="1.8" fill="#CC142B" stroke="#FFFFFF" stroke-width="0.6"/>
        <circle cx="26.5" cy="15" r="1.6" fill="#CC142B" stroke="#FFFFFF" stroke-width="0.6"/>
        <circle cx="22.5" cy="23" r="2" fill="#CC142B" stroke="#FFFFFF" stroke-width="0.6"/>
      `;
    case 'CNH':
    case 'CNY':
      return `
        <rect width="32" height="32" fill="#DE2910"/>
        <circle cx="9.5" cy="10" r="3.4" fill="#FFDE00"/>
        <circle cx="15" cy="7" r="1.1" fill="#FFDE00"/>
        <circle cx="17" cy="10" r="1.1" fill="#FFDE00"/>
        <circle cx="16.5" cy="13.5" r="1.1" fill="#FFDE00"/>
      `;
    case 'SEK':
      return `
        <rect width="32" height="32" fill="#006AA7"/>
        <rect x="9.5" width="4.5" height="32" fill="#FECC00"/>
        <rect y="13.5" width="32" height="4.5" fill="#FECC00"/>
      `;
    case 'NOK':
      return `
        <rect width="32" height="32" fill="#BA0C2F"/>
        <rect x="8.5" width="6.5" height="32" fill="#FFFFFF"/>
        <rect y="12.5" width="32" height="6.5" fill="#FFFFFF"/>
        <rect x="10" width="3.5" height="32" fill="#00205B"/>
        <rect y="14" width="32" height="3.5" fill="#00205B"/>
      `;
    case 'DKK':
      return `
        <rect width="32" height="32" fill="#C8102E"/>
        <rect x="9.5" width="4.2" height="32" fill="#FFFFFF"/>
        <rect y="14" width="32" height="4.2" fill="#FFFFFF"/>
      `;
    case 'TRY':
      return `
        <rect width="32" height="32" fill="#E30A17"/>
        <circle cx="13.5" cy="16" r="6.5" fill="#FFFFFF"/>
        <circle cx="15.3" cy="16" r="5.2" fill="#E30A17"/>
        <circle cx="21" cy="16" r="2.2" fill="#FFFFFF"/>
      `;
    case 'SGD':
      return `
        <rect width="32" height="16" fill="#EF3340"/>
        <rect y="16" width="32" height="16" fill="#FFFFFF"/>
        <circle cx="9.5" cy="8.5" r="4.2" fill="#FFFFFF"/>
        <circle cx="11.2" cy="8.5" r="3.6" fill="#EF3340"/>
      `;
    case 'HKD':
      return `
        <rect width="32" height="32" fill="#DE2910"/>
        <circle cx="16" cy="16" r="5.5" fill="#FFFFFF"/>
      `;
    case 'PLN':
      return `
        <rect width="32" height="16" fill="#FFFFFF"/>
        <rect y="16" width="32" height="16" fill="#DC143C"/>
      `;
    case 'MXN':
      return `
        <rect width="10.7" height="32" fill="#006847"/>
        <rect x="10.7" width="10.6" height="32" fill="#FFFFFF"/>
        <rect x="21.3" width="10.7" height="32" fill="#CE1126"/>
        <circle cx="16" cy="16" r="2.5" fill="#8B5A2B"/>
      `;
    case 'ZAR':
      return `
        <rect width="32" height="16" fill="#E03C31"/>
        <rect y="16" width="32" height="16" fill="#001489"/>
        <path d="M0 4L14 16L0 28Z" fill="#007749"/>
      `;
    case 'XAU':
      return `
        <defs>
          <linearGradient id="au" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#FDE047"/>
            <stop offset="100%" stop-color="#D97706"/>
          </linearGradient>
        </defs>
        <rect width="32" height="32" fill="url(#au)"/>
        <text x="16" y="20.5" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="12" fill="#451A03">Au</text>
      `;
    case 'XAG':
      return `
        <defs>
          <linearGradient id="ag" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#F1F5F9"/>
            <stop offset="100%" stop-color="#64748B"/>
          </linearGradient>
        </defs>
        <rect width="32" height="32" fill="url(#ag)"/>
        <text x="16" y="20.5" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="12" fill="#0F172A">Ag</text>
      `;
    case 'XPT':
      return `
        <rect width="32" height="32" fill="#CBD5E1"/>
        <text x="16" y="20.5" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="12" fill="#1E293B">Pt</text>
      `;
    case 'XPD':
      return `
        <rect width="32" height="32" fill="#94A3B8"/>
        <text x="16" y="20.5" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="12" fill="#0F172A">Pd</text>
      `;
    default: {
      const palette = ['#2563EB', '#0D9488', '#7C3AED', '#DB2777', '#EA580C', '#0284C7'];
      const idx = code.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) % palette.length;
      return `
        <rect width="32" height="32" fill="${palette[idx]}"/>
        <text x="16" y="20" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="10.5" fill="#FFFFFF">${code.slice(0, 3)}</text>
      `;
    }
  }
}

function buildPairSvg(base: string, quote: string): string {
  const uid = `${base}_${quote}`;
  return encodeSvgDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
      <defs>
        <clipPath id="q_${uid}"><circle cx="20.5" cy="20.5" r="9.5"/></clipPath>
        <clipPath id="b_${uid}"><circle cx="11.5" cy="11.5" r="9.5"/></clipPath>
      </defs>
      <g clip-path="url(#q_${uid})" transform="translate(11,11) scale(0.59375)">
        ${currencyBadgeContent(quote)}
      </g>
      <circle cx="20.5" cy="20.5" r="9.5" fill="none" stroke="#0E1217" stroke-width="1.5"/>
      <g clip-path="url(#b_${uid})" transform="translate(2,2) scale(0.59375)">
        ${currencyBadgeContent(base)}
      </g>
      <circle cx="11.5" cy="11.5" r="9.5" fill="none" stroke="#0E1217" stroke-width="1.8"/>
    </svg>
  `);
}

const CRYPTO_STYLES: Record<string, { bg: string; fg: string; glyph: string }> = {
  BTC: { bg: '#F7931A', fg: '#FFFFFF', glyph: '₿' },
  ETH: { bg: '#627EEA', fg: '#FFFFFF', glyph: 'Ξ' },
  LTC: { bg: '#345D9D', fg: '#FFFFFF', glyph: 'Ł' },
  XRP: { bg: '#23292F', fg: '#FFFFFF', glyph: '✕' },
  ADA: { bg: '#0033AD', fg: '#FFFFFF', glyph: 'A' },
  BCH: { bg: '#0AC18E', fg: '#FFFFFF', glyph: 'Ƀ' },
  TRX: { bg: '#EF0027', fg: '#FFFFFF', glyph: 'T' },
  UNI: { bg: '#FF007A', fg: '#FFFFFF', glyph: 'U' },
  XLM: { bg: '#0E1217', fg: '#FFFFFF', glyph: '✦' },
  YFI: { bg: '#006AE3', fg: '#FFFFFF', glyph: 'Y' },
  DSH: { bg: '#008CE7', fg: '#FFFFFF', glyph: 'D' },
  SOL: { bg: '#14F195', fg: '#0F172A', glyph: 'S' },
  BNB: { bg: '#F3BA2F', fg: '#0F172A', glyph: 'B' },
  DOGE: { bg: '#C2A633', fg: '#FFFFFF', glyph: 'Ð' }
};

function buildCryptoSvg(base: string): string {
  const st = CRYPTO_STYLES[base] || { bg: '#4F46E5', fg: '#FFFFFF', glyph: base.slice(0, 2) };
  return encodeSvgDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
      <circle cx="16" cy="16" r="15" fill="${st.bg}"/>
      <text x="16" y="21.5" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="${st.glyph.length > 1 ? 12 : 16}" fill="${st.fg}">${st.glyph}</text>
    </svg>
  `);
}

const INDEX_FLAG_MAP: Record<string, { flag: string; label: string }> = {
  US30: { flag: 'USD', label: '30' },
  NAS100: { flag: 'USD', label: '100' },
  SPX500: { flag: 'USD', label: '500' },
  US2000: { flag: 'USD', label: '2K' },
  DXY: { flag: 'USD', label: 'DXY' },
  VIX: { flag: 'USD', label: 'VIX' },
  GER40: { flag: 'EUR', label: 'DE' },
  UK100: { flag: 'GBP', label: 'UK' },
  FRA40: { flag: 'EUR', label: 'FR' },
  ESP35: { flag: 'EUR', label: 'ES' },
  EUSTX50: { flag: 'EUR', label: 'EU' },
  ITA40: { flag: 'EUR', label: 'IT' },
  NED25: { flag: 'EUR', label: 'NL' },
  SUI20: { flag: 'CHF', label: 'CH' },
  JPN225: { flag: 'JPY', label: 'JP' },
  HK50: { flag: 'HKD', label: 'HK' },
  AUS200: { flag: 'AUD', label: 'AU' },
  CHN50: { flag: 'CNH', label: 'CN' },
  SGD30: { flag: 'SGD', label: 'SG' },
  POL20: { flag: 'PLN', label: 'PL' },
  SA40: { flag: 'ZAR', label: 'ZA' }
};

function buildIndexSvg(ticker: string): string {
  const info = INDEX_FLAG_MAP[ticker] || { flag: 'USD', label: ticker.slice(0, 3) };
  return encodeSvgDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
      <defs><clipPath id="ix_${ticker}"><circle cx="16" cy="16" r="15"/></clipPath></defs>
      <g clip-path="url(#ix_${ticker})">
        ${currencyBadgeContent(info.flag)}
        <rect x="0" y="17" width="32" height="15" fill="rgba(15,23,42,0.82)"/>
        <text x="16" y="27" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="9.5" fill="#FFFFFF">${info.label}</text>
      </g>
    </svg>
  `);
}

const COMMODITY_STYLES: Record<string, { bg: string; label: string }> = {
  WTI: { bg: '#1E293B', label: 'OIL' },
  BRENT: { bg: '#0F172A', label: 'BRT' },
  NGAS: { bg: '#0284C7', label: 'GAS' },
  COPPER: { bg: '#B45309', label: 'Cu' },
  COCOA: { bg: '#78350F', label: 'CC' },
  COFFEE: { bg: '#92400E', label: 'KC' },
  COTTON: { bg: '#475569', label: 'CT' },
  SOYBEAN: { bg: '#15803D', label: 'ZS' },
  SUGAR: { bg: '#0369A1', label: 'SB' },
  OJUICE: { bg: '#EA580C', label: 'OJ' },
  DIESEL: { bg: '#334155', label: 'DL' }
};

function buildCommoditySvg(ticker: string): string {
  const st = COMMODITY_STYLES[ticker] || { bg: '#334155', label: ticker.slice(0, 3) };
  return encodeSvgDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
      <circle cx="16" cy="16" r="15" fill="${st.bg}" stroke="#F59E0B" stroke-width="1.5"/>
      <text x="16" y="19.5" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="10" fill="#FFFFFF">${st.label}</text>
    </svg>
  `);
}

function buildStockSvg(ticker: string): string {
  const palette = ['#2563EB', '#0891B2', '#4F46E5', '#059669', '#D97706', '#DC2626', '#7C3AED'];
  const idx = ticker.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) % palette.length;
  const label = ticker.slice(0, 3);
  return encodeSvgDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
      <circle cx="16" cy="16" r="15" fill="${palette[idx]}"/>
      <text x="16" y="20" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="${label.length >= 3 ? 10 : 12}" fill="#FFFFFF">${label}</text>
    </svg>
  `);
}

export function getSymbolIconDataUri(symbol: SymbolDescriptor | string): string | undefined {
  const ticker = (typeof symbol === 'string' ? symbol : symbol.ticker)
    .replace(/^chartise:/i, '')
    .toUpperCase()
    .trim();
  if (!ticker) return undefined;

  const type = typeof symbol === 'string' ? '' : String(symbol.type || '').toLowerCase();
  const cacheKey = `${ticker}|${type}`;
  const cached = iconCache.get(cacheKey);
  if (cached) return cached;

  let uri: string | undefined;

  if (type === 'indices' || ticker in INDEX_FLAG_MAP) {
    uri = buildIndexSvg(ticker);
  } else if (type === 'commodities' || ticker in COMMODITY_STYLES) {
    uri = buildCommoditySvg(ticker);
  } else if (type === 'crypto' || /^(BTC|ETH|LTC|XRP|ADA|BCH|TRX|UNI|XLM|YFI|DSH|SOL|BNB|DOGE)/.test(ticker)) {
    const base = ticker.replace(/(USD|USDT|EUR|GBP|CHF)$/, '') || ticker.slice(0, 3);
    uri = buildCryptoSvg(base);
  } else if (
    type === 'forex' ||
    type === 'metals' ||
    /^[A-Z]{6}$/.test(ticker)
  ) {
    const base = ticker.slice(0, 3);
    const quote = ticker.slice(3, 6);
    if (base && quote) {
      uri = buildPairSvg(base, quote);
    }
  } else if (type === 'stocks' || /^[A-Z0-9]{1,5}$/.test(ticker)) {
    uri = buildStockSvg(ticker);
  }

  if (uri) iconCache.set(cacheKey, uri);
  return uri;
}
