const HEADERS = {
  Accept: 'application/json',
};

const FALLBACK_RANKS = [
  { id: '27553319', title: '咪咕尖叫新歌榜' },
  { id: '27186466', title: '咪咕尖叫热歌榜' },
  { id: '27553408', title: '咪咕尖叫原创榜' },
  { id: '23603982', title: '咪咕影视金曲榜' },
];

function httpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  let clean = url.trim();
  if (clean.startsWith('/')) clean = `https://d.musicapp.migu.cn${clean}`;
  else if (clean.startsWith('//')) clean = `https:${clean}`;
  clean = clean.replace(/^http:\/\//i, 'https://');
  if (clean.includes('/data/oss/')) {
    clean = clean.replace(/_s\.(webp|jpg|png)$/i, '_m.$1');
  }
  return clean.startsWith('https://') ? clean : undefined;
}

function parseDurationMs(row) {
  if (Number.isFinite(Number(row.duration)) && Number(row.duration) > 0) {
    return Number(row.duration) * 1000;
  }
  if (typeof row.length === 'string' && /^\d{1,2}:\d{2}$/.test(row.length.trim())) {
    const [m, s] = row.length.trim().split(':').map(Number);
    return (m * 60 + s) * 1000;
  }
  return undefined;
}

function parseQualities(formats) {
  if (!Array.isArray(formats) || !formats.length) return ['128k', '320k', 'flac', 'flac24bit'];
  const set = new Set();
  for (const f of formats) {
    const ft = String((f && f.formatType) || '').toUpperCase();
    if (ft === 'PQ') set.add('128k');
    else if (ft === 'HQ') set.add('320k');
    else if (ft === 'SQ') set.add('flac');
    else if (ft === 'ZQ' || ft === 'ZQ24') set.add('flac24bit');
  }
  return set.size ? [...set] : ['128k', '320k', 'flac'];
}

function mapSong(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw.objectInfo || raw;
  const songId = String(item.songId || item.id || item.copyrightId || '').trim();
  const copyrightId = String(item.copyrightId || songId).trim();
  if (!songId && !copyrightId) return null;
  const trackId = copyrightId || songId;

  let artists = [];
  const rawSingers = item.singerList || item.singers || item.artists;
  if (Array.isArray(rawSingers)) {
    artists = rawSingers
      .map((s) => (s && typeof s.name === 'string' ? s.name.trim() : ''))
      .filter(Boolean);
  } else if (typeof item.singer === 'string') {
    artists = item.singer.split(/[、/,]+/).map((s) => s.trim()).filter(Boolean);
  }

  const album =
    (typeof item.album === 'string' && item.album.trim()) ||
    (Array.isArray(item.albums) && item.albums[0] && item.albums[0].name) ||
    undefined;

  const img =
    (Array.isArray(item.albumImgs) && item.albumImgs[0] && item.albumImgs[0].img) ||
    (Array.isArray(item.imgItems) && item.imgItems[0] && item.imgItems[0].img) ||
    item.img1 ||
    item.img ||
    item.imageUrl;

  return {
    platform: 'mg',
    trackId,
    title: String(item.songName || item.name || '未知歌曲').trim(),
    artists: artists.length ? artists : ['未知艺人'],
    album: typeof album === 'string' ? album.trim() : undefined,
    durationMs: parseDurationMs(item),
    artworkUrl: httpsUrl(img),
    qualities: parseQualities(item.audioFormats || item.newRateFormats || item.rateFormats),
    sourceBindings: {
      lx: {
        copyrightId,
        songmid: songId || copyrightId,
        songId: songId || copyrightId,
        id: copyrightId,
      },
    },
  };
}

function flattenList(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  for (const el of input) {
    if (Array.isArray(el)) out.push(...flattenList(el));
    else if (el) out.push(el);
  }
  return out;
}

function collectRankObjects(node, map) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectRankObjects(item, map);
    return;
  }
  if (node.rankId && node.rankName) {
    const id = String(node.rankId).trim();
    if (id && !map.has(id)) {
      map.set(id, {
        id,
        title: String(node.rankName).trim(),
        cover: node.img || node.imageUrl,
      });
    }
  }
  for (const val of Object.values(node)) {
    if (val && typeof val === 'object') collectRankObjects(val, map);
  }
}

async function fetchJson(net, url) {
  const res = await net.request('api', { url, method: 'GET', headers: HEADERS });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`咪咕接口返回 HTTP ${res.status}`);
  }
  const data = JSON.parse(res.body);
  if (data && data.code && String(data.code) !== '000000') {
    throw new Error(`咪咕业务错误: ${data.code}`);
  }
  return data;
}

