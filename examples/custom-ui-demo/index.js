const DEMO_TRACKS = [
  { platform: 'kw', trackId: 'custom-1', title: '午夜电台 · Synthwave', artists: ['Nora Custom Lab'], album: 'Custom UI Demo', durationMs: 214000 },
  { platform: 'kw', trackId: 'custom-2', title: '霓虹雨夜 · Lo-Fi Beat', artists: ['Nora Custom Lab'], album: 'Custom UI Demo', durationMs: 189000 },
  { platform: 'kw', trackId: 'custom-3', title: '海风漫游 · Acoustic', artists: ['Nora Custom Lab'], album: 'Custom UI Demo', durationMs: 242000 },
];

module.exports = definePlugin({
  setup({ catalog }) {
    catalog.register('custom', {
      search({ query }) {
        const q = String(query || '').trim().toLowerCase();
        const items = q
          ? DEMO_TRACKS.filter((t) => t.title.toLowerCase().includes(q) || t.artists.join(' ').toLowerCase().includes(q))
          : DEMO_TRACKS;
        return { items, nextCursor: null };
      },
    });
  },
});
