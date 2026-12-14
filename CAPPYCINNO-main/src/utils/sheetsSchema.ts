import type {
  AnnouncementItem,
  AnnouncementType,
  EpisodeReplay,
  HousemateCandidate,
  LiveViewerStats,
  PlatformState,
  StreamChannel,
  StreamPlatform,
  StreamSource,
  StreamStatus,
} from '../types/stream.ts';
import { detectPlatform, getAutoThumbnailUrl } from './embedParser.ts';

export const SHEET_TABS = {
  LIVESTREAMS: 'Livestreams',
  STREAM_LINKS: 'StreamLinks',
  PRIMETIME_REPLAYS: 'PrimetimeReplays',
  EXTRA_REPLAYS: 'ExtraReplays',
  SETTINGS: 'Settings',
  ANNOUNCEMENTS: 'Announcements',
  LIVE_VIEWERS: 'LiveViewers',
  HOUSEMATE_VOTES: 'HousemateVotes',
} as const;

export const DEFAULT_PRIMETIME_COVER = '/src/assets/images/primetime_stream_cover_1797169991527.jpg';
export const DEFAULT_EXTRA_COVER = '/src/assets/images/extra_stream_cover_1797169990757.jpg';
export const DEFAULT_PRIMETIME_REPLAY_THUMB =
  '/src/assets/images/primetime_replay_thumb_1797169991416.jpg';
export const DEFAULT_EXTRA_REPLAY_THUMB = '/src/assets/images/extra_replay_thumb_1797169992574.jpg';

export interface SheetsSyncConfig {
  spreadsheetId: string;
  spreadsheetUrl: string;
  spreadsheetTitle: string;
  autoPullEnabled: boolean;
  autoPushEnabled: boolean;
  pendingAdminPush?: boolean;
  lastKnownSheetFingerprint?: string;
  lastSyncedAt: string;
  lastSyncDirection: 'push' | 'pull' | 'auto-pull' | '';
  lastSyncMessage: string;
  publicAccessOk: boolean | null;
}

export interface SheetSyncExtras {
  announcements?: AnnouncementItem[];
  viewers?: LiveViewerStats;
  housemates?: HousemateCandidate[];
}

export interface SheetTabValues {
  [SHEET_TABS.LIVESTREAMS]: string[][];
  [SHEET_TABS.STREAM_LINKS]: string[][];
  [SHEET_TABS.PRIMETIME_REPLAYS]: string[][];
  [SHEET_TABS.EXTRA_REPLAYS]: string[][];
  [SHEET_TABS.SETTINGS]: string[][];
  [SHEET_TABS.ANNOUNCEMENTS]: string[][];
  [SHEET_TABS.LIVE_VIEWERS]: string[][];
  [SHEET_TABS.HOUSEMATE_VOTES]: string[][];
}

const VALID_PLATFORMS = new Set<StreamPlatform>([
  'youtube',
  'facebook',
  'twitch',
  'kick',
  'vimeo',
  'direct',
  'custom',
]);

export function extractSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{15,}$/.test(trimmed)) return trimmed;
  return '';
}

function boolCell(val: boolean): string {
  return val ? 'TRUE' : 'FALSE';
}

function parseBoolCell(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined || val.trim() === '') return fallback;
  const v = val.trim().toLowerCase();
  if (v === 'true' || v === 'yes' || v === '1' || v === 'on') return true;
  if (v === 'false' || v === 'no' || v === '0' || v === 'off') return false;
  return fallback;
}

function parseStatusCell(val: string | undefined): StreamStatus {
  const v = (val || '').trim().toLowerCase();
  if (v === 'standby') return 'standby';
  if (v === 'offline') return 'offline';
  return 'live';
}

function parseAnnouncementType(val: string | undefined): AnnouncementType {
  const v = (val || '').trim().toLowerCase();
  if (v === 'live' || v === 'schedule' || v === 'urgent') return v;
  return 'info';
}

function parsePlatformCell(val: string | undefined, rawUrl: string): StreamPlatform {
  const v = (val || '').trim().toLowerCase() as StreamPlatform;
  if (VALID_PLATFORMS.has(v)) return v;
  return detectPlatform(rawUrl);
}

function slugifyId(text: string, prefix: string, index: number): string {
  const clean = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return clean ? `${prefix}-${clean}` : `${prefix}-${index + 1}`;
}

export function extrasToSheetTabs(
  channels: StreamChannel[],
  extras?: SheetSyncExtras
): Pick<
  SheetTabValues,
  typeof SHEET_TABS.ANNOUNCEMENTS | typeof SHEET_TABS.LIVE_VIEWERS | typeof SHEET_TABS.HOUSEMATE_VOTES
