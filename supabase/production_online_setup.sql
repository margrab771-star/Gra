-- ============================================================================
-- Market Dominion v1.4.1 - Production Online, Auth, Anti-Cheat, RLS & GDPR SQL
-- Run this script in Supabase SQL Editor (100% IDEMPOTENT / SAFE TO RE-RUN —
-- NEVER truncates leaderboard or wipes live player data!).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Text Moderation Helper (XSS, HTML, Cyrillic homoglyphs, repeat-collapse,
--    reserved impersonation & PL/EN profanity WITHOUT false positives on
--    legitimate Polish/English business names like "Koleje Bałtyckie",
--    "Moje Banki", "Twoje Badania", "Sklep i Zdrowie", "Solar System S.A.")
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_clean_player_text(p_text TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_raw TEXT;
  v_norm TEXT;
  v_collapsed TEXT;
  v_compact TEXT;
  v_word TEXT;
  v_glued TEXT;
BEGIN
  IF p_text IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Strip zero-width / invisible formatting chars
  v_raw := BTRIM(REGEXP_REPLACE(p_text, E'[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]', '', 'g'));
  IF CHAR_LENGTH(v_raw) < 2 OR CHAR_LENGTH(v_raw) > 48 THEN
    RETURN FALSE;
  END IF;

  -- Block HTML / script / XSS payloads
  IF v_raw ~* '(<script|</|javascript:|onerror=|onload=|[<>])' THEN
    RETURN FALSE;
  END IF;

  -- Normalize Polish diacritics, Cyrillic homoglyphs & leetspeak
  v_norm := LOWER(v_raw);
  v_norm := TRANSLATE(
    v_norm,
    'ąćęłńóśźżавсеёнкіїјмортсухѕѵшщ01!|34@5$78+',
    'acelnoszzabceehkiijmopcyxsvww0iil3aass7bt'
  );
  -- Second pass for remaining numeric leetspeak (0->o, 3->e, 7->t)
  v_norm := TRANSLATE(v_norm, '037', 'oet');
  -- Collapse consecutive duplicate letters (kurrrwa -> kurwa, niggerr -> niger, faggot -> fagot, asshole -> ashole)
  v_collapsed := REGEXP_REPLACE(v_norm, '([a-z])\1+', '\1', 'g');
  v_compact := REGEXP_REPLACE(v_collapsed, '[^a-z0-9]+', '', 'g');

  -- Reserved impersonation names ONLY as exact compact handle, admin_/mod_ prefix, or game brand
  -- (Allows legitimate companies like "Solar System S.A.", "Pomoc Drogowa", "Global Support")
  IF v_compact ~ '^(admin|administrator|moderator|mod|suport|pomoc|system|marketdominion|oficial|gamemaster|staf|devteam)$'
     OR v_collapsed ~ '(^|\s)(admin|administrator|moderator|mod|gamemaster)($|[^a-z0-9])'
     OR v_collapsed ~ 'market\s*dominion' THEN
    RETURN FALSE;
  END IF;

  -- Check each whitespace-separated word after removing internal obfuscation dots/dashes (sh.it / je.bac)
  -- WITHOUT gluing separate legitimate words across spaces (fixes "Koleje Bałtyckie", "Moje Banki", "Sklep i Zdrowie")
  FOREACH v_word IN ARRAY REGEXP_SPLIT_TO_ARRAY(v_collapsed, '\s+') LOOP
    v_glued := REGEXP_REPLACE(v_word, '[^a-z0-9]+', '', 'g');
    IF v_glued = '' OR v_glued IN (
      'scunthorpe', 'therapist', 'clas', 'clasic', 'pas', 'bas', 'aset', 'asets',
      'glas', 'gras', 'mas', 'asistant', 'asesment', 'pedals', 'pedalboard', 'merkur', 'merkurwest'
    ) THEN
      CONTINUE;
    END IF;

    -- Exact blocked words (normalized with repeat-collapse so nigger->niger, faggot->fagot, asshole->ashole, bullshit->bulshit)
    IF v_glued ~ '^(chuj|huj|chuja|chuje|chujek|chujnia|chujowy|hujowy|cipa|cipy|cipka|pizda|pizdy|pizdzie|pizde|kutas|kutasy|kutasa|jebak|jebac|jebe|jebany|jebana|jebane|zjeb|zjebany|wyjeb|wyjebane|przejebane|najebany|pojeb|pojebany|kurwa|kurva|kurwy|kurwe|kurwo|kurwiszcze|kurwisko|skurwiel|skurwysyn|skurwysynu|pierdol|pierdole|pierdolic|pierdolony|pierdolona|wpierdol|odpierdol|zapierdol|spierdalaj|wypierdalaj|dziwka|dziwki|dziwko|szmata|szmato|suka|suko|pedal|pedale|pedaly|ciota|cioto|cwel|cwele|debil|idiota|fuck|fucker|fucking|fack|fvck|fuk|phuck|motherfucker|shit|bulshit|bitch|bitches|cunt|cunts|ashole|dickhead|cocksucker|whore|slut|bastard|niger|nigers|niga|fagot|fag|retard|retarded|kike|spic|nazi|hitler|swastika)$' THEN
      RETURN FALSE;
    END IF;

    -- Unambiguous strong stems checked ONLY within a single word token
    IF v_glued ~ '(kurw|kurv|skurw|pierdol|spierdal|wypierdal|chuj|pizd|kutas|motherfuck|cocksuck|fuck|fack|fvck|niger|niga|fagot|ashole|bulshit|hitler)' THEN
      RETURN FALSE;
    END IF;
  END LOOP;

  -- Catch intentional single-character spaced evasion like "k u r w a", "f u c k", "n i g g e r"
  IF v_collapsed ~ '(^|\s)([a-z0-9]\s+){2,}[a-z0-9](\s|$)' THEN
    IF v_compact ~ '(kurw|kurv|chuj|pizd|kutas|pierdol|jebac|fuck|shit|bitch|cunt|niger|niga|fagot|ashole|bulshit|hitler)' THEN
      RETURN FALSE;
    END IF;
  END IF;

  RETURN TRUE;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. User Profiles Table (strictly linked to auth.users, zero direct client updates)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  nickname TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT 'Dominion Capital S.A.',
  avatar TEXT NOT NULL DEFAULT '👔',
  xp INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  level INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1 AND level <= 100),
  coins_m INTEGER NOT NULL DEFAULT 0 CHECK (coins_m >= 0),
  battle_pass_xp INTEGER NOT NULL DEFAULT 0 CHECK (battle_pass_xp >= 0),
  prestige_level INTEGER NOT NULL DEFAULT 0 CHECK (prestige_level >= 0),
  pvp_matches INTEGER NOT NULL DEFAULT 0 CHECK (pvp_matches >= 0),
  pvp_wins INTEGER NOT NULL DEFAULT 0 CHECK (pvp_wins >= 0),
  is_pro BOOLEAN NOT NULL DEFAULT FALSE,
  unlocked_items JSONB NOT NULL DEFAULT '["hq_classic","theme_fintech","frame_slate","title_startup"]'::jsonb,
  profile_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_identity_change_at TIMESTAMPTZ,
  last_reward_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS company_name TEXT NOT NULL DEFAULT 'Dominion Capital S.A.';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar TEXT NOT NULL DEFAULT '👔';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS xp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS level INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS coins_m INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS battle_pass_xp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS prestige_level INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS pvp_matches INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS pvp_wins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_pro BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS unlocked_items JSONB NOT NULL DEFAULT '["hq_classic","theme_fintech","frame_slate","title_startup"]'::jsonb;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS profile_state JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_identity_change_at TIMESTAMPTZ;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_reward_at TIMESTAMPTZ;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS profiles_nickname_lower_uidx ON public.profiles (LOWER(nickname));

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_no_direct_insert" ON public.profiles;
DROP POLICY IF EXISTS "profiles_no_direct_update" ON public.profiles;
DROP POLICY IF EXISTS "profiles_no_direct_delete" ON public.profiles;
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon, authenticated;
GRANT SELECT ON public.profiles TO authenticated;

