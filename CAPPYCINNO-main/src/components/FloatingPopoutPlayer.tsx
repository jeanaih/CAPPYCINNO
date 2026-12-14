import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownLeft,
  Check,
  Copy,
  ExternalLink,
  GripHorizontal,
  Maximize2,
  Minimize2,
  Pin,
  SquareArrowOutUpRight,
  X,
} from 'lucide-react';
import type { StreamChannel, StreamSource } from '../types/stream.ts';
import { parseAndBuildEmbed } from '../utils/embedParser.ts';
import { LiveEmbedPlayer } from './LiveEmbedPlayer.tsx';

export const PIP_SYNC_CHANNEL = 'cappycinno_pip_sync';

export interface PopoutItem {
  kind: 'channel' | 'replay';
  channel: StreamChannel;
  sourceId: string;
}

export interface DocumentPipSession {
  win: Window;
  mountNode: HTMLDivElement;
}

interface DocumentPiPApi {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
}

type WebkitVideoElement = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (
    mode: 'picture-in-picture' | 'inline' | 'fullscreen'
  ) => boolean;
  webkitPresentationMode?: string;
  webkitSetPresentationMode?: (
    mode: 'picture-in-picture' | 'inline' | 'fullscreen'
  ) => void;
};

function getDocumentPiP(): DocumentPiPApi | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as { documentPictureInPicture?: DocumentPiPApi };
  return win.documentPictureInPicture ?? null;
}

export function canUseDocumentPiP(): boolean {
  return Boolean(getDocumentPiP());
}

function copyStylesToPipDocument(targetDoc: Document): void {
  const headNodes = document.querySelectorAll('style, link[rel="stylesheet"]');
  headNodes.forEach((node) => {
    if (node.tagName === 'LINK') {
      const sourceLink = node as HTMLLinkElement;
      const clonedLink = targetDoc.createElement('link');
      clonedLink.rel = 'stylesheet';
      clonedLink.href = sourceLink.href;
      targetDoc.head.appendChild(clonedLink);
    } else {
      const clonedStyle = targetDoc.createElement('style');
      clonedStyle.textContent = node.textContent;
      targetDoc.head.appendChild(clonedStyle);
    }
  });
}

export async function openDocumentPipSession(title: string): Promise<DocumentPipSession> {
  const docPiP = getDocumentPiP();
  if (!docPiP) {
    throw new Error('Document Picture-in-Picture is not supported in this browser.');
  }

  // Must invoke requestWindow synchronously in the user-gesture call stack
  const win = await docPiP.requestWindow({
    width: 480,
    height: 270,
  });

  win.document.title = `${title} — CAPPYCINNO STREAM`;
  win.document.documentElement.style.height = '100%';
  win.document.body.style.margin = '0';
  win.document.body.style.padding = '0';
  win.document.body.style.width = '100vw';
  win.document.body.style.height = '100vh';
  win.document.body.style.overflow = 'hidden';
  win.document.body.style.background = '#000000';

  copyStylesToPipDocument(win.document);

  const mountNode = win.document.createElement('div');
  mountNode.id = 'cappycinno-pip-root';
  mountNode.style.width = '100vw';
  mountNode.style.height = '100vh';
  mountNode.style.overflow = 'hidden';
  mountNode.style.background = '#000000';
  win.document.body.appendChild(mountNode);

  return { win, mountNode };
}

interface FloatingPopoutPlayerProps {
  item: PopoutItem;
  pipSession: DocumentPipSession | null;
  onPipSessionChange: (session: DocumentPipSession | null) => void;
  externalNotice?: string;
  onSelectSource: (channelId: string, sourceId: string) => void;
  onExpand: () => void;
  onClose: () => void;
  initialTime?: number;
  initialMuted?: boolean;
  onPlaybackTimeChange?: (key: string, seconds: number) => void;
  onDurationChange?: (key: string, duration: number) => void;
  onMuteChange?: (muted: boolean) => void;
}