> {
  const now = new Date().toISOString();
  const announcementsHeader = ['id', 'title', 'message', 'type', 'pinned', 'enabled', 'createdAt'];
  const announcementRows = (extras?.announcements || []).map((a) => [
    a.id,
    a.title,
    a.message,
    a.type,
    boolCell(a.pinned),
    boolCell(a.enabled),
    a.createdAt || now,
  ]);

  const viewersHeader = ['channelId', 'channelTitle', 'activeViewers', 'peakViewers', 'updatedAt'];
  const viewerStats = extras?.viewers;
  const viewerRows = channels.map((ch) => [
    ch.id,
    ch.title,
    String(viewerStats?.channelCounts?.[ch.id] ?? 0),
    String(viewerStats?.peakCounts?.[ch.id] ?? 0),
    viewerStats?.updatedAt || now,
  ]);
  viewerRows.push([
    'ALL_EMBEDDED',
    'Total Watching Embedded Live',
    String(viewerStats?.totalActiveViewers ?? 0),
    String(
      Object.values(viewerStats?.peakCounts || {}).reduce((sum, n) => sum + (Number(n) || 0), 0)
    ),
    viewerStats?.updatedAt || now,
  ]);

  const housematesHeader = [
    'rank',
    'id',
    'name',
    'imageUrl',
    'tagline',
    'votes',
    'sharePercent',
    'enabled',
    'updatedAt',
  ];
  const sortedHousemates = [...(extras?.housemates || [])].sort(
    (a, b) => (b.votes || 0) - (a.votes || 0) || a.name.localeCompare(b.name)
  );
  const totalVotes = sortedHousemates.reduce((sum, hm) => sum + (Number(hm.votes) || 0), 0);
  const housemateRows = sortedHousemates.map((hm, idx) => {
    const pct = totalVotes > 0 ? ((hm.votes / totalVotes) * 100).toFixed(1) : '0.0';
    return [
      String(idx + 1),
      hm.id,
      hm.name,
      hm.imageUrl || '',
      hm.tagline || '',
      String(hm.votes || 0),
      `${pct}%`,
      boolCell(hm.enabled),
      hm.updatedAt || now,
    ];
  });

  return {
    [SHEET_TABS.ANNOUNCEMENTS]: [announcementsHeader, ...announcementRows],
    [SHEET_TABS.LIVE_VIEWERS]: [viewersHeader, ...viewerRows],
    [SHEET_TABS.HOUSEMATE_VOTES]: [housematesHeader, ...housemateRows],
  };
}

export function platformStateToSheetTabs(
  state: PlatformState,
  extras?: SheetSyncExtras
): SheetTabValues {
  const livestreamsHeader = [
    'id',
    'title',
    'status',
    'liveLock',
    'categoryTag',
    'subtitle',
    'thumbnailUrl',
    'standbyMessage',
    'defaultSourceId',
    'isHero',
    'updatedAt',
  ];

  const livestreamsRows = state.channels.map((ch) => [
    ch.id,
    ch.title,
    ch.status,
    boolCell(ch.liveLock),
    ch.categoryTag || '',
    ch.subtitle || '',
    ch.thumbnailUrl || '',
    ch.standbyMessage || '',
    ch.defaultSourceId || '',
    boolCell(ch.id === state.activeChannelId),
    ch.updatedAt || state.updatedAt,
  ]);

  const linksHeader = [
    'channelId',
    'channelTitle',
    'sourceId',
    'label',
    'rawUrl',
    'platform',
    'qualityLabel',
    'enabled',
    'notes',
    'isDefault',
  ];

  const linksRows: string[][] = [];
  state.channels.forEach((ch) => {
    ch.sources.forEach((src) => {
      linksRows.push([
        ch.id,
        ch.title,
        src.id,
        src.label,
        src.rawUrl,
        src.platform,
        src.qualityLabel || 'Auto',
        boolCell(src.enabled),
        src.notes || '',
        boolCell(src.id === ch.defaultSourceId),
      ]);
    });
  });

  const replayHeader = [
    'id',
    'title',
    'episodeLabel',
    'durationLabel',
    'rawUrl',
    'platform',
    'thumbnailUrl',
    'description',
    'enabled',
    'createdAt',
  ];

  const replayToRow = (rep: EpisodeReplay): string[] => [
    rep.id,
    rep.title,
    rep.episodeLabel,
    rep.durationLabel,
    rep.rawUrl,
    rep.platform,
    rep.thumbnailUrl,
    rep.description || '',
    boolCell(rep.enabled),
    rep.createdAt,
  ];

  const primetimeRows = (state.replays || [])
    .filter((r) => r.category === 'primetime')
    .map(replayToRow);

  const extraRows = (state.replays || [])
    .filter((r) => r.category === 'extra')
    .map(replayToRow);

  const settingsRows: string[][] = [
    ['key', 'value'],
    ['platformTitle', state.platformTitle || 'CAPPYCINNO STREAM'],
    ['activeChannelId', state.activeChannelId || state.channels[0]?.id || ''],
    ['updatedAt', state.updatedAt || new Date().toISOString()],
  ];

  const extraTabs = extrasToSheetTabs(state.channels, extras);

  return {
    [SHEET_TABS.LIVESTREAMS]: [livestreamsHeader, ...livestreamsRows],
    [SHEET_TABS.STREAM_LINKS]: [linksHeader, ...linksRows],
    [SHEET_TABS.PRIMETIME_REPLAYS]: [replayHeader, ...primetimeRows],
    [SHEET_TABS.EXTRA_REPLAYS]: [replayHeader, ...extraRows],
    [SHEET_TABS.SETTINGS]: settingsRows,
    ...extraTabs,
  };
}