-- Helper: Compute level from XP matching v1.5 rebalanced frontend curve (~107k XP to Lvl 100)
CREATE OR REPLACE FUNCTION public.compute_account_level(p_xp INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_lvl INTEGER := 1;
  v_rem INTEGER := GREATEST(0, COALESCE(p_xp, 0));
  v_req INTEGER;
BEGIN
  WHILE v_lvl < 100 LOOP
    v_req := ROUND(120 + (v_lvl - 1) * 16 + POWER(v_lvl - 1, 1.2) * 1.6)::INTEGER;
    EXIT WHEN v_req <= 0 OR v_rem < v_req;
    v_rem := v_rem - v_req;
    v_lvl := v_lvl + 1;
  END LOOP;
  RETURN v_lvl;
END;
$$;

-- Helper: Sanitize client-submitted profile_state (strict key whitelist + cosmetic ownership check)
CREATE OR REPLACE FUNCTION public.sanitize_profile_state(
  p_input JSONB,
  p_unlocked_items JSONB,
  p_existing_state JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_src JSONB := CASE WHEN p_input IS NOT NULL AND jsonb_typeof(p_input) = 'object' THEN p_input ELSE '{}'::jsonb END;
  v_old JSONB := CASE WHEN p_existing_state IS NOT NULL AND jsonb_typeof(p_existing_state) = 'object' THEN p_existing_state ELSE '{}'::jsonb END;
  v_unlocked JSONB := COALESCE(p_unlocked_items, '[]'::jsonb);
  v_out JSONB := '{}'::jsonb;
  v_theme TEXT;
  v_hq TEXT;
  v_hq_unlock TEXT;
  v_frame TEXT;
  v_title TEXT;
  v_matches_won INTEGER;
BEGIN
  -- Always preserve server-controlled claimedPassLevels from existing state (modified only via claim_battle_pass_reward RPC)
  IF v_old ? 'claimedPassLevels' THEN
    v_out := v_out || jsonb_build_object('claimedPassLevels', v_old->'claimedPassLevels');
  END IF;

  -- Validate uiThemeId against owned unlocks
  v_theme := COALESCE(v_src->>'uiThemeId', v_old->>'uiThemeId', 'theme_fintech');
  IF v_theme = 'theme_fintech' OR v_unlocked ? v_theme THEN
    v_out := v_out || jsonb_build_object('uiThemeId', v_theme);
  ELSE
    v_out := v_out || jsonb_build_object('uiThemeId', COALESCE(v_old->>'uiThemeId', 'theme_fintech'));
  END IF;

  -- Validate hqVariant against owned unlocks
  v_hq := COALESCE(v_src->>'hqVariant', v_old->>'hqVariant', 'classic');
  v_hq_unlock := CASE v_hq
    WHEN 'golden' THEN 'hq_golden'
    WHEN 'eco_dome' THEN 'hq_eco_dome'
    WHEN 'cyber_citadel' THEN 'hq_cyber_citadel'
    WHEN 'monolith_obsidian' THEN 'hq_monolith'
    WHEN 'platinum_spire' THEN 'hq_platinum'
    ELSE 'hq_classic'
  END;
  IF v_hq = 'classic' OR v_unlocked ? v_hq_unlock THEN
    v_out := v_out || jsonb_build_object('hqVariant', v_hq);
  ELSE
    v_out := v_out || jsonb_build_object('hqVariant', COALESCE(v_old->>'hqVariant', 'classic'));
  END IF;

  -- Validate frameId against owned unlocks
  v_frame := COALESCE(v_src->>'frameId', v_old->>'frameId', 'frame_slate');
  IF v_frame IN ('frame_slate', 'frame_none') OR v_unlocked ? v_frame THEN
    v_out := v_out || jsonb_build_object('frameId', v_frame);
  ELSE
    v_out := v_out || jsonb_build_object('frameId', COALESCE(v_old->>'frameId', 'frame_slate'));
  END IF;

  -- Validate titleId against owned unlocks
  v_title := COALESCE(v_src->>'titleId', v_old->>'titleId', 'title_startup');
  IF v_title = 'title_startup' OR v_unlocked ? v_title THEN
    v_out := v_out || jsonb_build_object('titleId', v_title);
  ELSE
    v_out := v_out || jsonb_build_object('titleId', COALESCE(v_old->>'titleId', 'title_startup'));
  END IF;

  -- Safe UI/meta fields (explicitly EXCLUDES unlockedCosmetics, coins_m, mCoins, isPro, xp, level!)
  IF v_src ? 'pinnedBadgeIds' AND jsonb_typeof(v_src->'pinnedBadgeIds') = 'array' THEN
    v_out := v_out || jsonb_build_object('pinnedBadgeIds', v_src->'pinnedBadgeIds');
  ELSIF v_old ? 'pinnedBadgeIds' THEN
    v_out := v_out || jsonb_build_object('pinnedBadgeIds', v_old->'pinnedBadgeIds');
  END IF;

  IF v_src ? 'unlockedAchievements' AND jsonb_typeof(v_src->'unlockedAchievements') = 'array' THEN
    v_out := v_out || jsonb_build_object('unlockedAchievements', v_src->'unlockedAchievements');
  ELSIF v_old ? 'unlockedAchievements' THEN
    v_out := v_out || jsonb_build_object('unlockedAchievements', v_old->'unlockedAchievements');
  END IF;

  IF v_src ? 'questState' AND jsonb_typeof(v_src->'questState') = 'object' THEN
    v_out := v_out || jsonb_build_object('questState', v_src->'questState');
  ELSIF v_old ? 'questState' THEN
    v_out := v_out || jsonb_build_object('questState', v_old->'questState');
  END IF;

  IF v_src ? 'records' AND jsonb_typeof(v_src->'records') = 'object' THEN
    -- Ensure matchesWon is always a safe non-negative integer
    v_matches_won := CASE
      WHEN (v_src->'records'->>'matchesWon') ~ '^[0-9]{1,6}$' THEN (v_src->'records'->>'matchesWon')::INTEGER
      ELSE 0
    END;
    v_out := v_out || jsonb_build_object(
      'records',
      (v_src->'records') || jsonb_build_object('matchesWon', v_matches_won)
    );
  ELSIF v_old ? 'records' THEN
    v_out := v_out || jsonb_build_object('records', v_old->'records');
  END IF;

  IF v_src ? 'matchHistory' AND jsonb_typeof(v_src->'matchHistory') = 'array' THEN
    v_out := v_out || jsonb_build_object('matchHistory', v_src->'matchHistory');
  ELSIF v_old ? 'matchHistory' THEN
    v_out := v_out || jsonb_build_object('matchHistory', v_old->'matchHistory');
  END IF;

  RETURN v_out;
END;
$$;

-- Trigger on auth.users creation: provision clean profile row automatically
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw_nick TEXT;
  v_raw_company TEXT;
  v_avatar TEXT;
  v_fallback_nick TEXT;
BEGIN
  v_raw_nick := COALESCE(NULLIF(BTRIM(NEW.raw_user_meta_data->>'nickname'), ''), 'CEO_' || SUBSTRING(NEW.id::text, 1, 6));
  v_raw_company := COALESCE(NULLIF(BTRIM(NEW.raw_user_meta_data->>'company_name'), ''), 'Dominion Capital S.A.');
  v_avatar := LEFT(COALESCE(NULLIF(BTRIM(NEW.raw_user_meta_data->>'avatar'), ''), '👔'), 8);

  IF NOT public.is_clean_player_text(v_raw_nick) THEN
    v_raw_nick := 'CEO_' || SUBSTRING(NEW.id::text, 1, 6);
  END IF;
  IF NOT public.is_clean_player_text(v_raw_company) THEN
    v_raw_company := 'Dominion Capital S.A.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE LOWER(nickname) = LOWER(v_raw_nick)) THEN
    v_fallback_nick := LEFT(v_raw_nick, 17) || '_' || SUBSTRING(NEW.id::text, 1, 4);
  ELSE
    v_fallback_nick := v_raw_nick;
  END IF;

  INSERT INTO public.profiles (id, nickname, company_name, avatar)
  VALUES (NEW.id, v_fallback_nick, v_raw_company, v_avatar)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- ----------------------------------------------------------------------------
-- 3. Shop Catalog & Season 1 Battle Pass Server Authority Tables
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shop_catalog_prices (
  item_id TEXT PRIMARY KEY,
  price_m INTEGER NOT NULL CHECK (price_m > 0),
  unlocks JSONB NOT NULL,
  is_pro_only BOOLEAN NOT NULL DEFAULT FALSE
);

-- v1.5 Open Beta: all game scenarios are FREE from minute 1 (Shop = cosmetics + Archetypes only)
DELETE FROM public.shop_catalog_prices
WHERE item_id IN ('shop_scen_fallen_giant', 'shop_scen_green_transition', 'shop_scen_cold_war');

INSERT INTO public.shop_catalog_prices (item_id, price_m, unlocks, is_pro_only) VALUES
  ('shop_arch_investment_fund', 300, '["arch_investment_fund"]'::jsonb, FALSE),
  ('shop_arch_tech_incubator', 350, '["arch_tech_incubator"]'::jsonb, FALSE),
  ('shop_arch_logistics_cartel', 400, '["arch_logistics_cartel"]'::jsonb, FALSE),
  ('shop_arch_eco_innovator', 450, '["arch_eco_innovator"]'::jsonb, FALSE),
  ('shop_theme_gold', 420, '["theme_gold"]'::jsonb, FALSE),
  ('shop_theme_emerald', 420, '["theme_emerald"]'::jsonb, FALSE),
  ('shop_theme_crimson', 480, '["theme_crimson"]'::jsonb, FALSE),
  ('shop_hq_golden', 500, '["hq_golden"]'::jsonb, FALSE),
  ('shop_hq_eco_dome', 500, '["hq_eco_dome"]'::jsonb, FALSE),
  ('shop_hq_cyber_citadel', 650, '["hq_cyber_citadel"]'::jsonb, FALSE),
  ('shop_hq_monolith', 700, '["hq_monolith"]'::jsonb, FALSE),
  ('shop_frame_neon', 280, '["frame_neon_pulse"]'::jsonb, FALSE),
  ('shop_frame_gold_aura', 380, '["frame_golden_aura"]'::jsonb, FALSE),
  ('shop_frame_crimson_matrix', 380, '["frame_crimson_matrix"]'::jsonb, FALSE),
  ('shop_mon_fountain', 320, '["mon_fountain"]'::jsonb, FALSE),
  ('shop_mon_obelisk', 420, '["mon_obelisk"]'::jsonb, FALSE),
  ('shop_mon_helipad', 520, '["mon_helipad"]'::jsonb, FALSE),
  ('shop_mon_founder', 680, '["mon_founder"]'::jsonb, FALSE)
ON CONFLICT (item_id) DO UPDATE SET
  price_m = EXCLUDED.price_m,
  unlocks = EXCLUDED.unlocks;

ALTER TABLE public.shop_catalog_prices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "shop_catalog_read_all" ON public.shop_catalog_prices;
CREATE POLICY "shop_catalog_read_all" ON public.shop_catalog_prices FOR SELECT TO anon, authenticated USING (TRUE);

CREATE TABLE IF NOT EXISTS public.battle_pass_rewards (
  level INTEGER PRIMARY KEY CHECK (level BETWEEN 1 AND 30),
  m_coins_bonus INTEGER NOT NULL DEFAULT 0 CHECK (m_coins_bonus >= 0),
  unlocks JSONB NOT NULL DEFAULT '[]'::jsonb
);

INSERT INTO public.battle_pass_rewards (level, m_coins_bonus, unlocks) VALUES
  (1, 60, '[]'::jsonb),
  (2, 70, '[]'::jsonb),
  (3, 80, '[]'::jsonb),
  (4, 25, '["frame_emerald"]'::jsonb),
  (5, 0, '["mon_fountain"]'::jsonb),
  (6, 90, '[]'::jsonb),
  (7, 100, '[]'::jsonb),
  (8, 40, '["title_high_stakes"]'::jsonb),
  (9, 105, '[]'::jsonb),
  (10, 50, '["mon_obelisk"]'::jsonb),
  (11, 110, '[]'::jsonb),
  (12, 0, '["hq_golden"]'::jsonb),
  (13, 120, '[]'::jsonb),
  (14, 0, '["hq_monolith"]'::jsonb),
  (15, 50, '["theme_emerald"]'::jsonb),
  (16, 125, '[]'::jsonb),
  (17, 0, '["frame_neon_pulse"]'::jsonb),
  (18, 60, '["title_bp_tycoon"]'::jsonb),
  (19, 130, '[]'::jsonb),
  (20, 90, '["mon_helipad"]'::jsonb),
  (21, 140, '[]'::jsonb),
  (22, 0, '["theme_crimson"]'::jsonb),
  (23, 150, '[]'::jsonb),
  (24, 0, '["hq_cyber_citadel"]'::jsonb),
  (25, 75, '["theme_gold"]'::jsonb),
  (26, 0, '["frame_golden_aura"]'::jsonb),
  (27, 175, '[]'::jsonb),
  (28, 0, '["hq_platinum"]'::jsonb),
  (29, 210, '[]'::jsonb),
  (30, 300, '["bp_s1_dominion_spire"]'::jsonb)
ON CONFLICT (level) DO UPDATE SET
  m_coins_bonus = EXCLUDED.m_coins_bonus,
  unlocks = EXCLUDED.unlocks;

ALTER TABLE public.battle_pass_rewards ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "battle_pass_rewards_read_all" ON public.battle_pass_rewards;
CREATE POLICY "battle_pass_rewards_read_all" ON public.battle_pass_rewards FOR SELECT TO anon, authenticated USING (TRUE);

-- ----------------------------------------------------------------------------
-- 4. Replay Protection Ledger for Match Rewards
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.claimed_match_rewards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL,
  earned_coins INTEGER NOT NULL,
  earned_xp INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, match_id)
);
CREATE INDEX IF NOT EXISTS claimed_match_rewards_user_created_idx ON public.claimed_match_rewards (user_id, created_at DESC);
ALTER TABLE public.claimed_match_rewards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.claimed_match_rewards FROM anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. SECURITY DEFINER RPCs for Profiles, Rewards, Shop, Battle Pass, Prestige & GDPR
-- ----------------------------------------------------------------------------

