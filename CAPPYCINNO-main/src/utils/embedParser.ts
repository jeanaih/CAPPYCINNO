import type { ParsedEmbedResult, StreamPlatform } from '../types/stream.ts';

export const PLATFORM_LABELS: Record<StreamPlatform, string> = {
  youtube: 'YouTube',
  facebook: 'Facebook',
  twitch: 'Twitch',
  kick: 'Kick',
  vimeo: 'Vimeo',
  direct: 'Direct Stream',
  custom: 'Custom Embed',
};

export function extractIframeSrc(input: string): string {
  const trimmed = input.trim();
  if (trimmed.toLowerCase().includes('<iframe')) {
    const match = trimmed.match(/src\s*=\s*["']([^"']+)["']/i);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  return trimmed;
}

function isSafeHttpUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function detectPlatform(rawInput: string): StreamPlatform {
  const url = extractIframeSrc(rawInput).toLowerCase();
  if (!url) return 'custom';

  if (
    url.includes('youtube.com') ||
    url.includes('youtu.be') ||
    url.includes('youtube-nocookie.com')
  ) {
    return 'youtube';
  }
  if (url.includes('facebook.com') || url.includes('fb.watch') || url.includes('fb.gg')) {
    return 'facebook';
  }
  if (url.includes('twitch.tv')) {
    return 'twitch';
  }
  if (url.includes('kick.com')) {
    return 'kick';
  }
  if (url.includes('vimeo.com')) {
    return 'vimeo';
  }
  if (/\.(m3u8|mp4|webm|ogg|mov)(\?|$)/i.test(url)) {
    return 'direct';
  }
  return 'custom';
}

export function extractYouTubeVideoId(rawInput: string): string | null {
  const extracted = extractIframeSrc(rawInput);
  if (!extracted) return null;
  try {
    const normalized = /^https?:\/\//i.test(extracted) ? extracted : `https://${extracted}`;
    const urlObj = new URL(normalized);
    if (
      !urlObj.hostname.includes('youtube.com') &&
      !urlObj.hostname.includes('youtu.be') &&
      !urlObj.hostname.includes('youtube-nocookie.com')
    ) {
      return null;
    }
    if (urlObj.hostname.includes('youtu.be')) {
      return urlObj.pathname.replace(/^\//, '').split('/')[0] || null;
    }
    if (urlObj.searchParams.get('v')) {
      return urlObj.searchParams.get('v');
    }
    const pathMatch = urlObj.pathname.match(
      /\/(?:embed|live|shorts|v|video)\/([a-zA-Z0-9_-]{6,})/
    );
    return pathMatch?.[1] || null;
  } catch {
    return null;
  }
}

export function getAutoThumbnailUrl(rawInput: string, fallbackUrl: string): string {
  const ytId = extractYouTubeVideoId(rawInput);
  if (ytId) {
    return `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
  }
  return fallbackUrl;
}

export interface BuildEmbedOptions {
  rawUrl: string;
  preferredPlatform?: StreamPlatform;
  liveLock: boolean;
  muted: boolean;
  hideControls?: boolean;
  startTime?: number;
  hostname?: string;
  origin?: string;
}

export function parseAndBuildEmbed(options: BuildEmbedOptions): ParsedEmbedResult {
  const extracted = extractIframeSrc(options.rawUrl);
  if (!extracted) {
    return {
      isValid: false,
      platform: options.preferredPlatform ?? 'custom',
      embedUrl: '',
      renderMode: 'iframe',
      displaySourceUrl: '',
      error: 'Paste a YouTube, Facebook, Twitch, Kick, Vimeo, or embed URL.',
    };
  }

  let normalizedInput = extracted;
  if (!/^https?:\/\//i.test(normalizedInput) && /^[a-z0-9.-]+\.[a-z]{2,}/i.test(normalizedInput)) {
    normalizedInput = `https://${normalizedInput}`;
  }

  if (!isSafeHttpUrl(normalizedInput)) {
    return {
      isValid: false,
      platform: options.preferredPlatform ?? 'custom',
      embedUrl: '',
      renderMode: 'iframe',
      displaySourceUrl: normalizedInput,
      error: 'Invalid URL. Use a valid https:// link or <iframe> embed snippet.',
    };
  }

  const platform =
    options.preferredPlatform && options.preferredPlatform !== 'custom'
      ? options.preferredPlatform
      : detectPlatform(normalizedInput);

  const hideControls = options.hideControls ?? true;
  const startSeconds =
    !options.liveLock && typeof options.startTime === 'number' && options.startTime > 1
      ? Math.floor(options.startTime)
      : 0;

  const origin = options.origin || (typeof window !== 'undefined' ? window.location.origin : '');
  const hostname =
    options.hostname || (typeof window !== 'undefined' ? window.location.hostname : 'localhost');

  const urlObj = new URL(normalizedInput);

  if (platform === 'youtube') {
    const channelMatch = urlObj.pathname.match(/\/channel\/(UC[a-zA-Z0-9_-]+)/);
    let videoId: string | null = null;

    if (urlObj.hostname.includes('youtu.be')) {
      videoId = urlObj.pathname.replace(/^\//, '').split('/')[0] || null;
    } else if (urlObj.searchParams.get('v')) {
      videoId = urlObj.searchParams.get('v');
    } else {
      const pathMatch = urlObj.pathname.match(
        /\/(?:embed|live|shorts|v|video)\/([a-zA-Z0-9_-]{6,})/
      );
      if (pathMatch?.[1]) {
        videoId = pathMatch[1];
      }
    }

    const params = new URLSearchParams({
      autoplay: '1',
      mute: options.muted ? '1' : '0',
      controls: hideControls ? '0' : '1',
      disablekb: hideControls ? '1' : '0',
      modestbranding: '1',
      rel: '0',
      playsinline: '1',
      iv_load_policy: '3',
      fs: hideControls ? '0' : '1',
      enablejsapi: '1',
    });
    if (startSeconds > 0) {
      params.set('start', String(startSeconds));
    }
    if (origin) {
      params.set('origin', origin);
    }

    if (videoId) {
      return {
        isValid: true,
        platform: 'youtube',
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`,
        renderMode: 'iframe',
        displaySourceUrl: normalizedInput,
      };
    }

    if (channelMatch?.[1]) {
      params.set('channel', channelMatch[1]);
      return {
        isValid: true,
        platform: 'youtube',
        embedUrl: `https://www.youtube-nocookie.com/embed/live_stream?${params.toString()}`,
        renderMode: 'iframe',
        displaySourceUrl: normalizedInput,
      };
    }

    if (urlObj.pathname.includes('/embed/')) {
      const merged = new URL(normalizedInput);
      params.forEach((value, key) => merged.searchParams.set(key, value));
      return {
        isValid: true,
        platform: 'youtube',
        embedUrl: merged.toString(),
        renderMode: 'iframe',
        displaySourceUrl: normalizedInput,
      };
    }

    if (urlObj.pathname.startsWith('/results')) {
      return {
        isValid: true,
        platform: 'youtube',
        embedUrl: normalizedInput,
        renderMode: 'external',
        displaySourceUrl: normalizedInput,
        warning: 'YouTube search link — opens YouTube search results for this episode.',
      };
    }

    return {
      isValid: false,
      platform: 'youtube',
      embedUrl: '',
      renderMode: 'iframe',
      displaySourceUrl: normalizedInput,
      error:
        'Use the YouTube video Share link (youtu.be/..., youtube.com/watch?v=..., or youtube.com/live/...).',
    };
  }

  if (platform === 'facebook') {
    if (urlObj.pathname.includes('/plugins/video.php')) {
      const fbPlugin = new URL(normalizedInput);
      fbPlugin.searchParams.set('show_text', 'false');
      fbPlugin.searchParams.set('autoplay', 'true');
      fbPlugin.searchParams.set('mute', options.muted ? '1' : '0');
      fbPlugin.searchParams.set('allowfullscreen', options.liveLock ? 'false' : 'true');
      return {
        isValid: true,
        platform: 'facebook',
        embedUrl: fbPlugin.toString(),
        renderMode: 'iframe',
        displaySourceUrl: normalizedInput,
      };
    }

    const isShortLink =
      urlObj.hostname.includes('fb.watch') || urlObj.pathname.includes('/share/');
    const fbEmbed = new URL('https://www.facebook.com/plugins/video.php');
    fbEmbed.searchParams.set('href', normalizedInput);
    fbEmbed.searchParams.set('show_text', 'false');
    fbEmbed.searchParams.set('autoplay', 'true');
    fbEmbed.searchParams.set('mute', options.muted ? '1' : '0');
    fbEmbed.searchParams.set('allowfullscreen', options.liveLock ? 'false' : 'true');

    return {
      isValid: true,
      platform: 'facebook',
      embedUrl: fbEmbed.toString(),
      renderMode: 'iframe',
      displaySourceUrl: normalizedInput,
      warning: isShortLink
        ? 'Short fb.watch/share links may be blocked by Facebook embeds. Use the full facebook.com/.../videos/... URL or Facebook Embed iframe if it fails to load.'
        : undefined,
    };
  }

  if (platform === 'twitch') {
    const parents = new Set([hostname, 'localhost']);
    const twitchUrl = new URL('https://player.twitch.tv/');
    const videoMatch = urlObj.pathname.match(/\/videos\/(\d+)/);
    const channelParam = urlObj.searchParams.get('channel');
    const videoParam = urlObj.searchParams.get('video');

    if (videoParam || videoMatch?.[1]) {
      twitchUrl.searchParams.set('video', videoParam || videoMatch![1]);
    } else if (channelParam) {
      twitchUrl.searchParams.set('channel', channelParam);
    } else {
      const cleanChannel = urlObj.pathname.replace(/^\//, '').split('/')[0];
      if (!cleanChannel) {
        return {
          isValid: false,
          platform: 'twitch',
          embedUrl: '',
          renderMode: 'iframe',
          displaySourceUrl: normalizedInput,
          error: 'Could not extract Twitch channel name.',
        };
      }
      twitchUrl.searchParams.set('channel', cleanChannel);
    }

    parents.forEach((p) => {
      if (p) twitchUrl.searchParams.append('parent', p);
    });
    twitchUrl.searchParams.set('autoplay', 'true');
    twitchUrl.searchParams.set('muted', options.muted ? 'true' : 'false');
    if (hideControls) {
      twitchUrl.searchParams.set('controls', 'false');
    }

    return {
      isValid: true,
      platform: 'twitch',
      embedUrl: twitchUrl.toString(),
      renderMode: 'iframe',
      displaySourceUrl: normalizedInput,
    };
  }

  if (platform === 'kick') {
    if (urlObj.hostname.includes('player.kick.com')) {
      const kickUrl = new URL(normalizedInput);
      kickUrl.searchParams.set('autoplay', 'true');
      kickUrl.searchParams.set('muted', options.muted ? 'true' : 'false');
      return {
        isValid: true,
        platform: 'kick',
        embedUrl: kickUrl.toString(),
        renderMode: 'iframe',
        displaySourceUrl: normalizedInput,
      };
    }

    const channel = urlObj.pathname.replace(/^\//, '').split('/')[0];
    if (!channel) {
      return {
        isValid: false,
        platform: 'kick',
        embedUrl: '',
        renderMode: 'iframe',
        displaySourceUrl: normalizedInput,
        error: 'Could not extract Kick channel name.',
      };
    }

    const kickUrl = new URL(`https://player.kick.com/${channel}`);
    kickUrl.searchParams.set('autoplay', 'true');
    kickUrl.searchParams.set('muted', options.muted ? 'true' : 'false');
    return {
      isValid: true,
      platform: 'kick',
      embedUrl: kickUrl.toString(),
      renderMode: 'iframe',
      displaySourceUrl: normalizedInput,
    };
  }

  if (platform === 'vimeo') {
    const idMatch = urlObj.pathname.match(/\/(?:video\/|event\/)?(\d+)/);
    if (!idMatch?.[1]) {
      return {
        isValid: false,
        platform: 'vimeo',
        embedUrl: '',
        renderMode: 'iframe',
        displaySourceUrl: normalizedInput,
        error: 'Could not extract Vimeo video or event ID.',
      };
    }

    const vimeoParams = new URLSearchParams({
      autoplay: '1',
      muted: options.muted ? '1' : '0',
      controls: hideControls ? '0' : '1',
      playsinline: '1',
      dnt: '1',
    });

    const hashTime = startSeconds > 0 ? `#t=${startSeconds}s` : '';

    return {
      isValid: true,
      platform: 'vimeo',
      embedUrl: `https://player.vimeo.com/video/${idMatch[1]}?${vimeoParams.toString()}${hashTime}`,
      renderMode: 'iframe',
      displaySourceUrl: normalizedInput,
    };
  }

  if (platform === 'direct' || /\.(m3u8|mp4|webm|ogg|mov)(\?|$)/i.test(normalizedInput)) {
    return {
      isValid: true,
      platform: 'direct',
      embedUrl: normalizedInput,
      renderMode: 'video',
      displaySourceUrl: normalizedInput,
    };
  }

  return {
    isValid: true,
    platform: 'custom',
    embedUrl: normalizedInput,
    renderMode: 'iframe',
    displaySourceUrl: normalizedInput,
  };
}
