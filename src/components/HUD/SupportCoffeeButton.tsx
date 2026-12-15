import React from 'react';
import { useI18n } from '../../i18n/useI18n';

export const BUYCOFFEE_URL = 'https://buycoffee.to/marketdominion';

interface SupportCoffeeButtonProps {
  variant?: 'pill' | 'menuRow';
  className?: string;
}

const CoffeeCupIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <path d="M17 8h1a4 4 0 0 1 0 8h-1" />
    <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
    <line x1="6" y1="2" x2="6" y2="4" />
    <line x1="10" y1="2" x2="10" y2="4" />
    <line x1="14" y1="2" x2="14" y2="4" />
  </svg>
);

export const SupportCoffeeButton: React.FC<SupportCoffeeButtonProps> = ({
  variant = 'pill',
  className = '',
}) => {
  const { t } = useI18n();

  const handleClick = () => {
    window.umami?.track?.('buycoffee-click');
  };

  if (variant === 'menuRow') {
    return (
      <a
        href={BUYCOFFEE_URL}
        target="_blank"
        rel="noopener noreferrer"
        onClick={handleClick}
        title={t('support.buyCoffeeTitle')}
        className={`w-full p-2.5 rounded-lg bg-gradient-to-r from-amber-950/45 via-[#121826] to-amber-950/35 hover:from-amber-900/55 hover:to-amber-900/45 border border-amber-500/45 hover:border-amber-300/75 flex items-center justify-between gap-3 transition-colors group ${className}`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 rounded-md bg-amber-500/15 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0 group-hover:bg-amber-500/25 transition-colors">
            <CoffeeCupIcon className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="text-amber-200 group-hover:text-amber-100 font-semibold leading-tight">
              {t('support.buyCoffee')}
            </div>
            <div className="text-[11px] text-slate-400 leading-snug truncate">
              {t('support.buyCoffeeSub')}
            </div>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-md bg-amber-500/20 border border-amber-400/50 text-amber-200 font-mono text-[11px] font-bold shrink-0 whitespace-nowrap group-hover:bg-amber-500/30 transition-colors">
          BuyCoffee ↗
        </span>
      </a>
    );
  }

  return (
    <a
      href={BUYCOFFEE_URL}
      target="_blank"
      rel="noopener noreferrer"
      onClick={handleClick}
      title={t('support.buyCoffeeTitle')}
      className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-amber-500/12 hover:bg-amber-500/22 border border-amber-400/50 hover:border-amber-300 text-amber-200 hover:text-amber-100 text-[11px] sm:text-xs font-semibold shadow-sm shadow-amber-950/40 transition-colors whitespace-nowrap shrink-0 ${className}`}
    >
      <CoffeeCupIcon className="w-3.5 h-3.5 text-amber-300 shrink-0" />
      <span>{t('support.buyCoffee')}</span>
    </a>
  );
};
