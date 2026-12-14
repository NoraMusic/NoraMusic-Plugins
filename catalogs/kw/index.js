// @nora-sdk-home
// @nora-sdk-lyrics
// @nora-sdk-playlistRef
// @nora-sdk-musicPages
const { button, feed, section, group, choices, roamMoods, pickRoamTracks, listPage, offset, size, slice, memo } = catalogHome;

const HEADERS = {
  'User-Agent': 'NoraMusic/0.1',
  Accept: 'application/json',
};

const BANG_LIST = [
  { id: '93', title: '酷我飙升榜' },
  { id: '17', title: '酷我新歌榜' },
  { id: '16', title: '酷我热歌榜' },
  { id: '158', title: '抖音热歌榜' },
  { id: '145', title: '酷我会员畅听榜' },
  { id: '187', title: '流行趋势榜' },
];
const COVER_ORIGINS = Object.fromEntries([1, 2, 3, 4].flatMap((n) => [
  [`img${n}.kwcdn.kuwo.cn`, `https://img${n}.kuwo.cn`],
  [`img${n}.kuwo.cn`, `https://img${n}.kuwo.cn`],
]));

function decodeHtml(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function httpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  const clean = url.trim().replace(/^\/\//, 'https://').replace(/^http:\/\//i, 'https://')
    .replace(/^(https:\/\/img[1-4])\.kwcdn\.kuwo\.cn(?=[:/])/, '$1.kuwo.cn')
    .replace(/^(https:\/\/[^/]+):81\//, '$1/');
  if (clean.startsWith('https://')) return clean;
  if (/^(?:\/?star\/|[\w-]+\/)[\w./-]+\.(?:jpg|jpeg|png|webp)$/i.test(clean)) {
    const path = clean.replace(/^\/+/, '');
    return `https://img1.kuwo.cn/${path.startsWith('star/') ? path : `star/albumcover/${path}`}`;
  }
}

function parseLooseJson(body) {
  try {
    return JSON.parse(body);
  } catch {
    return JSON.parse(String(body || '').replace(/'/g, '"'));
  }
}

function parseQualities(minfo) {
  const raw = String(minfo || '');
  const list = [];
  if (raw.includes('128') && raw.includes('mp3')) list.push('128k');
  if (raw.includes('320') && raw.includes('mp3')) list.push('320k');
  if (raw.includes('2000') && raw.includes('flac')) list.push('flac');
  if (raw.includes('4000') && raw.includes('flac')) list.push('flac24bit');
  return list.length ? list : ['128k', '320k', 'flac'];
}

function mapSong(row) {
  if (!row || typeof row !== 'object') return null;
  const rawId = String(row.MUSICRID || row.id || row.rid || row.musicrid || '')
    .replace(/^MUSIC_/i, '')
    .trim();
  if (!rawId || !/^\d+$/.test(rawId)) return null;
  const title = decodeHtml(row.SONGNAME || row.name || row.NAME || '未知歌曲');
  const artistRaw = decodeHtml(row.ARTIST || row.artist || '未知艺人');
  const artists = artistRaw
    .split(/[&、/,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const album = decodeHtml(row.ALBUM || row.album || '') || undefined;
  // song_duration takes priority (chart duration field is a rank stat)
  const durSec = Number(row.song_duration || row.DURATION || row.duration || 0);
  const artworkUrl = [
    row.albumpic, row.albumPic, row.web_albumpic, row.webAlbumpic,
    row.pic, row.PIC, row.MUSICPIC, row.web_albumpic_short, row.webAlbumpicShort, row.albumpic_short,
  ].map(httpsUrl).find(Boolean);
  return {
    platform: 'kw',
    trackId: rawId,
    title,
    artists: artists.length ? artists : ['未知艺人'],
    album,
    durationMs: durSec > 0 ? durSec * 1000 : undefined,
    artworkUrl,
    artworkLookupUrl: artworkUrl ? undefined
      : `https://artistpicserver.kuwo.cn/pic.web?corp=kuwo&type=rid_pic&pictype=1000&size=1000&rid=${rawId}`,
    artworkLookupOrigins: artworkUrl ? undefined : COVER_ORIGINS,
    qualities: parseQualities(row.N_MINFO || row.MINFO || row.n_minfo),
    sourceBindings: {
      lx: {
        songmid: rawId,
        id: rawId,
        musicId: rawId,
        songId: rawId,
        albumId: row.ALBUMID || row.albumid ? String(row.ALBUMID || row.albumid) : undefined,
      },
    },
  };
}

async function fetchJson(net, url, headers = HEADERS) {
  const res = await net.request('api', { url, method: 'GET', headers });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`酷我接口返回 HTTP ${res.status}`);
  }
  return parseLooseJson(res.body);
}

function decodeLyrics(binary, body) {
  const frame = binary.fromBase64(body);
  if (!frame.length) return null;
  let boundary = 0;
  while (boundary < 1024 && boundary + 3 < frame.length) {
    if (frame[boundary] === 13 && frame[boundary + 1] === 10 && frame[boundary + 2] === 13 && frame[boundary + 3] === 10) break;
    boundary++;
  }
  const hasSeparator = boundary < 1024 && boundary + 3 < frame.length;
  const header = binary.toUtf8(frame.subarray(0, hasSeparator ? boundary : 1024)).toLowerCase();
  if (header.startsWith('tp=none')) return null;
  if (!hasSeparator) throw new Error('酷我歌词响应缺少分隔符');
  const fields = header.split('\r\n');
  if (fields[0] !== 'tp=content' || !fields.some((field) => field === 'lrcx=0' || field === 'lrcx=1')) {
    throw new Error('酷我歌词响应头无效');
  }
  let lyrics = binary.inflateZlib(frame.subarray(boundary + 4));
  if (fields.includes('lrcx=1')) {
    lyrics = binary.fromBase64(binary.toUtf8(lyrics));
    const mask = 'yeelion';
    for (let i = 0; i < lyrics.length; i++) lyrics[i] ^= mask.charCodeAt(i % mask.length);
  }
  return catalogLyrics.lrc(binary.toUtf8(lyrics), undefined, decodeHtml);
}

function createMusicPages(net) {
  const { id, countLabel, dateLabel, subtitle, rows, unique, settleInPairs } = catalogMusic;
  const search = (params) => fetchJson(net, `https://search.kuwo.cn/r.s?${params}&format=json&encoding=utf8`);
  const web = async (path) => {
    const result = await fetchJson(net, `https://wapi.kuwo.cn/api/www/artist/${path}`, { ...HEADERS, Referer: 'https://www.kuwo.cn/' });
    if (Number(result.code) !== 200 || !result.data) throw new Error('酷我歌手目录暂不可用');
    return result.data;
  };
  const loadDirectory = memo((query) => web(`artistInfo?${query}`));
  const mapAlbum = (row) => ({
    id: id(row?.albumid), title: decodeHtml(row?.album ?? row?.name), artworkUrl: httpsUrl(row?.pic),
    date: dateLabel(row?.releaseDate ?? row?.pub),
    subtitle: subtitle(decodeHtml(row?.artist), dateLabel(row?.releaseDate ?? row?.pub)),
    description: decodeHtml(row?.info),
  });
  const mapArtist = (row) => ({
    id: id(row?.id), title: decodeHtml(row?.name),
    artworkUrl: [row?.hts_pic, row?.pic300, row?.pic, row?.pic120].map(httpsUrl).find(Boolean)?.replace(
      /^(https:\/\/img[1-4]\.kuwo\.cn\/star\/starheads\/)(?:120|300)(?=\/)/i,
      (_, prefix) => `${prefix}500`,
    ),
    subtitle: subtitle(countLabel(row?.musicNum ?? row?.musicnum, '首歌曲'), countLabel(row?.albumNum ?? row?.albumnum, '张专辑')),
    description: decodeHtml(row?.desc),
  });

  function validate(key) {
    if (!id(key)) throw new Error('酷我目录 ID 无效');
    return key;
  }

  function page(items, map, current, limit, total, firstPage = 1) {
    return {
      items: items.map(map).filter(Boolean),
      nextCursor: items.length && (current - firstPage + 1) * limit < Number(total) ? String(current + 1) : null,
    };
  }

  const loadAlbum = memo(async (key) => {
    const [albumId, current, limit] = key.split(':');
    const data = await search(`stype=albuminfo&albumid=${validate(albumId)}&pn=${current}&rn=${limit}&alflac=1&pcmp4=1`);
    if (id(data.albumid) !== albumId) throw new Error('未找到对应的酷我专辑');
    return data;
  });
  const loadPopularAlbums = memo(async () => {
    const { artistList } = await loadDirectory('category=0&pn=1&rn=5');
    const artists = rows(artistList, '酷我歌手列表格式已变化').map(mapArtist).filter((item) => item.id).slice(0, 5);
    const results = await settleInPairs(artists, async ({ id }) => {
      const data = await web(`artistAlbum?artistid=${id}&pn=1&rn=8`);
      return rows(data.albumList, '酷我歌手专辑格式已变化').map(mapAlbum);
    });
    const available = results.filter((r) => r.status === 'fulfilled');
    if (artists.length && !available.length) throw results[0].reason;
    return unique(available.flatMap((r) => r.value)).sort((a, b) => b.date.localeCompare(a.date));
  }, 1);

  const artistFilters = [
    { id: '0', label: '全部' },
    { id: '1', label: '华语男歌手', region: '华语', kind: '男歌手' }, { id: '2', label: '华语女歌手', region: '华语', kind: '女歌手' }, { id: '3', label: '华语组合', region: '华语', kind: '组合' },
    { id: '4', label: '日韩男歌手', region: '日韩', kind: '男歌手' }, { id: '5', label: '日韩女歌手', region: '日韩', kind: '女歌手' }, { id: '6', label: '日韩组合', region: '日韩', kind: '组合' },
    { id: '7', label: '欧美男歌手', region: '欧美', kind: '男歌手' }, { id: '8', label: '欧美女歌手', region: '欧美', kind: '女歌手' }, { id: '9', label: '欧美组合', region: '欧美', kind: '组合' },
  ];

  return catalogMusic.create({
    albumLabel: '热门歌手专辑',
    albumScope: '酷我无独立新碟筛选接口，此处展示热门歌手代表专辑聚合。',
    artistFilters,
    async albums({ cursor, limit }) {
      return slice(await loadPopularAlbums(), offset(cursor), limit);
    },
    async artists({ selection, initial, cursor, limit }) {
      const category = artistFilters.some((f) => f.id === selection) ? selection : '0';
      const prefix = initial && /^[A-Z]$/.test(initial) ? `&prefix=${initial}` : '';
      const current = offset(cursor, 1);
      const data = await loadDirectory(`category=${category}${prefix}&pn=${current}&rn=${limit}`);
      return { ...page(rows(data.artistList, '酷我歌手列表格式已变化'), mapArtist, current, limit, data.total), initialHandled: true };
    },
    async album(key) {
      return mapAlbum(await loadAlbum(`${validate(key)}:0:24`));
    },
    async artist(key) {
      return mapArtist(await search(`stype=artistinfo&artistid=${validate(key)}`));
    },
    async albumTracks({ selection, cursor, limit }) {
      const current = offset(cursor);
      const data = await loadAlbum(`${validate(selection)}:${current}:${limit}`);
      return page(rows(data.musiclist, '酷我专辑曲目格式已变化'), mapSong, current, limit, data.songnum, 0);
    },
    async artistTracks({ selection, cursor, limit }) {
      const current = offset(cursor);
      const data = await search(`stype=artist2music&artistid=${validate(selection)}&pn=${current}&rn=${limit}&pcmp4=1`);
      return page(rows(data.musiclist, '酷我歌手歌曲格式已变化'), mapSong, current, limit, data.total, 0);
    },
    async artistAlbums({ selection, cursor, limit }) {
      const current = offset(cursor, 1);
      const data = await web(`artistAlbum?artistid=${validate(selection)}&pn=${current}&rn=${limit}`);
      return page(rows(data.albumList, '酷我歌手专辑格式已变化'), mapAlbum, current, limit, data.total);
    },
  });
}

module.exports = definePlugin({
  setup({ catalog, net, binary }) {
    const musicPages = createMusicPages(net);
    const { tabs: navTabs } = musicPages;
    const classify = 'https://wapi.kuwo.cn/api/pc/classify/playlist';
    const tagParams = 'cmd=rcm_keyword_playlist&user=0&prod=kwplayer_pc_9.0.5.0&vipver=9.0.5.0&source=kwplayer_pc_9.0.5.0&loginUid=0&loginSid=0';

    async function fetchPlaylistCategories() {
      const read = async (method) => {
        const data = await fetchJson(net, `${classify}/${method}?${tagParams}`);
        if (Number(data.code) !== 200 || !Array.isArray(data.data)) throw new Error('酷我歌单分类暂不可用');
        return data.data.flatMap((group) => (group.data || []).flatMap((row) =>
          ['10000', '43'].includes(String(row?.digest)) && row.id != null && row.name
            ? [{ id: `${row.id}-${row.digest}`, name: row.name, group: group.name }]
            : []));
      };
      const [categories, popular] = await Promise.all([read('getTagList'), read('getRcmTagList').catch(() => [])]);
      const hotIds = new Set(popular.map(({ id }) => id));
      const ids = new Set(categories.map(({ id }) => id));
      return [
        ...categories.map((item) => ({ ...item, hot: hotIds.has(item.id) })),
        ...popular.filter(({ id }) => !ids.has(id)).map((item) => ({ ...item, hot: true })),
      ];
    }

    function mapPlaylist(pl) {
      if (!pl?.id || !['8', ''].includes(String(pl.digest || ''))) return null;
      const count = Number(pl.listencnt || 0);
      return {
        playlistId: String(pl.id),
        title: decodeHtml(pl.name || pl.title || '酷我精选歌单'),
        subtitle: count >= 10000 ? `${Math.round(count / 10000)} 万播放` : '酷我推荐',
        description: decodeHtml(pl.info || pl.desc || pl.intro || '').slice(0, 2000),
        curator: decodeHtml(pl.uname || '酷我音乐'),
        trackCount: Number(pl.total || 0),
        artworkUrl: httpsUrl(pl.img) || httpsUrl(pl.pic),
      };
    }

    async function fetchBangDetail(bangId, fallbackTitle, page = 0, pageSize = 12) {
      const data = await fetchJson(
        net,
        `https://kbangserver.kuwo.cn/ksong.s?id=${encodeURIComponent(bangId)}&from=pc&fmt=json&type=bang&data=content&show_copyright_off=0&pcmp4=1&isbang=1&pn=${page}&rn=${pageSize}`
      );
      const list =
        (data && (data.musiclist || data.musicList)) ||
        (data && data.data && (data.data.musiclist || data.data.musicList));
      if (!Array.isArray(list)) throw new Error('酷我榜单列表格式已变化');
      const tracks = list.map(mapSong).filter(Boolean);
      const playlist = {
        playlistId: `chart-${bangId}`,
        title: decodeHtml(data && data.name) || fallbackTitle || `酷我榜单 #${bangId}`,
        subtitle: (data && data.pub) || `${tracks.length} 首上榜`,
        description: decodeHtml((data && data.info) || ''),
        curator: '酷我排行榜',
        trackCount: Number(data.num ?? data.total ?? data.data?.num ?? data.data?.total ?? tracks.length),
        artworkUrl: [data.pic, data.v9_pic2, tracks[0]?.artworkUrl].map(httpsUrl).find(Boolean),
      };
      return { playlist, tracks, hasMore: list.length > 0 && (page + 1) * pageSize < playlist.trackCount };
    }

    const loadCollection = memo(async (id) => {
      const sections = await fetchJson(net,
        `https://mobileinterfaces.kuwo.cn/er.s?type=get_pc_qz_data&f=web&prod=pc&id=${id}`);
      if (!Array.isArray(sections)) throw new Error('酷我专题歌单暂不可用');
      const rows = sections.flatMap((section) => Array.isArray(section?.list) ? section.list : []);
      return rows.filter((row) => ['songlist', 'list'].includes(row?.type)).map(mapPlaylist).filter(Boolean);
    });

    async function fetchRecommendPlaylists(limit, categoryId, page = 1) {
      const category = categoryId?.match(/^(\d+)-(10000|43)$/);
      if (categoryId && !category) throw new Error('酷我歌单分类无效');
      if (category?.[2] === '43') {
        const items = await loadCollection(category[1]);
        return {
          items: items.slice((page - 1) * limit, page * limit),
          nextCursor: page * limit < items.length ? String(page + 1) : null,
        };
      }
      const data = await fetchJson(
        net,
        category ? `${classify}/getTagPlayList?id=${category[1]}&pn=${page}&rn=${limit}&order=hot`
          : `${classify}/getRcmPlayList?loginUid=0&loginSid=0&pn=${page}&rn=${limit}&order=hot`
      );
      const rows = data.data?.data;
      if (!Array.isArray(rows)) throw new Error('酷我歌单列表暂不可用');
      return {
        items: rows.map(mapPlaylist).filter(Boolean),
        nextCursor: rows.length > 0 && page * limit < Number(data.data.total) ? String(page + 1) : null,
      };
    }

    const loadCategories = memo(fetchPlaylistCategories, 1, 10 * 60_000);
    const loadHomePlaylists = memo(async () => (await fetchRecommendPlaylists(7)).items, 1);
    const loadRanks = memo(async () => {
      const root = await fetchJson(net, 'https://qukudata.kuwo.cn/q.k?op=query&cont=tree&node=2&pn=0&rn=1000&fmt=json&level=2');
      const ranks = new Map();
      function collect(rows) {
        for (const row of rows) {
          if (row?.child?.length) collect(row.child);
          else if (['1', '2'].includes(String(row?.source)) && row.sourceid && row.name) {
            const id = String(row.sourceid);
            ranks.set(id, {
              id, title: decodeHtml(row.name), artworks: [row.pic, row.pic70, row.img, row.image],
            });
          }
        }
      }
      if (Array.isArray(root.child)) collect(root.child);
      if (!ranks.size) throw new Error('酷我榜单列表暂不可用');
      return [...ranks.values()];
    }, 1);

    catalog.register('kw', {
      resolvePlaylistRef: catalogPlaylistRef.createResolver({ platform: 'kw', net }),
      async getLyrics({ trackId }) {
        if (!/^\d+$/.test(trackId)) return null;
        const res = await net.request('api', {
          url: `https://mlyric.kuwo.cn/mobi.s?f=web&type=lyric&lrcx=1&rid=${trackId}&encode=utf8`,
          headers: HEADERS,
          responseEncoding: 'base64',
        });
        if (res.status === 404) return null;
        if (res.status !== 200) throw new Error(`酷我歌词接口返回 HTTP ${res.status}`);
        return decodeLyrics(binary, res.body);
      },
      async search({ query, cursor, limit }) {
        const keyword = String(query || '').trim();
        if (!keyword) return { items: [], nextCursor: null };
        const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
        const pageSize = Math.min(Math.max(1, limit || 30), 50);
        const data = await fetchJson(
          net,
          `https://search.kuwo.cn/r.s?all=${encodeURIComponent(keyword)}&pn=${page}&rn=${pageSize}&client=kt&ft=music&rformat=json&encoding=utf8`
        );
        const list = Array.isArray(data && data.abslist) ? data.abslist : [];
        const items = list.map(mapSong).filter(Boolean);
        const total = Number((data && data.TOTAL) || 0);
        return {
          items,
          nextCursor: (page + 1) * pageSize < total ? String(page + 1) : null,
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
            const ranks = await loadRanks().catch(() => BANG_LIST);
            return listPage(ranks.slice(0, 3).map(({ id, title, artworks }) => ({
              playlistId: `chart-${id}`, title, curator: '酷我排行榜', artworkUrl: artworks?.map(httpsUrl).find(Boolean),
            })), { columns: 3 });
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
          case 'new':
          case 'new-preview': {
            const preview = pageId === 'new-preview';
            const page = offset(cursor);
            const data = await fetchBangDetail('17', '酷我新歌榜', page, preview ? 8 : size(limit));
            return { title: preview ? undefined : '新歌速递', ...listPage(data.tracks, {
              type: 'track', layout: preview ? 'grid' : 'stack', columns: preview ? 2 : undefined, style: 'row',
              nextCursor: !preview && data.hasMore ? String(page + 1) : null,
            }) };
          }
          case 'playlists': return { title: '酷我歌单', nodes: [
            navTabs('playlists'),
            feed('playlist-filters', '分类', selection),
            feed('playlist-results', '歌单', selection),
          ] };
          case 'playlist-filters':
            return { nodes: [choices('playlists', '酷我歌单分类', selection, await loadCategories())] };
          case 'playlist-results': {
            const result = await fetchRecommendPlaylists(size(limit), selection, offset(cursor, 1));
            return listPage(result.items, { nextCursor: result.nextCursor, empty: '当前分类暂无歌单' });
          }
          case 'charts': {
            const ranks = await loadRanks().catch(() => BANG_LIST);
            const result = slice(ranks, offset(cursor), size(limit, 20));
            const page = listPage(result.items.map(({ id, title, artworks }) => ({
              playlistId: `chart-${id}`, title, curator: '酷我排行榜', artworkUrl: artworks?.map(httpsUrl).find(Boolean),
            })), { columns: 5, nextCursor: result.nextCursor });
            if (!cursor) page.nodes.unshift(navTabs('charts'));
            return { title: '酷我排行榜', ...page };
          }
          case 'roam': return { title: '音乐漫游', nodes: [
            navTabs('roam'),
            roamMoods(selection),
            feed('roam-tracks', '漫游推荐', selection),
          ] };
          case 'roam-tracks': {
            const data = await fetchBangDetail('17', '酷我新歌榜', 0, 30);
            return listPage(pickRoamTracks(data.tracks, selection, 16), { type: 'track', layout: 'grid', columns: 2, style: 'row', empty: '暂无可漫游曲目' });
          }
          default: throw new Error('酷我页面不存在');
        }
      },

      async getPlaylist({ playlistId, cursor, limit }) {
        const pidStr = String(playlistId);
        if (pidStr.startsWith('chart-')) {
          const bid = pidStr.slice(6);
          const meta = BANG_LIST.find((b) => b.id === bid);
          const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
          const size = Math.min(Math.max(1, limit || 50), 50);
          const { playlist, tracks, hasMore } = await fetchBangDetail(bid, meta?.title, page, size);
          return {
            playlist,
            items: tracks,
            nextCursor: hasMore ? String(page + 1) : null,
          };
        }

        const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
        const pageSize = Math.min(Math.max(1, limit || 50), 50);
        const data = await fetchJson(
          net,
          `https://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid=${encodeURIComponent(pidStr)}&pn=${page}&rn=${pageSize}&encode=utf8&keyset=pl2012&identity=kuwo&pcmp4=1&vipver=MUSIC_9.0.5.0_W1&newver=1`
        );
        if (!Array.isArray(data?.musiclist)) throw new Error('酷我歌单曲目暂不可用');
        const list = data.musiclist;
        const items = list.map(mapSong).filter(Boolean);
        const total = Number((data && data.total) || items.length);
        const playlist = {
          playlistId: pidStr,
          title: decodeHtml((data && (data.title || data.name)) || `酷我歌单 #${pidStr}`),
          subtitle: `${total} 首歌曲`,
          description: decodeHtml((data && (data.info || data.desc)) || ''),
          curator: decodeHtml((data && data.uname) || '酷我音乐'),
          trackCount: total,
          artworkUrl: httpsUrl((data && (data.pic || data.img)) || (items[0] && items[0].artworkUrl)),
        };
        return {
          playlist,
          items,
          nextCursor: list.length > 0 && (page + 1) * pageSize < total ? String(page + 1) : null,
        };
      },
    });
  },
});
