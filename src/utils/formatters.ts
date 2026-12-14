import type { GameTime } from '../engine/types';
import { getCurrentLanguage, type Language } from '../i18n';

const INTL_INT: Record<Language, Intl.NumberFormat> = {
  pl: new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
  en: new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
};

const INTL_DEC: Record<Language, Intl.NumberFormat> = {
  pl: new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  en: new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
};

const INTL_TWO: Record<Language, Intl.NumberFormat> = {
  pl: new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  en: new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
};

const INTL_MONTH_SHORT: Record<Language, Intl.DateTimeFormat> = {
  pl: new Intl.DateTimeFormat('pl-PL', { month: 'short', timeZone: 'UTC' }),
  en: new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' }),
};

const MONTHS_PL_CANON = [
  'Sty', 'Lut', 'Mar', 'Kwi', 'Maj', 'Cze',
  'Lip', 'Sie', 'Wrz', 'Paź', 'Lis', 'Gru',
];

const MONTHS_EN_CANON = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function getShortMonthLabel(monthIndex0: number, lang: Language): string {
  const idx = ((monthIndex0 % 12) + 12) % 12;
  try {
    const raw = INTL_MONTH_SHORT[lang].format(new Date(Date.UTC(2026, idx, 15))).replace(/\.$/, '');
    if (raw) {
      return raw.charAt(0).toUpperCase() + raw.slice(1);
    }
  } catch {
    // Fallback to static table below
  }
  return lang === 'en' ? MONTHS_EN_CANON[idx] ?? 'Jan' : MONTHS_PL_CANON[idx] ?? 'Sty';
}

export function formatMoney(amount: number, overrideLang?: Language): string {
  const lang = overrideLang ?? getCurrentLanguage();
  if (!Number.isFinite(amount)) return lang === 'en' ? '$0' : '0 zł';
  const rounded = Math.round(amount);
  const absFormatted = INTL_INT[lang].format(Math.abs(rounded));
  const sign = rounded < 0 ? '-' : '';
  return lang === 'en' ? `${sign}$${absFormatted}` : `${sign}${absFormatted} zł`;
}

export function formatCompactMoney(amount: number, overrideLang?: Language): string {
  const lang = overrideLang ?? getCurrentLanguage();
  if (!Number.isFinite(amount)) return lang === 'en' ? '$0' : '0 zł';
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (lang === 'en') {
    if (abs >= 1_000_000_000) return `${sign}$${INTL_TWO.en.format(abs / 1_000_000_000)}B`;
    if (abs >= 1_000_000) return `${sign}$${INTL_TWO.en.format(abs / 1_000_000)}M`;
    if (abs >= 10_000) return `${sign}$${INTL_DEC.en.format(abs / 1_000)}K`;
    return `${sign}$${INTL_INT.en.format(Math.round(abs))}`;
  }
  if (abs >= 1_000_000_000) return `${sign}${INTL_TWO.pl.format(abs / 1_000_000_000)} mld zł`;
  if (abs >= 1_000_000) return `${sign}${INTL_TWO.pl.format(abs / 1_000_000)} mln zł`;
  if (abs >= 10_000) return `${sign}${INTL_DEC.pl.format(abs / 1_000)} tys. zł`;
  return `${sign}${INTL_INT.pl.format(Math.round(abs))} zł`;
}

export function formatNumber(amount: number, overrideLang?: Language): string {
  const lang = overrideLang ?? getCurrentLanguage();
  if (!Number.isFinite(amount)) return '0';
  return INTL_INT[lang].format(Math.round(amount));
}

export function formatDecimal(amount: number, overrideLang?: Language): string {
  const lang = overrideLang ?? getCurrentLanguage();
  if (!Number.isFinite(amount)) return lang === 'en' ? '0.0' : '0,0';
  return INTL_DEC[lang].format(amount);
}

export function formatPercent(value: number, showPlus = true, overrideLang?: Language): string {
  const lang = overrideLang ?? getCurrentLanguage();
  if (!Number.isFinite(value)) return lang === 'en' ? '0.0%' : '0,0%';
  const prefix = showPlus && value > 0 ? '+' : '';
  return `${prefix}${INTL_DEC[lang].format(value)}%`;
}

export function formatTimeRemaining(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatGameDate(time: GameTime, overrideLang?: Language): string {
  const lang = overrideLang ?? getCurrentLanguage();
  const idx = (time.month - 1) % 12;
  const m = getShortMonthLabel(idx, lang);
  if (lang === 'en') {
    return `${m} ${time.day}, ${time.year}`;
  }
  return `${String(time.day).padStart(2, '0')} ${m} ${time.year}`;
}

/**
 * Dynamicznie konwertuje zapisane etykiety dat ("09 Lis 2026" lub "Nov 9, 2026")
 * na aktualny język interfejsu, aby stare zapisy/artykuły nigdy nie mieszały języków.
 */
export function localizeDateLabel(rawLabel: string, overrideLang?: Language): string {
  const lang = overrideLang ?? getCurrentLanguage();
  if (!rawLabel) return rawLabel;
  const trimmed = rawLabel.trim();

  // Format PL: "09 Lis 2026" lub "09 lis 2026"
  const plMatch = /^(\d{1,2})\s+([A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]{3,4})\.?\s+(\d{4})$/.exec(trimmed);
  if (plMatch) {
    const day = Number(plMatch[1]);
    const monRaw = plMatch[2].toLowerCase();
    const year = Number(plMatch[3]);
    const idx = MONTHS_PL_CANON.findIndex((m) => m.toLowerCase() === monRaw);
    if (idx >= 0) {
      return formatGameDate({ day, month: idx + 1, year, hour: 8, minute: 0, tick: 0 }, lang);
    }
    const enIdx = MONTHS_EN_CANON.findIndex((m) => m.toLowerCase() === monRaw);
    if (enIdx >= 0) {
      return formatGameDate({ day, month: enIdx + 1, year, hour: 8, minute: 0, tick: 0 }, lang);
    }
  }

  // Format EN: "Nov 9, 2026"
  const enMatch = /^([A-Za-z]{3})\.?\s+(\d{1,2}),\s*(\d{4})$/.exec(trimmed);
  if (enMatch) {
    const monRaw = enMatch[1].toLowerCase();
    const day = Number(enMatch[2]);
    const year = Number(enMatch[3]);
    const idx = MONTHS_EN_CANON.findIndex((m) => m.toLowerCase() === monRaw);
    if (idx >= 0) {
      return formatGameDate({ day, month: idx + 1, year, hour: 8, minute: 0, tick: 0 }, lang);
    }
  }

  return rawLabel;
}