function rowsToRecords(rows: string[][]): Record<string, string>[] {
  if (!rows || rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  const records: Record<string, string>[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i] || [];
    const hasAnyValue = row.some((cell) => (cell || '').trim().length > 0);
    if (!hasAnyValue) continue;
    const obj: Record<string, string> = {};
    headers.forEach((key, colIdx) => {
      if (key) {
        obj[key] = (row[colIdx] ?? '').trim();
      }
    });
    records.push(obj);
  }
  return records;
}

export function isExpectedTabHeader(
  tabName: (typeof SHEET_TABS)[keyof typeof SHEET_TABS],
  rows: string[][] | undefined
): boolean {
  if (!Array.isArray(rows) || rows.length === 0) return false;
  const headers = new Set(rows[0].map((h) => h.trim().toLowerCase()).filter(Boolean));
  if (headers.size === 0) return false;

  switch (tabName) {
    case SHEET_TABS.LIVESTREAMS:
      return headers.has('title') && (headers.has('id') || headers.has('status'));
    case SHEET_TABS.STREAM_LINKS:
      return headers.has('rawurl') && (headers.has('channelid') || headers.has('channeltitle'));
    case SHEET_TABS.PRIMETIME_REPLAYS:
    case SHEET_TABS.EXTRA_REPLAYS:
      return headers.has('title') && headers.has('rawurl');
    case SHEET_TABS.SETTINGS:
      return headers.has('key') && headers.has('value');
    case SHEET_TABS.ANNOUNCEMENTS:
      return headers.has('title') && headers.has('message');
    case SHEET_TABS.LIVE_VIEWERS:
      return headers.has('channelid') && headers.has('activeviewers');
    case SHEET_TABS.HOUSEMATE_VOTES:
      return headers.has('name') && headers.has('votes');
    default:
      return false;
  }
}

export function parseSheetAnnouncements(
  rows: string[][] | undefined
): AnnouncementItem[] | null {
  if (!isExpectedTabHeader(SHEET_TABS.ANNOUNCEMENTS, rows)) return null;
  const now = new Date().toISOString();
  const recs = rowsToRecords(rows || []);
  return recs
    .filter((rec) => rec.title || rec.message)
    .map((rec, idx) => ({
      id: rec.id || slugifyId(rec.title || 'announcement', 'ann', idx),
      title: rec.title || 'Live Announcement',
      message: rec.message || '',
      type: parseAnnouncementType(rec.type),
      pinned: parseBoolCell(rec.pinned, false),
      enabled: parseBoolCell(rec.enabled, true),
      createdAt: rec.createdAt || now,
    }));
}

export function parseSheetHousemates(
  rows: string[][] | undefined
): HousemateCandidate[] | null {
  if (!isExpectedTabHeader(SHEET_TABS.HOUSEMATE_VOTES, rows)) return null;
  const now = new Date().toISOString();
  const recs = rowsToRecords(rows || []);
  return recs
    .filter((rec) => rec.name)
    .map((rec, idx) => {
      const votesNum = Math.max(0, Math.floor(Number(rec.votes) || 0));
      return {
        id: rec.id || slugifyId(rec.name, 'hm', idx),
        name: rec.name.trim(),
        imageUrl: (rec.imageUrl || '').trim(),
        tagline: (rec.tagline || '').trim(),
        votes: votesNum,
        enabled: parseBoolCell(rec.enabled, true),
        updatedAt: rec.updatedAt || now,
      };
    });
}

