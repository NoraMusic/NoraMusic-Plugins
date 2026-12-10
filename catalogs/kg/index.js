// @nora-sdk-home
// @nora-sdk-lyrics
// @nora-sdk-playlistRef
// @nora-sdk-musicPages
const { button, feed, section, group, choices, roamMoods, pickRoamTracks, listPage, offset, size, slice, memo } = catalogHome;

const HEADERS = {
  Accept: 'application/json',
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 11_0 like Mac OS X) AppleWebKit/604.1.38 Version/11.0 Mobile/15A372 Safari/604.1',
  Referer: 'https://m3ws.kugou.com/share/index.php',
};

const FALLBACK_RANKS = [
  { id: '6666', title: '飙升榜' },
  { id: '8888', title: '酷狗 TOP500' },
  { id: '31308', title: '内地榜' },
  { id: '74534', title: '新歌榜' },
];
const NEW_RANK_ID = '74534';
const KUGOU_API = 'https://mobiles.kugou.com';
const GATEWAY = 'https://gateway.kugou.com';
const APP_ID = 1005;
const CLIENT_VERSION = 20489;
// The public mobile catalog uses this anonymous request format, without account credentials.
const REQUEST_SALT = 'OIlwieks28dk2k092lksi2UIkp';

function httpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  const clean = url
    .trim()
    .replace(/\{size\}/gi, '400')
    .replace(/^\/\//, 'https://')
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
  if (row.HQFileHash || row['320hash'] || row.hash_320) qualities.push('320k');
  if (row.SQFileHash || row.sqhash || row.hash_flac) qualities.push('flac');
  if (row.ResFileHash) qualities.push('flac24bit');
  if (qualities.length === 1) qualities.push('320k', 'flac');

  return {
    platform: 'kg',
    trackId: hash,
    title,
    artists: artists.length ? artists : ['未知艺人'],
    album: String(row.AlbumName || row.remark || '').trim() || undefined,
    durationMs: durationSec > 0 ? durationSec * 1000 : undefined,
    artworkUrl: [row.Image, row.imgurl, row.image, row.pic, row.album_sizable_cover, row.trans_param?.union_cover].map(httpsUrl).find(Boolean),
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
  const id = String(sp?.specialid || '');
  if (!/^[1-9]\d*$/.test(id)) return null;
  const playCount = Number(sp.playcount || sp.play_count || 0);
  return {
    playlistId: id,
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
    artworkUrl: [sp.imgurl, sp.img, sp.flexible_cover].map(httpsUrl).find(Boolean),
  };
}

function mapRankPreview(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 10).flatMap((row) => {
    const title = String(row?.name || row?.songname || '').trim();
    if (!title) return [];
    return [{ title, artistText: String(row?.author || '').trim() }];
  });
}

