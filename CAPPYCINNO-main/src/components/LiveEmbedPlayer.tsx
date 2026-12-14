import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ExternalLink,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { StreamChannel, StreamSource } from '../types/stream.ts';
import { PLATFORM_LABELS, parseAndBuildEmbed } from '../utils/embedParser.ts';
import { SourceSettingsMenu } from './SourceSettingsMenu.tsx';

interface LiveEmbedPlayerProps {
  channel: StreamChannel;
  activeSource: StreamSource | null;
  enabledSources: StreamSource[];
  onSelectSource: (sourceId: string) => void;
  theaterMode?: boolean;
  onToggleTheater?: () => void;
  onPopOut?: () => void;
  compact?: boolean;
  borderless?: boolean;
  nativePip?: boolean;
  previewOverride?: boolean;
  initialTime?: number;
  initialMuted?: boolean;
  onPlaybackTimeChange?: (seconds: number) => void;
  onDurationChange?: (duration: number) => void;
  onMuteChange?: (muted: boolean) => void;
  onSourceEnded?: () => void;
  hostWindow?: Window | null;
}

function formatTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const secs = Math.floor(totalSeconds);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export const LiveEmbedPlayer: React.FC<LiveEmbedPlayerProps> = ({
  channel,
  activeSource,
  enabledSources,
  onSelectSource,
  theaterMode = false,
  onToggleTheater,
  onPopOut,
  compact = false,
  borderless = false,
  nativePip = false,
  previewOverride = false,
  initialTime = 0,
  initialMuted = false,
  onPlaybackTimeChange,
  onDurationChange,
  onMuteChange,
  onSourceEnded,
  hostWindow = null,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [muted, setMuted] = useState<boolean>(initialMuted);
  const [urlMutedFlag, setUrlMutedFlag] = useState<boolean>(initialMuted);
  const [volume, setVolume] = useState<number>(85);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [currentTime, setCurrentTime] = useState<number>(initialTime || 0);
  const [duration, setDuration] = useState<number>(0);

  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [videoFit, setVideoFit] = useState<'contain' | 'cover'>('contain');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [centerTapUnlocked, setCenterTapUnlocked] = useState<boolean>(false);
  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const [lockNotice, setLockNotice] = useState<string>('');

  const hideTimerRef = useRef<number | null>(null);
  const centerTapTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const lastDirectTimeRef = useRef<number>(initialTime || 0);
  const lastApiTickAtRef = useRef<number>(0);
  const startTimeRef = useRef<number>(initialTime || 0);
  const currentTimeRef = useRef<number>(initialTime || 0);
  const onPlaybackTimeChangeRef = useRef(onPlaybackTimeChange);
  onPlaybackTimeChangeRef.current = onPlaybackTimeChange;
  const onDurationChangeRef = useRef(onDurationChange);
  onDurationChangeRef.current = onDurationChange;
  const mutedRef = useRef<boolean>(muted);
  mutedRef.current = muted;
  const volumeRef = useRef<number>(volume);
  volumeRef.current = volume;
  const ytEverPlayedRef = useRef<boolean>(false);
  const ytUnstartedSeenRef = useRef<boolean>(false);

  // Capture resume start time only when switching channel/source, never on every tick
  const sourceKey = `${channel.id}:${activeSource?.id || ''}`;
  const prevSourceKeyRef = useRef<string>(sourceKey);
  if (prevSourceKeyRef.current !== sourceKey) {
    prevSourceKeyRef.current = sourceKey;
    startTimeRef.current = initialTime || 0;
    currentTimeRef.current = initialTime || 0;
  }

  useEffect(() => {
    const startVal = initialTime || 0;
    setCurrentTime(startVal);
    currentTimeRef.current = startVal;
    lastDirectTimeRef.current = startVal;
    ytEverPlayedRef.current = false;
    ytUnstartedSeenRef.current = false;
    setDuration(0);
    setIsPlaying(true);
  }, [sourceKey]);

  const parsedEmbed = useMemo(() => {
    if (!activeSource) return null;
    return parseAndBuildEmbed({
      rawUrl: activeSource.rawUrl,
      preferredPlatform: activeSource.platform,
      liveLock: channel.liveLock,
      muted: urlMutedFlag,
      hideControls: true,
      startTime: startTimeRef.current,
    });
  }, [activeSource, channel.liveLock, urlMutedFlag, sourceKey]);

  const supportsJsAudioControl =
    parsedEmbed?.platform === 'youtube' ||
    parsedEmbed?.platform === 'vimeo' ||
    parsedEmbed?.renderMode === 'video';

  useEffect(() => {
    const doc = containerRef.current?.ownerDocument ?? document;
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(doc.fullscreenElement));
    };
    doc.addEventListener('fullscreenchange', onFullscreenChange);
    return () => doc.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [hostWindow]);

  useEffect(() => {
    revealControls();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (centerTapTimerRef.current) window.clearTimeout(centerTapTimerRef.current);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);

  // Register Media Session metadata and Auto-PiP handler for phones, tablets & desktop
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') {
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: channel.title,
        artist: 'cappycinno stream',
        album: channel.categoryTag || (channel.liveLock ? 'Live Broadcast' : 'Episode Replay'),
        artwork: channel.thumbnailUrl ? [{ src: channel.thumbnailUrl }] : [],
      });
      if (parsedEmbed?.renderMode === 'video') {
        navigator.mediaSession.setActionHandler(
          'enterpictureinpicture' as MediaSessionAction,
          () => {
          const vid = videoRef.current as
            | (HTMLVideoElement & {
                webkitSetPresentationMode?: (m: 'picture-in-picture' | 'inline') => void;
              })
            | null;
          if (!vid) return;
          if (typeof vid.requestPictureInPicture === 'function') {
            void vid.requestPictureInPicture().catch(() => undefined);
          } else if (typeof vid.webkitSetPresentationMode === 'function') {
            vid.webkitSetPresentationMode('picture-in-picture');
          }
        });
      }
    } catch {
      // Ignore unsupported MediaSession calls
    }
  }, [channel.title, channel.categoryTag, channel.liveLock, channel.thumbnailUrl, parsedEmbed?.renderMode]);

  // Attach direct MP4/WebM or HLS (.m3u8) stream to native <video> element for cross-device OS PiP
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || parsedEmbed?.renderMode !== 'video' || !parsedEmbed.embedUrl) return;

    (vid as HTMLVideoElement & { autoPictureInPicture?: boolean }).autoPictureInPicture = true;

    const urlLower = parsedEmbed.embedUrl.toLowerCase();
    const isHls = /\.m3u8(\?|$)/i.test(urlLower);
    let hlsInstance: Hls | null = null;

    if (isHls && Hls.isSupported()) {
      hlsInstance = new Hls({
        enableWorker: true,
        lowLatencyMode: Boolean(channel.liveLock),
      });
      hlsInstance.loadSource(parsedEmbed.embedUrl);
      hlsInstance.attachMedia(vid);
      hlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
        vid.volume = volumeRef.current / 100;
        vid.muted = mutedRef.current;
        void vid.play().catch(() => {
          if (!mutedRef.current) {
            vid.muted = true;
            setMuted(true);
            void vid.play().catch(() => undefined);
          }
        });
      });
    } else {
      vid.src = parsedEmbed.embedUrl;
    }

    return () => {
      if (hlsInstance) {
        hlsInstance.destroy();
      }
    };
  }, [parsedEmbed?.renderMode, parsedEmbed?.embedUrl, channel.liveLock, reloadNonce]);

  // Listen to YouTube / Vimeo postMessage playback updates
  useEffect(() => {
    const onWindowMessage = (event: MessageEvent) => {
      const iframeWin = iframeRef.current?.contentWindow;
      if (!iframeWin || event.source !== iframeWin) return;
      let data: Record<string, unknown> | null = null;
      if (typeof event.data === 'string') {
        try {
          data = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          return;
        }
      } else if (event.data && typeof event.data === 'object') {
        data = event.data as Record<string, unknown>;
      }
      if (!data) return;

      if (data.event === 'onReady' && !mutedRef.current) {
        sendIframeAudioCommand(false, volumeRef.current);
      }

      // YouTube infoDelivery / initialDelivery
      if (
        (data.event === 'infoDelivery' || data.event === 'initialDelivery') &&
        data.info &&
        typeof data.info === 'object'
      ) {
        const info = data.info as Record<string, unknown>;
        if (typeof info.duration === 'number' && info.duration > 0) {
          setDuration(info.duration);
          onDurationChangeRef.current?.(info.duration);
        }
        if (typeof info.currentTime === 'number' && info.currentTime >= 0) {
          lastApiTickAtRef.current = Date.now();
          setCurrentTime(info.currentTime);
          currentTimeRef.current = info.currentTime;
          if (!channel.liveLock) {
            onPlaybackTimeChangeRef.current?.(info.currentTime);
          }
        }
        if (typeof info.playerState === 'number') {
          if (info.playerState === 1 || info.playerState === 3) {
            ytEverPlayedRef.current = true;
            setIsPlaying(true);
          } else if (info.playerState === -1) {
            ytUnstartedSeenRef.current = true;
          } else if (info.playerState === 2 || info.playerState === 0) {
            setIsPlaying(false);
            if (info.playerState === 0) {
              onSourceEnded?.();
            }
          }
        }
      }

      // Vimeo events
      if (data.event === 'timeupdate' && data.data && typeof data.data === 'object') {
        const d = data.data as Record<string, unknown>;
        if (typeof d.duration === 'number' && d.duration > 0) {
          setDuration(d.duration);
          onDurationChangeRef.current?.(d.duration);
        }
        if (typeof d.seconds === 'number' && d.seconds >= 0) {
          lastApiTickAtRef.current = Date.now();
          setCurrentTime(d.seconds);
          currentTimeRef.current = d.seconds;
          if (!channel.liveLock) {
            onPlaybackTimeChangeRef.current?.(d.seconds);
          }
        }
      } else if (data.event === 'play') {
        setIsPlaying(true);
      } else if (data.event === 'pause') {
        setIsPlaying(false);
      }
    };

    window.addEventListener('message', onWindowMessage);
    const extraWin = hostWindow && hostWindow !== window ? hostWindow : null;
    if (extraWin) {
      extraWin.addEventListener('message', onWindowMessage);
    }
    return () => {
      window.removeEventListener('message', onWindowMessage);
      if (extraWin) {
        extraWin.removeEventListener('message', onWindowMessage);
      }
    };
  }, [channel.liveLock, hostWindow]);

  // Fallback timer so replay resume position keeps updating even if postMessage throttles
  useEffect(() => {
    if (channel.liveLock || !isPlaying || parsedEmbed?.renderMode === 'external') return;
    const timer = window.setInterval(() => {
      if (Date.now() - lastApiTickAtRef.current > 1400) {
        const next = currentTimeRef.current + 1;
        currentTimeRef.current = next;
        setCurrentTime(next);
        onPlaybackTimeChangeRef.current?.(next);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [channel.liveLock, isPlaying, parsedEmbed?.renderMode]);

  const subscribeIframeEvents = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !parsedEmbed) return;
    if (parsedEmbed.platform === 'youtube') {
      win.postMessage(
        JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }),
        '*'
      );
      if (muted === false) {
        sendIframeAudioCommand(false, volume);
      }
    } else if (parsedEmbed.platform === 'vimeo') {
      ['timeupdate', 'play', 'pause'].forEach((evt) => {
        win.postMessage(JSON.stringify({ method: 'addEventListener', value: evt }), '*');
      });
    }
  };

  const showTempNotice = (message: string) => {
    setLockNotice(message);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setLockNotice('');
    }, 2200);
  };

  const revealControls = () => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (!settingsOpen) {
        setControlsVisible(false);
      }
    }, 3000);
  };

  const sendIframeAudioCommand = (nextMuted: boolean, nextVolume: number) => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !parsedEmbed) return;

    if (parsedEmbed.platform === 'youtube') {
      win.postMessage(
        JSON.stringify({
          event: 'command',
          func: nextMuted ? 'mute' : 'unMute',
          args: [],
        }),
        '*'
      );
      if (!nextMuted) {
        win.postMessage(
          JSON.stringify({
            event: 'command',
            func: 'setVolume',
            args: [nextVolume],
          }),
          '*'
        );
        win.postMessage(
          JSON.stringify({
            event: 'command',
            func: 'playVideo',
            args: [],
          }),
          '*'
        );
      }
    } else if (parsedEmbed.platform === 'vimeo') {
      win.postMessage(
        JSON.stringify({
          method: 'setVolume',
          value: nextMuted ? 0 : nextVolume / 100,
        }),
        '*'
      );
      if (!nextMuted) {
        win.postMessage(JSON.stringify({ method: 'play' }), '*');
      }
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    onMuteChange?.(nextMuted);

    if (parsedEmbed?.renderMode === 'video' && videoRef.current) {
      videoRef.current.muted = nextMuted;
      videoRef.current.volume = volume / 100;
      if (!nextMuted) {
        void videoRef.current.play().catch(() => undefined);
      }
      return;
    }

    if (supportsJsAudioControl) {
      sendIframeAudioCommand(nextMuted, volume);
    } else {
      startTimeRef.current = currentTimeRef.current;
      setUrlMutedFlag(nextMuted);
      setReloadNonce((n) => n + 1);
    }
  };

  const handleVolumeChange = (nextVal: number) => {
    setVolume(nextVal);
    const nextMuted = nextVal === 0;
    setMuted(nextMuted);
    onMuteChange?.(nextMuted);

    if (parsedEmbed?.renderMode === 'video' && videoRef.current) {
      videoRef.current.volume = nextVal / 100;
      videoRef.current.muted = nextMuted;
      return;
    }

    if (supportsJsAudioControl) {
      sendIframeAudioCommand(nextMuted, nextVal);
    }
  };

  const handleTogglePlayPause = () => {
    if (channel.liveLock) return;
    const nextPlaying = !isPlaying;
    setIsPlaying(nextPlaying);
    revealControls();

    if (parsedEmbed?.renderMode === 'video' && videoRef.current) {
      if (nextPlaying) {
        void videoRef.current.play().catch(() => undefined);
      } else {
        videoRef.current.pause();
      }
      return;
    }

    const win = iframeRef.current?.contentWindow;
    if (!win || !parsedEmbed) return;
    if (parsedEmbed.platform === 'youtube') {
      win.postMessage(
        JSON.stringify({
          event: 'command',
          func: nextPlaying ? 'playVideo' : 'pauseVideo',
          args: [],
        }),
        '*'
      );
    } else if (parsedEmbed.platform === 'vimeo') {
      win.postMessage(JSON.stringify({ method: nextPlaying ? 'play' : 'pause' }), '*');
    }
  };

  const handleSeekTo = (targetSeconds: number) => {
    if (channel.liveLock) return;
    const clamped = Math.max(0, targetSeconds);
    setCurrentTime(clamped);
    currentTimeRef.current = clamped;
    lastApiTickAtRef.current = Date.now();
    onPlaybackTimeChangeRef.current?.(clamped);
    revealControls();

    if (parsedEmbed?.renderMode === 'video' && videoRef.current) {
      videoRef.current.currentTime = clamped;
      return;
    }

    const win = iframeRef.current?.contentWindow;
    if (!win || !parsedEmbed) return;
    if (parsedEmbed.platform === 'youtube') {
      win.postMessage(
        JSON.stringify({
          event: 'command',
          func: 'seekTo',
          args: [clamped, true],
        }),
        '*'
      );
    } else if (parsedEmbed.platform === 'vimeo') {
      win.postMessage(JSON.stringify({ method: 'setCurrentTime', value: clamped }), '*');
    }
  };

  const handleResyncLive = () => {
    if (!channel.liveLock) {
      startTimeRef.current = currentTimeRef.current;
    }
    setReloadNonce((n) => n + 1);
    if (videoRef.current && videoRef.current.seekable.length > 0) {
      const liveEnd = videoRef.current.seekable.end(videoRef.current.seekable.length - 1);
      videoRef.current.currentTime = liveEnd;
      void videoRef.current.play().catch(() => undefined);
    }
    showTempNotice(channel.liveLock ? 'Synced to live broadcast edge' : 'Video reloaded');
  };

  const handleToggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    const doc = el.ownerDocument ?? document;

    if (pseudoFullscreen) {
      setPseudoFullscreen(false);
      return;
    }

    if (doc.fullscreenElement) {
      await doc.exitFullscreen().catch(() => undefined);
      return;
    }

    if (el.requestFullscreen) {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        setPseudoFullscreen(true);
        return;
      }
    }
    setPseudoFullscreen(true);
  };

  const handlePopOutClick = async () => {
    const docPiP = (window as unknown as { documentPictureInPicture?: unknown }).documentPictureInPicture;
    // On mobile/Safari where Document PiP isn't available, enter native OS PiP directly for <video>
    if (!docPiP && parsedEmbed?.renderMode === 'video' && videoRef.current) {
      const vid = videoRef.current as HTMLVideoElement & {
        webkitSupportsPresentationMode?: (mode: 'picture-in-picture' | 'inline') => boolean;
        webkitPresentationMode?: string;
        webkitSetPresentationMode?: (mode: 'picture-in-picture' | 'inline') => void;
      };
      if (typeof vid.requestPictureInPicture === 'function') {
        try {
          const doc = vid.ownerDocument ?? document;
          if (doc.pictureInPictureElement === vid) {
            await doc.exitPictureInPicture();
          } else {
            await vid.requestPictureInPicture();
          }
          return;
        } catch {
          // Fall through to WebKit PiP or mini-player
        }
      }
      if (
        typeof vid.webkitSupportsPresentationMode === 'function' &&
        vid.webkitSupportsPresentationMode('picture-in-picture') &&
        typeof vid.webkitSetPresentationMode === 'function'
      ) {
        try {
          vid.webkitSetPresentationMode(
            vid.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture'
          );
          return;
        } catch {
          // Fall through
        }
      }
    }
    onPopOut?.();
  };

  const handleTriggerCenterTapUnlock = () => {
    setCenterTapUnlocked(true);
    if (centerTapTimerRef.current) window.clearTimeout(centerTapTimerRef.current);
    centerTapTimerRef.current = window.setTimeout(() => {
      setCenterTapUnlocked(false);
    }, 6000);
  };

  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (e) => {
    if (!channel.liveLock) return;
    const blockedKeys = [
      'ArrowLeft',
      'ArrowRight',
      'Home',
      'End',
      'j',
      'J',
      'k',
      'K',
      'l',
      'L',
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
    ];
    if (blockedKeys.includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      showTempNotice('Live broadcast locked · Seeking disabled');
    }
  };

  const showLiveStream =
    (channel.status === 'live' || previewOverride) &&
    Boolean(activeSource) &&
    Boolean(parsedEmbed?.isValid);

  const activeServerIndex = activeSource
    ? enabledSources.findIndex((s) => s.id === activeSource.id)
    : -1;

  const sliderMax = duration > 0 ? duration : Math.max(currentTime + 120, 600);

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseMove={revealControls}
      onMouseEnter={revealControls}
      onMouseLeave={() => {
        if (!settingsOpen) {
          if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
          setControlsVisible(false);
        }
      }}
      onTouchStart={revealControls}
      onContextMenu={(e) => {
        if (channel.liveLock) e.preventDefault();
      }}
      className={`group relative w-full overflow-hidden bg-[#140D08] outline-none select-none ${
        pseudoFullscreen
          ? 'fixed inset-0 z-50 rounded-none'
          : isFullscreen || nativePip || borderless
            ? compact
              ? 'aspect-video rounded-none border-0'
              : 'h-full w-full rounded-none'
            : compact
              ? 'aspect-video'
              : 'aspect-video rounded-xl border border-[#DFD3C3] shadow-[0_14px_40px_rgba(44,26,16,0.16)]'
      }`}
    >
      {/* Standby / Offline / Missing Source View */}
      {!showLiveStream && (
        <div className="absolute inset-0 flex flex-col justify-between">
          <img
            src={
              channel.thumbnailUrl ||
              '/src/assets/images/broadcast_standby_backdrop_1797167202850.jpg'
            }
            alt="Broadcast studio standby"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#1A0F08] via-[#1A0F08]/75 to-[#1A0F08]/45" />

          <div className="relative z-10 flex items-center justify-between p-4 sm:p-6">
            <div className="flex items-center gap-2 text-xs font-medium text-[#F5EFE6]">
              <Radio className="w-4 h-4 text-[#D9B89C]" />
              <span>{channel.status === 'offline' ? 'Broadcast Offline' : 'Stream Standby'}</span>
            </div>
            {enabledSources.length > 0 && (
              <button
                type="button"
                onClick={() => setSettingsOpen((prev) => !prev)}
                className="min-h-[40px] px-3 py-2 rounded-lg bg-[#FFFDF9]/15 hover:bg-[#FFFDF9]/25 border border-white/15 text-xs font-medium text-white flex items-center gap-2 transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Sources ({enabledSources.length})</span>
              </button>
            )}
          </div>

          <div className="relative z-10 p-5 sm:p-8 max-w-2xl">
            <p className="text-xs font-medium text-[#D9B89C] mb-1.5">
              {channel.status === 'offline' ? 'Off Air' : 'Preparing Live Feed'}
            </p>
            <h2
              className={`font-display font-bold text-[#FFFDF9] tracking-tight text-balance ${
                compact ? 'text-lg' : 'text-xl sm:text-3xl'
              }`}
            >
              {channel.title}
            </h2>
            {!compact && (
              <p className="mt-2 text-sm sm:text-base text-[#E8DDD0] leading-relaxed">
                {!activeSource || !parsedEmbed?.isValid
                  ? parsedEmbed?.error || 'No active server stream URL is configured yet.'
                  : channel.standbyMessage}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Active Embedded Stream */}
      {showLiveStream && parsedEmbed && (
        <>
          {parsedEmbed.renderMode === 'external' ? (
            <div className="relative h-full w-full flex flex-col items-center justify-center p-5 sm:p-8 text-center">
              <img
                src={
                  channel.thumbnailUrl ||
                  '/src/assets/images/primetime_replay_thumb_1797169991416.jpg'
                }
                alt={channel.title}
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover opacity-40"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#140D08] via-[#1A0F08]/85 to-[#140D08]/70" />
              <div className="relative z-20 max-w-lg flex flex-col items-center">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#6B3F23]/90 text-[#FFFDF9] text-[11px] font-semibold mb-2.5">
                  <Search className="w-3.5 h-3.5" />
                  <span>YouTube Search Link</span>
                </div>
                <h3
                  className={`font-display font-bold text-[#FFFDF9] tracking-tight text-balance ${
                    compact ? 'text-sm sm:text-base line-clamp-2' : 'text-lg sm:text-2xl'
                  }`}
                >
                  {channel.title}
                </h3>
                {!compact && (
                  <p className="mt-2 text-xs sm:text-sm text-[#E8DDD0] max-w-md leading-relaxed">
                    Opens YouTube search results for this episode. To play it directly inside
                    CAPPYCINNO STREAM, paste the direct watch URL in Admin Studio.
                  </p>
                )}
                <a
                  href={parsedEmbed.embedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-4 min-h-[42px] px-5 py-2.5 rounded-xl bg-[#6B3F23] hover:bg-[#824D2B] text-xs sm:text-sm font-semibold text-[#FFFDF9] inline-flex items-center gap-2 shadow-lg transition-colors"
                >
                  <span>Find &amp; Watch on YouTube</span>
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>
            </div>
          ) : parsedEmbed.renderMode === 'video' ? (
            <video
              key={`${activeSource?.id}-${reloadNonce}`}
              ref={videoRef}
              data-cappycinno-popout-video={nativePip ? '1' : undefined}
              autoPlay
              playsInline
              muted={muted}
              controls={false}
              controlsList="nodownload noplaybackrate"
              disablePictureInPicture={false}
              onLoadedMetadata={() => {
                if (videoRef.current) {
                  videoRef.current.volume = volume / 100;
                  videoRef.current.muted = muted;
                  if (Number.isFinite(videoRef.current.duration) && videoRef.current.duration > 0) {
                    setDuration(videoRef.current.duration);
                    onDurationChangeRef.current?.(videoRef.current.duration);
                  }
                  if (!channel.liveLock && startTimeRef.current > 1) {
                    videoRef.current.currentTime = startTimeRef.current;
                  }
                  void videoRef.current.play().catch(() => {
                    if (!muted && videoRef.current) {
                      videoRef.current.muted = true;
                      setMuted(true);
                      void videoRef.current.play().catch(() => undefined);
                    }
                  });
                }
              }}
              onTimeUpdate={() => {
                if (videoRef.current && !videoRef.current.seeking) {
                  const t = videoRef.current.currentTime;
                  lastDirectTimeRef.current = t;
                  if (!channel.liveLock) {
                    setCurrentTime(t);
                    currentTimeRef.current = t;
                    onPlaybackTimeChangeRef.current?.(t);
                  }
                }
              }}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => { setIsPlaying(false); onSourceEnded?.(); }}
              onSeeking={() => {
                if (!channel.liveLock || !videoRef.current) return;
                if (videoRef.current.seekable.length > 0) {
                  const liveEnd = videoRef.current.seekable.end(
                    videoRef.current.seekable.length - 1
                  );
                  if (Math.abs(videoRef.current.currentTime - liveEnd) > 2) {
                    videoRef.current.currentTime = liveEnd;
                  }
                } else {
                  videoRef.current.currentTime = lastDirectTimeRef.current;
                }
                showTempNotice('Live stream locked · Cannot rewind or seek');
              }}
              onRateChange={() => {
                if (channel.liveLock && videoRef.current && videoRef.current.playbackRate !== 1) {
                  videoRef.current.playbackRate = 1;
                }
              }}
              className={`h-full w-full bg-black ${
                videoFit === 'cover' ? 'object-cover' : 'object-contain'
              }`}
            />
          ) : (
            <div
              className={`h-full w-full transition-transform duration-200 ${
                videoFit === 'cover' ? 'scale-[1.12]' : 'scale-100'
              }`}
            >
              <iframe
                key={`${activeSource?.id}-${reloadNonce}-${urlMutedFlag ? 'm' : 'u'}`}
                ref={iframeRef}
                src={parsedEmbed.embedUrl}
                onLoad={() => {
                  subscribeIframeEvents();
                  window.setTimeout(subscribeIframeEvents, 600);
                  window.setTimeout(subscribeIframeEvents, 1600);
                  window.setTimeout(() => {
                    if (
                      parsedEmbed.platform === 'youtube' &&
                      !mutedRef.current &&
                      !ytEverPlayedRef.current &&
                      ytUnstartedSeenRef.current
                    ) {
                      sendIframeAudioCommand(true, volumeRef.current);
                      iframeRef.current?.contentWindow?.postMessage(
                        JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
                        '*'
                      );
                      setMuted(true);
                    }
                  }, 2400);
                }}
                title={`${channel.title} — ${activeSource?.label || 'Stream'}`}
                className="h-full w-full border-0 bg-black"
                allow="autoplay; encrypted-media; picture-in-picture; clipboard-write"
                allowFullScreen={!channel.liveLock}
                referrerPolicy="strict-origin-when-cross-origin"
              />
            </div>
          )}

          {/* Custom Interactive Overlay Shield (blocks ugly platform hover UI on BOTH Live & Replays) */}
          {!centerTapUnlocked && parsedEmbed.renderMode !== 'external' && (
            <div
              onClick={() => {
                if (channel.liveLock) {
                  revealControls();
                  showTempNotice('Live Broadcast Locked · Use controls below');
                } else {
                  handleTogglePlayPause();
                }
              }}
              onDoubleClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (channel.liveLock) {
                  showTempNotice('Rewind & skip are disabled during live broadcast');
                } else {
                  void handleToggleFullscreen();
                }
              }}
              className={`absolute inset-0 z-10 ${
                channel.liveLock ? 'cursor-default' : 'cursor-pointer'
              }`}
              aria-hidden="true"
            />
          )}

          {channel.liveLock && centerTapUnlocked && (
            <>
              <div
                className="absolute inset-x-0 bottom-0 h-[38%] z-10 cursor-default"
                onClick={(e) => {
                  e.stopPropagation();
                  showTempNotice('Timeline locked · Only center audio tap is active');
                }}
                aria-hidden="true"
              />
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-lg bg-[#1F120A]/90 border border-white/15 text-xs text-[#FFFDF9] whitespace-nowrap">
                Tap the video audio icon now · Timeline stays locked
              </div>
            </>
          )}

          {/* Top Scrim Overlay */}
          {!compact && !nativePip && (
            <div
              className={`pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 bg-gradient-to-b from-[#140D08]/85 via-[#140D08]/35 to-transparent px-3 py-3 sm:px-4 transition-opacity duration-200 ${
                controlsVisible ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
              }`}
            >
              <div className="pointer-events-auto flex items-center gap-3 min-w-0">
                <div className="flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#1F120A]/80 border border-white/15 text-xs font-semibold text-[#FFFDF9] whitespace-nowrap shrink-0">
                  {channel.status === 'live' && channel.liveLock && (
                    <span className="h-2 w-2 rounded-full bg-[#E04F3E] animate-pulse" />
                  )}
                  <span>
                    {!channel.liveLock
                      ? 'REPLAY'
                      : channel.status === 'live'
                        ? 'LIVE'
                        : 'PREVIEW'}
                  </span>
                </div>

                {channel.liveLock && (
                  <div className="hidden sm:flex items-center gap-1.5 text-xs text-[#E8DDD0] whitespace-nowrap shrink-0">
                    <Lock className="w-3.5 h-3.5 text-[#E8B890]" />
                    <span>Live Locked</span>
                  </div>
                )}

                {activeSource && (
                  <span className="hidden md:inline text-xs text-[#E8DDD0] truncate">
                    {channel.title} · {activeSource.label}
                  </span>
                )}
              </div>

              {muted && parsedEmbed.renderMode !== 'external' && (
                <button
                  type="button"
                  onClick={handleToggleMute}
                  className="pointer-events-auto min-h-[40px] sm:min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#6B3F23] hover:bg-[#824D2B] text-[#FFFDF9] text-xs font-semibold flex items-center gap-2 shadow-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <VolumeX className="w-4 h-4" />
                  <span>Tap for Sound</span>
                </button>
              )}
            </div>
          )}

          {/* Lock / Resync Feedback Banner */}
          {lockNotice && (
            <div className="pointer-events-none absolute top-12 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-lg bg-[#1F120A]/90 border border-white/15 text-xs font-medium text-[#FFFDF9] whitespace-nowrap shadow-lg">
              {lockNotice}
            </div>
          )}

          {/* Custom cappycinno Control Bar (Auto-hides after 3s without hover or touch) */}
          {parsedEmbed.renderMode !== 'external' && (
            <div
              className={`absolute inset-x-0 bottom-0 z-20 flex flex-col gap-1.5 bg-gradient-to-t from-[#140D08]/95 via-[#140D08]/80 to-transparent px-2.5 pb-2 pt-6 sm:px-3.5 sm:pb-2.5 transition-opacity duration-200 ${
                controlsVisible || settingsOpen
                  ? 'opacity-100 pointer-events-auto'
                  : 'opacity-0 pointer-events-none'
              }`}
            >
              {/* Custom Coffee Timeline Bar (Only for Non-Live Replays) */}
              {!channel.liveLock && (
                <div className="flex items-center gap-2.5 px-1">
                  <span className="text-[11px] font-mono text-[#F5EFE6] tabular-nums shrink-0">
                    {formatTime(currentTime)}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={sliderMax}
                    value={Math.min(currentTime, sliderMax)}
                    onChange={(e) => handleSeekTo(Number(e.target.value))}
                    aria-label="Episode timeline"
                    className="flex-1 h-1.5 accent-[#D49B6A] cursor-pointer"
                  />
                  {duration > 0 && (
                    <span className="text-[11px] font-mono text-[#D9CBB9] tabular-nums shrink-0">
                      {formatTime(duration)}
                    </span>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                {/* Left Controls */}
                <div className="flex items-center gap-1.5 min-w-0">
                  {!channel.liveLock && (
                    <button
                      type="button"
                      onClick={handleTogglePlayPause}
                      className="min-h-[38px] min-w-[38px] px-2 rounded-lg bg-white/12 hover:bg-white/22 text-white flex items-center justify-center transition-colors"
                      aria-label={isPlaying ? 'Pause video' : 'Play video'}
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleToggleMute}
                    className="min-h-[38px] min-w-[38px] px-2.5 rounded-lg bg-white/12 hover:bg-white/22 text-white flex items-center justify-center gap-1.5 transition-colors"
                    aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                  >
                    {muted ? (
                      <VolumeX className="w-4 h-4 text-[#F2B89B]" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                    {!compact && (
                      <span className="hidden sm:inline text-xs font-medium whitespace-nowrap">
                        {muted ? 'Unmute' : 'Audio'}
                      </span>
                    )}
                  </button>

                  {supportsJsAudioControl && !compact && (
                    <div className="hidden md:flex items-center gap-2 px-1.5">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={muted ? 0 : volume}
                        onChange={(e) => handleVolumeChange(Number(e.target.value))}
                        aria-label="Volume"
                        className="w-16 accent-[#C88A5B] cursor-pointer"
                      />
                    </div>
                  )}

                  {channel.liveLock && (
                    <button
                      type="button"
                      onClick={handleResyncLive}
                      className="min-h-[38px] min-w-[38px] px-2 rounded-lg hover:bg-white/15 text-[#E8DDD0] hover:text-white flex items-center justify-center gap-1.5 transition-colors"
                      title="Resync to live edge"
                      aria-label="Resync to live edge"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Right Controls */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {enabledSources.length > 0 && channel.liveLock && (
                    <button
                      type="button"
                      onClick={() => setSettingsOpen((prev) => !prev)}
                      className={`min-h-[36px] px-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        settingsOpen
                          ? 'bg-[#6B3F23] border-[#8D5634] text-white'
                          : 'bg-white/12 hover:bg-white/22 border-white/15 text-white'
                      }`}
                      aria-expanded={settingsOpen}
                      aria-label="Source and alternate links"
                    >
                      <Settings className="w-3.5 h-3.5 shrink-0" />
                      {!compact && !nativePip && (
                        <span className="max-w-[120px] sm:max-w-[160px] truncate">
                          {activeSource
                            ? activeServerIndex === 0
                              ? `Primary · ${PLATFORM_LABELS[activeSource.platform]}`
                              : `Alt ${activeServerIndex} · ${PLATFORM_LABELS[activeSource.platform]}`
                            : 'Sources'}
                        </span>
                      )}
                    </button>
                  )}

                  {onPopOut && !isFullscreen && !pseudoFullscreen && (
                    <button
                      type="button"
                      onClick={() => void handlePopOutClick()}
                      className="min-h-[38px] min-w-[38px] px-2.5 rounded-lg bg-white/12 hover:bg-white/22 text-white flex items-center justify-center gap-1.5 transition-colors"
                      title="Pop out floating player"
                      aria-label="Pop out floating player"
                    >
                      <PictureInPicture2 className="w-4 h-4" />
                      {!compact && (
                        <span className="hidden lg:inline text-xs font-medium whitespace-nowrap">
                          Pop Out
                        </span>
                      )}
                    </button>
                  )}

                  {onToggleTheater && !isFullscreen && !pseudoFullscreen && !compact && (
                    <button
                      type="button"
                      onClick={onToggleTheater}
                      className="hidden lg:flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg hover:bg-white/15 text-[#E8DDD0] hover:text-white transition-colors"
                      aria-label={theaterMode ? 'Exit theater mode' : 'Theater mode'}
                      title={theaterMode ? 'Standard view' : 'Theater view'}
                    >
                      <SlidersHorizontal className="w-4 h-4" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleToggleFullscreen}
                    className="min-h-[38px] min-w-[38px] rounded-lg hover:bg-white/15 text-[#E8DDD0] hover:text-white flex items-center justify-center transition-colors"
                    aria-label={isFullscreen || pseudoFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  >
                    {isFullscreen || pseudoFullscreen ? (
                      <Minimize2 className="w-4 h-4" />
                    ) : (
                      <Maximize2 className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* In-Player Source & Alternate Link Settings Popover */}
      <SourceSettingsMenu
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        sources={enabledSources}
        activeSourceId={activeSource?.id ?? ''}
        onSelectSource={(sourceId) => {
          onSelectSource(sourceId);
          setCenterTapUnlocked(false);
        }}
        videoFit={videoFit}
        onChangeVideoFit={setVideoFit}
        liveLock={channel.liveLock}
        onResyncLive={handleResyncLive}
        canUnlockCenterTap={
          Boolean(channel.liveLock) &&
          parsedEmbed?.platform !== 'youtube' &&
          parsedEmbed?.platform !== 'vimeo' &&
          parsedEmbed?.renderMode !== 'video'
        }
        centerTapUnlocked={centerTapUnlocked}
        onTriggerCenterTapUnlock={handleTriggerCenterTapUnlock}
      />
    </div>
  );
};
