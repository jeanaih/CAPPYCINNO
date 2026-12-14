import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, Bell, Heart, Sliders, SquareArrowOutUpRight, Tv, X } from 'lucide-react';
import { AdminStudioView } from './components/AdminStudioView.tsx';
import { AnnouncementsModal } from './components/AnnouncementsModal.tsx';
import { FanVotingModal } from './components/FanVotingModal.tsx';
import {
  canUseDocumentPiP,
  FloatingPopoutPlayer,
  openDocumentPipSession,
  PIP_SYNC_CHANNEL,
  type DocumentPipSession,
  type PopoutItem,
} from './components/FloatingPopoutPlayer.tsx';
import { LiveEmbedPlayer } from './components/LiveEmbedPlayer.tsx';
import { PublicStreamView, type PublicStageMode } from './components/PublicStreamView.tsx';
import type {
  AnnouncementItem,
  EpisodeReplay,
  LiveViewerStats,
  PlatformState,
  StreamChannel,
  VoterSessionStatus,
  VotingState,
  WatchProgressEntry,
} from './types/stream.ts';
import { computeStateFingerprint } from './utils/sheetsSchema.ts';

const STORAGE_CACHE_KEY = 'cappycinno_platform_cache_v2';
const VIEWER_SOURCE_PREFS_KEY = 'cappycinno_viewer_source_prefs_v2';
const WATCH_HISTORY_KEY = 'cappycinno_watch_history_v1';
const ADMIN_TOKEN_KEY = 'relaycast_admin_token_v1';
const VOTER_CODE_KEY = 'cappycinno_voter_code_v1';
const VIEWER_SESSION_KEY = 'cappycinno_live_session_v1';
const LAST_SEEN_ANN_KEY = 'cappycinno_last_seen_ann_v1';
const LOGO_ASSET_PATH = '/assets/aistudio/Gemini_Generated_Image_p8l4enp8l4enp8l4__1__ee3d5b51.png';

function buildReplayPseudoChannel(rep: EpisodeReplay): StreamChannel {
  return {
    id: `replay-${rep.id}`,
    title: rep.title,
    subtitle: rep.description,
    categoryTag: rep.category === 'primetime' ? 'Primetime Replay' : 'Extra Replay',
    thumbnailUrl: rep.thumbnailUrl,
    status: 'live',
    liveLock: false,
    standbyMessage: '',
    defaultSourceId: `replay-src-${rep.id}`,
    updatedAt: rep.createdAt,
    sources: [
      {
        id: `replay-src-${rep.id}`,
        label: rep.episodeLabel,
        rawUrl: rep.rawUrl,
        platform: rep.platform,
        qualityLabel: rep.durationLabel,
        enabled: true,
      },
    ],
  };
}

const FALLBACK_STATE: PlatformState = {
  platformTitle: 'CAPPYCINNO STREAM',
  activeChannelId: 'primetime-live',
  updatedAt: new Date().toISOString(),
  channels: [
    {
      id: 'primetime-live',
      title: 'Primetime',
      subtitle: 'Main Primetime live broadcast.',
      categoryTag: 'Primetime Live',
      thumbnailUrl: '/src/assets/images/primetime_stream_cover_1797169991527.jpg',
      status: 'live',
      liveLock: true,
      standbyMessage: 'Stream is currently on standby. Please check back shortly.',
      defaultSourceId: 'pt-main-1',
      updatedAt: new Date().toISOString(),
      sources: [
        {
          id: 'pt-main-1',
          label: 'Main Embed Link',
          rawUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
          platform: 'youtube',
          qualityLabel: '1080p HD',
          enabled: true,
        },
      ],
    },
    {
      id: 'extra-live',
      title: 'Extra',
      subtitle: 'Simultaneous Extra live broadcast.',
      categoryTag: 'Extra Live',
      thumbnailUrl: '/src/assets/images/extra_stream_cover_1797169990757.jpg',
      status: 'live',
      liveLock: true,
      standbyMessage: 'Extra stream is currently on standby.',
      defaultSourceId: 'ex-main-1',
      updatedAt: new Date().toISOString(),
      sources: [
        {
          id: 'ex-main-1',
          label: 'Main Embed Link',
          rawUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
          platform: 'youtube',
          qualityLabel: '1080p HD',
          enabled: true,
        },
      ],
    },
  ],
  replays: [],
};

