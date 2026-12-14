// @nora-sdk-home
// @nora-sdk-lyrics
// @nora-sdk-playlistRef
// @nora-sdk-musicPages
const { button, feed, section, group, choices, roamMoods, pickRoamTracks, listPage, offset: readOffset, size: pageSize, slice, memo } = catalogHome;

const HEADERS = {
  Accept: 'application/json',
  Referer: 'https://y.qq.com/',
};
const COMMON_QS = 'format=json&inCharset=utf8&outCharset=utf-8';

function httpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  const clean = url.trim().replace(/^\/\//, 'https://').replace(/^http:\/\//i, 'https://');
  return clean.startsWith('https://') ? clean : undefined;
}

function albumCover(albumMid) {
  if (!albumMid || typeof albumMid !== 'string') return undefined;
  return `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg`;
}

function mapSong(row, isDetail) {
  if (!row || typeof row !== 'object') return null;
  const detail = isDetail !== undefined ? isDetail : !Object.prototype.hasOwnProperty.call(row, 'songmid');
  const mid = String(detail ? row.mid || row.songmid || '' : row.songmid || row.mid || '').trim();
  const rawId = detail ? row.id || row.songid : row.songid || row.id;
  if (!mid) return null;
  const singers = Array.isArray(row.singer) ? row.singer : [];
  const artists = singers
    .map((s) => (s && typeof s.name === 'string' ? s.name.trim() : ''))
    .filter(Boolean);
  const albumObj = row.album || {};
  const albumMid = String(detail ? albumObj.mid || row.albummid || '' : row.albummid || albumObj.mid || '').trim();
  const album =
    (detail && typeof albumObj.name === 'string' && albumObj.name.trim()) ||
    (typeof row.albumname === 'string' && row.albumname.trim()) ||
    undefined;
  const file = row.file || {};
  const mediaMid = String(
    detail ? file.media_mid || row.strMediaMid || mid : row.strMediaMid || row.media_mid || mid
  ).trim();
  const qualities = [];
  if (Number(row.size128 || file.size_128mp3 || 0) > 0) qualities.push('128k');
  if (Number(row.size320 || file.size_320mp3 || 0) > 0) qualities.push('320k');
  if (Number(row.sizeflac || file.size_flac || 0) > 0) qualities.push('flac');
  if (Number(file.size_hires || 0) > 0) qualities.push('flac24bit');
  if (qualities.length === 0) qualities.push('128k', '320k', 'flac');

  const interval = Number(row.interval || 0);
  return {
    platform: 'tx',
    trackId: mid,
    title: String(detail ? row.title || row.name || '未知歌曲' : row.songname || row.name || '未知歌曲').trim(),
    artists: artists.length ? artists : ['未知艺人'],
    album,
    durationMs: interval > 0 ? interval * 1000 : undefined,
    artworkUrl: albumCover(albumMid),
    qualities,
    sourceBindings: {
      lx: {
        songmid: mid,
        mid,
        id: mid,
        songId: rawId != null ? String(rawId) : mid,
        mediaMid: mediaMid || mid,
        strMediaMid: mediaMid || mid,
        albumMid: albumMid || undefined,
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
    throw new Error(`QQ 音乐接口返回 HTTP ${res.status}`);
  }
  const data = JSON.parse(res.body);
  if (data && data.code !== undefined && Number(data.code) !== 0) {
    throw new Error(`QQ 音乐业务错误: ${data.code}`);
  }
  return data;
}

function createMusicPages(musicu) {
  const { id, credits, dateLabel, subtitle, rows } = catalogMusic;
  const mid = (value) => id(value, /^[a-zA-Z0-9]{14}$/);
  const artistMeta = new Map();
  const rpc = async (module, method, param) => {
    const { result } = await musicu({ comm: { ct: 24, cv: 0 }, result: { module, method, param } });
    if (Number(result?.code) !== 0 || !result.data) throw new Error('QQ 音乐目录暂不可用');
    return result.data;
  };
  const albumInfo = (row, credit) => {
    const key = mid(row?.albumMid ?? row?.album_mid);
    return {
      id: key, title: row?.albumName ?? row?.album_name, artworkUrl: albumCover(key), description: row?.desc,
      subtitle: subtitle(credit || row?.singerName || credits(row?.singers), dateLabel(row?.publishDate ?? row?.public_time)),
    };
  };
  const artistInfo = (row) => {
    const key = mid(row?.singer_mid ?? row?.mid);
    const photo = httpsUrl(row?.singer_pic)?.replace(
      /^(https:\/\/y\.gtimg\.cn\/music\/photo_new\/T001R)300x300(?=M000[a-z0-9]{14}\.webp$)/i,
      (_, prefix) => `${prefix}500x500`,
    );
    return {
      id: key, title: row?.singer_name ?? row?.name,
      artworkUrl: photo || (key ? `https://y.gtimg.cn/music/photo_new/T001R500x500M000${key}.webp` : undefined),
    };
  };
  const song = (row) => row?.songInfo ?? row?.song_info ?? row;

  function windowPage(source, map, start, origin, limit, total) {
    const items = source.slice(start - origin, start - origin + limit);
    const next = start + items.length;
    return { items: items.map((row) => map(row)).filter(Boolean), nextCursor: items.length && next < Number(total) ? String(next) : null };
  }

  function valid(key) {
    if (!mid(key)) throw new Error('QQ 音乐目录 ID 无效');
    return key;
  }

  const loadArtistSongs = (key, start, limit) => rpc('musichall.song_list_server', 'GetSingerSongList', {
    singerMid: valid(key), begin: start, num: limit, order: 1,
  });
  const albumFilters = [
    { id: 'all', label: '全部', area: 0 },
    { id: 'cn', label: '内地', area: 1 },
    { id: 'eu', label: '欧美', area: 3 },
    { id: 'jp', label: '日本', area: 14 },
    { id: 'kr', label: '韩国', area: 15 },
  ];
  const albumSorts = [
    { id: 'default', label: '推荐', sort: 1 },
    { id: 'newest', label: '最新', sort: 2 },
    { id: 'hot', label: '最热', sort: 5 },
  ];
  const artistFilters = [
    { id: 'all', label: '全部', area: -100, sex: -100 },
    { id: 'all-m', label: '男歌手', kind: '男歌手', area: -100, sex: 0 },
    { id: 'all-f', label: '女歌手', kind: '女歌手', area: -100, sex: 1 },
    { id: 'all-g', label: '组合', kind: '组合', area: -100, sex: 2 },
    { id: 'cn', label: '内地歌手', region: '内地', area: 200, sex: -100 },
    { id: 'cn-m', label: '内地男歌手', region: '内地', kind: '男歌手', area: 200, sex: 0 },
    { id: 'cn-f', label: '内地女歌手', region: '内地', kind: '女歌手', area: 200, sex: 1 },
    { id: 'cn-g', label: '内地组合', region: '内地', kind: '组合', area: 200, sex: 2 },
    { id: 'hk', label: '港台歌手', region: '港台', area: 2, sex: -100 },
    { id: 'hk-m', label: '港台男歌手', region: '港台', kind: '男歌手', area: 2, sex: 0 },
    { id: 'hk-f', label: '港台女歌手', region: '港台', kind: '女歌手', area: 2, sex: 1 },
    { id: 'hk-g', label: '港台组合', region: '港台', kind: '组合', area: 2, sex: 2 },
    { id: 'eu', label: '欧美歌手', region: '欧美', area: 5, sex: -100 },
    { id: 'eu-m', label: '欧美男歌手', region: '欧美', kind: '男歌手', area: 5, sex: 0 },
    { id: 'eu-f', label: '欧美女歌手', region: '欧美', kind: '女歌手', area: 5, sex: 1 },
    { id: 'eu-g', label: '欧美组合', region: '欧美', kind: '组合', area: 5, sex: 2 },
    { id: 'jp', label: '日本歌手', region: '日本', area: 4, sex: -100 },
    { id: 'jp-m', label: '日本男歌手', region: '日本', kind: '男歌手', area: 4, sex: 0 },
    { id: 'jp-f', label: '日本女歌手', region: '日本', kind: '女歌手', area: 4, sex: 1 },
    { id: 'jp-g', label: '日本组合', region: '日本', kind: '组合', area: 4, sex: 2 },
    { id: 'kr', label: '韩国歌手', region: '韩国', area: 3, sex: -100 },
    { id: 'kr-m', label: '韩国男歌手', region: '韩国', kind: '男歌手', area: 3, sex: 0 },
    { id: 'kr-f', label: '韩国女歌手', region: '韩国', kind: '女歌手', area: 3, sex: 1 },
    { id: 'kr-g', label: '韩国组合', region: '韩国', kind: '组合', area: 3, sex: 2 },
  ];
  const loadDirectory = memo(async (cacheKey) => {
    const [area, sex, idx, origin] = cacheKey.split(':').map(Number);
    return rpc('music.musichallSinger.SingerList', 'GetSingerListIndex', {
      area, sex, genre: -100, index: idx, sin: origin, cur_page: origin / 80 + 1,
    });
  });
  const loadArtistAlbums = memo(async (key) => {
    const [artistMid, start] = key.split(':');
    return rpc('music.musichallAlbum.AlbumListServer', 'GetAlbumList', {
      singerMid: valid(artistMid), begin: Number(start), number: 30, order: 1,
    });
  });

  return catalogMusic.create({
    albumLabel: '专辑库', albumFilters, albumSorts, artistFilters,
    async albums({ selection, sort, cursor, limit }) {
      const activeArea = albumFilters.find((f) => f.id === selection) ?? albumFilters[0];
      const activeSort = albumSorts.find((s) => s.id === sort) ?? albumSorts[0];
      const start = readOffset(cursor);
      const data = await rpc('music.web_album_library', 'get_album_by_tags', {
        area: activeArea.area, company: -1, genre: -1, type: -1, year: -1, sort: activeSort.sort, get_tags: 0, sin: start, num: limit, click_albumid: 0,
      });
      return windowPage(rows(data.list, 'QQ 音乐专辑库格式已变化'), albumInfo, start, start, limit, data.total);
    },
    async artists({ selection, initial, cursor, limit }) {
      const filter = artistFilters.find((f) => f.id === selection) ?? artistFilters[0];
      const idx = initial && /^[A-Z]$/.test(initial) ? initial.charCodeAt(0) - 64 : -100;
      const start = readOffset(cursor);
      const origin = Math.floor(start / 80) * 80;
      const data = await loadDirectory(`${filter.area}:${filter.sex}:${idx}:${origin}`);
      return {
        ...windowPage(rows(data.singerlist, 'QQ 音乐歌手列表格式已变化'), (row) => {
          const item = artistInfo(row);
          if (item.id && item.title) artistMeta.set(item.id, item);
          if (artistMeta.size > 320) artistMeta.delete(artistMeta.keys().next().value);
          return item;
        }, start, origin, limit, data.total),
        initialHandled: true,
      };
    },
    async album(key) {
      const data = await rpc('music.musichallAlbum.AlbumInfoServer', 'GetAlbumDetail', { albumMid: valid(key) });
      return albumInfo(data.basicInfo, credits(data.singer?.singerList));
    },
    async artist(key) {
      valid(key);
      if (artistMeta.has(key)) return artistMeta.get(key);
      const data = await loadArtistSongs(key, 0, 4);
      const credits = rows(data.songList, 'QQ 音乐歌手歌曲格式已变化').flatMap((row) => song(row)?.singer ?? []);
      return artistInfo(credits.find((row) => mid(row?.mid) === key));
    },
    async albumTracks({ selection, cursor, limit }) {
      const start = readOffset(cursor);
      const data = await rpc('music.musichallAlbum.AlbumSongList', 'GetAlbumSongList', {
        albumMid: valid(selection), begin: start, num: limit, order: 2,
      });
      return windowPage(rows(data.songList, 'QQ 音乐专辑曲目格式已变化'), (row) => mapSong(song(row), true), start, start, limit, data.totalNum);
    },
    async artistTracks({ selection, cursor, limit }) {
      const start = readOffset(cursor);
      const data = await loadArtistSongs(selection, start, limit);
      return windowPage(rows(data.songList, 'QQ 音乐歌手歌曲格式已变化'), (row) => mapSong(song(row), true), start, start, limit, data.totalNum);
    },
    async artistAlbums({ selection, cursor, limit }) {
      const start = readOffset(cursor);
      const origin = Math.floor(start / 30) * 30;
      const data = await loadArtistAlbums(`${valid(selection)}:${origin}`);
      return windowPage(rows(data.albumList, 'QQ 音乐歌手专辑格式已变化'), albumInfo, start, origin, limit, data.total);
    },
  });
}

module.exports = definePlugin({
  setup({ catalog, net, binary }) {
    function musicu(payload) {
      return fetchJson(net, `https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data=${encodeURIComponent(JSON.stringify(payload))}`);
    }
    const musicPages = createMusicPages(musicu);
    const { tabs: navTabs } = musicPages;

    const loadLegacyPlaylist = memo(async (id) => {
      const data = await fetchJson(
        net,
        `https://c.y.qq.com/v8/fcg-bin/fcg_v8_playlist_cp.fcg?${COMMON_QS}&id=${encodeURIComponent(id)}&newsong=1`
      );
      const cdlist = (data && data.data && data.data.cdlist) || (data && data.cdlist) || [];
      const cd = Array.isArray(cdlist) ? cdlist[0] : null;
      if (!cd) throw new Error('未找到对应的 QQ 音乐歌单');
      const tracks = (Array.isArray(cd.songlist) ? cd.songlist : []).map((row) => mapSong(row)).filter(Boolean);
      const total = Number(cd.total_song_num || tracks.length);
      return {
        playlist: {
          playlistId: id,
          title: String(cd.dissname || 'QQ 音乐歌单').trim(),
          subtitle: `${total} 首歌曲`,
          description: String(cd.desc || '').replace(/<[^>]+>/g, '').trim().slice(0, 500),
          curator: String(cd.nickname || 'QQ 音乐'),
          trackCount: total,
          artworkUrl: httpsUrl(cd.logo),
        },
        tracks,
      };
    });

    async function fetchPlaylistPage(id, offset, limit) {
      const numericId = Number(id);
      if (!Number.isSafeInteger(numericId) || numericId <= 0) throw new Error('QQ 音乐歌单 ID 无效');
      const response = await fetchJson(net, 'https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          comm: { ct: 24, cv: 0 },
          playlist: {
            module: 'music.srfDissInfo.aiDissInfo', method: 'uniform_get_Dissinfo',
            param: {
              disstid: numericId, enc_host_uin: '', tag: 1, userinfo: 1,
              song_begin: offset, song_num: limit, onlysonglist: 0,
            },
          },
        }),
      });
      const result = response.playlist;
      const data = result?.data;
      const meta = data?.dirinfo;
      const rows = data?.songlist;
      if (Number(result?.code) !== 0 || Number(data?.code ?? 0) !== 0 || !meta?.title || !Array.isArray(rows)
        || (meta.id != null && String(meta.id) !== id)) throw new Error('QQ 音乐歌单曲目暂不可用');
      const items = rows.map((row) => mapSong(row, true)).filter(Boolean);
      const total = Number(data.total_song_num ?? meta.songnum ?? items.length);
      const next = offset + rows.length;
      return {
        playlist: {
          playlistId: id, title: String(meta.title).trim(), subtitle: `${total} 首歌曲`,
          description: String(meta.desc || '').replace(/<[^>]+>/g, '').trim().slice(0, 500),
          curator: String(meta.host_nick || 'QQ 音乐'), trackCount: total,
          artworkUrl: httpsUrl(meta.picurl) || httpsUrl(meta.picurl2),
        },
        items,
        nextCursor: rows.length > 0 && next < total ? String(next) : null,
      };
    }

    async function fetchPlaylistCategories() {
      const data = await musicu({
        tags: { module: 'playlist.PlaylistAllCategoriesServer', method: 'get_all_categories', param: { qq: '' } },
      });
      const groups = data.tags?.data?.v_group;
      if (Number(data.tags?.code) !== 0 || !Array.isArray(groups)) throw new Error('QQ 音乐歌单分类暂不可用');
      return groups.flatMap((group) => (group.v_item || []).filter((row) => row?.id != null && row.name).map((row) => ({
        id: String(row.id), name: row.name, group: group.group_name, hot: group.group_name === '热门',
      })));
    }

    async function fetchCategoryPlaylists(categoryId, limit, page) {
      if (!/^\d+$/.test(categoryId)) throw new Error('QQ 音乐歌单分类无效');
      const id = Number(categoryId);
      const data = await musicu({
        comm: { cv: 1602, ct: 20 },
        playlist: {
          module: 'playlist.PlayListCategoryServer',
          method: 'get_category_content',
          param: { titleid: id, caller: '0', category_id: id, size: limit, page, use_page: 1 },
        },
      });
      const content = data.playlist?.data?.content;
      const rows = content?.v_item;
      if (Number(data.playlist?.code) !== 0 || !Array.isArray(rows)) throw new Error('QQ 音乐分类歌单暂不可用');
      return {
        items: rows.flatMap(({ basic }) => basic?.tid && basic.title ? [{
          playlistId: String(basic.tid), title: String(basic.title).trim(),
          description: String(basic.desc || '').trim().slice(0, 500),
          artworkUrl: httpsUrl(basic.cover?.medium_url) || httpsUrl(basic.cover?.default_url),
          trackCount: Number(basic.song_cnt || 0),
        }] : []),
        nextCursor: rows.length > 0 && (page + 1) * limit < Number(content.total_cnt) ? String(page + 1) : null,
      };
    }

    const loadChartPeriods = memo(async () => {
      const res = await net.request('api', {
        url: 'https://c.y.qq.com/node/pc/wk_v15/top.html', method: 'GET', headers: HEADERS,
      });
      const periods = new Map();
      for (const [, id, date] of res.body.matchAll(/data-tid="[^"]*\/(\d+)"[^>]*data-date="([^"]+)"/g)) periods.set(id, date);
      return periods;
    }, 1);

    async function fetchToplistDetail(topId, songLimit, offset) {
      const load = async (period) => {
        const response = await fetchJson(net, 'https://u.y.qq.com/cgi-bin/musicu.fcg', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            toplist: {
              module: 'musicToplist.ToplistInfoServer', method: 'GetDetail',
              param: { topid: Number(topId), num: songLimit, offset, ...(period ? { period } : {}) },
            },
            comm: { uin: 0, format: 'json', ct: 20, cv: 1859 },
          }),
        });
        const result = response.toplist;
        return Number(result?.code) === 0 && Array.isArray(result.data?.songInfoList) ? result.data : undefined;
      };
      let detail = await load();
      if (!detail) {
        const period = (await loadChartPeriods()).get(String(topId));
        if (period) detail = await load(period);
      }
      if (!detail) throw new Error('QQ 音乐榜单曲目暂不可用');
      const info = detail.data || {};
      const songList = detail.songInfoList;
      const tracks = songList.map((s) => mapSong(s, true)).filter(Boolean);
      const playlist = {
        playlistId: `chart-${topId}`,
        title: String(info.title || `QQ 音乐榜单 #${topId}`).trim(),
        subtitle: info.updateTips || `${tracks.length} 首上榜`,
        description: typeof info.intro === 'string' ? info.intro.trim().slice(0, 500) : '',
        curator: 'QQ 音乐巅峰榜',
        trackCount: Number(info.totalNum || tracks.length),
        artworkUrl: httpsUrl(info.frontPicUrl) || tracks[0]?.artworkUrl,
      };
      const next = offset + songList.length;
      return { playlist, items: tracks, nextCursor: songList.length > 0 && next < playlist.trackCount ? String(next) : null };
    }

    async function fetchHotPlaylists(limit, offset = 0) {
      const end = offset + limit - 1;
      const data = await fetchJson(
        net,
        `https://c.y.qq.com/splcloud/fcgi-bin/fcg_get_diss_by_tag.fcg?${COMMON_QS}&categoryId=10000000&sortId=5&sin=${offset}&ein=${end}`
      );
      const list = data.data?.list;
      if (!Array.isArray(list)) throw new Error('QQ 音乐推荐歌单暂不可用');
      const items = list
        .map((item) => {
          const pid = String(item.dissid || '').trim();
          if (!pid) return null;
          const cnt = Number(item.listennum || 0);
          return {
            playlistId: pid,
            title: String(item.dissname || 'QQ 音乐精选歌单').trim(),
            subtitle: cnt >= 10000 ? `${Math.round(cnt / 10000)} 万播放` : 'QQ 音乐推荐',
            description: String(item.introduction || '').trim().slice(0, 500),
            curator: String((item.creator && item.creator.name) || 'QQ 音乐'),
            trackCount: 0,
            artworkUrl: httpsUrl(item.imgurl),
          };
        })
        .filter(Boolean);
      return { items, nextCursor: list.length > 0 && end + 1 < Number(data.data.sum) ? String(end + 1) : null };
    }

    const loadCategories = memo(fetchPlaylistCategories, 1, 10 * 60_000);
    const loadHomePlaylists = memo(async () => (await fetchHotPlaylists(7)).items, 1);
    const loadRanks = memo(async () => {
      const data = await fetchJson(net,
        `https://c.y.qq.com/v8/fcg-bin/fcg_myqq_toplist.fcg?${COMMON_QS}&notice=0&uin=0&needNewCode=1&platform=h5`);
      const rows = data.data?.topList;
      if (!Array.isArray(rows)) throw new Error('QQ 音乐榜单列表暂不可用');
      return rows.filter((row) => row?.id && String(row.id) !== '201').map((row) => ({
        playlistId: `chart-${row.id}`, title: String(row.topTitle || `QQ 榜单 #${row.id}`),
        curator: 'QQ 音乐', artworkUrl: httpsUrl(row.picUrl),
        previewTracks: (Array.isArray(row.songList) ? row.songList : []).slice(0, 4).flatMap((song) =>
          song?.songname ? [{ title: song.songname, artistText: song.singername }] : []),
      }));
    }, 1);

    catalog.register('tx', {
      resolvePlaylistRef: catalogPlaylistRef.createResolver({ platform: 'tx', net }),
      async getLyrics({ trackId }) {
        const query = `${COMMON_QS}&g_tk=5381&loginUin=0&hostUin=0&platform=yqq&songmid=${encodeURIComponent(trackId)}`;
        const result = await fetchJson(net, `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?${query}`);
        if (Number(result?.retcode) !== 0) throw new Error('QQ 音乐歌词请求失败');
        if (!result.lyric) return null;
        const decode = (value) => binary.toUtf8(binary.fromBase64(value));
        let translation;
        try { if (result.trans) translation = decode(result.trans); } catch { /* The main lyric is still usable. */ }
        return catalogLyrics.lrc(decode(result.lyric), translation);
      },
      async search({ query, cursor, limit }) {
        const keyword = String(query || '').trim();
        if (!keyword) return { items: [], nextCursor: null };
        const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 1;
        const pageSize = Math.min(Math.max(1, limit || 30), 30);
        const data = await fetchJson(
          net,
          `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?${COMMON_QS}&w=${encodeURIComponent(keyword)}&p=${page}&n=${pageSize}`
        );
        const songData = data && data.data && data.data.song ? data.data.song : {};
        const list = Array.isArray(songData.list) ? songData.list : [];
        const items = list.map((s) => mapSong(s, false)).filter(Boolean);
        const total = Number(songData.totalnum || 0);
        return {
          items,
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
            section('new-music', '新歌速递', [feed('new-preview', '新歌')], 'charts', '前往排行榜'),
          ] };
          case 'charts-preview': {
            const ranks = await loadRanks();
            return listPage(ranks.slice(0, 3), { style: 'preview', columns: 3 });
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
            const result = await fetchToplistDetail(27, 8, 0);
            return listPage(result.items.slice(0, 8), { type: 'track', layout: 'grid', columns: 2, style: 'row' });
          }
          case 'playlists': return { title: 'QQ 音乐歌单', nodes: [
            navTabs('playlists'),
            feed('playlist-filters', '分类', selection), feed('playlist-results', '歌单', selection),
          ] };
          case 'playlist-filters':
            return { nodes: [choices('playlists', 'QQ 音乐歌单分类', selection, await loadCategories())] };
          case 'playlist-results': {
            const offset = readOffset(cursor);
            const result = selection ? await fetchCategoryPlaylists(selection, pageSize(limit), offset)
              : await fetchHotPlaylists(pageSize(limit), offset);
            return listPage(result.items, { nextCursor: result.nextCursor, empty: '当前分类暂无歌单' });
          }
          case 'charts': {
            const result = slice(await loadRanks(), readOffset(cursor), pageSize(limit, 12));
            const page = listPage(result.items, { style: 'preview', columns: 2, nextCursor: result.nextCursor });
            if (!cursor) page.nodes.unshift(navTabs('charts'));
            return { title: 'QQ 音乐巅峰榜', ...page };
          }
          case 'roam': return { title: '音乐漫游', nodes: [
            navTabs('roam'),
            roamMoods(selection),
            feed('roam-tracks', '漫游推荐', selection),
          ] };
          case 'roam-tracks': {
            const result = await fetchToplistDetail(27, 30, 0);
            return listPage(pickRoamTracks(result.items, selection, 16), { type: 'track', layout: 'grid', columns: 2, style: 'row', empty: '暂无可漫游曲目' });
          }
          case 'new': {
            const result = await fetchToplistDetail(27, pageSize(limit), readOffset(cursor));
            return { title: '新歌速递', ...listPage(result.items, { type: 'track', layout: 'stack', nextCursor: result.nextCursor }) };
          }
          default: throw new Error('QQ 音乐页面不存在');
        }
      },

      async getPlaylist({ playlistId, cursor, limit }) {
        const pidStr = String(playlistId);
        const size = pageSize(limit, 50);
        if (pidStr.startsWith('chart-')) {
          return await fetchToplistDetail(pidStr.slice(6), size, readOffset(cursor));
        }

        const legacy = cursor?.startsWith('legacy-');
        if (!legacy) {
          try {
            return await fetchPlaylistPage(pidStr, readOffset(cursor), size);
          } catch (error) {
            if (cursor) throw error;
          }
        }
        const { playlist, tracks } = await loadLegacyPlaylist(pidStr);
        const result = slice(tracks, readOffset(legacy ? cursor.slice(7) : null), size);
        return {
          playlist, items: result.items,
          nextCursor: result.nextCursor === null ? null : `legacy-${result.nextCursor}`,
        };
      },
    });
  },
});
