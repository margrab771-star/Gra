import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { CONTACT_EMAIL } from '../config/gameConfig';
import type { Language } from '../i18n';
import { getCurrentLanguage } from '../i18n';
import type {
  GameState,
  Player,
  PlayerCardProfile,
  UserAccountProfile,
} from '../engine/types';
import {
  applyUiThemeToDocument,
  computeLevelFromXp,
  getActiveProfile,
  registerCloudCosmeticSyncHandler,
  switchToGuestAccount,
  updateProfileInDb,
} from '../engine/profileManager';
import {
  evaluatePasswordStrength,
  getProfanityErrorMessage,
  validateCleanText,
} from '../utils/profanityFilter';
import {
  getSupabaseRealtimeClient,
  isSupabaseRealtimeConfigured,
} from './supabaseTransport';

export type CloudAuthModalMode =
  | 'login'
  | 'register'
  | 'forgot'
  | 'set_new_password'
  | 'settings';

export interface CloudProfileRow {
  id: string;
  nickname: string;
  company_name: string;
  avatar: string;
  xp: number;
  level: number;
  coins_m: number;
  battle_pass_xp: number;
  prestige_level: number;
  pvp_matches: number;
  pvp_wins: number;
  is_pro: boolean;
  unlocked_items: string[];
  profile_state?: Partial<UserAccountProfile> | null;
  last_identity_change_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AuthActionResult {
  ok: boolean;
  profile?: UserAccountProfile;
  message?: string;
  error?: string;
  needsEmailConfirmation?: boolean;
}

export const IDENTITY_COOLDOWN_MS = 5 * 60 * 1000;

export function isCloudAuthConfigured(): boolean {
  return isSupabaseRealtimeConfigured() && getSupabaseRealtimeClient() !== null;
}

export function getRecoveryRedirectUrl(): string {
  if (typeof window === 'undefined') return 'https://gra-a4m.pages.dev/';
  // Używaj bieżącej ścieżki (np. https://gra-a4m.pages.dev/ lub http://localhost:5173/) —
  // base: './' z Vite nigdy nie może zredukować URL do '/./' (404)!
  const cleanPathname = (window.location.pathname || '/').replace(/index\.html$/i, '');
  const ensuredTrailing = cleanPathname.endsWith('/') ? cleanPathname : `${cleanPathname}/`;
  return `${window.location.origin}${ensuredTrailing}`;
}

function translateAuthError(rawMsg: string | undefined, lang: Language): string {
  const en = lang === 'en';
  const msg = String(rawMsg ?? '').trim();
  const low = msg.toLowerCase();

  if (low.includes('invalid login credentials')) {
    return en ? 'Invalid email or password.' : 'Nieprawidłowy adres e-mail lub hasło.';
  }
  if (low.includes('user already registered') || low.includes('already exists')) {
    return en
      ? 'An account with this email already exists.'
      : 'Konto z tym adresem e-mail jest już zarejestrowane.';
  }
  if (low.includes('email not confirmed')) {
    return en
      ? 'Please confirm your email address using the link sent to your inbox.'
      : 'Potwierdź adres e-mail klikając link wysłany na Twoją skrzynkę.';
  }
  if (low.includes('nickname_taken') || low.includes('profiles_nickname_lower_uidx')) {
    return en ? 'This nickname is already taken.' : 'Ten pseudonim jest już zajęty.';
  }
  if (low.includes('identity_cooldown')) {
    return en
      ? 'You can change your nickname or company name once every 5 minutes.'
      : 'Nazwę firmy lub nick możesz zmienić raz na 5 minut.';
  }
  if (low.includes('profanity_or_reserved')) {
    return en
      ? 'Text contains prohibited language or a reserved name.'
      : 'Tekst zawiera niedozwolone słownictwo lub zastrzeżoną nazwę.';
  }
  if (low.includes('insufficient_coins')) {
    return en ? 'Insufficient M-Coins balance.' : 'Niewystarczająca liczba Monet M.';
  }
  if (low.includes('already_owned')) {
    return en ? 'This item is already owned.' : 'Ten element jest już odblokowany.';
  }
  if (low.includes('pro_required')) {
    return en ? 'This item requires Market Dominion Pro.' : 'Ten element wymaga pakietu Market Dominion Pro.';
  }
  if (low.includes('reward_cooldown')) {
    return en
      ? 'Match reward cooldown active (wait 2 minutes between cloud match claims).'
      : 'Cooldown nagród: odczekaj 2 minuty między kolejnymi odbiorami nagród za mecz.';
  }
  if (low.includes('report_rate_limited')) {
    return en
      ? 'Please wait 60 seconds before sending another report.'
      : 'Odczekaj 60 sekund przed wysłaniem kolejnego zgłoszenia.';
  }
  if (low.includes('pass_level_not_reached') || low.includes('already_claimed')) {
    return en
      ? 'This Battle Pass reward cannot be claimed.'
      : 'Tej nagrody Karnetu nie można obecnie odebrać.';
  }
  if (low.includes('prestige_level_required')) {
    return en
      ? 'Prestige requires Account Level 100.'
      : 'Aktywacja Prestiżu wymaga Poziomu Konta 100.';
  }
  if (low.includes('rate limit') || low.includes('too many requests')) {
    return en
      ? 'Too many attempts. Please wait a moment and try again.'
      : 'Zbyt wiele prób. Odczekaj chwilę i spróbuj ponownie.';
  }
  if (low.includes('password should be at least')) {
    return en ? 'Password must be at least 8 characters.' : 'Hasło musi mieć minimum 8 znaków.';
  }
  if (!msg) {
    return en ? 'Authentication request failed.' : 'Operacja uwierzytelniania nie powiodła się.';
  }
  return msg;
}

export function mergeCloudRowIntoLocalProfile(
  row: CloudProfileRow,
  email?: string
): UserAccountProfile {
  const current = getActiveProfile();
  const baseSource =
    current.id === row.id || current.authUserId === row.id ? current : null;
  const extraState = row.profile_state ?? {};
  const cloudUnlocked = Array.isArray(row.unlocked_items) ? row.unlocked_items : [];
  // Bezpieczeństwo (P0-SEC-02): źródłem prawdy odblokowań jest WYŁĄCZNIE serwerowa kolumna `row.unlocked_items`
  // (NIGDY edytowalny JSON `profile_state.unlockedCosmetics`!)
  const mergedCosmetics = Array.from(
    new Set([
      'hq_classic',
      'frame_slate',
      'title_startup',
      'theme_fintech',
      ...cloudUnlocked,
    ])
  );

  const xp = Math.max(0, Number(row.xp ?? 0));
  const merged: UserAccountProfile = {
    ...(baseSource ?? current),
    id: row.id,
    authUserId: row.id,
    email: email ?? baseSource?.email ?? current.email,
    nick: row.nickname,
    companyName: row.company_name || 'Dominion Capital S.A.',
    pinHash: '',
    isGuest: false,
    isPro: Boolean(row.is_pro),
    isCloudVerified: true,
    avatar: row.avatar || extraState.avatar || '👔',
    xp,
    level: computeLevelFromXp(xp),
    mCoins: Math.max(0, Number(row.coins_m ?? 0)),
    battlePassXp: Math.max(0, Number(row.battle_pass_xp ?? 0)),
    prestigeLevel: Math.max(0, Number(row.prestige_level ?? 0)),
    pvpMatches: Math.max(0, Number(row.pvp_matches ?? 0)),
    pvpWins: Math.max(0, Number(row.pvp_wins ?? 0)),
    unlockedCosmetics: mergedCosmetics,
    uiThemeId: extraState.uiThemeId ?? baseSource?.uiThemeId ?? 'theme_fintech',
    hqVariant: extraState.hqVariant ?? baseSource?.hqVariant ?? 'classic',
    frameId: extraState.frameId ?? baseSource?.frameId ?? 'frame_slate',
    titleId: extraState.titleId ?? baseSource?.titleId ?? 'title_startup',
    pinnedBadgeIds: Array.isArray(extraState.pinnedBadgeIds)
      ? extraState.pinnedBadgeIds.slice(0, 3)
      : baseSource?.pinnedBadgeIds ?? [],
    claimedPassLevels: Array.isArray(extraState.claimedPassLevels)
      ? extraState.claimedPassLevels
      : baseSource?.claimedPassLevels ?? [],
    unlockedAchievements: Array.isArray(extraState.unlockedAchievements)
      ? extraState.unlockedAchievements
      : baseSource?.unlockedAchievements ?? [],
    questState: extraState.questState ?? baseSource?.questState,
    records: extraState.records ?? baseSource?.records ?? current.records,
    matchHistory: Array.isArray(extraState.matchHistory)
      ? extraState.matchHistory
      : baseSource?.matchHistory ?? [],
    lastIdentityChangeAt: row.last_identity_change_at
      ? Date.parse(row.last_identity_change_at)
      : baseSource?.lastIdentityChangeAt,
    createdAt: row.created_at ? Date.parse(row.created_at) : Date.now(),
  };

  if (merged.uiThemeId) {
    applyUiThemeToDocument(merged.uiThemeId);
  }
  return updateProfileInDb(merged);
}

export async function fetchOwnCloudProfile(
  sessionOverride?: Session | null
): Promise<UserAccountProfile | null> {
  const client = getSupabaseRealtimeClient();
  if (!client) return null;
  try {
    const session = sessionOverride ?? (await client.auth.getSession()).data.session;
    if (!session?.user) return null;

    const { data, error } = await client
      .from('profiles')
      .select('*')
      .eq('id', session.user.id)
      .maybeSingle();

    if (error || !data) return null;
    return mergeCloudRowIntoLocalProfile(
      data as CloudProfileRow,
      session.user.email ?? undefined
    );
  } catch {
    return null;
  }
}

export function initAuthSessionListener(handlers: {
  onProfileSynced: (profile: UserAccountProfile) => void;
  onPasswordRecovery: () => void;
  onSignedOut: (guestProfile: UserAccountProfile) => void;
}): () => void {
  const client = getSupabaseRealtimeClient();
  if (!client) return () => undefined;

  void (async () => {
    const prof = await fetchOwnCloudProfile();
    if (prof) handlers.onProfileSynced(prof);
  })();

  const { data } = client.auth.onAuthStateChange(
    async (event: AuthChangeEvent, session: Session | null) => {
      if (event === 'PASSWORD_RECOVERY') {
        if (session) {
          const prof = await fetchOwnCloudProfile(session);
          if (prof) handlers.onProfileSynced(prof);
        }
        handlers.onPasswordRecovery();
        return;
      }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        if (session) {
          const prof = await fetchOwnCloudProfile(session);
          if (prof) handlers.onProfileSynced(prof);
        }
        return;
      }
      if (event === 'SIGNED_OUT') {
        const guest = switchToGuestAccount();
        handlers.onSignedOut(guest);
      }
    }
  );

