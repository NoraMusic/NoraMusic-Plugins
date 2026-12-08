const HEADERS = {
  'User-Agent': 'Mozilla/5.0',
  Accept: 'application/json',
};
const WEB_QS = 'aid=386088&device_platform=web&channel=pc_web';

// Exact 4 official chart IDs used by NoraMusic mobile Qishui adapter
const QS_CHARTS = [
  { id: '7036274230471712007', title: '汽水热歌榜' },
  { id: '7060812597884869927', title: '汽水新歌榜' },
  { id: '7061475546400005410', title: '汽水欧美榜' },
  { id: '7415959718721494311', title: '汽水音乐人歌曲榜' },
];

function httpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  let clean = url.trim();
  if (clean.startsWith('//')) clean = `https:${clean}`;
  clean = clean.replace(/^http:\/\//i, 'https://');
  return clean.startsWith('https://') ? clean : undefined;
}

// Exact mobile _cover() resolver for ByteDance url_cover { urls, uri }
function resolveCover(cover) {
  if (!cover) return undefined;
  if (typeof cover === 'string') return httpsUrl(cover);
  const urls = Array.isArray(cover.urls) ? cover.urls : [];
  const uri = typeof cover.uri === 'string' ? cover.uri.trim() : '';
  for (const raw of urls) {
    const base = httpsUrl(raw);
    if (!base) continue;
    try {
      const u = new URL(base);
      if ((u.pathname === '' || u.pathname === '/' || base.endsWith('/')) && uri) {
        const suffix = uri.includes('~')
          ? uri
          : `${uri}~tplv-b829550vbb-crop-center:720:720.jpg`;
        return `${base.replace(/\/+$/, '')}/${suffix.replace(/^\/+/, '')}`;
      }
      return base;
    } catch {
      return base;
    }
  }
  return httpsUrl(cover.url || cover.cover_url);
}

function mapTrack(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  if (!id) return null;
  const artists = (Array.isArray(raw.artists) ? raw.artists : [])
    .map((a) => (typeof a === 'string' ? a.trim() : a && a.name ? String(a.name).trim() : ''))
    .filter(Boolean);
  const albumObj = raw.album || {};
  const durationMs = Number(raw.duration || 0);
  const artworkUrl = resolveCover(raw.url_cover) || resolveCover(albumObj.url_cover);

  return {
    platform: 'qs',
    trackId: id,
    title: String(raw.name || '未知歌曲').trim(),
    artists: artists.length ? artists : ['未知艺人'],
    album: typeof albumObj.name === 'string' && albumObj.name.trim() ? albumObj.name.trim() : undefined,
    durationMs: durationMs > 0 ? durationMs : undefined,
    artworkUrl,
    qualities: ['128k', '320k', 'flac'],
    sourceBindings: {
      lx: {
        id,
        songmid: id,
        songId: id,
        albumId: albumObj.id != null ? String(albumObj.id) : undefined,
      },
    },
  };
}

function mapSearchTrack(row) {
  if (!row || row.source !== 'qishui' || row.media_type !== 'music') return null;
  const id = String(row.item_id || '').trim();
  if (!id) return null;
  const artistName =
    row.author_info && typeof row.author_info.name === 'string' && row.author_info.name.trim()
      ? row.author_info.name.trim()
      : '未知艺人';
  const durationSec = Number(row.duration || 0);
  return {
    platform: 'qs',
    trackId: id,
    title: String(row.title || '未知歌曲').trim(),
    artists: [artistName],
    album: undefined,
    durationMs: durationSec > 0 ? durationSec * 1000 : undefined,
    artworkUrl: httpsUrl(row.cover_url),
    qualities: ['128k', '320k', 'flac'],
    sourceBindings: {
      lx: {
        id,
        songmid: id,
        songId: id,
      },
    },
  };
}

async function fetchJson(net, url, options = {}) {
  const res = await net.request('api', {
    url,
    method: options.method || 'GET',
    headers: { ...HEADERS, ...(options.headers || {}) },
    body: options.body,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`汽水音乐接口返回 HTTP ${res.status}`);
  }
  return JSON.parse(res.body);
}

