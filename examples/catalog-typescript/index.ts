import type { CatalogPlugin, Playlist, Track } from '../../sdk/v1';

const track: Track = {
  platform: 'kw',
  trackId: 'nora-studio-1',
  title: 'Nora 正弦波',
  artists: ['NoraMusic 示例'],
  durationMs: 8000,
  qualities: ['128k'],
  sourceBindings: { lx: { id: 'nora-studio-1' } },
};

const playlist: Playlist = {
  playlistId: 'nora-typescript-demo',
  title: 'Nora TypeScript 示例选集',
  trackCount: 1,
};

const plugin: CatalogPlugin = {
  setup({ catalog }) {
    catalog.register('typescript', {
      search({ query, cursor }) {
        const keyword = query.trim().toLowerCase();
        const matches = track.title.toLowerCase().includes(keyword);
        return { items: cursor === null && matches ? [track] : [], nextCursor: null };
      },
      discover({ cursor }) {
        return { items: cursor === null ? [playlist] : [], nextCursor: null };
      },
      getPlaylist({ playlistId, cursor }) {
        if (playlistId !== playlist.playlistId) throw new Error('Unknown playlist');
        return { playlist, items: cursor === null ? [track] : [], nextCursor: null };
      },
    });
  },
};

export default definePlugin(plugin);