  return () => {
    data.subscription.unsubscribe();
  };
}

export async function signUpWithEmail(params: {
  email: string;
  password: string;
  nickname: string;
  companyName: string;
  avatar?: string;
}): Promise<AuthActionResult> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const cleanEmail = params.email.trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return {
      ok: false,
      error: en ? 'Enter a valid email address.' : 'Podaj prawidłowy adres e-mail.',
    };
  }
  const pwEval = evaluatePasswordStrength(params.password);
  if (!pwEval.meetsMinLength) {
    return {
      ok: false,
      error: en ? 'Password must be at least 8 characters.' : 'Hasło musi mieć minimum 8 znaków.',
    };
  }

  const nickCheck = validateCleanText(params.nickname, { minLen: 2, maxLen: 24 });
  if (!nickCheck.ok) {
    return {
      ok: false,
      error: getProfanityErrorMessage(nickCheck, lang, en ? 'Nickname' : 'Nick'),
    };
  }
  const compCheck = validateCleanText(params.companyName, { minLen: 2, maxLen: 36 });
  if (!compCheck.ok) {
    return {
      ok: false,
      error: getProfanityErrorMessage(compCheck, lang, en ? 'Company name' : 'Nazwa firmy'),
    };
  }

  const client = getSupabaseRealtimeClient();
  if (!client) {
    return {
      ok: false,
      error: en
        ? 'Cloud authentication is unavailable (Supabase URL/key not configured).'
        : 'Logowanie w chmurze niedostępne (brak konfiguracji Supabase).',
    };
  }

  try {
    const { data, error } = await client.auth.signUp({
      email: cleanEmail,
      password: params.password,
      options: {
        emailRedirectTo: getRecoveryRedirectUrl(),
        data: {
          nickname: nickCheck.sanitized,
          company_name: compCheck.sanitized,
          avatar: params.avatar ?? '👔',
        },
      },
    });
    if (error) {
      return { ok: false, error: translateAuthError(error.message, lang) };
    }

    if (data.session) {
      // Short retry window for handle_new_auth_user trigger
      let prof = await fetchOwnCloudProfile(data.session);
      if (!prof) {
        await new Promise((r) => setTimeout(r, 350));
        prof = await fetchOwnCloudProfile(data.session);
      }
      return {
        ok: true,
        profile: prof ?? undefined,
        message: en
          ? 'Account created and signed in!'
          : 'Konto utworzone i zalogowano pomyślnie!',
      };
    }

    return {
      ok: true,
      needsEmailConfirmation: true,
      message: en
        ? 'Check your inbox and click the confirmation link to activate your account.'
        : 'Sprawdź skrzynkę e-mail i kliknij link aktywacyjny, aby potwierdzić konto.',
    };
  } catch (err) {
    return {
      ok: false,
      error: translateAuthError(err instanceof Error ? err.message : undefined, lang),
    };
  }
}

