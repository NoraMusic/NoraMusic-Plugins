const HEADERS = {
  Accept: 'application/json',
};

function httpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  let clean = url.trim().replace(/^http:\/\//i, 'https://');
  if (!clean.startsWith('https://')) return undefined;
  // Normalize NetEase cover query to 600y600 for crisp desktop display
  clean = clean.replace(/[?&]param=\d+y\d+/i, '');
  return clean;
}

function pickCover(row) {
  if (!row || typeof row !== 'object') return undefined;
  const album = row.al || row.album || {};
  const candidates = [
    album.picUrl,
    album.picUrlStr,
    album.blurPicUrl,
    row.picUrl,
    row.coverImgUrl,
    row.coverUrl,
  ];
  for (const c of candidates) {
    const u = httpsUrl(c);
    if (u) return u;
  }
  return undefined;
}

function mapTrack(song) {
  if (!song || song.id == null) return null;
  const id = String(song.id).trim();
  if (!id) return null;
  const rawArtists = Array.isArray(song.ar)
    ? song.ar
    : Array.isArray(song.artists)
      ? song.artists
      : [];
  const artists = rawArtists
    .map((a) => (a && typeof a.name === 'string' ? a.name.trim() : ''))
    .filter(Boolean);
  const albumObj = song.al || song.album || {};
  const album = typeof albumObj.name === 'string' && albumObj.name.trim() ? albumObj.name.trim() : undefined;
  const durationMs = Number.isFinite(song.dt)
    ? Math.round(song.dt)
    : Number.isFinite(song.duration)
      ? Math.round(song.duration)
      : undefined;
  const qualities = ['128k', '320k', 'flac'];
  if (song.hr || song.sq) qualities.push('flac24bit');

  return {
    platform: 'wy',
    trackId: id,
    title: String(song.name || '未知歌曲').trim(),
    artists: artists.length ? artists : ['未知艺人'],
    album,
    durationMs,
    artworkUrl: pickCover(song),
    qualities,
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

function mapPlaylist(pl) {
  if (!pl || pl.id == null) return null;
  const playCount = Number(pl.playCount || 0);
  const subtitle =
    playCount >= 100000000
      ? `${(playCount / 100000000).toFixed(1)} 亿播放`
      : playCount >= 10000
        ? `${Math.round(playCount / 10000)} 万播放`
        : pl.updateFrequency || (pl.trackCount ? `${pl.trackCount} 首歌曲` : '网易云精选');
  return {
    playlistId: String(pl.id),
    title: String(pl.name || '网易云歌单').trim(),
    subtitle,
    description: typeof pl.description === 'string' ? pl.description.trim().slice(0, 500) : '',
    curator: (pl.creator && pl.creator.nickname) || '网易云音乐',
    trackCount: Number.isFinite(pl.trackCount) ? pl.trackCount : 0,
    artworkUrl: httpsUrl(pl.coverImgUrl || pl.picUrl || pl.coverUrl),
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
    throw new Error(`网易云接口返回 HTTP ${res.status}`);
  }
  const data = JSON.parse(res.body);
  if (data && data.code !== undefined && Number(data.code) !== 200) {
    throw new Error(`网易云业务错误: ${data.code}`);
  }
  return data;
}

async function fetchSongDetails(net, ids) {
  if (!ids.length) return [];
  const encoded = encodeURIComponent(JSON.stringify(ids.map((x) => String(x))));
  const data = await fetchJson(net, `https://music.163.com/api/song/detail?ids=${encoded}`);
  const songs = Array.isArray(data && data.songs) ? data.songs : [];
  return songs.map(mapTrack).filter(Boolean);
}

module.exports = definePlugin({
  setup({ catalog, net }) {
    async function fetchPlaylistFull(playlistId) {
      const data = await fetchJson(
        net,
        `https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(playlistId)}&n=100000&s=0`
      );
      const pl = data && data.playlist ? data.playlist : null;
      if (!pl) throw new Error('未找到对应的网易云歌单');
      let tracks = (Array.isArray(pl.tracks) ? pl.tracks : []).map(mapTrack).filter(Boolean);
      const trackIds = (Array.isArray(pl.trackIds) ? pl.trackIds : [])
        .map((x) => (x && x.id != null ? String(x.id) : ''))
        .filter(Boolean);
      if (tracks.length === 0 && trackIds.length > 0) {
        tracks = await fetchSongDetails(net, trackIds.slice(0, 50));
      }
      return { playlist: mapPlaylist(pl), tracks, trackIds };
    }

    catalog.register('wy', {
      async search({ query, cursor, limit }) {
        const keyword = String(query || '').trim();
        if (!keyword) return { items: [], nextCursor: null };
        const offset = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
        const pageSize = Math.min(Math.max(1, limit || 30), 30);
        const body = `s=${encodeURIComponent(keyword)}&type=1&limit=${pageSize}&offset=${offset}`;
        const data = await fetchJson(net, 'https://music.163.com/api/search/get/web', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
        });
        const result = data && data.result ? data.result : {};
        const rawSongs = Array.isArray(result.songs) ? result.songs : [];
        let items = rawSongs.map(mapTrack).filter(Boolean);

        // Mobile adapter pattern: backfill missing covers via /api/song/detail
        const missingIds = items.filter((t) => !t.artworkUrl).map((t) => t.trackId);
        if (missingIds.length > 0) {
          try {
            const detailed = await fetchSongDetails(net, missingIds.slice(0, 30));
            const coverMap = new Map(detailed.map((t) => [t.trackId, t.artworkUrl]));
            items = items.map((t) => ({
              ...t,
              artworkUrl: t.artworkUrl || coverMap.get(t.trackId),
            }));
          } catch {
            // keep search results even if backfill fails
          }
        }

        const total = Number(result.songCount || 0);
        const nextOffset = offset + items.length;
        return {
          items,
          nextCursor: items.length > 0 && nextOffset < total ? String(nextOffset) : null,
        };
      },

      async discover({ section, limit }) {
        const count = Math.min(Math.max(8, limit || 16), 24);
        if (section === 'playlists') {
          const data = await fetchJson(
            net,
            `https://music.163.com/api/playlist/list?cat=%E5%85%A8%E9%83%A8&order=hot&offset=0&limit=${count}`
          );
          const playlists = (Array.isArray(data && data.playlists) ? data.playlists : [])
            .map(mapPlaylist)
            .filter(Boolean);
          return { items: playlists, nextCursor: null };
        }

        if (section === 'ranks') {
          const topData = await fetchJson(net, 'https://music.163.com/api/toplist');
          const topList = (Array.isArray(topData && topData.list) ? topData.list : []).slice(0, 6);
          const ranks = await Promise.all(
            topList.map(async (item) => {
              const base = mapPlaylist(item);
              if (!base) return null;
              try {
                const { tracks } = await fetchPlaylistFull(base.playlistId);
                return { ...base, previewTracks: tracks.slice(0, 5) };
              } catch {
                return { ...base, previewTracks: [] };
              }
            })
          );
          return { items: ranks.filter(Boolean), nextCursor: null };
        }

        // recommend: hot playlists + new songs from 新歌榜 (3779629)
        const [plData, newChart] = await Promise.all([
          fetchJson(
            net,
            'https://music.163.com/api/playlist/list?cat=%E5%85%A8%E9%83%A8&order=hot&offset=0&limit=12'
          ).catch(() => ({ playlists: [] })),
          fetchPlaylistFull('3779629').catch(() => ({ tracks: [] })),
        ]);
        const playlists = (Array.isArray(plData && plData.playlists) ? plData.playlists : [])
          .map(mapPlaylist)
          .filter(Boolean);
        return {
          items: [...playlists, ...(newChart.tracks || []).slice(0, 12)],
          nextCursor: null,
        };
      },

      async getPlaylist({ playlistId, cursor, limit }) {
        const { playlist, tracks, trackIds } = await fetchPlaylistFull(playlistId);
        const offset = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
        const size = Math.min(Math.max(1, limit || 50), 50);
        if (trackIds.length > tracks.length) {
          const pageIds = trackIds.slice(offset, offset + size);
          const pageTracks = await fetchSongDetails(net, pageIds);
          return {
            playlist,
            items: pageTracks,
            nextCursor: offset + pageIds.length < trackIds.length ? String(offset + pageIds.length) : null,
          };
        }
        const slice = tracks.slice(offset, offset + size);
        return {
          playlist,
          items: slice,
          nextCursor: offset + slice.length < tracks.length ? String(offset + slice.length) : null,
        };
      },
    });
  },
});
