import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  LogOut,
  Plus,
  RefreshCw,
  ShieldAlert,
  Unlink,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AnnouncementItem,
  HousemateCandidate,
  PlatformState,
  VotingState,
} from '../types/stream.ts';
import {
  createDatabaseSpreadsheet,
  pullStateFromSpreadsheet,
  pushStateToSpreadsheet,
} from '../utils/googleSheetsAuth.ts';
import {
  computeStateFingerprint,
  extractSpreadsheetId,
  SHEET_TABS,
  type SheetSyncExtras,
  type SheetsSyncConfig,
} from '../utils/sheetsSchema.ts';

interface GoogleSheetsSyncPanelProps {
  state: PlatformState;
  extras?: SheetSyncExtras;
  adminToken: string;
  sheetsConfig: SheetsSyncConfig;
  googleUser: User | null;
  googleToken: string | null;
  isSigningInGoogle: boolean;
  googleAuthError?: string;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onSaveSheetsConfig: (patch: Partial<SheetsSyncConfig>) => Promise<SheetsSyncConfig | null>;
  onApplyPulledState: (nextState: PlatformState) => Promise<void>;
  onApplyPulledExtras?: (payload: {
    announcements?: AnnouncementItem[] | null;
    housemates?: HousemateCandidate[] | null;
    voting?: VotingState;
  }) => Promise<void>;
  onSheetSynced?: (fingerprint: string) => void;
}

type PendingConfirmAction =
  | { type: 'create'; title: string }
  | { type: 'push'; spreadsheetId: string; spreadsheetTitle: string }
  | { type: 'enable-auto-push'; spreadsheetId: string; spreadsheetTitle: string }
  | null;

