import React, { useEffect, useState } from 'react';
import type { DisconnectAlert } from '../../engine/types';
import { useI18n } from '../../i18n/useI18n';

interface DisconnectModalProps {
  alert: DisconnectAlert;
  isHost: boolean;
  isMissileWarfare?: boolean;
  onPause: () => void;
  onTakeoverByAI: (playerId: string) => void;
  onDismiss: () => void;
}

export const DisconnectModal: React.FC<DisconnectModalProps> = ({
  alert,
  isHost,
  isMissileWarfare = false,
  onPause,
  onTakeoverByAI,
  onDismiss,
}) => {
  const { lang, t } = useI18n();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const deadline = alert.reconnectDeadlineMs ?? alert.timestamp + 60_000;
  const remainingSec = Math.max(0, Math.ceil((deadline - nowMs) / 1000));

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-[#111827] border border-rose-500/50 p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between gap-2 text-rose-400 font-bold text-base">
          <span>⚠️ {t('disc.title')}</span>
          <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 font-mono text-xs text-amber-300">
            ⏳ {remainingSec}s
          </span>
        </div>
        <p className="text-xs md:text-sm text-slate-300 leading-relaxed">
          {isMissileWarfare ? (
            lang === 'en' ? (
              <>
                Player <strong>{alert.playerName}</strong> ({alert.companyName}) lost connection to the Missile Warfare match. They have <strong>60 seconds</strong> to reconnect cleanly (AI takeover is disabled in pure PvP).
              </>
            ) : (
              <>
                Gracz <strong>{alert.playerName}</strong> ({alert.companyName}) utracił połączenie z meczem Wojny Rakietowej. Ma <strong>60 sekund</strong> na bezpieczny powrót (przejęcie przez AI jest wyłączone w czystym PvP).
              </>
            )
          ) : lang === 'en' ? (
            <>
              Player <strong>{alert.playerName}</strong> ({alert.companyName}) lost connection to the match. They have <strong>60 seconds</strong> to reconnect cleanly before AI takeover.
            </>
          ) : (
            <>
              Gracz <strong>{alert.playerName}</strong> ({alert.companyName}) utracił połączenie z pokojem. Ma <strong>60 sekund</strong> na bezpieczny powrót zanim kontrolę przejmie AI.
            </>
          )}
        </p>

        <div className="h-1.5 rounded-full bg-[#0b0f17] overflow-hidden border border-[#243044]">
          <div
            className="h-full bg-gradient-to-r from-amber-400 to-rose-500 transition-all duration-500"
            style={{ width: `${Math.min(100, Math.round((remainingSec / 60) * 100))}%` }}
          />
        </div>

        {isHost ? (
          <div className="space-y-2">
            <button
              type="button"
              onClick={onPause}
              className="w-full py-2.5 rounded-xl bg-[#1a2438] hover:bg-[#22304a] border border-sky-500/40 text-sky-300 font-semibold text-xs md:text-sm"
            >
              {t('disc.pauseGame')}
            </button>
            {!isMissileWarfare && (
              <button
                type="button"
                onClick={() => onTakeoverByAI(alert.playerId)}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs md:text-sm"
              >
                {t('disc.aiTakeover')}
              </button>
            )}
            <button
              type="button"
              onClick={onDismiss}
              className="w-full py-2 rounded-xl bg-[#0b0f17] border border-[#243044] text-slate-300 hover:text-white text-xs"
            >
              {t('disc.waitReconnectBtn')}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onDismiss}
            className="w-full py-2.5 rounded-xl bg-[#1a2438] text-slate-200 font-semibold text-xs"
          >
            {t('disc.backToGame')}
          </button>
        )}
      </div>
    </div>
  );
};