async function fetchJson(net, url, body, headers) {
  const res = await net.request('api', body === undefined
    ? { url, method: 'GET', headers: HEADERS }
    : { url, method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json', ...headers }, body });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`酷狗接口返回 HTTP ${res.status}`);
  }
  return JSON.parse(res.body);
}

function readData(root) {
  if (Number(root?.status) !== 1 || Number(root.errcode ?? root.err_code ?? root.error_code ?? 0) !== 0 || !root.data) {
    throw new Error('酷狗音乐目录暂不可用');
  }
  return root.data;
}

function createMusicPages(net) {
  const { id, countLabel, dateLabel, rows, subtitle } = catalogMusic;
  const api = async (path, params = '') => readData(await fetchJson(net,
    `${KUGOU_API}/api/v3/${path}?version=9108&plat=0${params ? `&${params}` : ''}`));
  const artistFilters = [
    { id: '88', label: '全部' },
    { id: '1', label: '华语男歌手' }, { id: '2', label: '华语女歌手' }, { id: '3', label: '华语组合' },
    { id: '4', label: '日韩男歌手' }, { id: '5', label: '日韩女歌手' }, { id: '6', label: '日韩组合' },
    { id: '7', label: '欧美男歌手' }, { id: '8', label: '欧美女歌手' }, { id: '9', label: '欧美组合' },
  ];
  const mapAlbum = (row) => ({
    id: id(row?.albumid), title: row?.albumname, artworkUrl: httpsUrl(row?.imgurl),
    subtitle: subtitle(row?.singername, dateLabel(row?.publishtime)), description: row?.intro,
  });
  const mapArtist = (row) => ({
    id: id(row?.singerid), title: row?.singername, artworkUrl: httpsUrl(row?.imgurl),
    subtitle: subtitle(countLabel(row?.songcount, '首歌曲'), countLabel(row?.albumcount, '张专辑')),
    description: row?.intro || row?.profile,
  });
  const loadAlbum = memo(async (key) => mapAlbum(await api('album/info', `albumid=${validate(key)}`)));

  function validate(key) {
    if (!id(key)) throw new Error('酷狗目录 ID 无效');
    return key;
  }

  async function paged(path, params, { cursor, limit }, map) {
    const page = offset(cursor, 1);
    const data = await api(path, `${params}&page=${page}&pagesize=${limit}`);
    const list = rows(data.info, '酷狗目录列表格式已变化');
    return {
      items: list.map(map).filter(Boolean),
      nextCursor: list.length && page * limit < Number(data.total) ? String(page + 1) : null,
    };
  }

  return catalogMusic.create({
    albumLabel: '新碟', artistFilters,
    async albums({ cursor, limit }) {
      // The upstream catalog can repeat a page. Carry its IDs across requests to stop repeated results.
      const [rawPage, previous = ''] = String(cursor ?? '').split(':');
      const page = offset(rawPage, 1);
      const pageSize = Math.min(limit, 20);
      const data = await api('album/list', `type=1&page=${page}&pagesize=${pageSize}`);
      const list = rows(data.info, '酷狗专辑列表格式已变化');
      const seen = new Set(previous.split(','));
      const items = list.map(mapAlbum).filter((item) => item.id && !seen.has(item.id));
      return {
        items,
        nextCursor: items.length && page * pageSize < Number(data.total)
          ? `${page + 1}:${list.map((row) => id(row?.albumid)).filter(Boolean).join(',')}` : null,
      };
    },
    async artists(input) {
      if (!artistFilters.some((filter) => filter.id === input.selection)) throw new Error('酷狗歌手分类无效');
      return paged('singer/list', `classid=${input.selection}`, input, mapArtist);
    },
    album: loadAlbum,
    async artist(key) {
      return mapArtist(await api('singer/info', `singerid=${validate(key)}`));
    },
    async albumTracks(input) {
      const meta = await loadAlbum(input.selection);
      return paged('album/song', `albumid=${validate(input.selection)}`, input, (row) => {
        const track = mapSong({ ...row, AlbumName: meta.title });
        if (track && !track.artworkUrl) track.artworkUrl = meta.artworkUrl;
        return track;
      });
    },
    artistTracks(input) {
      return paged('singer/song', `singerid=${validate(input.selection)}`, input, (row) =>
        mapSong({ ...row, AlbumName: row?.album_name }));
    },
    artistAlbums(input) {
      return paged('singer/album', `singerid=${validate(input.selection)}`, input, mapAlbum);
    },
  });
}

module.exports = definePlugin({
  setup({ catalog, net, crypto, binary }) {
    const musicPages = createMusicPages(net);
    const { tabs: navTabs } = musicPages;
    let ranksCache;

    function gateway(path, buildBody, headers) {
      const clienttime = Math.floor(Date.now() / 1000);
      const params = { appid: APP_ID, clientver: CLIENT_VERSION, clienttime, dfid: '-', mid: '0', uuid: '-' };
      const body = JSON.stringify(buildBody(clienttime));
      const fields = Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join('');
      const signature = crypto.md5(`${REQUEST_SALT}${fields}${body}${REQUEST_SALT}`);
      const query = Object.entries({ ...params, signature }).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
      return fetchJson(net, `${GATEWAY}${path}?${query}`, body, headers).then(readData);
    }

    async function fetchPlaylistCategories() {
      const groups = await gateway('/pubsongs/v1/get_tags_by_type', () => ({ tag_type: 'collection', tag_id: 0, source: 3 }));
      if (!Array.isArray(groups)) throw new Error('酷狗歌单分类格式已变化');
      return groups.flatMap((group) => (group.son || []).flatMap((row) => row?.tag_id && row.tag_name ? [{
        id: String(row.tag_id), name: row.tag_name, group: group.tag_name,
      }] : []));
    }

    async function fetchCategoryPlaylists(categoryId, page, limit) {
      if (!/^\d+$/.test(categoryId)) throw new Error('酷狗歌单分类无效');
      const data = await gateway('/v2/special_recommend', (clienttime) => ({
        appid: APP_ID, mid: '0', clientver: CLIENT_VERSION, platform: 'android', clienttime,
        userid: 0, module_id: 1, page, pagesize: limit,
        key: crypto.md5(`${APP_ID}${REQUEST_SALT}${CLIENT_VERSION}${clienttime}`),
        special_recommend: {
          categoryid: Number(categoryId), withtag: 1, withsong: 0, sort: 1,
          ugc: 1, is_selected: 0, withrecommend: 1, area_code: 1,
        },
        req_multi: 1, retrun_min: 5, return_special_falg: 1,
      }), { 'X-Router': 'specialrec.service.kugou.com' });
      if (!Array.isArray(data.special_list)) throw new Error('酷狗分类歌单格式已变化');
      return {
        items: data.special_list.map(mapSpecial).filter(Boolean),
        nextCursor: data.special_list.length && (data.has_next === true || Number(data.has_next) === 1) ? String(page + 1) : null,
      };
    }

    async function loadRanks() {
      if (ranksCache && ranksCache.expires > Date.now()) return ranksCache.items;
      const data = readData(await fetchJson(net,
        `${KUGOU_API}/api/v5/rank/list?version=9108&plat=0&showtype=2&parentid=0&apiver=6&area_code=1&withsong=1`));
      if (!Array.isArray(data.info)) throw new Error('酷狗榜单列表格式已变化');
      const items = data.info.filter((row) => String(row?.isvol) === '1' && row.rankid).map((row) => ({
        id: String(row.rankid), title: row.rankname, cover: row.imgurl || row.image || row.pic,
        description: row.intro,
        previewTracks: mapRankPreview(row.songinfo),
      }));
      if (!items.length) throw new Error('酷狗榜单列表为空');
      ranksCache = { items, expires: Date.now() + 5 * 60_000 };
      return items;
    }

    function mapRank(rank, tracks = [], total = tracks.length) {
      return {
        playlistId: `chart-${rank.id}`,
        title: rank.title || `酷狗榜单 #${rank.id}`,
        subtitle: total ? `${total} 首上榜` : '',
        description: String(rank.description || '').slice(0, 2000),
        curator: '酷狗排行榜',
        trackCount: total,
        artworkUrl: httpsUrl(rank.cover) || tracks[0]?.artworkUrl,
      };
    }

    async function fetchRankSongs(rankId, page, pageSize) {
      const data = readData(await fetchJson(
        net,
        `${KUGOU_API}/api/v3/rank/song?version=9108&ranktype=1&plat=0&area_code=1&page=${page}&pagesize=${pageSize}&rankid=${encodeURIComponent(rankId)}&with_res_tag=0&show_portrait_mv=1`
      ));
      if (!Array.isArray(data.info)) throw new Error('酷狗榜单曲目格式已变化');
      const tracks = data.info.map(mapSong).filter(Boolean);
      const total = Number(data.total ?? tracks.length);
      return { tracks, total, hasMore: data.info.length > 0 && page * pageSize < total };
    }

    const loadRecommendations = memo(async (page) => {
      const data = await fetchJson(net, `https://m.kugou.com/plist/index&json=true?page=${page}`);
      const list = data.plist?.list;
      if (!Array.isArray(list?.info)) throw new Error('酷狗推荐歌单格式已变化');
      return {
        items: list.info.map(mapSpecial).filter(Boolean),
        nextCursor: list.info.length && (list.has_next === true || Number(list.has_next) === 1) ? String(page + 1) : null,
      };
    });
    const loadCategories = memo(fetchPlaylistCategories, 1, 10 * 60_000);
    const loadPlaylistMeta = memo((id) => fetchJson(net, `${KUGOU_API}/api/v5/special/info?specialid=${id}`).then(readData));

    catalog.register('kg', {
      resolvePlaylistRef: catalogPlaylistRef.createResolver({ platform: 'kg', net }),
      async getLyrics({ trackId, title, artists, durationMs }) {
        const hash = normalizeHash(trackId);
        if (!hash) return null;
        const endpoint = 'https://lyrics.kugou.com';
        const search = catalogLyrics.query({
          ver: 1, man: 'yes', client: 'pc', keyword: `${title} ${artists.join(' ')}`,
          hash, timelength: durationMs ?? 0, lrctxt: 1,
        });
        const result = await fetchJson(net, `${endpoint}/search?${search}`);
        if (Number(result?.errcode) !== 200 || !Array.isArray(result.candidates)) throw new Error('酷狗歌词搜索失败');
        const candidate = result.candidates.find((item) => item?.id && item.accesskey);
        if (!candidate) return null;
        const download = catalogLyrics.query({
          ver: 1, client: 'pc', id: candidate.id, accesskey: candidate.accesskey, fmt: 'lrc', charset: 'utf8',
        });
        const lyric = await fetchJson(net, `${endpoint}/download?${download}`);
        if (Number(lyric?.error_code) !== 0) throw new Error('酷狗歌词下载失败');
        if (!lyric.content) return null;
        return catalogLyrics.lrc(binary.toUtf8(binary.fromBase64(lyric.content)));
      },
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
          items: items.slice(0, pageSize),
          nextCursor: page * pageSize < total ? String(page + 1) : null,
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
            section('new', '新歌速递', [feed('new-preview', '新歌')], 'charts', '前往排行榜'),
          ] };
          case 'charts-preview': {
            const defs = await loadRanks().catch(() => FALLBACK_RANKS);
            return listPage(defs.slice(0, 3).map((rank) => ({
              ...mapRank(rank), previewTracks: rank.previewTracks?.slice(0, 3) ?? [],
            })), { style: 'preview', columns: 3 });
          }
          case 'editorial': {
            const items = (await loadRecommendations(1)).items;
            return listPage(items.slice(0, 3), { layout: 'grid', columns: 3, style: 'feature' });
          }
          case 'featured': {
            const items = (await loadRecommendations(1)).items;
            const rest = items.slice(3, 7);
            return listPage(rest.length >= 4 ? rest : items.slice(0, 4), { columns: 4 });
          }
          case 'new':
          case 'new-preview': {
            const preview = pageId === 'new-preview';
            const page = offset(cursor, 1);
            const data = await fetchRankSongs(NEW_RANK_ID, page, preview ? 8 : size(limit));
            return { title: preview ? undefined : '新歌速递', ...listPage(data.tracks, {
              type: 'track', layout: preview ? 'grid' : 'stack', columns: preview ? 2 : undefined, style: 'row',
              nextCursor: !preview && data.hasMore ? String(page + 1) : null,
            }) };
          }
          case 'playlists': return { title: '酷狗歌单', nodes: [
            navTabs('playlists'),
            feed('playlist-filters', '分类', selection),
            feed('playlist-results', '歌单', selection),
          ] };
          case 'playlist-filters':
            return { nodes: [choices('playlists', '酷狗歌单分类', selection, await loadCategories())] };
          case 'playlist-results': {
            const page = offset(cursor, 1);
            const result = selection ? await fetchCategoryPlaylists(selection, page, size(limit)) : await loadRecommendations(page);
            return listPage(result.items, { nextCursor: result.nextCursor, empty: '当前分类暂无歌单' });
          }
          case 'charts': {
            const defs = await loadRanks().catch(() => FALLBACK_RANKS);
            const result = slice(defs, offset(cursor), size(limit, 18));
            const page = listPage(result.items.map((rank) => ({
              ...mapRank(rank), previewTracks: rank.previewTracks?.slice(0, 4) ?? [],
            })), { style: 'preview', columns: 2, nextCursor: result.nextCursor });
            if (!cursor) page.nodes.unshift(navTabs('charts'));
            return { title: '酷狗排行榜', ...page };
          }
          case 'roam': return { title: '音乐漫游', nodes: [
            navTabs('roam'),
            roamMoods(selection),
            feed('roam-tracks', '漫游推荐', selection),
          ] };
          case 'roam-tracks': {
            const data = await fetchRankSongs(NEW_RANK_ID, 1, 30);
            return listPage(pickRoamTracks(data.tracks, selection, 16), { type: 'track', layout: 'grid', columns: 2, style: 'row', empty: '暂无可漫游曲目' });
          }
          default: throw new Error('酷狗页面不存在');
        }
      },

      async getPlaylist({ playlistId, cursor, limit }) {
        const pidStr = String(playlistId);
        const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 1;
        const pageSize = Math.min(Math.max(1, limit || 50), 50);
        if (pidStr.startsWith('chart-')) {
          const rid = pidStr.slice(6);
          const [ranks, { tracks, total, hasMore }] = await Promise.all([
            loadRanks().catch(() => FALLBACK_RANKS), fetchRankSongs(rid, page, pageSize),
          ]);
          const rank = ranks.find(({ id }) => id === rid) || { id: rid };
          return {
            playlist: mapRank(rank, tracks, total), items: tracks,
            nextCursor: hasMore ? String(page + 1) : null,
          };
        }

        if (!/^[1-9]\d*$/.test(pidStr)) throw new Error('酷狗歌单 ID 无效');
        const [meta, songs] = await Promise.all([
          loadPlaylistMeta(pidStr).catch(() => ({})),
          fetchJson(
            net,
            `${KUGOU_API}/api/v3/special/song?specialid=${pidStr}&page=${page}&pagesize=${pageSize}&plat=0&version=9108`
          ).then(readData),
        ]);
        if (!Array.isArray(songs.info)) throw new Error('酷狗歌单曲目格式已变化');
        const items = songs.info.map(mapSong).filter(Boolean);
        const total = Number(songs.total ?? meta.songcount ?? items.length);
        if (!items.length && (total || !meta.specialname)) throw new Error('酷狗歌单曲目暂不可用');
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
          nextCursor: songs.info.length && page * pageSize < total ? String(page + 1) : null,
        };
      },
    });
  },
});
