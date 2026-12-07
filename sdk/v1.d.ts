export type Quality = 'flac24bit' | 'flac' | '320k' | '128k';
export type DiscoverSection = 'recommend' | 'ranks' | 'playlists';
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface PluginKV {
  get(key: string): Promise<Json | undefined>;
  set(key: string, value: Json): Promise<null>;
  delete(key: string): Promise<null>;
}

export interface PageInput {
  cursor: string | null;
  limit: number;
}

export interface Page<T> {
  items: T[];
  nextCursor?: string | null;
}

export interface Track {
  platform: string;
  trackId: string;
  title: string;
  artists: string[];
  album?: string;
  durationMs?: number;
  artworkUrl?: string;
  lyricText?: string;
  qualities?: Quality[];
  sourceBindings?: { lx: Partial<Record<LxBindingField, string | number>> };
}

type LxBindingField = 'id' | 'musicId' | 'songId' | 'songmid' | 'mid' | 'hash' | 'mediaMid'
  | 'copyrightId' | 'albumId' | 'albumMid' | 'strMediaMid';

export interface Playlist {
  playlistId: string;
  title: string;
  subtitle?: string;
  description?: string;
  curator?: string;
  trackCount?: number;
  artworkUrl?: string;
  previewTracks?: Track[];
}

export interface CallContext {
  requestId: string;
  deadline: number;
  remainingMs(): number;
  signal: { readonly aborted: boolean };
}

type MaybePromise<T> = T | Promise<T>;

export interface CatalogProvider {
  search?(input: PageInput & { query: string }, call: CallContext): MaybePromise<Page<Track>>;
  discover?(input: PageInput & { section: DiscoverSection }, call: CallContext): MaybePromise<Page<Playlist | Track>>;
  getPlaylist?(input: PageInput & { playlistId: string }, call: CallContext): MaybePromise<Page<Track> & { playlist: Playlist }>;
}

export interface PluginContext {
  catalog: { register(key: string, provider: CatalogProvider): void };
  kv: PluginKV;
  net: {
    request(permissionKey: string, input: {
      url: string;
      method?: 'GET' | 'POST';
      headers?: Record<string, string>;
      body?: string | Json;
    }): Promise<{ status: number; headers: Record<string, string>; body: string }>;
  };
  log: Record<'log' | 'debug' | 'info' | 'warn' | 'error', (...values: unknown[]) => void>;
}

export interface CatalogPlugin {
  setup(context: PluginContext): MaybePromise<void>;
  migrate?(input: { fromSchemaVersion: number; toSchemaVersion: number; kv: PluginKV }): MaybePromise<void>;
}

declare global {
  function definePlugin<T extends CatalogPlugin>(plugin: T): T;
}
