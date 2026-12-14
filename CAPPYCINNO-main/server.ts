import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';

// ── Service Account JWT helper ──────────────────────────────────────────────
const SA_PATH = path.join(process.cwd(), 'service-account.json');

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri: string;
}

let _saCache: ServiceAccount | null = null;
function loadServiceAccount(): ServiceAccount | null {
  if (_saCache) return _saCache;
  if (!fs.existsSync(SA_PATH)) return null;
  try {
    _saCache = JSON.parse(fs.readFileSync(SA_PATH, 'utf-8')) as ServiceAccount;
    return _saCache;
  } catch { return null; }
}

let _saTokenCache: { token: string; expiresAt: number } | null = null;
async function getServiceAccountToken(): Promise<string | null> {
  if (_saTokenCache && Date.now() < _saTokenCache.expiresAt - 60_000) {
    return _saTokenCache.token;
  }
  const sa = loadServiceAccount();
  if (!sa) return null;

  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: sa.token_uri,
    exp: now + 3600,
    iat: now,
  })).toString('base64url');

  const sign = crypto.createSign('RSA-SHA256');
  sign.update(`${header}.${payload}`);
  const sig = sign.sign(sa.private_key, 'base64url');
  const jwt = `${header}.${payload}.${sig}`;

  const res = await fetch(sa.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) return null;
  _saTokenCache = { token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return _saTokenCache.token;
}

