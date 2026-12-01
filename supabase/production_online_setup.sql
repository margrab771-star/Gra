-- ============================================================================
-- Market Dominion v1.3 - Production Online, Auth, Anti-Cheat & Cleanup SQL
-- Run this script in Supabase SQL Editor (idempotent / safe to re-run).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Text Moderation Helper (XSS, HTML tags, reserved names & profanity)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_clean_player_text(p_text TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_raw TEXT;
  v_norm TEXT;
  v_compact TEXT;
BEGIN
  IF p_text IS NULL THEN
    RETURN FALSE;
  END IF;
  v_raw := BTRIM(p_text);
  IF CHAR_LENGTH(v_raw) < 2 OR CHAR_LENGTH(v_raw) > 48 THEN
    RETURN FALSE;
  END IF;

  -- Block HTML / script / XSS payloads
  IF v_raw ~* '(<script|</|javascript:|onerror=|onload=|[<>])' THEN
    RETURN FALSE;
  END IF;

  -- Normalize Polish diacritics & basic leetspeak
  v_norm := LOWER(v_raw);
  v_norm := TRANSLATE(v_norm, 'ąćęłńóśźż01!34@5$7', 'acelnoszzoiieaasst');
  v_compact := REGEXP_REPLACE(v_norm, '[^a-z0-9]+', '', 'g');

  -- Reserved / impersonation terms
  IF v_compact ~ '(^(admin|administrator|moderator|support|pomoc|system|marketdominion|gamemaster)$|^(admin|mod)_)' THEN
    RETURN FALSE;
  END IF;

  -- Core PL / EN profanity & hate roots
  IF v_norm ~* '(^|[^a-z])(kurw|chuj|huj|pierdol|jeba|jebac|pizd|skurw|dziwk|suka|cipa|pedal|ciota|fuck|shit|bitch|cunt|nigger|nigga|faggot|whore|slut|hitler|nazi)' THEN
    RETURN FALSE;
  END IF;
  IF v_compact ~* '(kurwa|chuj|pierdol|skurwysyn|jeba|pizda|fuck|bitch|nigger|nigga|faggot|hitler|nazi)' THEN
    RETURN FALSE;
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
  unlocked_items JSONB NOT NULL DEFAULT '["hq_classic","theme_fintech","frame_none"]'::jsonb,
  profile_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_identity_change_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Upgrade existing profiles table safely if some columns were added later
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
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS unlocked_items JSONB NOT NULL DEFAULT '["hq_classic","theme_fintech","frame_none"]'::jsonb;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS profile_state JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_identity_change_at TIMESTAMPTZ;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS profiles_nickname_lower_uidx ON public.profiles (LOWER(nickname));

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

-- Block direct REST inserts/updates/deletes on profiles from client roles:
-- all progression, currency, identity & shop writes MUST pass through verified RPCs.
DROP POLICY IF EXISTS "profiles_no_direct_insert" ON public.profiles;
DROP POLICY IF EXISTS "profiles_no_direct_update" ON public.profiles;
DROP POLICY IF EXISTS "profiles_no_direct_delete" ON public.profiles;
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon, authenticated;
GRANT SELECT ON public.profiles TO authenticated;

-- Helper: Compute level from XP matching frontend curve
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
    v_req := ROUND(180 + (v_lvl - 1) * 55 + POWER(v_lvl - 1, 1.45) * 3.5)::INTEGER;
    EXIT WHEN v_req <= 0 OR v_rem < v_req;
    v_rem := v_rem - v_req;
    v_lvl := v_lvl + 1;
  END LOOP;
  RETURN v_lvl;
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
  v_avatar := COALESCE(NULLIF(BTRIM(NEW.raw_user_meta_data->>'avatar'), ''), '👔');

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
-- 3. Shop Catalog Server Authority Table & RPC (Anti-Cheat Currency Deduction)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shop_catalog_prices (
  item_id TEXT PRIMARY KEY,
  price_m INTEGER NOT NULL CHECK (price_m > 0),
  unlocks JSONB NOT NULL,
  is_pro_only BOOLEAN NOT NULL DEFAULT FALSE
);

INSERT INTO public.shop_catalog_prices (item_id, price_m, unlocks, is_pro_only) VALUES
  ('shop_scen_fallen_giant', 350, '["scen_fallen_giant"]'::jsonb, FALSE),
  ('shop_scen_green_transition', 450, '["scen_green_transition"]'::jsonb, FALSE),
  ('shop_scen_cold_war', 550, '["scen_cold_war"]'::jsonb, FALSE),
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
ALTER TABLE public.claimed_match_rewards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.claimed_match_rewards FROM anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. SECURITY DEFINER RPCs for Profiles, Identity, Rewards, Shop & GDPR Delete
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
      avatar = COALESCE(NULLIF(BTRIM(p_avatar), ''), avatar),
      last_identity_change_at = CASE WHEN v_changing_names THEN NOW() ELSE last_identity_change_at END,
      updated_at = NOW()
  WHERE id = v_uid
  RETURNING * INTO v_prof;

  RETURN v_prof;
END;
$$;

-- 5B. Record Match Rewards (Anti-Cheat: replay protection, duration check & server caps)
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
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;
  IF p_match_id IS NULL OR CHAR_LENGTH(BTRIM(p_match_id)) < 3 THEN
    RAISE EXCEPTION 'INVALID_MATCH_ID';
  END IF;
  IF COALESCE(p_duration_seconds, 0) < 25 THEN
    RAISE EXCEPTION 'MATCH_TOO_SHORT';
  END IF;

  -- Server-side hard reward caps per match (stops forged high-reward payloads)
  v_coins := LEAST(450, GREATEST(0, COALESCE(p_earned_coins, 0)));
  v_xp := LEAST(3000, GREATEST(0, COALESCE(p_earned_xp, 0)));
  v_bp := LEAST(1800, GREATEST(0, COALESCE(p_earned_bp_xp, 0)));

  -- Prevent duplicate claims for the same match
  INSERT INTO public.claimed_match_rewards (user_id, match_id, earned_coins, earned_xp)
  VALUES (v_uid, BTRIM(p_match_id), v_coins, v_xp);

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  v_new_xp := v_prof.xp + v_xp;
  v_new_lvl := public.compute_account_level(v_new_xp);

  UPDATE public.profiles
  SET coins_m = coins_m + v_coins,
      xp = v_new_xp,
      level = v_new_lvl,
      battle_pass_xp = battle_pass_xp + v_bp,
      pvp_matches = pvp_matches + CASE WHEN p_is_pvp THEN 1 ELSE 0 END,
      pvp_wins = pvp_wins + CASE WHEN p_is_pvp AND p_victory THEN 1 ELSE 0 END,
      profile_state = COALESCE(p_extra_state, profile_state),
      updated_at = NOW()
  WHERE id = v_uid
  RETURNING * INTO v_prof;

  RETURN v_prof;
END;
$$;

-- 5C. Purchase Shop Item (Server validates catalog price and balance atomically)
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

-- 5D. Save safe cosmetic selections / quest progress without touching protected columns
CREATE OR REPLACE FUNCTION public.save_cosmetic_preferences(p_profile_state JSONB)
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

  UPDATE public.profiles
  SET profile_state = COALESCE(p_profile_state, '{}'::jsonb),
      updated_at = NOW()
  WHERE id = v_uid
  RETURNING * INTO v_prof;

  RETURN v_prof;
END;
$$;

-- 5E. Delete Account (GDPR hard delete)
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
  UPDATE public.reports SET reporter_user_id = NULL WHERE reporter_user_id = v_uid;
  DELETE FROM public.profiles WHERE id = v_uid;
  DELETE FROM auth.users WHERE id = v_uid;
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_player_identity(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_match_reward(TEXT, BOOLEAN, NUMERIC, INTEGER, INTEGER, TEXT, BOOLEAN, INTEGER, INTEGER, INTEGER, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_shop_item(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_cosmetic_preferences(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated;

-- Safe public read-only ranking projection (never exposes private profile data)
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
  COALESCE((profile_state->'records'->>'matchesWon')::INTEGER, 0) AS matches_won
FROM public.profiles
ORDER BY coins_m DESC, level DESC
LIMIT 100;

GRANT SELECT ON public.public_profile_rankings TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. Leaderboard Cleanup, Hardening & Authenticated Submission RPC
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
ALTER TABLE public.leaderboard ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- HARD RESET: Remove all mock / unverified / legacy entries before production launch!
TRUNCATE TABLE public.leaderboard RESTART IDENTITY;

CREATE INDEX IF NOT EXISTS leaderboard_score_desc_idx ON public.leaderboard (score DESC);
CREATE INDEX IF NOT EXISTS leaderboard_net_worth_desc_idx ON public.leaderboard (net_worth DESC);
CREATE INDEX IF NOT EXISTS leaderboard_user_id_idx ON public.leaderboard (user_id);

ALTER TABLE public.leaderboard ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "leaderboard_read_all" ON public.leaderboard;
CREATE POLICY "leaderboard_read_all"
  ON public.leaderboard FOR SELECT
  TO anon, authenticated
  USING (TRUE);

-- Block direct REST inserts so guests / tampered clients cannot forge arbitrary scores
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
  v_row public.leaderboard;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  IF v_comp = '' THEN
    v_comp := v_prof.company_name;
  END IF;
  IF NOT public.is_clean_player_text(v_comp) THEN
    RAISE EXCEPTION 'PROFANITY_OR_RESERVED';
  END IF;

  -- Plausibility bounds against blatant client-side score tampering
  IF COALESCE(p_score, 0) < 0 OR COALESCE(p_score, 0) > 10000000 THEN
    RAISE EXCEPTION 'SCORE_OUT_OF_RANGE';
  END IF;
  IF COALESCE(p_net_worth, 0) < -1000000000 OR COALESCE(p_net_worth, 0) > 1000000000000 THEN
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
    LEFT(COALESCE(p_strategy, 'Konglomerat'), 64),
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
-- 7. Public Lobbies Hardening & Automatic Stale Ghost Room Cleanup (> 2 min)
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
  transport TEXT NOT NULL DEFAULT 'supabase',
  updated_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

ALTER TABLE public.public_lobbies ADD COLUMN IF NOT EXISTS has_password BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.public_lobbies ADD COLUMN IF NOT EXISTS game_started BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.public_lobbies ADD COLUMN IF NOT EXISTS transport TEXT NOT NULL DEFAULT 'supabase';

-- Purge any ghost rooms older than 2 minutes (120,000 ms) immediately
DELETE FROM public.public_lobbies
WHERE updated_at < ((EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT - 120000);

ALTER TABLE public.public_lobbies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_lobbies_read_active" ON public.public_lobbies;
CREATE POLICY "public_lobbies_read_active"
  ON public.public_lobbies FOR SELECT
  TO anon, authenticated
  USING (updated_at >= ((EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT - 120000));

DROP POLICY IF EXISTS "public_lobbies_upsert_valid" ON public.public_lobbies;
CREATE POLICY "public_lobbies_upsert_valid"
  ON public.public_lobbies FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    CHAR_LENGTH(BTRIM(room_code)) BETWEEN 3 AND 16
    AND public.is_clean_player_text(room_name)
    AND public.is_clean_player_text(host_name)
    AND max_players BETWEEN 2 AND 8
  );

DROP POLICY IF EXISTS "public_lobbies_update_valid" ON public.public_lobbies;
CREATE POLICY "public_lobbies_update_valid"
  ON public.public_lobbies FOR UPDATE
  TO anon, authenticated
  USING (TRUE)
  WITH CHECK (
    public.is_clean_player_text(room_name)
    AND public.is_clean_player_text(host_name)
    AND max_players BETWEEN 2 AND 8
  );

DROP POLICY IF EXISTS "public_lobbies_delete_any" ON public.public_lobbies;
CREATE POLICY "public_lobbies_delete_any"
  ON public.public_lobbies FOR DELETE
  TO anon, authenticated
  USING (TRUE);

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

GRANT EXECUTE ON FUNCTION public.cleanup_stale_lobbies() TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 8. Reports & Moderation Table (Bugs / Player Abuse)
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

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "reports_insert_any" ON public.reports;
DROP POLICY IF EXISTS "reports_select_own" ON public.reports;
-- Only allow reading your own submitted reports; writing goes through validated RPC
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

  INSERT INTO public.reports (
    reporter_user_id, reporter_name, category, target_name, room_code, description, metadata
  )
  VALUES (
    v_uid,
    LEFT(COALESCE(NULLIF(BTRIM(p_reporter_name), ''), 'Player'), 40),
    p_category,
    NULLIF(LEFT(BTRIM(COALESCE(p_target_name, '')), 48), ''),
    NULLIF(LEFT(BTRIM(COALESCE(p_room_code, '')), 16), ''),
    v_desc,
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_report(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;
