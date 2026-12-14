import React, { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';

interface BottomSheetProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({ title, onClose, children }) => {
  const [expanded, setExpanded] = useState(false);
  const { t } = useI18n();

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-expanded={expanded}
      className="fixed inset-x-0 bottom-0 z-40 flex flex-col bg-[#111827]/98 border-t border-[#2d3b52] rounded-t-2xl shadow-[0_-12px_40px_rgba(0,0,0,0.7)] backdrop-blur-md transition-[height,max-height] duration-200 max-w-full overflow-hidden"
      style={{ height: expanded ? '86dvh' : '52dvh', maxHeight: '88dvh' }}
    >
      <div
        className="px-3.5 py-2.5 flex items-center justify-between border-b border-[#243044] cursor-pointer select-none shrink-0 gap-2"
        onClick={() => setExpanded((v) => !v)}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-8 h-1 rounded-full bg-slate-600 inline-block shrink-0" />
          <h3 className="text-sm font-semibold text-slate-100 truncate">{title}</h3>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((v) => !v);
            }}
            className="px-2 py-1 text-[11px] rounded bg-[#1a2232] hover:bg-[#232f45] border border-[#2d3b52] text-slate-300"
          >
            {expanded ? t('bs.collapse') : t('bs.expand')}
          </button>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            className="w-7 h-7 rounded bg-[#1c2434] hover:bg-[#263248] border border-[#2d3b52] text-slate-200 flex items-center justify-center font-bold"
          >
            ×
          </button>
        </div>
      </div>
      <div className="overflow-y-auto overflow-x-hidden overscroll-contain flex-1 p-3">{children}</div>
    </div>
  );
};