export async function signInWithEmail(params: {
  email: string;
  password: string;
}): Promise<AuthActionResult> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const cleanEmail = params.email.trim().toLowerCase();

  if (!cleanEmail || !params.password) {
    return {
      ok: false,
      error: en ? 'Enter your email and password.' : 'Wpisz adres e-mail oraz hasło.',
    };
  }

  const client = getSupabaseRealtimeClient();
  if (!client) {
    return {
      ok: false,
      error: en
        ? 'Cloud authentication is unavailable (Supabase URL/key not configured).'
        : 'Logowanie w chmurze niedostępne (brak konfiguracji Supabase).',
    };
  }

  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: cleanEmail,
      password: params.password,
    });
    if (error) {
      return { ok: false, error: translateAuthError(error.message, lang) };
    }
    const prof = await fetchOwnCloudProfile(data.session);
    return {
      ok: true,
      profile: prof ?? undefined,
      message: en ? 'Signed in successfully!' : 'Zalogowano pomyślnie!',
    };
  } catch (err) {
    return {
      ok: false,
      error: translateAuthError(err instanceof Error ? err.message : undefined, lang),
    };
  }
}

export async function requestPasswordResetEmail(email: string): Promise<AuthActionResult> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return {
      ok: false,
      error: en ? 'Enter a valid email address.' : 'Podaj prawidłowy adres e-mail.',
    };
  }

  const client = getSupabaseRealtimeClient();
  if (!client) {
    return {
      ok: false,
      error: en
        ? 'Cloud authentication is unavailable offline.'
        : 'Reset hasła wymaga połączenia z Supabase.',
    };
  }

  try {
    const { error } = await client.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: getRecoveryRedirectUrl(),
    });
    if (error) {
      return { ok: false, error: translateAuthError(error.message, lang) };
    }
    return {
      ok: true,
      message: en
        ? 'Password reset instructions have been sent to your email address.'
        : 'Instrukcje resetu hasła zostały wysłane na Twój adres e-mail.',
    };
  } catch (err) {
    return {
      ok: false,
      error: translateAuthError(err instanceof Error ? err.message : undefined, lang),
    };
  }
}

