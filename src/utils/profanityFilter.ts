import type { Language } from '../i18n';

export type TextValidationReason =
  | 'empty'
  | 'too_short'
  | 'too_long'
  | 'html_xss'
  | 'reserved'
  | 'profanity';

export interface TextValidationResult {
  ok: boolean;
  sanitized: string;
  reason?: TextValidationReason;
  matchedWord?: string;
}

const RESERVED_EXACT_TOKENS = new Set([
  'admin',
  'administrator',
  'moderator',
  'mod',
  'support',
  'pomoc',
  'system',
  'marketdominion',
  'official',
  'gamemaster',
  'staff',
  'devteam',
]);

// Whole-word normalized tokens (after diacritic & leetspeak normalization + repeat collapse)
const EXACT_PROFANITY_WORDS = new Set([
  'chuj',
  'huj',
  'chuja',
  'chuje',
  'chujek',
  'chujnia',
  'chujowy',
  'hujowy',
  'cipa',
  'cipy',
  'cipka',
  'pizda',
  'pizdy',
  'pizdzie',
  'pizde',
  'kutas',
  'kutasy',
  'kutasa',
  'jebak',
  'jebac',
  'jebe',
  'jebany',
  'jebana',
  'jebane',
  'zjeb',
  'zjebany',
  'wyjeb',
  'wyjebane',
  'przejebane',
  'najebany',
  'pojeb',
  'pojebany',
  'kurwa',
  'kurwy',
  'kurwe',
  'kurwo',
  'kurwiszcze',
  'kurwisko',
  'skurwiel',
  'skurwysyn',
  'skurwysynu',
  'pierdol',
  'pierdole',
  'pierdolic',
  'pierdolony',
  'pierdolona',
  'wpierdol',
  'odpierdol',
  'zapierdol',
  'spierdalaj',
  'wypierdalaj',
  'dziwka',
  'dziwki',
  'dziwko',
  'szmata',
  'szmato',
  'suka',
  'suko',
  'pedal',
  'pedale',
  'pedaly',
  'ciota',
  'cioto',
  'cwel',
  'cwele',
  'debil',
  'idiota',
  'fuck',
  'fucker',
  'fucking',
  'fack',
  'fvck',
  'fuk',
  'phuck',
  'motherfucker',
  'shit',
  'bullshit',
  'bitch',
  'bitches',
  'cunt',
  'cunts',
  'asshole',
  'dickhead',
  'cocksucker',
  'whore',
  'slut',
  'bastard',
  'nigger',
  'niggers',
  'nigga',
  'faggot',
  'fag',
  'retard',
  'retarded',
  'kike',
  'spic',
  'nazi',
  'hitler',
  'swastika',
]);

// High-signal unambiguous stems checked inside separator-stripped forms (k.u.r.w.a / f u c k)
const STRONG_STEMS = [
  'kurw',
  'skurw',
  'pierdol',
  'spierdal',
  'wypierdal',
  'chuj',
  'pizd',
  'kutas',
  'motherfuck',
  'cocksuck',
  'fuck',
  'fack',
  'fvck',
  'nigger',
  'nigga',
  'faggot',
  'cunt',
  'hitler',
];

const PL_CHAR_MAP: Record<string, string> = {
  ą: 'a',
  ć: 'c',
  ę: 'e',
  ł: 'l',
  ń: 'n',
  ó: 'o',
  ś: 's',
  ź: 'z',
  ż: 'z',
};

const LEET_CHAR_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '!': 'i',
  '|': 'i',
  '3': 'e',
  '4': 'a',
  '@': 'a',
  '5': 's',
  $: 's',
  '7': 't',
  '8': 'b',
  '+': 't',
};

export function normalizeModerationText(raw: string): string {
  let out = raw.toLowerCase();
  out = out.replace(/[ąćęłńóśźż]/g, (ch) => PL_CHAR_MAP[ch] ?? ch);
  out = out.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  out = out.replace(/[01!|34@5$78+]/g, (ch) => LEET_CHAR_MAP[ch] ?? ch);
  // Collapse 2+ consecutive identical letters after normalization (kurrrwa -> kurwa, fuuuuck -> fuck)
  out = out.replace(/([a-z])\1+/g, '$1');
  return out;
}

function hasHtmlOrXss(raw: string): boolean {
  return /<\s*\/?\s*[a-z!]|javascript\s*:|on[a-z]+\s*=|[<>]/i.test(raw);
}