export default function App() {
  const [mode, setMode] = useState<'public' | 'admin'>(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#admin') {
      return 'admin';
    }
    return 'public';
  });

  const [state, setState] = useState<PlatformState>(() => {
    try {
      const cached = localStorage.getItem(STORAGE_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached) as PlatformState;
        if (parsed?.channels?.length) return parsed;
      }
    } catch {
      // Ignore cache read error
    }
    return FALLBACK_STATE;
  });

  const initialQueryParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const isPipPlayerMode = initialQueryParams?.get('pipPlayer') === '1';

  const [publicStage, setPublicStage] = useState<PublicStageMode>({ type: 'home' });
  const [popoutItem, setPopoutItem] = useState<PopoutItem | null>(null);
  const [pipSession, setPipSession] = useState<DocumentPipSession | null>(null);
  const [pipExternalNotice, setPipExternalNotice] = useState<string>('');
  const [preferredMuted, setPreferredMuted] = useState<boolean>(() => {
    const m = initialQueryParams?.get('muted');
    if (m === '1') return true;
    return false;
  });
  const [pipChromeVisible, setPipChromeVisible] = useState<boolean>(true);
  const pipChromeTimerRef = useRef<number | null>(null);

  const revealPipChrome = useCallback(() => {
    setPipChromeVisible(true);
    if (pipChromeTimerRef.current) window.clearTimeout(pipChromeTimerRef.current);
    pipChromeTimerRef.current = window.setTimeout(() => {
      setPipChromeVisible(false);
    }, 3000);
  }, []);

  useEffect(() => {
    if (!isPipPlayerMode) return;
    revealPipChrome();
    return () => {
      if (pipChromeTimerRef.current) window.clearTimeout(pipChromeTimerRef.current);
    };
  }, [isPipPlayerMode, revealPipChrome]);

  const [watchHistory, setWatchHistory] = useState<Record<string, WatchProgressEntry>>(() => {
    try {
      const saved = localStorage.getItem(WATCH_HISTORY_KEY);
      return saved ? (JSON.parse(saved) as Record<string, WatchProgressEntry>) : {};
    } catch {
      return {};
    }
  });

  const playbackTimesRef = useRef<Record<string, number>>((() => {
    const map: Record<string, number> = {};
    try {
      const saved = localStorage.getItem(WATCH_HISTORY_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string, WatchProgressEntry>;
        Object.values(parsed).forEach((entry) => {
          if (entry?.replayId && typeof entry.currentTime === 'number') {
            map[`replay-${entry.replayId}`] = entry.currentTime;
          }
        });
      }
    } catch {
      // Ignore
    }
    return map;
  })());
  const playbackDurationsRef = useRef<Record<string, number>>({});
  const lastHistorySaveAtRef = useRef<Record<string, number>>({});

  const persistWatchHistory = useCallback((next: Record<string, WatchProgressEntry>) => {
    try {
      localStorage.setItem(WATCH_HISTORY_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const touchReplayHistory = useCallback(
    (replayId: string, overrideTime?: number, overrideDuration?: number) => {
      if (!replayId) return;
      const key = `replay-${replayId}`;
      const timeVal =
        typeof overrideTime === 'number' ? overrideTime : (playbackTimesRef.current[key] ?? 0);
      const durVal =
        typeof overrideDuration === 'number'
          ? overrideDuration
          : (playbackDurationsRef.current[key] ?? 0);

      setWatchHistory((prev) => {
        const existing = prev[replayId];
        const next: Record<string, WatchProgressEntry> = {
          ...prev,
          [replayId]: {
            replayId,
            currentTime: timeVal || existing?.currentTime || 0,
            duration: durVal || existing?.duration || 0,
            updatedAt: Date.now(),
          },
        };
        persistWatchHistory(next);
        return next;
      });
    },
    [persistWatchHistory]
  );

  const getPlaybackTime = useCallback((key: string): number => {
    return playbackTimesRef.current[key] ?? 0;
  }, []);

  const handlePlaybackTimeChange = useCallback(
    (key: string, seconds: number) => {
      playbackTimesRef.current[key] = seconds;
      if (key.startsWith('replay-')) {
        const replayId = key.replace(/^replay-/, '');
        const now = Date.now();
        const lastSaved = lastHistorySaveAtRef.current[replayId] ?? 0;
        if (now - lastSaved >= 2500 || seconds <= 2) {
          lastHistorySaveAtRef.current[replayId] = now;
          touchReplayHistory(replayId, seconds);
        }
      }
    },
    [touchReplayHistory]
  );

  const handleDurationChange = useCallback(
    (key: string, duration: number) => {
      if (!Number.isFinite(duration) || duration <= 0) return;
      playbackDurationsRef.current[key] = duration;
      if (key.startsWith('replay-')) {
        const replayId = key.replace(/^replay-/, '');
        touchReplayHistory(replayId, undefined, duration);
      }
    },
    [touchReplayHistory]
  );

  const handleRemoveContinueWatching = useCallback(
    (replayId: string) => {
      delete playbackTimesRef.current[`replay-${replayId}`];
      setWatchHistory((prev) => {
        if (!prev[replayId]) return prev;
        const next = { ...prev };
        delete next[replayId];
        persistWatchHistory(next);
        return next;
      });
    },
    [persistWatchHistory]
  );

  const [selectedSourceByChannel, setSelectedSourceByChannel] = useState<Record<string, string>>(
    () => {
      try {
        const saved = localStorage.getItem(VIEWER_SOURCE_PREFS_KEY);
        return saved ? (JSON.parse(saved) as Record<string, string>) : {};
      } catch {
        return {};
      }
    }
  );

  const [adminToken, setAdminToken] = useState<string>(() => {
    try {
      return sessionStorage.getItem(ADMIN_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  });
  const [isDefaultPasscode, setIsDefaultPasscode] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [liveUpdateNotice, setLiveUpdateNotice] = useState<string>('');
  const latestFingerprintRef = useRef<string>('');
  const liveNoticeTimerRef = useRef<number | null>(null);

  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [announcementsOpen, setAnnouncementsOpen] = useState<boolean>(false);
  const [unreadAnnouncements, setUnreadAnnouncements] = useState<number>(0);
  const lastAnnouncementIdsRef = useRef<Set<string>>(new Set());

  const [liveViewers, setLiveViewers] = useState<LiveViewerStats>({
    channelCounts: {},
    peakCounts: {},
    totalActiveViewers: 0,
    updatedAt: '',
  });

  const [voting, setVoting] = useState<VotingState>({
    dailyVoteLimit: 10,
    resetDateKey: '',
    totalVotesCast: 0,
    housemates: [],
    updatedAt: '',
  });
  const [voterSession, setVoterSession] = useState<VoterSessionStatus | null>(null);
  const [votingOpen, setVotingOpen] = useState<boolean>(false);

  const viewerSessionIdRef = useRef<string>(
    (() => {
      try {
        const existing = sessionStorage.getItem(VIEWER_SESSION_KEY);
        if (existing) return existing;
        const created = `v-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        sessionStorage.setItem(VIEWER_SESSION_KEY, created);
        return created;
      } catch {
        return `v-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      }
    })()
  );

  useEffect(() => {
    let active = true;

    const applyPopoutQuery = (data: PlatformState) => {
      if (typeof window === 'undefined') return;
      const params = new URLSearchParams(window.location.search);
      const popoutId = params.get('popout');
      if (!popoutId) return;
      const kind = params.get('kind') === 'replay' ? 'replay' : 'channel';
      const srcParam = params.get('src') || '';
      const tParam = Number(params.get('t') || '0');

      if (kind === 'replay') {
        const replayId = popoutId.replace(/^replay-/, '');
        const rep = data.replays.find((r) => r.id === replayId);
        if (rep) {
          if (Number.isFinite(tParam) && tParam > 0) {
            playbackTimesRef.current[`replay-${rep.id}`] = tParam;
          }
          touchReplayHistory(rep.id, Number.isFinite(tParam) && tParam > 0 ? tParam : undefined);
          const pseudo = buildReplayPseudoChannel(rep);
          setPopoutItem({
            kind: 'replay',
            channel: pseudo,
            sourceId: pseudo.defaultSourceId,
          });
        }
      } else {
        const ch = data.channels.find((c) => c.id === popoutId) || data.channels[0];
        if (ch) {
          setPopoutItem({
            kind: 'channel',
            channel: ch,
            sourceId: srcParam || ch.defaultSourceId,
          });
        }
      }
    };

    const applyRemoteState = (next: PlatformState, showToast: boolean) => {
      if (!active || !next?.channels?.length) return;
      const nextFp = computeStateFingerprint(next);
      const prevFp = latestFingerprintRef.current;
      latestFingerprintRef.current = nextFp;

      setState(next);
      setPopoutItem((prev) => {
        if (!prev) return null;
        if (prev.kind === 'replay') {
          const replayId = prev.channel.id.replace(/^replay-/, '');
          const updatedRep = next.replays.find((r) => r.id === replayId);
          if (!updatedRep) return prev;
          const pseudo = buildReplayPseudoChannel(updatedRep);
          return { ...prev, channel: pseudo };
        }
        const updatedCh = next.channels.find((c) => c.id === prev.channel.id);
        if (!updatedCh) return prev;
        return { ...prev, channel: updatedCh };
      });

      try {
        localStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }

      if (showToast && prevFp && nextFp !== prevFp) {
        showLiveToast('Updated live from Studio / Sheet');
      }
    };

    const showLiveToast = (msg: string) => {
      setLiveUpdateNotice(msg);
      if (liveNoticeTimerRef.current) window.clearTimeout(liveNoticeTimerRef.current);
      liveNoticeTimerRef.current = window.setTimeout(() => {
        setLiveUpdateNotice('');
      }, 3600);
    };

    const syncAnnouncementsList = (items: AnnouncementItem[], allowToast: boolean) => {
      setAnnouncements(items);
      const enabledItems = items.filter((a) => a.enabled);
      let lastSeenAt = 0;
      try {
        lastSeenAt = Number(localStorage.getItem(LAST_SEEN_ANN_KEY) || '0') || 0;
      } catch {
        lastSeenAt = 0;
      }
      const unread = enabledItems.filter((a) => {
        const ts = Date.parse(a.createdAt || '');
        return Number.isFinite(ts) ? ts > lastSeenAt : false;
      }).length;
      setUnreadAnnouncements(unread);

      if (allowToast && lastAnnouncementIdsRef.current.size > 0) {
        const newlyAdded = enabledItems.find((a) => !lastAnnouncementIdsRef.current.has(a.id));
        if (newlyAdded) {
          showLiveToast(`Announcement: ${newlyAdded.title}`);
        }
      }
      lastAnnouncementIdsRef.current = new Set(items.map((a) => a.id));
    };

    const loadInitial = async () => {
      let storedVoterCode = '';
      try {
        storedVoterCode = localStorage.getItem(VOTER_CODE_KEY) || '';
      } catch {
        storedVoterCode = '';
      }

      try {
        const bundleUrl = storedVoterCode
          ? `/api/live-bundle?sync=1&voterCode=${encodeURIComponent(storedVoterCode)}`
          : '/api/live-bundle?sync=1';
        const res = await fetch(bundleUrl, { cache: 'no-store' });
        if (res.ok) {
          const bundle = (await res.json()) as {
            state?: PlatformState;
            announcements?: AnnouncementItem[];
            viewers?: LiveViewerStats;
            voting?: VotingState;
            voterSession?: VoterSessionStatus | null;
          };
          if (!active) return;

          if (bundle.state?.channels?.length) {
            applyRemoteState(bundle.state, false);
            applyPopoutQuery(bundle.state);
          }
          if (Array.isArray(bundle.announcements)) {
            syncAnnouncementsList(bundle.announcements, false);
          }
          if (bundle.viewers) {
            setLiveViewers(bundle.viewers);
          }
          if (bundle.voting) {
            setVoting(bundle.voting);
          }
          if (bundle.voterSession) {
            setVoterSession(bundle.voterSession);
            try {
              localStorage.setItem(VOTER_CODE_KEY, bundle.voterSession.voterCode);
            } catch {
              // Ignore
            }
          }
        }
      } catch {
        // Keep cached state if offline
      } finally {
        if (active) setLoading(false);
      }
    };

    const pollLatest = async () => {
      try {
        const res = await fetch('/api/streams?sync=1', { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as PlatformState;
          if (active && data?.channels?.length) {
            const nextFp = computeStateFingerprint(data);
            if (nextFp !== latestFingerprintRef.current) {
              applyRemoteState(data, true);
            }
          }
        }
      } catch {
        // Ignore transient poll failure
      }
    };

    const checkAdminStatus = async () => {
      try {
        const res = await fetch('/api/admin/status', {
          headers: adminToken ? { Authorization: `Bearer ${adminToken}` } : {},
        });
        if (res.ok) {
          const data = (await res.json()) as {
            isAuthenticated: boolean;
            isDefaultPasscode: boolean;
          };
          if (!active) return;
          setIsDefaultPasscode(Boolean(data.isDefaultPasscode));
          if (adminToken && !data.isAuthenticated) {
            setAdminToken('');
            sessionStorage.removeItem(ADMIN_TOKEN_KEY);
          }
        }
      } catch {
        // Ignore transient status check failure
      }
    };

    void loadInitial();
    void checkAdminStatus();

    const eventSource = new EventSource('/api/streams/events');
    eventSource.onmessage = (event) => {
      try {
        const next = JSON.parse(event.data) as PlatformState;
        if (next?.channels?.length) {
          applyRemoteState(next, true);
        }
      } catch {
        // Ignore malformed event
      }
    };
    eventSource.addEventListener('announcements', (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent<string>).data) as {
          announcements?: AnnouncementItem[];
        };
        if (active && Array.isArray(payload?.announcements)) {
          syncAnnouncementsList(payload.announcements, true);
        }
      } catch {
        // Ignore malformed event
      }
    });
    eventSource.addEventListener('viewers', (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent<string>).data) as LiveViewerStats;
        if (active && payload && typeof payload.totalActiveViewers === 'number') {
          setLiveViewers(payload);
        }
      } catch {
        // Ignore malformed event
      }
    });
    eventSource.addEventListener('voting', (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent<string>).data) as VotingState;
        if (active && payload && Array.isArray(payload.housemates)) {
          setVoting(payload);
        }
      } catch {
        // Ignore malformed event
      }
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void pollLatest();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const fallbackInterval = window.setInterval(() => {
      void pollLatest();
    }, 15000);

    return () => {
      active = false;
      eventSource.close();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(fallbackInterval);
      if (liveNoticeTimerRef.current) window.clearTimeout(liveNoticeTimerRef.current);
    };
  }, [adminToken]);

  // Ensure a Voter Code session is provisioned for daily 10-vote tracking
  const ensureVoterSession = useCallback(async (overrideCode?: string): Promise<VoterSessionStatus | null> => {
    let candidateCode = overrideCode || '';
    if (!candidateCode) {
      try {
        candidateCode = localStorage.getItem(VOTER_CODE_KEY) || '';
      } catch {
        candidateCode = '';
      }
    }
    try {
      const res = await fetch('/api/voting/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voterCode: candidateCode || undefined }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        session?: VoterSessionStatus;
        voting?: VotingState;
      };
      if (data.voting) setVoting(data.voting);
      if (data.session) {
        setVoterSession(data.session);
        try {
          localStorage.setItem(VOTER_CODE_KEY, data.session.voterCode);
        } catch {
          // Ignore
        }
        return data.session;
      }
    } catch {
      // Ignore network errors
    }
    return null;
  }, []);

  useEffect(() => {
    if (votingOpen && !voterSession) {
      void ensureVoterSession();
    }
  }, [votingOpen, voterSession, ensureVoterSession]);

  // Pre-fetch voter session on mount so the homepage widget has data immediately
  useEffect(() => {
    if (!voterSession && mode === 'public') {
      void ensureVoterSession();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // Real-time Embedded Livestream Viewer Presence Tracking (counts ONLY active open embedded livestreams)
  const activeEmbeddedChannelIds = useMemo(() => {
    const ids = new Set<string>();
    if (isPipPlayerMode && initialQueryParams) {
      const pipKind = initialQueryParams.get('kind') === 'replay' ? 'replay' : 'channel';
      const pipId = initialQueryParams.get('id') || '';
      if (pipKind === 'channel' && pipId) {
        ids.add(pipId);
      }
    } else if (mode === 'public') {
      if (publicStage.type === 'single') {
        ids.add(publicStage.channelId);
      } else if (publicStage.type === 'dual') {
        ids.add(publicStage.leftChannelId);
        ids.add(publicStage.rightChannelId);
      }
    }
    if (popoutItem?.kind === 'channel' && popoutItem.channel?.id) {
      ids.add(popoutItem.channel.id);
    }
    return Array.from(ids).sort();
  }, [isPipPlayerMode, mode, publicStage, popoutItem]);

  useEffect(() => {
    const sessionId = viewerSessionIdRef.current;
    const sendHeartbeat = () => {
      void fetch('/api/viewers/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          channelIds: activeEmbeddedChannelIds,
        }),
      })
        .then((res) => (res.ok ? (res.json() as Promise<LiveViewerStats>) : null))
        .then((stats) => {
          if (stats) setLiveViewers(stats);
        })
        .catch(() => undefined);
    };

    sendHeartbeat();
    const interval = window.setInterval(sendHeartbeat, 10000);

    const handlePageHide = () => {
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon(
          '/api/viewers/leave',
          new Blob([JSON.stringify({ sessionId })], { type: 'text/plain' })
        );
      }
    };
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [activeEmbeddedChannelIds.join(',')]);

  const handleOpenAnnouncements = () => {
    setAnnouncementsOpen(true);
    setUnreadAnnouncements(0);
    try {
      localStorage.setItem(LAST_SEEN_ANN_KEY, String(Date.now()));
    } catch {
      // Ignore
    }
  };

  const handleCastVote = async (
    housemateId: string,
    count = 1
  ): Promise<{ ok: boolean; error?: string }> => {
    const session = voterSession || (await ensureVoterSession());
    try {
      const res = await fetch('/api/voting/cast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voterCode: session?.voterCode,
          housemateId,
          count,
        }),
      });
      const data = (await res.json()) as {
        voting?: VotingState;
        session?: VoterSessionStatus;
        error?: string;
      };
      if (data.voting) setVoting(data.voting);
      if (data.session) {
        setVoterSession(data.session);
        try {
          localStorage.setItem(VOTER_CODE_KEY, data.session.voterCode);
        } catch {
          // Ignore
        }
      }
      if (!res.ok) {
        return { ok: false, error: data.error || 'Could not record vote.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while casting vote.' };
    }
  };

  const handleSwitchVoterCode = async (
    code: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await ensureVoterSession(code);
    if (!res) {
      return { ok: false, error: 'Invalid or unreachable voter code.' };
    }
    return { ok: true };
  };

  const handleLaunchPopout = (item: PopoutItem) => {
    if (item.kind === 'replay') {
      const replayId = item.channel.id.replace(/^replay-/, '');
      touchReplayHistory(replayId);
    }
    setPipExternalNotice('');
    setPopoutItem(item);

    // Reuse existing open Chrome PiP window if already active
    if (pipSession && !pipSession.win.closed) {
      pipSession.win.document.title = `${item.channel.title} — CAPPYCINNO STREAM`;
      pipSession.win.focus();
      return;
    }

    // Immediately request Chrome's small always-on-top Document PiP window in the click gesture
    if (canUseDocumentPiP()) {
      void openDocumentPipSession(item.channel.title)
        .then((session) => {
          setPipSession(session);
          setPipExternalNotice('');
        })
        .catch(() => {
          const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
          setPipExternalNotice(isInIframe ? 'iframe-blocked' : '');
        });
    }
  };

  const triggerAutoPopoutForChannel = (channelId: string) => {
    const ch = state.channels.find((c) => c.id === channelId);
    if (!ch) return;
    const enabledSources = ch.sources.filter(
      (s) => s.enabled && s.rawUrl.trim().length > 0
    );
    if (enabledSources.length === 0) return;
    const savedSourceId = selectedSourceByChannel[ch.id];
    const chosenSource =
      enabledSources.find((s) => s.id === savedSourceId) ||
      enabledSources.find((s) => s.id === ch.defaultSourceId) ||
      enabledSources[0];
    setPopoutItem({
      kind: 'channel',
      channel: ch,
      sourceId: chosenSource?.id || '',
    });
  };

  const handleChangeStage = (next: PublicStageMode) => {
    // Flush current replay progress before leaving replay view
    if (publicStage.type === 'replay') {
      const currentKey = `replay-${publicStage.replayId}`;
      touchReplayHistory(publicStage.replayId, playbackTimesRef.current[currentKey]);
    }

    if (
      publicStage.type === 'single' &&
      next.type !== 'dual' &&
      !(next.type === 'single' && next.channelId === publicStage.channelId)
    ) {
      triggerAutoPopoutForChannel(publicStage.channelId);
    } else if (next.type === 'single') {
      setPopoutItem((prev) =>
        prev?.kind === 'channel' && prev.channel.id === next.channelId ? null : prev
      );
    } else if (next.type === 'dual') {
      setPopoutItem((prev) =>
        prev?.kind === 'channel' &&
        (prev.channel.id === next.leftChannelId || prev.channel.id === next.rightChannelId)
          ? null
          : prev
      );
    } else if (next.type === 'replay') {
      touchReplayHistory(next.replayId);
      setPopoutItem((prev) =>
        prev?.kind === 'replay' && prev.channel.id === `replay-${next.replayId}` ? null : prev
      );
    }
    setPublicStage(next);
  };

  const switchMode = (nextMode: 'public' | 'admin') => {
    const prevMode = mode;
    if (nextMode === 'admin' && prevMode === 'public' && publicStage.type === 'single') {
      triggerAutoPopoutForChannel(publicStage.channelId);
    }
    setMode(nextMode);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', nextMode === 'admin' ? '#admin' : '#home');
    }
    if (nextMode === 'public' && prevMode !== 'admin') {
      void fetch('/api/streams', { cache: 'no-store' })
        .then((res) => (res.ok ? (res.json() as Promise<PlatformState>) : null))
        .then((data) => {
          if (data?.channels?.length) {
            latestFingerprintRef.current = computeStateFingerprint(data);
            setState(data);
          }
        })
        .catch(() => undefined);
    }
  };

  const navigateHomeSection = (sectionId?: string) => {
    if (mode === 'public' && publicStage.type === 'single') {
      triggerAutoPopoutForChannel(publicStage.channelId);
    }
    switchMode('public');
    setPublicStage({ type: 'home' });
    if (sectionId) {
      window.setTimeout(() => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    }
  };

  const handleSelectSource = (channelId: string, sourceId: string) => {
    setSelectedSourceByChannel((prev) => {
      const next = { ...prev, [channelId]: sourceId };
      try {
        localStorage.setItem(VIEWER_SOURCE_PREFS_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
    setPopoutItem((prev) =>
      prev && prev.channel.id === channelId ? { ...prev, sourceId } : prev
    );
  };

  const handleLoginSuccess = (token: string, isDefault: boolean) => {
    setAdminToken(token);
    setIsDefaultPasscode(isDefault);
    try {
      sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
    } catch {
      // Ignore
    }
  };

  const handleLogout = () => {
    setAdminToken('');
    try {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    } catch {
      // Ignore
    }
  };

  const handleSourceEnded = async (channelId: string) => {
    const channel = state.channels.find((c) => c.id === channelId);
    if (!channel) return;
    const queue = channel.queue ?? [];
    const [next, ...rest] = queue;
    if (next) {
      // Advance to next queued source
      try {
        const res = await fetch(`/api/admin/channels/${channelId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ defaultSourceId: next.id, queue: rest }),
        });
        if (res.ok) {
          const updated = (await res.json()) as import('./types/stream.ts').StreamChannel;
          setState((prev) => ({
            ...prev,
            channels: prev.channels.map((c) => (c.id === channelId ? updated : c)),
          }));
        }
      } catch {
        // Ignore network errors
      }
    } else {
      // No queue — set channel to standby
      try {
        const res = await fetch(`/api/admin/channels/${channelId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ status: 'standby' }),
        });
        if (res.ok) {
          const updated = (await res.json()) as import('./types/stream.ts').StreamChannel;
          setState((prev) => ({
            ...prev,
            channels: prev.channels.map((c) => (c.id === channelId ? updated : c)),
          }));
        }
      } catch {
        // Ignore network errors
      }
    }
  };

  // Render standalone native edge-to-edge player when hosted inside Document PiP (?pipPlayer=1)
  if (isPipPlayerMode && initialQueryParams) {
    const pipId = initialQueryParams.get('id') || '';
    const pipKind = initialQueryParams.get('kind') === 'replay' ? 'replay' : 'channel';
    const pipSrcId = initialQueryParams.get('src') || '';
    const pipInitialTime = Math.max(0, Number(initialQueryParams.get('t') || '0') || 0);

    let pipChannel: StreamChannel | null = null;
    if (pipKind === 'replay') {
      const replayId = pipId.replace(/^replay-/, '');
      const rep = state.replays.find((r) => r.id === replayId);
      if (rep) pipChannel = buildReplayPseudoChannel(rep);
    } else {
      pipChannel = state.channels.find((c) => c.id === pipId) || state.channels[0] || null;
    }

    const enabledSources = pipChannel
      ? pipChannel.sources.filter((s) => s.enabled && s.rawUrl.trim().length > 0)
      : [];
    const activeSource =
      enabledSources.find((s) => s.id === pipSrcId) ||
      enabledSources.find((s) => s.id === pipChannel?.defaultSourceId) ||
      enabledSources[0] ||
      null;

    const postPipAction = (payload: Record<string, unknown>) => {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel(PIP_SYNC_CHANNEL);
        bc.postMessage(payload);
        bc.close();
      }
    };

    return (
      <div
        onMouseMove={revealPipChrome}
        onMouseEnter={revealPipChrome}
        onMouseLeave={() => {
          if (pipChromeTimerRef.current) window.clearTimeout(pipChromeTimerRef.current);
          setPipChromeVisible(false);
        }}
        onTouchStart={revealPipChrome}
        className="relative w-screen h-screen bg-black overflow-hidden select-none"
      >
        {pipChannel && activeSource ? (
          <LiveEmbedPlayer
            key={`${pipChannel.id}-${activeSource.id}`}
            channel={pipChannel}
            activeSource={activeSource}
            enabledSources={enabledSources}
            onSelectSource={() => undefined}
            initialTime={pipInitialTime}
            initialMuted={preferredMuted}
            onPlaybackTimeChange={(sec) => {
              playbackTimesRef.current[pipChannel!.id] = sec;
              postPipAction({
                type: 'time',
                key: pipChannel!.id,
                currentTime: sec,
                duration: playbackDurationsRef.current[pipChannel!.id] || 0,
              });
            }}
            onDurationChange={(dur) => {
              playbackDurationsRef.current[pipChannel!.id] = dur;
              postPipAction({
                type: 'time',
                key: pipChannel!.id,
                currentTime: playbackTimesRef.current[pipChannel!.id] || pipInitialTime,
                duration: dur,
              });
            }}
            onMuteChange={(nextMuted) => {
              setPreferredMuted(nextMuted);
              postPipAction({ type: 'mute', muted: nextMuted });
            }}
            compact
            nativePip
          />
        ) : (
          <div className="h-full w-full flex items-center justify-center text-xs text-white/75">
            Loading stream...
          </div>
        )}

        {/* Native PiP Hover/3s Auto-Hide Overlay Bar */}
        <div
          className={`transition-opacity duration-300 absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-3 py-2 bg-gradient-to-b from-black/85 via-black/40 to-transparent ${
            pipChromeVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {pipChannel?.liveLock && pipChannel?.status === 'live' && (
              <span className="h-2 w-2 rounded-full bg-[#E04F3E] animate-pulse shrink-0" />
            )}
            <span className="text-xs font-semibold text-white truncate drop-shadow">
              {pipChannel?.title || 'cappycinno stream'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => postPipAction({ type: 'expand' })}
              className="h-7 w-7 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center backdrop-blur-md transition-colors"
              title="Open full theater"
              aria-label="Open full theater"
            >
              <SquareArrowOutUpRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => postPipAction({ type: 'dock' })}
              className="h-7 px-2.5 rounded-full bg-black/55 hover:bg-black/80 text-[11px] font-semibold text-white flex items-center gap-1 backdrop-blur-md transition-colors"
              title="Dock back inside page"
            >
              <ArrowDownLeft className="w-3 h-3" />
              <span>Dock</span>
            </button>
            <button
              type="button"
              onClick={() => postPipAction({ type: 'close' })}
              className="h-7 w-7 rounded-full bg-black/55 hover:bg-[#C23B2B] text-white flex items-center justify-center backdrop-blur-md transition-colors"
              title="Close"
              aria-label="Close"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6F1E9] text-[#2C1A10] flex flex-col">
      {/* Three-Zone Warm Beige Coffee Top Bar with Custom cappycinno Logo */}
      <header className="sticky top-0 z-30 border-b border-[#DFD3C3] bg-[#FBF7F1]/95 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Custom cappycinno Brand Logo */}
          <button
            type="button"
            onClick={() => navigateHomeSection()}
            className="h-12 overflow-hidden flex items-center shrink-0 focus:outline-none"
            aria-label={state.platformTitle || 'cappycinno stream'}
          >
            <img
              src={LOGO_ASSET_PATH}
              alt={state.platformTitle || 'cappycinno stream'}
              className="h-16 sm:h-[72px] w-auto max-w-none object-contain mix-blend-multiply translate-y-[3%]"
            />
          </button>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => navigateHomeSection()}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                mode === 'public' && publicStage.type === 'home'
                  ? 'text-[#6B3F23] font-semibold'
                  : 'text-[#6F5341] hover:text-[#2C1A10]'
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => navigateHomeSection('livestreams')}
              className="text-[#6F5341] hover:text-[#2C1A10] whitespace-nowrap shrink-0 transition-colors"
            >
              Livestreams
            </button>
            <button
              type="button"
              onClick={() => navigateHomeSection('primetime-replays')}
              className="text-[#6F5341] hover:text-[#2C1A10] whitespace-nowrap shrink-0 transition-colors"
            >
              Primetime
            </button>
            <button
              type="button"
              onClick={() => navigateHomeSection('extra-episodes')}
              className="text-[#6F5341] hover:text-[#2C1A10] whitespace-nowrap shrink-0 transition-colors"
            >
              Extra
            </button>
            {state.channels.length >= 2 && (
              <button
                type="button"
                onClick={() => {
                  switchMode('public');
                  handleChangeStage({
                    type: 'dual',
                    leftChannelId: state.channels[0].id,
                    rightChannelId: state.channels[1].id,
                  });
                }}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  mode === 'public' && publicStage.type === 'dual'
                    ? 'text-[#6B3F23] font-semibold'
                    : 'text-[#6F5341] hover:text-[#2C1A10]'
                }`}
              >
                Dual Screen
              </button>
            )}
          </nav>

          {/* Zone 3: Top-Right Public Actions (Fan Voting Heart + Realtime Bell + Admin) */}
          <div className="flex items-center gap-2 shrink-0">
            {mode === 'public' && (
              <>
                <button
                  type="button"
                  onClick={() => handleChangeStage({ type: 'voting' })}
                  className="relative h-10 w-10 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] overflow-hidden flex items-center justify-center transition-colors shrink-0 p-1.5"
                  title="Housemates Fan Voting"
                  aria-label="Open Housemates Fan Voting"
                >
                  <img
                    src="/src/assets/images/Gemini_Generated_Image_pcm797pcm797pcm7.png"
                    alt="Fan Voting"
                    className="h-full w-full object-contain rounded-sm"
                  />
                </button>

                <button
                  type="button"
                  onClick={handleOpenAnnouncements}
                  className="relative h-10 w-10 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-[#6B3F23] flex items-center justify-center transition-colors shrink-0"
                  title="Live Announcements"
                  aria-label="Open Live Announcements"
                >
                  <Bell className="w-4 h-4" />
                  {unreadAnnouncements > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#C23B2B] text-[#FFFDF9] text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {unreadAnnouncements > 9 ? '9+' : unreadAnnouncements}
                    </span>
                  )}
                </button>
              </>
            )}

            {mode === 'public' ? (
              <button
                type="button"
                onClick={() => switchMode('admin')}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-[#D9CBB9] bg-[#EFE7DA] hover:bg-[#E4D7C5] text-xs font-semibold text-[#2C1A10] flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <Sliders className="w-3.5 h-3.5 text-[#6B3F23]" />
                <span>Admin</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  switchMode('public');
                  setPublicStage({ type: 'home' });
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <Tv className="w-3.5 h-3.5" />
                <span>View Site</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1">
        {loading ? (
          <div className="mx-auto max-w-7xl px-4 sm:px-6 pt-6 space-y-6">
            <div className="h-64 sm:h-80 w-full rounded-2xl bg-[#EFE7DA] border border-[#DFD3C3] animate-pulse" />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="aspect-video rounded-xl bg-[#EFE7DA] animate-pulse" />
              <div className="aspect-video rounded-xl bg-[#EFE7DA] animate-pulse" />
              <div className="aspect-video rounded-xl bg-[#EFE7DA] animate-pulse" />
            </div>
          </div>
        ) : mode === 'public' ? (
          <PublicStreamView
            state={state}
            stage={publicStage}
            onChangeStage={handleChangeStage}
            selectedSourceByChannel={selectedSourceByChannel}
            onSelectSource={handleSelectSource}
            onPopOut={handleLaunchPopout}
            getPlaybackTime={getPlaybackTime}
            onPlaybackTimeChange={handlePlaybackTimeChange}
            onDurationChange={handleDurationChange}
            preferredMuted={preferredMuted}
            onMuteChange={setPreferredMuted}
            watchHistory={watchHistory}
            onRemoveContinueWatching={handleRemoveContinueWatching}
            liveViewers={liveViewers}
            onSourceEnded={handleSourceEnded}
            voting={voting}
            voterSession={voterSession}
            onVote={handleCastVote}
            onSwitchVoterCode={handleSwitchVoterCode}
          />
        ) : (
          <AdminStudioView
            state={state}
            adminToken={adminToken}
            isDefaultPasscode={isDefaultPasscode}
            onLoginSuccess={handleLoginSuccess}
            onLogout={handleLogout}
            onStatePublished={(next) => {
              latestFingerprintRef.current = computeStateFingerprint(next);
              setState(next);
              try {
                localStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(next));
              } catch {
                // Ignore
              }
            }}
            onPasscodeUpdated={() => setIsDefaultPasscode(false)}
            announcements={announcements}
            onAnnouncementsUpdated={setAnnouncements}
            liveViewers={liveViewers}
            voting={voting}
            onVotingUpdated={setVoting}
          />
        )}
      </div>

      {/* Global Draggable Floating Pop-Out Video Window */}
      {popoutItem && (
        <FloatingPopoutPlayer
          item={popoutItem}
          pipSession={pipSession}
          onPipSessionChange={setPipSession}
          externalNotice={pipExternalNotice}
          initialTime={getPlaybackTime(popoutItem.channel.id)}
          initialMuted={preferredMuted}
          onPlaybackTimeChange={handlePlaybackTimeChange}
          onDurationChange={handleDurationChange}
          onMuteChange={setPreferredMuted}
          onSelectSource={handleSelectSource}
          onExpand={() => {
            if (pipSession && !pipSession.win.closed) {
              pipSession.win.close();
            }
            setPipSession(null);
            switchMode('public');
            if (popoutItem.kind === 'replay') {
              const replayId = popoutItem.channel.id.replace(/^replay-/, '');
              touchReplayHistory(replayId);
              setPublicStage({ type: 'replay', replayId });
            } else {
              setPublicStage({ type: 'single', channelId: popoutItem.channel.id });
            }
            setPopoutItem(null);
          }}
          onClose={() => {
            if (pipSession && !pipSession.win.closed) {
              pipSession.win.close();
            }
            setPipSession(null);
            setPopoutItem(null);
          }}
        />
      )}
      {/* Public Modals: Housemates Fan Voting & Live Announcements */}
      <AnnouncementsModal
        open={announcementsOpen}
        onClose={() => setAnnouncementsOpen(false)}
        announcements={announcements}
      />

      <FanVotingModal
        open={votingOpen}
        onClose={() => setVotingOpen(false)}
        voting={voting}
        voterSession={voterSession}
        onVote={handleCastVote}
        onSwitchVoterCode={handleSwitchVoterCode}
      />

      {/* Subtle Live Sync Notification for Viewers */}
      {liveUpdateNotice && (
        <div className="fixed bottom-4 left-4 z-40 px-3.5 py-2 rounded-full border border-[#CBB8A1] bg-[#FFFDF9]/95 backdrop-blur-md shadow-lg text-xs font-semibold text-[#2C1A10] flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#2E6F40] animate-pulse" />
          <span>{liveUpdateNotice}</span>
        </div>
      )}
    </div>
  );
}
