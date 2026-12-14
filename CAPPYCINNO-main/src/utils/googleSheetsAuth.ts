import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  AnnouncementItem,
  HousemateCandidate,
  PlatformState,
  StreamChannel,
} from '../types/stream.ts';
import {
  extrasToSheetTabs,
  parseSheetAnnouncements,
  parseSheetHousemates,
  platformStateToSheetTabs,
  SHEET_TABS,
  sheetTabsToPlatformState,
  type SheetSyncExtras,
  type SheetTabValues,
} from './sheetsSchema.ts';

export const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'] as const;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
SCOPES.forEach((scope) => provider.addScope(scope));

// In-memory cache ONLY (never stored in localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export function initGoogleSheetsAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function googleSheetsSignIn(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Sheets access token.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleSheetsAccessToken(): string | null {
  return cachedAccessToken;
}

export async function googleSheetsSignOut(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

interface SpreadsheetMeta {
  spreadsheetId: string;
  spreadsheetUrl?: string;
  properties?: { title?: string };
  sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
}

const ALL_TAB_NAMES = [
  SHEET_TABS.LIVESTREAMS,
  SHEET_TABS.STREAM_LINKS,
  SHEET_TABS.PRIMETIME_REPLAYS,
  SHEET_TABS.EXTRA_REPLAYS,
  SHEET_TABS.SETTINGS,
  SHEET_TABS.ANNOUNCEMENTS,
  SHEET_TABS.LIVE_VIEWERS,
  SHEET_TABS.HOUSEMATE_VOTES,
] as const;

const EXTRA_TAB_NAMES = [
  SHEET_TABS.ANNOUNCEMENTS,
  SHEET_TABS.LIVE_VIEWERS,
  SHEET_TABS.HOUSEMATE_VOTES,
] as const;

async function sheetsFetch<T>(
  url: string,
  accessToken: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & {
    error?: { message?: string; code?: number };
  };
  if (!res.ok) {
    if (res.status === 401) {
      cachedAccessToken = null;
    }
    throw new Error(data?.error?.message || `Google Sheets error (${res.status})`);
  }
  return data;
}

export async function fetchSpreadsheetMeta(
  spreadsheetId: string,
  accessToken: string
): Promise<SpreadsheetMeta> {
  return sheetsFetch<SpreadsheetMeta>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title)`,
    accessToken
  );
}

async function ensureTabsExist(
  spreadsheetId: string,
  accessToken: string,
  tabList: readonly string[] = ALL_TAB_NAMES
): Promise<SpreadsheetMeta> {
  const meta = await fetchSpreadsheetMeta(spreadsheetId, accessToken);
  const existingTitles = new Set(
    (meta.sheets || []).map((s) => s.properties?.title).filter((t): t is string => Boolean(t))
  );

  const missingTabs = tabList.filter((name) => !existingTitles.has(name));
  if (missingTabs.length > 0) {
    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: missingTabs.map((title) => ({
            addSheet: {
              properties: {
                title,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          })),
        }),
      }
    );
    return fetchSpreadsheetMeta(spreadsheetId, accessToken);
  }
  return meta;
}

async function styleHeaderRows(
  spreadsheetId: string,
  meta: SpreadsheetMeta,
  tabList: readonly string[],
  accessToken: string
): Promise<void> {
  const sheetIdByTitle = new Map<string, number>();
  (meta.sheets || []).forEach((s) => {
    if (s.properties?.title && typeof s.properties.sheetId === 'number') {
      sheetIdByTitle.set(s.properties.title, s.properties.sheetId);
    }
  });

  const formatRequests = tabList
    .map((name) => {
      const sheetId = sheetIdByTitle.get(name);
      if (sheetId === undefined) return null;
      return [
        {
          updateSheetProperties: {
            properties: {
              sheetId,
              gridProperties: { frozenRowCount: 1 },
            },
            fields: 'gridProperties.frozenRowCount',
          },
        },
        {
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: 0,
              endRowIndex: 1,
            },
            cell: {
              userEnteredFormat: {
                backgroundColor: { red: 0.42, green: 0.25, blue: 0.14 },
                textFormat: {
                  foregroundColor: { red: 1, green: 0.99, blue: 0.98 },
                  bold: true,
                },
              },
            },
            fields: 'userEnteredFormat(backgroundColor,textFormat)',
          },
        },
      ];
    })
    .flat()
    .filter(Boolean);

  if (formatRequests.length > 0) {
    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({ requests: formatRequests }),
      }
    ).catch(() => undefined);
  }
}

export async function pushStateToSpreadsheet(
  spreadsheetId: string,
  state: PlatformState,
  accessToken: string,
  extras?: SheetSyncExtras
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string }> {
  const meta = await ensureTabsExist(spreadsheetId, accessToken, ALL_TAB_NAMES);
  const tabValues = platformStateToSheetTabs(state, extras);

  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: ALL_TAB_NAMES.map((name) => `${name}!A1:Z5000`),
      }),
    }
  );

  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: ALL_TAB_NAMES.map((name) => ({
          range: `${name}!A1`,
          majorDimension: 'ROWS',
          values: tabValues[name],
        })),
      }),
    }
  );

  await styleHeaderRows(spreadsheetId, meta, ALL_TAB_NAMES, accessToken);

  return {
    spreadsheetId: meta.spreadsheetId,
    spreadsheetUrl:
      meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`,
    title: meta.properties?.title || 'CAPPYCINNO STREAM Database',
  };
}

