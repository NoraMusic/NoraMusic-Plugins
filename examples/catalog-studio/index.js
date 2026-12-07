const names = ['正弦波', '音阶练习', '节拍示例'];
const playlistId = 'nora-studio-selection';

module.exports = definePlugin({
  setup({ catalog, kv }) {
    const defaultLabel = '合成音频 · 初版';
    const listTracks = async () => {
      const album = await kv.get('album-label') ?? defaultLabel;
      return names.map((name, index) => {
        const trackId = `nora-studio-${index + 1}`;
        return {
          platform: 'kw',
          trackId,
          title: `Nora ${name}`,
          artists: ['NoraMusic 示例'],
          album,
          durationMs: 8000,
          qualities: ['128k'],
          sourceBindings: { lx: { id: trackId } },
        };
      });
    };
    const playlist = {
      playlistId,
      title: 'Nora 合成音频选集',
      description: '用于验证目录与播放协议的合成音频。',
      trackCount: names.length,
    };
    catalog.register('studio', {
      async search({ query, cursor, limit }) {
        if (await kv.get('album-label') === undefined) await kv.set('album-label', defaultLabel);
        const keyword = query.trim().toLowerCase();
        const matches = (await listTracks()).filter(({ title, artists }) =>
          title.toLowerCase().includes(keyword) || artists.some((artist) => artist.toLowerCase().includes(keyword)));
        return page(matches, cursor, limit);
      },
      async discover({ section }) {
        return { items: section === 'recommend' ? [...await listTracks(), playlist] : [playlist], nextCursor: null };
      },
      async getPlaylist(input) {
        if (input.playlistId !== playlistId) throw Error('Unknown playlist');
        return { playlist, ...page(await listTracks(), input.cursor, input.limit) };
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