export async function updateAccountPassword(newPassword: string): Promise<AuthActionResult> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const pwEval = evaluatePasswordStrength(newPassword);
  if (!pwEval.meetsMinLength) {
    return {
      ok: false,
      error: en ? 'New password must be at least 8 characters.' : 'Nowe hasło musi mieć minimum 8 znaków.',
    };
  }

  const client = getSupabaseRealtimeClient();
  if (!client) {
    return {
      ok: false,
      error: en ? 'Cloud session unavailable.' : 'Brak aktywnej sesji w chmurze.',
    };
  }

  try {
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) {
      return { ok: false, error: translateAuthError(error.message, lang) };
    }
    return {
      ok: true,
      message: en
        ? 'Your password has been updated successfully!'
        : 'Twoje hasło zostało pomyślnie zmienione!',
    };
  } catch (err) {
    return {
      ok: false,
      error: translateAuthError(err instanceof Error ? err.message : undefined, lang),
    };
  }
}

export async function updateCloudIdentity(params: {
  nickname: string;
  companyName: string;
  avatar?: string;
}): Promise<AuthActionResult> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';

  const nickCheck = validateCleanText(params.nickname, { minLen: 2, maxLen: 24 });
  if (!nickCheck.ok) {
    return {
      ok: false,
      error: getProfanityErrorMessage(nickCheck, lang, en ? 'Nickname' : 'Nick'),
    };
  }
  const compCheck = validateCleanText(params.companyName, { minLen: 2, maxLen: 36 });
  if (!compCheck.ok) {
    return {
      ok: false,
      error: getProfanityErrorMessage(compCheck, lang, en ? 'Company name' : 'Nazwa firmy'),
    };
  }

  const active = getActiveProfile();
  if (
    active.lastIdentityChangeAt &&
    Date.now() - active.lastIdentityChangeAt < IDENTITY_COOLDOWN_MS &&
    (active.nick !== nickCheck.sanitized || active.companyName !== compCheck.sanitized)
  ) {
    const secs = Math.ceil(
      (IDENTITY_COOLDOWN_MS - (Date.now() - active.lastIdentityChangeAt)) / 1000
    );
    return {
      ok: false,
      error: en
        ? `Cooldown active: wait ${secs}s before renaming again.`
        : `Cooldown aktywny: odczekaj ${secs} s przed kolejną zmianą nazwy.`,
    };
  }

  const client = getSupabaseRealtimeClient();
  if (client && active.isCloudVerified) {
    try {
      const { data, error } = await client.rpc('update_player_identity', {
        p_nickname: nickCheck.sanitized,
        p_company_name: compCheck.sanitized,
        p_avatar: params.avatar ?? active.avatar ?? '👔',
      });
      if (error) {
        return { ok: false, error: translateAuthError(error.message, lang) };
      }
      if (data) {
        const synced = mergeCloudRowIntoLocalProfile(data as CloudProfileRow, active.email);
        return {
          ok: true,
          profile: synced,
          message: en ? 'Profile identity updated!' : 'Dane konta i firmy zostały zaktualizowane!',
        };
      }
    } catch (err) {
      return {
        ok: false,
        error: translateAuthError(err instanceof Error ? err.message : undefined, lang),
      };
    }
  }

  // Fallback for offline local account
  const updated = updateProfileInDb({
    ...active,
    nick: nickCheck.sanitized,
    companyName: compCheck.sanitized,
    avatar: params.avatar ?? active.avatar,
    lastIdentityChangeAt: Date.now(),
  });
  return {
    ok: true,
    profile: updated,
    message: en ? 'Saved locally!' : 'Zapisano lokalnie!',
  };
}