export function sheetTabsToPlatformState(
  tabs: Partial<SheetTabValues>,
  fallbackState: PlatformState,
  options?: { preserveReplaysIfEmpty?: boolean }
): PlatformState {
  const now = new Date().toISOString();

  // 1. Settings
  const settingsRecords = isExpectedTabHeader(SHEET_TABS.SETTINGS, tabs[SHEET_TABS.SETTINGS])
    ? rowsToRecords(tabs[SHEET_TABS.SETTINGS] || [])
    : [];
  const settingsMap = new Map<string, string>();
  settingsRecords.forEach((rec) => {
    if (rec.key) settingsMap.set(rec.key, rec.value ?? '');
  });

  const platformTitle =
    settingsMap.get('platformTitle')?.trim() || fallbackState.platformTitle || 'CAPPYCINNO STREAM';

  // 2. Livestreams
  const hasLivestreamsTab = isExpectedTabHeader(
    SHEET_TABS.LIVESTREAMS,
    tabs[SHEET_TABS.LIVESTREAMS]
  );
  const channelRecords = hasLivestreamsTab
    ? rowsToRecords(tabs[SHEET_TABS.LIVESTREAMS] || [])
    : [];
  const channels: StreamChannel[] = [];
  let heroChannelIdFromSheet = '';

  channelRecords.forEach((rec, idx) => {
    const title = rec.title || `Livestream ${idx + 1}`;
    const id = rec.id || slugifyId(title, 'channel', idx);
    if (parseBoolCell(rec.isHero, false)) {
      heroChannelIdFromSheet = id;
    }
    channels.push({
      id,
      title,
      status: parseStatusCell(rec.status),
      liveLock: parseBoolCell(rec.liveLock, true),
      categoryTag: rec.categoryTag || (idx === 0 ? 'Primetime Live' : 'Extra Live'),
      subtitle: rec.subtitle || '',
      thumbnailUrl:
        rec.thumbnailUrl || (idx % 2 === 0 ? DEFAULT_PRIMETIME_COVER : DEFAULT_EXTRA_COVER),
      standbyMessage:
        rec.standbyMessage || 'Stream is currently on standby. Please check back shortly.',
      defaultSourceId: rec.defaultSourceId || '',
      sources: [],
      updatedAt: rec.updatedAt || now,
    });
  });

  const finalChannels =
    channels.length > 0 ? channels : fallbackState.channels.map((ch) => ({ ...ch, sources: [] }));

  // 3. StreamLinks
  const hasLinksTab = isExpectedTabHeader(SHEET_TABS.STREAM_LINKS, tabs[SHEET_TABS.STREAM_LINKS]);
  const linkRecords = hasLinksTab ? rowsToRecords(tabs[SHEET_TABS.STREAM_LINKS] || []) : [];
  if (linkRecords.length > 0) {
    linkRecords.forEach((rec, idx) => {
      const rawUrl = rec.rawUrl || '';
      if (!rawUrl && !rec.label) return;
      const targetChannel =
        finalChannels.find((c) => rec.channelId && c.id === rec.channelId) ||
        finalChannels.find(
          (c) =>
            rec.channelTitle &&
            c.title.toLowerCase() === rec.channelTitle.trim().toLowerCase()
        ) ||
        finalChannels[0];
      if (!targetChannel) return;

      const sourceId = rec.sourceId || `srv-sheet-${idx + 1}`;
      const src: StreamSource = {
        id: sourceId,
        label:
          rec.label ||
          (targetChannel.sources.length === 0
            ? 'Main Embed Link'
            : `Alternate Link ${targetChannel.sources.length}`),
        rawUrl,
        platform: parsePlatformCell(rec.platform, rawUrl),
        qualityLabel: rec.qualityLabel || 'Auto',
        enabled: parseBoolCell(rec.enabled, true),
        notes: rec.notes || '',
      };
      targetChannel.sources.push(src);
      if (parseBoolCell(rec.isDefault, false)) {
        targetChannel.defaultSourceId = sourceId;
      }
    });
  } else if (channels.length === 0) {
    finalChannels.forEach((ch, idx) => {
      ch.sources = fallbackState.channels[idx]?.sources || [];
    });
  }

  finalChannels.forEach((ch) => {
    const hasDefault = ch.sources.some((s) => s.id === ch.defaultSourceId);
    if (!hasDefault) {
      ch.defaultSourceId = ch.sources[0]?.id ?? '';
    }
  });

  // 4. Replays (PrimetimeReplays & ExtraReplays)
  const parseReplayList = (
    rows: string[][] | undefined,
    category: 'primetime' | 'extra'
  ): EpisodeReplay[] => {
    const recs = rowsToRecords(rows || []);
    const defaultThumb =
      category === 'extra' ? DEFAULT_EXTRA_REPLAY_THUMB : DEFAULT_PRIMETIME_REPLAY_THUMB;
    return recs
      .filter((rec) => rec.title || rec.rawUrl)
      .map((rec, idx) => {
        const rawUrl = rec.rawUrl || '';
        const title =
          rec.title || `${category === 'primetime' ? 'Primetime' : 'Extra'} Episode ${idx + 1}`;
        const id = rec.id || slugifyId(title, category === 'primetime' ? 'pt' : 'ex', idx);
        const autoThumb = rec.thumbnailUrl || getAutoThumbnailUrl(rawUrl, defaultThumb);
        return {
          id,
          title,
          category,
          episodeLabel: rec.episodeLabel || 'Full Episode',
          durationLabel: rec.durationLabel || 'Replay',
          rawUrl,
          platform: parsePlatformCell(rec.platform, rawUrl),
          thumbnailUrl: autoThumb,
          description: rec.description || '',
          enabled: parseBoolCell(rec.enabled, true),
          createdAt: rec.createdAt || now,
        };
      });
  };

  const hasPrimetimeTab = isExpectedTabHeader(
    SHEET_TABS.PRIMETIME_REPLAYS,
    tabs[SHEET_TABS.PRIMETIME_REPLAYS]
  );
  const hasExtraTab = isExpectedTabHeader(
    SHEET_TABS.EXTRA_REPLAYS,
    tabs[SHEET_TABS.EXTRA_REPLAYS]
  );

  const primetimeReplays =
    hasPrimetimeTab &&
    !(
      options?.preserveReplaysIfEmpty &&
      rowsToRecords(tabs[SHEET_TABS.PRIMETIME_REPLAYS] || []).length === 0 &&
      (fallbackState.replays || []).some((r) => r.category === 'primetime')
    )
      ? parseReplayList(tabs[SHEET_TABS.PRIMETIME_REPLAYS], 'primetime')
      : (fallbackState.replays || []).filter((r) => r.category === 'primetime');

  const extraReplays =
    hasExtraTab &&
    !(
      options?.preserveReplaysIfEmpty &&
      rowsToRecords(tabs[SHEET_TABS.EXTRA_REPLAYS] || []).length === 0 &&
      (fallbackState.replays || []).some((r) => r.category === 'extra')
    )
      ? parseReplayList(tabs[SHEET_TABS.EXTRA_REPLAYS], 'extra')
      : (fallbackState.replays || []).filter((r) => r.category === 'extra');

  const requestedActive =
    heroChannelIdFromSheet || settingsMap.get('activeChannelId') || fallbackState.activeChannelId;
  const activeChannelId = finalChannels.some((c) => c.id === requestedActive)
    ? requestedActive
    : finalChannels[0]?.id || '';

  return {
    platformTitle,
    activeChannelId,
    channels: finalChannels,
    replays: [...primetimeReplays, ...extraReplays],
    updatedAt: settingsMap.get('updatedAt')?.trim() || now,
  };
}

export function computeStateFingerprint(state: PlatformState): string {
  const normalized = {
    platformTitle: state.platformTitle,
    activeChannelId: state.activeChannelId,
    channels: state.channels.map((ch) => ({
      id: ch.id,
      title: ch.title,
      subtitle: ch.subtitle,
      categoryTag: ch.categoryTag || '',
      thumbnailUrl: ch.thumbnailUrl || '',
      status: ch.status,
      liveLock: ch.liveLock,
      standbyMessage: ch.standbyMessage,
      defaultSourceId: ch.defaultSourceId,
      sources: ch.sources.map((s) => ({
        id: s.id,
        label: s.label,
        rawUrl: s.rawUrl,
        platform: s.platform,
        qualityLabel: s.qualityLabel,
        enabled: s.enabled,
        notes: s.notes || '',
      })),
    })),
    replays: (state.replays || []).map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      episodeLabel: r.episodeLabel,
      durationLabel: r.durationLabel,
      rawUrl: r.rawUrl,
      platform: r.platform,
      thumbnailUrl: r.thumbnailUrl,
      description: r.description,
      enabled: r.enabled,
    })),
  };
  return JSON.stringify(normalized);
}

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (csvText[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}