-- 5A. Update nickname & company name (cooldown 5 minutes + uniqueness + profanity filter)
CREATE OR REPLACE FUNCTION public.update_player_identity(
  p_nickname TEXT,
  p_company_name TEXT,
  p_avatar TEXT DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_prof public.profiles;
  v_nick TEXT := BTRIM(COALESCE(p_nickname, ''));
  v_comp TEXT := BTRIM(COALESCE(p_company_name, ''));
  v_changing_names BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  IF CHAR_LENGTH(v_nick) < 2 OR CHAR_LENGTH(v_nick) > 24 THEN
    RAISE EXCEPTION 'INVALID_NICKNAME_LENGTH';
  END IF;
  IF CHAR_LENGTH(v_comp) < 2 OR CHAR_LENGTH(v_comp) > 36 THEN
    RAISE EXCEPTION 'INVALID_COMPANY_LENGTH';
  END IF;
  IF NOT public.is_clean_player_text(v_nick) OR NOT public.is_clean_player_text(v_comp) THEN
    RAISE EXCEPTION 'PROFANITY_OR_RESERVED';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  v_changing_names := (LOWER(v_prof.nickname) <> LOWER(v_nick)) OR (v_prof.company_name <> v_comp);
  IF v_changing_names AND v_prof.last_identity_change_at IS NOT NULL
     AND v_prof.last_identity_change_at > NOW() - INTERVAL '5 minutes' THEN
    RAISE EXCEPTION 'IDENTITY_COOLDOWN';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id <> v_uid AND LOWER(nickname) = LOWER(v_nick)
  ) THEN
    RAISE EXCEPTION 'NICKNAME_TAKEN';
  END IF;

  UPDATE public.profiles
  SET nickname = v_nick,
      company_name = v_comp,
      avatar = LEFT(COALESCE(NULLIF(BTRIM(p_avatar), ''), avatar), 8),
      last_identity_change_at = CASE WHEN v_changing_names THEN NOW() ELSE last_identity_change_at END,
      updated_at = NOW()
  WHERE id = v_uid
  RETURNING * INTO v_prof;

  RETURN v_prof;
