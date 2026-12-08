const HEADERS = {
  Accept: 'application/json',
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 11_0 like Mac OS X) AppleWebKit/604.1.38 Version/11.0 Mobile/15A372 Safari/604.1',
  Referer: 'https://m3ws.kugou.com/share/index.php',
};

const FALLBACK_RANKS = [
  { id: '6666', title: '酷狗飙升榜' },
  { id: '8888', title: '酷狗 TOP500' },
  { id: '59703', title: '蜂鸟流行音乐榜' },
  { id: '31308', title: '华语新歌榜' },
];

function httpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  const clean = url
    .trim()
    .replace(/\{size\}/gi, '400')
    .replace(/^http:\/\//i, 'https://');
  return clean.startsWith('https://') ? clean : undefined;
}

function normalizeHash(val) {
  const s = String(val || '').trim().toUpperCase();
  return /^[A-F0-9]{32}$/.test(s) ? s : '';
}

function splitFilename(filename) {
  const raw = String(filename || '').trim();
  const idx = raw.indexOf(' - ');
  if (idx > 0) {
    return { artist: raw.slice(0, idx).trim(), title: raw.slice(idx + 3).trim() };
  }
  return { artist: '未知艺人', title: raw || '未知歌曲' };
}

function mapSong(row) {
  if (!row || typeof row !== 'object') return null;
  const hash = normalizeHash(row.FileHash || row.hash || row.sqhash || row['320hash']);
  if (!hash) return null;
  const parsed = splitFilename(row.FileName || row.filename);
  const title = String(row.SongName || row.songname || parsed.title || '未知歌曲').trim();
  let artists = [];
  if (Array.isArray(row.Singers) && row.Singers.length) {
    artists = row.Singers.map((s) => (s && s.name ? String(s.name).trim() : '')).filter(Boolean);
  } else if (Array.isArray(row.authors) && row.authors.length) {
    artists = row.authors.map((a) => (a && a.author_name ? String(a.author_name).trim() : '')).filter(Boolean);
  } else {
    artists = String(row.SingerName || row.singername || parsed.artist || '未知艺人')
      .split(/[、/,&]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const durationSec = Number(row.Duration || row.duration || 0);
  const qualities = ['128k'];
  if (row.HQFileHash || row['320hash']) qualities.push('320k');
  if (row.SQFileHash || row.sqhash) qualities.push('flac');
  if (row.ResFileHash) qualities.push('flac24bit');
  if (qualities.length === 1) qualities.push('320k', 'flac');

  return {
    platform: 'kg',
    trackId: hash,
    title,
    artists: artists.length ? artists : ['未知艺人'],
    album: String(row.AlbumName || row.remark || '').trim() || undefined,
    durationMs: durationSec > 0 ? durationSec * 1000 : undefined,
    artworkUrl: httpsUrl(
      row.Image || row.imgurl || row.image || row.pic || (row.trans_param && row.trans_param.union_cover)
    ),
    qualities,
    sourceBindings: {
      lx: {
        hash,
        songmid: hash,
        id: hash,
        albumId: row.AlbumID || row.album_id ? String(row.AlbumID || row.album_id) : undefined,
      },
    },
  };
}

function mapSpecial(sp) {
  if (!sp || !sp.specialid) return null;
  const playCount = Number(sp.playcount || 0);
  return {
    playlistId: String(sp.specialid),
    title: String(sp.specialname || '酷狗精选歌单').trim(),
    subtitle:
      playCount >= 10000
        ? `${Math.round(playCount / 10000)} 万播放`
        : sp.songcount
          ? `${sp.songcount} 首歌曲`
          : '酷狗精选',
    description: typeof sp.intro === 'string' ? sp.intro.trim().slice(0, 500) : '',
    curator: String(sp.nickname || sp.username || '酷狗音乐'),
    trackCount: Number(sp.songcount || 0),
    artworkUrl: httpsUrl(sp.imgurl || sp.img),
  };
}

async function fetchJson(net, url) {
  const res = await net.request('api', { url, method: 'GET', headers: HEADERS });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`酷狗接口返回 HTTP ${res.status}`);
  }
  return JSON.parse(res.body);
}

