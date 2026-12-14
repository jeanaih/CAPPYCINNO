import React, { useMemo, useState } from 'react';
import {
  Bell,
  Check,
  Crown,
  Eye,
  EyeOff,
  Heart,
  Image as ImageIcon,
  Pin,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  AnnouncementItem,
  AnnouncementType,
  HousemateCandidate,
  LiveViewerStats,
  VotingState,
} from '../types/stream.ts';

interface AdminAnnouncementsTabProps {
  adminToken: string;
  announcements: AnnouncementItem[];
  onAnnouncementsUpdated: (next: AnnouncementItem[]) => void;
  onSyncExtrasToSheet?: (nextAnnouncements: AnnouncementItem[]) => Promise<void>;
}

export const AdminAnnouncementsTab: React.FC<AdminAnnouncementsTabProps> = ({
  adminToken,
  announcements,
  onAnnouncementsUpdated,
  onSyncExtrasToSheet,
}) => {
  const [title, setTitle] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [type, setType] = useState<AnnouncementType>('live');
  const [pinned, setPinned] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string>('');
  const [error, setError] = useState<string>('');

  const saveList = async (nextList: AnnouncementItem[], successLabel: string) => {
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const res = await fetch('/api/admin/announcements', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ announcements: nextList }),
      });
      const data = (await res.json()) as {
        announcements?: AnnouncementItem[];
        error?: string;
      };
      if (!res.ok || !Array.isArray(data.announcements)) {
        setError(data.error || 'Could not save announcements.');
        return;
      }
      onAnnouncementsUpdated(data.announcements);
      if (onSyncExtrasToSheet) {
        await onSyncExtrasToSheet(data.announcements);
      }
      setFeedback(successLabel);
    } catch {
      setError('Network error saving announcements.');
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() && !message.trim()) return;
    const item: AnnouncementItem = {
      id: `ann-${Date.now()}`,
      title: title.trim() || 'Live Announcement',
      message: message.trim(),
      type,
      pinned,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    const next = [item, ...announcements];
    await saveList(next, 'Announcement published live to all viewers.');
    setTitle('');
    setMessage('');
  };

  return (
    <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <form
        onSubmit={handlePublish}
        className="lg:col-span-5 rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <Bell className="w-4 h-4 text-[#6B3F23]" />
          <h2 className="font-display text-base font-bold text-[#2C1A10]">
            Post Live Announcement
          </h2>
        </div>
        <p className="text-xs text-[#6F5341]">
          Pushes instantly to the public Bell notification icon and Expo mobile clients.
        </p>

        <div>
          <label className="block text-xs font-medium text-[#4E3628] mb-1">
            Announcement Title
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Primetime Livestream Starts at 8:00 PM!"
            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
            required
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[#4E3628] mb-1">
            Message Details
          </label>
          <textarea
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Write broadcast schedule, voting reminders, or link alerts..."
            className="w-full px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#4E3628] mb-1">
              Category
            </label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as AnnouncementType)}
              className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-xs font-semibold text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
            >
              <option value="live">Live Alert</option>
              <option value="schedule">Schedule</option>
              <option value="urgent">Important</option>
              <option value="info">General Info</option>
            </select>
          </div>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() => setPinned((p) => !p)}
              className={`w-full min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                pinned
                  ? 'bg-[#6B3F23] border-[#6B3F23] text-[#FFFDF9]'
                  : 'bg-[#F6F1E9] border-[#D9CBB9] text-[#4E3628]'
              }`}
            >
              <Pin className="w-3.5 h-3.5" />
              <span>{pinned ? 'Pinned on Top' : 'Standard Order'}</span>
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] disabled:opacity-60 text-sm font-semibold text-[#FFFDF9] flex items-center justify-center gap-2 transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>{saving ? 'Publishing...' : 'Publish Announcement Live'}</span>
        </button>

        {feedback && <p className="text-xs font-medium text-[#2E6F40]">{feedback}</p>}
        {error && <p className="text-xs font-medium text-[#C23B2B]">{error}</p>}
      </form>

      <div className="lg:col-span-7 rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-base font-bold text-[#2C1A10]">
            Published Announcements ({announcements.length})
          </h3>
        </div>

        {announcements.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#6F5341]">
            No announcements posted yet.
          </div>
        ) : (
          <div className="space-y-2.5">
            {announcements.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-[#E6DACB] bg-[#FAF6EF] p-3.5 flex items-start justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#6F5341]">
                    <span className="font-semibold uppercase text-[#6B3F23]">{item.type}</span>
                    {item.pinned && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-[#2C1A10]">Pinned</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{new Date(item.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="font-display text-sm font-bold text-[#2C1A10] mt-0.5">
                    {item.title}
                  </div>
                  {item.message && (
                    <p className="text-xs text-[#4E3628] mt-1 whitespace-pre-line">{item.message}</p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void saveList(
                        announcements.map((a) =>
                          a.id === item.id ? { ...a, pinned: !a.pinned } : a
                        ),
                        'Updated announcement pin state.'
                      )
                    }
                    className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors ${
                      item.pinned
                        ? 'bg-[#6B3F23] text-[#FFFDF9]'
                        : 'bg-[#EFE7DA] text-[#6F5341] hover:text-[#2C1A10]'
                    }`}
                    title="Toggle pin"
                  >
                    <Pin className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void saveList(
                        announcements.map((a) =>
                          a.id === item.id ? { ...a, enabled: !a.enabled } : a
                        ),
                        'Updated announcement visibility.'
                      )
                    }
                    className="h-8 w-8 rounded-lg bg-[#EFE7DA] hover:bg-[#E4D7C5] text-[#4E3628] flex items-center justify-center transition-colors"
                    title={item.enabled ? 'Hide from public' : 'Show to public'}
                  >
                    {item.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void saveList(
                        announcements.filter((a) => a.id !== item.id),
                        'Deleted announcement.'
                      )
                    }
                    className="h-8 w-8 rounded-lg bg-[#EFE7DA] hover:bg-[#C23B2B]/15 text-[#6F5341] hover:text-[#C23B2B] flex items-center justify-center transition-colors"
                    title="Delete announcement"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

interface AdminHousematesTabProps {
  adminToken: string;
  voting: VotingState;
  liveViewers: LiveViewerStats;
  onVotingUpdated: (next: VotingState) => void;
  onSyncVotingToSheet?: (nextVoting: VotingState) => Promise<void>;
}

export const AdminHousematesTab: React.FC<AdminHousematesTabProps> = ({
  adminToken,
  voting,
  liveViewers,
  onVotingUpdated,
  onSyncVotingToSheet,
}) => {
  const [draftHousemates, setDraftHousemates] = useState<HousemateCandidate[]>(
    () => voting.housemates || []
  );
  const [dailyLimit, setDailyLimit] = useState<number>(voting.dailyVoteLimit || 10);
  const [dirty, setDirty] = useState<boolean>(false);
  const [newName, setNewName] = useState<string>('');
  const [newImageUrl, setNewImageUrl] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [confirmReset, setConfirmReset] = useState<boolean>(false);

  React.useEffect(() => {
    if (!dirty && !saving) {
      setDraftHousemates(voting.housemates || []);
      setDailyLimit(voting.dailyVoteLimit || 10);
    }
  }, [voting, dirty, saving]);

  const rankedIds = useMemo(() => {
    const sorted = [...draftHousemates].sort(
      (a, b) => (b.votes || 0) - (a.votes || 0) || a.name.localeCompare(b.name)
    );
    const map = new Map<string, number>();
    sorted.forEach((hm, i) => map.set(hm.id, i + 1));
    return map;
  }, [draftHousemates]);

  const totalVotes = draftHousemates.reduce((s, h) => s + (h.votes || 0), 0);

  const persistHousemates = async (
    list: HousemateCandidate[],
    nextLimit: number,
    msg: string
  ) => {
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const res = await fetch('/api/admin/voting', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          dailyVoteLimit: nextLimit,
          housemates: list,
        }),
      });
      const data = (await res.json()) as VotingState & { error?: string };
      if (!res.ok || !Array.isArray(data.housemates)) {
        setError(data.error || 'Could not save housemates.');
        return;
      }
      setDraftHousemates(data.housemates);
      setDirty(false);
      onVotingUpdated(data);
      if (onSyncVotingToSheet) {
        await onSyncVotingToSheet(data);
      }
      setFeedback(msg);
    } catch {
      setError('Network error saving housemates.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddCandidate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const slug = newName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);
    const added: HousemateCandidate = {
      id: `hm-${slug || Date.now()}`,
      name: newName.trim(),
      imageUrl: newImageUrl.trim(),
      tagline: 'Housemate',
      votes: 0,
      enabled: true,
      updatedAt: new Date().toISOString(),
    };
    const next = [...draftHousemates, added];
    setNewName('');
    setNewImageUrl('');
    void persistHousemates(next, dailyLimit, `Added ${added.name} & synced live.`);
  };

  const handleResetTallies = async () => {
    setConfirmReset(false);
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/admin/voting/reset-tallies', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json()) as VotingState & { error?: string };
      if (!res.ok) {
        setError(data.error || 'Failed to reset tallies.');
        return;
      }
      setDraftHousemates(data.housemates);
      setDirty(false);
      onVotingUpdated(data);
      if (onSyncVotingToSheet) {
        await onSyncVotingToSheet(data);
      }
      setFeedback('All vote tallies and today’s voter caps have been reset to 0.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-6 space-y-6">
      {/* Summary & Controls Header */}
      <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Heart className="w-4 h-4 text-[#C23B2B] fill-[#C23B2B]" />
            <h2 className="font-display text-base sm:text-lg font-bold text-[#2C1A10]">
              Housemates Fan Voting &amp; Image URL Editor
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6F5341] tabular-nums">
            <span>{draftHousemates.length} Housemates</span>
            <span aria-hidden="true">·</span>
            <span>{totalVotes.toLocaleString()} Total Votes</span>
            <span aria-hidden="true">·</span>
            <span>{liveViewers.totalActiveViewers.toLocaleString()} Live Embedded Viewers</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="flex items-center gap-2 text-xs font-medium text-[#4E3628] bg-[#F6F1E9] border border-[#D9CBB9] rounded-xl px-3 py-1.5">
            <span>Votes / Day:</span>
            <input
              type="number"
              min={1}
              max={100}
              value={dailyLimit}
              onChange={(e) => {
                setDailyLimit(Math.max(1, Math.min(100, Number(e.target.value) || 10)));
                setDirty(true);
              }}
              className="w-14 bg-[#FFFDF9] border border-[#D9CBB9] rounded-lg px-2 py-1 text-xs font-mono font-bold text-[#2C1A10] text-center"
            />
          </label>

          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            disabled={saving}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-xs font-semibold text-[#4E3628] flex items-center gap-1.5 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Tallies</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() =>
              void persistHousemates(
                draftHousemates,
                dailyLimit,
                'Saved Housemate photos, names, & tallies live.'
              )
            }
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors ${
              dirty
                ? 'bg-[#6B3F23] hover:bg-[#57321B] text-[#FFFDF9] shadow-md'
                : 'bg-[#EFE7DA] hover:bg-[#E4D7C5] border border-[#D9CBB9] text-[#2C1A10]'
            }`}
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving...' : dirty ? 'Save Housemates & Sync' : 'Saved'}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 rounded-xl bg-[#2E6F40]/10 border border-[#2E6F40]/25 text-xs font-medium text-[#225430] flex items-center gap-2">
          <Check className="w-4 h-4" />
          <span>{feedback}</span>
        </div>
      )}
      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-[#C23B2B]/10 border border-[#C23B2B]/25 text-xs font-medium text-[#9E2B1E]">
          {error}
        </div>
      )}

      {/* Housemate Image URL + Rank Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {draftHousemates.map((hm, idx) => {
          const rank = rankedIds.get(hm.id) || idx + 1;
          return (
            <div
              key={hm.id}
              className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-4 flex items-start gap-3.5"
            >
              <div className="h-16 w-16 rounded-xl overflow-hidden border border-[#D9CBB9] bg-[#EFE7DA] shrink-0 flex items-center justify-center">
                {hm.imageUrl ? (
                  <img
                    src={hm.imageUrl}
                    alt={hm.name}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <ImageIcon className="w-5 h-5 text-[#9A7E6B]" />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-mono text-[#6B3F23] font-bold tabular-nums">
                    {rank === 1 && <Crown className="w-3.5 h-3.5 text-[#D97706]" />}
                    <span>Rank #{rank}</span>
                    <span aria-hidden="true">·</span>
                    <span>{hm.votes.toLocaleString()} votes</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftHousemates((prev) =>
                          prev.map((item) =>
                            item.id === hm.id ? { ...item, enabled: !item.enabled } : item
                          )
                        );
                        setDirty(true);
                      }}
                      className="h-7 px-2 rounded-lg bg-[#EFE7DA] hover:bg-[#E4D7C5] text-[11px] font-medium text-[#4E3628] transition-colors"
                    >
                      {hm.enabled ? 'Active' : 'Hidden'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftHousemates((prev) => prev.filter((item) => item.id !== hm.id));
                        setDirty(true);
                      }}
                      className="h-7 w-7 rounded-lg bg-[#EFE7DA] hover:bg-[#C23B2B]/15 text-[#6F5341] hover:text-[#C23B2B] flex items-center justify-center transition-colors"
                      title="Remove housemate"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={hm.name}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraftHousemates((prev) =>
                        prev.map((item) => (item.id === hm.id ? { ...item, name: val } : item))
                      );
                      setDirty(true);
                    }}
                    placeholder="Housemate Name"
                    className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-[#F6F1E9] border border-[#D9CBB9] text-sm font-semibold text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
                  />

                  <input
                    type="number"
                    min={0}
                    value={hm.votes}
                    onChange={(e) => {
                      const val = Math.max(0, Math.floor(Number(e.target.value) || 0));
                      setDraftHousemates((prev) =>
                        prev.map((item) => (item.id === hm.id ? { ...item, votes: val } : item))
                      );
                      setDirty(true);
                    }}
                    aria-label={`${hm.name} vote count`}
                    className="px-2.5 py-1.5 rounded-lg bg-[#F6F1E9] border border-[#D9CBB9] text-xs font-mono font-bold text-[#2C1A10] tabular-nums focus:outline-none focus:border-[#6B3F23]"
                  />
                </div>

                <input
                  type="url"
                  value={hm.imageUrl}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDraftHousemates((prev) =>
                      prev.map((item) => (item.id === hm.id ? { ...item, imageUrl: val } : item))
                    );
                    setDirty(true);
                  }}
                  placeholder="Paste Housemate Image URL (https://...)"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#F6F1E9] border border-[#D9CBB9] text-xs font-mono text-[#4E3628] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Add New Housemate Form */}
      <form
        onSubmit={handleAddCandidate}
        className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 flex flex-col sm:flex-row items-end gap-3"
      >
        <div className="flex-1 w-full">
          <label className="block text-xs font-medium text-[#4E3628] mb-1">
            Add New Housemate Name
          </label>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Full Name"
            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
          />
        </div>
        <div className="flex-1 w-full">
          <label className="block text-xs font-medium text-[#4E3628] mb-1">
            Image URL (Optional)
          </label>
          <input
            type="url"
            value={newImageUrl}
            onChange={(e) => setNewImageUrl(e.target.value)}
            placeholder="https://..."
            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-xs font-mono text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
          />
        </div>
        <button
          type="submit"
          disabled={saving || !newName.trim()}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] disabled:opacity-50 text-xs font-semibold text-[#FFFDF9] flex items-center gap-1.5 whitespace-nowrap transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>Add Housemate</span>
        </button>
      </form>

      {confirmReset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-bold text-[#2C1A10]">
              Reset All Housemate Votes?
            </h3>
            <p className="text-xs text-[#6F5341] leading-relaxed">
              This will set all housemates’ vote counts and today’s voter records back to 0.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="min-h-[38px] px-4 py-1.5 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] text-xs font-semibold text-[#4E3628]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleResetTallies()}
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#C23B2B] hover:bg-[#9E2B1E] text-xs font-semibold text-white"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
