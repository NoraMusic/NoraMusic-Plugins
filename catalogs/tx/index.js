const HEADERS = {
  Accept: 'application/json',
  Referer: 'https://y.qq.com/',
};
const COMMON_QS = 'format=json&inCharset=utf8&outCharset=utf-8';

function httpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  const clean = url.trim().replace(/^http:\/\//i, 'https://');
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

module.exports = definePlugin({
  setup({ catalog, net }) {
    let periodCache = null;

    async function loadChartPeriods() {
      if (periodCache) return periodCache;
      const map = new Map();
      try {
        const res = await net.request('api', {
          url: 'https://c.y.qq.com/node/pc/wk_v15/top.html',
          method: 'GET',
          headers: HEADERS,
        });
        const re = /data-tid="[^"]*\/(\d+)"[^>]*data-date="([^"]+)"/g;
        let m;
        while ((m = re.exec(res.body)) !== null) {
          map.set(m[1], m[2]);
        }
      } catch {
        // optional period fallback
      }
      periodCache = map;
      return map;
    }

    async function fetchToplistDetail(topId, fallbackTitle, fallbackCover) {
      const periods = await loadChartPeriods();
      const period = periods.get(String(topId)) || '';
      const payload = {
        toplist: {
          module: 'musicToplist.ToplistInfoServer',
          method: 'GetDetail',
          param: {
            topid: Number(topId),
            num: 30,
            offset: 0,
            ...(period ? { period } : {}),
          },
        },
        comm: { uin: 0, format: 'json', ct: 20, cv: 1859 },
      };
      const data = await fetchJson(net, 'https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const detail = data && data.toplist && data.toplist.data ? data.toplist.data : {};
      const info = detail.data || {};
      const songList = Array.isArray(detail.songInfoList) ? detail.songInfoList : [];
      const tracks = songList.map((s) => mapSong(s, true)).filter(Boolean);
      const playlist = {
        playlistId: `chart-${topId}`,
        title: String(info.title || fallbackTitle || `QQ 音乐榜单 #${topId}`).trim(),
        subtitle: info.updateTips || `${tracks.length} 首上榜`,
        description: typeof info.intro === 'string' ? info.intro.trim().slice(0, 500) : '',
        curator: 'QQ 音乐巅峰榜',
        trackCount: Number(info.totalNum || tracks.length),
        artworkUrl: httpsUrl(info.frontPicUrl || fallbackCover) || (tracks[0] && tracks[0].artworkUrl),
      };
      return { playlist, tracks };
    }

    async function fetchHotPlaylists(limit) {
      const ein = Math.max(0, limit - 1);
      const data = await fetchJson(
        net,
        `https://c.y.qq.com/splcloud/fcgi-bin/fcg_get_diss_by_tag.fcg?${COMMON_QS}&categoryId=10000000&sortId=5&sin=0&ein=${ein}`
      );
      const list = data && data.data && Array.isArray(data.data.list) ? data.data.list : [];
      return list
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
    }

    catalog.register('tx', {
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

      async discover({ section, limit }) {
        const count = Math.min(Math.max(8, limit || 16), 24);
        if (section === 'playlists') {
          const playlists = await fetchHotPlaylists(count);
          return { items: playlists, nextCursor: null };
        }

        if (section === 'ranks') {
          const listData = await fetchJson(
            net,
            `https://c.y.qq.com/v8/fcg-bin/fcg_myqq_toplist.fcg?${COMMON_QS}&notice=0&uin=0&needNewCode=1&platform=h5`
          );
          const rawCharts = (
            listData && listData.data && Array.isArray(listData.data.topList)
              ? listData.data.topList
              : []
          )
            .filter((c) => String(c.id) !== '201')
            .slice(0, 6);
          const ranks = await Promise.all(
            rawCharts.map(async (c) => {
              try {
                const { playlist, tracks } = await fetchToplistDetail(c.id, c.topTitle, c.picUrl);
                return { ...playlist, previewTracks: tracks.slice(0, 5) };
              } catch {
                return {
                  playlistId: `chart-${c.id}`,
                  title: String(c.topTitle || `QQ 榜单 #${c.id}`),
                  subtitle: 'QQ 音乐巅峰榜',
                  curator: 'QQ 音乐',
                  trackCount: 0,
                  artworkUrl: httpsUrl(c.picUrl),
                  previewTracks: [],
                };
              }
            })
          );
          return { items: ranks, nextCursor: null };
        }

        const [playlists, newSongsRes] = await Promise.all([
          fetchHotPlaylists(12).catch(() => []),
          fetchToplistDetail(27, 'QQ 音乐新歌榜').catch(() => ({ tracks: [] })),
        ]);
        return {
          items: [...playlists, ...(newSongsRes.tracks || []).slice(0, 12)],
          nextCursor: null,
        };
      },

      async getPlaylist({ playlistId, cursor, limit }) {
        let playlist;
        let tracks = [];
        const pidStr = String(playlistId);
        if (pidStr.startsWith('chart-')) {
          const res = await fetchToplistDetail(pidStr.slice(6));
          playlist = res.playlist;
          tracks = res.tracks;
        } else {
          const data = await fetchJson(
            net,
            `https://c.y.qq.com/v8/fcg-bin/fcg_v8_playlist_cp.fcg?${COMMON_QS}&id=${encodeURIComponent(pidStr)}&newsong=1`
          );
          const cdlist = (data && data.data && data.data.cdlist) || (data && data.cdlist) || [];
          const cd = Array.isArray(cdlist) ? cdlist[0] : null;
          if (!cd) throw new Error('未找到对应的 QQ 音乐歌单');
          tracks = (Array.isArray(cd.songlist) ? cd.songlist : [])
            .map((row) => mapSong(row))
            .filter(Boolean);
          playlist = {
            playlistId: pidStr,
            title: String(cd.dissname || 'QQ 音乐歌单').trim(),
            subtitle: `${tracks.length} 首歌曲`,
            description: String(cd.desc || '').replace(/<[^>]+>/g, '').trim().slice(0, 500),
            curator: String(cd.nickname || 'QQ 音乐'),
            trackCount: Number(cd.total_song_num || tracks.length),
            artworkUrl: httpsUrl(cd.logo),
          };
        }

        const offset = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
        const size = Math.min(Math.max(1, limit || 50), 100);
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