export async function pushLiveExtrasToSpreadsheet(
  spreadsheetId: string,
  channels: StreamChannel[],
  extras: SheetSyncExtras,
  accessToken: string
): Promise<void> {
  const meta = await ensureTabsExist(spreadsheetId, accessToken, EXTRA_TAB_NAMES);
  const extraTabs = extrasToSheetTabs(channels, extras);

  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: EXTRA_TAB_NAMES.map((name) => `${name}!A1:Z2000`),
      }),
    }
  );

  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: EXTRA_TAB_NAMES.map((name) => ({
          range: `${name}!A1`,
          majorDimension: 'ROWS',
          values: extraTabs[name],
        })),
      }),
    }
  );

  await styleHeaderRows(spreadsheetId, meta, EXTRA_TAB_NAMES, accessToken);
}

export async function createDatabaseSpreadsheet(
  state: PlatformState,
  accessToken: string,
  customTitle?: string,
  extras?: SheetSyncExtras
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string }> {
  const title = customTitle?.trim() || `${state.platformTitle || 'CAPPYCINNO STREAM'} Database`;
  const created = await sheetsFetch<SpreadsheetMeta>(
    'https://sheets.googleapis.com/v4/spreadsheets',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        properties: { title },
        sheets: ALL_TAB_NAMES.map((name) => ({
          properties: {
            title: name,
            gridProperties: { frozenRowCount: 1 },
          },
        })),
      }),
    }
  );

  return pushStateToSpreadsheet(created.spreadsheetId, state, accessToken, extras);
}

export async function pullStateFromSpreadsheet(
  spreadsheetId: string,
  fallbackState: PlatformState,
  accessToken: string,
  options?: { preserveReplaysIfEmpty?: boolean }
): Promise<{
  nextState: PlatformState;
  announcements: AnnouncementItem[] | null;
  housemates: HousemateCandidate[] | null;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
}> {
  const meta = await fetchSpreadsheetMeta(spreadsheetId, accessToken);
  const existingTitles = new Set(
    (meta.sheets || []).map((s) => s.properties?.title).filter((t): t is string => Boolean(t))
  );

  const tabsToRead = ALL_TAB_NAMES.filter((t) => existingTitles.has(t));
  if (tabsToRead.length === 0) {
    throw new Error(
      'Spreadsheet does not contain Livestreams, StreamLinks, PrimetimeReplays, or ExtraReplays tabs yet. Push App → Sheet first.'
    );
  }

  const params = new URLSearchParams();
  tabsToRead.forEach((t) => params.append('ranges', `${t}!A1:Z5000`));

  const batchData = await sheetsFetch<{
    valueRanges?: Array<{ range?: string; values?: string[][] }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`,
    accessToken
  );

  const parsedTabs: Partial<SheetTabValues> = {};
  (batchData.valueRanges || []).forEach((vr, idx) => {
    const tabName = tabsToRead[idx];
    if (tabName) {
      parsedTabs[tabName] = vr.values || [];
    }
  });

  const nextState = sheetTabsToPlatformState(parsedTabs, fallbackState, options);
  const announcements = parseSheetAnnouncements(parsedTabs[SHEET_TABS.ANNOUNCEMENTS]);
  const housemates = parseSheetHousemates(parsedTabs[SHEET_TABS.HOUSEMATE_VOTES]);

  return {
    nextState,
    announcements,
    housemates,
    spreadsheetTitle: meta.properties?.title || 'Google Sheets Database',
    spreadsheetUrl:
      meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`,
  };
}