export async function signOutCloudAccount(): Promise<UserAccountProfile> {
  const client = getSupabaseRealtimeClient();
  if (client) {
    try {
      await client.auth.signOut();
    } catch {
      // Ignore network errors on sign out
    }
  }
  return switchToGuestAccount();
}

function wipeLocalAccountPii(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const keysToWipe = [
      'market_dominion_profiles_v1',
      'market_dominion_active_profile_v1',
      'market_dominion_supabase_auth_v1',
      'market_dominion_last_mp_session_v1',
    ];
    for (const k of keysToWipe) {
      localStorage.removeItem(k);
    }
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('sb-') || k.startsWith('market_dominion_mp_token_'))) {
        localStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore storage access errors
  }
}

export async function deleteCloudAccount(): Promise<AuthActionResult> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const client = getSupabaseRealtimeClient();
  if (!client) {
    wipeLocalAccountPii();
    const guest = switchToGuestAccount();
    return {
      ok: true,
      profile: guest,
      message: en ? 'Local profile removed.' : 'Usunięto lokalny profil.',
    };
  }

  try {
    const { error } = await client.rpc('delete_my_account');
    if (error) {
      return { ok: false, error: translateAuthError(error.message, lang) };
    }
    try {
      await client.auth.signOut();
    } catch {
      // Session already deleted server-side
    }
    wipeLocalAccountPii();
    const guest = switchToGuestAccount();
    return {
      ok: true,
      profile: guest,
      message: en
        ? 'Your account and associated data have been permanently deleted (GDPR).'
        : 'Twoje konto i powiązane dane zostały trwale usunięte (RODO).',
    };
  } catch (err) {
    return {
      ok: false,
      error: translateAuthError(err instanceof Error ? err.message : undefined, lang),
    };
  }
}

