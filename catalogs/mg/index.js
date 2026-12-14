// @nora-sdk-home
// @nora-sdk-lyrics
// @nora-sdk-playlistRef
// @nora-sdk-musicPages
// @nora-sdk-artistInitial
const { button, feed, section, group, choices, roamMoods, pickRoamTracks, listPage, offset, size, slice, memo, persistentMemo } = catalogHome;

const HEADERS = {
  Accept: 'application/json',
};
const AVATAR_CACHE_KEY = 'artist-avatars';
const AVATAR_TTL = 30 * 24 * 60 * 60_000;
const AVATAR_MISS_TTL = 60 * 60_000;
const MAX_AVATAR_CACHE_ENTRIES = 1024;
const MAX_AVATAR_LOOKUPS = 6;
const AVATAR_JSON = {
  path: 'data.contents.*.contents.*', fields: ['img2', 'img3', 'img'],
  match: { field: 'view', value: 'ZJ-SingerDetail-Item' },
};

const FALLBACK_RANKS = [
  { id: '27553319', title: '咪咕尖叫新歌榜' },
  { id: '27186466', title: '咪咕尖叫热歌榜' },
  { id: '27553408', title: '咪咕尖叫原创榜' },
  { id: '23603982', title: '咪咕影视金曲榜' },
];

