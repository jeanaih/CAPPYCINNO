export type StreamPlatform =
  | 'youtube'
  | 'facebook'
  | 'twitch'
  | 'kick'
  | 'vimeo'
  | 'direct'
  | 'custom';

export type StreamStatus = 'live' | 'standby' | 'offline';

export type ReplayCategory = 'primetime' | 'extra';

export interface StreamSource {
  id: string;
  label: string;
  rawUrl: string;
  platform: StreamPlatform;
  qualityLabel: string;
  enabled: boolean;
  notes?: string;
}

export interface StreamChannel {
  id: string;
  title: string;
  subtitle: string;
  categoryTag?: string;
  thumbnailUrl?: string;
  status: StreamStatus;
  liveLock: boolean;
  standbyMessage: string;
  defaultSourceId: string;
  sources: StreamSource[];
  queue?: StreamSource[];
  updatedAt: string;
}

export interface EpisodeReplay {
  id: string;
  title: string;
  category: ReplayCategory;
  episodeLabel: string;
  durationLabel: string;
  rawUrl: string;
  platform: StreamPlatform;
  thumbnailUrl: string;
  description: string;
  enabled: boolean;
  createdAt: string;
}

export interface PlatformState {
  platformTitle: string;
  activeChannelId: string;
  channels: StreamChannel[];
  replays: EpisodeReplay[];
  updatedAt: string;
}

export type AnnouncementType = 'live' | 'schedule' | 'info' | 'urgent';

export interface AnnouncementItem {
  id: string;
  title: string;
  message: string;
  type: AnnouncementType;
  pinned: boolean;
  enabled: boolean;
  createdAt: string;
}

export interface LiveViewerStats {
  channelCounts: Record<string, number>;
  peakCounts: Record<string, number>;
  totalActiveViewers: number;
  updatedAt: string;
}

export interface HousemateCandidate {
  id: string;
  name: string;
  imageUrl: string;
  tagline?: string;
  votes: number;
  enabled: boolean;
  updatedAt: string;
}

export interface VotingState {
  dailyVoteLimit: number;
  resetDateKey: string;
  totalVotesCast: number;
  housemates: HousemateCandidate[];
  updatedAt: string;
}

export interface VoterSessionStatus {
  voterCode: string;
  dateKey: string;
  dailyLimit: number;
  votesUsedToday: number;
  remainingVotesToday: number;
  lastVotedHousemateIds: string[];
  votesByHousemate: Record<string, number>;
}

export interface WatchProgressEntry {
  replayId: string;
  currentTime: number;
  duration: number;
  updatedAt: number;
}

export interface ParsedEmbedResult {
  isValid: boolean;
  platform: StreamPlatform;
  embedUrl: string;
  renderMode: 'iframe' | 'video' | 'external';
  displaySourceUrl: string;
  warning?: string;
  error?: string;
}