export function validateCleanText(
  rawInput: string,
  opts?: {
    minLen?: number;
    maxLen?: number;
    allowReserved?: boolean;
    checkReserved?: boolean;
  }
): TextValidationResult {
  const sanitized = rawInput.replace(/\s+/g, ' ').trim();
  const minLen = opts?.minLen ?? 2;
  const maxLen = opts?.maxLen ?? 36;
  const checkReserved = opts?.checkReserved ?? !opts?.allowReserved;

  if (!sanitized) {
    return { ok: false, sanitized, reason: 'empty' };
  }
  if (hasHtmlOrXss(rawInput)) {
    return { ok: false, sanitized, reason: 'html_xss' };
  }
  if (sanitized.length < minLen) {
    return { ok: false, sanitized, reason: 'too_short' };
  }
  if (sanitized.length > maxLen) {
    return { ok: false, sanitized, reason: 'too_long' };
  }

  const normalized = normalizeModerationText(sanitized);
  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  const compact = tokens.join('');

  if (checkReserved) {
    if (
      RESERVED_EXACT_TOKENS.has(compact) ||
      tokens.some((tok) => RESERVED_EXACT_TOKENS.has(tok)) ||
      /market\s*dominion/.test(normalized)
    ) {
      return { ok: false, sanitized, reason: 'reserved' };
    }
  }

  for (const tok of tokens) {
    if (EXACT_PROFANITY_WORDS.has(tok)) {
      return { ok: false, sanitized, reason: 'profanity', matchedWord: tok };
    }
  }

  // Detect separator evasion like k.u.r.w.a / c-h-u-j / f u c k within short tokens
  const spacedFragments = normalized.match(/\b(?:[a-z0-9][.\-_*\s]+){2,}[a-z0-9]\b/g) ?? [];
  for (const frag of spacedFragments) {
    const collapsedFrag = frag.replace(/[^a-z0-9]+/g, '');
    if (EXACT_PROFANITY_WORDS.has(collapsedFrag)) {
      return { ok: false, sanitized, reason: 'profanity', matchedWord: collapsedFrag };
    }
    for (const stem of STRONG_STEMS) {
      if (collapsedFrag.includes(stem)) {
        return { ok: false, sanitized, reason: 'profanity', matchedWord: stem };
      }
    }
  }

  for (const stem of STRONG_STEMS) {
    if (tokens.some((tok) => tok.includes(stem)) || compact.includes(stem)) {
      return { ok: false, sanitized, reason: 'profanity', matchedWord: stem };
    }
  }

  return { ok: true, sanitized };
}

export function censorProfanity(rawInput: string): string {
  const sanitized = rawInput.replace(/[<>]/g, '').trim();
  if (!sanitized) return '';

  const parts = sanitized.split(/(\s+)/);
  const cleaned = parts
    .map((part) => {
      if (/^\s+$/.test(part)) return part;
      const norm = normalizeModerationText(part).replace(/[^a-z0-9]+/g, '');
      if (
        norm &&
        (EXACT_PROFANITY_WORDS.has(norm) || STRONG_STEMS.some((stem) => norm.includes(stem)))
      ) {
        return '***';
      }
      return part;
    })
    .join('');

  // Catch multi-token obfuscations like "k u r w a" or "f u c k"
  const fullCheck = validateCleanText(cleaned, { minLen: 1, maxLen: 500, checkReserved: false });
  if (!fullCheck.ok && fullCheck.reason === 'profanity') {
    return '*** [moderated]';
  }
  return cleaned;
}

export function getProfanityErrorMessage(
  res: TextValidationResult,
  lang: Language,
  fieldLabel?: string
): string {
  const en = lang === 'en';
  const label = fieldLabel ?? (en ? 'Text' : 'Tekst');
  switch (res.reason) {
    case 'empty':
      return en ? `${label} cannot be empty.` : `${label} nie może być puste.`;
    case 'too_short':
      return en ? `${label} is too short.` : `${label} jest za krótkie.`;
    case 'too_long':
      return en ? `${label} is too long.` : `${label} jest za długie.`;
    case 'html_xss':
      return en
        ? `${label} cannot contain HTML tags or scripts.`
        : `${label} nie może zawierać tagów HTML ani skryptów.`;
    case 'reserved':
      return en
        ? `${label} uses a reserved system name.`
        : `${label} zawiera zastrzeżoną nazwę systemową.`;
    case 'profanity':
      return en
        ? `${label} contains prohibited or offensive language.`
        : `${label} zawiera wulgaryzmy lub niedozwolone słownictwo.`;
    default:
      return en ? 'Invalid text.' : 'Nieprawidłowy tekst.';
  }
}

export function evaluatePasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4;
  labelKey: 'weak' | 'fair' | 'good' | 'strong';
  meetsMinLength: boolean;
} {
  const meetsMinLength = password.length >= 8;
  if (!password) return { score: 0, labelKey: 'weak', meetsMinLength: false };

  let pts = 0;
  if (password.length >= 8) pts++;
  if (password.length >= 12) pts++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) pts++;
  if (/\d/.test(password)) pts++;
  if (/[^a-zA-Z0-9]/.test(password)) pts++;

  const clamped = Math.min(4, Math.max(meetsMinLength ? 1 : 0, Math.round((pts / 5) * 4))) as
    | 0
    | 1
    | 2
    | 3
    | 4;
  const labelKey =
    clamped <= 1 ? 'weak' : clamped === 2 ? 'fair' : clamped === 3 ? 'good' : 'strong';
  return { score: clamped, labelKey, meetsMinLength };
}