export const GoogleSheetsSyncPanel: React.FC<GoogleSheetsSyncPanelProps> = ({
  state,
  extras,
  adminToken,
  sheetsConfig,
  googleUser,
  googleToken,
  isSigningInGoogle,
  googleAuthError = '',
  onGoogleSignIn,
  onGoogleSignOut,
  onSaveSheetsConfig,
  onApplyPulledState,
  onApplyPulledExtras,
  onSheetSynced,
}) => {
  const [linkInput, setLinkInput] = useState<string>(sheetsConfig.spreadsheetUrl || '');
  const [newSheetTitle, setNewSheetTitle] = useState<string>(
    `${state.platformTitle || 'CAPPYCINNO STREAM'} Database`
  );
  const [busyAction, setBusyAction] = useState<'create' | 'push' | 'pull' | 'link' | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction>(null);

  React.useEffect(() => {
    setLinkInput(sheetsConfig.spreadsheetUrl || '');
  }, [sheetsConfig.spreadsheetUrl]);

  const totalLinks = state.channels.reduce((acc, ch) => acc + ch.sources.length, 0);
  const primetimeCount = (state.replays || []).filter((r) => r.category === 'primetime').length;
  const extraCount = (state.replays || []).filter((r) => r.category === 'extra').length;

  const handleConfirmProceed = async () => {
    const action = confirmAction;
    if (!action || !googleToken) return;
    setConfirmAction(null);
    setErrorMsg('');
    setStatusMsg('');

    if (action.type === 'create') {
      setBusyAction('create');
      try {
        const created = await createDatabaseSpreadsheet(state, googleToken, action.title, extras);
        const now = new Date().toISOString();
        setLinkInput(created.spreadsheetUrl);
        await onSaveSheetsConfig({
          spreadsheetId: created.spreadsheetId,
          spreadsheetUrl: created.spreadsheetUrl,
          spreadsheetTitle: created.title,
          autoPullEnabled: true,
          autoPushEnabled: true,
          lastSyncedAt: now,
          lastSyncDirection: 'push',
          lastSyncMessage: 'Created spreadsheet database & enabled 2-way auto-sync',
        });
        onSheetSynced?.(computeStateFingerprint(state));
        setStatusMsg(`Created "${created.title}" with all 8 tabs and enabled 2-way Auto-Pull + Auto-Push.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to create spreadsheet.');
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (action.type === 'push') {
      setBusyAction('push');
      try {
        const pushed = await pushStateToSpreadsheet(action.spreadsheetId, state, googleToken, extras);
        const now = new Date().toISOString();
        await onSaveSheetsConfig({
          spreadsheetId: pushed.spreadsheetId,
          spreadsheetUrl: pushed.spreadsheetUrl,
          spreadsheetTitle: pushed.title,
          autoPullEnabled: true,
          autoPushEnabled: true,
          lastSyncedAt: now,
          lastSyncDirection: 'push',
          lastSyncMessage: 'Pushed App → Google Sheets (2-way auto-sync active)',
        });
        onSheetSynced?.(computeStateFingerprint(state));
        setStatusMsg(`Synced all channels, links, replays, announcements, live viewers & votes to "${pushed.title}".`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to sync to Google Sheets.');
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (action.type === 'enable-auto-push') {
      await onSaveSheetsConfig({ autoPushEnabled: true });
      setStatusMsg('Auto-Push enabled: Admin Studio changes will mirror to your Google Sheet.');
    }
  };

  const handleLinkExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    const id = extractSpreadsheetId(linkInput);
    if (!id) {
      setErrorMsg('Paste a valid Google Sheets URL (docs.google.com/spreadsheets/d/...) or Spreadsheet ID.');
      return;
    }

    setBusyAction('link');
    try {
      const saved = await onSaveSheetsConfig({
        spreadsheetId: id,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`,
        spreadsheetTitle: sheetsConfig.spreadsheetTitle || 'Linked Google Sheet',
      });
      if (saved) {
        setLinkInput(saved.spreadsheetUrl);
        setStatusMsg(
          'Spreadsheet linked! Use "Pull Sheet → App" to load rows from it, or "Push App → Sheet" to populate its tabs.'
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to link spreadsheet.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePullNow = async () => {
    if (!sheetsConfig.spreadsheetId) return;
    setErrorMsg('');
    setStatusMsg('');
    setBusyAction('pull');
    try {
      if (googleToken) {
        const { nextState, announcements, housemates, spreadsheetTitle, spreadsheetUrl } =
          await pullStateFromSpreadsheet(sheetsConfig.spreadsheetId, state, googleToken);
        const fp = computeStateFingerprint(nextState);
        onSheetSynced?.(fp);
        const changed = fp !== computeStateFingerprint(state);
        if (changed) {
          await onApplyPulledState(nextState);
        }
        if (onApplyPulledExtras && (announcements || housemates)) {
          await onApplyPulledExtras({ announcements, housemates });
        }
        await onSaveSheetsConfig({
          spreadsheetTitle,
          spreadsheetUrl,
          lastSyncedAt: new Date().toISOString(),
          lastSyncDirection: 'pull',
          lastSyncMessage: changed
            ? 'Pulled updated rows from Google Sheet to all viewers'
            : 'Checked Google Sheet — already up to date',
        });
        setStatusMsg(
          changed
            ? `Pulled updates from "${spreadsheetTitle}" and synced live to all connected viewers.`
            : `"${spreadsheetTitle}" is already in sync with the app.`
        );
      } else {
        const res = await fetch('/api/admin/sheets/pull-public', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        const data = (await res.json()) as {
          changed?: boolean;
          state?: PlatformState;
          announcements?: AnnouncementItem[];
          voting?: VotingState;
          config?: SheetsSyncConfig;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Could not pull from spreadsheet.');
        }
        if (data.state) {
          onSheetSynced?.(computeStateFingerprint(data.state));
          await onApplyPulledState(data.state);
        }
        if (onApplyPulledExtras && (data.announcements || data.voting)) {
          await onApplyPulledExtras({
            announcements: data.announcements,
            voting: data.voting,
          });
        }
        setStatusMsg(
          data.changed
            ? 'Pulled updates from public Google Sheet and broadcast live to all viewers.'
            : 'Checked Google Sheet — already up to date.'
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to pull from Google Sheet.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="mt-6 space-y-6">
      {/* Top Google Account Connection Banner */}
      <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="h-11 w-11 rounded-xl bg-[#EFE7DA] border border-[#D9CBB9] flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-5 h-5 text-[#6B3F23]" />
          </div>
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-[#2C1A10]">
              Google Sheets Mini-Database &amp; Live Sync
            </h2>
            <p className="text-xs sm:text-sm text-[#6F5341] mt-0.5 max-w-2xl">
              Store all Livestreams, Stream Links, Primetime Replays, and Extra Replays in Google
              Sheets. Any edits in the spreadsheet sync live to all viewers across PC, tablet, and
              mobile.
            </p>
          </div>
        </div>

        <div className="shrink-0 flex items-center gap-3">
          {googleToken && googleUser ? (
            <div className="flex items-center gap-2.5">
              <div className="text-right">
                <div className="text-xs font-semibold text-[#2C1A10]">
                  {googleUser.displayName || 'Google Connected'}
                </div>
                <div className="text-[11px] text-[#6F5341]">{googleUser.email}</div>
              </div>
              <button
                type="button"
                onClick={() => void onGoogleSignOut()}
                className="min-h-[40px] px-3 py-2 rounded-xl border border-[#D9CBB9] bg-[#EFE7DA] hover:bg-[#E4D7C5] text-xs font-medium text-[#2C1A10] flex items-center gap-1.5 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Disconnect</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void onGoogleSignIn()}
              disabled={isSigningInGoogle}
              className="gsi-material-button inline-flex items-center justify-center gap-2.5 h-[42px] px-4 rounded-md border border-[#747775] bg-white hover:bg-[#F8FAFD] active:bg-[#EDF2FA] text-[#1F1F1F] text-sm font-medium shadow-xs transition-colors disabled:opacity-60"
            >
              <div className="w-[18px] h-[18px] shrink-0">
                <svg
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  style={{ display: 'block' }}
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                  <path fill="none" d="M0 0h48v48H0z" />
                </svg>
              </div>
              <span>{isSigningInGoogle ? 'Connecting...' : 'Sign in with Google'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {(statusMsg || errorMsg || googleAuthError) && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
            errorMsg || googleAuthError
              ? 'bg-[#C23B2B]/10 border-[#C23B2B]/30 text-[#9B291C]'
              : 'bg-[#2E6F40]/10 border-[#2E6F40]/30 text-[#225430]'
          }`}
        >
          {errorMsg || googleAuthError ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <Check className="w-4 h-4 shrink-0" />
          )}
          <span>{errorMsg || googleAuthError || statusMsg}</span>
        </div>
      )}

      {/* Quick Action Banner when Spreadsheet is Linked but Not Yet Populated */}
      {sheetsConfig.spreadsheetId && !sheetsConfig.lastSyncedAt && (
        <div className="rounded-2xl border border-[#6B3F23]/35 bg-[#EFE7DA] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-sm font-bold text-[#2C1A10]">
              Linked Sheet Ready: "{sheetsConfig.spreadsheetTitle || 'cappystream'}"
            </div>
            <p className="text-xs text-[#4E3628] leading-relaxed">
              {!googleToken
                ? 'Step 1: Click "Sign in with Google" above. Step 2: Click "Push App → Sheet" to fill it with all your Livestreams, Links, Replays, Announcements, Live Viewers & Votes.'
                : 'Google connected! Click "Push App → Sheet" to populate all 8 tabs into your spreadsheet now.'}
            </p>
          </div>
          {googleToken ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                setConfirmAction({
                  type: 'push',
                  spreadsheetId: sheetsConfig.spreadsheetId,
                  spreadsheetTitle: sheetsConfig.spreadsheetTitle || sheetsConfig.spreadsheetId,
                })
              }
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] flex items-center gap-2 shrink-0 transition-colors"
            >
              <ArrowUpFromLine className="w-4 h-4" />
              <span>Push App → Sheet Now</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isSigningInGoogle}
              onClick={() => void onGoogleSignIn()}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] shrink-0 transition-colors"
            >
              {isSigningInGoogle ? 'Connecting...' : 'Step 1: Sign in with Google'}
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Create or Link Spreadsheet */}
        <div className="lg:col-span-6 space-y-6">
          {/* Option 1: Create New Spreadsheet DB */}
          <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-[#2C1A10]">
                1. Create New Spreadsheet Database
              </h3>
              <span className="text-[11px] font-mono text-[#6F5341]">8 structured tabs</span>
            </div>
            <p className="text-xs text-[#6F5341] leading-relaxed">
              Automatically creates a Google Sheet containing{' '}
              <strong className="text-[#2C1A10]">
                {state.channels.length} Livestreams, {totalLinks} Stream Links, {primetimeCount}{' '}
                Primetime Replays, and {extraCount} Extra Replays
              </strong>
              .
            </p>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={newSheetTitle}
                onChange={(e) => setNewSheetTitle(e.target.value)}
                placeholder="CAPPYCINNO STREAM Database"
                className="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-sm text-[#2C1A10] focus:outline-none focus:border-[#6B3F23]"
              />
              <button
                type="button"
                disabled={!googleToken || busyAction !== null}
                onClick={() =>
                  setConfirmAction({
                    type: 'create',
                    title: newSheetTitle.trim() || `${state.platformTitle} Database`,
                  })
                }
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] disabled:opacity-45 text-xs font-semibold text-[#FFFDF9] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {busyAction === 'create' ? 'Creating...' : 'Create & Export to Sheet'}
                </span>
              </button>
            </div>
            {!googleToken && (
              <p className="text-[11px] text-[#8C6D58]">
                Sign in with Google above to create or write to a spreadsheet.
              </p>
            )}
          </div>

          {/* Option 2: Link Existing Spreadsheet */}
          <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-[#6B3F23]" />
              <h3 className="font-display text-base font-semibold text-[#2C1A10]">
                2. Link Existing Google Spreadsheet
              </h3>
            </div>

            <form onSubmit={handleLinkExisting} className="space-y-3">
              <input
                type="text"
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F6F1E9] border border-[#D9CBB9] text-xs font-mono text-[#2C1A10] placeholder:text-[#9A7E6B] focus:outline-none focus:border-[#6B3F23]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="submit"
                  disabled={busyAction !== null || !linkInput.trim()}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#EFE7DA] hover:bg-[#E4D7C5] border border-[#D9CBB9] disabled:opacity-45 text-xs font-semibold text-[#2C1A10] transition-colors"
                >
                  {busyAction === 'link' ? 'Linking...' : 'Save Linked Spreadsheet'}
                </button>

                {sheetsConfig.spreadsheetId && (
                  <button
                    type="button"
                    onClick={() => {
                      setLinkInput('');
                      void onSaveSheetsConfig({
                        spreadsheetId: '',
                        spreadsheetUrl: '',
                        spreadsheetTitle: '',
                        autoPushEnabled: false,
                        publicAccessOk: null,
                      });
                    }}
                    className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-medium text-[#C23B2B] hover:bg-[#C23B2B]/10 flex items-center gap-1.5 transition-colors"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>Unlink</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>

        {/* Right Column: Live Sync Status, Actions & Sheet Structure */}
        <div className="lg:col-span-6 space-y-6">
          <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#2C1A10]">
                  Sync Controls &amp; Auto-Realtime
                </h3>
                <p className="text-xs text-[#6F5341] mt-0.5">
                  {sheetsConfig.spreadsheetId
                    ? `Linked: ${sheetsConfig.spreadsheetTitle || sheetsConfig.spreadsheetId}`
                    : 'No spreadsheet linked yet'}
                </p>
              </div>

              {sheetsConfig.spreadsheetUrl && (
                <a
                  href={sheetsConfig.spreadsheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#EFE7DA] hover:bg-[#E4D7C5] border border-[#D9CBB9] text-xs font-semibold text-[#2C1A10] inline-flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <span>Open Sheet</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>

            {/* Manual Pull / Push Buttons */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={!sheetsConfig.spreadsheetId || busyAction !== null}
                onClick={() => void handlePullNow()}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] disabled:opacity-45 text-xs font-semibold text-[#FFFDF9] flex items-center justify-center gap-2 transition-colors"
              >
                <ArrowDownToLine className="w-4 h-4" />
                <span>{busyAction === 'pull' ? 'Pulling...' : 'Pull Sheet → App Now'}</span>
              </button>

              <button
                type="button"
                disabled={!sheetsConfig.spreadsheetId || !googleToken || busyAction !== null}
                onClick={() =>
                  setConfirmAction({
                    type: 'push',
                    spreadsheetId: sheetsConfig.spreadsheetId,
                    spreadsheetTitle:
                      sheetsConfig.spreadsheetTitle || sheetsConfig.spreadsheetId,
                  })
                }
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#EFE7DA] hover:bg-[#E4D7C5] border border-[#D9CBB9] disabled:opacity-45 text-xs font-semibold text-[#2C1A10] flex items-center justify-center gap-2 transition-colors"
              >
                <ArrowUpFromLine className="w-4 h-4 text-[#6B3F23]" />
                <span>{busyAction === 'push' ? 'Pushing...' : 'Push App → Sheet'}</span>
              </button>
            </div>

            {/* Auto-Sync Toggles */}
            <div className="space-y-3 pt-2 border-t border-[#E8DDD0]">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-[#2C1A10] flex items-center gap-1.5">
                    <RefreshCw className="w-3.5 h-3.5 text-[#6B3F23]" />
                    <span>Auto-Pull Sheet Updates to All Viewers (Realtime)</span>
                  </div>
                  <p className="text-xs text-[#6F5341] mt-0.5">
                    Polls Google Sheets automatically and broadcasts edits to all open web/mobile
                    viewers immediately.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={sheetsConfig.autoPullEnabled}
                  onClick={() =>
                    void onSaveSheetsConfig({ autoPullEnabled: !sheetsConfig.autoPullEnabled })
                  }
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    sheetsConfig.autoPullEnabled ? 'bg-[#6B3F23]' : 'bg-[#D9CBB9]'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform ${
                      sheetsConfig.autoPullEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 pt-2 border-t border-[#F0E7DA]">
                <div>
                  <div className="text-sm font-medium text-[#2C1A10]">
                    Auto-Push Admin Edits → Spreadsheet
                  </div>
                  <p className="text-xs text-[#6F5341] mt-0.5">
                    Whenever you edit streams or replays in Admin Studio, mirror changes back to
                    the spreadsheet.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={sheetsConfig.autoPushEnabled}
                  disabled={!sheetsConfig.spreadsheetId || !googleToken}
                  onClick={() => {
                    if (sheetsConfig.autoPushEnabled) {
                      void onSaveSheetsConfig({ autoPushEnabled: false });
                    } else {
                      setConfirmAction({
                        type: 'enable-auto-push',
                        spreadsheetId: sheetsConfig.spreadsheetId,
                        spreadsheetTitle:
                          sheetsConfig.spreadsheetTitle || sheetsConfig.spreadsheetId,
                      });
                    }
                  }}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors disabled:opacity-45 ${
                    sheetsConfig.autoPushEnabled ? 'bg-[#6B3F23]' : 'bg-[#D9CBB9]'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform ${
                      sheetsConfig.autoPushEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Background Server Access Notice */}
            {sheetsConfig.spreadsheetId && (
              <div className="rounded-xl border border-[#E6DACB] bg-[#F7F0E6] p-3.5 text-xs text-[#4E3628] space-y-1.5">
                <div className="font-semibold text-[#2C1A10]">
                  24/7 Background Auto-Pull Tip (Even When Admin Is Closed)
                </div>
                <p className="leading-relaxed">
                  In Google Sheets, click <strong>Share → General access → Anyone with the link (Viewer)</strong>{' '}
                  so the server can pull spreadsheet edits every 10 seconds for all users even after
                  you close Admin Studio.
                </p>
                {sheetsConfig.publicAccessOk === true && (
                  <p className="text-[#225430] font-semibold">
                    Public viewer access verified — 24/7 server auto-pull active.
                  </p>
                )}
                {sheetsConfig.publicAccessOk === false && (
                  <p className="text-[#9B5B1C] font-medium">
                    Sheet is currently private — auto-pull runs while you are signed in to Google
                    here.
                  </p>
                )}
                {sheetsConfig.lastSyncedAt && (
                  <p className="text-[11px] text-[#6F5341] font-mono pt-1">
                    Last sync: {new Date(sheetsConfig.lastSyncedAt).toLocaleString()} (
                    {sheetsConfig.lastSyncMessage || sheetsConfig.lastSyncDirection})
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Sheet Tabs Reference Card */}
          <div className="rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-5 text-xs text-[#4E3628] space-y-2">
            <div className="font-display text-sm font-semibold text-[#2C1A10]">
              Spreadsheet Database Tabs Layout
            </div>
            <ul className="space-y-1.5">
              <li>
                <span className="font-mono font-semibold text-[#6B3F23]">{SHEET_TABS.LIVESTREAMS}</span>
                {' — '}id, title, status (live/standby/offline), liveLock, categoryTag, subtitle,
                thumbnailUrl, standbyMessage, defaultSourceId, isHero
              </li>
              <li>
                <span className="font-mono font-semibold text-[#6B3F23]">{SHEET_TABS.STREAM_LINKS}</span>
                {' — '}channelId, channelTitle, sourceId, label, rawUrl, platform, qualityLabel,
                enabled, notes, isDefault
              </li>
              <li>
                <span className="font-mono font-semibold text-[#6B3F23]">{SHEET_TABS.PRIMETIME_REPLAYS}</span>
                {' — '}id, title, episodeLabel, durationLabel, rawUrl, platform, thumbnailUrl,
                description, enabled
              </li>
              <li>
                <span className="font-mono font-semibold text-[#6B3F23]">{SHEET_TABS.EXTRA_REPLAYS}</span>
                {' — '}id, title, episodeLabel, durationLabel, rawUrl, platform, thumbnailUrl,
                description, enabled
              </li>
              <li>
                <span className="font-mono font-semibold text-[#6B3F23]">{SHEET_TABS.SETTINGS}</span>
                {' — '}platformTitle, activeChannelId, updatedAt
              </li>
              <li>
                <span className="font-mono font-semibold text-[#6B3F23]">{SHEET_TABS.ANNOUNCEMENTS}</span>
                {' — '}id, title, message, type, pinned, enabled, createdAt
              </li>
              <li>
                <span className="font-mono font-semibold text-[#6B3F23]">{SHEET_TABS.LIVE_VIEWERS}</span>
                {' — '}channelId, channelTitle, activeViewers, peakViewers, totalActiveViewers, updatedAt
              </li>
              <li>
                <span className="font-mono font-semibold text-[#6B3F23]">{SHEET_TABS.HOUSEMATE_VOTES}</span>
                {' — '}rank, id, name, votes, imageUrl, tagline, enabled, updatedAt
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* MANDATORY Explicit Confirmation Modal Before Modifying Google Sheets */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sheets-confirm-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#DFD3C3] bg-[#FFFDF9] p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-xl bg-[#EFE7DA] border border-[#D9CBB9] flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5 text-[#6B3F23]" />
              </div>
              <div>
                <h3
                  id="sheets-confirm-title"
                  className="font-display text-base font-bold text-[#2C1A10]"
                >
                  {confirmAction.type === 'create'
                    ? 'Create Google Spreadsheet Database?'
                    : confirmAction.type === 'push'
                      ? 'Overwrite Google Sheet Tabs?'
                      : 'Enable Auto-Push to Google Sheets?'}
                </h3>
                <p className="text-xs text-[#6F5341] mt-1 leading-relaxed">
                  {confirmAction.type === 'create' ? (
                    <>
                      This will create a new Google Spreadsheet named{' '}
                      <strong className="text-[#2C1A10]">"{confirmAction.title}"</strong> in your
                      Google account, turn on 2-way Auto-Pull + Auto-Push, and write:
                    </>
                  ) : confirmAction.type === 'push' ? (
                    <>
                      This will update the 8 database tabs in{' '}
                      <strong className="text-[#2C1A10]">"{confirmAction.spreadsheetTitle}"</strong>{' '}
                      with your current app data and keep 2-way Auto-Pull + Auto-Push active:
                    </>
                  ) : (
                    <>
                      Enabling Auto-Push will automatically update{' '}
                      <strong className="text-[#2C1A10]">"{confirmAction.spreadsheetTitle}"</strong>{' '}
                      whenever you save changes in Admin Studio:
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#F6F1E9] border border-[#E6DACB] p-3 text-xs text-[#4E3628] space-y-1">
              <div>• {SHEET_TABS.LIVESTREAMS}: {state.channels.length} livestream channel(s)</div>
              <div>• {SHEET_TABS.STREAM_LINKS}: {totalLinks} stream link(s)</div>
              <div>• {SHEET_TABS.PRIMETIME_REPLAYS}: {primetimeCount} Primetime replay(s)</div>
              <div>• {SHEET_TABS.EXTRA_REPLAYS}: {extraCount} Extra replay(s)</div>
              <div>• {SHEET_TABS.ANNOUNCEMENTS}: {(extras?.announcements || []).length} announcement(s)</div>
              <div>• {SHEET_TABS.LIVE_VIEWERS}: {extras?.viewers?.totalActiveViewers ?? 0} live watching</div>
              <div>• {SHEET_TABS.HOUSEMATE_VOTES}: {(extras?.housemates || []).length} housemate(s)</div>
              <div>• {SHEET_TABS.SETTINGS}: platform title &amp; hero spotlight</div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-[#D9CBB9] bg-[#FFFDF9] hover:bg-[#EFE7DA] text-xs font-semibold text-[#4E3628] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmProceed()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#6B3F23] hover:bg-[#57321B] text-xs font-semibold text-[#FFFDF9] transition-colors"
              >
                {confirmAction.type === 'create'
                  ? 'Confirm & Create Sheet'
                  : confirmAction.type === 'push'
                    ? 'Confirm & Overwrite Sheet'
                    : 'Confirm & Enable Auto-Push'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
