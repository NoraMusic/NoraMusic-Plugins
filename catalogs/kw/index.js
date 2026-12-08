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
  let clean = url.trim();
  if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
    clean = `https://img1.kuwo.cn/star/albumcover/${clean.replace(/^\/+/, '')}`;
  }
  clean = clean.replace(/^http:\/\//i, 'https://').replace(':81/', '/');
  return clean.startsWith('https://') ? clean : undefined;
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
  const artworkUrl = httpsUrl(
    row.albumpic ||
      row.albumPic ||
      row.web_albumpic ||
      row.webAlbumpic ||
      row.pic ||
      row.PIC ||
      row.MUSICPIC ||
      row.web_albumpic_short ||
      row.webAlbumpicShort ||
      row.albumpic_short
  );
  return {
    platform: 'kw',
    trackId: rawId,
    title,
    artists: artists.length ? artists : ['未知艺人'],
    album,
    durationMs: durSec > 0 ? durSec * 1000 : undefined,
    artworkUrl,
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

async function fetchJson(net, url) {
  const res = await net.request('api', { url, method: 'GET', headers: HEADERS });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`酷我接口返回 HTTP ${res.status}`);
  }
  return parseLooseJson(res.body);
}

module.exports = definePlugin({
  setup({ catalog, net }) {
    async function fetchBangDetail(bangId, fallbackTitle) {
      const data = await fetchJson(
        net,
        `https://kbangserver.kuwo.cn/ksong.s?id=${encodeURIComponent(bangId)}&from=pc&fmt=json&type=bang&data=content&show_copyright_off=0&pcmp4=1&isbang=1&pn=0&rn=30`
      );
      const list =
        (data && (data.musiclist || data.musicList)) ||
        (data && data.data && (data.data.musiclist || data.data.musicList)) ||
        [];
      const tracks = (Array.isArray(list) ? list : []).map(mapSong).filter(Boolean);
      const playlist = {
        playlistId: `chart-${bangId}`,
        title: decodeHtml(data && data.name) || fallbackTitle || `酷我榜单 #${bangId}`,
        subtitle: (data && data.pub) || `${tracks.length} 首上榜`,
        description: decodeHtml((data && data.info) || ''),
        curator: '酷我排行榜',
        trackCount: Number((data && (data.num || data.total)) || tracks.length),
        artworkUrl: httpsUrl((data && data.pic) || (tracks[0] && tracks[0].artworkUrl)),
      };
      return { playlist, tracks };
    }

    async function fetchRecommendPlaylists(limit) {
      const data = await fetchJson(
        net,
        `https://wapi.kuwo.cn/api/pc/classify/playlist/getRcmPlayList?loginUid=0&loginSid=0&pn=1&rn=${limit}&order=hot`
      );
      const list = data && data.data && Array.isArray(data.data.data) ? data.data.data : [];
      return list
        .filter((pl) => pl && pl.id && (!pl.digest || String(pl.digest) === '8'))
        .map((pl) => {
          const cnt = Number(pl.listencnt || 0);
          return {
            playlistId: String(pl.id),
            title: decodeHtml(pl.name || pl.title || '酷我精选歌单'),
            subtitle: cnt >= 10000 ? `${Math.round(cnt / 10000)} 万播放` : '酷我推荐',
            description: decodeHtml(pl.info || pl.desc || pl.intro || ''),
            curator: decodeHtml(pl.uname || '酷我音乐'),
            trackCount: Number(pl.total || 0),
            artworkUrl: httpsUrl(pl.img || pl.pic),
          };
        });
    }

    catalog.register('kw', {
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

      async discover({ section, limit }) {
        const count = Math.min(Math.max(8, limit || 16), 24);
        if (section === 'playlists') {
          const playlists = await fetchRecommendPlaylists(count);
          return { items: playlists, nextCursor: null };
        }

        if (section === 'ranks') {
          const ranks = await Promise.all(
            BANG_LIST.map(async (b) => {
              try {
                const { playlist, tracks } = await fetchBangDetail(b.id, b.title);
                return { ...playlist, previewTracks: tracks.slice(0, 5) };
              } catch {
                return null;
              }
            })
          );
          return { items: ranks.filter(Boolean), nextCursor: null };
        }

        const [playlists, newBang] = await Promise.all([
          fetchRecommendPlaylists(12).catch(() => []),
          fetchBangDetail('17', '酷我新歌榜').catch(() => ({ tracks: [] })),
        ]);
        return {
          items: [...playlists, ...(newBang.tracks || []).slice(0, 12)],
          nextCursor: null,
        };
      },

      async getPlaylist({ playlistId, cursor, limit }) {
        const pidStr = String(playlistId);
        if (pidStr.startsWith('chart-')) {
          const bid = pidStr.slice(6);
          const meta = BANG_LIST.find((b) => b.id === bid);
          const { playlist, tracks } = await fetchBangDetail(bid, meta ? meta.title : undefined);
          const offset = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
          const size = Math.min(Math.max(1, limit || 50), 100);
          const slice = tracks.slice(offset, offset + size);
          return {
            playlist,
            items: slice,
            nextCursor: offset + slice.length < tracks.length ? String(offset + slice.length) : null,
          };
        }

        const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
        const pageSize = Math.min(Math.max(1, limit || 50), 50);
        const data = await fetchJson(
          net,
          `https://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid=${encodeURIComponent(pidStr)}&pn=${page}&rn=${pageSize}&encode=utf8&keyset=pl2012&identity=kuwo&pcmp4=1&vipver=MUSIC_9.0.5.0_W1&newver=1`
        );
        const list = Array.isArray(data && data.musiclist) ? data.musiclist : [];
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
          nextCursor: (page + 1) * pageSize < total ? String(page + 1) : null,
        };
      },
    });
  },
});