export async function purchaseShopItemCloud(itemId: string): Promise<AuthActionResult> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const client = getSupabaseRealtimeClient();
  const active = getActiveProfile();
  if (!client || !active.isCloudVerified) {
    return {
      ok: false,
      error: en ? 'Cloud session unavailable.' : 'Brak aktywnej sesji chmurowej.',
    };
  }
  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session) {
      return {
        ok: false,
        error: en ? 'Please sign in again to complete this purchase.' : 'Zaloguj się ponownie, aby sfinalizować zakup.',
      };
    }
    const { data, error } = await client.rpc('purchase_shop_item', { p_item_id: itemId });
    if (error) {
      return { ok: false, error: translateAuthError(error.message, lang) };
    }
    if (!data) {
      return {
        ok: false,
        error: en ? 'Purchase could not be confirmed by server.' : 'Serwer nie potwierdził zakupu.',
      };
    }
    const profile = mergeCloudRowIntoLocalProfile(data as CloudProfileRow, active.email);
    return { ok: true, profile };
  } catch (err) {
    return {
      ok: false,
      error: translateAuthError(err instanceof Error ? err.message : undefined, lang),
    };
  }
}

export async function claimBattlePassRewardCloud(level: number): Promise<AuthActionResult> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const client = getSupabaseRealtimeClient();
  const active = getActiveProfile();
  if (!client || !active.isCloudVerified) {
    return { ok: false, error: en ? 'Cloud session unavailable.' : 'Brak sesji w chmurze.' };
  }
  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session) {
      return { ok: false, error: en ? 'Please sign in again.' : 'Zaloguj się ponownie.' };
    }
    const { data, error } = await client.rpc('claim_battle_pass_reward', { p_level: level });
    if (error) {
      return { ok: false, error: translateAuthError(error.message, lang) };
    }
    if (!data) {
      return { ok: false, error: en ? 'Reward claim failed.' : 'Nie udało się odebrać nagrody.' };
    }
    return {
      ok: true,
      profile: mergeCloudRowIntoLocalProfile(data as CloudProfileRow, active.email),
    };
  } catch (err) {
    return {
      ok: false,
      error: translateAuthError(err instanceof Error ? err.message : undefined, lang),
    };
  }
}