END;
$$;

-- 5B. Record Match Rewards (Anti-Cheat: replay protection, 2-min cooldown, duration check & server caps)
CREATE OR REPLACE FUNCTION public.record_match_reward(
  p_match_id TEXT,
  p_victory BOOLEAN,
  p_net_worth NUMERIC,
  p_score INTEGER,
  p_duration_seconds INTEGER,
  p_mode TEXT,
  p_is_pvp BOOLEAN,
  p_earned_coins INTEGER,
  p_earned_xp INTEGER,
  p_earned_bp_xp INTEGER,
  p_extra_state JSONB DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_prof public.profiles;
  v_coins INTEGER;
  v_xp INTEGER;
  v_bp INTEGER;
  v_new_xp INTEGER;
  v_new_lvl INTEGER;
  v_clean_state JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;
  IF p_match_id IS NULL OR CHAR_LENGTH(BTRIM(p_match_id)) < 3 THEN
    RAISE EXCEPTION 'INVALID_MATCH_ID';
  END IF;
  IF COALESCE(p_duration_seconds, 0) < 30 THEN
    RAISE EXCEPTION 'MATCH_TOO_SHORT';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  -- Cooldown 2 minuty między odbiorami nagród za mecze (blokuje farmienie w pętli F12)
  IF v_prof.last_reward_at IS NOT NULL AND v_prof.last_reward_at > NOW() - INTERVAL '2 minutes' THEN
    RAISE EXCEPTION 'REWARD_COOLDOWN';
  END IF;

  -- Server-side hard reward caps per match
  v_coins := LEAST(450, GREATEST(0, COALESCE(p_earned_coins, 0)));
  v_xp := LEAST(3000, GREATEST(0, COALESCE(p_earned_xp, 0)));
  v_bp := LEAST(1800, GREATEST(0, COALESCE(p_earned_bp_xp, 0)));

  -- Prevent duplicate claims for the same match
  INSERT INTO public.claimed_match_rewards (user_id, match_id, earned_coins, earned_xp)
  VALUES (v_uid, BTRIM(p_match_id), v_coins, v_xp);

  v_new_xp := v_prof.xp + v_xp;
  v_new_lvl := public.compute_account_level(v_new_xp);
  v_clean_state := CASE
    WHEN p_extra_state IS NOT NULL THEN public.sanitize_profile_state(p_extra_state, v_prof.unlocked_items, v_prof.profile_state)
    ELSE v_prof.profile_state
  END;

  UPDATE public.profiles
  SET coins_m = coins_m + v_coins,
      xp = v_new_xp,
      level = v_new_lvl,
      battle_pass_xp = battle_pass_xp + v_bp,
      pvp_matches = pvp_matches + CASE WHEN p_is_pvp THEN 1 ELSE 0 END,
      pvp_wins = pvp_wins + CASE WHEN p_is_pvp AND p_victory THEN 1 ELSE 0 END,
      profile_state = v_clean_state,
      last_reward_at = NOW(),
      updated_at = NOW()
  WHERE id = v_uid
  RETURNING * INTO v_prof;

  RETURN v_prof;
END;
$$;

-- 5C. Purchase Shop Item (Server validates catalog price, Pro status and balance atomically)
CREATE OR REPLACE FUNCTION public.purchase_shop_item(p_item_id TEXT)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_cat public.shop_catalog_prices;
  v_prof public.profiles;
  v_merged JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT * INTO v_cat FROM public.shop_catalog_prices WHERE item_id = p_item_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNKNOWN_SHOP_ITEM';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  IF v_cat.is_pro_only AND NOT v_prof.is_pro THEN
    RAISE EXCEPTION 'PRO_REQUIRED';
  END IF;

  IF v_prof.unlocked_items @> v_cat.unlocks THEN
    RAISE EXCEPTION 'ALREADY_OWNED';
  END IF;

  IF v_prof.coins_m < v_cat.price_m THEN
    RAISE EXCEPTION 'INSUFFICIENT_COINS';
  END IF;

  SELECT COALESCE(jsonb_agg(DISTINCT elem), '[]'::jsonb)
  INTO v_merged
  FROM (
    SELECT jsonb_array_elements(v_prof.unlocked_items) AS elem
    UNION
    SELECT jsonb_array_elements(v_cat.unlocks) AS elem
  ) s;

  UPDATE public.profiles
  SET coins_m = coins_m - v_cat.price_m,
      unlocked_items = v_merged,
      updated_at = NOW()
  WHERE id = v_uid
  RETURNING * INTO v_prof;

  RETURN v_prof;
END;
$$;

-- 5D. Save safe cosmetic selections ONLY (whitelisted & verified against unlocked_items — blocks 0-M unlock exploit!)
CREATE OR REPLACE FUNCTION public.save_cosmetic_preferences(p_profile_state JSONB)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_prof public.profiles;
  v_clean JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;
  IF p_profile_state IS NOT NULL AND OCTET_LENGTH(p_profile_state::text) > 32768 THEN
    RAISE EXCEPTION 'PROFILE_STATE_TOO_LARGE';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  v_clean := public.sanitize_profile_state(p_profile_state, v_prof.unlocked_items, v_prof.profile_state);

  UPDATE public.profiles
  SET profile_state = v_clean,
      updated_at = NOW()
  WHERE id = v_uid
  RETURNING * INTO v_prof;

  RETURN v_prof;
END;
$$;

-- 5E. Claim Season 1 Battle Pass Reward (Cloud-persistent, atomic & server-verified!)
CREATE OR REPLACE FUNCTION public.claim_battle_pass_reward(p_level INTEGER)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_prof public.profiles;
  v_tier public.battle_pass_rewards;
  v_claimed JSONB;
  v_merged_unlocks JSONB;
  v_next_state JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT * INTO v_tier FROM public.battle_pass_rewards WHERE level = p_level;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_PASS_LEVEL';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  IF FLOOR(v_prof.battle_pass_xp / 250.0)::INTEGER < p_level THEN
    RAISE EXCEPTION 'PASS_LEVEL_NOT_REACHED';
  END IF;

  v_claimed := COALESCE(v_prof.profile_state->'claimedPassLevels', '[]'::jsonb);
  IF v_claimed @> to_jsonb(p_level) THEN
    RAISE EXCEPTION 'ALREADY_CLAIMED';
  END IF;

  SELECT COALESCE(jsonb_agg(DISTINCT elem), '[]'::jsonb)
  INTO v_merged_unlocks
  FROM (
    SELECT jsonb_array_elements(v_prof.unlocked_items) AS elem
    UNION
    SELECT jsonb_array_elements(v_tier.unlocks) AS elem
  ) s;

  v_next_state := COALESCE(v_prof.profile_state, '{}'::jsonb) ||
    jsonb_build_object('claimedPassLevels', v_claimed || to_jsonb(p_level));

  UPDATE public.profiles
  SET coins_m = coins_m + v_tier.m_coins_bonus,
      unlocked_items = v_merged_unlocks,
      profile_state = v_next_state,
      updated_at = NOW()
  WHERE id = v_uid
  RETURNING * INTO v_prof;

  RETURN v_prof;
END;
$$;

-- 5F. Activate Prestige (Server-authoritative level 100 reset + +250 M)
CREATE OR REPLACE FUNCTION public.activate_prestige()
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_prof public.profiles;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  IF v_prof.level < 100 THEN
    RAISE EXCEPTION 'PRESTIGE_LEVEL_REQUIRED';
  END IF;

  UPDATE public.profiles
  SET xp = 0,
      level = 1,
      prestige_level = prestige_level + 1,
      coins_m = coins_m + 250,
      updated_at = NOW()
  WHERE id = v_uid
  RETURNING * INTO v_prof;

  RETURN v_prof;
END;
$$;

-- 5G. Delete Account (GDPR hard delete + full anonymization of reports PII)
CREATE OR REPLACE FUNCTION public.delete_my_account()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  DELETE FROM public.leaderboard WHERE user_id = v_uid;
  DELETE FROM public.claimed_match_rewards WHERE user_id = v_uid;
  DELETE FROM public.ranked_runs WHERE user_id = v_uid;
  UPDATE public.reports
  SET reporter_user_id = NULL,
      reporter_name = 'Deleted User',
      metadata = '{}'::jsonb
  WHERE reporter_user_id = v_uid;
  DELETE FROM public.profiles WHERE id = v_uid;
  DELETE FROM auth.users WHERE id = v_uid;
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_player_identity(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_match_reward(TEXT, BOOLEAN, NUMERIC, INTEGER, INTEGER, TEXT, BOOLEAN, INTEGER, INTEGER, INTEGER, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_shop_item(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_cosmetic_preferences(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_battle_pass_reward(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.activate_prestige() TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated;

-- Safe public read-only ranking projection (regex-guarded cast prevents JSONB Global DoS!)
CREATE OR REPLACE VIEW public.public_profile_rankings AS
SELECT
  id,
  nickname,
  avatar,
  level,
  prestige_level,
  coins_m,
  pvp_matches,
  pvp_wins,
  CASE
    WHEN (profile_state->'records'->>'matchesWon') ~ '^[0-9]{1,6}$'
    THEN (profile_state->'records'->>'matchesWon')::INTEGER
    ELSE 0
  END AS matches_won
FROM public.profiles
ORDER BY coins_m DESC, level DESC
LIMIT 100;

GRANT SELECT ON public.public_profile_rankings TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. Leaderboard Hardening & Rate-Limited Authenticated Submission RPC
--    (IDEMPOTENT: NO TRUNCATE TABLE — preserves existing production scores!)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leaderboard (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  player_name TEXT NOT NULL,
  company_name TEXT NOT NULL,
  net_worth NUMERIC NOT NULL DEFAULT 0,
  strategy TEXT NOT NULL DEFAULT '',
  score INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'endless',
  scenario_id TEXT NOT NULL DEFAULT 'sandbox',
  date_label TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.leaderboard ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.leaderboard ADD COLUMN IF NOT EXISTS scenario_id TEXT NOT NULL DEFAULT 'sandbox';
ALTER TABLE public.leaderboard ADD COLUMN IF NOT EXISTS date_label TEXT NOT NULL DEFAULT '';
ALTER TABLE public.leaderboard ADD COLUMN IF NOT EXISTS week_key TEXT NOT NULL DEFAULT '';
ALTER TABLE public.leaderboard ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS leaderboard_score_desc_idx ON public.leaderboard (score DESC);
CREATE INDEX IF NOT EXISTS leaderboard_net_worth_desc_idx ON public.leaderboard (net_worth DESC);
CREATE INDEX IF NOT EXISTS leaderboard_user_id_idx ON public.leaderboard (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS leaderboard_ranked_1h_idx ON public.leaderboard (mode, week_key, net_worth DESC);

ALTER TABLE public.leaderboard ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "leaderboard_read_all" ON public.leaderboard;
CREATE POLICY "leaderboard_read_all"
  ON public.leaderboard FOR SELECT
  TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "leaderboard_insert_all" ON public.leaderboard;
DROP POLICY IF EXISTS "leaderboard_insert_auth" ON public.leaderboard;
REVOKE INSERT, UPDATE, DELETE ON public.leaderboard FROM anon, authenticated;
GRANT SELECT ON public.leaderboard TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_leaderboard_score(
  p_company_name TEXT,
  p_net_worth NUMERIC,
  p_strategy TEXT,
  p_score INTEGER,
  p_mode TEXT,
  p_scenario_id TEXT,
  p_date_label TEXT
)
RETURNS public.leaderboard
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_prof public.profiles;
  v_comp TEXT := BTRIM(COALESCE(p_company_name, ''));
  v_strat TEXT := LEFT(BTRIM(COALESCE(p_strategy, 'Konglomerat')), 48);
  v_row public.leaderboard;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  -- Rate limit: 1 leaderboard submission per 2 minutes per user
  IF EXISTS (
    SELECT 1 FROM public.leaderboard
    WHERE user_id = v_uid AND created_at > NOW() - INTERVAL '2 minutes'
  ) THEN
    RAISE EXCEPTION 'LEADERBOARD_COOLDOWN';
  END IF;

  IF v_comp = '' THEN
    v_comp := v_prof.company_name;
  END IF;
  IF NOT public.is_clean_player_text(v_comp) THEN
    RAISE EXCEPTION 'PROFANITY_OR_RESERVED';
  END IF;
  IF v_strat <> '' AND NOT public.is_clean_player_text(v_strat) THEN
    v_strat := 'Konglomerat';
  END IF;

  IF COALESCE(p_mode, '') = 'ranked_1h_autarky' THEN
    RAISE EXCEPTION 'USE_RANKED_1H_RPC';
  END IF;

  -- Plausibility bounds against blatant client-side score tampering
  IF COALESCE(p_score, 0) < 0 OR COALESCE(p_score, 0) > 10000000 THEN
    RAISE EXCEPTION 'SCORE_OUT_OF_RANGE';
  END IF;
  IF COALESCE(p_net_worth, 0) < -1000000000 OR COALESCE(p_net_worth, 0) > 500000000000 THEN
    RAISE EXCEPTION 'NET_WORTH_OUT_OF_RANGE';
  END IF;

  INSERT INTO public.leaderboard (
    user_id, player_name, company_name, net_worth, strategy, score, mode, scenario_id, date_label
  )
  VALUES (
    v_uid,
    v_prof.nickname,
    v_comp,
    ROUND(p_net_worth),
    v_strat,
    p_score,
    LEFT(COALESCE(p_mode, 'endless'), 24),
    LEFT(COALESCE(p_scenario_id, 'sandbox'), 32),
    LEFT(COALESCE(p_date_label, ''), 32)
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_leaderboard_score(TEXT, NUMERIC, TEXT, INTEGER, TEXT, TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6B. Ranked 1h Hardcore League (Autarky 1x) — Server Wall-Clock Verified Runs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ranked_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  week_key TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'submitted', 'abandoned'))
);

CREATE INDEX IF NOT EXISTS ranked_runs_user_status_idx ON public.ranked_runs (user_id, status, started_at DESC);
CREATE INDEX IF NOT EXISTS ranked_runs_week_idx ON public.ranked_runs (week_key, started_at DESC);

ALTER TABLE public.ranked_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ranked_runs_select_own" ON public.ranked_runs;
CREATE POLICY "ranked_runs_select_own"
  ON public.ranked_runs FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE INSERT, UPDATE, DELETE ON public.ranked_runs FROM anon, authenticated;
GRANT SELECT ON public.ranked_runs TO authenticated;

CREATE OR REPLACE FUNCTION public.start_ranked_1h_run(p_week_key TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_week TEXT := UPPER(BTRIM(COALESCE(p_week_key, '')));
  v_run_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;
  IF v_week !~ '^LIGA-[0-9]{4}-W[0-9]{2}$' THEN
    RAISE EXCEPTION 'INVALID_WEEK_KEY';
  END IF;

  -- Anti-spam: max 1 ranked run start per 30 seconds
  IF EXISTS (
    SELECT 1 FROM public.ranked_runs
    WHERE user_id = v_uid AND started_at > NOW() - INTERVAL '30 seconds'
  ) THEN
    RAISE EXCEPTION 'RANKED_START_COOLDOWN';
  END IF;

  -- Abandon previous unfinished runs for this player
  UPDATE public.ranked_runs
  SET status = 'abandoned', finished_at = NOW()
  WHERE user_id = v_uid AND status = 'active';

  INSERT INTO public.ranked_runs (user_id, week_key, started_at, status)
  VALUES (v_uid, v_week, NOW(), 'active')
  RETURNING id INTO v_run_id;

  RETURN v_run_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_ranked_1h_score(
  p_run_id UUID,
  p_company_name TEXT,
  p_net_worth NUMERIC,
  p_score INTEGER,
  p_strategy TEXT,
  p_date_label TEXT
)
RETURNS public.leaderboard
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_prof public.profiles;
  v_run public.ranked_runs;
  v_comp TEXT := BTRIM(COALESCE(p_company_name, ''));
  v_strat TEXT := LEFT(BTRIM(COALESCE(p_strategy, 'Autarkia 1x')), 48);
  v_row public.leaderboard;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;
  IF p_run_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_RUN_ID';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  SELECT * INTO v_run FROM public.ranked_runs WHERE id = p_run_id FOR UPDATE;
  IF NOT FOUND OR v_run.user_id <> v_uid THEN
    RAISE EXCEPTION 'RANKED_RUN_NOT_FOUND';
  END IF;
  IF v_run.status <> 'active' THEN
    RAISE EXCEPTION 'RANKED_RUN_ALREADY_USED';
  END IF;

  -- Server wall-clock anti-cheat: at least 58 real minutes must have elapsed since start_ranked_1h_run
  IF NOW() < v_run.started_at + INTERVAL '58 minutes' THEN
    RAISE EXCEPTION 'RANKED_RUN_TOO_EARLY';
  END IF;

  IF v_comp = '' THEN
    v_comp := v_prof.company_name;
  END IF;
  IF NOT public.is_clean_player_text(v_comp) THEN
    RAISE EXCEPTION 'PROFANITY_OR_RESERVED';
  END IF;
  IF v_strat <> '' AND NOT public.is_clean_player_text(v_strat) THEN
    v_strat := 'Autarkia 1x';
  END IF;

  IF COALESCE(p_score, 0) < 0 OR COALESCE(p_score, 0) > 10000000 THEN
    RAISE EXCEPTION 'SCORE_OUT_OF_RANGE';
  END IF;
  IF COALESCE(p_net_worth, 0) < -1000000000 OR COALESCE(p_net_worth, 0) > 250000000000 THEN
    RAISE EXCEPTION 'NET_WORTH_OUT_OF_RANGE';
  END IF;

  UPDATE public.ranked_runs
  SET status = 'submitted', finished_at = NOW()
  WHERE id = p_run_id;

  INSERT INTO public.leaderboard (
    user_id, player_name, company_name, net_worth, strategy, score, mode, scenario_id, date_label, week_key
  )
  VALUES (
    v_uid,
    v_prof.nickname,
    v_comp,
    ROUND(p_net_worth),
    v_strat,
    p_score,
    'ranked_1h_autarky',
    'sandbox',
    LEFT(COALESCE(p_date_label, ''), 32),
    v_run.week_key
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.start_ranked_1h_run(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_ranked_1h_score(UUID, TEXT, NUMERIC, INTEGER, TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Public Lobbies Hardening (Owner-Authenticated RPCs + Server NOW() updated_at)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.public_lobbies (
  room_code TEXT PRIMARY KEY,
  room_name TEXT NOT NULL,
  host_name TEXT NOT NULL,
  host_division TEXT NOT NULL DEFAULT 'startup',
  host_prestige INTEGER NOT NULL DEFAULT 0,
  scenario_id TEXT NOT NULL DEFAULT 'sandbox',
  difficulty_preset TEXT NOT NULL DEFAULT 'standard',
  map_size INTEGER NOT NULL DEFAULT 18,
  player_count INTEGER NOT NULL DEFAULT 1,
  max_players INTEGER NOT NULL DEFAULT 4,
  reward_multiplier NUMERIC NOT NULL DEFAULT 1.0,
  has_password BOOLEAN NOT NULL DEFAULT FALSE,
  game_started BOOLEAN NOT NULL DEFAULT FALSE,
  transport TEXT NOT NULL DEFAULT 'peerjs',
  host_secret_hash TEXT,
  updated_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

ALTER TABLE public.public_lobbies ADD COLUMN IF NOT EXISTS has_password BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.public_lobbies ADD COLUMN IF NOT EXISTS game_started BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.public_lobbies ADD COLUMN IF NOT EXISTS transport TEXT NOT NULL DEFAULT 'peerjs';
ALTER TABLE public.public_lobbies ADD COLUMN IF NOT EXISTS host_secret_hash TEXT;

CREATE INDEX IF NOT EXISTS public_lobbies_updated_at_idx ON public.public_lobbies (updated_at DESC);

DELETE FROM public.public_lobbies
WHERE updated_at < ((EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT - 120000);

ALTER TABLE public.public_lobbies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_lobbies_read_active" ON public.public_lobbies;
CREATE POLICY "public_lobbies_read_active"
  ON public.public_lobbies FOR SELECT
  TO anon, authenticated
  USING (updated_at >= ((EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT - 120000));

-- Zamknij otwarte INSERT / UPDATE / DELETE dla anon/authenticated (tylko zweryfikowane RPC z host_secret_hash!)
DROP POLICY IF EXISTS "public_lobbies_upsert_valid" ON public.public_lobbies;
DROP POLICY IF EXISTS "public_lobbies_update_valid" ON public.public_lobbies;
DROP POLICY IF EXISTS "public_lobbies_delete_any" ON public.public_lobbies;
REVOKE INSERT, UPDATE, DELETE ON public.public_lobbies FROM anon, authenticated;
GRANT SELECT ON public.public_lobbies TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.upsert_public_lobby(
  p_room_code TEXT,
  p_host_secret_hash TEXT,
  p_room_name TEXT,
  p_host_name TEXT,
  p_host_division TEXT DEFAULT 'startup',
  p_host_prestige INTEGER DEFAULT 0,
  p_scenario_id TEXT DEFAULT 'sandbox',
  p_difficulty_preset TEXT DEFAULT 'standard',
  p_map_size INTEGER DEFAULT 24,
  p_player_count INTEGER DEFAULT 1,
  p_max_players INTEGER DEFAULT 8,
  p_reward_multiplier NUMERIC DEFAULT 1.0,
  p_has_password BOOLEAN DEFAULT FALSE,
  p_game_started BOOLEAN DEFAULT FALSE,
  p_transport TEXT DEFAULT 'peerjs'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT := UPPER(BTRIM(COALESCE(p_room_code, '')));
  v_secret TEXT := BTRIM(COALESCE(p_host_secret_hash, ''));
  v_now_ms BIGINT := (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT;
  v_existing RECORD;
BEGIN
  IF CHAR_LENGTH(v_code) < 3 OR CHAR_LENGTH(v_code) > 16 THEN
    RAISE EXCEPTION 'INVALID_ROOM_CODE';
  END IF;
  IF CHAR_LENGTH(v_secret) < 12 OR CHAR_LENGTH(v_secret) > 128 THEN
    RAISE EXCEPTION 'INVALID_HOST_SECRET';
  END IF;
  IF NOT public.is_clean_player_text(p_room_name) OR NOT public.is_clean_player_text(p_host_name) THEN
    RAISE EXCEPTION 'PROFANITY_OR_RESERVED';
  END IF;
  IF COALESCE(p_max_players, 8) NOT BETWEEN 2 AND 8 THEN
    RAISE EXCEPTION 'INVALID_MAX_PLAYERS';
  END IF;

  -- Opportunistic stale cleanup (>2 min old)
  DELETE FROM public.public_lobbies WHERE updated_at < (v_now_ms - 120000);

  SELECT host_secret_hash, updated_at INTO v_existing
  FROM public.public_lobbies WHERE room_code = v_code FOR UPDATE;

  IF FOUND AND v_existing.host_secret_hash IS NOT NULL
     AND v_existing.host_secret_hash <> v_secret
     AND v_existing.updated_at >= (v_now_ms - 120000) THEN
    RAISE EXCEPTION 'ROOM_OWNED_BY_ANOTHER_HOST';
  END IF;

  INSERT INTO public.public_lobbies (
    room_code, room_name, host_name, host_division, host_prestige,
    scenario_id, difficulty_preset, map_size, player_count, max_players,
    reward_multiplier, has_password, game_started, transport, host_secret_hash, updated_at
  )
  VALUES (
    v_code,
    LEFT(BTRIM(p_room_name), 48),
    LEFT(BTRIM(p_host_name), 32),
    LEFT(COALESCE(p_host_division, 'startup'), 24),
    GREATEST(0, COALESCE(p_host_prestige, 0)),
    LEFT(COALESCE(p_scenario_id, 'sandbox'), 32),
    LEFT(COALESCE(p_difficulty_preset, 'standard'), 24),
    GREATEST(12, LEAST(48, COALESCE(p_map_size, 24))),
    GREATEST(1, LEAST(8, COALESCE(p_player_count, 1))),
    GREATEST(2, LEAST(8, COALESCE(p_max_players, 8))),
    GREATEST(0.25, LEAST(5.0, COALESCE(p_reward_multiplier, 1.0))),
    COALESCE(p_has_password, FALSE),
    COALESCE(p_game_started, FALSE),
    CASE WHEN p_transport = 'supabase' THEN 'supabase' ELSE 'peerjs' END,
    v_secret,
    v_now_ms
  )
  ON CONFLICT (room_code) DO UPDATE SET
    room_name = EXCLUDED.room_name,
    host_name = EXCLUDED.host_name,
    host_division = EXCLUDED.host_division,
    host_prestige = EXCLUDED.host_prestige,
    scenario_id = EXCLUDED.scenario_id,
    difficulty_preset = EXCLUDED.difficulty_preset,
    map_size = EXCLUDED.map_size,
    player_count = EXCLUDED.player_count,
    max_players = EXCLUDED.max_players,
    reward_multiplier = EXCLUDED.reward_multiplier,
    has_password = EXCLUDED.has_password,
    game_started = EXCLUDED.game_started,
    transport = EXCLUDED.transport,
    host_secret_hash = EXCLUDED.host_secret_hash,
    updated_at = v_now_ms;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_public_lobby(
  p_room_code TEXT,
  p_host_secret_hash TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT := UPPER(BTRIM(COALESCE(p_room_code, '')));
  v_secret TEXT := BTRIM(COALESCE(p_host_secret_hash, ''));
BEGIN
  IF v_code = '' OR v_secret = '' THEN
    RETURN;
  END IF;
  DELETE FROM public.public_lobbies
  WHERE room_code = v_code
    AND (host_secret_hash = v_secret OR updated_at < ((EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT - 120000));
END;
$$;

CREATE OR REPLACE FUNCTION public.cleanup_stale_lobbies()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted INTEGER;
BEGIN
  DELETE FROM public.public_lobbies
  WHERE updated_at < ((EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT - 120000);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

GRANT EXECUTE ON FUNCTION public.upsert_public_lobby(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, INTEGER, INTEGER, INTEGER, NUMERIC, BOOLEAN, BOOLEAN, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_public_lobby(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_stale_lobbies() TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Reports & Moderation Table (Rate-Limited + 4 KB Metadata Cap)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reporter_name TEXT NOT NULL DEFAULT 'Anonymous',
  category TEXT NOT NULL CHECK (category IN ('bug', 'player', 'abuse', 'balance', 'other')),
  target_name TEXT,
  room_code TEXT,
  description TEXT NOT NULL CHECK (CHAR_LENGTH(BTRIM(description)) BETWEEN 5 AND 1500),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS reports_created_at_idx ON public.reports (created_at DESC);
CREATE INDEX IF NOT EXISTS reports_user_created_idx ON public.reports (reporter_user_id, created_at DESC);

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "reports_insert_any" ON public.reports;
DROP POLICY IF EXISTS "reports_select_own" ON public.reports;
CREATE POLICY "reports_select_own"
  ON public.reports FOR SELECT
  TO authenticated
  USING (auth.uid() = reporter_user_id);

REVOKE INSERT, UPDATE, DELETE ON public.reports FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_report(
  p_category TEXT,
  p_description TEXT,
  p_reporter_name TEXT DEFAULT 'Player',
  p_target_name TEXT DEFAULT NULL,
  p_room_code TEXT DEFAULT NULL,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_id UUID;
  v_desc TEXT := BTRIM(COALESCE(p_description, ''));
  v_rep_name TEXT := LEFT(COALESCE(NULLIF(BTRIM(p_reporter_name), ''), 'Player'), 40);
  v_meta JSONB := COALESCE(p_metadata, '{}'::jsonb);
  v_recent_count INTEGER := 0;
BEGIN
  IF p_category NOT IN ('bug', 'player', 'abuse', 'balance', 'other') THEN
    RAISE EXCEPTION 'INVALID_REPORT_CATEGORY';
  END IF;
  IF CHAR_LENGTH(v_desc) < 5 OR CHAR_LENGTH(v_desc) > 1500 THEN
    RAISE EXCEPTION 'INVALID_REPORT_LENGTH';
  END IF;
  IF v_desc ~* '(<script|javascript:|onerror=|onload=)' THEN
    RAISE EXCEPTION 'INVALID_REPORT_CONTENT';
  END IF;
  IF OCTET_LENGTH(v_meta::text) > 4096 THEN
    RAISE EXCEPTION 'REPORT_METADATA_TOO_LARGE';
  END IF;

  -- Rate limiting: max 1 report / 60s for authenticated user, or max 3 reports / 5 min per anon burst
  IF v_uid IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.reports
      WHERE reporter_user_id = v_uid AND created_at > NOW() - INTERVAL '60 seconds'
    ) THEN
      RAISE EXCEPTION 'REPORT_RATE_LIMITED';
    END IF;
  ELSE
    SELECT COUNT(*) INTO v_recent_count
    FROM public.reports
    WHERE reporter_user_id IS NULL
      AND reporter_name = v_rep_name
      AND created_at > NOW() - INTERVAL '5 minutes';
    IF v_recent_count >= 3 THEN
      RAISE EXCEPTION 'REPORT_RATE_LIMITED';
    END IF;
  END IF;

  INSERT INTO public.reports (
    reporter_user_id, reporter_name, category, target_name, room_code, description, metadata
  )
  VALUES (
    v_uid,
    v_rep_name,
    p_category,
    NULLIF(LEFT(BTRIM(COALESCE(p_target_name, '')), 48), ''),
    NULLIF(LEFT(BTRIM(COALESCE(p_room_code, '')), 16), ''),
    v_desc,
    v_meta
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_report(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;
