import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  Columns2,
  Copy,
  Crown,
  Eye,
  Heart,
  KeyRound,
  Lock,
  PictureInPicture2,
  Play,
  Radio,
  Search,
  Server,
  Trophy,
  Tv,
  X,
} from 'lucide-react';
import type {
  EpisodeReplay,
  LiveViewerStats,
  PlatformState,
  StreamChannel,
  StreamSource,
  WatchProgressEntry,
} from '../types/stream.ts';
import { PLATFORM_LABELS } from '../utils/embedParser.ts';
import type { PopoutItem } from './FloatingPopoutPlayer.tsx';
import { LiveEmbedPlayer } from './LiveEmbedPlayer.tsx';

export type PublicStageMode =
  | { type: 'home' }
  | { type: 'single'; channelId: string }
  | { type: 'dual'; leftChannelId: string; rightChannelId: string }
  | { type: 'replay'; replayId: string }
  | { type: 'voting' };

interface PublicStreamViewProps {
  state: PlatformState;
  stage: PublicStageMode;
  onChangeStage: (next: PublicStageMode) => void;
  selectedSourceByChannel: Record<string, string>;
  onSelectSource: (channelId: string, sourceId: string) => void;
  onPopOut: (item: PopoutItem) => void;
  getPlaybackTime?: (key: string) => number;
  onPlaybackTimeChange?: (key: string, seconds: number) => void;
  onDurationChange?: (key: string, duration: number) => void;
  preferredMuted?: boolean;
  onMuteChange?: (muted: boolean) => void;
  watchHistory: Record<string, WatchProgressEntry>;
  onRemoveContinueWatching: (replayId: string) => void;
  liveViewers?: LiveViewerStats;
  onSourceEnded?: (channelId: string) => void;
  voting?: import('../types/stream.ts').VotingState;
  voterSession?: import('../types/stream.ts').VoterSessionStatus | null;
  onVote?: (housemateId: string, count?: number) => Promise<{ ok: boolean; error?: string }>;
  onSwitchVoterCode?: (code: string) => Promise<{ ok: boolean; error?: string }>;
}

const FALLBACK_PRIMETIME_COVER = '/src/assets/images/primetime_stream_cover_1797169991527.jpg';
const FALLBACK_EXTRA_COVER = '/src/assets/images/extra_stream_cover_1797169990757.jpg';
const FALLBACK_PRIMETIME_REPLAY = '/src/assets/images/primetime_replay_thumb_1797169991416.jpg';
const FALLBACK_EXTRA_REPLAY = '/src/assets/images/extra_replay_thumb_1797169992574.jpg';

function resolveChannelSource(
  channel: StreamChannel | undefined,
  selectedSourceByChannel: Record<string, string>
): { enabledSources: StreamSource[]; activeSource: StreamSource | null } {
  if (!channel) return { enabledSources: [], activeSource: null };
  const enabledSources = channel.sources.filter(
    (s) => s.enabled && s.rawUrl.trim().length > 0
  );
  if (enabledSources.length === 0) return { enabledSources: [], activeSource: null };
  const savedId = selectedSourceByChannel[channel.id];
  const activeSource =
    enabledSources.find((s) => s.id === savedId) ||
    enabledSources.find((s) => s.id === channel.defaultSourceId) ||
    enabledSources[0];
  return { enabledSources, activeSource };
}

function replayToPseudoChannel(replay: EpisodeReplay): StreamChannel {
  return {
    id: `replay-${replay.id}`,
    title: replay.title,
    subtitle: replay.description,
    categoryTag: replay.category === 'primetime' ? 'Primetime Replay' : 'Extra Replay',
    thumbnailUrl: replay.thumbnailUrl,
    status: 'live',
    liveLock: false,
    standbyMessage: '',
    defaultSourceId: `replay-src-${replay.id}`,
    updatedAt: replay.createdAt,
    sources: [
      {
        id: `replay-src-${replay.id}`,
        label: `${replay.episodeLabel} · ${PLATFORM_LABELS[replay.platform]}`,
        rawUrl: replay.rawUrl,
        platform: replay.platform,
        qualityLabel: replay.durationLabel || 'Full Episode',
        enabled: true,
      },
    ],
  };
}