async function pushHousematesToSheet(spreadsheetId: string, housemates: HousemateCandidate[]): Promise<void> {
  const token = await getServiceAccountToken();
  if (!token || !spreadsheetId) return;

  const sorted = [...housemates].filter(h => h.enabled).sort((a, b) => (b.votes || 0) - (a.votes || 0));
  const total = sorted.reduce((s, h) => s + (h.votes || 0), 0);
  const header = ['rank', 'id', 'name', 'imageUrl', 'tagline', 'votes', 'sharePercent', 'enabled', 'updatedAt'];
  const rows = sorted.map((hm, idx) => [
    String(idx + 1),
    hm.id,
    hm.name,
    hm.imageUrl || '',
    hm.tagline || 'Housemate',
    String(hm.votes || 0),
    total > 0 ? `${((hm.votes / total) * 100).toFixed(2)}%` : '0.00%',
    String(hm.enabled),
    hm.updatedAt || new Date().toISOString(),
  ]);
  const values = [header, ...rows];

  // Clear then write
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/HousemateVotes!A1:Z500:clear`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
  ).catch(() => undefined);

  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/HousemateVotes!A1?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ range: 'HousemateVotes!A1', majorDimension: 'ROWS', values }),
    }
  ).catch(() => undefined);
}
// ────────────────────────────────────────────────────────────────────────────
import type {
  AnnouncementItem,
  AnnouncementType,
  EpisodeReplay,
  HousemateCandidate,
  LiveViewerStats,
  PlatformState,
  StreamChannel,
  StreamSource,
  VoterSessionStatus,
  VotingState,
} from './src/types/stream.ts';
import {
  computeStateFingerprint,
  extractSpreadsheetId,
  isExpectedTabHeader,
  parseCsvRows,
  parseSheetAnnouncements,
  parseSheetHousemates,
  SHEET_TABS,
  sheetTabsToPlatformState,
  type SheetsSyncConfig,
  type SheetTabValues,
} from './src/utils/sheetsSchema.ts';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.join(process.cwd(), 'data');
const STREAMS_FILE = path.join(DATA_DIR, 'streams.json');
const ADMIN_FILE = path.join(DATA_DIR, 'admin.json');
const SHEETS_CONFIG_FILE = path.join(DATA_DIR, 'sheets-config.json');
const ANNOUNCEMENTS_FILE = path.join(DATA_DIR, 'announcements.json');
const VOTING_FILE = path.join(DATA_DIR, 'voting.json');
const LIVE_STATS_FILE = path.join(DATA_DIR, 'live-stats.json');

const DEFAULT_SHEETS_CONFIG: SheetsSyncConfig = {
  spreadsheetId: '',
  spreadsheetUrl: '',
  spreadsheetTitle: '',
  autoPullEnabled: true,
  autoPushEnabled: false,
  pendingAdminPush: false,
  lastKnownSheetFingerprint: '',
  lastSyncedAt: '',
  lastSyncDirection: '',
  lastSyncMessage: '',
  publicAccessOk: null,
};

const INITIAL_HOUSEMATE_NAMES = [
  'Daniela Stranner',
  'Eugene Reggio',
  'Gehlee Dangca',
  'Jeo Ong',
  'Lorelaine Sañosa',
  'Nathan Garcia',
  'Primo Alterado',
  'Race Matias',
  'Victoria Vargas',
  'Allen Ansay',
  'Anthony Constantino',
  'Bela Arcal',
  'Lans Nagal',
  'Lexi Gonzales',
  'Mikee Quintos',
  'Ronnie Pasamba',
  'Winwyn Marquez',
  'Yza Uy',
];

function getManilaDateKey(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function slugifyId(text: string, prefix: string, index: number): string {
  const clean = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return clean ? `${prefix}-${clean}` : `${prefix}-${index + 1}`;
}

function loadOrCreateSheetsConfig(): SheetsSyncConfig {
  ensureDataDir();
  if (fs.existsSync(SHEETS_CONFIG_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(SHEETS_CONFIG_FILE, 'utf-8')) as Partial<SheetsSyncConfig>;
      return {
        ...DEFAULT_SHEETS_CONFIG,
        ...parsed,
      };
    } catch {
      // Recreate clean defaults
    }
  }
  fs.writeFileSync(SHEETS_CONFIG_FILE, JSON.stringify(DEFAULT_SHEETS_CONFIG, null, 2), 'utf-8');
  return { ...DEFAULT_SHEETS_CONFIG };
}

function saveSheetsConfig(config: SheetsSyncConfig): void {
  ensureDataDir();
  fs.writeFileSync(SHEETS_CONFIG_FILE, JSON.stringify(config, null, 2), 'utf-8');
}

interface AdminStore {
  passcodeHash: string;
  salt: string;
  isDefaultPasscode: boolean;
  sessionSecret: string;
}

interface StoredVotingFile {
  dailyVoteLimit: number;
  housemates: HousemateCandidate[];
  dailyUsage: Record<string, Record<string, { count: number; housemateIds: string[] }>>;
  updatedAt: string;
}

interface StoredAnnouncementsFile {
  announcements: AnnouncementItem[];
  updatedAt: string;
}

interface StoredLiveStatsFile {
  peakCounts: Record<string, number>;
  updatedAt: string;
}

const DEFAULT_PASSCODE = process.env.ADMIN_PASSCODE?.trim() || 'admin1234';

const DEFAULT_PRIMETIME_COVER = '/src/assets/images/primetime_stream_cover_1797169991527.jpg';
const DEFAULT_EXTRA_COVER = '/src/assets/images/extra_stream_cover_1797169990757.jpg';
const DEFAULT_PRIMETIME_REPLAY_THUMB = '/src/assets/images/primetime_replay_thumb_1797169991416.jpg';
const DEFAULT_EXTRA_REPLAY_THUMB = '/src/assets/images/extra_replay_thumb_1797169992574.jpg';

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function hashPasscode(passcode: string, salt: string): string {
  return crypto.scryptSync(passcode, salt, 64).toString('hex');
}

function loadOrCreateAdminStore(): AdminStore {
  ensureDataDir();
  if (fs.existsSync(ADMIN_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf-8')) as AdminStore;
      if (parsed.passcodeHash && parsed.salt && parsed.sessionSecret) {
        return parsed;
      }
    } catch {
      // Recreate corrupted file cleanly
    }
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const store: AdminStore = {
    passcodeHash: hashPasscode(DEFAULT_PASSCODE, salt),
    salt,
    isDefaultPasscode: DEFAULT_PASSCODE === 'admin1234',
    sessionSecret: crypto.randomBytes(32).toString('hex'),
  };
  fs.writeFileSync(ADMIN_FILE, JSON.stringify(store, null, 2), 'utf-8');
  return store;
}

function loadOrCreateAnnouncements(): StoredAnnouncementsFile {
  ensureDataDir();
  if (fs.existsSync(ANNOUNCEMENTS_FILE)) {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(ANNOUNCEMENTS_FILE, 'utf-8')
      ) as Partial<StoredAnnouncementsFile>;
      if (Array.isArray(parsed.announcements)) {
        return {
          announcements: parsed.announcements,
          updatedAt: parsed.updatedAt || new Date().toISOString(),
        };
      }
    } catch {
      // Recreate cleanly
    }
  }
  const now = new Date().toISOString();
  const initial: StoredAnnouncementsFile = {
    announcements: [
      {
        id: 'ann-welcome',
        title: 'Live Broadcast & Fan Voting Open',
        message:
          'Switch between Primetime and Extra feeds anytime, or open the Heart icon to cast your 10 free daily votes for your favorite Housemates.',
        type: 'live',
        pinned: true,
        enabled: true,
        createdAt: now,
      },
    ],
    updatedAt: now,
  };
  fs.writeFileSync(ANNOUNCEMENTS_FILE, JSON.stringify(initial, null, 2), 'utf-8');
  return initial;
}

function saveAnnouncements(store: StoredAnnouncementsFile): void {
  ensureDataDir();
  fs.writeFileSync(ANNOUNCEMENTS_FILE, JSON.stringify(store, null, 2), 'utf-8');
}

function createInitialHousemates(now: string): HousemateCandidate[] {
  return INITIAL_HOUSEMATE_NAMES.map((name, idx) => ({
    id: slugifyId(name, 'hm', idx),
    name,
    imageUrl: '',
    tagline: 'Housemate',
    votes: 0,
    enabled: true,
    updatedAt: now,
  }));
}

function loadOrCreateVoting(): StoredVotingFile {
  ensureDataDir();
  if (fs.existsSync(VOTING_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(VOTING_FILE, 'utf-8')) as Partial<StoredVotingFile>;
      if (Array.isArray(parsed.housemates) && parsed.housemates.length > 0) {
        return {
          dailyVoteLimit:
            typeof parsed.dailyVoteLimit === 'number' && parsed.dailyVoteLimit > 0
              ? Math.floor(parsed.dailyVoteLimit)
              : 10,
          housemates: parsed.housemates,
          dailyUsage: parsed.dailyUsage && typeof parsed.dailyUsage === 'object' ? parsed.dailyUsage : {},
          updatedAt: parsed.updatedAt || new Date().toISOString(),
        };
      }
    } catch {
      // Recreate cleanly
    }
  }
  const now = new Date().toISOString();
  const initial: StoredVotingFile = {
    dailyVoteLimit: 10,
    housemates: createInitialHousemates(now),
    dailyUsage: {},
    updatedAt: now,
  };
  fs.writeFileSync(VOTING_FILE, JSON.stringify(initial, null, 2), 'utf-8');
  return initial;
}

function saveVoting(store: StoredVotingFile): void {
  ensureDataDir();
  fs.writeFileSync(VOTING_FILE, JSON.stringify(store, null, 2), 'utf-8');
}

function loadOrCreateLiveStatsFile(): StoredLiveStatsFile {
  ensureDataDir();
  if (fs.existsSync(LIVE_STATS_FILE)) {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(LIVE_STATS_FILE, 'utf-8')
      ) as Partial<StoredLiveStatsFile>;
      if (parsed.peakCounts && typeof parsed.peakCounts === 'object') {
        return {
          peakCounts: parsed.peakCounts,
          updatedAt: parsed.updatedAt || new Date().toISOString(),
        };
      }
    } catch {
      // Recreate cleanly
    }
  }
  const initial: StoredLiveStatsFile = {
    peakCounts: {},
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(LIVE_STATS_FILE, JSON.stringify(initial, null, 2), 'utf-8');
  return initial;
}

function saveLiveStatsFile(store: StoredLiveStatsFile): void {
  ensureDataDir();
  fs.writeFileSync(LIVE_STATS_FILE, JSON.stringify(store, null, 2), 'utf-8');
}

function createDefaultReplays(now: string): EpisodeReplay[] {
  return [
    {
      id: 'rep-pt-1',
      title: 'Primetime Special — Opening Night Broadcast',
      category: 'primetime',
      episodeLabel: 'Episode 01',
      durationLabel: 'Full Episode',
      rawUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
      platform: 'youtube',
      thumbnailUrl: DEFAULT_PRIMETIME_REPLAY_THUMB,
      description: 'Full Primetime replay broadcast archive.',
      enabled: true,
      createdAt: now,
    },
    {
      id: 'rep-ex-1',
      title: 'Extra Uncut — Late Night Studio Session',
      category: 'extra',
      episodeLabel: 'Extra Ep 01',
      durationLabel: 'Full Episode',
      rawUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
      platform: 'youtube',
      thumbnailUrl: DEFAULT_EXTRA_REPLAY_THUMB,
      description: 'Full Extra episode replay and bonus coverage.',
      enabled: true,
      createdAt: now,
    },
  ];
}

function createInitialState(): PlatformState {
  const now = new Date().toISOString();
  return {
    platformTitle: 'CAPPYCINNO STREAM',
    activeChannelId: 'primetime-live',
    updatedAt: now,
    channels: [
      {
        id: 'primetime-live',
        title: 'Primetime',
        subtitle:
          'Main Primetime live broadcast. Open Source Settings to switch between main and alternate links.',
        categoryTag: 'Primetime Live',
        thumbnailUrl: DEFAULT_PRIMETIME_COVER,
        status: 'live',
        liveLock: true,
        standbyMessage:
          'Primetime broadcast is currently on standby. Keep this window open—the stream will resume automatically.',
        defaultSourceId: 'pt-main-1',
        updatedAt: now,
        sources: [
          {
            id: 'pt-main-1',
            label: 'Main Embed Link',
            rawUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
            platform: 'youtube',
            qualityLabel: '1080p HD',
            enabled: true,
            notes: 'Primary Primetime broadcast link',
          },
          {
            id: 'pt-alt-2',
            label: 'Alternate Link 1',
            rawUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
            platform: 'youtube',
            qualityLabel: '720p HD',
            enabled: true,
            notes: 'Backup Primetime mirror',
          },
        ],
      },
      {
        id: 'extra-live',
        title: 'Extra',
        subtitle:
          'Simultaneous Extra live feed with its own independent source and alternate links.',
        categoryTag: 'Extra Live',
        thumbnailUrl: DEFAULT_EXTRA_COVER,
        status: 'live',
        liveLock: true,
        standbyMessage:
          'Extra live feed is currently on standby. Check back shortly.',
        defaultSourceId: 'ex-main-1',
        updatedAt: now,
        sources: [
          {
            id: 'ex-main-1',
            label: 'Main Embed Link',
            rawUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
            platform: 'youtube',
            qualityLabel: '1080p HD',
            enabled: true,
            notes: 'Primary Extra live link',
          },
          {
            id: 'ex-alt-2',
            label: 'Alternate Link 1',
            rawUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
            platform: 'youtube',
            qualityLabel: '720p HD',
            enabled: true,
            notes: 'Backup Extra mirror',
          },
        ],
      },
    ],
    replays: createDefaultReplays(now),
  };
}

function loadOrCreateStreams(): PlatformState {
  ensureDataDir();
  if (fs.existsSync(STREAMS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(STREAMS_FILE, 'utf-8')) as Partial<PlatformState>;
      if (parsed && Array.isArray(parsed.channels) && parsed.channels.length > 0) {
        const now = new Date().toISOString();
        let needsSave = false;

        const platformTitle =
          !parsed.platformTitle || parsed.platformTitle === 'RelayCast Live'
            ? ((needsSave = true), 'CAPPYCINNO STREAM')
            : parsed.platformTitle;

        const channels: StreamChannel[] = parsed.channels.map((ch, idx) => {
          if (!ch.thumbnailUrl) {
            needsSave = true;
          }
          const upgradedTitle =
            idx === 0 && ch.title === 'Main Stage Live Broadcast' && !Array.isArray(parsed.replays)
              ? 'Primetime'
              : ch.title;
          return {
            ...ch,
            title: upgradedTitle,
            thumbnailUrl:
              ch.thumbnailUrl ||
              (idx % 2 === 0 ? DEFAULT_PRIMETIME_COVER : DEFAULT_EXTRA_COVER),
            categoryTag:
              ch.categoryTag || (idx === 0 ? 'Primetime Live' : 'Extra Live'),
          };
        });

        if (channels.length === 1 && !Array.isArray(parsed.replays)) {
          needsSave = true;
          const initial = createInitialState();
          channels.push(initial.channels[1]);
        }

        const replays = Array.isArray(parsed.replays)
          ? parsed.replays
          : ((needsSave = true), createDefaultReplays(now));

        const normalized: PlatformState = {
          platformTitle,
          activeChannelId: parsed.activeChannelId || channels[0].id,
          channels,
          replays,
          updatedAt: parsed.updatedAt || now,
        };

        if (needsSave) {
          saveStreams(normalized);
        }
        return normalized;
      }
    } catch {
      // Fall back to clean initial state
    }
  }
  const initial = createInitialState();
  fs.writeFileSync(STREAMS_FILE, JSON.stringify(initial, null, 2), 'utf-8');
  return initial;
}

function saveStreams(state: PlatformState): void {
  ensureDataDir();
  fs.writeFileSync(STREAMS_FILE, JSON.stringify(state, null, 2), 'utf-8');
}

function signSessionToken(secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      exp: Date.now() + 24 * 60 * 60 * 1000,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string, secret: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return false;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      role?: string;
      exp?: number;
    };
    return decoded.role === 'admin' && typeof decoded.exp === 'number' && decoded.exp > Date.now();
  } catch {
    return false;
  }
}

const ALLOWED_PLATFORMS = new Set([
  'youtube',
  'facebook',
  'twitch',
  'kick',
  'vimeo',
  'direct',
  'custom',
]);

function sanitizeSource(input: unknown, index: number): StreamSource | null {
  if (!input || typeof input !== 'object') return null;
  const src = input as Record<string, unknown>;
  const id =
    typeof src.id === 'string' && src.id.trim()
      ? src.id.trim().slice(0, 64)
      : `srv-${Date.now()}-${index}`;
  const label =
    typeof src.label === 'string' && src.label.trim()
      ? src.label.trim().slice(0, 80)
      : index === 0
        ? 'Main Embed Link'
        : `Alternate Link ${index}`;
  const rawUrl = typeof src.rawUrl === 'string' ? src.rawUrl.trim().slice(0, 2000) : '';
  const platform =
    typeof src.platform === 'string' && ALLOWED_PLATFORMS.has(src.platform)
      ? (src.platform as StreamSource['platform'])
      : 'custom';
  const qualityLabel =
    typeof src.qualityLabel === 'string' && src.qualityLabel.trim()
      ? src.qualityLabel.trim().slice(0, 32)
      : 'Auto';
  const enabled = typeof src.enabled === 'boolean' ? src.enabled : true;
  const notes = typeof src.notes === 'string' ? src.notes.trim().slice(0, 140) : '';

  return { id, label, rawUrl, platform, qualityLabel, enabled, notes };
}

function sanitizeChannel(input: unknown, index: number): StreamChannel | null {
  if (!input || typeof input !== 'object') return null;
  const ch = input as Record<string, unknown>;
  const id =
    typeof ch.id === 'string' && ch.id.trim()
      ? ch.id.trim().slice(0, 64)
      : `channel-${Date.now()}-${index}`;
  const title =
    typeof ch.title === 'string' && ch.title.trim()
      ? ch.title.trim().slice(0, 120)
      : `Livestream ${index + 1}`;
  const subtitle = typeof ch.subtitle === 'string' ? ch.subtitle.trim().slice(0, 400) : '';
  const categoryTag =
    typeof ch.categoryTag === 'string' && ch.categoryTag.trim()
      ? ch.categoryTag.trim().slice(0, 48)
      : 'Live Channel';
  const thumbnailUrl =
    typeof ch.thumbnailUrl === 'string' && ch.thumbnailUrl.trim()
      ? ch.thumbnailUrl.trim().slice(0, 1000)
      : index % 2 === 0
        ? DEFAULT_PRIMETIME_COVER
        : DEFAULT_EXTRA_COVER;
  const status =
    ch.status === 'live' || ch.status === 'standby' || ch.status === 'offline'
      ? ch.status
      : 'live';
  const liveLock = typeof ch.liveLock === 'boolean' ? ch.liveLock : true;
  const standbyMessage =
    typeof ch.standbyMessage === 'string' && ch.standbyMessage.trim()
      ? ch.standbyMessage.trim().slice(0, 280)
      : 'Stream is currently on standby. Please check back shortly.';
  const sourcesRaw = Array.isArray(ch.sources) ? ch.sources : [];
  const sources = sourcesRaw
    .slice(0, 24)
    .map((item, idx) => sanitizeSource(item, idx))
    .filter((item): item is StreamSource => item !== null);

  const requestedDefault = typeof ch.defaultSourceId === 'string' ? ch.defaultSourceId : '';
  const hasDefault = sources.some((s) => s.id === requestedDefault);
  const defaultSourceId = hasDefault ? requestedDefault : (sources[0]?.id ?? '');

  return {
    id,
    title,
    subtitle,
    categoryTag,
    thumbnailUrl,
    status,
    liveLock,
    standbyMessage,
    defaultSourceId,
    sources,
    queue: Array.isArray(ch.queue)
      ? ch.queue
          .slice(0, 50)
          .map((item, idx) => sanitizeSource(item, idx))
          .filter((item): item is StreamSource => item !== null)
      : [],
    updatedAt: new Date().toISOString(),
  };
}

function sanitizeReplay(input: unknown, index: number): EpisodeReplay | null {
  if (!input || typeof input !== 'object') return null;
  const rep = input as Record<string, unknown>;
  const id =
    typeof rep.id === 'string' && rep.id.trim()
      ? rep.id.trim().slice(0, 64)
      : `rep-${Date.now()}-${index}`;
  const category = rep.category === 'extra' ? 'extra' : 'primetime';
  const title =
    typeof rep.title === 'string' && rep.title.trim()
      ? rep.title.trim().slice(0, 140)
      : `Episode Replay ${index + 1}`;
  const episodeLabel =
    typeof rep.episodeLabel === 'string' && rep.episodeLabel.trim()
      ? rep.episodeLabel.trim().slice(0, 40)
      : 'Full Episode';
  const durationLabel =
    typeof rep.durationLabel === 'string' && rep.durationLabel.trim()
      ? rep.durationLabel.trim().slice(0, 32)
      : 'Replay';
  const rawUrl = typeof rep.rawUrl === 'string' ? rep.rawUrl.trim().slice(0, 2000) : '';
  const platform =
    typeof rep.platform === 'string' && ALLOWED_PLATFORMS.has(rep.platform)
      ? (rep.platform as EpisodeReplay['platform'])
      : 'custom';
  const defaultThumb =
    category === 'extra' ? DEFAULT_EXTRA_REPLAY_THUMB : DEFAULT_PRIMETIME_REPLAY_THUMB;
  const thumbnailUrl =
    typeof rep.thumbnailUrl === 'string' && rep.thumbnailUrl.trim()
      ? rep.thumbnailUrl.trim().slice(0, 1000)
      : defaultThumb;
  const description =
    typeof rep.description === 'string' ? rep.description.trim().slice(0, 400) : '';
  const enabled = typeof rep.enabled === 'boolean' ? rep.enabled : true;
  const createdAt =
    typeof rep.createdAt === 'string' && rep.createdAt.trim()
      ? rep.createdAt
      : new Date().toISOString();

  return {
    id,
    title,
    category,
    episodeLabel,
    durationLabel,
    rawUrl,
    platform,
    thumbnailUrl,
    description,
    enabled,
    createdAt,
  };
}

function sanitizeAnnouncement(input: unknown, index: number): AnnouncementItem | null {
  if (!input || typeof input !== 'object') return null;
  const item = input as Record<string, unknown>;
  const id =
    typeof item.id === 'string' && item.id.trim()
      ? item.id.trim().slice(0, 64)
      : `ann-${Date.now()}-${index}`;
  const title =
    typeof item.title === 'string' && item.title.trim()
      ? item.title.trim().slice(0, 120)
      : '';
  const message =
    typeof item.message === 'string' && item.message.trim()
      ? item.message.trim().slice(0, 600)
      : '';
  if (!title && !message) return null;
  const rawType = typeof item.type === 'string' ? item.type : 'info';
  const type: AnnouncementType =
    rawType === 'live' || rawType === 'schedule' || rawType === 'urgent' ? rawType : 'info';
  const pinned = typeof item.pinned === 'boolean' ? item.pinned : false;
  const enabled = typeof item.enabled === 'boolean' ? item.enabled : true;
  const createdAt =
    typeof item.createdAt === 'string' && item.createdAt.trim()
      ? item.createdAt
      : new Date().toISOString();
  return {
    id,
    title: title || 'Live Announcement',
    message,
    type,
    pinned,
    enabled,
    createdAt,
  };
}

function sanitizeHousemate(input: unknown, index: number): HousemateCandidate | null {
  if (!input || typeof input !== 'object') return null;
  const item = input as Record<string, unknown>;
  const name = typeof item.name === 'string' ? item.name.trim().slice(0, 80) : '';
  if (!name) return null;
  const id =
    typeof item.id === 'string' && item.id.trim()
      ? item.id.trim().slice(0, 64)
      : slugifyId(name, 'hm', index);
  const imageUrl = typeof item.imageUrl === 'string' ? item.imageUrl.trim().slice(0, 1000) : '';
  const tagline = typeof item.tagline === 'string' ? item.tagline.trim().slice(0, 80) : '';
  const votes =
    typeof item.votes === 'number' && Number.isFinite(item.votes)
      ? Math.max(0, Math.floor(item.votes))
      : 0;
  const enabled = typeof item.enabled === 'boolean' ? item.enabled : true;
  const updatedAt =
    typeof item.updatedAt === 'string' && item.updatedAt.trim()
      ? item.updatedAt
      : new Date().toISOString();
  return { id, name, imageUrl, tagline, votes, enabled, updatedAt };
}

function parseCookieValue(cookieHeader: string | undefined, key: string): string {
  if (!cookieHeader) return '';
  const pairs = cookieHeader.split(';');
  for (const part of pairs) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === key) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

function normalizeVoterCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
  return clean.length >= 4 ? clean : '';
}

function generateVoterCode(): string {
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `CAP-${token}`;
}

async function startServer(): Promise<void> {
  let adminStore = loadOrCreateAdminStore();
  let currentState = loadOrCreateStreams();
  let sheetsConfig = loadOrCreateSheetsConfig();
  let announcementsStore = loadOrCreateAnnouncements();
  let votingStore = loadOrCreateVoting();
  let liveStatsFile = loadOrCreateLiveStatsFile();

  let isPollingPublicSheet = false;
  let lastPublicSyncCheckAt = 0;
  let lastKnownSheetFingerprint = sheetsConfig.lastKnownSheetFingerprint || '';
  let adminEditPauseUntil = 0;
  const sseClients = new Set<express.Response>();

  // Real-time embedded viewer sessions (sessionId -> open channel IDs + heartbeat timestamp)
  const activeViewerSessions = new Map<
    string,
    { channelIds: string[]; lastSeen: number }
  >();

  function buildLiveViewerStats(): LiveViewerStats {
    const channelCounts: Record<string, number> = {};
    currentState.channels.forEach((ch) => {
      channelCounts[ch.id] = 0;
    });

    for (const sess of activeViewerSessions.values()) {
      for (const chId of sess.channelIds) {
        channelCounts[chId] = (channelCounts[chId] || 0) + 1;
      }
    }

    let peakChanged = false;
    for (const [chId, cnt] of Object.entries(channelCounts)) {
      if (cnt > (liveStatsFile.peakCounts[chId] || 0)) {
        liveStatsFile.peakCounts[chId] = cnt;
        peakChanged = true;
      }
    }
    if (peakChanged) {
      liveStatsFile.updatedAt = new Date().toISOString();
      saveLiveStatsFile(liveStatsFile);
    }

    return {
      channelCounts,
      peakCounts: { ...liveStatsFile.peakCounts },
      totalActiveViewers: activeViewerSessions.size,
      updatedAt: new Date().toISOString(),
    };
  }

  let lastViewerBroadcastKey = '';

  function buildPublicVotingState(): VotingState {
    const totalVotesCast = votingStore.housemates.reduce(
      (sum, hm) => sum + (Number(hm.votes) || 0),
      0
    );
    return {
      dailyVoteLimit: votingStore.dailyVoteLimit,
      resetDateKey: getManilaDateKey(),
      totalVotesCast,
      housemates: votingStore.housemates,
      updatedAt: votingStore.updatedAt,
    };
  }

  function buildVoterSessionStatus(voterCode: string): VoterSessionStatus {
    const dateKey = getManilaDateKey();
    const dayBucket = votingStore.dailyUsage[dateKey] || {};
    const entry = dayBucket[voterCode] || { count: 0, housemateIds: [] };
    const limit = votingStore.dailyVoteLimit || 10;
    const used = Math.max(0, entry.count || 0);

    // Count votes per housemate from the housemateIds array
    const housemateIds: string[] = entry.housemateIds || [];
    const votesByHousemate: Record<string, number> = {};
    for (const id of housemateIds) {
      votesByHousemate[id] = (votesByHousemate[id] || 0) + 1;
    }

    return {
      voterCode,
      dateKey,
      dailyLimit: limit,
      votesUsedToday: used,
      remainingVotesToday: Math.max(0, limit - used),
      lastVotedHousemateIds: housemateIds,
      votesByHousemate,
    };
  }

  function broadcastSseEvent(eventName: string | null, data: unknown): void {
    const payload = eventName
      ? `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`
      : `data: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      res.write(payload);
    }
  }

  function broadcastState(state: PlatformState): void {
    broadcastSseEvent(null, state);
  }

  function broadcastViewers(force = false): LiveViewerStats {
    const stats = buildLiveViewerStats();
    const key = `${stats.totalActiveViewers}|${JSON.stringify(stats.channelCounts)}`;
    if (force || key !== lastViewerBroadcastKey) {
      lastViewerBroadcastKey = key;
      broadcastSseEvent('viewers', stats);
    }
    return stats;
  }

  function applyAndBroadcastState(rawCandidate: Partial<PlatformState>): {
    changed: boolean;
    state: PlatformState;
  } {
    const channelsRaw = Array.isArray(rawCandidate?.channels) ? rawCandidate.channels : [];
    const channels = channelsRaw
      .slice(0, 12)
      .map((item, idx) => sanitizeChannel(item, idx))
      .filter((item): item is StreamChannel => item !== null);

    if (channels.length === 0) {
      return { changed: false, state: currentState };
    }

    const replaysRaw = Array.isArray(rawCandidate?.replays)
      ? rawCandidate.replays
      : currentState.replays;
    const replays = replaysRaw
      .slice(0, 200)
      .map((item, idx) => sanitizeReplay(item, idx))
      .filter((item): item is EpisodeReplay => item !== null);

    const platformTitle =
      typeof rawCandidate?.platformTitle === 'string' && rawCandidate.platformTitle.trim()
        ? rawCandidate.platformTitle.trim().slice(0, 60)
        : currentState.platformTitle;

    const requestedActive =
      typeof rawCandidate?.activeChannelId === 'string' ? rawCandidate.activeChannelId : '';
    const activeChannelId = channels.some((c) => c.id === requestedActive)
      ? requestedActive
      : channels[0].id;

    const candidateState: PlatformState = {
      platformTitle,
      activeChannelId,
      channels,
      replays,
      updatedAt: rawCandidate.updatedAt || new Date().toISOString(),
    };

    const changed =
      computeStateFingerprint(candidateState) !== computeStateFingerprint(currentState);
    if (changed) {
      currentState = candidateState;
      saveStreams(currentState);
      broadcastState(currentState);
    }
    return { changed, state: currentState };
  }

  async function pullPublicGoogleSheet(
    spreadsheetId: string,
    options?: { force?: boolean }
  ): Promise<{
    ok: boolean;
    changed: boolean;
    error?: string;
  }> {
    if (!spreadsheetId || isPollingPublicSheet) {
      return { ok: false, changed: false };
    }
    if (!options?.force && (sheetsConfig.pendingAdminPush || Date.now() < adminEditPauseUntil)) {
      return { ok: true, changed: false };
    }
    isPollingPublicSheet = true;
    try {
      const tabEntries = await Promise.all(
        Object.values(SHEET_TABS).map(async (tabName) => {
          const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
            spreadsheetId
          )}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabName)}`;
          const res = await fetch(url, { redirect: 'follow', cache: 'no-store' });
          const contentType = res.headers.get('content-type') || '';
          const text = await res.text();
          const looksLikeHtml = text.trimStart().startsWith('<');
          if (!res.ok || looksLikeHtml || (!contentType.includes('csv') && !text.includes(','))) {
            return { tabName, publicReadable: false as const, ok: false as const, rows: [] as string[][] };
          }
          const rows = parseCsvRows(text);
          if (!isExpectedTabHeader(tabName, rows)) {
            return { tabName, publicReadable: true as const, ok: false as const, rows: [] as string[][] };
          }
          return { tabName, publicReadable: true as const, ok: true as const, rows };
        })
      );

      const anyPublicReadable = tabEntries.some((t) => t.publicReadable);
      const coreTabsOk = tabEntries.filter(
        (t) =>
          t.ok &&
          (t.tabName === SHEET_TABS.LIVESTREAMS ||
            t.tabName === SHEET_TABS.STREAM_LINKS ||
            t.tabName === SHEET_TABS.PRIMETIME_REPLAYS ||
            t.tabName === SHEET_TABS.EXTRA_REPLAYS ||
            t.tabName === SHEET_TABS.SETTINGS)
      );

      if (coreTabsOk.length === 0) {
        sheetsConfig = {
          ...sheetsConfig,
          publicAccessOk: anyPublicReadable ? true : false,
        };
        saveSheetsConfig(sheetsConfig);
        return {
          ok: false,
          changed: false,
          error: anyPublicReadable
            ? 'Spreadsheet does not contain the database tabs yet. Sign in with Google and click "Push App → Sheet Now" first.'
            : 'Spreadsheet is private. Share as "Anyone with the link: Viewer" for 24/7 background auto-sync.',
        };
      }

      const tabMap: Partial<SheetTabValues> = {};
      tabEntries
        .filter((t) => t.ok)
        .forEach((t) => {
          tabMap[t.tabName] = t.rows;
        });

      const reconstructed = sheetTabsToPlatformState(tabMap, currentState, {
        preserveReplaysIfEmpty: !options?.force,
      });
      const sheetFingerprint = computeStateFingerprint(reconstructed);

      let changed = false;
      if (options?.force) {
        lastKnownSheetFingerprint = sheetFingerprint;
        ({ changed } = applyAndBroadcastState(reconstructed));
      } else if (!lastKnownSheetFingerprint) {
        // First baseline after linking/restart: only accept Sheet if its updatedAt timestamp is strictly newer than local Admin state
        const sheetTs = Date.parse(reconstructed.updatedAt || '');
        const localTs = Date.parse(currentState.updatedAt || '');
        lastKnownSheetFingerprint = sheetFingerprint;
        if (
          Number.isFinite(sheetTs) &&
          Number.isFinite(localTs) &&
          sheetTs > localTs + 1000 &&
          sheetFingerprint !== computeStateFingerprint(currentState)
        ) {
          ({ changed } = applyAndBroadcastState(reconstructed));
        }
      } else if (sheetFingerprint !== lastKnownSheetFingerprint) {
        lastKnownSheetFingerprint = sheetFingerprint;
        ({ changed } = applyAndBroadcastState(reconstructed));
      }

      // Sync optional Announcements & HousemateVotes tabs if present and changed in sheet
      const sheetAnnouncements = parseSheetAnnouncements(tabMap[SHEET_TABS.ANNOUNCEMENTS]);
      if (sheetAnnouncements && sheetAnnouncements.length > 0 && changed) {
        announcementsStore = {
          announcements: sheetAnnouncements,
          updatedAt: new Date().toISOString(),
        };
        saveAnnouncements(announcementsStore);
        broadcastSseEvent('announcements', announcementsStore);
      }

      const sheetHousemates = parseSheetHousemates(tabMap[SHEET_TABS.HOUSEMATE_VOTES]);
      if (sheetHousemates && sheetHousemates.length > 0 && options?.force) {
        votingStore = {
          ...votingStore,
          housemates: sheetHousemates,
          updatedAt: new Date().toISOString(),
        };
        saveVoting(votingStore);
        broadcastSseEvent('voting', buildPublicVotingState());
      }

      const now = new Date().toISOString();
      sheetsConfig = {
        ...sheetsConfig,
        lastKnownSheetFingerprint,
        publicAccessOk: true,
        ...(changed
          ? {
              lastSyncedAt: now,
              lastSyncDirection: 'auto-pull',
              lastSyncMessage: 'Auto-synced changes from Google Sheets to all connected viewers',
            }
          : {}),
      };
      saveSheetsConfig(sheetsConfig);
      return { ok: true, changed };
    } catch (err) {
      return {
        ok: false,
        changed: false,
        error: err instanceof Error ? err.message : 'Failed to poll Google Sheet',
      };
    } finally {
      isPollingPublicSheet = false;
    }
  }

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(express.text({ type: 'text/plain', limit: '64kb' }));
  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'picture-in-picture=*');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  const extractToken = (req: express.Request): string => {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    return '';
  };

  const requireAdmin: express.RequestHandler = (req, res, next) => {
    const token = extractToken(req);
    if (!token || !verifySessionToken(token, adminStore.sessionSecret)) {
      res.status(401).json({ error: 'Unauthorized. Please sign in to Admin Studio.' });
      return;
    }
    next();
  };

  // ==================== PUBLIC + EXPO REALTIME APIS ====================

  app.get('/api/streams', async (req, res) => {
    const wantSyncCheck = req.query.sync === '1' || req.query.check === '1';
    if (
      wantSyncCheck &&
      sheetsConfig.spreadsheetId &&
      sheetsConfig.autoPullEnabled &&
      !sheetsConfig.pendingAdminPush &&
      Date.now() >= adminEditPauseUntil &&
      Date.now() - lastPublicSyncCheckAt > 2500
    ) {
      lastPublicSyncCheckAt = Date.now();
      await pullPublicGoogleSheet(sheetsConfig.spreadsheetId);
    }
    res.json(currentState);
  });

  app.get('/api/live-bundle', async (req, res) => {
    const wantSyncCheck = req.query.sync === '1';
    if (
      wantSyncCheck &&
      sheetsConfig.spreadsheetId &&
      sheetsConfig.autoPullEnabled &&
      !sheetsConfig.pendingAdminPush &&
      Date.now() >= adminEditPauseUntil &&
      Date.now() - lastPublicSyncCheckAt > 2500
    ) {
      lastPublicSyncCheckAt = Date.now();
      await pullPublicGoogleSheet(sheetsConfig.spreadsheetId);
    }

    const rawCode =
      normalizeVoterCode(req.query.voterCode) ||
      normalizeVoterCode(parseCookieValue(req.headers.cookie, 'cappy_voter_code'));

    res.json({
      state: currentState,
      announcements: announcementsStore.announcements,
      announcementsUpdatedAt: announcementsStore.updatedAt,
      viewers: buildLiveViewerStats(),
      voting: buildPublicVotingState(),
      voterSession: rawCode ? buildVoterSessionStatus(rawCode) : null,
    });
  });

  app.get('/api/announcements', (_req, res) => {
    res.json({
      announcements: announcementsStore.announcements,
      updatedAt: announcementsStore.updatedAt,
    });
  });

  app.get('/api/viewers', (_req, res) => {
    res.json(buildLiveViewerStats());
  });

  app.post('/api/viewers/heartbeat', (req, res) => {
    let bodyObj: Record<string, unknown> = {};
    if (typeof req.body === 'string') {
      try {
        bodyObj = JSON.parse(req.body) as Record<string, unknown>;
      } catch {
        bodyObj = {};
      }
    } else if (req.body && typeof req.body === 'object') {
      bodyObj = req.body as Record<string, unknown>;
    }

    const sessionId =
      typeof bodyObj.sessionId === 'string' && bodyObj.sessionId.trim()
        ? bodyObj.sessionId.trim().slice(0, 80)
        : '';
    const validIds = new Set(currentState.channels.map((c) => c.id));
    const rawChannels = Array.isArray(bodyObj.channelIds) ? bodyObj.channelIds : [];
    const channelIds = Array.from(
      new Set(
        rawChannels
          .filter((id): id is string => typeof id === 'string' && validIds.has(id))
          .slice(0, 8)
      )
    );

    if (sessionId) {
      if (channelIds.length > 0) {
        activeViewerSessions.set(sessionId, {
          channelIds,
          lastSeen: Date.now(),
        });
      } else {
        activeViewerSessions.delete(sessionId);
      }
    }

    const stats = broadcastViewers();
    res.json(stats);
  });

  app.post('/api/viewers/leave', (req, res) => {
    let bodyObj: Record<string, unknown> = {};
    if (typeof req.body === 'string') {
      try {
        bodyObj = JSON.parse(req.body) as Record<string, unknown>;
      } catch {
        bodyObj = {};
      }
    } else if (req.body && typeof req.body === 'object') {
      bodyObj = req.body as Record<string, unknown>;
    }

    const sessionId =
      typeof bodyObj.sessionId === 'string' && bodyObj.sessionId.trim()
        ? bodyObj.sessionId.trim().slice(0, 80)
        : '';
    if (sessionId && activeViewerSessions.has(sessionId)) {
      activeViewerSessions.delete(sessionId);
    }
    const stats = broadcastViewers();
    res.json(stats);
  });

  app.get('/api/voting', (req, res) => {
    const rawCode =
      normalizeVoterCode(req.query.voterCode) ||
      normalizeVoterCode(parseCookieValue(req.headers.cookie, 'cappy_voter_code'));
    const voting = buildPublicVotingState();
    const rankedHousemates = [...voting.housemates].sort(
      (a, b) => (b.votes || 0) - (a.votes || 0) || a.name.localeCompare(b.name)
    );
    res.json({
      voting,
      rankedHousemates,
      session: rawCode ? buildVoterSessionStatus(rawCode) : null,
    });
  });

  app.post('/api/voting/session', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requested = normalizeVoterCode(body.voterCode);
    const cookieCode = normalizeVoterCode(parseCookieValue(req.headers.cookie, 'cappy_voter_code'));
    const voterCode = requested || cookieCode || generateVoterCode();

    res.setHeader(
      'Set-Cookie',
      `cappy_voter_code=${encodeURIComponent(voterCode)}; Path=/; Max-Age=${60 * 60 * 24 * 365}; SameSite=Lax`
    );

    res.json({
      session: buildVoterSessionStatus(voterCode),
      voting: buildPublicVotingState(),
    });
  });

  app.post('/api/voting/cast', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const cookieCode = normalizeVoterCode(parseCookieValue(req.headers.cookie, 'cappy_voter_code'));
    const voterCode = normalizeVoterCode(body.voterCode) || cookieCode || generateVoterCode();
    const housemateId = typeof body.housemateId === 'string' ? body.housemateId.trim() : '';
    const countRaw = typeof body.count === 'number' ? Math.floor(body.count) : 1;
    const count = Math.max(1, Math.min(10, countRaw || 1));

    const targetIdx = votingStore.housemates.findIndex((hm) => hm.id === housemateId && hm.enabled);
    if (targetIdx === -1) {
      res.status(404).json({ error: 'Housemate not found or voting is disabled for this entry.' });
      return;
    }

    const dateKey = getManilaDateKey();
    if (!votingStore.dailyUsage[dateKey]) {
      // Prune old date buckets older than 14 days so file stays lightweight
      const keys = Object.keys(votingStore.dailyUsage).sort();
      while (keys.length > 14) {
        const oldest = keys.shift();
        if (oldest) delete votingStore.dailyUsage[oldest];
      }
      votingStore.dailyUsage[dateKey] = {};
    }

    const dayBucket = votingStore.dailyUsage[dateKey];
    const existingEntry = dayBucket[voterCode] || { count: 0, housemateIds: [] };
    const limit = votingStore.dailyVoteLimit || 10;

    if (existingEntry.count >= limit) {
      res.status(429).json({
        error: `Daily limit reached (${limit}/${limit} votes used today). Come back tomorrow!`,
        session: buildVoterSessionStatus(voterCode),
        voting: buildPublicVotingState(),
      });
      return;
    }

    if (existingEntry.count + count > limit) {
      const remaining = Math.max(0, limit - existingEntry.count);
      res.status(400).json({
        error: `You only have ${remaining} free vote${remaining === 1 ? '' : 's'} remaining today.`,
        session: buildVoterSessionStatus(voterCode),
        voting: buildPublicVotingState(),
      });
      return;
    }

    const now = new Date().toISOString();
    votingStore.housemates[targetIdx] = {
      ...votingStore.housemates[targetIdx],
      votes: (votingStore.housemates[targetIdx].votes || 0) + count,
      updatedAt: now,
    };

    // Push the housemateId `count` times so per-housemate tally is accurate
    const nextIds = [...(existingEntry.housemateIds || []), ...Array(count).fill(housemateId)];
    dayBucket[voterCode] = {
      count: existingEntry.count + count,
      housemateIds: nextIds,
    };
    votingStore.updatedAt = now;
    saveVoting(votingStore);

    // Auto-push updated housemate votes to Google Sheets (fire-and-forget)
    if (sheetsConfig.spreadsheetId) {
      void pushHousematesToSheet(sheetsConfig.spreadsheetId, votingStore.housemates);
    }

    res.setHeader(
      'Set-Cookie',
      `cappy_voter_code=${encodeURIComponent(voterCode)}; Path=/; Max-Age=${60 * 60 * 24 * 365}; SameSite=Lax`
    );

    const updatedVoting = buildPublicVotingState();
    broadcastSseEvent('voting', updatedVoting);

    res.json({
      voting: updatedVoting,
      session: buildVoterSessionStatus(voterCode),
      votedHousemate: votingStore.housemates[targetIdx],
    });
  });

  app.get('/api/streams/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify(currentState)}\n\n`);
    res.write(`event: announcements\ndata: ${JSON.stringify(announcementsStore)}\n\n`);
    res.write(`event: viewers\ndata: ${JSON.stringify(buildLiveViewerStats())}\n\n`);
    res.write(`event: voting\ndata: ${JSON.stringify(buildPublicVotingState())}\n\n`);
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // ==================== ADMIN STUDIO APIS ====================

  app.get('/api/admin/status', (req, res) => {
    const token = extractToken(req);
    const isAuthenticated = Boolean(token && verifySessionToken(token, adminStore.sessionSecret));
    res.json({
      isAuthenticated,
      isDefaultPasscode: adminStore.isDefaultPasscode,
    });
  });

  app.post('/api/admin/login', (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!passcode) {
      res.status(400).json({ error: 'Passcode is required.' });
      return;
    }
    const attemptHash = hashPasscode(passcode, adminStore.salt);
    const attemptBuf = Buffer.from(attemptHash, 'hex');
    const storedBuf = Buffer.from(adminStore.passcodeHash, 'hex');

    if (
      attemptBuf.length !== storedBuf.length ||
      !crypto.timingSafeEqual(attemptBuf, storedBuf)
    ) {
      res.status(401).json({ error: 'Invalid admin passcode.' });
      return;
    }

    const token = signSessionToken(adminStore.sessionSecret);
    res.json({
      token,
      isDefaultPasscode: adminStore.isDefaultPasscode,
    });
  });

  app.patch('/api/admin/channels/:channelId', requireAdmin, (req, res) => {
    const { channelId } = req.params;
    const idx = currentState.channels.findIndex((c) => c.id === channelId);
    if (idx === -1) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const existing = currentState.channels[idx];
    const merged = {
      ...existing,
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(body.queue !== undefined ? { queue: body.queue } : {}),
      ...(body.defaultSourceId !== undefined ? { defaultSourceId: body.defaultSourceId } : {}),
    };
    const updated = sanitizeChannel(merged, idx);
    if (!updated) {
      res.status(400).json({ error: 'Invalid channel data' });
      return;
    }
    currentState = {
      ...currentState,
      channels: currentState.channels.map((c, i) => (i === idx ? updated : c)),
      updatedAt: new Date().toISOString(),
    };
    saveStreams(currentState);
    broadcastState(currentState);
    res.json(updated);
  });

  app.put('/api/admin/streams', requireAdmin, (req, res) => {
    const body = req.body as Record<string, unknown>;
    const channelsRaw = Array.isArray(body?.channels) ? body.channels : [];
    const channels = channelsRaw
      .slice(0, 12)
      .map((item, idx) => sanitizeChannel(item, idx))
      .filter((item): item is StreamChannel => item !== null);

    if (channels.length === 0) {
      res.status(400).json({ error: 'At least one livestream channel is required.' });
      return;
    }

    const replaysRaw = Array.isArray(body?.replays) ? body.replays : currentState.replays;
    const replays = replaysRaw
      .slice(0, 200)
      .map((item, idx) => sanitizeReplay(item, idx))
      .filter((item): item is EpisodeReplay => item !== null);

    const platformTitle =
      typeof body?.platformTitle === 'string' && body.platformTitle.trim()
        ? body.platformTitle.trim().slice(0, 60)
        : currentState.platformTitle;

    const requestedActive = typeof body?.activeChannelId === 'string' ? body.activeChannelId : '';
    const activeChannelId = channels.some((c) => c.id === requestedActive)
      ? requestedActive
      : channels[0].id;

    currentState = {
      platformTitle,
      activeChannelId,
      channels,
      replays,
      updatedAt: new Date().toISOString(),
    };

    adminEditPauseUntil = Date.now() + 20000;
    if (sheetsConfig.spreadsheetId) {
      sheetsConfig = {
        ...sheetsConfig,
        pendingAdminPush: true,
      };
      saveSheetsConfig(sheetsConfig);
    }

    saveStreams(currentState);
    broadcastState(currentState);
    res.json(currentState);
  });

  app.put('/api/admin/announcements', requireAdmin, (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawList = Array.isArray(body.announcements) ? body.announcements : [];
    const sanitized = rawList
      .slice(0, 50)
      .map((item, idx) => sanitizeAnnouncement(item, idx))
      .filter((item): item is AnnouncementItem => item !== null);

    announcementsStore = {
      announcements: sanitized,
      updatedAt: new Date().toISOString(),
    };
    saveAnnouncements(announcementsStore);
    broadcastSseEvent('announcements', announcementsStore);
    res.json(announcementsStore);
  });

  app.put('/api/admin/voting', requireAdmin, (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawList = Array.isArray(body.housemates) ? body.housemates : votingStore.housemates;
    const sanitized = rawList
      .slice(0, 100)
      .map((item, idx) => sanitizeHousemate(item, idx))
      .filter((item): item is HousemateCandidate => item !== null);

    const nextLimit =
      typeof body.dailyVoteLimit === 'number' && body.dailyVoteLimit >= 1 && body.dailyVoteLimit <= 100
        ? Math.floor(body.dailyVoteLimit)
        : votingStore.dailyVoteLimit;

    votingStore = {
      ...votingStore,
      dailyVoteLimit: nextLimit,
      housemates: sanitized,
      updatedAt: new Date().toISOString(),
    };
    saveVoting(votingStore);
    const updatedVoting = buildPublicVotingState();
    broadcastSseEvent('voting', updatedVoting);
    res.json(updatedVoting);
  });

  app.post('/api/admin/voting/reset-tallies', requireAdmin, (_req, res) => {
    const now = new Date().toISOString();
    votingStore = {
      ...votingStore,
      housemates: votingStore.housemates.map((hm) => ({
        ...hm,
        votes: 0,
        updatedAt: now,
      })),
      dailyUsage: {},
      updatedAt: now,
    };
    saveVoting(votingStore);
    const updatedVoting = buildPublicVotingState();
    broadcastSseEvent('voting', updatedVoting);
    res.json(updatedVoting);
  });

  app.post('/api/admin/editing-heartbeat', requireAdmin, (_req, res) => {
    adminEditPauseUntil = Date.now() + 25000;
    res.json({ ok: true });
  });

  app.get('/api/admin/sheets/config', requireAdmin, (_req, res) => {
    res.json(sheetsConfig);
  });

  app.put('/api/admin/sheets/config', requireAdmin, async (req, res) => {
    const body = req.body as Partial<SheetsSyncConfig>;
    const rawIdOrUrl =
      typeof body?.spreadsheetId === 'string'
        ? body.spreadsheetId
        : typeof body?.spreadsheetUrl === 'string'
          ? body.spreadsheetUrl
          : sheetsConfig.spreadsheetId;
    const resolvedId = rawIdOrUrl ? extractSpreadsheetId(rawIdOrUrl) : '';
    const prevId = sheetsConfig.spreadsheetId;

    sheetsConfig = {
      spreadsheetId: resolvedId,
      spreadsheetUrl:
        typeof body?.spreadsheetUrl === 'string' && body.spreadsheetUrl.trim()
          ? body.spreadsheetUrl.trim().slice(0, 500)
          : resolvedId
            ? `https://docs.google.com/spreadsheets/d/${resolvedId}/edit`
            : '',
      spreadsheetTitle:
        typeof body?.spreadsheetTitle === 'string'
          ? body.spreadsheetTitle.trim().slice(0, 140)
          : sheetsConfig.spreadsheetTitle,
      autoPullEnabled:
        typeof body?.autoPullEnabled === 'boolean'
          ? body.autoPullEnabled
          : sheetsConfig.autoPullEnabled,
      autoPushEnabled:
        typeof body?.autoPushEnabled === 'boolean'
          ? body.autoPushEnabled
          : sheetsConfig.autoPushEnabled,
      pendingAdminPush:
        body?.lastSyncDirection === 'push' || body?.lastSyncDirection === 'pull'
          ? false
          : typeof body?.pendingAdminPush === 'boolean'
            ? body.pendingAdminPush
            : sheetsConfig.pendingAdminPush,
      lastKnownSheetFingerprint:
        resolvedId !== prevId ? '' : sheetsConfig.lastKnownSheetFingerprint || lastKnownSheetFingerprint,
      lastSyncedAt:
        typeof body?.lastSyncedAt === 'string'
          ? body.lastSyncedAt
          : sheetsConfig.lastSyncedAt,
      lastSyncDirection:
        body?.lastSyncDirection === 'push' ||
        body?.lastSyncDirection === 'pull' ||
        body?.lastSyncDirection === 'auto-pull' ||
        body?.lastSyncDirection === ''
          ? body.lastSyncDirection
          : sheetsConfig.lastSyncDirection,
      lastSyncMessage:
        typeof body?.lastSyncMessage === 'string'
          ? body.lastSyncMessage.slice(0, 240)
          : sheetsConfig.lastSyncMessage,
      publicAccessOk: resolvedId ? sheetsConfig.publicAccessOk : null,
    };

    if (resolvedId !== prevId) {
      lastKnownSheetFingerprint = '';
    }

    if (body?.lastSyncDirection === 'push' || body?.lastSyncDirection === 'pull') {
      sheetsConfig = {
        ...sheetsConfig,
        pendingAdminPush: false,
      };
    }

    if (body?.lastSyncDirection === 'push') {
      lastKnownSheetFingerprint = computeStateFingerprint(currentState);
      sheetsConfig.lastKnownSheetFingerprint = lastKnownSheetFingerprint;
      adminEditPauseUntil = Date.now() + 20000;
    }

    saveSheetsConfig(sheetsConfig);

    if (
      sheetsConfig.spreadsheetId &&
      sheetsConfig.autoPullEnabled &&
      body?.lastSyncDirection !== 'push'
    ) {
      await pullPublicGoogleSheet(sheetsConfig.spreadsheetId);
    }

    res.json(sheetsConfig);
  });

  app.post('/api/admin/sheets/pull-public', requireAdmin, async (_req, res) => {
    if (!sheetsConfig.spreadsheetId) {
      res.status(400).json({ error: 'No Google Spreadsheet is linked yet.' });
      return;
    }
    const result = await pullPublicGoogleSheet(sheetsConfig.spreadsheetId, { force: true });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Could not read public Google Sheet.' });
      return;
    }
    res.json({
      changed: result.changed,
      state: currentState,
      announcements: announcementsStore.announcements,
      voting: buildPublicVotingState(),
      config: sheetsConfig,
    });
  });

  app.put('/api/admin/passcode', requireAdmin, (req, res) => {
    const currentPasscode =
      typeof req.body?.currentPasscode === 'string' ? req.body.currentPasscode : '';
    const newPasscode = typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';

    if (newPasscode.length < 4 || newPasscode.length > 64) {
      res.status(400).json({ error: 'New passcode must be between 4 and 64 characters.' });
      return;
    }

    const attemptHash = hashPasscode(currentPasscode, adminStore.salt);
    const attemptBuf = Buffer.from(attemptHash, 'hex');
    const storedBuf = Buffer.from(adminStore.passcodeHash, 'hex');
    if (
      attemptBuf.length !== storedBuf.length ||
      !crypto.timingSafeEqual(attemptBuf, storedBuf)
    ) {
      res.status(401).json({ error: 'Current passcode is incorrect.' });
      return;
    }

    const nextSalt = crypto.randomBytes(16).toString('hex');
    adminStore = {
      passcodeHash: hashPasscode(newPasscode, nextSalt),
      salt: nextSalt,
      isDefaultPasscode: false,
      sessionSecret: adminStore.sessionSecret,
    };
    fs.writeFileSync(ADMIN_FILE, JSON.stringify(adminStore, null, 2), 'utf-8');
    res.json({ ok: true, isDefaultPasscode: false });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Sweep stale live viewer sessions every 8 seconds and broadcast deltas
  setInterval(() => {
    const cutoff = Date.now() - 25000;
    let removed = false;
    for (const [sessId, info] of activeViewerSessions.entries()) {
      if (info.lastSeen < cutoff) {
        activeViewerSessions.delete(sessId);
        removed = true;
      }
    }
    if (removed) {
      broadcastViewers();
    }
  }, 8000);

  // 24/7 Background Google Sheets Auto-Pull (for public/view-shared sheets)
  setInterval(() => {
    if (sheetsConfig.spreadsheetId && sheetsConfig.autoPullEnabled) {
      void pullPublicGoogleSheet(sheetsConfig.spreadsheetId);
    }
  }, 10000);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CAPPYCINNO STREAM server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