export const FloatingPopoutPlayer: React.FC<FloatingPopoutPlayerProps> = ({
  item,
  pipSession,
  onPipSessionChange,
  externalNotice = '',
  onSelectSource,
  onExpand,
  onClose,
  initialTime = 0,
  initialMuted = false,
  onPlaybackTimeChange,
  onDurationChange,
  onMuteChange,
}) => {
  const [expandedSize, setExpandedSize] = useState<boolean>(false);
  const [chromeVisible, setChromeVisible] = useState<boolean>(true);
  const [pipChromeVisible, setPipChromeVisible] = useState<boolean>(true);
  const [pipNotice, setPipNotice] = useState<string>(externalNotice);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );

  const latestTimeRef = useRef<number>(initialTime || 0);
  latestTimeRef.current = Math.max(latestTimeRef.current, initialTime || 0);
  const chromeTimerRef = useRef<number | null>(null);
  const pipChromeTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);
  const pipSessionRef = useRef<DocumentPipSession | null>(pipSession);
  pipSessionRef.current = pipSession;

  useEffect(() => {
    if (externalNotice) {
      setPipNotice(externalNotice);
    }
  }, [externalNotice]);

  const boxWidth =
    viewportWidth < 640
      ? expandedSize
        ? Math.min(viewportWidth - 20, 350)
        : Math.min(viewportWidth - 36, 260)
      : viewportWidth < 1024
        ? expandedSize
          ? 440
          : 330
        : expandedSize
          ? 500
          : 360;

  const [position, setPosition] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 16, y: 80 };
    const w =
      window.innerWidth < 640
        ? Math.min(window.innerWidth - 36, 260)
        : window.innerWidth < 1024
          ? 330
          : 360;
    const h = Math.round((w * 9) / 16);
    return {
      x: Math.max(10, window.innerWidth - w - 12),
      y: Math.max(64, window.innerHeight - h - 16),
    };
  });

  const dragStateRef = useRef<{
    pointerActive: boolean;
    dragging: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({
    pointerActive: false,
    dragging: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
  });

  const revealChrome = useCallback(() => {
    setChromeVisible(true);
    if (chromeTimerRef.current) window.clearTimeout(chromeTimerRef.current);
    chromeTimerRef.current = window.setTimeout(() => {
      if (!dragStateRef.current.dragging) {
        setChromeVisible(false);
      }
    }, 4500);
  }, []);

  const hideChromeNow = useCallback(() => {
    if (dragStateRef.current.dragging) return;
    if (chromeTimerRef.current) window.clearTimeout(chromeTimerRef.current);
    setChromeVisible(false);
  }, []);

  const revealPipChrome = useCallback(() => {
    setPipChromeVisible(true);
    if (pipChromeTimerRef.current) window.clearTimeout(pipChromeTimerRef.current);
    pipChromeTimerRef.current = window.setTimeout(() => {
      setPipChromeVisible(false);
    }, 3200);
  }, []);

  useEffect(() => {
    revealChrome();
    return () => {
      if (chromeTimerRef.current) window.clearTimeout(chromeTimerRef.current);
      if (pipChromeTimerRef.current) window.clearTimeout(pipChromeTimerRef.current);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, [item.channel.id, revealChrome]);

  useEffect(() => {
    if (!pipNotice) return;
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setPipNotice('');
    }, 6500);
  }, [pipNotice]);

  useEffect(() => {
    const onResize = () => {
      setViewportWidth(window.innerWidth);
      const maxW = Math.max(10, window.innerWidth - boxWidth - 10);
      const approxH = Math.round((boxWidth * 9) / 16);
      const maxH = Math.max(10, window.innerHeight - approxH - 10);
      setPosition((prev) => ({
        x: Math.min(Math.max(10, prev.x), maxW),
        y: Math.min(Math.max(10, prev.y), maxH),
      }));
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [boxWidth]);

  // Attach pagehide listener whenever a Document PiP window is active
  useEffect(() => {
    if (!pipSession || pipSession.win.closed) return;
    revealPipChrome();
    pipSession.win.document.title = `${item.channel.title} — CAPPYCINNO STREAM`;

    const handlePageHide = () => {
      onPipSessionChange(null);
    };
    pipSession.win.addEventListener('pagehide', handlePageHide);
    return () => {
      pipSession.win.removeEventListener('pagehide', handlePageHide);
    };
  }, [pipSession, item.channel.title, onPipSessionChange, revealPipChrome]);

  // Only close the external Document PiP window on actual component unmount
  useEffect(() => {
    return () => {
      const active = pipSessionRef.current;
      if (active && !active.win.closed) {
        active.win.close();
      }
    };
  }, []);

  const enabledSources = item.channel.sources.filter(
    (s) => s.enabled && s.rawUrl.trim().length > 0
  );
  const activeSource: StreamSource | null =
    enabledSources.find((s) => s.id === item.sourceId) ||
    enabledSources.find((s) => s.id === item.channel.defaultSourceId) ||
    enabledSources[0] ||
    null;

  const parsedActive = activeSource
    ? parseAndBuildEmbed({
        rawUrl: activeSource.rawUrl,
        preferredPlatform: activeSource.platform,
        liveLock: item.channel.liveLock,
        muted: initialMuted,
      })
    : null;

  const buildStandalonePopoutHref = () => {
    if (typeof window === 'undefined') return '/';
    const params = new URLSearchParams({
      popout: item.channel.id,
      kind: item.kind,
      src: activeSource?.id || '',
      t: String(Math.floor(latestTimeRef.current)),
      muted: initialMuted ? '1' : '0',
    });
    return `${window.location.origin}/?${params.toString()}`;
  };

  const closePipWindowOnly = () => {
    if (pipSession && !pipSession.win.closed) {
      pipSession.win.close();
    }
    onPipSessionChange(null);
  };

  // Launch OS Picture-in-Picture (Direct Video on Mobile/Tablet/Desktop, or Chrome Document PiP Window on Desktop)
  const handleLaunchOverApps = async () => {
    setPipNotice('');

    // 1. Native OS Picture-in-Picture on Direct Video (.m3u8 / .mp4) — floats over all apps on Android, iPhone, iPad & Desktop
    if (parsedActive?.renderMode === 'video') {
      const videoEl = document.querySelector<WebkitVideoElement>(
        'video[data-cappycinno-popout-video="1"]'
      );
      if (videoEl) {
        if (typeof videoEl.requestPictureInPicture === 'function') {
          try {
            if (document.pictureInPictureElement === videoEl) {
              await document.exitPictureInPicture();
            } else {
              await videoEl.requestPictureInPicture();
            }
            return;
          } catch {
            // Try WebKit PiP next (iPhone / iPad Safari)
          }
        }
        if (
          typeof videoEl.webkitSupportsPresentationMode === 'function' &&
          videoEl.webkitSupportsPresentationMode('picture-in-picture') &&
          typeof videoEl.webkitSetPresentationMode === 'function'
        ) {
          try {
            const nextMode =
              videoEl.webkitPresentationMode === 'picture-in-picture'
                ? 'inline'
                : 'picture-in-picture';
            videoEl.webkitSetPresentationMode(nextMode);
            return;
          } catch {
            // Fall through
          }
        }
      }
    }

    if (pipSession && !pipSession.win.closed) {
      closePipWindowOnly();
      return;
    }

    // 2. Always-On-Top Chrome Small Window (Document Picture-in-Picture)
    if (canUseDocumentPiP()) {
      try {
        const session = await openDocumentPipSession(item.channel.title);
        onPipSessionChange(session);
        return;
      } catch {
        const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
        setPipNotice(
          isInIframe
            ? 'iframe-blocked'
            : 'chrome-blocked'
        );
        revealChrome();
        return;
      }
    }

    // 3. Mobile / Non-Document-PiP browser with iframe embed (YouTube / Facebook / Vimeo)
    const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
    if (isInIframe) {
      setPipNotice('iframe-blocked');
    } else if (parsedActive?.platform === 'youtube') {
      setPipNotice('mobile-youtube');
    } else {
      setPipNotice('mobile-direct-needed');
    }
    revealChrome();
  };

  // Drag anywhere on the in-page floating video (Phone, Tablet & PC)
  const handleContainerPointerDown: React.PointerEventHandler<HTMLDivElement> = (e) => {
    if ((e.target as HTMLElement).closest('button, input, a, select')) return;
    dragStateRef.current = {
      pointerActive: true,
      dragging: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: position.x,
      originY: position.y,
    };
  };

  const handleContainerPointerMove: React.PointerEventHandler<HTMLDivElement> = (e) => {
    if (!dragStateRef.current.pointerActive) return;
    const dx = e.clientX - dragStateRef.current.startX;
    const dy = e.clientY - dragStateRef.current.startY;
    if (!dragStateRef.current.dragging && Math.hypot(dx, dy) > 7) {
      dragStateRef.current.dragging = true;
      suppressNextClickRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture error
      }
      revealChrome();
    }
    if (dragStateRef.current.dragging) {
      const maxW = Math.max(10, window.innerWidth - boxWidth - 10);
      const approxH = Math.round((boxWidth * 9) / 16);
      const maxH = Math.max(10, window.innerHeight - approxH - 10);
      setPosition({
        x: Math.min(Math.max(10, dragStateRef.current.originX + dx), maxW),
        y: Math.min(Math.max(10, dragStateRef.current.originY + dy), maxH),
      });
    }
  };

  const handleContainerPointerUp: React.PointerEventHandler<HTMLDivElement> = (e) => {
    if (dragStateRef.current.dragging) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      revealChrome();
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 120);
    }
    dragStateRef.current.pointerActive = false;
    dragStateRef.current.dragging = false;
    dragStateRef.current.pointerId = null;
  };

  // When Chrome's Always-On-Top Document PiP window is open, portal the player directly into it!
  if (pipSession && !pipSession.win.closed) {
    return (
      <>
        {createPortal(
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
            <LiveEmbedPlayer
              key={`pip-${item.channel.id}`}
              channel={item.channel}
              activeSource={activeSource}
              enabledSources={enabledSources}
              onSelectSource={(srcId) => onSelectSource(item.channel.id, srcId)}
              initialTime={latestTimeRef.current}
              initialMuted={initialMuted}
              onPlaybackTimeChange={(sec) => {
                latestTimeRef.current = sec;
                onPlaybackTimeChange?.(item.channel.id, sec);
              }}
              onDurationChange={(dur) => onDurationChange?.(item.channel.id, dur)}
              onMuteChange={onMuteChange}
              hostWindow={pipSession.win}
              compact
              nativePip
            />

            {/* Floating Chrome Window Auto-Hide Top Bar */}
            <div
              className={`transition-opacity duration-300 absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-3 py-2 bg-gradient-to-b from-black/85 via-black/45 to-transparent ${
                pipChromeVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {item.channel.liveLock && item.channel.status === 'live' && (
                  <span className="h-2 w-2 rounded-full bg-[#E04F3E] animate-pulse shrink-0" />
                )}
                <span className="text-xs font-semibold text-white truncate drop-shadow">
                  {item.channel.title}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    closePipWindowOnly();
                    onExpand();
                  }}
                  className="h-7 w-7 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center backdrop-blur-md transition-colors"
                  title="Open full theater"
                  aria-label="Open full theater"
                >
                  <SquareArrowOutUpRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={closePipWindowOnly}
                  className="h-7 px-2.5 rounded-full bg-black/55 hover:bg-black/80 text-[11px] font-semibold text-white flex items-center gap-1 backdrop-blur-md transition-colors"
                  title="Dock back inside page"
                >
                  <ArrowDownLeft className="w-3 h-3" />
                  <span>Dock</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    closePipWindowOnly();
                    onClose();
                  }}
                  className="h-7 w-7 rounded-full bg-black/55 hover:bg-[#C23B2B] text-white flex items-center justify-center backdrop-blur-md transition-colors"
                  title="Close"
                  aria-label="Close"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>,
          pipSession.mountNode
        )}

        {/* Compact Status Pill on Main Page while Floating Over Apps */}
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-full border border-[#CBB8A1] bg-[#FFFDF9]/95 backdrop-blur-md px-3.5 py-2 shadow-[0_12px_32px_rgba(44,26,16,0.22)]">
          {item.channel.liveLock && item.channel.status === 'live' && (
            <span className="h-2 w-2 rounded-full bg-[#C23B2B] animate-pulse shrink-0" />
          )}
          <span className="text-xs font-semibold text-[#2C1A10] max-w-[160px] truncate">
            {item.channel.title}
          </span>
          <button
            type="button"
            onClick={() => pipSession.win.focus()}
            className="px-2.5 py-1 rounded-full bg-[#6B3F23] hover:bg-[#57321B] text-[11px] font-semibold text-[#FFFDF9] transition-colors"
          >
            Focus
          </button>
          <button
            type="button"
            onClick={closePipWindowOnly}
            className="px-2.5 py-1 rounded-full bg-[#EFE7DA] hover:bg-[#E4D7C5] text-[11px] font-semibold text-[#2C1A10] flex items-center gap-1 transition-colors"
          >
            <ArrowDownLeft className="w-3 h-3" />
            <span>Dock</span>
          </button>
          <button
            type="button"
            onClick={() => {
              closePipWindowOnly();
              onClose();
            }}
            className="p-1 rounded-full hover:bg-[#C23B2B]/15 text-[#6F5341] hover:text-[#C23B2B] transition-colors"
            aria-label="Close floating player"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </>
    );
  }

  return (
    <div
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        width: `${boxWidth}px`,
      }}
      onPointerDownCapture={handleContainerPointerDown}
      onPointerMoveCapture={handleContainerPointerMove}
      onPointerUpCapture={handleContainerPointerUp}
      onPointerCancelCapture={handleContainerPointerUp}
      onClickCapture={(e) => {
        if (suppressNextClickRef.current) {
          e.preventDefault();
          e.stopPropagation();
          suppressNextClickRef.current = false;
        }
      }}
      onMouseMove={revealChrome}
      onMouseEnter={revealChrome}
      onMouseLeave={hideChromeNow}
      onTouchStart={revealChrome}
      className="fixed z-50 rounded-2xl bg-black ring-1 ring-white/15 shadow-[0_24px_64px_rgba(20,13,8,0.52)] overflow-hidden touch-none"
      role="region"
      aria-label="Floating video player"
    >
      {/* Pure 16:9 Edge-to-Edge Video Surface */}
      <div className="relative aspect-video w-full bg-black">
        <LiveEmbedPlayer
          key={item.channel.id}
          channel={item.channel}
          activeSource={activeSource}
          enabledSources={enabledSources}
          onSelectSource={(srcId) => onSelectSource(item.channel.id, srcId)}
          initialTime={initialTime}
          initialMuted={initialMuted}
          onPlaybackTimeChange={(sec) => {
            latestTimeRef.current = sec;
            onPlaybackTimeChange?.(item.channel.id, sec);
          }}
          onDurationChange={(dur) => onDurationChange?.(item.channel.id, dur)}
          onMuteChange={onMuteChange}
          compact
          nativePip
        />

        {/* Native-Style Floating Top Overlay (Auto-hides after 4.5s with no hover or touch) */}
        <div
          className={`absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-1.5 px-2.5 py-2 bg-gradient-to-b from-black/85 via-black/45 to-transparent cursor-grab active:cursor-grabbing select-none transition-opacity duration-300 ${
            chromeVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <GripHorizontal className="w-3.5 h-3.5 text-white/75 shrink-0" />
            {item.channel.liveLock && item.channel.status === 'live' && (
              <span className="h-2 w-2 rounded-full bg-[#E04F3E] animate-pulse shrink-0" />
            )}
            <span className="text-[11px] font-semibold text-white truncate drop-shadow">
              {item.channel.title}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void handleLaunchOverApps()}
              className="h-7 px-2.5 rounded-full bg-[#6B3F23] hover:bg-[#824D2B] text-[10px] font-semibold text-white flex items-center gap-1 shadow-md transition-colors whitespace-nowrap"
              title="Float small window over all apps"
            >
              <Pin className="w-3 h-3" />
              <span>Over Apps</span>
            </button>

            <button
              type="button"
              onClick={() => setExpandedSize((prev) => !prev)}
              className="h-7 w-7 rounded-full bg-black/50 hover:bg-black/75 text-white/90 hover:text-white flex items-center justify-center backdrop-blur-md transition-colors"
              title={expandedSize ? 'Smaller size' : 'Larger size'}
              aria-label="Toggle pop-out window size"
            >
              {expandedSize ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onExpand}
              className="h-7 w-7 rounded-full bg-black/50 hover:bg-black/75 text-white/90 hover:text-white flex items-center justify-center backdrop-blur-md transition-colors"
              title="Open full theater"
              aria-label="Open full theater"
            >
              <SquareArrowOutUpRight className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="h-7 w-7 rounded-full bg-black/50 hover:bg-[#C23B2B] text-white/90 hover:text-white flex items-center justify-center backdrop-blur-md transition-colors"
              title="Close pop-out"
              aria-label="Close pop-out player"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Contextual Over-Apps Guidance Bar when Browser / Iframe blocks Chrome PiP */}
        {pipNotice && (
          <div className="absolute inset-x-2 bottom-11 z-30 flex items-center justify-between gap-2 rounded-xl bg-black/90 backdrop-blur-md px-2.5 py-2 border border-white/15 text-[11px] leading-snug text-[#E8DDD0]">
            {pipNotice === 'iframe-blocked' ? (
              <>
                <span className="line-clamp-2">
                  Preview frame blocks Chrome popup. Open standalone tab for Over-Apps popup:
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <a
                    href={buildStandalonePopoutHref()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2 py-1 rounded-full bg-[#6B3F23] hover:bg-[#824D2B] text-[10px] font-semibold text-white inline-flex items-center gap-1 transition-colors"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Open Tab</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(buildStandalonePopoutHref()).then(() => {
                        setCopiedLink(true);
                        window.setTimeout(() => setCopiedLink(false), 2000);
                      });
                    }}
                    className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
                    title="Copy URL"
                    aria-label="Copy URL"
                  >
                    {copiedLink ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  </button>
                </div>
              </>
            ) : pipNotice === 'mobile-youtube' && activeSource?.rawUrl ? (
              <>
                <span className="line-clamp-2">
                  Phone browsers block YouTube embed PiP. Use a Direct .m3u8/.mp4 link or open in YouTube app:
                </span>
                <a
                  href={activeSource.rawUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1 rounded-full bg-[#6B3F23] hover:bg-[#824D2B] text-[10px] font-semibold text-white inline-flex items-center gap-1 shrink-0 transition-colors"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>YouTube App</span>
                </a>
              </>
            ) : (
              <span className="line-clamp-2">
                {pipNotice === 'chrome-blocked'
                  ? 'Tap Over Apps again or allow pop-ups in Chrome to float over all apps.'
                  : 'Use Chrome/Edge on PC for small floating window, or a Direct .m3u8/.mp4 link on phone.'}
              </span>
            )}
            <button
              type="button"
              onClick={() => setPipNotice('')}
              className="p-1 rounded-full hover:bg-white/15 text-white/70 hover:text-white shrink-0"
              aria-label="Dismiss notice"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