export async function activatePrestigeCloud(): Promise<AuthActionResult> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const client = getSupabaseRealtimeClient();
  const active = getActiveProfile();
  if (!client || !active.isCloudVerified) {
    return { ok: false, error: en ? 'Cloud session unavailable.' : 'Brak sesji w chmurze.' };
  }
  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session) {
      return { ok: false, error: en ? 'Please sign in again.' : 'Zaloguj się ponownie.' };
    }
    const { data, error } = await client.rpc('activate_prestige');
    if (error) {
      return { ok: false, error: translateAuthError(error.message, lang) };
    }
    if (!data) {
      return { ok: false, error: en ? 'Prestige activation failed.' : 'Nie udało się aktywować Prestiżu.' };
    }
    return {
      ok: true,
      profile: mergeCloudRowIntoLocalProfile(data as CloudProfileRow, active.email),
    };
  } catch (err) {
    return {
      ok: false,
      error: translateAuthError(err instanceof Error ? err.message : undefined, lang),
    };
  }
}

export async function syncMatchRewardToCloud(opts: {
  state: GameState;
  player: Player;
  won: boolean;
  score: number;
  xpEarned: number;
  mCoinsEarned: number;
  bpXpEarned: number;
  localProfile: UserAccountProfile;
}): Promise<UserAccountProfile | null> {
  const client = getSupabaseRealtimeClient();
  if (!client || !opts.localProfile.isCloudVerified) return null;
  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session) return null;

    const isPvp =
      opts.state.settings.mode === 'mp_fast' || opts.state.settings.mode === 'mp_long';
    const safeExtraState = {
      uiThemeId: opts.localProfile.uiThemeId,
      hqVariant: opts.localProfile.hqVariant,
      frameId: opts.localProfile.frameId,
      titleId: opts.localProfile.titleId,
      pinnedBadgeIds: opts.localProfile.pinnedBadgeIds,
      claimedPassLevels: opts.localProfile.claimedPassLevels,
      unlockedAchievements: opts.localProfile.unlockedAchievements,
      questState: opts.localProfile.questState,
      records: opts.localProfile.records,
      matchHistory: opts.localProfile.matchHistory.slice(0, 20),
    };

    const { data, error } = await client.rpc('record_match_reward', {
      p_match_id: opts.state.matchId ?? `m_${Date.now()}`,
      p_victory: opts.won,
      p_net_worth: Math.round(opts.player.netWorth),
      p_score: Math.round(opts.score),
      p_duration_seconds: Math.max(0, Math.round(opts.state.elapsedSeconds || opts.state.time.tick * 3)),
      p_mode: opts.state.settings.mode,
      p_is_pvp: isPvp,
      p_earned_coins: opts.mCoinsEarned,
      p_earned_xp: opts.xpEarned,
      p_earned_bp_xp: opts.bpXpEarned,
      p_extra_state: safeExtraState,
    });

    if (error || !data) return null;
    return mergeCloudRowIntoLocalProfile(data as CloudProfileRow, opts.localProfile.email);
  } catch {
    return null;
  }
}

export async function syncCosmeticPreferencesToCloud(
  profile: UserAccountProfile
): Promise<boolean> {
  const client = getSupabaseRealtimeClient();
  if (!client || !profile.isCloudVerified) return false;
  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session) return false;
    const { error } = await client.rpc('save_cosmetic_preferences', {
      p_profile_state: {
        uiThemeId: profile.uiThemeId,
        hqVariant: profile.hqVariant,
        frameId: profile.frameId,
        titleId: profile.titleId,
        pinnedBadgeIds: profile.pinnedBadgeIds,
        claimedPassLevels: profile.claimedPassLevels,
        unlockedAchievements: profile.unlockedAchievements,
        questState: profile.questState,
        records: profile.records,
        matchHistory: profile.matchHistory.slice(0, 20),
      },
    });
    return !error;
  } catch {
    return false;
  }
}

export interface SubmitReportPayload {
  category: 'bug' | 'player' | 'abuse' | 'balance' | 'other';
  description: string;
  targetName?: string;
  roomCode?: string;
  metadata?: Record<string, unknown>;
}

