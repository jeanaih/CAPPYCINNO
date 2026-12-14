import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bell,
  Check,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Film,
  Heart,
  KeyRound,
  Link2,
  ListVideo,
  Lock,
  LogOut,
  Plus,
  Radio,
  Save,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  Tv,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AnnouncementItem,
  EpisodeReplay,
  HousemateCandidate,
  LiveViewerStats,
  PlatformState,
  ReplayCategory,
  StreamChannel,
  StreamPlatform,
  StreamSource,
  StreamStatus,
  VotingState,
} from '../types/stream.ts';
import {
  PLATFORM_LABELS,
  detectPlatform,
  getAutoThumbnailUrl,
  parseAndBuildEmbed,
} from '../utils/embedParser.ts';
import {
  googleSheetsSignIn,
  googleSheetsSignOut,
  initGoogleSheetsAuth,
  pullStateFromSpreadsheet,
  pushLiveExtrasToSpreadsheet,
  pushStateToSpreadsheet,
} from '../utils/googleSheetsAuth.ts';
import {
  computeStateFingerprint,
  type SheetSyncExtras,
  type SheetsSyncConfig,
} from '../utils/sheetsSchema.ts';
import { AdminAnnouncementsTab, AdminHousematesTab } from './AdminCommunityTabs.tsx';
import { GoogleSheetsSyncPanel } from './GoogleSheetsSyncPanel.tsx';
import { LiveEmbedPlayer } from './LiveEmbedPlayer.tsx';

interface AdminStudioViewProps {
  state: PlatformState;
  adminToken: string;
  isDefaultPasscode: boolean;
  onLoginSuccess: (token: string, isDefault: boolean) => void;
  onLogout: () => void;
  onStatePublished: (nextState: PlatformState) => void;
  onPasscodeUpdated: () => void;
  announcements: AnnouncementItem[];
  onAnnouncementsUpdated: (next: AnnouncementItem[]) => void;
  liveViewers: LiveViewerStats;
  voting: VotingState;
  onVotingUpdated: (next: VotingState) => void;
}

const PLATFORM_OPTIONS: { value: StreamPlatform; label: string }[] = [
  { value: 'youtube', label: 'YouTube' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'twitch', label: 'Twitch' },
  { value: 'kick', label: 'Kick' },
  { value: 'vimeo', label: 'Vimeo' },
  { value: 'direct', label: 'Direct Stream (MP4/HLS)' },
  { value: 'custom', label: 'Custom Embed URL' },
];

const DEFAULT_PRIMETIME_COVER = '/src/assets/images/primetime_stream_cover_1797169991527.jpg';
const DEFAULT_EXTRA_COVER = '/src/assets/images/extra_stream_cover_1797169990757.jpg';
const DEFAULT_PRIMETIME_REPLAY_THUMB = '/src/assets/images/primetime_replay_thumb_1797169991416.jpg';
const DEFAULT_EXTRA_REPLAY_THUMB = '/src/assets/images/extra_replay_thumb_1797169992574.jpg';

const DEFAULT_SHEETS_CONFIG: SheetsSyncConfig = {
  spreadsheetId: '',
  spreadsheetUrl: '',
  spreadsheetTitle: '',
  autoPullEnabled: true,
  autoPushEnabled: false,
  pendingAdminPush: false,
  lastSyncedAt: '',
  lastSyncDirection: '',
  lastSyncMessage: '',
  publicAccessOk: null,
};

const QueueAddForm: React.FC<{ onAdd: (rawUrl: string, label: string) => void }> = ({ onAdd }) => {
  const [url, setUrl] = React.useState('');
  const [label, setLabel] = React.useState('');
  return (
    <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#E8DDD0]">
      <input
        type="text"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="Label (e.g. Backup Link 2)"
        className="flex-1 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
      />
      <input
        type="text"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="Paste YouTube / stream URL"
        className="flex-[2] min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm font-mono text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
      />
      <button
        type="button"
        disabled={!url.trim()}
        onClick={() => {
          if (!url.trim()) return;
          onAdd(url.trim(), label.trim());
          setUrl('');
          setLabel('');
        }}
        className="min-h-[40px] px-4 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] disabled:opacity-40 text-xs font-semibold text-[#FFFDF9] flex items-center gap-1.5 shrink-0 transition-colors"
      >
        <Plus className="w-4 h-4" />
        Add to Queue
      </button>
    </div>
  );
};

