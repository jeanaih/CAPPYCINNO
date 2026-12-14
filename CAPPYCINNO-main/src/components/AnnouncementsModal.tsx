import React from 'react';
import { Bell, Calendar, Info, Pin, Radio, Sparkles, X } from 'lucide-react';
import type { AnnouncementItem } from '../types/stream.ts';

interface AnnouncementsModalProps {
  open: boolean;
  onClose: () => void;
  announcements: AnnouncementItem[];
}

function formatAnnouncementTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const AnnouncementsModal: React.FC<AnnouncementsModalProps> = ({
  open,
  onClose,
  announcements,
}) => {
  if (!open) return null;

  const visibleAnnouncements = announcements
    .filter((a) => a.enabled)
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '');
    });

  const renderTypeIcon = (type: AnnouncementItem['type']) => {
    switch (type) {
      case 'live':
        return <Radio className="w-4 h-4 text-[#C23B2B] shrink-0" />;
      case 'schedule':
        return <Calendar className="w-4 h-4 text-[#6B3F23] shrink-0" />;
      case 'urgent':
        return <Sparkles className="w-4 h-4 text-[#B45309] shrink-0" />;
      default:
        return <Info className="w-4 h-4 text-[#6F5341] shrink-0" />;
    }
  };

  const renderTypeLabel = (type: AnnouncementItem['type']) => {
    switch (type) {
      case 'live':
        return 'Live Alert';
      case 'schedule':
        return 'Schedule';
      case 'urgent':
        return 'Important';
      default:
        return 'Update';
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-end bg-[#1F120A]/45 backdrop-blur-xs p-3 sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Live Announcements"
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] shadow-[0_24px_60px_rgba(44,26,16,0.22)] overflow-hidden flex flex-col max-h-[85vh] mt-12 sm:mt-14"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E8DDD0] bg-[#EFE7DA] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-[#6B3F23]" />
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-[#2C1A10]">
                Live Announcements
              </h2>
              <p className="text-[11px] text-[#6F5341]">
                Real-time public notices &amp; broadcast updates
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#F5EFE6] text-[#4E3628] flex items-center justify-center transition-colors"
            aria-label="Close announcements"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto divide-y divide-[#EFE7DA]">
          {visibleAnnouncements.length === 0 ? (
            <div className="p-8 text-center">
              <Bell className="w-7 h-7 text-[#B5987C] mx-auto mb-2" />
              <p className="text-sm font-medium text-[#2C1A10]">No announcements yet</p>
              <p className="text-xs text-[#6F5341] mt-1">
                New broadcast notices posted by Admin will appear here live.
              </p>
            </div>
          ) : (
            visibleAnnouncements.map((item) => (
              <article
                key={item.id}
                className={`px-5 py-4 ${item.pinned ? 'bg-[#FAF5ED]' : 'bg-[#FFFDF9]'}`}
              >
                <div className="flex items-center gap-2 text-xs text-[#6F5341] mb-1.5">
                  {renderTypeIcon(item.type)}
                  <span
                    className={`font-semibold ${
                      item.type === 'live'
                        ? 'text-[#C23B2B]'
                        : item.type === 'urgent'
                          ? 'text-[#92400E]'
                          : 'text-[#6B3F23]'
                    }`}
                  >
                    {renderTypeLabel(item.type)}
                  </span>
                  {item.pinned && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-medium text-[#6B3F23]">
                        <Pin className="w-3 h-3" />
                        Pinned
                      </span>
                    </>
                  )}
                  {item.createdAt && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatAnnouncementTime(item.createdAt)}</span>
                    </>
                  )}
                </div>

                <h3 className="font-display text-sm font-bold text-[#2C1A10]">
                  {item.title}
                </h3>
                {item.message && (
                  <p className="mt-1 text-xs sm:text-sm text-[#4E3628] leading-relaxed whitespace-pre-line">
                    {item.message}
                  </p>
                )}
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
