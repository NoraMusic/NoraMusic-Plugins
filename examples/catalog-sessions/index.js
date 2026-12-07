const base = 'https://raw.githubusercontent.com/mynora-dot/NoraMusic-Plugins/main/examples/';
const artworkUrl = `${base}demo-media/cover.png`;

module.exports = definePlugin({
  setup({ catalog, net }) {
    async function getCatalog() {
      const { status, body } = await net.request('catalog.read', {
        url: `${base}catalog-sessions/catalog.json`,
        headers: { accept: 'application/json' },
      });
      if (status !== 200) throw Error('Sample catalog temporarily unavailable');
      const { tracks, playlist } = JSON.parse(body);
      if (!Array.isArray(tracks) || !playlist) throw Error('Invalid sample catalog response');
      return {
        tracks: tracks.map(({ id, title }) => ({
          platform: 'tx',
          trackId: id,
          title,
          artists: ['NoraMusic 示例'],
          album: playlist.title,
          durationMs: 8000,
          artworkUrl,
          qualities: ['128k'],
          sourceBindings: { lx: { songmid: id } },
        })),
        playlist: { ...playlist, artworkUrl, trackCount: tracks.length },
      };
    }
    catalog.register('sessions', {
      async search({ query, cursor, limit }) {
        const { tracks } = await getCatalog();
        const keyword = query.trim().toLowerCase();
        const matches = tracks.filter(({ title, artists }) =>
          title.toLowerCase().includes(keyword) || artists.some((artist) => artist.toLowerCase().includes(keyword)));
        return page(matches, cursor, limit);
      },
      async discover({ section }) {
        const { tracks, playlist } = await getCatalog();
        if (section === 'ranks') return { items: [{ ...playlist, previewTracks: tracks.slice(0, 2) }], nextCursor: null };
        return { items: section === 'recommend' ? [...tracks, playlist] : [playlist], nextCursor: null };
      },
      async getPlaylist(input) {
        const { tracks, playlist } = await getCatalog();
        if (playlist.playlistId !== input.playlistId) throw Error('Unknown playlist');
        return { playlist, ...page(tracks, input.cursor, input.limit) };
      },
    });
  },
});

function page(items, cursor, limit) {
  if (cursor !== null && !/^[0-9]{1,4}$/.test(cursor)) throw Error('Invalid cursor');
  const from = cursor === null ? 0 : Number(cursor);
  const to = from + Math.min(Math.max(1, limit), 2);
  return { items: items.slice(from, to), nextCursor: to < items.length ? String(to) : null };
}