export const AdminStudioView: React.FC<AdminStudioViewProps> = ({
  state,
  adminToken,
  isDefaultPasscode,
  onLoginSuccess,
  onLogout,
  onStatePublished,
  onPasscodeUpdated,
  announcements,
  onAnnouncementsUpdated,
  liveViewers,
  voting,
  onVotingUpdated,
}) => {
  const [activeAdminTab, setActiveAdminTab] = useState<
    'livestreams' | 'replays' | 'announcements' | 'voting' | 'sheets'
  >('livestreams');
  const [sheetsConfig, setSheetsConfig] = useState<SheetsSyncConfig>(DEFAULT_SHEETS_CONFIG);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [isSigningInGoogle, setIsSigningInGoogle] = useState<boolean>(false);
  const [showQuickPushConfirm, setShowQuickPushConfirm] = useState<boolean>(false);
  const [pushingQuick, setPushingQuick] = useState<boolean>(false);
  const lastSheetFingerprintRef = useRef<string>('');
  const pushCooldownUntilRef = useRef<number>(0);
  const lastExtrasPushAtRef = useRef<number>(0);
  const lastExtrasKeyRef = useRef<string>('');
  const draftVersionRef = useRef<number>(0);
  const lastTextInteractionRef = useRef<number>(0);
  const heartbeatSentAtRef = useRef<number>(0);
  const [blurTick, setBlurTick] = useState<number>(0);
  const [passcodeInput, setPasscodeInput] = useState<string>('');
  const [loginError, setLoginError] = useState<string>('');
  const [loggingIn, setLoggingIn] = useState<boolean>(false);

  const [draft, setDraft] = useState<PlatformState>(() => structuredClone(state));
  const [editingChannelId, setEditingChannelId] = useState<string>(state.activeChannelId);
  const [previewSourceId, setPreviewSourceId] = useState<string>('');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [saveFeedback, setSaveFeedback] = useState<string>('');
  const [saveError, setSaveError] = useState<string>('');

  const [newUrl, setNewUrl] = useState<string>('');
  const [newPlatform, setNewPlatform] = useState<StreamPlatform>('youtube');
  const [autoDetected, setAutoDetected] = useState<boolean>(true);
  const [newLabel, setNewLabel] = useState<string>('');
  const [newQuality, setNewQuality] = useState<string>('1080p HD');
  const [newNotes, setNewNotes] = useState<string>('');

  const [replayCategoryFilter, setReplayCategoryFilter] = useState<'all' | ReplayCategory>('all');
  const [replaySearch, setReplaySearch] = useState<string>('');
  const [repTitle, setRepTitle] = useState<string>('');
  const [repCategory, setRepCategory] = useState<ReplayCategory>('primetime');
  const [repEpisodeLabel, setRepEpisodeLabel] = useState<string>('');
  const [repDuration, setRepDuration] = useState<string>('Full Episode');
  const [repUrl, setRepUrl] = useState<string>('');
  const [repThumb, setRepThumb] = useState<string>('');
  const [repDescription, setRepDescription] = useState<string>('');

  const [showSecurityPanel, setShowSecurityPanel] = useState<boolean>(false);
  const [currentPasscode, setCurrentPasscode] = useState<string>('');
  const [nextPasscode, setNextPasscode] = useState<string>('');
  const [securityMsg, setSecurityMsg] = useState<string>('');
  const [securityErr, setSecurityErr] = useState<string>('');

  const isTextInputFocused = () => {
    if (typeof document === 'undefined') return false;
    const el = document.activeElement;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  };

  const signalAdminEditing = (forceHeartbeat = false) => {
    const now = Date.now();
    lastTextInteractionRef.current = now;
    pushCooldownUntilRef.current = now + 25000;
    if (!adminToken) return;
    if (forceHeartbeat || now - heartbeatSentAtRef.current > 8000) {
      heartbeatSentAtRef.current = now;
      void fetch('/api/admin/editing-heartbeat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }).catch(() => undefined);
    }
  };

  useEffect(() => {
    if (
      !hasUnsavedChanges &&
      !saving &&
      !isTextInputFocused() &&
      Date.now() - lastTextInteractionRef.current > 4000
    ) {
      setDraft(structuredClone(state));
    }
  }, [state, hasUnsavedChanges, saving]);

  // Keep server Auto-Pull paused while Admin is actively working in Livestreams or Replays tabs
  useEffect(() => {
    if (!adminToken || activeAdminTab === 'sheets') return;
    signalAdminEditing(true);
    const interval = window.setInterval(() => {
      signalAdminEditing(true);
    }, 12000);
    return () => window.clearInterval(interval);
  }, [adminToken, activeAdminTab]);

  useEffect(() => {
    const unsubscribe = initGoogleSheetsAuth(
      (user, token) => {
        setGoogleUser(user);
        setGoogleToken(token);
      },
      () => {
        setGoogleUser(null);
        setGoogleToken(null);
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!adminToken) return;
    let active = true;
    void fetch('/api/admin/sheets/config', {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
      .then((res) => (res.ok ? (res.json() as Promise<SheetsSyncConfig>) : null))
      .then((cfg) => {
        if (active && cfg) setSheetsConfig(cfg);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [adminToken]);

  const editingChannel: StreamChannel = useMemo(() => {
    return draft.channels.find((c) => c.id === editingChannelId) || draft.channels[0];
  }, [draft, editingChannelId]);

  const parsedNewLink = useMemo(() => {
    if (!newUrl.trim()) return null;
    return parseAndBuildEmbed({
      rawUrl: newUrl,
      preferredPlatform: autoDetected ? undefined : newPlatform,
      liveLock: editingChannel?.liveLock ?? true,
      muted: true,
    });
  }, [newUrl, newPlatform, autoDetected, editingChannel?.liveLock]);

  const parsedReplayLink = useMemo(() => {
    if (!repUrl.trim()) return null;
    return parseAndBuildEmbed({
      rawUrl: repUrl,
      liveLock: false,
      muted: true,
    });
  }, [repUrl]);

  const previewSources = useMemo(() => {
    if (!editingChannel) return [];
    return editingChannel.sources.filter((s) => s.rawUrl.trim().length > 0);
  }, [editingChannel]);

  const activePreviewSource = useMemo(() => {
    if (!editingChannel || previewSources.length === 0) return null;
    return (
      previewSources.find((s) => s.id === previewSourceId) ||
      previewSources.find((s) => s.id === editingChannel.defaultSourceId) ||
      previewSources[0]
    );
  }, [editingChannel, previewSources, previewSourceId]);

  const updateDraft = (updater: (prev: PlatformState) => PlatformState) => {
    draftVersionRef.current += 1;
    signalAdminEditing();
    setDraft((prev) => updater(prev));
    setHasUnsavedChanges(true);
    setSaveFeedback('');
    setSaveError('');
  };

  const updateChannel = (channelId: string, updater: (ch: StreamChannel) => StreamChannel) => {
    updateDraft((prev) => ({
      ...prev,
      channels: prev.channels.map((ch) => (ch.id === channelId ? updater(ch) : ch)),
    }));
  };

  const saveSheetsConfig = async (
    patch: Partial<SheetsSyncConfig>
  ): Promise<SheetsSyncConfig | null> => {
    if (!adminToken) return null;
    try {
      const res = await fetch('/api/admin/sheets/config', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(patch),
      });
      if (!res.ok) return null;
      const updated = (await res.json()) as SheetsSyncConfig;
      setSheetsConfig(updated);
      return updated;
    } catch {
      return null;
    }
  };

  const handleGoogleSignIn = async (offerPushIfPending = false) => {
    setIsSigningInGoogle(true);
    setSaveError('');
    try {
      const { user, accessToken } = await googleSheetsSignIn();
      setGoogleUser(user);
      setGoogleToken(accessToken);
      if (
        offerPushIfPending &&
        sheetsConfig.spreadsheetId &&
        (sheetsConfig.pendingAdminPush || !sheetsConfig.lastSyncedAt)
      ) {
        setShowQuickPushConfirm(true);
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Google Sign-In cancelled or failed.');
    } finally {
      setIsSigningInGoogle(false);
    }
  };

  const extrasSnapshot: SheetSyncExtras = useMemo(
    () => ({
      announcements,
      viewers: liveViewers,
      housemates: voting.housemates,
    }),
    [announcements, liveViewers, voting.housemates]
  );

  const syncExtrasToSheet = async (overrideExtras?: Partial<SheetSyncExtras>) => {
    if (
      !googleToken ||
      !sheetsConfig.spreadsheetId ||
      !sheetsConfig.autoPushEnabled ||
      sheetsConfig.pendingAdminPush
    ) {
      return;
    }
    const payload: SheetSyncExtras = {
      announcements: overrideExtras?.announcements ?? announcements,
      viewers: overrideExtras?.viewers ?? liveViewers,
      housemates: overrideExtras?.housemates ?? voting.housemates,
    };
    try {
      lastExtrasPushAtRef.current = Date.now();
      await pushLiveExtrasToSpreadsheet(
        sheetsConfig.spreadsheetId,
        draft.channels,
        payload,
        googleToken
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('401')) {
        setGoogleToken(null);
      }
    }
  };

  const handleApplyPulledExtras = async (payload: {
    announcements?: AnnouncementItem[] | null;
    housemates?: HousemateCandidate[] | null;
    voting?: VotingState;
  }) => {
    if (payload.voting) {
      onVotingUpdated(payload.voting);
      if (payload.announcements) {
        onAnnouncementsUpdated(payload.announcements);
      }
      return;
    }
    if (adminToken && Array.isArray(payload.announcements)) {
      try {
        const res = await fetch('/api/admin/announcements', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ announcements: payload.announcements }),
        });
        if (res.ok) {
          const data = (await res.json()) as { announcements?: AnnouncementItem[] };
          if (Array.isArray(data.announcements)) {
            onAnnouncementsUpdated(data.announcements);
          }
        }
      } catch {
        // Ignore transient sync failure
      }
    }
    if (adminToken && Array.isArray(payload.housemates)) {
      try {
        const res = await fetch('/api/admin/voting', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            dailyVoteLimit: voting.dailyVoteLimit,
            housemates: payload.housemates,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as VotingState;
          if (Array.isArray(data.housemates)) {
            onVotingUpdated(data);
          }
        }
      } catch {
        // Ignore transient sync failure
      }
    }
  };

  const handleQuickPushProceed = async () => {
    if (!googleToken || !sheetsConfig.spreadsheetId) return;
    setShowQuickPushConfirm(false);
    setPushingQuick(true);
    setSaveError('');
    pushCooldownUntilRef.current = Date.now() + 20000;
    try {
      const pushed = await pushStateToSpreadsheet(
        sheetsConfig.spreadsheetId,
        draft,
        googleToken,
        extrasSnapshot
      );
      lastSheetFingerprintRef.current = computeStateFingerprint(draft);
      lastExtrasPushAtRef.current = Date.now();
      pushCooldownUntilRef.current = Date.now() + 20000;
      await saveSheetsConfig({
        spreadsheetId: pushed.spreadsheetId,
        spreadsheetUrl: pushed.spreadsheetUrl,
        spreadsheetTitle: pushed.title,
        autoPullEnabled: true,
        autoPushEnabled: true,
        pendingAdminPush: false,
        lastSyncedAt: new Date().toISOString(),
        lastSyncDirection: 'push',
        lastSyncMessage: 'Pushed Admin changes → Google Sheets (2-way auto-sync active)',
      });
      setSaveFeedback(
        `Synced all Livestreams, Links, ${draft.replays?.length || 0} Replays, Viewers & Votes to "${pushed.title}" — Auto-Push is now active.`
      );
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to push changes to Google Sheets.');
    } finally {
      setPushingQuick(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await googleSheetsSignOut();
    setGoogleUser(null);
    setGoogleToken(null);
  };

  const persistState = async (
    payload: PlatformState,
    options?: { skipAutoPush?: boolean }
  ): Promise<void> => {
    if (!adminToken) return;
    const savedVersion = draftVersionRef.current;
    setSaving(true);
    setSaveError('');
    try {
      const res = await fetch('/api/admin/streams', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as PlatformState & { error?: string };
      if (!res.ok) {
        if (res.status === 401) {
          onLogout();
        }
        setSaveError(data.error || 'Failed to save changes.');
        return;
      }
      // Never overwrite what the user typed while the network save was still in flight
      if (draftVersionRef.current === savedVersion) {
        if (!isTextInputFocused()) {
          setDraft(structuredClone(data));
        }
        setHasUnsavedChanges(false);
      }
      onStatePublished(data);

      if (!options?.skipAutoPush && sheetsConfig.spreadsheetId) {
        setSheetsConfig((prev) => ({ ...prev, pendingAdminPush: true }));

        if (!googleToken) {
          setSaveFeedback(
            `Saved live — click "Connect Google & Sync Sheet" above to push this edit to "${
              sheetsConfig.spreadsheetTitle || 'cappystream'
            }".`
          );
          return;
        }
        if (sheetsConfig.autoPushEnabled) {
          pushCooldownUntilRef.current = Date.now() + 20000;
          try {
            await pushStateToSpreadsheet(
              sheetsConfig.spreadsheetId,
              data,
              googleToken,
              extrasSnapshot
            );
            lastSheetFingerprintRef.current = computeStateFingerprint(data);
            lastExtrasPushAtRef.current = Date.now();
            pushCooldownUntilRef.current = Date.now() + 20000;
            await saveSheetsConfig({
              pendingAdminPush: false,
              lastSyncedAt: new Date().toISOString(),
              lastSyncDirection: 'push',
              lastSyncMessage: 'Auto-pushed Admin edit → Google Sheets',
            });
            setSaveFeedback(
              `Synced live + mirrored to "${sheetsConfig.spreadsheetTitle || 'cappystream'}"`
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : '';
            if (msg.includes('401') || msg.toLowerCase().includes('auth') || msg.toLowerCase().includes('credential')) {
              setGoogleToken(null);
              setSaveFeedback('Saved live — Google session expired, reconnect Google above to push.');
            } else {
              setSaveFeedback('Saved live (Google Sheet auto-push failed — click Push Pending above)');
            }
          }
        } else {
          setSaveFeedback('Saved live — Auto-Push is off in Google Sheets DB.');
        }
      } else {
        setSaveFeedback('Synced live to cappycinno stream');
      }
    } catch {
      setSaveError('Network error while saving.');
    } finally {
      setSaving(false);
    }
  };

  const latestDraftRef = useRef<PlatformState>(draft);
  latestDraftRef.current = draft;
  const hasUnsavedRef = useRef<boolean>(hasUnsavedChanges);
  hasUnsavedRef.current = hasUnsavedChanges;
  const adminTokenRef = useRef<string>(adminToken);
  adminTokenRef.current = adminToken;
  const onStatePublishedRef = useRef(onStatePublished);
  onStatePublishedRef.current = onStatePublished;

  useEffect(() => {
    if (!hasUnsavedChanges || !adminToken) return;
    // Wait longer (2.2s) if user is actively focused inside a text input/textarea so we never push half-typed text;
    // flush promptly (350ms) when toggling buttons or right after leaving a text field.
    const delayMs = isTextInputFocused() ? 2200 : 350;
    const timer = window.setTimeout(() => {
      void persistState(draft);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [draft, hasUnsavedChanges, adminToken, blurTick]);

  // Flush any pending unsaved Admin changes if the user switches back to View Site or leaves before autosave fires
  useEffect(() => {
    const flushPendingSave = () => {
      if (!hasUnsavedRef.current || !adminTokenRef.current) return;
      const snapshot = latestDraftRef.current;
      hasUnsavedRef.current = false;
      onStatePublishedRef.current(snapshot);
      void fetch('/api/admin/streams', {
        method: 'PUT',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminTokenRef.current}`,
        },
        body: JSON.stringify(snapshot),
      })
        .then((res) => (res.ok ? (res.json() as Promise<PlatformState>) : null))
        .then((saved) => {
          if (saved?.channels?.length) {
            onStatePublishedRef.current(saved);
          }
        })
        .catch(() => undefined);
    };

    const handlePageHide = () => flushPendingSave();
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      flushPendingSave();
    };
  }, []);

  // Throttled Auto-Sync of LiveViewers, HousemateVotes & Announcements to Google Sheets
  useEffect(() => {
    if (
      !adminToken ||
      !googleToken ||
      !sheetsConfig.spreadsheetId ||
      !sheetsConfig.autoPushEnabled ||
      sheetsConfig.pendingAdminPush
    ) {
      return;
    }

    const nextKey = JSON.stringify({
      c: liveViewers.channelCounts,
      t: liveViewers.totalActiveViewers,
      v: voting.totalVotesCast,
      vu: voting.updatedAt,
      a: announcements.length,
    });

    if (!lastExtrasKeyRef.current) {
      lastExtrasKeyRef.current = nextKey;
      return;
    }
    if (nextKey === lastExtrasKeyRef.current) return;

    const elapsed = Date.now() - lastExtrasPushAtRef.current;
    const waitMs = elapsed >= 6000 ? 600 : 6000 - elapsed;

    const timer = window.setTimeout(() => {
      if (Date.now() < pushCooldownUntilRef.current) return;
      lastExtrasKeyRef.current = nextKey;
      lastExtrasPushAtRef.current = Date.now();
      void pushLiveExtrasToSpreadsheet(
        sheetsConfig.spreadsheetId,
        draft.channels,
        {
          announcements,
          viewers: liveViewers,
          housemates: voting.housemates,
        },
        googleToken
      ).catch((err) => {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('401')) setGoogleToken(null);
      });
    }, waitMs);

    return () => window.clearTimeout(timer);
  }, [
    adminToken,
    googleToken,
    sheetsConfig.spreadsheetId,
    sheetsConfig.autoPushEnabled,
    sheetsConfig.pendingAdminPush,
    liveViewers,
    voting.totalVotesCast,
    voting.updatedAt,
    voting.housemates,
    announcements,
    draft.channels,
  ]);

  // Authenticated Google Sheets Auto-Pull (never runs while user is editing in Livestreams/Replays/Community tabs)
  useEffect(() => {
    if (
      !adminToken ||
      !googleToken ||
      !sheetsConfig.spreadsheetId ||
      !sheetsConfig.autoPullEnabled ||
      sheetsConfig.pendingAdminPush ||
      activeAdminTab !== 'sheets' ||
      hasUnsavedChanges ||
      saving ||
      pushingQuick ||
      isTextInputFocused()
    ) {
      return;
    }

    const timer = window.setInterval(async () => {
      if (Date.now() < pushCooldownUntilRef.current) return;
      if (isTextInputFocused()) return;
      try {
        const { nextState, announcements: pulledAnns, housemates: pulledHousemates } =
          await pullStateFromSpreadsheet(sheetsConfig.spreadsheetId, state, googleToken, {
            preserveReplaysIfEmpty: true,
          });
        const sheetFp = computeStateFingerprint(nextState);
        if (!lastSheetFingerprintRef.current) {
          lastSheetFingerprintRef.current = sheetFp;
          return;
        }
        if (
          sheetFp !== lastSheetFingerprintRef.current &&
          sheetFp !== computeStateFingerprint(state)
        ) {
          lastSheetFingerprintRef.current = sheetFp;
          await persistState(nextState, { skipAutoPush: true });
          await handleApplyPulledExtras({
            announcements: pulledAnns,
            housemates: pulledHousemates,
          });
          await saveSheetsConfig({
            lastSyncedAt: new Date().toISOString(),
            lastSyncDirection: 'auto-pull',
            lastSyncMessage: 'Auto-pulled Google Sheet edit → all viewers',
          });
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 8000);

    return () => window.clearInterval(timer);
  }, [
    adminToken,
    googleToken,
    sheetsConfig.spreadsheetId,
    sheetsConfig.autoPullEnabled,
    sheetsConfig.pendingAdminPush,
    activeAdminTab,
    hasUnsavedChanges,
    saving,
    pushingQuick,
    state,
  ]);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setLoggingIn(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = (await res.json()) as {
        token?: string;
        isDefaultPasscode?: boolean;
        error?: string;
      };
      if (!res.ok || !data.token) {
        setLoginError(data.error || 'Failed to sign in.');
        return;
      }
      setPasscodeInput('');
      onLoginSuccess(data.token, Boolean(data.isDefaultPasscode));
    } catch {
      setLoginError('Network error while signing in.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handlePublish = async () => {
    let payloadToSave = draft;

    if (
      activeAdminTab === 'livestreams' &&
      editingChannel &&
      newUrl.trim() &&
      parsedNewLink?.isValid
    ) {
      const detected = autoDetected ? parsedNewLink.platform : newPlatform;
      const altIndex = editingChannel.sources.length;
      const label =
        newLabel.trim() ||
        (altIndex === 0 ? 'Main Embed Link' : `Alternate Link ${altIndex}`);
      const sourceId = `srv-${Date.now()}`;
      const newSource: StreamSource = {
        id: sourceId,
        label,
        rawUrl: newUrl.trim(),
        platform: detected,
        qualityLabel: newQuality.trim() || 'Auto',
        enabled: true,
        notes: newNotes.trim(),
      };
      payloadToSave = {
        ...draft,
        channels: draft.channels.map((ch) =>
          ch.id === editingChannel.id
            ? {
                ...ch,
                defaultSourceId: ch.defaultSourceId || sourceId,
                sources: [...ch.sources, newSource],
              }
            : ch
        ),
      };
      setPreviewSourceId(sourceId);
      setNewUrl('');
      setNewLabel('');
      setNewNotes('');
      setAutoDetected(true);
    }

    await persistState(payloadToSave);
  };

  const handleAddSource = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingChannel || !parsedNewLink?.isValid) return;

    const detected = autoDetected ? parsedNewLink.platform : newPlatform;
    const altIndex = editingChannel.sources.length;
    const label =
      newLabel.trim() ||
      (altIndex === 0 ? 'Main Embed Link' : `Alternate Link ${altIndex}`);
    const sourceId = `srv-${Date.now()}`;

    const newSource: StreamSource = {
      id: sourceId,
      label,
      rawUrl: newUrl.trim(),
      platform: detected,
      qualityLabel: newQuality.trim() || 'Auto',
      enabled: true,
      notes: newNotes.trim(),
    };

    const nextDraft: PlatformState = {
      ...draft,
      channels: draft.channels.map((ch) =>
        ch.id === editingChannel.id
          ? {
              ...ch,
              defaultSourceId: ch.defaultSourceId || sourceId,
              sources: [...ch.sources, newSource],
            }
          : ch
      ),
    };

    draftVersionRef.current += 1;
    signalAdminEditing();
    setDraft(nextDraft);
    setHasUnsavedChanges(false);
    setPreviewSourceId(sourceId);
    setNewUrl('');
    setNewLabel('');
    setNewNotes('');
    setAutoDetected(true);
    void persistState(nextDraft);
  };

  const handleCreateChannel = () => {
    const newId = `channel-${Date.now()}`;
    const isEven = draft.channels.length % 2 === 0;
    const nextChannel: StreamChannel = {
      id: newId,
      title: `Live Stream ${draft.channels.length + 1}`,
      subtitle: 'Simultaneous live broadcast stream.',
      categoryTag: 'Live Feed',
      thumbnailUrl: isEven ? DEFAULT_PRIMETIME_COVER : DEFAULT_EXTRA_COVER,
      status: 'live',
      liveLock: true,
      standbyMessage: 'Stream is preparing to go live. Please stay tuned.',
      defaultSourceId: '',
      sources: [],
      updatedAt: new Date().toISOString(),
    };

    const nextDraft: PlatformState = {
      ...draft,
      channels: [...draft.channels, nextChannel],
    };
    draftVersionRef.current += 1;
    signalAdminEditing();
    setDraft(nextDraft);
    setEditingChannelId(newId);
    setHasUnsavedChanges(false);
    void persistState(nextDraft);
  };

  const handleDeleteChannel = (channelId: string) => {
    if (draft.channels.length <= 1) return;
    const remaining = draft.channels.filter((c) => c.id !== channelId);
    const nextDraft: PlatformState = {
      ...draft,
      activeChannelId:
        draft.activeChannelId === channelId ? remaining[0].id : draft.activeChannelId,
      channels: remaining,
    };
    draftVersionRef.current += 1;
    signalAdminEditing();
    setDraft(nextDraft);
    if (editingChannelId === channelId) {
      setEditingChannelId(remaining[0].id);
    }
    setHasUnsavedChanges(false);
    void persistState(nextDraft);
  };

  const moveSource = (index: number, direction: -1 | 1) => {
    if (!editingChannel) return;
    const target = index + direction;
    if (target < 0 || target >= editingChannel.sources.length) return;
    const nextSources = [...editingChannel.sources];
    const [moved] = nextSources.splice(index, 1);
    nextSources.splice(target, 0, moved);

    const nextDraft: PlatformState = {
      ...draft,
      channels: draft.channels.map((ch) =>
        ch.id === editingChannel.id ? { ...ch, sources: nextSources } : ch
      ),
    };
    draftVersionRef.current += 1;
    signalAdminEditing();
    setDraft(nextDraft);
    setHasUnsavedChanges(false);
    void persistState(nextDraft);
  };

  const handleAddReplay = (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedReplayLink?.isValid || !repTitle.trim()) return;

    const fallbackThumb =
      repCategory === 'extra'
        ? draft.channels[1]?.thumbnailUrl || DEFAULT_EXTRA_REPLAY_THUMB
        : draft.channels[0]?.thumbnailUrl || DEFAULT_PRIMETIME_REPLAY_THUMB;
    const autoThumb = repThumb.trim() || getAutoThumbnailUrl(repUrl, fallbackThumb);

    const newReplay: EpisodeReplay = {
      id: `rep-${Date.now()}`,
      title: repTitle.trim(),
      category: repCategory,
      episodeLabel: repEpisodeLabel.trim() || 'Full Episode',
      durationLabel: repDuration.trim() || 'Replay',
      rawUrl: repUrl.trim(),
      platform: parsedReplayLink.platform,
      thumbnailUrl: autoThumb,
      description: repDescription.trim(),
      enabled: true,
      createdAt: new Date().toISOString(),
    };

    const nextDraft: PlatformState = {
      ...draft,
      replays: [newReplay, ...(draft.replays || [])],
    };

    draftVersionRef.current += 1;
    signalAdminEditing();
    setDraft(nextDraft);
    setHasUnsavedChanges(false);
    setRepTitle('');
    setRepEpisodeLabel('');
    setRepUrl('');
    setRepThumb('');
    setRepDescription('');
    void persistState(nextDraft);
  };

  const handlePasscodeChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityMsg('');
    setSecurityErr('');
    try {
      const res = await fetch('/api/admin/passcode', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ currentPasscode, newPasscode: nextPasscode }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setSecurityErr(data.error || 'Could not update passcode.');
        return;
      }
      setCurrentPasscode('');
      setNextPasscode('');
      setSecurityMsg('Admin passcode updated.');
      onPasscodeUpdated();
    } catch {
      setSecurityErr('Network error updating passcode.');
    }
  };

  const filteredReplays = useMemo(() => {
    const list = draft.replays || [];
    const q = replaySearch.trim().toLowerCase();
    return list.filter((r) => {
      if (replayCategoryFilter !== 'all' && r.category !== replayCategoryFilter) {
        return false;
      }
      if (q) {
        const hay = `${r.title} ${r.episodeLabel} ${r.rawUrl}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [draft.replays, replayCategoryFilter, replaySearch]);

  // Sign-In Gate
  if (!adminToken) {
    return (
      <main className="mx-auto max-w-md px-4 py-14 sm:py-20">
        <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-6 sm:p-8 shadow-[0_14px_40px_rgba(44,26,16,0.08)]">
          <div className="flex items-center gap-3 mb-4">
            <div className="h-10 w-10 rounded-xl bg-[#EFE7DA] border border-[#D9CBB9] flex items-center justify-center">
              <KeyRound className="w-5 h-5 text-[#6B3F23]" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-[#2C1A10]">
                Admin Studio
              </h1>
              <p className="text-xs text-[#6F5341]">
                Manage livestreams, alternate links, and episode replays
              </p>
            </div>
          </div>

          <form onSubmit={handleAdminLogin} className="space-y-4 mt-6">
            <div>
              <label
                htmlFor="admin-passcode"
                className="block text-xs font-medium text-[#4E3628] mb-1.5"
              >
                Admin Passcode
              </label>
              <input
                id="admin-passcode"
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Enter admin passcode"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                required
              />
            </div>

            {isDefaultPasscode && (
              <p className="text-xs text-[#6F5341] leading-relaxed">
                You are using the default passcode. Please change it inside Security after signing in.
              </p>
            )}

            {loginError && (
              <div className="flex items-center gap-2 text-xs text-[#C23B2B]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{loginError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] disabled:opacity-60 text-sm font-semibold text-[#FFFDF9] transition-colors"
            >
              {loggingIn ? 'Signing In...' : 'Unlock Admin Studio'}
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main
      onFocusCapture={() => signalAdminEditing()}
      onInputCapture={() => signalAdminEditing()}
      onBlurCapture={() => {
        window.setTimeout(() => {
          if (hasUnsavedChanges) {
            setBlurTick((t) => t + 1);
          }
        }, 40);
      }}
      className="mx-auto max-w-7xl px-4 sm:px-6 py-6 sm:py-8 pb-20"
    >
      {/* Studio Action Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#DFD3C3]">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#2C1A10] tracking-tight">
            Admin Studio
          </h1>
          <p className="text-sm text-[#6F5341] mt-1">
            Manage simultaneous Livestreams (Main + Alternate Links) and Episode Replays.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowSecurityPanel((prev) => !prev)}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-xs font-medium text-[#2C1A10] flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4 text-[#6B3F23]" />
            <span>Security</span>
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-xs font-medium text-[#6F5341] hover:text-[#2C1A10] flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>

          <button
            type="button"
            onClick={handlePublish}
            disabled={saving}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
              hasUnsavedChanges
                ? 'bg-[#6B3F23] hover:bg-[#57321B] text-[#FFFDF9] shadow-md'
                : 'bg-[#EFE7DA] hover:bg-[#E4D7C5] border border-[#D9CBB9] text-[#2C1A10]'
            }`}
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Syncing...' : hasUnsavedChanges ? 'Save & Sync' : 'Synced Live'}</span>
          </button>
        </div>
      </div>

      {/* Top Admin Section Switcher */}
      <div className="mt-5 flex flex-wrap items-center gap-2 p-1 rounded-xl bg-[#EFE7DA] border border-[#DFD3C3] w-fit">
        <button
          type="button"
          onClick={() => setActiveAdminTab('livestreams')}
          className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
            activeAdminTab === 'livestreams'
              ? 'bg-[#6B3F23] text-[#FFFDF9]'
              : 'text-[#6F5341] hover:text-[#2C1A10]'
          }`}
        >
          <Tv className="w-4 h-4" />
          <span>Livestreams ({draft.channels.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveAdminTab('replays')}
          className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
            activeAdminTab === 'replays'
              ? 'bg-[#6B3F23] text-[#FFFDF9]'
              : 'text-[#6F5341] hover:text-[#2C1A10]'
          }`}
        >
          <Film className="w-4 h-4" />
          <span>Episode Replays ({draft.replays?.length || 0})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveAdminTab('announcements')}
          className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
            activeAdminTab === 'announcements'
              ? 'bg-[#6B3F23] text-[#FFFDF9]'
              : 'text-[#6F5341] hover:text-[#2C1A10]'
          }`}
        >
          <Bell className="w-4 h-4" />
          <span>Announcements ({announcements.filter((a) => a.enabled).length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveAdminTab('voting')}
          className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
            activeAdminTab === 'voting'
              ? 'bg-[#6B3F23] text-[#FFFDF9]'
              : 'text-[#6F5341] hover:text-[#2C1A10]'
          }`}
        >
          <Heart className="w-4 h-4" />
          <span>Housemates Voting ({voting.housemates.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveAdminTab('sheets')}
          className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
            activeAdminTab === 'sheets'
              ? 'bg-[#6B3F23] text-[#FFFDF9]'
              : 'text-[#6F5341] hover:text-[#2C1A10]'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>Google Sheets DB</span>
          {sheetsConfig.spreadsheetId && (
            <span
              className={`h-2 w-2 rounded-full ${
                activeAdminTab === 'sheets' ? 'bg-[#A7F3D0]' : 'bg-[#2E6F40]'
              }`}
            />
          )}
        </button>
      </div>

      {/* Compact Google Sheets Sync Bar (visible across all tabs so Auto-Push status is always clear) */}
      {sheetsConfig.spreadsheetId && activeAdminTab !== 'sheets' && (
        <div
          className={`mt-4 px-4 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs ${
            googleToken && sheetsConfig.autoPushEnabled && !sheetsConfig.pendingAdminPush
              ? 'bg-[#2E6F40]/8 border-[#2E6F40]/25 text-[#225430]'
              : 'bg-[#EFE7DA] border-[#D9CBB9] text-[#4E3628]'
          }`}
        >
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            {!googleToken ? (
              <span>
                <strong>
                  {sheetsConfig.pendingAdminPush
                    ? 'Admin Changes Waiting for Sync:'
                    : 'Auto-Push Paused:'}
                </strong>{' '}
                Connect Google once in this tab to push your edits &amp; replays straight to{' '}
                <strong>{sheetsConfig.spreadsheetTitle || 'cappystream'}</strong>.
              </span>
            ) : sheetsConfig.pendingAdminPush ? (
              <span>
                <strong>Pending Admin Data Ready:</strong> Push your latest Livestreams &amp;{' '}
                {draft.replays?.length || 0} Replays to{' '}
                <strong>{sheetsConfig.spreadsheetTitle || 'cappystream'}</strong> now.
              </span>
            ) : (
              <span>
                <strong>2-Way Sync Active ({sheetsConfig.spreadsheetTitle || 'cappystream'}):</strong>{' '}
                {sheetsConfig.autoPushEnabled
                  ? 'Every edit here automatically updates your Google Sheet.'
                  : 'Connected — enable Auto-Push in Google Sheets DB to mirror edits automatically.'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!googleToken ? (
              <button
                type="button"
                disabled={isSigningInGoogle}
                onClick={() => void handleGoogleSignIn(true)}
                className="min-h-[34px] px-3.5 py-1.5 rounded-lg bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] transition-colors disabled:opacity-60"
              >
                {isSigningInGoogle ? 'Connecting...' : 'Connect Google & Sync Sheet'}
              </button>
            ) : sheetsConfig.pendingAdminPush ? (
              <button
                type="button"
                disabled={pushingQuick}
                onClick={() => setShowQuickPushConfirm(true)}
                className="min-h-[34px] px-3.5 py-1.5 rounded-lg bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] transition-colors disabled:opacity-60"
              >
                {pushingQuick ? 'Pushing...' : 'Push Pending Edits → Sheet'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveAdminTab('sheets')}
                className="min-h-[32px] px-3 py-1 rounded-lg border border-[#2E6F40]/30 bg-white/70 hover:bg-white text-[11px] font-semibold text-[#225430] transition-colors"
              >
                Sheet Controls
              </button>
            )}
          </div>
        </div>
      )}

      {/* Feedback Banners */}
      {(saveFeedback || saveError) && (
        <div
          className={`mt-4 px-4 py-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
            saveError
              ? 'bg-[#C23B2B]/10 border-[#C23B2B]/30 text-[#9B291C]'
              : 'bg-[#2E6F40]/10 border-[#2E6F40]/30 text-[#225430]'
          }`}
        >
          {saveError ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <Check className="w-4 h-4 shrink-0" />
          )}
          <span>{saveError || saveFeedback}</span>
        </div>
      )}

      {/* Security / Brand Drawer */}
      {showSecurityPanel && (
        <div className="mt-5 rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5">
          <h2 className="font-display text-sm font-semibold text-[#2C1A10] mb-3">
            Platform Brand & Admin Passcode
          </h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <label className="block text-xs font-medium text-[#6F5341] mb-1.5">
                Accessible Platform Title
              </label>
              <input
                type="text"
                value={draft.platformTitle}
                onChange={(e) =>
                  updateDraft((prev) => ({ ...prev, platformTitle: e.target.value }))
                }
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
                placeholder="cappycinno stream"
              />
            </div>

            <form
              onSubmit={handlePasscodeChange}
              className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end"
            >
              <div>
                <label className="block text-xs font-medium text-[#6F5341] mb-1.5">
                  Current Passcode
                </label>
                <input
                  type="password"
                  value={currentPasscode}
                  onChange={(e) => setCurrentPasscode(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#6F5341] mb-1.5">
                  New Passcode
                </label>
                <input
                  type="password"
                  value={nextPasscode}
                  onChange={(e) => setNextPasscode(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
                  minLength={4}
                  required
                />
              </div>
              <button
                type="submit"
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] transition-colors"
              >
                Update Passcode
              </button>
            </form>
          </div>
          {(securityMsg || securityErr) && (
            <p className={`mt-2.5 text-xs ${securityErr ? 'text-[#C23B2B]' : 'text-[#225430]'}`}>
              {securityErr || securityMsg}
            </p>
          )}
        </div>
      )}

      {/* ==================== TAB 1: LIVESTREAMS MANAGER ==================== */}
      {activeAdminTab === 'livestreams' && (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-2">
            {draft.channels.map((ch) => {
              const isEditing = ch.id === editingChannel?.id;
              const isDefaultPublic = ch.id === draft.activeChannelId;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    setEditingChannelId(ch.id);
                    setPreviewSourceId('');
                  }}
                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors ${
                    isEditing
                      ? 'bg-[#6B3F23] border-[#6B3F23] text-[#FFFDF9]'
                      : 'bg-[#FFFDF9] border-[#DFD3C3] text-[#6F5341] hover:text-[#2C1A10]'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      ch.status === 'live'
                        ? isEditing
                          ? 'bg-[#FFFDF9]'
                          : 'bg-[#C23B2B]'
                        : ch.status === 'standby'
                          ? 'bg-[#D97706]'
                          : 'bg-[#B8A593]'
                    }`}
                  />
                  <span>{ch.title}</span>
                  {isDefaultPublic && (
                    <span className={isEditing ? 'text-[#E8DDD0]' : 'text-[#8C6D58]'}>
                      · Hero
                    </span>
                  )}
                </button>
              );
            })}

            <button
              type="button"
              onClick={handleCreateChannel}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-dashed border-[#B5987C] hover:border-[#6B3F23] text-xs font-medium text-[#4E3628] hover:text-[#2C1A10] flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Add Simultaneous Stream</span>
            </button>
          </div>

          {editingChannel && (
            <div className="mt-6 grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              <div className="xl:col-span-7 space-y-6">
                {/* Channel Info & Live Lock */}
                <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 sm:p-6 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-display text-base font-semibold text-[#2C1A10]">
                      Stream Title & Status ({editingChannel.title})
                    </h2>
                    {draft.channels.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeleteChannel(editingChannel.id)}
                        className="text-xs text-[#C23B2B] hover:underline font-medium"
                      >
                        Delete Stream
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                        Stream Title (e.g., Primetime, Extra)
                      </label>
                      <input
                        type="text"
                        value={editingChannel.title}
                        onChange={(e) =>
                          updateChannel(editingChannel.id, (ch) => ({
                            ...ch,
                            title: e.target.value,
                          }))
                        }
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                        Broadcast Status
                      </label>
                      <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#EFE7DA] border border-[#DFD3C3]">
                        {(['live', 'standby', 'offline'] as StreamStatus[]).map((statusOpt) => (
                          <button
                            key={statusOpt}
                            type="button"
                            onClick={() =>
                              updateChannel(editingChannel.id, (ch) => ({
                                ...ch,
                                status: statusOpt,
                              }))
                            }
                            className={`min-h-[36px] rounded-lg text-xs font-medium capitalize transition-colors ${
                              editingChannel.status === statusOpt
                                ? statusOpt === 'live'
                                  ? 'bg-[#C23B2B] text-white'
                                  : 'bg-[#FFFDF9] text-[#2C1A10] shadow-sm'
                                : 'text-[#6F5341] hover:text-[#2C1A10]'
                            }`}
                          >
                            {statusOpt}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                        Category Tag
                      </label>
                      <input
                        type="text"
                        value={editingChannel.categoryTag || ''}
                        onChange={(e) =>
                          updateChannel(editingChannel.id, (ch) => ({
                            ...ch,
                            categoryTag: e.target.value,
                          }))
                        }
                        placeholder="Primetime Live"
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                        Cover Thumbnail URL (Optional)
                      </label>
                      <input
                        type="text"
                        value={editingChannel.thumbnailUrl || ''}
                        onChange={(e) =>
                          updateChannel(editingChannel.id, (ch) => ({
                            ...ch,
                            thumbnailUrl: e.target.value,
                          }))
                        }
                        placeholder="Auto studio cover"
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-xs font-mono text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                      Description / Notes
                    </label>
                    <input
                      type="text"
                      value={editingChannel.subtitle}
                      onChange={(e) =>
                        updateChannel(editingChannel.id, (ch) => ({
                          ...ch,
                          subtitle: e.target.value,
                        }))
                      }
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-2 border-t border-[#E8DDD0]">
                    <div className="flex items-start gap-3">
                      <Lock className="w-4 h-4 text-[#6B3F23] mt-0.5 shrink-0" />
                      <div>
                        <div className="text-sm font-medium text-[#2C1A10]">
                          Live Broadcast Lock (Disable Rewind / Seek)
                        </div>
                        <p className="text-xs text-[#6F5341] mt-0.5">
                          Prevents viewers from reversing or scrubbing the livestream timeline.
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={editingChannel.liveLock}
                      onClick={() =>
                        updateChannel(editingChannel.id, (ch) => ({
                          ...ch,
                          liveLock: !ch.liveLock,
                        }))
                      }
                      className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                        editingChannel.liveLock ? 'bg-[#6B3F23]' : 'bg-[#D9CBB9]'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform ${
                          editingChannel.liveLock ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {draft.activeChannelId !== editingChannel.id && (
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          activeChannelId: editingChannel.id,
                        }))
                      }
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#EFE7DA] hover:bg-[#E4D7C5] border border-[#D9CBB9] text-xs font-medium text-[#2C1A10] transition-colors"
                    >
                      Set as Homepage Hero Spotlight
                    </button>
                  )}
                </div>

                {/* Add Embed / Alternate Link Card */}
                <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 sm:p-6">
                  <div className="flex items-center justify-between gap-3 mb-4">
                    <div className="flex items-center gap-2.5">
                      <Link2 className="w-4 h-4 text-[#6B3F23] shrink-0" />
                      <h2 className="font-display text-base font-semibold text-[#2C1A10]">
                        {editingChannel.sources.length === 0
                          ? `Add Main Embed Link for ${editingChannel.title}`
                          : `Add Alternate Link for ${editingChannel.title}`}
                      </h2>
                    </div>
                    <span className="text-xs text-[#6F5341]">
                      FB · YT · Twitch · Kick · HLS/MP4
                    </span>
                  </div>

                  <form onSubmit={handleAddSource} className="space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                        Paste Live Video URL or &lt;iframe&gt; Embed Code
                      </label>
                      <input
                        type="text"
                        value={newUrl}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewUrl(val);
                          if (autoDetected && val.trim()) {
                            setNewPlatform(detectPlatform(val));
                          }
                        }}
                        placeholder="https://www.youtube.com/live/... or https://www.facebook.com/.../videos/..."
                        className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm font-mono text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                      />

                      {parsedNewLink && (
                        <div className="mt-2 text-xs">
                          {parsedNewLink.isValid ? (
                            <div className="text-[#225430] flex items-center gap-1.5">
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                Ready as {PLATFORM_LABELS[parsedNewLink.platform]} embed
                              </span>
                            </div>
                          ) : (
                            <div className="text-[#C23B2B] flex items-center gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>{parsedNewLink.error}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                          Link Name
                        </label>
                        <input
                          type="text"
                          value={newLabel}
                          onChange={(e) => setNewLabel(e.target.value)}
                          placeholder={
                            editingChannel.sources.length === 0
                              ? 'Main Embed Link'
                              : `Alternate Link ${editingChannel.sources.length}`
                          }
                          className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                          Platform
                        </label>
                        <select
                          value={autoDetected ? detectPlatform(newUrl) : newPlatform}
                          onChange={(e) => {
                            setAutoDetected(false);
                            setNewPlatform(e.target.value as StreamPlatform);
                          }}
                          className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
                        >
                          {PLATFORM_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                          Quality
                        </label>
                        <input
                          type="text"
                          value={newQuality}
                          onChange={(e) => setNewQuality(e.target.value)}
                          placeholder="1080p HD"
                          className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={!parsedNewLink?.isValid}
                        className="min-h-[42px] px-5 py-2 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-[#FFFDF9] flex items-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-4 h-4" />
                        <span>
                          {editingChannel.sources.length === 0
                            ? 'Save Main Embed Link'
                            : 'Add Alternate Link'}
                        </span>
                      </button>
                    </div>
                  </form>
                </div>

                {/* Main & Alternate Links List */}
                <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 sm:p-6">
                  <div className="flex items-center justify-between gap-3 mb-4">
                    <h2 className="font-display text-base font-semibold text-[#2C1A10]">
                      Main & Alternate Links ({editingChannel.sources.length})
                    </h2>
                    <span className="text-xs text-[#6F5341]">
                      First or starred link loads by default
                    </span>
                  </div>

                  {editingChannel.sources.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#CBB8A1] p-6 text-center text-sm text-[#6F5341]">
                      No links yet for {editingChannel.title}. Paste one above.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {editingChannel.sources.map((src, idx) => {
                        const isDefault = editingChannel.defaultSourceId === src.id;
                        return (
                          <div
                            key={src.id}
                            className={`rounded-xl border p-4 transition-colors ${
                              src.enabled
                                ? 'bg-[#F8F3EB] border-[#DFD3C3]'
                                : 'bg-[#F2EBE0] border-[#E6DACB] opacity-65'
                            }`}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div className="min-w-0 flex-1 space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-mono font-semibold text-[#6B3F23]">
                                    {idx === 0 ? 'MAIN' : `ALT ${idx}`}
                                  </span>
                                  <input
                                    type="text"
                                    value={src.label}
                                    onChange={(e) =>
                                      updateChannel(editingChannel.id, (ch) => ({
                                        ...ch,
                                        sources: ch.sources.map((item) =>
                                          item.id === src.id
                                            ? { ...item, label: e.target.value }
                                            : item
                                        ),
                                      }))
                                    }
                                    className="flex-1 min-w-[160px] px-2.5 py-1 rounded-lg bg-[#FFFDF9] border border-[#D9CBB9] text-sm font-semibold text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
                                  />
                                  <span className="text-xs text-[#6F5341]">
                                    {PLATFORM_LABELS[src.platform]} · {src.qualityLabel}
                                  </span>
                                </div>

                                <input
                                  type="text"
                                  value={src.rawUrl}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    updateChannel(editingChannel.id, (ch) => ({
                                      ...ch,
                                      sources: ch.sources.map((item) =>
                                        item.id === src.id
                                          ? {
                                              ...item,
                                              rawUrl: val,
                                              platform: detectPlatform(val),
                                            }
                                          : item
                                      ),
                                    }));
                                  }}
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#FFFDF9] border border-[#D9CBB9] text-xs font-mono text-[#4E3628] focus:outline-none focus:border-[#6B3F23]"
                                />
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setPreviewSourceId(src.id)}
                                  className="min-h-[38px] px-2.5 rounded-lg bg-[#EFE7DA] hover:bg-[#E4D7C5] text-xs font-medium text-[#2C1A10] transition-colors"
                                >
                                  Test
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    updateChannel(editingChannel.id, (ch) => ({
                                      ...ch,
                                      defaultSourceId: src.id,
                                    }))
                                  }
                                  className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border transition-colors ${
                                    isDefault
                                      ? 'bg-[#6B3F23] border-[#6B3F23] text-[#FFFDF9]'
                                      : 'bg-[#EFE7DA] border-transparent text-[#6F5341] hover:text-[#2C1A10]'
                                  }`}
                                  title="Set as default link"
                                  aria-label="Set as default link"
                                >
                                  <Star className="w-4 h-4" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    updateChannel(editingChannel.id, (ch) => ({
                                      ...ch,
                                      sources: ch.sources.map((item) =>
                                        item.id === src.id
                                          ? { ...item, enabled: !item.enabled }
                                          : item
                                      ),
                                    }))
                                  }
                                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-[#EFE7DA] hover:bg-[#E4D7C5] text-[#4E3628] transition-colors"
                                  aria-label="Toggle visibility"
                                >
                                  {src.enabled ? (
                                    <Eye className="w-4 h-4" />
                                  ) : (
                                    <EyeOff className="w-4 h-4 text-[#9A7E6B]" />
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => moveSource(idx, -1)}
                                  disabled={idx === 0}
                                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-[#EFE7DA] hover:bg-[#E4D7C5] disabled:opacity-35 text-[#4E3628] transition-colors"
                                  aria-label="Move up"
                                >
                                  <ArrowUp className="w-4 h-4" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => moveSource(idx, 1)}
                                  disabled={idx === editingChannel.sources.length - 1}
                                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-[#EFE7DA] hover:bg-[#E4D7C5] disabled:opacity-35 text-[#4E3628] transition-colors"
                                  aria-label="Move down"
                                >
                                  <ArrowDown className="w-4 h-4" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    updateChannel(editingChannel.id, (ch) => ({
                                      ...ch,
                                      sources: ch.sources.filter((item) => item.id !== src.id),
                                      defaultSourceId:
                                        ch.defaultSourceId === src.id
                                          ? ch.sources.find((item) => item.id !== src.id)?.id || ''
                                          : ch.defaultSourceId,
                                    }))
                                  }
                                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-[#EFE7DA] hover:bg-[#C23B2B]/15 text-[#6F5341] hover:text-[#C23B2B] transition-colors"
                                  aria-label="Delete link"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* ── Next in Queue ── */}
                <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 sm:p-6 space-y-4 mt-6">
                  <div className="flex items-center gap-2">
                    <ListVideo className="w-4 h-4 text-[#6B3F23]" />
                    <h3 className="font-display text-base font-semibold text-[#2C1A10]">
                      Next in Queue
                    </h3>
                    <span className="ml-auto text-[11px] text-[#6F5341]">
                      Auto-plays when stream ends · Standby if empty
                    </span>
                  </div>

                  {(editingChannel.queue ?? []).length === 0 ? (
                    <p className="text-xs text-[#8C6D58]">No links queued. Add one below.</p>
                  ) : (
                    <div className="space-y-2">
                      {(editingChannel.queue ?? []).map((qItem, qIdx, qArr) => (
                        <div
                          key={qItem.id}
                          className="flex items-center gap-2 rounded-xl border border-[#DFD3C3] bg-[#F6F1E9] px-3 py-2.5"
                        >
                          <span className="text-xs font-mono text-[#6B3F23] w-5 shrink-0 text-center">
                            {qIdx + 1}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-semibold text-[#2C1A10] truncate">
                              {qItem.label}
                            </div>
                            <div className="text-[11px] text-[#6F5341] truncate font-mono">
                              {qItem.rawUrl}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={qIdx === 0}
                              onClick={() =>
                                updateChannel(editingChannel.id, (ch) => {
                                  const q = [...(ch.queue ?? [])];
                                  [q[qIdx - 1], q[qIdx]] = [q[qIdx], q[qIdx - 1]];
                                  return { ...ch, queue: q };
                                })
                              }
                              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg bg-[#EFE7DA] hover:bg-[#E4D7C5] disabled:opacity-30 text-[#4E3628] transition-colors"
                              aria-label="Move up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={qIdx === qArr.length - 1}
                              onClick={() =>
                                updateChannel(editingChannel.id, (ch) => {
                                  const q = [...(ch.queue ?? [])];
                                  [q[qIdx], q[qIdx + 1]] = [q[qIdx + 1], q[qIdx]];
                                  return { ...ch, queue: q };
                                })
                              }
                              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg bg-[#EFE7DA] hover:bg-[#E4D7C5] disabled:opacity-30 text-[#4E3628] transition-colors"
                              aria-label="Move down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateChannel(editingChannel.id, (ch) => ({
                                  ...ch,
                                  queue: (ch.queue ?? []).filter((_, i) => i !== qIdx),
                                }))
                              }
                              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg bg-[#EFE7DA] hover:bg-[#C23B2B]/15 text-[#6F5341] hover:text-[#C23B2B] transition-colors"
                              aria-label="Remove from queue"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <QueueAddForm
                    onAdd={(rawUrl, label) =>
                      updateChannel(editingChannel.id, (ch) => ({
                        ...ch,
                        queue: [
                          ...(ch.queue ?? []),
                          {
                            id: `q-${Date.now()}`,
                            label: label || rawUrl,
                            rawUrl,
                            platform: 'youtube' as const,
                            qualityLabel: 'Auto',
                            enabled: true,
                          },
                        ],
                      }))
                    }
                  />
                </div>

              </div>

              {/* Live Preview Column */}
              <div className="xl:col-span-5 xl:sticky xl:top-20">
                <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <Radio className="w-4 h-4 text-[#C23B2B]" />
                      <h2 className="font-display text-sm font-semibold text-[#2C1A10]">
                        Preview: {editingChannel.title}
                      </h2>
                    </div>
                    <span className="text-xs text-[#6F5341]">
                      {activePreviewSource ? activePreviewSource.label : 'No link'}
                    </span>
                  </div>

                  <LiveEmbedPlayer
                    channel={editingChannel}
                    activeSource={activePreviewSource}
                    enabledSources={previewSources}
                    onSelectSource={(id) => setPreviewSourceId(id)}
                    previewOverride
                  />
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ==================== TAB 2: EPISODE REPLAYS MANAGER ==================== */}
      {activeAdminTab === 'replays' && (
        <div className="mt-6 grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-5 rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 sm:p-6">
            <div className="flex items-center gap-2.5 mb-4">
              <Film className="w-4 h-4 text-[#6B3F23]" />
              <h2 className="font-display text-base font-semibold text-[#2C1A10]">
                Upload Episode Replay Link
              </h2>
            </div>

            <form onSubmit={handleAddReplay} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                  Category
                </label>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#EFE7DA] border border-[#DFD3C3]">
                  <button
                    type="button"
                    onClick={() => setRepCategory('primetime')}
                    className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                      repCategory === 'primetime'
                        ? 'bg-[#6B3F23] text-[#FFFDF9]'
                        : 'text-[#6F5341] hover:text-[#2C1A10]'
                    }`}
                  >
                    Primetime Replay
                  </button>
                  <button
                    type="button"
                    onClick={() => setRepCategory('extra')}
                    className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                      repCategory === 'extra'
                        ? 'bg-[#6B3F23] text-[#FFFDF9]'
                        : 'text-[#6F5341] hover:text-[#2C1A10]'
                    }`}
                  >
                    Extra Replay
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                  Episode Title
                </label>
                <input
                  type="text"
                  value={repTitle}
                  onChange={(e) => setRepTitle(e.target.value)}
                  placeholder="e.g., Primetime Episode 14 — Grand Finals"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                    Episode Tag
                  </label>
                  <input
                    type="text"
                    value={repEpisodeLabel}
                    onChange={(e) => setRepEpisodeLabel(e.target.value)}
                    placeholder="Episode 14"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                    Duration Label
                  </label>
                  <input
                    type="text"
                    value={repDuration}
                    onChange={(e) => setRepDuration(e.target.value)}
                    placeholder="Full Episode"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                  Video Link or Embed Code (YouTube, Facebook, MP4, etc.)
                </label>
                <input
                  type="text"
                  value={repUrl}
                  onChange={(e) => setRepUrl(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=... or Facebook video URL"
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm font-mono text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                  required
                />
                {parsedReplayLink && (
                  <p
                    className={`mt-1.5 text-xs ${
                      parsedReplayLink.isValid ? 'text-[#225430]' : 'text-[#C23B2B]'
                    }`}
                  >
                    {parsedReplayLink.isValid
                      ? `Valid ${PLATFORM_LABELS[parsedReplayLink.platform]} replay link`
                      : parsedReplayLink.error}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                  Custom Thumbnail URL (Optional — auto-detected for YouTube)
                </label>
                <input
                  type="text"
                  value={repThumb}
                  onChange={(e) => setRepThumb(e.target.value)}
                  placeholder="Leave blank for auto thumbnail"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-xs font-mono text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4E3628] mb-1.5">
                  Short Description (Optional)
                </label>
                <textarea
                  rows={2}
                  value={repDescription}
                  onChange={(e) => setRepDescription(e.target.value)}
                  placeholder="Episode summary..."
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                />
              </div>

              <button
                type="submit"
                disabled={!parsedReplayLink?.isValid || !repTitle.trim()}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] disabled:opacity-40 text-sm font-semibold text-[#FFFDF9] flex items-center justify-center gap-2 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Upload to {repCategory === 'primetime' ? 'Primetime' : 'Extra'} Replays</span>
              </button>
            </form>
          </div>

          <div className="xl:col-span-7 rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="font-display text-base font-semibold text-[#2C1A10]">
                Uploaded Replays ({filteredReplays.length})
              </h2>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#8A6D5A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={replaySearch}
                    onChange={(e) => setReplaySearch(e.target.value)}
                    placeholder="Filter Day or title..."
                    className="min-h-[34px] w-44 pl-8 pr-2.5 py-1 rounded-lg bg-[#F6F1E9] border border-[#D9CBB9] text-xs text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 rounded-lg bg-[#EFE7DA] border border-[#DFD3C3]">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'primetime', label: 'Primetime Replay' },
                      { id: 'extra', label: 'Extra Replay' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setReplayCategoryFilter(tab.id)}
                      className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        replayCategoryFilter === tab.id
                          ? 'bg-[#FFFDF9] text-[#2C1A10] shadow-sm'
                          : 'text-[#6F5341] hover:text-[#2C1A10]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredReplays.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#CBB8A1] p-8 text-center text-sm text-[#6F5341]">
                No replays in this category yet. Upload an episode link on the left.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredReplays.map((replay) => (
                  <div
                    key={replay.id}
                    className={`rounded-xl border p-4 flex flex-col sm:flex-row gap-4 transition-colors ${
                      replay.enabled
                        ? 'bg-[#F8F3EB] border-[#DFD3C3]'
                        : 'bg-[#F2EBE0] border-[#E6DACB] opacity-65'
                    }`}
                  >
                    <img
                      src={
                        replay.thumbnailUrl ||
                        (replay.category === 'extra'
                          ? DEFAULT_EXTRA_REPLAY_THUMB
                          : DEFAULT_PRIMETIME_REPLAY_THUMB)
                      }
                      alt={replay.title}
                      referrerPolicy="no-referrer"
                      className="w-full sm:w-36 aspect-video rounded-lg object-cover bg-[#140D08] shrink-0"
                    />

                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#6B3F23]">
                          {replay.category === 'primetime'
                            ? 'Primetime Replay'
                            : 'Extra Replay'}{' '}
                          · {replay.episodeLabel} · {PLATFORM_LABELS[replay.platform]}
                        </span>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              updateDraft((prev) => ({
                                ...prev,
                                replays: prev.replays.map((r) =>
                                  r.id === replay.id ? { ...r, enabled: !r.enabled } : r
                                ),
                              }))
                            }
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg bg-[#EFE7DA] hover:bg-[#E4D7C5] text-[#4E3628] transition-colors"
                            title={replay.enabled ? 'Hide replay' : 'Show replay'}
                            aria-label="Toggle replay visibility"
                          >
                            {replay.enabled ? (
                              <Eye className="w-4 h-4" />
                            ) : (
                              <EyeOff className="w-4 h-4 text-[#9A7E6B]" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              updateDraft((prev) => ({
                                ...prev,
                                replays: prev.replays.filter((r) => r.id !== replay.id),
                              }))
                            }
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg bg-[#EFE7DA] hover:bg-[#C23B2B]/15 text-[#6F5341] hover:text-[#C23B2B] transition-colors"
                            aria-label="Delete replay"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <input
                        type="text"
                        value={replay.title}
                        onChange={(e) =>
                          updateDraft((prev) => ({
                            ...prev,
                            replays: prev.replays.map((r) =>
                              r.id === replay.id ? { ...r, title: e.target.value } : r
                            ),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#FFFDF9] border border-[#D9CBB9] text-sm font-semibold text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
                      />

                      <input
                        type="text"
                        value={replay.rawUrl}
                        onChange={(e) => {
                          const val = e.target.value;
                          const nextThumb = getAutoThumbnailUrl(val, replay.thumbnailUrl);
                          updateDraft((prev) => ({
                            ...prev,
                            replays: prev.replays.map((r) =>
                              r.id === replay.id
                                ? {
                                    ...r,
                                    rawUrl: val,
                                    platform: detectPlatform(val),
                                    thumbnailUrl: nextThumb,
                                  }
                                : r
                            ),
                          }));
                        }}
                        placeholder="Video or search URL"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#FFFDF9] border border-[#D9CBB9] text-xs font-mono text-[#4E3628] focus:outline-none focus:border-[#6B3F23]"
                      />

                      <input
                        type="text"
                        value={replay.thumbnailUrl}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            replays: prev.replays.map((r) =>
                              r.id === replay.id ? { ...r, thumbnailUrl: val } : r
                            ),
                          }));
                        }}
                        placeholder="Thumbnail URL"
                        className="w-full px-2.5 py-1 rounded-lg bg-[#FFFDF9] border border-[#D9CBB9] text-[11px] font-mono text-[#6F5341] focus:outline-none focus:border-[#6B3F23]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: REALTIME ANNOUNCEMENTS ==================== */}
      {activeAdminTab === 'announcements' && (
        <AdminAnnouncementsTab
          adminToken={adminToken}
          announcements={announcements}
          onAnnouncementsUpdated={onAnnouncementsUpdated}
          onSyncExtrasToSheet={(nextAnns) => syncExtrasToSheet({ announcements: nextAnns })}
        />
      )}

      {/* ==================== TAB 4: HOUSEMATES FAN VOTING ==================== */}
      {activeAdminTab === 'voting' && (
        <AdminHousematesTab
          adminToken={adminToken}
          voting={voting}
          liveViewers={liveViewers}
          onVotingUpdated={onVotingUpdated}
          onSyncVotingToSheet={(nextVoting) =>
            syncExtrasToSheet({ housemates: nextVoting.housemates })
          }
        />
      )}

      {/* ==================== TAB 5: GOOGLE SHEETS MINI-DATABASE ==================== */}
      {activeAdminTab === 'sheets' && (
        <GoogleSheetsSyncPanel
          state={draft}
          extras={extrasSnapshot}
          adminToken={adminToken}
          sheetsConfig={sheetsConfig}
          googleUser={googleUser}
          googleToken={googleToken}
          isSigningInGoogle={isSigningInGoogle}
          googleAuthError={saveError}
          onGoogleSignIn={() => handleGoogleSignIn(false)}
          onGoogleSignOut={handleGoogleSignOut}
          onSaveSheetsConfig={saveSheetsConfig}
          onApplyPulledState={(nextState) => persistState(nextState, { skipAutoPush: true })}
          onApplyPulledExtras={handleApplyPulledExtras}
          onSheetSynced={(fp) => {
            lastSheetFingerprintRef.current = fp;
            pushCooldownUntilRef.current = Date.now() + 20000;
          }}
        />
      )}

      {/* Quick Push Confirmation Modal (accessible directly from Livestreams / Replays tab) */}
      {showQuickPushConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-push-confirm-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-xl bg-[#EFE7DA] border border-[#D9CBB9] flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-5 h-5 text-[#6B3F23]" />
              </div>
              <div>
                <h3
                  id="quick-push-confirm-title"
                  className="font-display text-base font-bold text-[#2C1A10]"
                >
                  Push Admin Changes → {sheetsConfig.spreadsheetTitle || 'cappystream'}?
                </h3>
                <p className="text-xs text-[#6F5341] mt-1 leading-relaxed">
                  This will update all 8 tabs in{' '}
                  <strong className="text-[#2C1A10]">
                    "{sheetsConfig.spreadsheetTitle || 'cappystream'}"
                  </strong>{' '}
                  with your current Admin data and keep live 2-way Auto-Push active:
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#F6F1E9] border border-[#E6DACB] p-3 text-xs text-[#4E3628] space-y-1">
              <div>• Livestreams: {draft.channels.length} stream(s) ({draft.channels.map((c) => `${c.title}: ${c.status}`).join(', ')})</div>
              <div>• Primetime Replays: {(draft.replays || []).filter((r) => r.category === 'primetime').length} episode(s)</div>
              <div>• Extra Replays: {(draft.replays || []).filter((r) => r.category === 'extra').length} episode(s)</div>
              <div>• Announcements: {announcements.length} · Live Viewers: {liveViewers.totalActiveViewers} · Housemates: {voting.housemates.length}</div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowQuickPushConfirm(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-xs font-semibold text-[#4E3628] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleQuickPushProceed()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] transition-colors"
              >
                Confirm &amp; Push to Sheet
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