module.exports = definePlugin({
  setup({ catalog, net }) {
    async function fetchChartDetail(chartId, fallbackTitle) {
      const data = await fetchJson(
        net,
        `https://api.qishui.com/luna/pc/charts/${encodeURIComponent(chartId)}?${WEB_QS}`
      );
      const chart = (data && data.chart) || {};
      const ranks = Array.isArray(chart.track_ranks) ? chart.track_ranks : [];
      const tracks = ranks.map((r) => mapTrack(r && r.track)).filter(Boolean);
      const style = chart.style || {};
      const playlist = {
        playlistId: `chart-${chart.id || chartId}`,
        title: String(chart.title || fallbackTitle || `汽水榜单 #${chartId}`).trim(),
        subtitle: String(style.desc || `${tracks.length} 首上榜`).trim(),
        description: String(style.desc || '').trim().slice(0, 500),
        curator: '汽水音乐',
        trackCount: tracks.length,
        artworkUrl: httpsUrl(style.bg_url) || (tracks[0] && tracks[0].artworkUrl),
      };
      return { playlist, tracks };
    }

    async function fetchDiscoverPlaylists(limit) {
      const data = await fetchJson(
        net,
        `https://api.qishui.com/luna/pc/discover/mix?${WEB_QS}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            block_type: 'discover_playlist_mix',
            feed_discover_extra: {},
            sub_channel_id: 0,
          }),
        }
      );
      const blocks = Array.isArray(data && data.inner_block) ? data.inner_block : [];
      const playlists = [];
      const seen = new Set();
      for (const block of blocks) {
        const resources = Array.isArray(block && block.resources) ? block.resources : [];
        for (const res of resources) {
          if (!res || res.type !== 'playlist') continue;
          const pl = res.entity && res.entity.playlist;
          if (!pl || !pl.id) continue;
          const id = String(pl.id).trim();
          if (seen.has(id)) continue;
          seen.add(id);
          playlists.push({
            playlistId: id,
            title: String(pl.title || '汽水精选歌单').trim(),
            subtitle:
              typeof pl.desc === 'string' && pl.desc.trim()
                ? pl.desc.trim().slice(0, 48)
                : pl.count_tracks
                  ? `${pl.count_tracks} 首歌曲`
                  : '汽水精选',
            description: typeof pl.desc === 'string' ? pl.desc.trim().slice(0, 500) : '',
            curator: (pl.owner && pl.owner.nickname) || '汽水音乐',
            trackCount: Number(pl.count_tracks || 0),
            artworkUrl: resolveCover(pl.url_cover),
          });
        }
      }
      return playlists.slice(0, limit);
    }

    catalog.register('qs', {
      async search({ query, cursor, limit }) {
        const keyword = String(query || '').trim();
        if (!keyword) return { items: [], nextCursor: null };
        const pageSize = Math.min(Math.max(1, limit || 30), 50);
        let url = `https://api-vehicle.volcengine.com/v2/search/type?keyword=${encodeURIComponent(keyword)}&search_type=music&search_source=qishui&limit=${pageSize}`;
        if (cursor) url += `&search_params=${encodeURIComponent(cursor)}`;
        const data = await fetchJson(net, url);
        if (data && data.errno != null && String(data.errno) !== '0') {
          throw new Error(`汽水搜索错误: ${data.errno}`);
        }
        const box = (data && data.data) || {};
        const list = Array.isArray(box.list) ? box.list : [];
        const items = list.map(mapSearchTrack).filter(Boolean);
        const nextCursor =
          box.has_more && typeof box.search_params === 'string' && box.search_params
            ? box.search_params
            : null;
        return { items, nextCursor };
      },

      async discover({ section, limit }) {
        const count = Math.min(Math.max(8, limit || 16), 24);
        if (section === 'playlists') {
          const playlists = await fetchDiscoverPlaylists(count);
          return { items: playlists, nextCursor: null };
        }

        if (section === 'ranks') {
          const ranks = await Promise.all(
            QS_CHARTS.map(async (chart) => {
              try {
                const { playlist, tracks } = await fetchChartDetail(chart.id, chart.title);
                return { ...playlist, previewTracks: tracks.slice(0, 5) };
              } catch {
                return null;
              }
            })
          );
          return { items: ranks.filter(Boolean), nextCursor: null };
        }

        // recommend: discover_playlist_mix + 汽水新歌榜 tracks
        const [playlists, newChart] = await Promise.all([
          fetchDiscoverPlaylists(12).catch(() => []),
          fetchChartDetail(QS_CHARTS[1].id, QS_CHARTS[1].title).catch(() => ({ tracks: [] })),
        ]);
        return {
          items: [...playlists, ...(newChart.tracks || []).slice(0, 12)],
          nextCursor: null,
        };
      },

      async getPlaylist({ playlistId, cursor, limit }) {
        const pidStr = String(playlistId);
        if (pidStr.startsWith('chart-')) {
          const cid = pidStr.slice(6);
          const meta = QS_CHARTS.find((c) => c.id === cid);
          const { playlist, tracks } = await fetchChartDetail(cid, meta ? meta.title : undefined);
          const offset = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
          const size = Math.min(Math.max(1, limit || 50), 100);
          const slice = tracks.slice(offset, offset + size);
          return {
            playlist,
            items: slice,
            nextCursor: offset + slice.length < tracks.length ? String(offset + slice.length) : null,
          };
        }

        const cur = cursor || '0';
        const count = Math.min(Math.max(1, limit || 50), 100);
        const data = await fetchJson(
          net,
          `https://api.qishui.com/luna/pc/playlist/detail?${WEB_QS}&playlist_id=${encodeURIComponent(pidStr)}&cursor=${encodeURIComponent(cur)}&count=${count}`
        );
        const pl = (data && data.playlist) || {};
        const resources = Array.isArray(data && data.media_resources) ? data.media_resources : [];
        const items = resources
          .filter((r) => r && r.type === 'track')
          .map((r) => mapTrack(r.entity && r.entity.track_wrapper && r.entity.track_wrapper.track))
          .filter(Boolean);
        const playlist = {
          playlistId: pidStr,
          title: String(pl.title || `汽水歌单 #${pidStr}`).trim(),
          subtitle: `${Number(pl.count_tracks || items.length)} 首歌曲`,
          description: typeof pl.desc === 'string' ? pl.desc.trim().slice(0, 500) : '',
          curator: (pl.owner && pl.owner.nickname) || '汽水音乐',
          trackCount: Number(pl.count_tracks || items.length),
          artworkUrl: resolveCover(pl.url_cover) || (items[0] && items[0].artworkUrl),
        };
        const nextCursor =
          data && data.has_more && data.next_cursor && String(data.next_cursor) !== cur
            ? String(data.next_cursor)
            : null;
        return { playlist, items, nextCursor };
      },
    });
  },
});
