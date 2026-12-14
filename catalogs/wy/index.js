// @nora-sdk-home
// @nora-sdk-lyrics
// @nora-sdk-playlistRef
// @nora-sdk-musicPages
const { button, feed, section, group, choices, roamMoods, pickRoamTracks, listPage, offset: readOffset, size: pageSize, slice, memo } = catalogHome;

const HEADERS = {
  Accept: 'application/json',
};

function httpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  const clean = url.trim().replace(/^\/\//, 'https://').replace(/^http:\/\//i, 'https://');
  if (!clean.startsWith('https://')) return undefined;
  if (/^https:\/\/p\d+\.music\.126\.net\/[^?#]+(?:[?&]param=\d+y\d+)?$/.test(clean)) {
    return `${clean.split('?')[0]}?param=400y400`;
  }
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

function createMusicPages(net) {
  const { id, credits, countLabel, dateLabel, subtitle, rows } = catalogMusic;
  const api = (path) => fetchJson(net, `https://music.163.com/api/${path}`);
  const albumFilters = [
    { id: 'ALL', label: '全部' },
    { id: 'ZH', label: '华语' },
    { id: 'EA', label: '欧美' },
    { id: 'JP', label: '日本' },
    { id: 'KR', label: '韩国' },
  ];
  const artistFilters = [
    { id: 'all', label: '全部', area: -1, type: -1 },
    { id: 'all-1', label: '男歌手', kind: '男歌手', area: -1, type: 1 },
    { id: 'all-2', label: '女歌手', kind: '女歌手', area: -1, type: 2 },
    { id: 'all-3', label: '组合', kind: '组合', area: -1, type: 3 },
    { id: '7-all', label: '华语歌手', region: '华语', area: 7, type: -1 },
    { id: '7-1', label: '华语男歌手', region: '华语', kind: '男歌手', area: 7, type: 1 },
    { id: '7-2', label: '华语女歌手', region: '华语', kind: '女歌手', area: 7, type: 2 },
    { id: '7-3', label: '华语组合', region: '华语', kind: '组合', area: 7, type: 3 },
    { id: '96-all', label: '欧美歌手', region: '欧美', area: 96, type: -1 },
    { id: '96-1', label: '欧美男歌手', region: '欧美', kind: '男歌手', area: 96, type: 1 },
    { id: '96-2', label: '欧美女歌手', region: '欧美', kind: '女歌手', area: 96, type: 2 },
    { id: '96-3', label: '欧美组合', region: '欧美', kind: '组合', area: 96, type: 3 },
    { id: '8-all', label: '日本歌手', region: '日本', area: 8, type: -1 },
    { id: '8-1', label: '日本男歌手', region: '日本', kind: '男歌手', area: 8, type: 1 },
    { id: '8-2', label: '日本女歌手', region: '日本', kind: '女歌手', area: 8, type: 2 },
    { id: '8-3', label: '日本组合', region: '日本', kind: '组合', area: 8, type: 3 },
    { id: '16-all', label: '韩国歌手', region: '韩国', area: 16, type: -1 },
    { id: '16-1', label: '韩国男歌手', region: '韩国', kind: '男歌手', area: 16, type: 1 },
    { id: '16-2', label: '韩国女歌手', region: '韩国', kind: '女歌手', area: 16, type: 2 },
    { id: '16-3', label: '韩国组合', region: '韩国', kind: '组合', area: 16, type: 3 },
  ];
  const mapAlbum = (row) => {
    const date = dateLabel(row?.publishTime);
    const upcoming = date && date > dateLabel(Date.now() + 8 * 3600_000);
    return {
      id: id(row?.id), title: row?.name, artworkUrl: pickCover(row), description: row?.description ?? row?.briefDesc,
      subtitle: subtitle(credits(row?.artists) || row?.artist?.name, date, upcoming && '待发行'),
    };
  };
  const artistAvatar = (row) => {
    const profile = httpsUrl(row?.img1v1Url);
    const alternate = httpsUrl(row?.picUrl);
    return String(row?.img1v1Id_str ?? row?.img1v1Id) === '0'
      ? alternate || profile
      : profile || alternate;
  };
  const mapArtist = (row) => ({
    id: id(row?.id), title: row?.name, artworkUrl: artistAvatar(row),
    description: row?.briefDesc, subtitle: subtitle(countLabel(row?.musicSize, '首歌曲'), countLabel(row?.albumSize, '张专辑')),
  });
  const loadDirectory = memo((query) => api(`artist/list?${query}`));
  const loadAlbum = memo(async (key) => {
    if (!id(key)) throw new Error('网易云专辑 ID 无效');
    const result = await api(`v1/album/${key}`);
    if (id(result.album?.id) !== key) throw new Error('未找到对应的网易云专辑');
    return result;
  });
  function paged(items, map, start, more) {
    return { items: items.map(map).filter(Boolean), nextCursor: items.length && more ? String(start + items.length) : null };
  }

  return catalogMusic.create({
    albumLabel: '新碟', albumFilters, artistFilters,
    async albums({ selection, cursor, limit }) {
      const area = albumFilters.some((f) => f.id === selection) ? selection : 'ALL';
      const start = readOffset(cursor);
      const data = await api(`album/new?area=${area}&limit=${limit}&offset=${start}&total=true`);
      const items = rows(data.albums, '网易云专辑列表格式已变化');
      return paged(items, mapAlbum, start, start + items.length < Number(data.total));
    },
    async artists({ selection, initial, cursor, limit }) {
      const filter = artistFilters.find((f) => f.id === selection) ?? artistFilters[0];
      const initialCode = initial && /^[A-Z]$/.test(initial) ? initial.charCodeAt(0) : -1;
      const start = readOffset(cursor);
      const data = await loadDirectory(`area=${filter.area}&type=${filter.type}&initial=${initialCode}&offset=${start}&limit=${limit}&total=true`);
      return { ...paged(rows(data.artists, '网易云歌手列表格式已变化'), mapArtist, start, data.more === true), initialHandled: true };
    },
    async album(key) {
      const data = await loadAlbum(key);
      return mapAlbum(data.album);
    },
    async artist(key) {
      if (!id(key)) throw new Error('网易云歌手 ID 无效');
      const data = await api(`artist/albums/${key}?offset=0&limit=1&total=true`);
      return mapArtist(data.artist);
    },
    async albumTracks({ selection, cursor, limit }) {
      const data = await loadAlbum(selection);
      // The detail response already returns tracks in disc and track order.
      return slice(rows(data.songs, '网易云专辑曲目格式已变化').map(mapTrack).filter(Boolean), readOffset(cursor), limit);
    },
    async artistTracks({ selection, cursor, limit }) {
      if (!id(selection)) throw new Error('网易云歌手 ID 无效');
      const start = readOffset(cursor);
      const data = await api(`v1/artist/songs?id=${selection}&offset=${start}&limit=${limit}&order=hot&total=true`);
      return paged(rows(data.songs, '网易云歌手歌曲格式已变化'), mapTrack, start, data.more === true);
    },
    async artistAlbums({ selection, cursor, limit }) {
      if (!id(selection)) throw new Error('网易云歌手 ID 无效');
      const start = readOffset(cursor);
      const data = await api(`artist/albums/${selection}?offset=${start}&limit=${limit}&total=true`);
      return paged(rows(data.hotAlbums, '网易云歌手专辑格式已变化'), mapAlbum, start, data.more === true);
    },
  });
}

module.exports = definePlugin({
  setup({ catalog, net }) {
    const musicPages = createMusicPages(net);
    const { tabs: navTabs } = musicPages;
    const playlistCache = new Map();
    const playlistCacheTtl = 3 * 60_000;

    function rememberPlaylist(playlistId, value) {
      const id = String(playlistId);
      const existing = playlistCache.get(id);
      const previous = existing?.expiresAt > Date.now() ? existing : undefined;
      const tracks = new Map(previous?.tracks || []);
      for (const track of value.tracks || []) tracks.set(track.trackId, track);
      const cached = {
        playlist: value.playlist || previous?.playlist,
        trackIds: value.trackIds || previous?.trackIds || [],
        tracks,
        expiresAt: Date.now() + playlistCacheTtl,
      };
      playlistCache.delete(id);
      playlistCache.set(id, cached);
      while (playlistCache.size > 20) playlistCache.delete(playlistCache.keys().next().value);
      return cached;
    }

    async function fetchPlaylistCategories() {
      const data = await fetchJson(net, 'https://music.163.com/api/playlist/catalogue');
      if (!Array.isArray(data.sub)) throw new Error('网易云歌单分类格式已变化');
      return data.sub.filter((row) => row?.name).map((row) => ({
        id: row.name, name: row.name, group: data.categories?.[row.category], hot: row.hot === true,
      }));
    }

    async function fetchPlaylists(limit, category = '全部', offset = 0) {
      const data = await fetchJson(net,
        `https://music.163.com/api/playlist/list?cat=${encodeURIComponent(category)}&order=hot&offset=${offset}&limit=${limit}`);
      if (!Array.isArray(data.playlists)) throw new Error('网易云歌单列表格式已变化');
      const next = offset + data.playlists.length;
      return {
        items: data.playlists.map(mapPlaylist).filter(Boolean),
        nextCursor: data.playlists.length && (typeof data.more === 'boolean' ? data.more : next < Number(data.total))
          ? String(next) : null,
      };
    }

    async function fetchPlaylistDetail(playlistId, trackLimit = 50) {
      const id = String(playlistId);
      const cached = playlistCache.get(id);
      if (cached && cached.expiresAt > Date.now()) {
        playlistCache.delete(id);
        playlistCache.set(id, cached);
        return {
          playlist: cached.playlist,
          tracks: [...cached.tracks.values()].slice(0, trackLimit),
          trackIds: cached.trackIds,
        };
      }
      const data = await fetchJson(
        net,
        `https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(id)}&n=${trackLimit}&s=0`
      );
      const pl = data && data.playlist ? data.playlist : null;
      if (!pl) throw new Error('未找到对应的网易云歌单');
      const tracks = (Array.isArray(pl.tracks) ? pl.tracks.slice(0, trackLimit) : []).map(mapTrack).filter(Boolean);
      const trackIds = (Array.isArray(pl.trackIds) ? pl.trackIds : [])
        .map((x) => (x && x.id != null ? String(x.id) : ''))
        .filter(Boolean);
      const playlist = mapPlaylist(pl);
      if (playlist && trackIds.length > playlist.trackCount) playlist.trackCount = trackIds.length;
      const cachedPlaylist = rememberPlaylist(id, { playlist, tracks, trackIds });
      return {
        playlist: cachedPlaylist.playlist,
        tracks: [...cachedPlaylist.tracks.values()].slice(0, trackLimit),
        trackIds: cachedPlaylist.trackIds,
      };
    }

    const loadCategories = memo(fetchPlaylistCategories, 1, 10 * 60_000);
    const loadHomePlaylists = memo(async () => (await fetchPlaylists(7)).items, 1);
    const loadCharts = memo(async () => {
      const data = await fetchJson(net, 'https://music.163.com/api/toplist');
      if (!Array.isArray(data.list)) throw new Error('网易云榜单列表暂不可用');
      return data.list.map(mapPlaylist).filter(Boolean);
    }, 1);

    catalog.register('wy', {
      resolvePlaylistRef: catalogPlaylistRef.createResolver({ platform: 'wy', net }),
      async getLyrics({ trackId }) {
        if (!/^\d+$/.test(trackId)) return null;
        const result = await fetchJson(net, `https://music.163.com/api/song/lyric?id=${trackId}&lv=1&kv=1&tv=-1&rv=1`);
        return catalogLyrics.lrc(result?.lrc?.lyric, result?.tlyric?.lyric);
      },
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

      async home({ pageId, selection, cursor, limit }) {
        const music = musicPages.home({ pageId, selection, cursor, limit });
        if (music) return music;
        switch (pageId) {
          case 'home': return { nodes: [
            navTabs('home'),
            feed('editorial', '精选推荐'),
            section('recommend', '精选歌单', [feed('featured', '精选歌单')], 'playlists', '全部分类'),
            section('hot-charts', '热门排行榜', [feed('charts-preview', '热门排行榜')], 'charts', '查看全部榜单'),
            section('new-music', '新歌速递', [feed('new-preview', '新歌')], 'charts', '前往排行榜'),
          ] };
          case 'charts-preview': {
            const charts = await loadCharts();
            return listPage(charts.slice(0, 3), { layout: 'grid', columns: 3 });
          }
          case 'editorial': {
            const items = await loadHomePlaylists();
            return listPage(items.slice(0, 3), { layout: 'grid', columns: 3, style: 'feature' });
          }
          case 'featured': {
            const items = await loadHomePlaylists();
            const rest = items.slice(3, 8);
            return listPage(rest.length >= 5 ? rest : items.slice(0, 5), { columns: 5 });
          }
          case 'new-preview': {
            const { tracks } = await fetchPlaylistDetail('3779629', 8);
            return listPage(tracks.slice(0, 8), { type: 'track', layout: 'grid', columns: 2, style: 'row' });
          }
          case 'new': {
            const result = await getPlaylist({ playlistId: '3779629', cursor, limit: pageSize(limit) });
            return { title: '网易云新歌榜', ...listPage(result.items, { type: 'track', layout: 'stack', nextCursor: result.nextCursor }) };
          }
          case 'playlists': return { title: '网易云歌单', nodes: [
            navTabs('playlists'),
            feed('playlist-filters', '分类', selection),
            feed('playlist-results', '歌单', selection),
          ] };
          case 'playlist-filters':
            return { nodes: [choices('playlists', '网易云歌单分类', selection, await loadCategories())] };
          case 'playlist-results': {
            const result = await fetchPlaylists(pageSize(limit), selection, readOffset(cursor));
            return listPage(result.items, { nextCursor: result.nextCursor, empty: '当前分类暂无歌单' });
          }
          case 'charts': {
            const result = slice(await loadCharts(), readOffset(cursor), pageSize(limit, 20));
            const page = listPage(result.items, { columns: 5, nextCursor: result.nextCursor });
            if (!cursor) page.nodes.unshift(navTabs('charts'));
            return { title: '网易云官方榜单', ...page };
          }
          case 'roam': return { title: '音乐漫游', nodes: [
            navTabs('roam'),
            roamMoods(selection),
            feed('roam-tracks', '漫游推荐', selection),
          ] };
          case 'roam-tracks': {
            const { tracks } = await fetchPlaylistDetail('3779629', 30);
            return listPage(pickRoamTracks(tracks, selection, 16), { type: 'track', layout: 'grid', columns: 2, style: 'row', empty: '暂无可漫游曲目' });
          }
          default: throw new Error('网易云页面不存在');
        }
      },

      getPlaylist,
    });

    async function getPlaylist({ playlistId, cursor, limit }) {
      const offset = readOffset(cursor);
      const size = pageSize(limit, 50);
      const { playlist, tracks, trackIds } = await fetchPlaylistDetail(playlistId, offset === 0 ? size : 1);
      if (trackIds.length > 0) {
        const pageIds = trackIds.slice(offset, offset + size);
        const cached = playlistCache.get(String(playlistId));
        const missingIds = pageIds.filter((id) => !cached?.tracks.has(id));
        const fetched = missingIds.length ? await fetchSongDetails(net, missingIds) : [];
        const updated = fetched.length ? rememberPlaylist(playlistId, { tracks: fetched }) : cached;
        return {
          playlist,
          items: pageIds.flatMap((id) => updated.tracks.has(id) ? [updated.tracks.get(id)] : []),
          nextCursor: pageIds.length && offset + pageIds.length < trackIds.length ? String(offset + pageIds.length) : null,
        };
      }
      return { playlist, ...slice(tracks, offset, size) };
    }
  },
});
