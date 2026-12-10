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
  /** Optional HTTPS endpoint returning a plain-text cover URL. Both origins must be granted. */
  artworkLookupUrl?: string;
  /** Rewrite an exact response hostname to an authorized HTTPS origin, retaining the path and query. */
  artworkLookupOrigins?: Record<string, string>;
  genres?: string[];
  lyricText?: string;
  /** Provider-owned references passed back to this provider when the track is selected. */
  lyricHints?: Record<string, string>;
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
  artworkLookupUrl?: string;
  artworkLookupOrigins?: Record<string, string>;
  previewTracks?: Array<Track | { title: string; artistText?: string }>;
  rankGroup?: string;
}

export interface PlaylistCategory {
  id: string;
  name: string;
  group?: string;
  hot?: boolean;
}

export interface DiscoverPage extends Page<Playlist | Track> {
  /** Provider IDs that the host can pass back when browsing a particular category. */
  playlistCategories?: PlaylistCategory[];
  /** Preserve results when only category metadata failed to load. */
  playlistCategoriesUnavailable?: boolean;
}

export interface HomeInput extends PageInput {
  /** The initial page is "home". Links can open any page ID in this provider. */
  pageId: string;
  /** An optional value sent back from a link or choice. */
  selection?: string;
  /** The host supports resolving a HomeNode image from a JSON endpoint when visible. */
  artworkJsonLookup?: true;
}

export type HomeAction =
  | { type: 'openPage'; pageId: string; selection?: string }
  | { type: 'openPlaylist'; playlistId: string }
  | { type: 'playPlaylist'; playlistId: string; shuffle?: boolean }
  | { type: 'playTrack'; track: Track };

export interface HomeFilter {
  label: string;
  /** The first option is selected by default. show lists the IDs of immediate children. */
  options: Array<{ id: string; label: string; show: string[] }>;
}

type HomeSize = 'small' | 'medium' | 'large';

export type HomeNode =
  | { type: 'group'; id: string; layout: 'stack' | 'row' | 'grid'; columns?: number; children: HomeNode[]; filter?: HomeFilter; presentation?: 'artwork-card' | 'artwork-header' }
  | { type: 'section'; id: string; title?: string; subtitle?: string; link?: { label: string; action: HomeAction }; children: HomeNode[] }
  | { type: 'text'; id: string; text: string; tone?: 'default' | 'muted' | 'accent'; size?: HomeSize }
  | { type: 'spacer'; id: string; size?: HomeSize }
  | { type: 'image'; id: string; artworkUrl?: string; artworkLookupUrl?: string; artworkLookupOrigins?: Record<string, string>;
    /** Path to an object in the lookup response. Use * to walk an array. artworkUrl is a fallback. */
    artworkLookupJson?: {
      path: string; fields: string[]; match?: { field: string; value: string }; size?: number;
      /** Optional User-Agent for the JSON request, on supported hosts. */
      userAgent?: string;
    };
    alt?: string; ratio?: 'square' | 'wide' | 'portrait'; action?: HomeAction; shape?: 'circle' }
  | { type: 'track'; id: string; track: Track; style?: 'row' | 'card' }
  | { type: 'playlist'; id: string; playlist: Playlist; style?: 'cover' | 'feature' | 'preview' }
  /** Lazily call home() for this inline region when visible. Feed responses should not contain other feeds. */
  | { type: 'feed'; id: string; pageId: string; selection?: string; label?: string }
  | { type: 'choices'; id: string; label: string; selected: string; shortcuts?: number; options: Array<{
    id: string; label: string; group?: string; action: Extract<HomeAction, { type: 'openPage' }>;
  }> }
  | { type: 'button'; id: string; label: string; action: HomeAction };

export interface HomePage {
  title?: string;
  /** Nodes are rendered in order. IDs must be stable and unique among siblings. */
  nodes: HomeNode[];
  nextCursor?: string | null;
}

export interface CallContext {
  requestId: string;
  deadline: number;
  remainingMs(): number;
  signal: { readonly aborted: boolean };
}

type MaybePromise<T> = T | Promise<T>;