export async function submitPlayerOrBugReport(
  payload: SubmitReportPayload
): Promise<{ ok: boolean; message: string }> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const cleanDesc = payload.description.replace(/[<>]/g, '').trim();
  if (cleanDesc.length < 5) {
    return {
      ok: false,
      message: en
        ? 'Please describe the issue (at least 5 characters).'
        : 'Opisz zgłoszenie (minimum 5 znaków).',
    };
  }

  const client = getSupabaseRealtimeClient();
  const active = getActiveProfile();
  if (!client) {
    return {
      ok: false,
      message: en
        ? `Online reporting requires Supabase connection. You can email your report directly to ${CONTACT_EMAIL}.`
        : `Wysyłanie formularzem wymaga połączenia z serwerem Supabase. Możesz wysłać zgłoszenie bezpośrednio na ${CONTACT_EMAIL}.`,
    };
  }

  try {
    const { error } = await client.rpc('submit_report', {
      p_category: payload.category,
      p_description: cleanDesc.slice(0, 1500),
      p_reporter_name: active.nick || 'Player',
      p_target_name: payload.targetName?.trim() || null,
      p_room_code: payload.roomCode?.trim() || null,
      p_metadata: payload.metadata ?? {},
    });
    if (error) {
      return { ok: false, message: translateAuthError(error.message, lang) };
    }
    return {
      ok: true,
      message: en
        ? 'Thank you! Your report has been recorded.'
        : 'Dziękujemy! Zgłoszenie zostało zapisane.',
    };
  } catch (err) {
    return {
      ok: false,
      message: translateAuthError(err instanceof Error ? err.message : undefined, lang),
    };
  }
}

export async function startRanked1hRunCloud(
  weekKey: string
): Promise<{ ok: boolean; runId?: string; error?: string }> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const client = getSupabaseRealtimeClient();
  const active = getActiveProfile();
  if (!client || !active.isCloudVerified) {
    return {
      ok: false,
      error: en ? 'Sign in to register an official Ranked 1h run.' : 'Zaloguj się, aby zarejestrować oficjalny bieg Ligi 1h.',
    };
  }
  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session) {
      return { ok: false, error: en ? 'Sign in required.' : 'Wymagane logowanie.' };
    }
    const { data, error } = await client.rpc('start_ranked_1h_run', { p_week_key: weekKey });
    if (error || !data) {
      return { ok: false, error: translateAuthError(error?.message, lang) };
    }
    return { ok: true, runId: String(data) };
  } catch (err) {
    return {
      ok: false,
      error: translateAuthError(err instanceof Error ? err.message : undefined, lang),
    };
  }
}

export async function submitRanked1hScoreCloud(payload: {
  runId: string;
  companyName: string;
  netWorth: number;
  score: number;
  strategy: string;
  dateLabel: string;
}): Promise<{ ok: boolean; error?: string }> {
  const lang = getCurrentLanguage();
  const en = lang === 'en';
  const client = getSupabaseRealtimeClient();
  const active = getActiveProfile();
  if (!client || !active.isCloudVerified) {
    return {
      ok: false,
      error: en ? 'Cloud session required for official Ranked 1h score.' : 'Wymagana sesja w chmurze do oficjalnego zapisu Ligi 1h.',
    };
  }
  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session) {
      return { ok: false, error: en ? 'Sign in required.' : 'Wymagane logowanie.' };
    }
    const { error } = await client.rpc('submit_ranked_1h_score', {
      p_run_id: payload.runId,
      p_company_name: payload.companyName,
      p_net_worth: Math.round(payload.netWorth),
      p_score: Math.max(0, Math.round(payload.score)),
      p_strategy: payload.strategy,
      p_date_label: payload.dateLabel,
    });
    if (error) {
      return { ok: false, error: translateAuthError(error.message, lang) };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: translateAuthError(err instanceof Error ? err.message : undefined, lang),
    };
  }
}

registerCloudCosmeticSyncHandler(syncCosmeticPreferencesToCloud);

export type { PlayerCardProfile };