export const PublicStreamView: React.FC<PublicStreamViewProps> = ({
  state,
  stage,
  onChangeStage,
  selectedSourceByChannel,
  onSelectSource,
  onPopOut,
  getPlaybackTime,
  onPlaybackTimeChange,
  onDurationChange,
  preferredMuted = false,
  onMuteChange,
  watchHistory,
  onRemoveContinueWatching,
  liveViewers,
  onSourceEnded,
  voting,
  voterSession,
  onVote,
  onSwitchVoterCode,
}) => {
  const [theaterMode, setTheaterMode] = useState<boolean>(false);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});
  const [showAllContinue, setShowAllContinue] = useState<boolean>(false);
  const [showAllPrimetime, setShowAllPrimetime] = useState<boolean>(false);
  const [showAllExtra, setShowAllExtra] = useState<boolean>(false);

  const PREVIEW_ROW_LIMIT = 4;

  const formatTimestamp = (totalSeconds: number): string => {
    if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '0:00';
    const secs = Math.floor(totalSeconds);
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  };

  const continueWatchingList = useMemo(() => {
    const replayMap = new Map(
      (state.replays || []).filter((r) => r.enabled).map((r) => [r.id, r])
    );
    return Object.values(watchHistory || {})
      .filter((entry) => replayMap.has(entry.replayId))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((entry) => ({
        entry,
        replay: replayMap.get(entry.replayId)!,
      }));
  }, [watchHistory, state.replays]);

  const visibleContinueWatching =
    !showAllContinue && continueWatchingList.length > PREVIEW_ROW_LIMIT
      ? continueWatchingList.slice(0, PREVIEW_ROW_LIMIT)
      : continueWatchingList;

  const extractDayNumber = (rep: EpisodeReplay): number => {
    const match = `${rep.episodeLabel} ${rep.title}`.match(/day\s+(\d+)/i);
    return match ? Number(match[1]) : 0;
  };

  const channels = state.channels;
  const primetimeReplays = useMemo(
    () =>
      (state.replays || [])
        .filter((r) => r.enabled && r.category === 'primetime')
        .sort((a, b) => {
          const dayDiff = extractDayNumber(b) - extractDayNumber(a);
          if (dayDiff !== 0) return dayDiff;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }),
    [state.replays]
  );

  const visiblePrimetimeReplays =
    !showAllPrimetime && primetimeReplays.length > PREVIEW_ROW_LIMIT
      ? primetimeReplays.slice(0, PREVIEW_ROW_LIMIT)
      : primetimeReplays;

  const extraReplays = useMemo(
    () =>
      (state.replays || [])
        .filter((r) => r.enabled && r.category === 'extra')
        .sort((a, b) => {
          const dayDiff = extractDayNumber(b) - extractDayNumber(a);
          if (dayDiff !== 0) return dayDiff;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }),
    [state.replays]
  );

  const visibleExtraReplays =
    !showAllExtra && extraReplays.length > PREVIEW_ROW_LIMIT
      ? extraReplays.slice(0, PREVIEW_ROW_LIMIT)
      : extraReplays;

  const heroChannel = useMemo(
    () => channels.find((c) => c.id === state.activeChannelId) || channels[0],
    [channels, state.activeChannelId]
  );

  useEffect(() => {
    if (stage.type === 'single' && !channels.some((c) => c.id === stage.channelId)) {
      onChangeStage({ type: 'home' });
    }
    if (stage.type === 'replay' && !state.replays.some((r) => r.id === stage.replayId)) {
      onChangeStage({ type: 'home' });
    }
  }, [stage, channels, state.replays, onChangeStage]);

  const launchChannelPopOut = (channel: StreamChannel) => {
    const { activeSource } = resolveChannelSource(channel, selectedSourceByChannel);
    onPopOut({
      kind: 'channel',
      channel,
      sourceId: activeSource?.id || '',
    });
  };

  const launchReplayPopOut = (replay: EpisodeReplay) => {
    const pseudo = replayToPseudoChannel(replay);
    onPopOut({
      kind: 'replay',
      channel: pseudo,
      sourceId: pseudo.defaultSourceId,
    });
  };

  // ==================== 1. SINGLE LIVESTREAM THEATER ====================
  if (stage.type === 'single') {
    const activeChannel =
      channels.find((c) => c.id === stage.channelId) || heroChannel;

    if (!activeChannel) return null;
    const { enabledSources, activeSource } = resolveChannelSource(
      activeChannel,
      selectedSourceByChannel
    );

    return (
      <main className="w-full pb-14">
        <div className="border-b border-[#DFD3C3] bg-[#EFE7DA]">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 overflow-x-auto">
              <button
                type="button"
                onClick={() => onChangeStage({ type: 'home' })}
                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#FFFDF9] hover:bg-[#E7DAC9] border border-[#D9CBB9] text-xs font-medium text-[#2C1A10] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Home</span>
              </button>

              {channels.map((ch) => {
                const isSelected = ch.id === activeChannel.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => onChangeStage({ type: 'single', channelId: ch.id })}
                    className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-[#6B3F23] text-[#FFFDF9]'
                        : 'text-[#6F5341] hover:text-[#2C1A10] hover:bg-[#FFFDF9]/70'
                    }`}
                  >
                    {ch.status === 'live' && (
                      <span
                        className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                          isSelected ? 'bg-[#F5E8D8]' : 'bg-[#C23B2B]'
                        }`}
                      />
                    )}
                    <span>{ch.title}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {channels.length >= 2 && (
                <button
                  type="button"
                  onClick={() =>
                    onChangeStage({
                      type: 'dual',
                      leftChannelId: channels[0].id,
                      rightChannelId: channels[1].id,
                    })
                  }
                  className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#E7DAC9] text-xs font-medium text-[#2C1A10] flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <Columns2 className="w-3.5 h-3.5 text-[#6B3F23]" />
                  <span>Dual Screen</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  launchChannelPopOut(activeChannel);
                  onChangeStage({ type: 'home' });
                }}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#E7DAC9] text-xs font-medium text-[#2C1A10] flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <PictureInPicture2 className="w-3.5 h-3.5 text-[#6B3F23]" />
                <span>Pop Out</span>
              </button>
            </div>
          </div>
        </div>

        <section
          className={`mx-auto transition-all duration-200 ${
            theaterMode
              ? 'max-w-[1600px] px-0 sm:px-4 pt-0 sm:pt-4'
              : 'max-w-6xl px-0 sm:px-6 pt-0 sm:pt-6'
          }`}
        >
          <LiveEmbedPlayer
            key={activeChannel.id}
            channel={activeChannel}
            activeSource={activeSource}
            enabledSources={enabledSources}
            onSelectSource={(sourceId) => onSelectSource(activeChannel.id, sourceId)}
            theaterMode={theaterMode}
            onToggleTheater={() => setTheaterMode((prev) => !prev)}
            initialTime={getPlaybackTime?.(activeChannel.id) ?? 0}
            initialMuted={preferredMuted}
            onPlaybackTimeChange={(sec) => onPlaybackTimeChange?.(activeChannel.id, sec)}
            onMuteChange={onMuteChange}
            onSourceEnded={() => onSourceEnded?.(activeChannel.id)}
            onPopOut={() => {
              launchChannelPopOut(activeChannel);
              onChangeStage({ type: 'home' });
            }}
          />
        </section>

        <section
          className={`mx-auto px-4 sm:px-6 mt-5 sm:mt-6 ${
            theaterMode ? 'max-w-[1600px]' : 'max-w-6xl'
          }`}
        >
          <div className="pb-5 border-b border-[#DFD3C3]">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#6F5341] mb-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#2C1A10]">
                {activeChannel.status === 'live' ? (
                  <>
                    <span className="h-2 w-2 rounded-full bg-[#C23B2B] animate-pulse" />
                    Live Now
                  </>
                ) : activeChannel.status === 'standby' ? (
                  'Standby'
                ) : (
                  'Offline'
                )}
              </span>
              {activeSource && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{activeSource.label}</span>
                  <span aria-hidden="true">·</span>
                  <span>{PLATFORM_LABELS[activeSource.platform]}</span>
                </>
              )}
              {activeChannel.liveLock && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-[#6B3F23] font-medium">
                    <Lock className="w-3 h-3" />
                    Live Locked
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-medium text-[#2C1A10] tabular-nums">
                <Eye className="w-3.5 h-3.5 text-[#6B3F23]" />
                {(liveViewers?.channelCounts?.[activeChannel.id] ?? 0).toLocaleString()} watching now
              </span>
            </div>

            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#2C1A10] tracking-tight text-balance">
              {activeChannel.title}
            </h1>
            {activeChannel.subtitle && (
              <p className="mt-2 text-sm sm:text-base text-[#6F5341] max-w-2xl">
                {activeChannel.subtitle}
              </p>
            )}
          </div>

          <div className="mt-6">
            <div className="flex items-center justify-between gap-4 mb-3">
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-[#6B3F23] shrink-0" />
                <h2 className="font-display text-sm sm:text-base font-semibold text-[#2C1A10]">
                  Main & Alternate Stream Links
                </h2>
              </div>
              <span className="text-xs text-[#6F5341] font-mono">
                {enabledSources.length} {enabledSources.length === 1 ? 'link' : 'links'}
              </span>
            </div>

            {enabledSources.length === 0 ? (
              <div className="rounded-xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 text-sm text-[#6F5341]">
                No active embed link is configured for {activeChannel.title} right now.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {enabledSources.map((src, idx) => {
                  const isSelected = activeSource?.id === src.id;
                  return (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => onSelectSource(activeChannel.id, src.id)}
                      className={`min-h-[56px] w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-colors ${
                        isSelected
                          ? 'bg-[#EFE7DA] border-[#6B3F23] text-[#2C1A10]'
                          : 'bg-[#FFFDF9] border-[#DFD3C3] text-[#4E3628] hover:bg-[#F5EFE6] hover:border-[#B5987C] hover:text-[#2C1A10]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{src.label}</div>
                        <div className="mt-0.5 text-xs text-[#6F5341] flex items-center gap-1.5 truncate">
                          <span>{idx === 0 ? 'Primary Link' : `Alternate ${idx}`}</span>
                          <span aria-hidden="true">·</span>
                          <span>{PLATFORM_LABELS[src.platform]}</span>
                          <span aria-hidden="true">·</span>
                          <span>{src.qualityLabel || 'Auto'}</span>
                        </div>
                      </div>
                      <div
                        className={`h-6 w-6 rounded-full flex items-center justify-center shrink-0 ${
                          isSelected
                            ? 'bg-[#6B3F23] text-[#FFFDF9]'
                            : 'bg-[#EFE7DA] text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>
    );
  }

  // ==================== 2. DUAL SCREEN BEZEL-LESS CINEMA VIEW ====================
  if (stage.type === 'dual') {
    const leftChannel =
      channels.find((c) => c.id === stage.leftChannelId) || channels[0];
    const rightChannel =
      channels.find((c) => c.id === stage.rightChannelId) ||
      channels[1] ||
      channels[0];

    const renderDualSlot = (
      slotTitle: string,
      channel: StreamChannel | undefined,
      onChangeChannel: (nextId: string) => void
    ) => {
      if (!channel) return null;
      const { enabledSources, activeSource } = resolveChannelSource(
        channel,
        selectedSourceByChannel
      );
      const count = liveViewers?.channelCounts?.[channel.id] ?? 0;

      return (
        <div className="relative group bg-[#0C0806] overflow-hidden">
          <LiveEmbedPlayer
            channel={channel}
            activeSource={activeSource}
            enabledSources={enabledSources}
            onSelectSource={(srcId) => onSelectSource(channel.id, srcId)}
            initialMuted={slotTitle === 'Screen 1' ? preferredMuted : true}
            onPopOut={() => launchChannelPopOut(channel)}
            compact
            borderless
          />

          {/* Floating Bezel-Less Overlay HUD (fades away cleanly when watching) */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 px-3 py-2.5 bg-gradient-to-b from-black/80 via-black/35 to-transparent flex flex-wrap items-center justify-between gap-2 opacity-95 lg:opacity-0 lg:group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200">
            <div className="pointer-events-auto flex items-center gap-2 min-w-0">
              {channel.status === 'live' && (
                <span className="h-2 w-2 rounded-full bg-[#E04F3E] animate-pulse shrink-0" />
              )}
              <select
                value={channel.id}
                onChange={(e) => onChangeChannel(e.target.value)}
                aria-label={`${slotTitle} livestream selector`}
                className="bg-black/65 hover:bg-black/85 border border-white/20 rounded-lg px-2.5 py-1 text-xs font-semibold text-white focus:outline-none focus:border-[#D49B6A] max-w-[175px] backdrop-blur-md"
              >
                {channels.map((opt) => (
                  <option key={opt.id} value={opt.id} className="bg-[#1A0F08] text-white">
                    {opt.title}
                  </option>
                ))}
              </select>

              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-white/85 tabular-nums whitespace-nowrap">
                <Eye className="w-3 h-3 text-[#E8B890]" />
                {count.toLocaleString()}
              </span>
            </div>

            <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
              {enabledSources.length > 1 && (
                <select
                  value={activeSource?.id || ''}
                  onChange={(e) => onSelectSource(channel.id, e.target.value)}
                  aria-label={`${slotTitle} link selector`}
                  className="bg-black/65 hover:bg-black/85 border border-white/20 rounded-lg px-2 py-1 text-[11px] font-medium text-white focus:outline-none max-w-[130px] backdrop-blur-md"
                >
                  {enabledSources.map((src) => (
                    <option key={src.id} value={src.id} className="bg-[#1A0F08] text-white">
                      {src.label}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => launchChannelPopOut(channel)}
                className="h-7 px-2.5 rounded-lg bg-black/65 hover:bg-black/85 border border-white/20 text-[11px] font-medium text-white flex items-center gap-1 backdrop-blur-md transition-colors whitespace-nowrap"
              >
                <PictureInPicture2 className="w-3 h-3 text-[#E8B890]" />
                <span>Pop Out</span>
              </button>

              <button
                type="button"
                onClick={() => onChangeStage({ type: 'single', channelId: channel.id })}
                className="h-7 px-2.5 rounded-lg bg-[#6B3F23] hover:bg-[#824D2B] text-[11px] font-semibold text-[#FFFDF9] transition-colors whitespace-nowrap"
              >
                Solo
              </button>
            </div>
          </div>
        </div>
      );
    };

    return (
      <main className="w-full min-h-[calc(100vh-4rem)] bg-[#0C0806] flex flex-col">
        <div className="border-b border-white/10 bg-[#160E09] text-[#FFFDF9]">
          <div className="mx-auto max-w-[1800px] px-3 sm:px-5 py-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => onChangeStage({ type: 'home' })}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-[#FFFDF9] flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Home</span>
              </button>
              <div className="flex items-center gap-2 min-w-0">
                <Columns2 className="w-4 h-4 text-[#E8B890] shrink-0" />
                <h1 className="font-display text-sm font-bold text-[#FFFDF9] truncate">
                  Dual Screen Live
                </h1>
              </div>
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-[#E8DDD0] tabular-nums whitespace-nowrap">
                <span aria-hidden="true">·</span>
                <Eye className="w-3.5 h-3.5 text-[#E8B890]" />
                {(liveViewers?.totalActiveViewers ?? 0).toLocaleString()} watching live
              </span>
            </div>

            <button
              type="button"
              onClick={() =>
                onChangeStage({
                  type: 'dual',
                  leftChannelId: stage.rightChannelId,
                  rightChannelId: stage.leftChannelId,
                })
              }
              className="min-h-[36px] px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-[#FFFDF9] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              title="Swap left and right streams"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#E8B890]" />
              <span className="hidden sm:inline">Swap Screens</span>
            </button>
          </div>
        </div>

        <section className="w-full flex-1 flex items-center bg-[#0C0806]">
          <div className="w-full grid grid-cols-1 lg:grid-cols-2 gap-[2px] bg-[#24160E]">
            {renderDualSlot('Screen 1', leftChannel, (nextId) =>
              onChangeStage({
                type: 'dual',
                leftChannelId: nextId,
                rightChannelId: stage.rightChannelId,
              })
            )}
            {renderDualSlot('Screen 2', rightChannel, (nextId) =>
              onChangeStage({
                type: 'dual',
                leftChannelId: stage.leftChannelId,
                rightChannelId: nextId,
              })
            )}
          </div>
        </section>
      </main>
    );
  }

  // ==================== 3. EPISODE REPLAY THEATER ====================
  if (stage.type === 'replay') {
    const replay = state.replays.find((r) => r.id === stage.replayId);
    if (!replay) return null;
    const pseudo = replayToPseudoChannel(replay);
    const activeSource = pseudo.sources[0] || null;
    const sameCategoryReplays = (state.replays || []).filter(
      (r) => r.enabled && r.category === replay.category && r.id !== replay.id
    );

    return (
      <main className="w-full pb-14">
        <div className="border-b border-[#DFD3C3] bg-[#EFE7DA]">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => onChangeStage({ type: 'home' })}
              className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#FFFDF9] hover:bg-[#E7DAC9] border border-[#D9CBB9] text-xs font-medium text-[#2C1A10] flex items-center gap-1.5 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Home</span>
            </button>

            <button
              type="button"
              onClick={() => {
                launchReplayPopOut(replay);
                onChangeStage({ type: 'home' });
              }}
              className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#E7DAC9] text-xs font-medium text-[#2C1A10] flex items-center gap-1.5 transition-colors"
            >
              <PictureInPicture2 className="w-3.5 h-3.5 text-[#6B3F23]" />
              <span>Pop Out Replay</span>
            </button>
          </div>
        </div>

        <section className="mx-auto max-w-6xl px-0 sm:px-6 pt-0 sm:pt-6">
          <LiveEmbedPlayer
            key={pseudo.id}
            channel={pseudo}
            activeSource={activeSource}
            enabledSources={pseudo.sources}
            onSelectSource={() => undefined}
            initialTime={getPlaybackTime?.(pseudo.id) ?? 0}
            initialMuted={preferredMuted}
            onPlaybackTimeChange={(sec) => onPlaybackTimeChange?.(pseudo.id, sec)}
            onDurationChange={(dur) => onDurationChange?.(pseudo.id, dur)}
            onMuteChange={onMuteChange}
            onPopOut={() => {
              launchReplayPopOut(replay);
              onChangeStage({ type: 'home' });
            }}
          />
        </section>

        <section className="mx-auto max-w-6xl px-4 sm:px-6 mt-5 sm:mt-6">
          <div className="pb-6 border-b border-[#DFD3C3]">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#6F5341] mb-2">
              <span className="font-semibold text-[#6B3F23]">
                {replay.category === 'primetime' ? 'Primetime Replay' : 'Extra Full Episode'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{replay.episodeLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{replay.durationLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{PLATFORM_LABELS[replay.platform]}</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#2C1A10] tracking-tight text-balance">
              {replay.title}
            </h1>
            {replay.description && (
              <p className="mt-2 text-sm sm:text-base text-[#6F5341] max-w-2xl">
                {replay.description}
              </p>
            )}
          </div>

          {sameCategoryReplays.length > 0 && (
            <div className="mt-6">
              <div className="flex items-center justify-between gap-3 mb-3">
                <h2 className="font-display text-base font-semibold text-[#2C1A10]">
                  More {replay.category === 'primetime' ? 'Primetime Replays' : 'Extra Full Episodes'}
                </h2>
                {sameCategoryReplays.length > 8 && (
                  <button
                    type="button"
                    onClick={() => onChangeStage({ type: 'home' })}
                    className="text-xs font-semibold text-[#6B3F23] hover:underline"
                  >
                    Browse all {sameCategoryReplays.length + 1} episodes
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {sameCategoryReplays.slice(0, 8).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onChangeStage({ type: 'replay', replayId: item.id })}
                    className="group text-left rounded-xl border border-[#DFD3C3] bg-[#FFFDF9] hover:border-[#A88368] overflow-hidden transition-colors shadow-sm"
                  >
                    <div className="relative aspect-video bg-[#140D08] overflow-hidden">
                      <img
                        src={
                          brokenThumbs[item.id]
                            ? item.category === 'primetime'
                              ? FALLBACK_PRIMETIME_REPLAY
                              : FALLBACK_EXTRA_REPLAY
                            : item.thumbnailUrl
                        }
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setBrokenThumbs((prev) => ({ ...prev, [item.id]: true }))
                        }
                        className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#1A0F08]/85 via-[#1A0F08]/20 to-transparent" />
                      <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-xs text-[#FFFDF9]">
                        <span>{item.episodeLabel}</span>
                        <span>{item.durationLabel}</span>
                      </div>
                    </div>
                    <div className="p-3.5">
                      <div className="font-display text-sm font-semibold text-[#2C1A10] line-clamp-2">
                        {item.title}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      </main>
    );
  }

  // ==================== 4.5. FAN VOTING PAGE ====================
  if (stage.type === 'voting') {
    return (
      <VotingPage
        voting={voting}
        voterSession={voterSession ?? null}
        onVote={onVote ?? (async () => ({ ok: false }))}
        onSwitchVoterCode={onSwitchVoterCode ?? (async () => ({ ok: false }))}
        onBack={() => onChangeStage({ type: 'home' })}
      />
    );
  }

  // ==================== 4. NETFLIX-STYLE BEIGE COFFEE HOMEPAGE ====================
  return (
    <main className="w-full pb-16">
      {/* Featured Cinema Hero Banner */}
      {heroChannel && (
        <section className="mx-auto max-w-7xl px-4 sm:px-6 pt-5 sm:pt-6">
          <div className="relative rounded-2xl border border-[#DFD3C3] overflow-hidden bg-[#1D120B] shadow-[0_18px_50px_rgba(44,26,16,0.16)]">
            <div className="absolute inset-0">
              <img
                src={heroChannel.thumbnailUrl || FALLBACK_PRIMETIME_COVER}
                alt={heroChannel.title}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover opacity-55"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#1A0F08]/95 via-[#1A0F08]/80 to-[#1A0F08]/35" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#1A0F08]/90 via-transparent to-[#1A0F08]/40" />
            </div>

            <div className="relative z-10 px-6 py-10 sm:px-10 sm:py-14 lg:py-16">
              <div className="max-w-2xl">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#E8DDD0] mb-3">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#FFFDF9]">
                    {heroChannel.status === 'live' ? (
                      <>
                        <span className="h-2 w-2 rounded-full bg-[#E04F3E] animate-pulse" />
                        LIVE NOW
                      </>
                    ) : (
                      <>
                        <Radio className="w-3.5 h-3.5 text-[#E8B890]" />
                        STANDBY
                      </>
                    )}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{heroChannel.categoryTag || 'Featured Broadcast'}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {heroChannel.sources.filter((s) => s.enabled).length} Stream{' '}
                    {heroChannel.sources.filter((s) => s.enabled).length === 1
                      ? 'Link'
                      : 'Links'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Eye className="w-3.5 h-3.5 text-[#E8B890]" />
                    {(liveViewers?.totalActiveViewers ?? 0).toLocaleString()} watching live
                  </span>
                </div>

                <h1 className="font-display text-3xl sm:text-5xl font-extrabold text-[#FFFDF9] tracking-tight text-balance">
                  {heroChannel.title}
                </h1>

                {heroChannel.subtitle && (
                  <p className="mt-3 text-sm sm:text-base text-[#E8DDD0] leading-relaxed max-w-xl">
                    {heroChannel.subtitle}
                  </p>
                )}

                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeStage({ type: 'single', channelId: heroChannel.id })
                    }
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#6B3F23] hover:bg-[#824D2B] text-sm font-semibold text-[#FFFDF9] flex items-center gap-2 shadow-lg transition-colors whitespace-nowrap"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Watch Live</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Netflix-Style Rows Container */}
      <div className="mx-auto max-w-7xl px-4 sm:px-6 space-y-10 mt-8 sm:mt-10">
        {/* ROW 1: LIVESTREAMS */}
        <section id="livestreams">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#2C1A10] tracking-tight">
                Livestreams
              </h2>
              <p className="text-xs sm:text-sm text-[#6F5341] mt-0.5">
                Watch individually, pop out on screen, or watch two streams simultaneously
              </p>
            </div>

            {channels.length >= 2 && (
              <button
                type="button"
                onClick={() =>
                  onChangeStage({
                    type: 'dual',
                    leftChannelId: channels[0].id,
                    rightChannelId: channels[1].id,
                  })
                }
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-xs font-semibold text-[#2C1A10] flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
              >
                <Columns2 className="w-4 h-4 text-[#6B3F23]" />
                <span>Open Dual Screen</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {channels.map((ch, idx) => {
              const enabledCount = ch.sources.filter(
                (s) => s.enabled && s.rawUrl.trim()
              ).length;
              const coverSrc =
                ch.thumbnailUrl ||
                (idx % 2 === 0 ? FALLBACK_PRIMETIME_COVER : FALLBACK_EXTRA_COVER);

              return (
                <div
                  key={ch.id}
                  className="group rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] hover:border-[#A88368] overflow-hidden flex flex-col transition-colors shadow-[0_2px_12px_rgba(44,26,16,0.06)]"
                >
                  <button
                    type="button"
                    onClick={() => onChangeStage({ type: 'single', channelId: ch.id })}
                    className="relative aspect-video w-full bg-[#140D08] overflow-hidden text-left"
                  >
                    <img
                      src={brokenThumbs[ch.id] ? FALLBACK_PRIMETIME_COVER : coverSrc}
                      alt={ch.title}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setBrokenThumbs((prev) => ({ ...prev, [ch.id]: true }))
                      }
                      className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#1A0F08]/90 via-[#1A0F08]/30 to-transparent" />

                    <div className="absolute top-3 left-3 flex items-center gap-2 text-xs font-semibold text-white">
                      {ch.status === 'live' ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#C23B2B]">
                          <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                          LIVE
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-md bg-[#1A0F08]/80 border border-white/15 text-[#F5EFE6]">
                          {ch.status === 'standby' ? 'STANDBY' : 'OFFLINE'}
                        </span>
                      )}
                    </div>

                    <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <div className="h-12 w-12 rounded-full bg-[#6B3F23] text-[#FFFDF9] flex items-center justify-center shadow-xl">
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      </div>
                    </div>

                    <div className="absolute bottom-3 left-3.5 right-3.5">
                      <div className="text-xs text-[#E8DDD0] flex items-center gap-1.5 flex-wrap">
                        <span>{ch.categoryTag || 'Live Feed'}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {enabledCount} {enabledCount === 1 ? 'link' : 'alternate links'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Eye className="w-3 h-3 text-[#E8B890]" />
                          {(liveViewers?.channelCounts?.[ch.id] ?? 0).toLocaleString()} watching
                        </span>
                      </div>
                      <h3 className="font-display text-lg font-bold text-[#FFFDF9] mt-0.5 truncate">
                        {ch.title}
                      </h3>
                    </div>
                  </button>

                  <div className="p-3.5 flex items-center justify-between gap-2 border-t border-[#E8DDD0]">
                    <button
                      type="button"
                      onClick={() => onChangeStage({ type: 'single', channelId: ch.id })}
                      className="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Tv className="w-3.5 h-3.5" />
                      <span>Watch Stream</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => launchChannelPopOut(ch)}
                      className="min-h-[40px] px-3 py-2 rounded-xl border border-[#D9CBB9] bg-[#EFE7DA] hover:bg-[#E4D7C5] text-xs font-medium text-[#2C1A10] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      title="Pop out floating video"
                    >
                      <PictureInPicture2 className="w-3.5 h-3.5 text-[#6B3F23]" />
                      <span>Pop Out</span>
                    </button>
                  </div>
                </div>
              );
            })}

            {/* Dual Screen Card inside Livestreams Row */}
            {channels.length >= 2 && (
              <button
                type="button"
                onClick={() =>
                  onChangeStage({
                    type: 'dual',
                    leftChannelId: channels[0].id,
                    rightChannelId: channels[1].id,
                  })
                }
                className="group rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] hover:border-[#6B3F23] overflow-hidden flex flex-col text-left transition-colors shadow-[0_2px_12px_rgba(44,26,16,0.06)]"
              >
                <div className="relative aspect-video w-full bg-[#140D08] grid grid-cols-2 gap-0.5 overflow-hidden">
                  <div className="relative h-full overflow-hidden">
                    <img
                      src={channels[0].thumbnailUrl || FALLBACK_PRIMETIME_COVER}
                      alt={channels[0].title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover opacity-80 group-hover:scale-105 transition-transform duration-200"
                    />
                  </div>
                  <div className="relative h-full overflow-hidden">
                    <img
                      src={channels[1].thumbnailUrl || FALLBACK_EXTRA_COVER}
                      alt={channels[1].title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover opacity-80 group-hover:scale-105 transition-transform duration-200"
                    />
                  </div>
                  <div className="absolute inset-0 bg-gradient-to-t from-[#1A0F08]/95 via-[#1A0F08]/35 to-transparent" />
                  <div className="absolute bottom-3 left-3.5 right-3.5">
                    <div className="text-xs text-[#F2D5B8] font-semibold flex items-center gap-1.5">
                      <Columns2 className="w-3.5 h-3.5" />
                      <span>2-Screen Broadcast Mode</span>
                    </div>
                    <h3 className="font-display text-lg font-bold text-[#FFFDF9] mt-0.5 truncate">
                      Watch {channels[0].title} + {channels[1].title}
                    </h3>
                  </div>
                </div>

                <div className="p-3.5 flex items-center justify-between border-t border-[#E8DDD0] text-xs font-semibold text-[#2C1A10]">
                  <span>Launch Dual Screen View</span>
                  <Columns2 className="w-4 h-4 text-[#6B3F23]" />
                </div>
              </button>
            )}
          </div>
        </section>

        {/* ROW 1.5: CONTINUE WATCHING */}
        {continueWatchingList.length > 0 && <section id="continue-watching">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#2C1A10] tracking-tight">
                Continue Watching
              </h2>
              <p className="text-xs sm:text-sm text-[#6F5341] mt-0.5">
                Pick up episodes right where you left off
              </p>
            </div>

            {continueWatchingList.length > PREVIEW_ROW_LIMIT && (
              <button
                type="button"
                onClick={() => setShowAllContinue((prev) => !prev)}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-xs font-semibold text-[#6B3F23] transition-colors whitespace-nowrap shrink-0"
              >
                {showAllContinue ? 'Show Less' : `See All (${continueWatchingList.length})`}
              </button>
            )}
          </div>

          {continueWatchingList.length === 0 ? (
            <div className="rounded-xl border border-[#DFD3C3] bg-[#FFFDF9] px-4 py-3.5 text-xs sm:text-sm text-[#6F5341]">
              Play or pop out any Primetime or Extra episode below and your progress will automatically stay here.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {visibleContinueWatching.map(({ entry, replay }) => {
                const pct =
                  entry.duration > 0
                    ? Math.min(100, Math.max(4, Math.round((entry.currentTime / entry.duration) * 100)))
                    : entry.currentTime > 2
                      ? 18
                      : 6;
                const fallbackThumb =
                  replay.category === 'extra' ? FALLBACK_EXTRA_REPLAY : FALLBACK_PRIMETIME_REPLAY;

                return (
                  <div
                    key={replay.id}
                    className="group relative rounded-xl sm:rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] hover:border-[#A88368] overflow-hidden flex flex-row sm:flex-col transition-colors shadow-[0_2px_10px_rgba(44,26,16,0.05)]"
                  >
                    <div className="relative w-36 sm:w-full shrink-0 aspect-video bg-[#140D08] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => onChangeStage({ type: 'replay', replayId: replay.id })}
                        className="h-full w-full text-left block"
                      >
                        <img
                          src={
                            brokenThumbs[replay.id]
                              ? fallbackThumb
                              : replay.thumbnailUrl || fallbackThumb
                          }
                          alt={replay.title}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenThumbs((prev) => ({ ...prev, [replay.id]: true }))
                          }
                          className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#1A0F08]/90 via-[#1A0F08]/20 to-transparent" />
                        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                          <div className="h-10 w-10 sm:h-11 sm:w-11 rounded-full bg-[#FFFDF9] text-[#2C1A10] flex items-center justify-center shadow-lg">
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          </div>
                        </div>
                        <div className="absolute bottom-2 left-2 right-2 sm:bottom-3 sm:left-3 sm:right-3 text-[11px] sm:text-xs text-[#FFFDF9] flex items-center justify-between gap-2">
                          <span className="truncate font-semibold font-mono">
                            {entry.currentTime > 1
                              ? `Resume ${formatTimestamp(entry.currentTime)}`
                              : replay.episodeLabel}
                          </span>
                          {entry.duration > 0 && (
                            <span className="hidden sm:inline shrink-0 font-mono text-[#E8DDD0]">
                              {formatTimestamp(entry.duration)}
                            </span>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveContinueWatching(replay.id);
                        }}
                        className="absolute top-1.5 right-1.5 h-6 w-6 rounded-full bg-[#1A0F08]/75 hover:bg-[#C23B2B] text-white flex items-center justify-center opacity-85 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                        title="Remove from Continue Watching"
                        aria-label="Remove from Continue Watching"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>

                      {/* Coffee Progress Bar */}
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-black/55">
                        <div
                          className="h-full bg-[#D49B6A] transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="p-2.5 sm:p-3.5 flex-1 min-w-0 flex flex-col justify-between gap-2 sm:gap-3">
                      <div className="min-w-0">
                        <div className="text-[11px] text-[#6F5341] truncate">
                          {replay.category === 'primetime' ? 'Primetime' : 'Extra'} · {replay.episodeLabel}
                        </div>
                        <h3 className="font-display text-xs sm:text-sm font-semibold text-[#2C1A10] mt-0.5 line-clamp-2">
                          {replay.title}
                        </h3>
                      </div>

                      <div className="flex items-center gap-1.5 sm:gap-2">
                        <button
                          type="button"
                          onClick={() => onChangeStage({ type: 'replay', replayId: replay.id })}
                          className="flex-1 min-h-[34px] sm:min-h-[38px] px-2.5 sm:px-3 rounded-lg bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] transition-colors"
                        >
                          Resume
                        </button>
                        <button
                          type="button"
                          onClick={() => launchReplayPopOut(replay)}
                          className="min-h-[34px] min-w-[34px] sm:min-h-[38px] sm:min-w-[38px] rounded-lg border border-[#D9CBB9] hover:bg-[#EFE7DA] text-[#6F5341] hover:text-[#2C1A10] flex items-center justify-center transition-colors shrink-0"
                          title="Pop out replay"
                          aria-label="Pop out replay"
                        >
                          <PictureInPicture2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>}

        {/* ROW 2: PRIMETIME REPLAY */}
        <section id="primetime-replays">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#2C1A10] tracking-tight">
                Primetime
              </h2>
              <p className="text-xs sm:text-sm text-[#6F5341] mt-0.5">
                Primetime Replay full episodes
              </p>
            </div>

            {primetimeReplays.length > PREVIEW_ROW_LIMIT && (
              <button
                type="button"
                onClick={() => setShowAllPrimetime((prev) => !prev)}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-xs font-semibold text-[#6B3F23] transition-colors whitespace-nowrap shrink-0"
              >
                {showAllPrimetime ? 'Show Less' : `See All (${primetimeReplays.length})`}
              </button>
            )}
          </div>

          {primetimeReplays.length === 0 ? (
            <div className="rounded-xl border border-[#DFD3C3] bg-[#FFFDF9] p-6 text-sm text-[#6F5341]">
              No Primetime episode replays uploaded yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {visiblePrimetimeReplays.map((replay) => (
                <div
                  key={replay.id}
                  className="group rounded-xl sm:rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] hover:border-[#A88368] overflow-hidden flex flex-row sm:flex-col transition-colors shadow-[0_2px_10px_rgba(44,26,16,0.05)]"
                >
                  <button
                    type="button"
                    onClick={() => onChangeStage({ type: 'replay', replayId: replay.id })}
                    className="relative w-36 sm:w-full shrink-0 aspect-video bg-[#140D08] overflow-hidden text-left"
                  >
                    <img
                      src={
                        brokenThumbs[replay.id]
                          ? FALLBACK_PRIMETIME_REPLAY
                          : replay.thumbnailUrl || FALLBACK_PRIMETIME_REPLAY
                      }
                      alt={replay.title}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setBrokenThumbs((prev) => ({ ...prev, [replay.id]: true }))
                      }
                      className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#1A0F08]/85 via-[#1A0F08]/20 to-transparent" />
                    <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <div className="h-10 w-10 sm:h-11 sm:w-11 rounded-full bg-[#FFFDF9] text-[#2C1A10] flex items-center justify-center shadow-lg">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </div>
                    </div>
                    <div className="absolute bottom-1.5 left-2 right-2 sm:bottom-2.5 sm:left-3 sm:right-3 text-[11px] sm:text-xs text-[#FFFDF9] flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">{replay.episodeLabel}</span>
                      <span className="hidden sm:inline shrink-0 font-mono text-[#E8DDD0]">
                        {replay.durationLabel}
                      </span>
                    </div>
                  </button>

                  <div className="p-2.5 sm:p-3.5 flex-1 min-w-0 flex flex-col justify-between gap-2 sm:gap-3">
                    <div className="min-w-0">
                      <div className="text-[11px] text-[#6F5341] truncate">
                        Primetime · {replay.episodeLabel}
                      </div>
                      <h3 className="font-display text-xs sm:text-sm font-semibold text-[#2C1A10] mt-0.5 line-clamp-2">
                        {replay.title}
                      </h3>
                    </div>

                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={() => onChangeStage({ type: 'replay', replayId: replay.id })}
                        className="flex-1 min-h-[34px] sm:min-h-[38px] px-2.5 sm:px-3 rounded-lg bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] transition-colors"
                      >
                        Play
                      </button>
                      <button
                        type="button"
                        onClick={() => launchReplayPopOut(replay)}
                        className="min-h-[34px] min-w-[34px] sm:min-h-[38px] sm:min-w-[38px] rounded-lg border border-[#D9CBB9] hover:bg-[#EFE7DA] text-[#6F5341] hover:text-[#2C1A10] flex items-center justify-center transition-colors shrink-0"
                        title="Pop out replay"
                        aria-label="Pop out replay"
                      >
                        <PictureInPicture2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ROW 3: EXTRA FULL EPISODES */}
        <section id="extra-episodes">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#2C1A10] tracking-tight">
                Extra Full Episodes
              </h2>
              <p className="text-xs sm:text-sm text-[#6F5341] mt-0.5">
                Extra Replay full episodes &amp; studio sessions
              </p>
            </div>

            {extraReplays.length > PREVIEW_ROW_LIMIT && (
              <button
                type="button"
                onClick={() => setShowAllExtra((prev) => !prev)}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-xs font-semibold text-[#6B3F23] transition-colors whitespace-nowrap shrink-0"
              >
                {showAllExtra ? 'Show Less' : `See All (${extraReplays.length})`}
              </button>
            )}
          </div>

          {extraReplays.length === 0 ? (
            <div className="rounded-xl border border-[#DFD3C3] bg-[#FFFDF9] p-6 text-sm text-[#6F5341]">
              No Extra episode replays uploaded yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {visibleExtraReplays.map((replay) => (
                <div
                  key={replay.id}
                  className="group rounded-xl sm:rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] hover:border-[#A88368] overflow-hidden flex flex-row sm:flex-col transition-colors shadow-[0_2px_10px_rgba(44,26,16,0.05)]"
                >
                  <button
                    type="button"
                    onClick={() => onChangeStage({ type: 'replay', replayId: replay.id })}
                    className="relative w-36 sm:w-full shrink-0 aspect-video bg-[#140D08] overflow-hidden text-left"
                  >
                    <img
                      src={
                        brokenThumbs[replay.id]
                          ? FALLBACK_EXTRA_REPLAY
                          : replay.thumbnailUrl || FALLBACK_EXTRA_REPLAY
                      }
                      alt={replay.title}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setBrokenThumbs((prev) => ({ ...prev, [replay.id]: true }))
                      }
                      className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#1A0F08]/85 via-[#1A0F08]/20 to-transparent" />
                    <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <div className="h-10 w-10 sm:h-11 sm:w-11 rounded-full bg-[#FFFDF9] text-[#2C1A10] flex items-center justify-center shadow-lg">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </div>
                    </div>
                    <div className="absolute bottom-1.5 left-2 right-2 sm:bottom-2.5 sm:left-3 sm:right-3 text-[11px] sm:text-xs text-[#FFFDF9] flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">{replay.episodeLabel}</span>
                      <span className="hidden sm:inline shrink-0 font-mono text-[#E8DDD0]">
                        {replay.durationLabel}
                      </span>
                    </div>
                  </button>

                  <div className="p-2.5 sm:p-3.5 flex-1 min-w-0 flex flex-col justify-between gap-2 sm:gap-3">
                    <div className="min-w-0">
                      <div className="text-[11px] text-[#6F5341] truncate">
                        Extra Replay · {replay.episodeLabel}
                      </div>
                      <h3 className="font-display text-xs sm:text-sm font-semibold text-[#2C1A10] mt-0.5 line-clamp-2">
                        {replay.title}
                      </h3>
                    </div>

                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={() => onChangeStage({ type: 'replay', replayId: replay.id })}
                        className="flex-1 min-h-[34px] sm:min-h-[38px] px-2.5 sm:px-3 rounded-lg bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] transition-colors"
                      >
                        Play
                      </button>
                      <button
                        type="button"
                        onClick={() => launchReplayPopOut(replay)}
                        className="min-h-[34px] min-w-[34px] sm:min-h-[38px] sm:min-w-[38px] rounded-lg border border-[#D9CBB9] hover:bg-[#EFE7DA] text-[#6F5341] hover:text-[#2C1A10] flex items-center justify-center transition-colors shrink-0"
                        title="Pop out replay"
                        aria-label="Pop out replay"
                      >
                        <PictureInPicture2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ROW 4: FAN VOTE RANKINGS */}
        {voting && (voting.housemates ?? []).filter((h) => h.enabled).length > 0 && (
          <FanVoteWidget
            voting={voting}
            voterSession={voterSession ?? null}
            onVote={onVote ?? (async () => ({ ok: false }))}
            onOpenVoting={() => onChangeStage({ type: 'voting' })}
          />
        )}

      </div>
    </main>
  );
};

function srcIdFallback(id: string): string {
  return id;
}

// ==================== FAN VOTE WIDGET (HOMEPAGE) ====================
interface FanVoteWidgetProps {
  voting: import('../types/stream.ts').VotingState;
  voterSession: import('../types/stream.ts').VoterSessionStatus | null;
  onVote: (housemateId: string, count?: number) => Promise<{ ok: boolean; error?: string }>;
  onOpenVoting: () => void;
}

const FanVoteWidget: React.FC<FanVoteWidgetProps> = ({ voting, voterSession, onVote, onOpenVoting }) => {
  const [busyId, setBusyId] = React.useState('');
  const [localVotes, setLocalVotes] = React.useState<Record<string, number>>({});
  const [showPlus, setShowPlus] = React.useState<Record<string, boolean>>({});

  const enabled = (voting.housemates ?? []).filter((h) => h.enabled);
  const top3 = [...enabled].sort((a, b) => (b.votes || 0) - (a.votes || 0)).slice(0, 3);
  const remaining = voterSession?.remainingVotesToday ?? voting.dailyVoteLimit ?? 10;

  const handleVote = async (hmId: string) => {
    if (remaining <= 0 || busyId === hmId) return;
    setBusyId(hmId);
    try {
      const res = await onVote(hmId, 1);
      if (res.ok) {
        setLocalVotes((v) => ({ ...v, [hmId]: (v[hmId] || 0) + 1 }));
        setShowPlus((v) => ({ ...v, [hmId]: true }));
        setTimeout(() => setShowPlus((v) => ({ ...v, [hmId]: false })), 800);
      }
    } finally { setBusyId(''); }
  };

  const borderColor = (name: string) =>
    KAPAMILYA_NAMES.has(name) ? 'border-[#DC2626]' :
    KAPUSO_NAMES.has(name)    ? 'border-[#2563EB]' : 'border-[#DFD3C3]';

  const heartColor = (name: string) =>
    KAPAMILYA_NAMES.has(name) ? 'text-[#DC2626]' :
    KAPUSO_NAMES.has(name)    ? 'text-[#2563EB]' : 'text-[#6B3F23]';

  const avatarGrad = (name: string) =>
    KAPAMILYA_NAMES.has(name) ? 'from-[#DC2626] to-[#EF4444]' :
    KAPUSO_NAMES.has(name)    ? 'from-[#1D4ED8] to-[#3B82F6]' : 'from-[#6B3F23] to-[#9E623D]';

  const rankColors = ['text-[#D97706]', 'text-[#6B7280]', 'text-[#92400E]'];

  return (
    <section id="fan-vote" className="mt-8">
      {/* Section header */}
      <div className="flex items-center justify-between gap-4 mb-4">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-[#2C1A10] tracking-tight flex items-center gap-2">
            <Heart className="w-5 h-5 text-[#DC2626]" />
            Fan Vote Rankings
          </h2>
          <p className="text-xs sm:text-sm text-[#6F5341] mt-0.5">
            Top housemates · {remaining} votes left today
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenVoting}
          className="min-h-[36px] px-4 py-1.5 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Heart className="w-3.5 h-3.5 fill-current" />
          Vote Now
        </button>
      </div>

      {/* Desktop: 3 cards in one row */}
      <div className="hidden sm:grid grid-cols-3 gap-3">
        {top3.map((hm, i) => {
          const myVotes = (localVotes[hm.id] || 0) + (voterSession?.lastVotedHousemateIds ?? []).filter((id) => id === hm.id).length;
          const hasVoted = myVotes > 0;
          const bc = borderColor(hm.name);
          const hc = heartColor(hm.name);
          const ag = avatarGrad(hm.name);
          return (
            <div key={hm.id} className={`relative rounded-2xl border-2 ${bc} bg-[#FFFDF9] overflow-hidden`} style={{ height: '100px' }}>
              <div className="absolute left-0 top-0 bottom-0 w-[48%]">
                {hm.imageUrl
                  ? <img src={hm.imageUrl} alt={hm.name} referrerPolicy="no-referrer" className="h-full w-full object-cover object-center" />
                  : <div className={`h-full w-full bg-gradient-to-br ${ag} flex items-center justify-center text-base font-bold text-white`}>{getInitialsV(hm.name)}</div>
                }
                <div className="absolute inset-0 bg-gradient-to-r from-transparent via-[#FFFDF9]/30 to-[#FFFDF9]" />
              </div>
              <div className="absolute left-[44%] right-0 top-0 bottom-0 flex flex-col justify-between px-2.5 py-2">
                <div className="min-w-0">
                  <span className={`text-[10px] font-bold uppercase tracking-widest ${rankColors[i]}`}>#{i + 1}</span>
                  <h3 className="font-display text-xs font-bold text-[#2C1A10] truncate leading-tight">{hm.name}</h3>
                  <p className="text-[10px] text-[#6F5341] tabular-nums">{hm.votes.toLocaleString()} votes</p>
                </div>
                <div className="flex items-center justify-end gap-1 relative">
                  {showPlus[hm.id] && (
                    <span className={`absolute -top-4 right-0 text-[10px] font-bold ${hc} pointer-events-none`}
                      style={{ animation: 'floatUp 0.8s ease-out forwards' }}>+1</span>
                  )}
                  {myVotes > 0 && <span className={`text-[10px] font-bold tabular-nums ${hc}`}>{myVotes}</span>}
                  <button type="button" disabled={remaining <= 0 || busyId === hm.id}
                    onClick={() => void handleVote(hm.id)}
                    className="p-0.5 transition-transform active:scale-75 disabled:opacity-40"
                    aria-label={`Vote for ${hm.name}`}>
                    <Heart className={`w-4 h-4 ${hc} transition-all duration-200 ${hasVoted ? 'fill-current' : ''}`} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Mobile: #1 card only */}
      <div className="sm:hidden">
        {top3[0] && (() => {
          const hm = top3[0];
          const myVotes = (localVotes[hm.id] || 0) + (voterSession?.lastVotedHousemateIds ?? []).filter((id) => id === hm.id).length;
          const hasVoted = myVotes > 0;
          const bc = borderColor(hm.name);
          const hc = heartColor(hm.name);
          const ag = avatarGrad(hm.name);
          return (
            <div className={`relative rounded-2xl border-2 ${bc} bg-[#FFFDF9] overflow-hidden`} style={{ height: '100px' }}>
              <div className="absolute left-0 top-0 bottom-0 w-[42%]">
                {hm.imageUrl
                  ? <img src={hm.imageUrl} alt={hm.name} referrerPolicy="no-referrer" className="h-full w-full object-cover object-center" />
                  : <div className={`h-full w-full bg-gradient-to-br ${ag} flex items-center justify-center text-base font-bold text-white`}>{getInitialsV(hm.name)}</div>
                }
                <div className="absolute inset-0 bg-gradient-to-r from-transparent via-[#FFFDF9]/30 to-[#FFFDF9]" />
              </div>
              <div className="absolute left-[38%] right-0 top-0 bottom-0 flex flex-col justify-between px-3 py-2.5">
                <div>
                  <span className={`text-[10px] font-bold uppercase tracking-widest ${rankColors[0]}`}>#1</span>
                  <h3 className="font-display text-sm font-bold text-[#2C1A10] truncate">{hm.name}</h3>
                  <p className="text-[11px] text-[#6F5341]">{hm.votes.toLocaleString()} votes</p>
                </div>
                <div className="flex items-center justify-end gap-1.5 relative">
                  {showPlus[hm.id] && (
                    <span className={`absolute -top-4 right-0 text-xs font-bold ${hc} pointer-events-none`}
                      style={{ animation: 'floatUp 0.8s ease-out forwards' }}>+1</span>
                  )}
                  {myVotes > 0 && <span className={`text-xs font-bold ${hc}`}>{myVotes}</span>}
                  <button type="button" disabled={remaining <= 0 || busyId === hm.id}
                    onClick={() => void handleVote(hm.id)}
                    className="p-1 transition-transform active:scale-75 disabled:opacity-40"
                    aria-label={`Vote for ${hm.name}`}>
                    <Heart className={`w-5 h-5 ${hc} ${hasVoted ? 'fill-current' : ''} transition-all duration-200`} />
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </div>

    </section>
  );
};

// ==================== VOTING PAGE COMPONENT ====================

const KAPAMILYA_NAMES = new Set([
  'Daniela Stranner','Eugene Reggio','Gehlee Dangca','Jeo Ong',
  'Lorelaine Sañosa','Nathan Garcia','Primo Alterado','Race Matias','Victoria Vargas',
]);
const KAPUSO_NAMES = new Set([
  'Allen Ansay','Anthony Constantino','Bela Arcal','Lans Nagal',
  'Lexi Gonzales','Mikee Quintos','Ronnie Pasamba','Winwyn Marquez','Yza Uy',
]);

function getNetwork(name: string): 'kapamilya' | 'kapuso' | 'other' {
  if (KAPAMILYA_NAMES.has(name)) return 'kapamilya';
  if (KAPUSO_NAMES.has(name)) return 'kapuso';
  return 'other';
}

function getInitialsV(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'HM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

interface VotingPageProps {
  voting: import('../types/stream.ts').VotingState | undefined;
  voterSession: import('../types/stream.ts').VoterSessionStatus | null;
  onVote: (housemateId: string, count?: number) => Promise<{ ok: boolean; error?: string }>;
  onSwitchVoterCode: (code: string) => Promise<{ ok: boolean; error?: string }>;
  onBack: () => void;
}

const VotingPage: React.FC<VotingPageProps> = ({
  voting,
  voterSession,
  onVote,
  onSwitchVoterCode,
  onBack,
}) => {
  const [activeTab, setActiveTab] = React.useState<'vote' | 'rankings'>('vote');
  const [search, setSearch] = React.useState('');
  const [busyId, setBusyId] = React.useState('');
  const [feedback, setFeedback] = React.useState('');
  const [errorMsg, setErrorMsg] = React.useState('');
  const [copiedCode, setCopiedCode] = React.useState(false);
  const [showCodeEditor, setShowCodeEditor] = React.useState(false);
  const [codeInput, setCodeInput] = React.useState('');
  const [switchingCode, setSwitchingCode] = React.useState(false);

  const housemates = voting?.housemates ?? [];
  const enabledHousemates = React.useMemo(() => housemates.filter((hm) => hm.enabled), [housemates]);
  const rankedHousemates = React.useMemo(
    () => [...enabledHousemates].sort((a, b) => (b.votes || 0) - (a.votes || 0) || a.name.localeCompare(b.name)),
    [enabledHousemates]
  );
  const rankById = React.useMemo(() => {
    const map = new Map<string, number>();
    rankedHousemates.forEach((hm, idx) => map.set(hm.id, idx + 1));
    return map;
  }, [rankedHousemates]);

  const filteredList = React.useMemo(() => {
    const base = activeTab === 'rankings' ? rankedHousemates : enabledHousemates;
    const q = search.trim().toLowerCase();
    return q ? base.filter((hm) => hm.name.toLowerCase().includes(q) || (hm.tagline || '').toLowerCase().includes(q)) : base;
  }, [activeTab, rankedHousemates, enabledHousemates, search]);

  const dailyLimit = voterSession?.dailyLimit ?? voting?.dailyVoteLimit ?? 10;
  const remaining = voterSession?.remainingVotesToday ?? dailyLimit;
  const usedToday = voterSession?.votesUsedToday ?? 0;
  const totalVotes = voting?.totalVotesCast ?? enabledHousemates.reduce((s, h) => s + (h.votes || 0), 0);

  const handleCast = async (hmId: string, name: string, count = 1) => {
    setErrorMsg(''); setFeedback(''); setBusyId(hmId);
    try {
      const res = await onVote(hmId, count);
      if (!res.ok) setErrorMsg(res.error || 'Could not submit vote.');
      else setFeedback(`+${count} vote${count > 1 ? 's' : ''} for ${name}!`);
    } finally { setBusyId(''); }
  };

  const handleCopyCode = async () => {
    if (!voterSession?.voterCode) return;
    try { await navigator.clipboard.writeText(voterSession.voterCode); setCopiedCode(true); setTimeout(() => setCopiedCode(false), 1800); } catch { /* ignore */ }
  };

  const handleApplyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = codeInput.trim().toUpperCase();
    if (cleaned.length < 4) { setErrorMsg('Code must be at least 4 characters.'); return; }
    setSwitchingCode(true); setErrorMsg(''); setFeedback('');
    try {
      const res = await onSwitchVoterCode(cleaned);
      if (!res.ok) setErrorMsg(res.error || 'Invalid voter code.');
      else { setShowCodeEditor(false); setCodeInput(''); setFeedback(`Loaded voter code ${cleaned}.`); }
    } finally { setSwitchingCode(false); }
  };

  // Per-network style tokens
  const netStyle = (net: 'kapamilya' | 'kapuso' | 'other') => ({
    border:  net === 'kapamilya' ? 'border-[#DC2626]'  : net === 'kapuso' ? 'border-[#2563EB]'  : 'border-[#DFD3C3]',
    avatar:  net === 'kapamilya' ? 'from-[#DC2626] to-[#EF4444]' : net === 'kapuso' ? 'from-[#1D4ED8] to-[#3B82F6]' : 'from-[#6B3F23] to-[#9E623D]',
    badge:   net === 'kapamilya' ? 'bg-[#DC2626]/10 text-[#DC2626] border-[#DC2626]/30' : net === 'kapuso' ? 'bg-[#2563EB]/10 text-[#2563EB] border-[#2563EB]/30' : 'bg-[#EFE7DA] text-[#6B3F23] border-[#D9CBB9]',
    rank:    net === 'kapamilya' ? 'text-[#DC2626]'    : net === 'kapuso' ? 'text-[#2563EB]'    : 'text-[#6B3F23]',
    btn:     net === 'kapamilya' ? 'bg-[#DC2626] hover:bg-[#B91C1C]' : net === 'kapuso' ? 'bg-[#2563EB] hover:bg-[#1D4ED8]' : 'bg-[#6B3F23] hover:bg-[#57321B]',
    btn5:    net === 'kapamilya' ? 'border-[#DC2626] text-[#DC2626] hover:bg-[#DC2626]/10' : net === 'kapuso' ? 'border-[#2563EB] text-[#2563EB] hover:bg-[#2563EB]/10' : 'border-[#D9CBB9] text-[#6B3F23] hover:bg-[#EFE7DA]',
    bar:     net === 'kapamilya' ? 'bg-[#DC2626]'      : net === 'kapuso' ? 'bg-[#2563EB]'      : 'bg-[#6B3F23]',
    label:   net === 'kapamilya' ? 'Kapamilya'         : net === 'kapuso' ? 'Kapuso'             : '',
  });

  // Group housemates for vote tab
  const kapamilyaList = filteredList.filter((hm) => getNetwork(hm.name) === 'kapamilya');
  const kapusoList    = filteredList.filter((hm) => getNetwork(hm.name) === 'kapuso');
  const otherList     = filteredList.filter((hm) => getNetwork(hm.name) === 'other');

  const HousemateCard = ({ hm }: { hm: import('../types/stream.ts').HousemateCandidate }) => {
    const rank = rankById.get(hm.id) || 1;
    const net = getNetwork(hm.name);
    const s = netStyle(net);
    const isBusy = busyId === hm.id;
    const [showPlus, setShowPlus] = React.useState(false);
    const [localVotes, setLocalVotes] = React.useState(0);

    // Count how many times this housemate was voted in this session
    const sessionVoteCount = React.useMemo(() =>
      (voterSession?.lastVotedHousemateIds ?? []).filter((id) => id === hm.id).length + localVotes,
      [localVotes]
    );
    const hasVoted = sessionVoteCount > 0;

    const handleVoteClick = async () => {
      if (remaining <= 0 || isBusy) return;
      await handleCast(hm.id, hm.name, 1);
      setLocalVotes((v) => v + 1);
      setShowPlus(true);
      setTimeout(() => setShowPlus(false), 800);
    };

    return (
      <div className={`rounded-xl border-2 ${s.border} bg-[#FFFDF9] flex items-center gap-3 px-3 py-2.5`}>
        {/* Avatar */}
        <div className={`h-11 w-11 rounded-lg overflow-hidden shrink-0 border-2 ${s.border}`}>
          {hm.imageUrl
            ? <img src={hm.imageUrl} alt={hm.name} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
            : <div className={`h-full w-full bg-gradient-to-br ${s.avatar} flex items-center justify-center text-xs font-bold text-white`}>{getInitialsV(hm.name)}</div>
          }
        </div>

        {/* Details */}
        <div className="min-w-0 flex-1">
          <div className={`text-[10px] font-bold ${s.rank} tabular-nums`}>Rank #{rank} · {hm.votes.toLocaleString()} votes</div>
          <h3 className="font-display text-sm font-bold text-[#2C1A10] truncate leading-tight">{hm.name}</h3>
          {hm.tagline && <p className="text-[10px] text-[#6F5341] truncate">{hm.tagline}</p>}
        </div>

        {/* Vote count + Heart */}
        <div className="shrink-0 flex items-center gap-1.5">
          {/* My vote count for this housemate */}
          {sessionVoteCount > 0 && (
            <span className={`text-[11px] font-bold tabular-nums ${s.rank}`}>
              {sessionVoteCount}
            </span>
          )}

          {/* Heart button — no box, just the icon */}
          <div className="relative">
            {/* +1 popup */}
            {showPlus && (
              <span
                className={`absolute -top-5 left-1/2 -translate-x-1/2 text-[11px] font-bold ${s.rank} pointer-events-none`}
                style={{ animation: 'floatUp 0.8s ease-out forwards' }}
              >
                +1
              </span>
            )}
            <button
              type="button"
              disabled={remaining <= 0 || isBusy}
              onClick={() => void handleVoteClick()}
              className="p-1.5 transition-transform active:scale-75 disabled:opacity-35"
              title="+1 Vote"
              aria-label={`Vote for ${hm.name}`}
            >
              <Heart
                className={`w-5 h-5 transition-all duration-200 ${s.rank} ${hasVoted ? 'fill-current' : ''}`}
              />
            </button>
          </div>
        </div>
      </div>
    );
  };

  const GroupSection = ({ title, list, net }: { title: string; list: typeof filteredList; net: 'kapamilya' | 'kapuso' | 'other' }) => {
    if (list.length === 0) return null;
    const s = netStyle(net);
    return (
      <div className="mb-8">
        <div className={`flex items-center gap-2 mb-3 pb-2 border-b-2 ${s.border}`}>
          <span className={`text-sm font-display font-bold ${s.rank}`}>{title}</span>
          <span className={`text-xs px-2 py-0.5 rounded-full border ${s.badge}`}>{list.length} housemates</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {list.map((hm) => <HousemateCard key={hm.id} hm={hm} />)}
        </div>
      </div>
    );
  };

  return (
    <main className="w-full min-h-screen bg-[#F5EFE6]">
      {/* Top Nav Bar */}
      <div className="sticky top-0 z-30 bg-[#FFFDF9]/95 backdrop-blur-md border-b border-[#DFD3C3] shadow-sm">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="h-9 w-9 rounded-xl border border-[#D9CBB9] bg-[#EFE7DA] hover:bg-[#E4D7C5] text-[#2C1A10] flex items-center justify-center transition-colors"
              aria-label="Back"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2.5">
              {/* Custom icon */}
              <div className="h-8 w-8 rounded-lg overflow-hidden shrink-0 border border-[#DFD3C3] p-0.5 bg-[#FFFDF9]">
                <img
                  src="/src/assets/images/Gemini_Generated_Image_pcm797pcm797pcm7.png"
                  alt="Fan Voting"
                  className="h-full w-full object-contain"
                />
              </div>
              <div>
                <h1 className="font-display text-sm sm:text-base font-bold text-[#2C1A10] leading-tight">
                  Housemates Fan Voting
                </h1>
                <div className="flex items-center gap-1.5 text-[11px] text-[#6F5341]">
                  <span className="font-semibold text-[#2C1A10] tabular-nums">{remaining}/{dailyLimit} votes left</span>
                  <span>·</span>
                  <span>{totalVotes.toLocaleString()} total</span>
                  <span>·</span>
                  <span>Resets daily</span>
                </div>
              </div>
            </div>
          </div>

          {/* Daily progress bar */}
          <div className="hidden sm:flex items-center gap-3">
            <div className="text-right">
              <div className="text-[11px] text-[#6F5341] font-medium">Daily Progress</div>
              <div className="text-xs font-bold text-[#2C1A10] tabular-nums">{usedToday}/{dailyLimit} used</div>
            </div>
            <div className="w-28 h-2.5 rounded-full bg-[#EFE7DA] border border-[#D9CBB9] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.min(100, (usedToday / dailyLimit) * 100)}%`,
                  background: 'linear-gradient(to right, #DC2626, #2563EB)',
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Voter Code + Tabs Bar */}
      <div className="bg-[#EFE7DA] border-b border-[#DFD3C3]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <KeyRound className="w-3.5 h-3.5 text-[#6B3F23] shrink-0" />
            <span className="text-[#6F5341]">Your Daily Code:</span>
            <code className="font-mono font-bold text-[#2C1A10] bg-[#FFFDF9] px-2 py-0.5 rounded-lg border border-[#D9CBB9]">
              {voterSession?.voterCode || 'Loading...'}
            </code>
            <button
              type="button"
              onClick={handleCopyCode}
              className="px-2 py-1 rounded-lg border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-[11px] font-medium text-[#4E3628] inline-flex items-center gap-1 transition-colors"
            >
              {copiedCode ? <Check className="w-3 h-3 text-green-600" /> : <Copy className="w-3 h-3" />}
              {copiedCode ? 'Copied!' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={() => setShowCodeEditor((v) => !v)}
              className="text-[11px] font-medium text-[#6B3F23] hover:underline"
            >
              {showCodeEditor ? 'Cancel' : 'Use existing code'}
            </button>
          </div>

          {/* Tabs + Search */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#FFFDF9] border border-[#D9CBB9]">
              <button
                type="button"
                onClick={() => setActiveTab('vote')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                  activeTab === 'vote'
                    ? 'bg-gradient-to-r from-[#DC2626] to-[#2563EB] text-white shadow'
                    : 'text-[#6F5341] hover:text-[#2C1A10]'
                }`}
              >
                <Heart className="w-3 h-3 fill-current" />
                Vote ({enabledHousemates.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('rankings')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  activeTab === 'rankings'
                    ? 'bg-[#2C1A10] text-[#FFFDF9] shadow'
                    : 'text-[#6F5341] hover:text-[#2C1A10]'
                }`}
              >
                <Trophy className="w-3.5 h-3.5" />
                Rankings
              </button>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#9A7E6B] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Find housemate..."
                className="w-44 min-h-[36px] pl-8 pr-2.5 py-1 rounded-xl bg-[#FFFDF9] border border-[#D9CBB9] text-xs text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Code editor */}
      {showCodeEditor && (
        <form onSubmit={handleApplyCode} className="bg-[#F5EFE6] border-b border-[#DFD3C3]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              placeholder="Enter voter code (e.g. CAP-A1B2C3)"
              className="flex-1 min-w-[180px] min-h-[38px] px-3 py-1.5 rounded-xl bg-[#FFFDF9] border border-[#D9CBB9] text-xs font-mono text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
            />
            <button
              type="submit"
              disabled={switchingCode}
              className="min-h-[38px] px-4 rounded-xl bg-[#2C1A10] hover:bg-[#3D2510] text-xs font-semibold text-[#FFFDF9] transition-colors"
            >
              {switchingCode ? 'Checking...' : 'Load Code'}
            </button>
          </div>
        </form>
      )}

      {/* Feedback banner */}
      {(feedback || errorMsg || remaining === 0) && (
        <div className={`border-b text-xs font-medium px-4 py-2.5 ${
          errorMsg ? 'bg-red-50 border-red-200 text-red-700'
            : remaining === 0 && !feedback ? 'bg-[#EFE7DA] border-[#DFD3C3] text-[#4E3628]'
            : 'bg-green-50 border-green-200 text-green-700'
        }`}>
          <div className="max-w-6xl mx-auto">
            {errorMsg || feedback || `You've used all ${usedToday}/${dailyLimit} free votes today. Resets tomorrow!`}
          </div>
        </div>
      )}

      {/* Content */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        {activeTab === 'rankings' ? (
          <div className="space-y-3">
            {filteredList.length === 0
              ? <div className="py-20 text-center text-sm text-[#6F5341]">No housemates matched "{search}".</div>
              : filteredList.map((hm) => {
                const rank = rankById.get(hm.id) || 1;
                const pct = totalVotes > 0 ? (hm.votes / totalVotes) * 100 : 0;
                const net = getNetwork(hm.name);
                const s = netStyle(net);
                return (
                  <div key={hm.id} className={`rounded-2xl border-2 ${s.border} bg-[#FFFDF9] p-3.5 flex items-center gap-3.5`}>
                    <div className={`w-9 text-center font-mono text-sm font-bold tabular-nums shrink-0 ${rank === 1 ? 'text-yellow-500' : s.rank}`}>
                      {rank === 1 ? <Crown className="w-5 h-5 mx-auto text-yellow-500" /> : `#${rank}`}
                    </div>
                    <div className={`h-12 w-12 rounded-xl overflow-hidden shrink-0 border-2 ${s.border}`}>
                      {hm.imageUrl
                        ? <img src={hm.imageUrl} alt={hm.name} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                        : <div className={`h-full w-full bg-gradient-to-br ${s.avatar} flex items-center justify-center text-xs font-bold text-white`}>{getInitialsV(hm.name)}</div>
                      }
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-display text-sm font-bold text-[#2C1A10] truncate">{hm.name}</span>
                          {s.label && <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${s.badge}`}>{s.label}</span>}
                        </div>
                        <span className={`font-mono text-xs font-bold tabular-nums shrink-0 ${s.rank}`}>{hm.votes.toLocaleString()} ({pct.toFixed(1)}%)</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#EFE7DA] overflow-hidden">
                        <div className={`h-full rounded-full transition-all duration-500 ${s.bar}`}
                          style={{ width: `${Math.min(100, Math.max(pct, hm.votes > 0 ? 3 : 0))}%` }} />
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={remaining <= 0 || busyId === hm.id}
                      onClick={() => void handleCast(hm.id, hm.name, 1)}
                      className={`min-h-[38px] px-3.5 rounded-xl ${s.btn} disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 shrink-0 transition-colors`}
                    >
                      <Heart className="w-3.5 h-3.5 fill-current" />
                      Vote
                    </button>
                  </div>
                );
              })
            }
          </div>
        ) : (
          <div>
            {filteredList.length === 0
              ? <div className="py-20 text-center text-sm text-[#6F5341]">No housemates matched "{search}".</div>
              : <>
                  <GroupSection title="Kapamilya" list={kapamilyaList} net="kapamilya" />
                  <GroupSection title="Kapuso"    list={kapusoList}    net="kapuso"    />
                  <GroupSection title="Others"    list={otherList}     net="other"     />
                </>
            }
          </div>
        )}
      </div>
    </main>
  );
};