module.exports = definePlugin({
  setup({ catalog, net }) {
    async function fetchRankSongs(rankId, rankTitle, fallbackCover) {
      const data = await fetchJson(
        net,
        `https://mobilecdnbj.kugou.com/api/v3/rank/song?version=9108&ranktype=1&plat=0&area_code=1&page=1&pagesize=30&rankid=${encodeURIComponent(rankId)}&with_res_tag=0&show_portrait_mv=1`
      );
      const info = data && data.data && Array.isArray(data.data.info) ? data.data.info : [];
      const tracks = info.map(mapSong).filter(Boolean);
      const playlist = {
        playlistId: `chart-${rankId}`,
        title: rankTitle || `酷狗榜单 #${rankId}`,
        subtitle: `${tracks.length} 首上榜`,
        description: '',
        curator: '酷狗排行榜',
        trackCount: Number((data && data.data && data.data.total) || tracks.length),
        artworkUrl: httpsUrl(fallbackCover) || (tracks[0] && tracks[0].artworkUrl),
      };
      return { playlist, tracks };
    }

    async function fetchRecommendPlaylists(limit) {
      const data = await fetchJson(net, 'https://m.kugou.com/plist/index&json=true?page=1');
      const info =
        data && data.plist && data.plist.list && Array.isArray(data.plist.list.info)
          ? data.plist.list.info
          : [];
      return info.slice(0, limit).map(mapSpecial).filter(Boolean);
    }

    catalog.register('kg', {
      async search({ query, cursor, limit }) {
        const keyword = String(query || '').trim();
        if (!keyword) return { items: [], nextCursor: null };
        const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 1;
        const pageSize = Math.min(Math.max(1, limit || 30), 30);
        const data = await fetchJson(
          net,
          `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(keyword)}&page=${page}&pagesize=${pageSize}&platform=WebFilter&format=json`
        );
        const rawLists = data && data.data && Array.isArray(data.data.lists) ? data.data.lists : [];
        // Flatten Grp[] and deduplicate by hash (exact mobile adapter behavior)
        const flattened = [];
        for (const row of rawLists) {
          flattened.push(row);
          if (Array.isArray(row && row.Grp)) flattened.push(...row.Grp);
        }
        const seen = new Set();
        const items = [];
        for (const row of flattened) {
          const mapped = mapSong(row);
          if (mapped && !seen.has(mapped.trackId)) {
            seen.add(mapped.trackId);
            items.push(mapped);
          }
        }
        const total = Number((data && data.data && data.data.total) || 0);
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
          let chartDefs = FALLBACK_RANKS;
          try {
            const listData = await fetchJson(
              net,
              'https://mobilecdnbj.kugou.com/api/v5/rank/list?version=9108&plat=0&showtype=2&parentid=0&apiver=6&area_code=1&withsong=1'
            );
            const raw =
              listData && listData.data && Array.isArray(listData.data.info)
                ? listData.data.info
                : [];
            const active = raw.filter((c) => String(c.isvol) === '1').slice(0, 6);
            if (active.length) {
              chartDefs = active.map((c) => ({
                id: String(c.rankid),
                title: String(c.rankname || `酷狗榜单 #${c.rankid}`),
                cover: c.imgurl || c.image || c.pic,
              }));
            }
          } catch {
            // use FALLBACK_RANKS
          }
          const ranks = await Promise.all(
            chartDefs.map(async (r) => {
              try {
                const { playlist, tracks } = await fetchRankSongs(r.id, r.title, r.cover);
                return { ...playlist, previewTracks: tracks.slice(0, 5) };
              } catch {
                return null;
              }
            })
          );
          return { items: ranks.filter(Boolean), nextCursor: null };
        }

        const [playlists, rankRes] = await Promise.all([
          fetchRecommendPlaylists(12).catch(() => []),
          fetchRankSongs('31308', '华语新歌榜').catch(() => ({ tracks: [] })),
        ]);
        return {
          items: [...playlists, ...(rankRes.tracks || []).slice(0, 12)],
          nextCursor: null,
        };
      },

      async getPlaylist({ playlistId, cursor, limit }) {
        const pidStr = String(playlistId);
        if (pidStr.startsWith('chart-')) {
          const rid = pidStr.slice(6);
          const meta = FALLBACK_RANKS.find((r) => r.id === rid);
          const { playlist, tracks } = await fetchRankSongs(rid, meta ? meta.title : undefined);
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
        const [infoRes, songsRes] = await Promise.all([
          fetchJson(
            net,
            `https://mobilecdnbj.kugou.com/api/v5/special/info?specialid=${encodeURIComponent(pidStr)}`
          ).catch(() => ({ data: {} })),
          fetchJson(
            net,
            `https://mobilecdnbj.kugou.com/api/v3/special/song?specialid=${encodeURIComponent(pidStr)}&page=${page}&pagesize=${pageSize}&plat=0&version=9108`
          ),
        ]);
        const meta = (infoRes && infoRes.data) || {};
        const info = songsRes && songsRes.data && Array.isArray(songsRes.data.info) ? songsRes.data.info : [];
        const items = info.map(mapSong).filter(Boolean);
        const total = Number((songsRes && songsRes.data && songsRes.data.total) || meta.songcount || items.length);
        const playlist = {
          playlistId: pidStr,
          title: String(meta.specialname || `酷狗歌单 #${pidStr}`).trim(),
          subtitle: `${total} 首歌曲`,
          description: String(meta.intro || '').trim().slice(0, 500),
          curator: String(meta.nickname || '酷狗音乐'),
          trackCount: total,
          artworkUrl: httpsUrl(meta.imgurl) || (items[0] && items[0].artworkUrl),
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