function httpsUrl(url, resize = true) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  let clean = url.trim();
  if (clean.startsWith('//')) clean = `https:${clean}`;
  else if (clean.startsWith('/')) clean = `https://d.musicapp.migu.cn${clean}`;
  clean = clean.replace(/^http:\/\//i, 'https://');
  if (resize && clean.includes('/data/oss/')) {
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
    lyricHints: lyricLinks(item),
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

function lyricUrl(value) {
  const url = httpsUrl(value);
  return /^https:\/\/[cd]\.musicapp\.migu\.cn\//i.test(url || '') ? url : undefined;
}

function lyricLinks(row) {
  const lrc = lyricUrl(row?.lrcUrl) ?? lyricUrl(row?.lyricUrl);
  const mrc = lyricUrl(row?.mrcUrl) ?? lyricUrl(row?.mrcurl);
  const trc = lyricUrl(row?.trcUrl);
  return lrc || mrc ? { lrc, mrc, trc } : undefined;
}

async function loadLyrics(net, links) {
  if (!links) return null;
  const read = async (url) => {
    const trusted = lyricUrl(url);
    if (!trusted) return '';
    const response = await net.request('api', { url: trusted });
    return response.status === 200 ? response.body : '';
  };
  const translation = links.trc ? read(links.trc).catch(() => '') : undefined;
  for (const url of [links.lrc, links.mrc]) {
    const primary = await read(url).catch(() => '');
    if (primary) {
      const lines = catalogLyrics.lrc(primary, await translation);
      if (lines) return lines;
    }
  }
  return null;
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

function createMusicPages(net, kv, loadIndex) {
  const { id, clean, countLabel, dateLabel, subtitle, rows, unique } = catalogMusic;
  const root = 'https://app.c.nf.migu.cn';
  const web = async (path) => (await fetchJson(net, `${root}/pc/bmw/${path}`)).data;
  const albumApi = (path) => fetchJson(net, `${root}/MIGUM3.0/resource/album/${path}`);

  // Other region lists can exceed the host's response limit. The server returns each category in one request.
  const artistFilters = [
    { id: 'huayu-nan', label: '华语男歌手', region: '华语', kind: '男歌手' }, { id: 'huayu-nv', label: '华语女歌手', region: '华语', kind: '女歌手' }, { id: 'huayu-group', label: '华语组合', region: '华语', kind: '组合' },
    { id: 'rihan-nan', label: '日韩男歌手', region: '日韩', kind: '男歌手' }, { id: 'rihan-nv', label: '日韩女歌手', region: '日韩', kind: '女歌手' }, { id: 'rihan-group', label: '日韩组合', region: '日韩', kind: '组合' },
  ];
  const mapAlbum = (row) => ({
    // Digital releases use a different ID and detail contract.
    id: String(row?.resType) === '0' ? id(row?.resId, /^[1-9]\d{0,14}$/) : '',
    title: row?.txt, artworkUrl: httpsUrl(row?.img), subtitle: clean(row?.txt2).replace(/\|/g, '、'),
  });
  const artistAvatar = (value) => httpsUrl(value, false);
  const mapArtist = (row) => ({ id: id(row?.resId), title: clean(row?.txt), artworkUrl: artistAvatar(row?.img) });
  const contents = (data) => rows(data?.contents, '咪咕目录列表格式已变化');
  const children = (data) => contents(data).flatMap((section) => section?.contents ?? []);

  function validate(key) {
    if (!id(key)) throw new Error('咪咕目录 ID 无效');
    return key;
  }

  const listArtists = persistentMemo(kv, 'artist-directories-v1', async (category) => {
    if (!artistFilters.some(({ id }) => id === category)) throw new Error('咪咕歌手分类无效');
    return unique(contents(await web(`singer-index/list/v1.0?tab=${category}`)).map(mapArtist)).filter(({ title }) => title);
  }, { maximum: artistFilters.length });
  const profilePath = (key) => `singer/info/v1.1?singerId=${validate(key)}`;
  const loadArtist = memo(async (key) => {
    const items = children(await web(profilePath(key)));
    const entry = items.find((row) => row?.view === 'ZJ-SingerDetail-Item');
    const artistId = id(clean(entry?.action).match(/[?&]id=(\d+)(?:&|$)/)?.[1]);
    if (artistId !== key) throw new Error('未找到对应的咪咕歌手');
    return {
      id: artistId, title: entry.txt,
      artworkUrl: [entry.img2, entry.img3, entry.img].map(artistAvatar).find(Boolean),
      subtitle: subtitle(countLabel(items.find((row) => row?.action === 'song')?.txt2, '首歌曲'),
        countLabel(items.find((row) => row?.action === 'album')?.txt2, '张专辑')),
    };
  });
  let savedAvatars;
  function loadAvatars() {
    return savedAvatars ??= kv.get(AVATAR_CACHE_KEY).catch(() => undefined)
      .then((saved) => new Map(Array.isArray(saved) ? saved : []));
  }

  async function artistPage(items, start, limit, deadline) {
    const artistAvatars = await loadAvatars();
    const visible = [];
    const candidates = [];
    const now = Date.now();
    for (const item of items.slice(start, start + limit)) {
      const cached = artistAvatars.get(item.id);
      if (cached?.expiresAt > now) {
        visible.push({ ...item, artworkUrl: cached.artworkUrl || item.artworkUrl });
        continue;
      }
      if (candidates.length === MAX_AVATAR_LOOKUPS) break;
      const card = { ...item };
      visible.push(card);
      candidates.push(card);
    }

    const time = Math.min(2200, deadline - Date.now() - 250);
    if (candidates.length && time > 0) {
      let accepting = true;
      let changed = false;
      let timer;
      const cutoff = new Promise((resolve) => { timer = setTimeout(resolve, time); });
      const fill = async () => {
        for (let i = 0; i < candidates.length && accepting; i += 2) {
          await Promise.all(candidates.slice(i, i + 2).map(async (card) => {
            const artist = await loadArtist(card.id).catch(() => undefined);
            if (!accepting || !artist) return;
            if (artist.artworkUrl) card.artworkUrl = artist.artworkUrl;
            artistAvatars.delete(card.id);
            artistAvatars.set(card.id, {
              artworkUrl: artist.artworkUrl,
              expiresAt: Date.now() + (artist.artworkUrl ? AVATAR_TTL : AVATAR_MISS_TTL),
            });
            changed = true;
          }));
        }
      };
      await Promise.race([fill(), cutoff]);
      accepting = false;
      clearTimeout(timer);
      if (changed) {
        for (const [key, value] of artistAvatars) {
          if (value.expiresAt <= now) artistAvatars.delete(key);
        }
        while (artistAvatars.size > MAX_AVATAR_CACHE_ENTRIES) artistAvatars.delete(artistAvatars.keys().next().value);
        // The desktop host caches the image bytes. Persist the resolved URLs across restarts.
        await kv.set(AVATAR_CACHE_KEY, [...artistAvatars]).catch(() => {});
      }
    }
    const next = start + visible.length;
    return { items: visible, nextCursor: next < items.length ? String(next) : null, initialHandled: true };
  }

  const loadReleases = memo(async () =>
    unique(children((await loadIndex()).data).filter((row) => row?.view === 'ZJ-Album-Item').map(mapAlbum)), 1);
  const loadAlbumSongs = memo(async (key) => {
    const [albumId, page] = key.split(':');
    return (await albumApi(`song/v2.0?albumId=${validate(albumId)}&pageNo=${page}&pageSize=24`)).data;
  });
  const loadArtistSongs = memo((key) => {
    const [artistId, page] = key.split(':');
    return web(`singer/song/v1.0?pageNo=${page}&singerId=${validate(artistId)}&type=1`);
  });
  const loadArtistReleases = memo((key) => {
    const [artistId, page] = key.split(':');
    return web(`singer/album/v1.0?pageNo=${page}&singerId=${validate(artistId)}`);
  });

  async function page({ selection, cursor, limit }, load, unpack) {
    const [rawPage, rawStart] = String(cursor ?? '').split(':');
    const current = offset(rawPage, 1);
    const start = offset(rawStart);
    const { items, more } = unpack(await load(`${validate(selection)}:${current}`));
    const { items: visible, nextCursor } = slice(items, start, limit);
    return {
      items: visible,
      nextCursor: nextCursor !== null ? `${current}:${nextCursor}` : more ? `${current + 1}:0` : null,
    };
  }

  return catalogMusic.create({
    albumLabel: '新碟',
    albumScope: '咪咕新碟推荐列表（不提供地区筛选与发行日期）。',
    artistFilters,
    artistScope: '咪咕歌手目录仅开放华语与日韩分类。', artistScope: '当前收录华语和日韩歌手。',
    async albums({ cursor, limit }) {
      return slice(await loadReleases(), offset(cursor), limit);
    },
    async artists({ selection, initial, cursor, limit, deadline = Date.now() + 4500, artworkJsonLookup }) {
      const artists = await listArtists(selection);
      const matches = initial ? artists.filter(({ title }) => catalogArtistInitial(title) === initial) : artists;
      const start = offset(cursor);
      if (!artworkJsonLookup) return artistPage(matches, start, limit, deadline);

      const page = slice(matches, start, limit);
      const avatars = await loadAvatars();
      const now = Date.now();
      return {
        ...page, initialHandled: true,
        items: page.items.map((item) => {
          const avatar = avatars.get(item.id);
          if (avatar?.expiresAt > now) return { ...item, artworkUrl: avatar.artworkUrl || item.artworkUrl };
          return {
            ...item,
            artworkLookupUrl: `${root}/pc/bmw/${profilePath(item.id)}`,
            artworkLookupJson: AVATAR_JSON,
          };
        }),
      };
    },
    async album(key) {
      const { data } = await albumApi(`v2.0?albumId=${validate(key)}`);
      return {
        id: id(data?.albumId), title: data?.title, artworkUrl: httpsUrl(data?.imgItems?.[0]?.img),
        subtitle: subtitle(clean(data?.singer).replace(/\|/g, '、'), dateLabel(data?.publishDate), countLabel(data?.totalCount, '首歌曲')),
        description: data?.summary,
      };
    },
    artist: loadArtist,
    albumTracks(input) {
      return page(input, loadAlbumSongs, (data) => ({
        items: rows(data?.songList, '咪咕专辑曲目格式已变化').map(mapSong).filter(Boolean),
        more: data?.hasNext === true,
      }));
    },
    artistTracks(input) {
      return page(input, loadArtistSongs, (data) => ({
        items: children(data).map((row) => mapSong(row?.songItem)).filter(Boolean),
        more: Boolean(data?.header?.nextPageUrl),
      }));
    },
    artistAlbums(input) {
      return page(input, loadArtistReleases, (data) => ({
        items: unique(contents(data).map(mapAlbum)),
        more: Boolean(data?.header?.nextPageUrl),
      }));
    },
  });
}

module.exports = definePlugin({
  setup({ catalog, net, kv }) {
    const loadIndex = memo(() => fetchJson(net,
      'https://app.u.nf.migu.cn/pc/bmw/page-data/music-index-show/v2.0?templateVersion=1'), 1);
    const musicPages = createMusicPages(net, kv, loadIndex);
    const { tabs: navTabs } = musicPages;
    const plaza = 'https://app.c.nf.migu.cn/pc/v1.0/template/musiclistplaza';
    const rankCache = new Map();
    const rankCacheTtl = 2 * 60_000;

    async function fetchPlaylistCategories() {
      const { data } = await fetchJson(net, `${plaza}-taglist/release`);
      if (!Array.isArray(data)) throw new Error('咪咕歌单分类格式已变化');
      return data.flatMap((group, index) => (group.content || []).flatMap(({ texts }) => texts?.[1] && texts?.[0] ? [{
        id: String(texts[1]), name: texts[0], group: group.header?.title, hot: index === 0,
      }] : []));
    }

    async function fetchCategoryPlaylists(categoryId, page) {
      const { data } = await fetchJson(net,
        `${plaza}-listbytag/release?pageNumber=${page}&templateVersion=2&tagId=${encodeURIComponent(categoryId)}`);
      const rows = [];
      function collect(children) {
        for (const row of children) {
          if (Array.isArray(row?.contents)) collect(row.contents);
          else if (String(row?.resType) === '2021') rows.push(row);
        }
      }
      if (Array.isArray(data?.contents)) collect(data.contents);
      else if (Array.isArray(data?.contentItemList)) {
        for (const section of data.contentItemList) {
          for (const card of section?.itemList || []) {
            if (card?.logEvent?.contentId != null) {
              rows.push({ resId: card.logEvent.contentId, txt: card.title, img: card.imageUrl });
            }
          }
        }
      } else throw new Error('咪咕分类歌单格式已变化');

      const seen = new Set();
      const items = rows.flatMap((row) => {
        if (!row.resId || !row.txt) return [];
        const id = String(row.resId);
        if (seen.has(id)) return [];
        seen.add(id);
        return [{ playlistId: id, title: row.txt, curator: '咪咕音乐', artworkUrl: httpsUrl(row.img) }];
      });
      return {
        items,
        nextCursor: rows.length && typeof data.nextPageUrl === 'string' && data.nextPageUrl.trim() ? String(page + 1) : null,
      };
    }

    async function fetchRankDetail(columnId, fallbackTitle, fallbackCover) {
      const id = String(columnId);
      const cached = rankCache.get(id);
      if (cached && cached.expiresAt > Date.now()) {
        rankCache.delete(id);
        rankCache.set(id, cached);
        return cached;
      }
      const data = await fetchJson(
        net,
        `https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/querycontentbyId.do?columnId=${encodeURIComponent(id)}&needAll=1`
      );
      const info = data.columnInfo;
      if (!Array.isArray(info?.contents)) throw new Error('咪咕榜单曲目暂不可用');
      const contents = info.contents;
      const tracks = contents.map(mapSong).filter(Boolean);
      const playlist = {
        playlistId: `chart-${columnId}`,
        title: String(info.title || info.columnName || fallbackTitle || `咪咕榜单 #${columnId}`).trim(),
        subtitle: `${tracks.length} 首上榜`,
        description: typeof info.columnDes === 'string' ? info.columnDes.trim().slice(0, 500) : '',
        curator: '咪咕音乐榜',
        trackCount: tracks.length,
        artworkUrl: httpsUrl(info.picUrl || fallbackCover) || (tracks[0] && tracks[0].artworkUrl),
      };
      const result = { playlist, tracks, expiresAt: Date.now() + rankCacheTtl };
      rankCache.delete(id);
      rankCache.set(id, result);
      while (rankCache.size > 12) rankCache.delete(rankCache.keys().next().value);
      return result;
    }

    const loadRecommendations = memo(async () => {
      const data = await loadIndex();
      const outer = data.data?.contents;
      if (!Array.isArray(outer)) throw new Error('咪咕推荐歌单暂不可用');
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
      return playlists;
    }, 1);
    const loadCategories = memo(fetchPlaylistCategories, 1, 10 * 60_000);
    const loadRankMenu = memo(async () => {
      const { data } = await fetchJson(net, 'https://app.c.nf.migu.cn/pc/bmw/rank/rank-index/v1.0');
      const ranks = new Map();
      collectRankObjects(data, ranks);
      if (!ranks.size) throw new Error('咪咕榜单列表暂不可用');
      return [...ranks.values()];
    }, 1);
    const loadPlaylistMeta = memo((id) =>
      fetchJson(net, `https://c.musicapp.migu.cn/MIGUM3.0/resource/playlist/v2.0?playlistId=${encodeURIComponent(id)}`));

    catalog.register('mg', {
      resolvePlaylistRef: catalogPlaylistRef.createResolver({ platform: 'mg', net }),
      async getLyrics({ trackId, lyricHints, sourceBindings }) {
        const fromHints = await loadLyrics(net, lyricHints).catch(() => null);
        if (fromHints) return fromHints;
        // Desktop's historical track key is a copyright ID. The detail API takes songId.
        const songId = String(sourceBindings?.lx?.songId ?? trackId);
        if (!/^\d+$/.test(songId)) return null;
        const result = await fetchJson(net, `https://app.u.nf.migu.cn/MIGUM3.0/resource/song/by-songids/v2.0?songId=${songId}`);
        const song = Array.isArray(result?.data) && result.data.find((item) =>
          String(item?.songId ?? item?.id) === songId || String(item?.copyrightId) === trackId);
        return loadLyrics(net, lyricLinks(song));
      },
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

      async home({ pageId, selection, cursor, limit, artworkJsonLookup }, operation) {
        const music = musicPages.home({ pageId, selection, cursor, limit, artworkJsonLookup, deadline: operation?.deadline });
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
            const ranks = await loadRankMenu().catch(() => FALLBACK_RANKS);
            return listPage(ranks.slice(0, 3).map(({ id, title, cover }) => ({
              playlistId: `chart-${id}`, title, curator: '咪咕音乐榜', artworkUrl: httpsUrl(cover),
            })), { columns: 3 });
          }
          case 'editorial': {
            const items = await loadRecommendations();
            return listPage(items.slice(0, 3), { layout: 'grid', columns: 3, style: 'feature' });
          }
          case 'featured': {
            const items = await loadRecommendations();
            const rest = items.slice(3, 8);
            return listPage(rest.length >= 5 ? rest : items.slice(0, 5), { columns: 5 });
          }
          case 'new':
          case 'new-preview': {
            const preview = pageId === 'new-preview';
            const { tracks } = await fetchRankDetail('27553319', '咪咕尖叫新歌榜');
            const result = slice(tracks, offset(cursor), preview ? 8 : size(limit));
            return { title: preview ? undefined : '咪咕尖叫新歌榜', ...listPage(result.items, {
              type: 'track', layout: preview ? 'grid' : 'stack', columns: preview ? 2 : undefined, style: 'row',
              nextCursor: preview ? null : result.nextCursor,
            }) };
          }
          case 'playlists': return { title: '咪咕歌单', nodes: [
            navTabs('playlists'),
            feed('playlist-filters', '分类', selection),
            feed('playlist-results', '歌单', selection),
          ] };
          case 'playlist-filters':
            return { nodes: [choices('playlists', '咪咕歌单分类', selection, await loadCategories())] };
          case 'playlist-results': {
            const result = selection
              ? await fetchCategoryPlaylists(selection, offset(cursor, 1))
              : slice(await loadRecommendations(), offset(cursor), size(limit));
            return listPage(result.items, { nextCursor: result.nextCursor, empty: '当前分类暂无歌单' });
          }
          case 'charts': {
            const ranks = await loadRankMenu().catch(() => FALLBACK_RANKS);
            const result = slice(ranks, offset(cursor), size(limit, 20));
            const page = listPage(result.items.map(({ id, title, cover }) => ({
              playlistId: `chart-${id}`, title, curator: '咪咕音乐榜', artworkUrl: httpsUrl(cover),
            })), { columns: 5, nextCursor: result.nextCursor });
            if (!cursor) page.nodes.unshift(navTabs('charts'));
            return { title: '咪咕音乐榜', ...page };
          }
          case 'roam': return { title: '音乐漫游', nodes: [
            navTabs('roam'),
            roamMoods(selection),
            feed('roam-tracks', '漫游推荐', selection),
          ] };
          case 'roam-tracks': {
            const { tracks } = await fetchRankDetail('27553319', '咪咕尖叫新歌榜');
            return listPage(pickRoamTracks(tracks, selection, 16), { type: 'track', layout: 'grid', columns: 2, style: 'row', empty: '暂无可漫游曲目' });
          }
          default: throw new Error('咪咕页面不存在');
        }
      },

      async getPlaylist({ playlistId, cursor, limit }) {
        const pidStr = String(playlistId);
        if (pidStr.startsWith('chart-')) {
          const cid = pidStr.slice(6);
          const menu = await loadRankMenu().catch(() => FALLBACK_RANKS);
          const meta = [...menu, ...FALLBACK_RANKS].find((r) => r.id === cid);
          const { playlist, tracks } = await fetchRankDetail(cid, meta?.title, meta?.cover);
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
          loadPlaylistMeta(pidStr).catch(() => ({ data: {} })),
          fetchJson(
            net,
            `https://app.c.nf.migu.cn/MIGUM3.0/resource/playlist/song/v2.0?playlistId=${encodeURIComponent(pidStr)}&pageNo=${page}&pageSize=${pageSize}`
          ),
        ]);
        const meta = (detailRes && detailRes.data) || {};
        const songBox = (songsRes && songsRes.data) || {};
        const list = songBox.songList;
        if (!Array.isArray(list)) throw new Error('咪咕歌单曲目暂不可用');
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
          nextCursor: list.length > 0 && page * pageSize < total ? String(page + 1) : null,
        };
      },
    });
  },
});
