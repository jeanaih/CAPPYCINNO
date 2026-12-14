import React from 'react';
import { Check, Lock, Maximize, RefreshCw, Tv2, Volume2, X } from 'lucide-react';
import type { StreamSource } from '../types/stream.ts';
import { PLATFORM_LABELS } from '../utils/embedParser.ts';

interface SourceSettingsMenuProps {
  open: boolean;
  onClose: () => void;
  sources: StreamSource[];
  activeSourceId: string;
  onSelectSource: (sourceId: string) => void;
  videoFit: 'contain' | 'cover';
  onChangeVideoFit: (fit: 'contain' | 'cover') => void;
  liveLock: boolean;
  onResyncLive: () => void;
  canUnlockCenterTap: boolean;
  centerTapUnlocked: boolean;
  onTriggerCenterTapUnlock: () => void;
}

export const SourceSettingsMenu: React.FC<SourceSettingsMenuProps> = ({
  open,
  onClose,
  sources,
  activeSourceId,
  onSelectSource,
  videoFit,
  onChangeVideoFit,
  liveLock,
  onResyncLive,
  canUnlockCenterTap,
  centerTapUnlocked,
  onTriggerCenterTapUnlock,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-x-3 bottom-14 z-50 sm:absolute sm:inset-x-auto sm:right-3 sm:bottom-14 sm:w-80 max-w-[calc(100vw-24px)] rounded-xl border border-[#D9CBB9] bg-[#FFFDF9]/98 backdrop-blur-xl shadow-2xl text-[#2C1A10] overflow-hidden"
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-label="Stream source and alternate links"
    >
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#E8DDD0] bg-[#F7F0E6]">
        <div className="flex items-center gap-2">
          <Tv2 className="w-4 h-4 text-[#6B3F23] shrink-0" />
          <span className="text-sm font-semibold tracking-tight text-[#2C1A10]">
            Source & Alternate Links
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#6F5341] hover:text-[#2C1A10] hover:bg-[#E7DAC9] transition-colors"
          aria-label="Close settings"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="max-h-[min(60vh,280px)] overflow-y-auto p-3 space-y-4">
        <div>
          <p className="text-xs font-medium text-[#6F5341] px-1 mb-2">
            Switch Stream Link ({sources.length} available)
          </p>
          <div className="space-y-1.5">
            {sources.map((src, index) => {
              const isSelected = src.id === activeSourceId;
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => {
                    onSelectSource(src.id);
                    onClose();
                  }}
                  className={`w-full min-h-[44px] flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left transition-colors ${
                    isSelected
                      ? 'bg-[#6B3F23]/12 border border-[#6B3F23]/45 text-[#2C1A10]'
                      : 'bg-[#F6F1E9] border border-[#E6DACB] text-[#4E3628] hover:bg-[#EDE3D4] hover:text-[#2C1A10]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{src.label}</div>
                    <div className="text-xs text-[#6F5341] flex items-center gap-1.5 truncate">
                      <span>{index === 0 ? 'Primary' : `Alternate ${index}`}</span>
                      <span aria-hidden="true">·</span>
                      <span>{PLATFORM_LABELS[src.platform]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{src.qualityLabel || 'Auto'}</span>
                    </div>
                  </div>
                  {isSelected && <Check className="w-4 h-4 text-[#6B3F23] shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-2 border-t border-[#E8DDD0]">
          <p className="text-xs font-medium text-[#6F5341] px-1 mb-2">Display Frame</p>
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#EFE7DA] border border-[#DFD3C3]">
            <button
              type="button"
              onClick={() => onChangeVideoFit('contain')}
              className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                videoFit === 'contain'
                  ? 'bg-[#FFFDF9] text-[#2C1A10] shadow-sm'
                  : 'text-[#6F5341] hover:text-[#2C1A10]'
              }`}
            >
              <Maximize className="w-3.5 h-3.5" />
              Fit 16:9
            </button>
            <button
              type="button"
              onClick={() => onChangeVideoFit('cover')}
              className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                videoFit === 'cover'
                  ? 'bg-[#FFFDF9] text-[#2C1A10] shadow-sm'
                  : 'text-[#6F5341] hover:text-[#2C1A10]'
              }`}
            >
              <Maximize className="w-3.5 h-3.5" />
              Fill Frame
            </button>
          </div>
        </div>

        <div className="pt-2 border-t border-[#E8DDD0] space-y-2">
          <button
            type="button"
            onClick={() => {
              onResyncLive();
              onClose();
            }}
            className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#F6F1E9] hover:bg-[#EDE3D4] border border-[#DFD3C3] text-xs font-medium text-[#2C1A10] flex items-center justify-between transition-colors"
          >
            <span>{liveLock ? 'Resync to Live Edge' : 'Reload Video'}</span>
            <RefreshCw className="w-3.5 h-3.5 text-[#6F5341]" />
          </button>

          {canUnlockCenterTap && (
            <button
              type="button"
              onClick={() => {
                onTriggerCenterTapUnlock();
                onClose();
              }}
              className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#F6F1E9] hover:bg-[#EDE3D4] border border-[#DFD3C3] text-xs font-medium text-[#2C1A10] flex items-center justify-between transition-colors"
            >
              <span>
                {centerTapUnlocked
                  ? 'Center Audio Tap Active (6s)'
                  : 'Tap Embedded Audio Icon (6s)'}
              </span>
              <Volume2 className="w-3.5 h-3.5 text-[#6B3F23]" />
            </button>
          )}
        </div>

        {liveLock && (
          <div className="pt-2 border-t border-[#E8DDD0] flex items-center gap-2 px-1 text-xs text-[#6F5341]">
            <Lock className="w-3.5 h-3.5 text-[#6B3F23] shrink-0" />
            <span>Live Broadcast Lock active · Timeline seek & reverse disabled</span>
          </div>
        )}
      </div>
    </div>
  );
};
