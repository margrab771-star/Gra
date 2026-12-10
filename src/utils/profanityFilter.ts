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

// Homoglyfy cyrylicy i alfabetów zbliżonych wizualnie do łaciny
const CYRILLIC_HOMOGLYPH_MAP: Record<string, string> = {
  а: 'a',
  в: 'b',
  с: 'c',
  е: 'e',
  ё: 'e',
  н: 'h',
  і: 'i',
  ї: 'i',
  ј: 'j',
  к: 'k',
  м: 'm',
  о: 'o',
  р: 'p',
  т: 't',
  у: 'y',
  х: 'x',
  ѕ: 's',
  ѵ: 'v',
  ш: 'w',
  щ: 'w',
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
  // Usuń znaki niewidoczne (zero-width space, BOM, soft hyphen)
  let out = raw.replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '').toLowerCase();
  out = out.replace(/[ąćęłńóśźż]/g, (ch) => PL_CHAR_MAP[ch] ?? ch);
  out = out.replace(/[авсеёнкіїјмортсухѕѵшщ]/g, (ch) => CYRILLIC_HOMOGLYPH_MAP[ch] ?? ch);
  out = out.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  out = out.replace(/[01!|34@5$78+]/g, (ch) => LEET_CHAR_MAP[ch] ?? ch);
  // Redukcja powtórzonych identycznych liter (kurrrwa -> kurwa, niggerr -> niger)
  // WAŻNE: słowniki poniżej są normalizowane TYM SAMYM algorytmem, więc wyrazy z podwójnymi literami
  // (nigger, faggot, asshole, bullshit, official, staff) są ZAWSZE dopasowane bez pudła!
  out = out.replace(/([a-z])\1+/g, '$1');
  return out;
}

function normWord(w: string): string {
  return normalizeModerationText(w).replace(/[^a-z0-9]+/g, '');
}

const RAW_RESERVED_EXACT = [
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
];

const RESERVED_EXACT_TOKENS = new Set(RAW_RESERVED_EXACT.map(normWord));

const RAW_EXACT_PROFANITY = [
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
  'kurva',
  'korwa',
  'korva',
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
  'pussy',
  'pussies',
  'asshole',
  'assholes',
  'shitty',
  'wanker',
  'twat',
  'dickhead',
  'cocksucker',
  'whore',
  'slut',
  'bastard',
  'nigger',
  'niggers',
  'nigga',
  'faggot',
  'faggots',
  'fag',
  'retard',
  'retarded',
  'kike',
  'spic',
  'nazi',
  'hitler',
  'swastika',
];

const EXACT_PROFANITY_WORDS = new Set(RAW_EXACT_PROFANITY.map(normWord));

// Rdzenie sprawdzane WYŁĄCZNIE wewnątrz pojedynczych słów lub po usunięciu sztucznych separatorów (. - _ *)
// — NIGDY nie sklejamy normalnych wielowyrazowych nazw po spacji (eliminuje false-positives jak "Koleje Bałtyckie", "Moje Banki", "Sklep i Zdrowie").
const RAW_TOKEN_STEMS = [
  'kurw',
  'kurv',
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
  'asshole',
  'bullshit',
  'hitler',
];

const STRONG_STEMS = Array.from(new Set(RAW_TOKEN_STEMS.map(normWord)));

// Bezpieczne wyrazy (whitelist dla rdzeni mogących wystąpić jako podciąg w legalnych słowach)
const SAFE_WORDS = new Set(
  [
    'scunthorpe',
    'therapist',
    'class',
    'classic',
    'pass',
    'bass',
    'asset',
    'assets',
    'glass',
    'grass',
    'mass',
    'assistant',
    'assessment',
    'pedals',
    'pedalboard',
    'merkur',
    'merkurwest',
  ].map(normWord)
);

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
  const sanitized = rawInput
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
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
    // Zastrzeżone tylko jako pełna nazwa, prefiks admin_/mod_ lub marka gry —
    // pozwala na legalne firmy jak "Solar System S.A.", "Pomoc Drogowa", "Global Support".
    const isImpersonationPrefix =
      tokens.length > 0 &&
      (tokens[0] === normWord('mod') ||
        tokens.some(
          (tok) =>
            tok.startsWith(normWord('admin')) ||
            tok.startsWith(normWord('moderator')) ||
            tok.startsWith(normWord('gamemaster')) ||
            tok.startsWith(normWord('devteam'))
        ));
    if (
      RESERVED_EXACT_TOKENS.has(compact) ||
      isImpersonationPrefix ||
      /market\s*dominion/.test(normalized)
    ) {
      return { ok: false, sanitized, reason: 'reserved' };
    }
  }

  // 1. Kontrola całych słów i rdzeni w obrębie każdego tokena (po usunięciu wewnętrznych kropek/myślników typu sh.it / je.bac)
  const rawWords = normalized.split(/\s+/).filter(Boolean);
  for (const rw of rawWords) {
    const gluedWord = rw.replace(/[^a-z0-9]+/g, '');
    if (!gluedWord || SAFE_WORDS.has(gluedWord)) continue;
    if (EXACT_PROFANITY_WORDS.has(gluedWord)) {
      return { ok: false, sanitized, reason: 'profanity', matchedWord: gluedWord };
    }
    for (const stem of STRONG_STEMS) {
      if (gluedWord.includes(stem)) {
        return { ok: false, sanitized, reason: 'profanity', matchedWord: stem };
      }
    }
  }

  for (const tok of tokens) {
    if (SAFE_WORDS.has(tok)) continue;
    if (EXACT_PROFANITY_WORDS.has(tok)) {
      return { ok: false, sanitized, reason: 'profanity', matchedWord: tok };
    }
    for (const stem of STRONG_STEMS) {
      if (tok.includes(stem)) {
        return { ok: false, sanitized, reason: 'profanity', matchedWord: stem };
      }
    }
  }

  // 2. Wykrywanie celowego rozbijania na pojedyncze litery (np. "k u r w a", "f u c k", "n i g g e r")
  const spacedSingleCharRuns = normalized.match(/(?:^|\s)(?:[a-z0-9]\s+){2,}[a-z0-9](?=\s|$)/g) ?? [];
  for (const frag of spacedSingleCharRuns) {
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

  return { ok: true, sanitized };
}

export function censorProfanity(rawInput: string): string {
  const sanitized = rawInput
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
    .replace(/[<>]/g, '')
    .trim();
  if (!sanitized) return '';

  const parts = sanitized.split(/(\s+)/);
  const cleaned = parts
    .map((part) => {
      if (/^\s+$/.test(part)) return part;
      const norm = normalizeModerationText(part).replace(/[^a-z0-9]+/g, '');
      if (!norm || SAFE_WORDS.has(norm)) return part;
      if (
        EXACT_PROFANITY_WORDS.has(norm) ||
        STRONG_STEMS.some((stem) => norm.includes(stem))
      ) {
        return '***';
      }
      return part;
    })
    .join('');

  // Wykryj celowe rozbicie liter spacjami jak "k u r w a" lub "f u c k"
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
