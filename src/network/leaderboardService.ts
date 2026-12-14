import type { GameMode, LeaderboardEntry, ScenarioId } from '../engine/types';
import { submitRanked1hScoreCloud } from './authManager';
import { getSupabaseRealtimeClient } from './supabaseTransport';

export const LEADERBOARD_KEY = 'market_dominion_global_leaderboard_v3';

function getSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = import.meta.env?.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (url && anonKey && url.trim().startsWith('http')) {
    return { url: url.trim().replace(/\/$/, ''), anonKey: anonKey.trim() };
  }
  return null;
}

export function isCloudLeaderboardConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

export function loadLocalLeaderboard(): LeaderboardEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LEADERBOARD_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LeaderboardEntry[];
    return Array.isArray(parsed) ? rankEntries(parsed) : [];
  } catch {
    return [];
  }
}

export async function fetchGlobalLeaderboard(): Promise<LeaderboardEntry[]> {
  const local = loadLocalLeaderboard();
  const cfg = getSupabaseConfig();
  if (!cfg) return local;

  try {
    const res = await fetch(
      `${cfg.url}/rest/v1/leaderboard?select=id,player_name,company_name,net_worth,strategy,score,mode,scenario_id,date_label,week_key,created_at&order=net_worth.desc&limit=100`,
      {
        headers: {
          apikey: cfg.anonKey,
          Authorization: `Bearer ${cfg.anonKey}`,
        },
      }
    );
    if (!res.ok) return local;
    const rows = (await res.json()) as Array<{
      id: string | number;
      player_name: string;
      company_name: string;
      net_worth: number;
      strategy: string;
      score: number;
      mode: GameMode;
      scenario_id?: ScenarioId;
      date_label?: string;
      week_key?: string;
      created_at?: string;
    }>;

    const remote: LeaderboardEntry[] = rows.map((r, i) => ({
      id: `sb_${r.id}`,
      rank: i + 1,
      playerName: r.player_name,
      companyName: r.company_name,
      netWorth: Number(r.net_worth),
      strategy: r.strategy,
      score: Number(r.score),
      mode: r.mode || 'challenge1h',
      date: r.date_label || (r.created_at ?? new Date().toISOString()).slice(0, 10),
      weekKey: r.week_key || undefined,
      source: 'supabase',
    }));

    return rankEntries([...remote, ...local]);
  } catch {
    return local;
  }
}

export async function submitLeaderboardResult(entry: {
  playerName: string;
  companyName: string;
  netWorth: number;
  strategy: string;
  mode: GameMode;
  scenarioId?: ScenarioId;
  weekKey?: string;
  rankedRunId?: string | null;
}): Promise<LeaderboardEntry[]> {
  const score = Math.max(0, Math.round(entry.netWorth / 1000));
  const dateLabel = new Date().toISOString().slice(0, 10);
  const record: LeaderboardEntry = {
    id: `lb_${Date.now().toString(36)}`,
    rank: 0,
    playerName: entry.playerName,
    companyName: entry.companyName,
    netWorth: Math.round(entry.netWorth),
    strategy: entry.strategy,
    score,
    mode: entry.mode,
    date: dateLabel,
    weekKey: entry.weekKey,
    isCurrentPlayer: true,
    source: 'local',
  };

  const current = loadLocalLeaderboard();
  const updated = rankEntries([record, ...current]).slice(0, 80);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(updated));
    } catch {
      // ignore storage quota errors
    }
  }

  // Authenticated cloud submission via anti-cheat SECURITY DEFINER RPC
  if (entry.mode === 'ranked_1h_autarky') {
    if (entry.rankedRunId) {
      await submitRanked1hScoreCloud({
        runId: entry.rankedRunId,
        companyName: entry.companyName,
        netWorth: entry.netWorth,
        score,
        strategy: entry.strategy,
        dateLabel,
      });
    }
    return updated;
  }

  const client = getSupabaseRealtimeClient();
  if (client) {
    try {
      const { data: sessionData } = await client.auth.getSession();
      if (sessionData.session) {
        await client.rpc('submit_leaderboard_score', {
          p_company_name: entry.companyName,
          p_net_worth: Math.round(entry.netWorth),
          p_strategy: entry.strategy,
          p_score: score,
          p_mode: entry.mode,
          p_scenario_id: entry.scenarioId ?? 'sandbox',
          p_date_label: dateLabel,
        });
      }
    } catch {
      // Offline / guest fallback stays in localStorage cache
    }
  }

  return updated;
}

function rankEntries(list: LeaderboardEntry[]): LeaderboardEntry[] {
  const seen = new Set<string>();
  const deduped = list.filter((e) => {
    const key = `${e.playerName}_${e.netWorth}_${e.date}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return deduped
    .sort((a, b) => b.netWorth - a.netWorth)
    .map((e, idx) => ({ ...e, rank: idx + 1 }));
}