module.exports = definePlugin({
  setup({ catalog, net }) {
    async function fetchRankDetail(columnId, fallbackTitle, fallbackCover) {
      const data = await fetchJson(
        net,
        `https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/querycontentbyId.do?columnId=${encodeURIComponent(columnId)}&needAll=1`
      );
      const info = data && data.columnInfo ? data.columnInfo : {};
      const contents = Array.isArray(info.contents) ? info.contents : [];
      const tracks = contents.map(mapSong).filter(Boolean);
      const playlist = {
        playlistId: `chart-${columnId}`,
        title: String(info.title || fallbackTitle || `咪咕榜单 #${columnId}`).trim(),
        subtitle: `${tracks.length} 首上榜`,
        description: typeof info.columnDes === 'string' ? info.columnDes.trim().slice(0, 500) : '',
        curator: '咪咕音乐榜',
        trackCount: tracks.length,
        artworkUrl: httpsUrl(info.picUrl || fallbackCover) || (tracks[0] && tracks[0].artworkUrl),
      };
      return { playlist, tracks };
    }

    async function fetchRecommendPlaylists(limit) {
      const data = await fetchJson(
        net,
        'https://app.u.nf.migu.cn/pc/bmw/page-data/music-index-show/v2.0?templateVersion=1'
      );
      const outer = data && data.data && Array.isArray(data.data.contents) ? data.data.contents : [];
      const playlists = [];
      const seen = new Set();
      for (const block of outer) {
        const inner = Array.isArray(block && block.contents) ? block.contents : [];
        for (const item of inner) {
          if (!item || item.view !== 'ZJ-SongList-Item' || !item.resId) continue;
          const id = String(item.resId).trim();
          if (seen.has(id)) continue;
          seen.add(id);
          playlists.push({
            playlistId: id,
            title: String(item.txt || '咪咕精选歌单').trim(),
            subtitle: String(item.txt2 || '咪咕推荐').trim(),
            description: '',
            curator: '咪咕音乐',
            trackCount: 0,
            artworkUrl: httpsUrl(item.img),
          });
        }
      }
      return playlists.slice(0, limit);
    }

    catalog.register('mg', {
      async search({ query, cursor }) {
        const keyword = String(query || '').trim();
        if (!keyword) return { items: [], nextCursor: null };
        const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 1;
        const pageSize = 20;
        const switchParam = encodeURIComponent('{"song":1}');
        const data = await fetchJson(
          net,
          `https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/search_all.do?text=${encodeURIComponent(keyword)}&pageNo=${page}&pageSize=${pageSize}&searchSwitch=${switchParam}`
        );
        const songData = data && data.songResultData ? data.songResultData : {};
        const rawList = flattenList(songData.resultList || songData.result);
        const items = rawList.map(mapSong).filter(Boolean);
        const total = Number(songData.totalCount || 0);
        return {
          items,
          nextCursor: page * pageSize < total ? String(page + 1) : null,
        };
      },

      async discover({ section, limit }) {
        const count = Math.min(Math.max(8, limit || 16), 24);
        if (section === 'playlists') {
          const playlists = await fetchRecommendPlaylists(count);
          return { items: playlists, nextCursor: null };
        }

        if (section === 'ranks') {
          let defs = FALLBACK_RANKS;
          try {
            const idxData = await fetchJson(
              net,
              'https://app.c.nf.migu.cn/pc/bmw/rank/rank-index/v1.0'
            );
            const collected = new Map();
            collectRankObjects(idxData && idxData.data, collected);
            if (collected.size > 0) defs = [...collected.values()].slice(0, 6);
          } catch {
            // fallback to FALLBACK_RANKS
          }
          const ranks = await Promise.all(
            defs.map(async (r) => {
              try {
                const { playlist, tracks } = await fetchRankDetail(r.id, r.title, r.cover);
                return { ...playlist, previewTracks: tracks.slice(0, 5) };
              } catch {
                return null;
              }
            })
          );
          return { items: ranks.filter(Boolean), nextCursor: null };
        }

        const [playlists, newRank] = await Promise.all([
          fetchRecommendPlaylists(12).catch(() => []),
          fetchRankDetail('27553319', '咪咕尖叫新歌榜').catch(() => ({ tracks: [] })),
        ]);
        return {
          items: [...playlists, ...(newRank.tracks || []).slice(0, 12)],
          nextCursor: null,
        };
      },

      async getPlaylist({ playlistId, cursor, limit }) {
        const pidStr = String(playlistId);
        if (pidStr.startsWith('chart-')) {
          const cid = pidStr.slice(6);
          const meta = FALLBACK_RANKS.find((r) => r.id === cid);
          const { playlist, tracks } = await fetchRankDetail(cid, meta ? meta.title : undefined);
          const offset = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
          const size = Math.min(Math.max(1, limit || 50), 100);
          const slice = tracks.slice(offset, offset + size);
          return {
            playlist,
            items: slice,
            nextCursor: offset + slice.length < tracks.length ? String(offset + slice.length) : null,
          };
        }

        const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 1;
        const pageSize = Math.min(Math.max(1, limit || 50), 50);
        const [detailRes, songsRes] = await Promise.all([
          fetchJson(
            net,
            `https://c.musicapp.migu.cn/MIGUM3.0/resource/playlist/v2.0?playlistId=${encodeURIComponent(pidStr)}`
          ).catch(() => ({ data: {} })),
          fetchJson(
            net,
            `https://app.c.nf.migu.cn/MIGUM3.0/resource/playlist/song/v2.0?playlistId=${encodeURIComponent(pidStr)}&pageNo=${page}&pageSize=${pageSize}`
          ),
        ]);
        const meta = (detailRes && detailRes.data) || {};
        const songBox = (songsRes && songsRes.data) || {};
        const list = Array.isArray(songBox.songList) ? songBox.songList : [];
        const items = list.map(mapSong).filter(Boolean);
        const total = Number(songBox.totalCount || items.length);
        const playlist = {
          playlistId: pidStr,
          title: String(meta.title || `咪咕歌单 #${pidStr}`).trim(),
          subtitle: `${total} 首歌曲`,
          description: String(meta.summary || '').trim().slice(0, 500),
          curator: '咪咕音乐',
          trackCount: total,
          artworkUrl:
            httpsUrl(meta.imgItem && meta.imgItem.img) || (items[0] && items[0].artworkUrl),
        };
        return {
          playlist,
          items,
          nextCursor: page * pageSize < total ? String(page + 1) : null,
        };
      },
    });
  },
});