export interface LyricsTrack {
  platform: string;
  trackId: string;
  title: string;
  artists: string[];
  album?: string;
  durationMs: number | null;
  lyricHints?: Record<string, string>;
  /** Public track identifiers retained from older catalog rows, when available. */
  sourceBindings?: Track['sourceBindings'];
}

export interface LyricLine {
  startMs: number;
  endMs?: number;
  text: string;
  translation?: string;
}

export interface CatalogProvider {
  search?(input: PageInput & { query: string }, call: CallContext): MaybePromise<Page<Track>>;
  home?(input: HomeInput, call: CallContext): MaybePromise<HomePage>;
  /** Legacy discovery API. New packages can define their own pages with home(). */
  discover?(input: PageInput & {
    section: DiscoverSection;
    /** Set only for playlist discovery. Omitted means the platform's unfiltered feed. */
    categoryId?: string;
    /** Set when the host needs a fresh category list. */
    includeCategories?: boolean;
  }, call: CallContext): MaybePromise<DiscoverPage>;
  getPlaylist?(input: PageInput & { playlistId: string }, call: CallContext): MaybePromise<Page<Track> & { playlist: Playlist }>;
  /** Fetch lyrics on demand. Return null when the source has no synchronized lyrics. */
  getLyrics?(input: LyricsTrack, call: CallContext): MaybePromise<LyricLine[] | null>;
}

export interface PluginContext {
  catalog: { register(key: string, provider: CatalogProvider): void };
  crypto: { md5(value: string): string };
  binary: {
    fromBase64(value: string): Uint8Array;
    toUtf8(value: Uint8Array): string;
    inflateZlib(value: Uint8Array): Uint8Array;
  };
  kv: PluginKV;
  net: {
    request(permissionKey: string, input: {
      url: string;
      method?: 'GET' | 'POST';
      headers?: Record<string, string>;
      body?: string | Json;
      /** Return the raw response bytes as Base64 instead of decoding them as UTF-8. */
      responseEncoding?: 'utf8' | 'base64';
    }): Promise<{ status: number; headers: Record<string, string>; body: string }>;
  };
  log: Record<'log' | 'debug' | 'info' | 'warn' | 'error', (...values: unknown[]) => void>;
}

export interface CatalogPlugin {
  setup(context: PluginContext): MaybePromise<void>;
  migrate?(input: { fromSchemaVersion: number; toSchemaVersion: number; kv: PluginKV }): MaybePromise<void>;
}

export interface SourceMedia {
  url: string;
  headers?: Record<string, string>;
  expiresAt?: number;
  quality?: Quality;
}

export type SourceDeclaration = { protocol: 'lx'; mode: 'import' } | ({
  mode?: never;
  platforms: Record<string, Quality[]>;
  mediaPermission: string;
} & (
  | { protocol: 'lx'; requestPermission?: string }
  | { protocol: 'ceru-v3'; providerId: string }
));

export interface CeruTrackRef {
  pluginId: string;
  providerId: string;
  id: string;
  kind: 'track';
  scope: 'provider';
  data: { platform: string };
}

export type CeruResolveResult = ({ ok: true } & SourceMedia) | { ok: false; code: string; message: string };

export interface CeruSourceContext {
  plugin: Readonly<{ id: string; name: string; version: string }>;
  config: { get(): Promise<Json> };
  providers: {
    register(providerId: string, provider: {
      tracks: { resolve(ref: CeruTrackRef, quality: Quality, operation: CallContext): MaybePromise<CeruResolveResult> };
    }): void;
  };
  playback: { failure(error: { code: string; message: string }): Extract<CeruResolveResult, { ok: false }> };
  http: {
    request(input: {
      permissionKey: string;
      url: string;
      method?: 'GET' | 'POST';
      headers?: Record<string, string>;
      json?: Json;
      responseType?: 'text' | 'json';
      operation?: CallContext;
    }): Promise<{ status: number; headers: Record<string, string>; body: Json }>;
  };
  log: PluginContext['log'];
}

declare global {
  function definePlugin<T extends CatalogPlugin>(plugin: T): T;
}
