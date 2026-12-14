// @nora-sdk-home
// @nora-sdk-lyrics
// @nora-sdk-playlistRef
// @nora-sdk-musicPages
// @nora-sdk-artistInitial
const { button, feed, section, group, choices, roamMoods, pickRoamTracks, listPage, offset, size, slice, memo, persistentMemo } = catalogHome;

const HEADERS = {
  'User-Agent': 'Mozilla/5.0',
  Accept: 'application/json',
};
const WEB_QS = 'aid=386088&device_platform=web&channel=pc_web';

// Exact 4 official chart IDs used by NoraMusic mobile Qishui adapter
const QS_CHARTS = [
  { id: '7036274230471712007', title: '汽水热歌榜', group: '站内榜' },
  { id: '7060812597884869927', title: '汽水新歌榜', group: '站内榜' },
  { id: '7061475546400005410', title: '汽水欧美榜', group: '语种榜' },
  { id: '7415959718721494311', title: '汽水音乐人歌曲榜', group: '音乐人榜' },
];

// These are the PC discover channel IDs used by the mobile catalog.
const PLAYLIST_CATEGORIES = [
  ['14', '流行', '曲风', true], ['8', '华语', '曲风', true],
  ['9', '欧美', '曲风', true], ['20', '国风', '曲风', true],
  ['18', '民谣', '曲风'], ['15', '摇滚', '曲风'], ['38', '说唱', '曲风'],
  ['16', '电子', '曲风'], ['19', 'R&B', '曲风'], ['69', '治愈', '场景'],
  ['45', '睡前', '场景'], ['40', '学习', '场景'],
].map(([id, name, group, hot]) => ({ id, name, group, hot }));

const GENRE_NAMES = {
  Pop: '流行', 'Chinese Pop': '华语流行', 'Chinese Style': '国风',
  Rock: '摇滚', Electronic: '电子', Folk: '民谣', Rap: '说唱',
  'Hip Hop': '嘻哈', 'Hip-Hop': '嘻哈', Jazz: '爵士', Classical: '古典',
};

function httpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  let clean = url.trim();
  if (clean.startsWith('//')) clean = `https:${clean}`;
  clean = clean.replace(/^http:\/\//i, 'https://');
  return clean.startsWith('https://') ? clean : undefined;
}

// Exact mobile _cover() resolver for ByteDance url_cover { urls, uri }
function resolveCover(cover) {
  if (!cover) return undefined;
  if (typeof cover === 'string') return httpsUrl(cover);
  const urls = Array.isArray(cover.urls) ? cover.urls : [];
  const uri = typeof cover.uri === 'string' ? cover.uri.trim() : '';
  for (const raw of urls) {
    const base = httpsUrl(raw);
    if (!base) continue;
    // QuickJS has no browser URL global. A CDN base is either a bare origin or ends in a slash.
    if (/^https:\/\/[^/?#]+$/.test(base) || base.endsWith('/')) {
      if (!uri) continue;
      const template = /^[\w-]+$/.test(cover.template_prefix || '') ? cover.template_prefix : 'tplv-b829550vbb';
      const suffix = uri.includes('~') ? uri : `${uri}~${template}-crop-center:720:720.jpg`;
      return `${base.replace(/\/+$/, '')}/${suffix.replace(/^\/+/, '')}`;
    }
    return base;
  }
  return httpsUrl(cover.url || cover.cover_url);
}

function mapTrack(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  if (!id) return null;
  const artists = (Array.isArray(raw.artists) ? raw.artists : [])
    .map((a) => (typeof a === 'string' ? a.trim() : a && a.name ? String(a.name).trim() : ''))
    .filter(Boolean);
  const albumObj = raw.album || {};
  const durationMs = Number(raw.duration || 0);
  const artworkUrl = resolveCover(raw.url_cover) || resolveCover(albumObj.url_cover);
  const genres = (Array.isArray(raw.tags) ? raw.tags : []).flatMap((tag) => {
    if (tag?.category?.tag_name !== 'Genre') return [];
    return [tag.first_level_tag?.tag_name, tag.second_level_tag?.tag_name]
      .filter((name) => typeof name === 'string' && name.trim())
      .map((name) => Object.hasOwn(GENRE_NAMES, name) ? GENRE_NAMES[name] : name);
  });

  return {
    platform: 'qs',
    trackId: id,
    title: String(raw.name || '未知歌曲').trim(),
    artists: artists.length ? artists : ['未知艺人'],
    album: typeof albumObj.name === 'string' && albumObj.name.trim() ? albumObj.name.trim() : undefined,
    durationMs: durationMs > 0 ? durationMs : undefined,
    artworkUrl,
    genres: genres.length ? [...new Set(genres)] : undefined,
    qualities: ['128k', '320k', 'flac'],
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

function mapSearchTrack(row) {
  if (!row || row.source !== 'qishui' || row.media_type !== 'music') return null;
  const id = String(row.item_id || '').trim();
  if (!id) return null;
  const artistName =
    row.author_info && typeof row.author_info.name === 'string' && row.author_info.name.trim()
      ? row.author_info.name.trim()
      : '未知艺人';
  const durationSec = Number(row.duration || 0);
  return {
    platform: 'qs',
    trackId: id,
    title: String(row.title || '未知歌曲').trim(),
    artists: [artistName],
    album: undefined,
    durationMs: durationSec > 0 ? durationSec * 1000 : undefined,
    artworkUrl: httpsUrl(row.cover_url),
    qualities: ['128k', '320k', 'flac'],
    sourceBindings: {
      lx: {
        id,
        songmid: id,
        songId: id,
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
    throw new Error(`汽水音乐接口返回 HTTP ${res.status}`);
  }
  const data = JSON.parse(res.body);
  if (Number(data?.status_info?.status_code ?? 0) !== 0) throw new Error('汽水音乐目录暂不可用');
  return data;
}

function qishuiLyrics(raw) {
  if (typeof raw !== 'string') return null;
  const lines = [];
  for (const row of raw.split(/\r\n?|\n/)) {
    const timing = /^\s*\[(\d{1,9}),(\d{1,9})\]/.exec(row);
    if (!timing) continue;
    const startMs = Number(timing[1]);
    const endMs = startMs + Number(timing[2]);
    const text = row.slice(timing[0].length).replace(/<-?\d+,-?\d+(?:,-?\d+)?>/g, '').trim().slice(0, 4096);
    if (endMs <= 86_400_000 && text) lines.push({ startMs, endMs, text });
    if (lines.length >= 2000) break;
  }
  return lines.length ? lines.sort((a, b) => a.startMs - b.startMs) : catalogLyrics.lrc(raw);
}

function chartEntry(raw) {
  const { id, dateLabel, subtitle } = catalogMusic;
  const track = mapTrack(raw);
  if (!track) return null;
  const albumId = id(raw.album?.id);
  return {
    track,
    album: albumId && {
      id: albumId, title: raw.album.name, artworkUrl: resolveCover(raw.album.url_cover) || track.artworkUrl,
      subtitle: subtitle(track.artists.join('、'), dateLabel(Number(raw.album.release_date) * 1000)),
    },
    artists: (Array.isArray(raw.artists) ? raw.artists : []).flatMap((artist) => {
      const key = id(artist?.id);
      const title = artist?.name || artist?.simple_display_name;
      if (!key || !title) return [];
      const fallbackAvatarUrl = resolveCover(artist.user_info?.medium_avatar_url)?.replace(
        /^https:\/\/(p(?:3|6|9|11|26))\.douyinpic\.com(?=\/aweme\/)/i,
        'https://$1-luna.douyinpic.com',
      );
      return [{
        id: key, title,
        artworkUrl: resolveCover(artist.url_avatar), fallbackAvatarUrl,
      }];
    }),
  };
}

function createMusicPages(kv, fetchChartDetail, loadTrackPage) {
  const { countLabel, unique, settleInPairs } = catalogMusic;
  const loadChartEntries = persistentMemo(kv, 'directory-chart-entries-v1',
    async (id) => (await fetchChartDetail(id)).entries, { maximum: QS_CHARTS.length });
  const loadIndex = memo(async () => {
    const results = await settleInPairs(QS_CHARTS, ({ id }) => loadChartEntries(id));
    const albums = new Map();
    const artists = new Map();
    function add(collection, item, track, album) {
      if (!item?.title) return;
      if (!collection.has(item.id)) collection.set(item.id, { item: { ...item }, tracks: new Map(), albums: new Map() });
      const entry = collection.get(item.id);
      if (!entry.item.artworkUrl && item.artworkUrl) entry.item.artworkUrl = item.artworkUrl;
      if (!entry.item.fallbackAvatarUrl && item.fallbackAvatarUrl) entry.item.fallbackAvatarUrl = item.fallbackAvatarUrl;
      entry.tracks.set(track.trackId, track);
      if (album?.title) entry.albums.set(album.id, album);
    }
    for (const result of results) {
      if (result.status !== 'fulfilled') continue;
      for (const { track, album, artists: credits } of result.value) {
        add(albums, album, track);
        for (const artist of credits) add(artists, artist, track, album);
      }
    }
    if (results.every(({ status }) => status === 'rejected')) throw results[0].reason;
    return { albums, artists };
  }, 1);

  async function entry(type, selection) {
    const item = (await loadIndex())[type].get(selection);
    if (!item) throw new Error('该条目暂未收录在汽水榜单中。');
    return item;
  }

  const artistSummary = ({ item, tracks }) => ({
    id: item.id, title: item.title, artworkUrl: item.artworkUrl || item.fallbackAvatarUrl,
    subtitle: countLabel(tracks.size, '首上榜歌曲'),
  });

  const related = memo(async (key) => {
    const { tracks } = await entry('artists', key);
    const rankedTracks = [...tracks.values()];
    const reference = rankedTracks[0].trackId;
    const page = await loadTrackPage(reference).catch(() => null);
    const trackPage = page?.seo_track;
    const matches = trackPage?.track?.id === reference && Array.isArray(trackPage.artist_tracks)
      ? trackPage.artist_tracks.flatMap((row) => {
        const raw = row?.track ?? row;
        if (!Array.isArray(raw?.artists) || !raw.artists.some((artist) => artist?.id === key)) return [];
        const track = mapTrack(raw);
        return track ? [track] : [];
      }) : [];
    return unique([...rankedTracks, ...matches], 'trackId');
  });

  return catalogMusic.create({
    albumLabel: '榜单专辑', artistLabel: '榜单歌手',
    albumScope: '来自汽水官方榜单收录专辑。',
    artistScope: '来自汽水官方榜单收录歌手，支持按首字母快速检索。',
    albumTrackLabel: '榜单收录曲目', artistTrackLabel: '榜单与相关作品', artistAlbumLabel: '榜单收录专辑',
    async albums({ cursor, limit }) {
      const { albums } = await loadIndex();
      return slice([...albums.values()].map(({ item }) => item), offset(cursor), limit);
    },
    async artists({ initial, cursor, limit }) {
      const { artists } = await loadIndex();
      const items = [...artists.values()].filter(({ item }) => !initial || catalogArtistInitial(item.title) === initial);
      return { ...slice(items.map(artistSummary), offset(cursor), limit), initialHandled: true };
    },
    async album(key) {
      return (await entry('albums', key)).item;
    },
    async artist(key) {
      return artistSummary(await entry('artists', key));
    },
    async albumTracks({ selection, cursor, limit }) {
      return slice([...(await entry('albums', selection)).tracks.values()], offset(cursor), limit);
    },
    async artistTracks({ selection, cursor, limit }) {
      return slice(await related(selection), offset(cursor), limit);
    },
    async artistAlbums({ selection, cursor, limit }) {
      return slice([...(await entry('artists', selection)).albums.values()], offset(cursor), limit);
    },
  });
}

module.exports = definePlugin({
  setup({ catalog, net, kv }) {
    const chartCache = new Map();
    const chartCacheTtl = 2 * 60_000;

    async function fetchChartDetail(chartId) {
      const id = String(chartId);
      const cached = chartCache.get(id);
      if (cached && cached.expiresAt > Date.now()) {
        chartCache.delete(id);
        chartCache.set(id, cached);
        return cached;
      }
      const data = await fetchJson(
        net,
        `https://api.qishui.com/luna/pc/charts/${encodeURIComponent(id)}?${WEB_QS}`
      );
      const chart = data.chart;
      if (String(chart?.id) !== id || !Array.isArray(chart.track_ranks)) throw new Error('未找到汽水榜单');
      const chartMeta = QS_CHARTS.find((rank) => rank.id === id);
      const ranks = chart.track_ranks;
      const entries = ranks.map((r) => chartEntry(r?.track)).filter(Boolean);
      const tracks = entries.map(({ track }) => track);
      const style = chart.style || {};
      const playlist = {
        playlistId: `chart-${id}`,
        title: String(chart.title || chartMeta?.title || `汽水榜单 #${chartId}`).trim(),
        subtitle: String(style.desc || `${tracks.length} 首上榜`).trim(),
        description: String(style.desc || '').trim().slice(0, 500),
        curator: '汽水音乐',
        trackCount: tracks.length,
        artworkUrl: resolveCover(style.bg_url) || tracks[0]?.artworkUrl,
        rankGroup: chartMeta?.group,
      };
      const result = { playlist, tracks, entries, expiresAt: Date.now() + chartCacheTtl };
      chartCache.delete(id);
      chartCache.set(id, result);
      while (chartCache.size > 8) chartCache.delete(chartCache.keys().next().value);
      return result;
    }
    const loadTrackPage = (key) => fetchJson(net,
      `https://beta-luna.douyin.com/luna/h5/seo_track?device_platform=web&track_id=${encodeURIComponent(key)}`);
    const musicPages = createMusicPages(kv, fetchChartDetail, loadTrackPage);
    const { tabs: navTabs } = musicPages;

    const loadDiscoverPlaylists = memo(async (categoryId) => {
      if (categoryId && !PLAYLIST_CATEGORIES.some(({ id }) => id === categoryId)) throw new Error('汽水歌单分类无效');
      const data = await fetchJson(
        net,
        `https://api.qishui.com/luna/pc/discover/mix?${WEB_QS}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            block_type: 'discover_playlist_mix',
            feed_discover_extra: {},
            sub_channel_id: categoryId ? Number(categoryId) : 0,
          }),
        }
      );
      const blocks = data.inner_block;
      if (!Array.isArray(blocks)) throw new Error('汽水歌单列表格式已变化');
      const playlists = [];
      const seen = new Set();
      for (const block of blocks) {
        const resources = Array.isArray(block && block.resources) ? block.resources : [];
        for (const res of resources) {
          if (!res || res.type !== 'playlist') continue;
          const pl = res.entity && res.entity.playlist;
          if (!pl || !pl.id) continue;
          const id = String(pl.id).trim();
          if (seen.has(id)) continue;
          seen.add(id);
          playlists.push({
            playlistId: id,
            title: String(pl.title || '汽水精选歌单').trim(),
            subtitle:
              typeof pl.desc === 'string' && pl.desc.trim()
                ? pl.desc.trim().slice(0, 48)
                : pl.count_tracks
                  ? `${pl.count_tracks} 首歌曲`
                  : '汽水精选',
            description: typeof pl.desc === 'string' ? pl.desc.trim().slice(0, 500) : '',
            curator: (pl.owner && pl.owner.nickname) || '汽水音乐',
            trackCount: Number(pl.count_tracks || 0),
            artworkUrl: resolveCover(pl.url_cover),
          });
        }
      }
      return playlists;
    });

    catalog.register('qs', {
      resolvePlaylistRef: catalogPlaylistRef.createResolver({ platform: 'qs', net }),
      async getLyrics({ trackId }) {
        if (!/^\d+$/.test(trackId)) return null;
        const res = await net.request('api', {
          url: `https://beta-luna.douyin.com/luna/h5/seo_track?device_platform=web&track_id=${trackId}`,
          headers: HEADERS,
        });
        if (res.status < 200 || res.status >= 300) throw new Error(`汽水歌词接口返回 HTTP ${res.status}`);
        const root = JSON.parse(res.body);
        const status = Number(root?.status_code ?? root?.status_info?.status_code ?? 0);
        if (status === 1000091) return null;
        if (status !== 0 || String(root?.seo_track?.track?.id) !== trackId) throw new Error('汽水歌词响应无效');
        return qishuiLyrics(root.lyric?.content);
      },
      async search({ query, cursor, limit }) {
        const keyword = String(query || '').trim();
        if (!keyword) return { items: [], nextCursor: null };
        const pageSize = Math.min(Math.max(1, limit || 30), 50);
        let url = `https://api-vehicle.volcengine.com/v2/search/type?keyword=${encodeURIComponent(keyword)}&search_type=music&search_source=qishui&limit=${pageSize}`;
        if (cursor) url += `&search_params=${encodeURIComponent(cursor)}`;
        const data = await fetchJson(net, url);
        if (data && data.errno != null && String(data.errno) !== '0') {
          throw new Error(`汽水搜索错误: ${data.errno}`);
        }
        const box = (data && data.data) || {};
        const list = Array.isArray(box.list) ? box.list : [];
        const items = list.map(mapSearchTrack).filter(Boolean);
        const nextCursor =
          box.has_more && typeof box.search_params === 'string' && box.search_params
            ? box.search_params
            : null;
        return { items, nextCursor };
      },

      async home({ pageId, selection, cursor, limit }) {
        const music = musicPages.home({ pageId, selection, cursor, limit });
        if (music) return music;
        switch (pageId) {
          case 'home': return { nodes: [
            navTabs('home'),
            feed('editorial', '精选推荐'),
            section('playlists', '精选歌单', [feed('featured', '精选歌单')], 'playlists', '全部分类'),
            section('hot-charts', '热门排行榜', [feed('charts-preview', '热门排行榜')], 'charts', '查看全部榜单'),
            section('new-music', '新歌速递', [feed('new-preview', '新歌')], 'charts', '前往排行榜'),
          ] };
          case 'charts-preview': {
            const items = await Promise.all(QS_CHARTS.slice(0, 3).map(async (chart) => {
              try {
                const { playlist, tracks } = await fetchChartDetail(chart.id);
                return { ...playlist, previewTracks: tracks.slice(0, 3) };
              } catch {
                return { playlistId: `chart-${chart.id}`, title: chart.title, curator: '汽水音乐' };
              }
            }));
            return listPage(items, { style: 'preview', columns: 3 });
          }
          case 'editorial': {
            const items = await loadDiscoverPlaylists();
            return listPage(items.slice(0, 3), { layout: 'grid', columns: 3, style: 'feature' });
          }
          case 'featured': {
            const items = await loadDiscoverPlaylists();
            const rest = items.slice(3, 8);
            return listPage(rest.length >= 5 ? rest : items.slice(0, 5), { columns: 5 });
          }
          case 'new':
          case 'new-preview': {
            const preview = pageId === 'new-preview';
            const { tracks } = await fetchChartDetail(QS_CHARTS[1].id);
            const genres = [...new Set(tracks.flatMap((track) => track.genres ?? []))];
            const selected = genres.includes(selection) ? selection : undefined;
            const filtered = selected ? tracks.filter((track) => track.genres?.includes(selected)) : tracks;
            const result = slice(filtered, offset(cursor), preview ? 8 : size(limit));
            const page = listPage(result.items, {
              type: 'track', layout: preview ? 'grid' : 'stack', columns: preview ? 2 : undefined, style: 'row',
              nextCursor: preview ? null : result.nextCursor,
            });
            if (!preview && !cursor && genres.length) {
              page.nodes.unshift(choices('new', '汽水新歌曲风', selected, genres.map((name) => ({ id: name, name }))));
            }
            return { title: preview ? undefined : '汽水新歌', ...page };
          }
          case 'playlists': return { title: '汽水歌单', nodes: [
            navTabs('playlists'),
            choices('playlists', '汽水歌单分类', selection, PLAYLIST_CATEGORIES),
            feed('playlist-results', '歌单', selection),
          ] };
          case 'playlist-results': {
            const result = slice(await loadDiscoverPlaylists(selection), offset(cursor), size(limit));
            return listPage(result.items, { nextCursor: result.nextCursor, empty: '当前分类暂无歌单' });
          }
          case 'charts': {
            const groups = [...new Set(QS_CHARTS.map((chart) => chart.group))];
            return { title: '汽水榜单', nodes: [
              navTabs('charts'),
              ...groups.map((name, index) => section(`chart-group-${index}`, name, [feed('chart-previews', '榜单', name)])),
            ] };
          }
          case 'roam': return { title: '音乐漫游', nodes: [
            navTabs('roam'),
            roamMoods(selection),
            feed('roam-tracks', '漫游推荐', selection),
          ] };
          case 'roam-tracks': {
            const { tracks } = await fetchChartDetail(QS_CHARTS[1].id);
            return listPage(pickRoamTracks(tracks, selection, 16), { type: 'track', layout: 'grid', columns: 2, style: 'row', empty: '暂无可漫游曲目' });
          }
          case 'chart-previews': {
            const charts = QS_CHARTS.filter(({ group }) => group === selection);
            const items = await Promise.all(charts.map(async (chart) => {
              try {
                const { playlist, tracks } = await fetchChartDetail(chart.id);
                return { ...playlist, previewTracks: tracks.slice(0, 3) };
              } catch {
                return { playlistId: `chart-${chart.id}`, title: chart.title, curator: '汽水音乐' };
              }
            }));
            return listPage(items, { style: 'preview', columns: 2 });
          }
          default: throw new Error('汽水页面不存在');
        }
      },

      async getPlaylist({ playlistId, cursor, limit }) {
        const pidStr = String(playlistId);
        if (pidStr.startsWith('chart-')) {
          const cid = pidStr.slice(6);
          const { playlist, tracks } = await fetchChartDetail(cid);
          const offset = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
          const size = Math.min(Math.max(1, limit || 50), 50);
          const slice = tracks.slice(offset, offset + size);
          return {
            playlist,
            items: slice,
            nextCursor: offset + slice.length < tracks.length ? String(offset + slice.length) : null,
          };
        }

        const cur = cursor || '0';
        const count = Math.min(Math.max(1, limit || 50), 50);
        const data = await fetchJson(
          net,
          `https://api.qishui.com/luna/pc/playlist/detail?${WEB_QS}&playlist_id=${encodeURIComponent(pidStr)}&cursor=${encodeURIComponent(cur)}&count=${count}`
        );
        const pl = (data && data.playlist) || {};
        const resources = Array.isArray(data && data.media_resources) ? data.media_resources : [];
        const items = resources
          .filter((r) => r && r.type === 'track')
          .map((r) => mapTrack(r.entity && r.entity.track_wrapper && r.entity.track_wrapper.track))
          .filter(Boolean);
        const playlist = {
          playlistId: pidStr,
          title: String(pl.title || `汽水歌单 #${pidStr}`).trim(),
          subtitle: `${Number(pl.count_tracks || items.length)} 首歌曲`,
          description: typeof pl.desc === 'string' ? pl.desc.trim().slice(0, 500) : '',
          curator: (pl.owner && pl.owner.nickname) || '汽水音乐',
          trackCount: Number(pl.count_tracks || items.length),
          artworkUrl: resolveCover(pl.url_cover) || (items[0] && items[0].artworkUrl),
        };
        const nextCursor =
          resources.length > 0 && data.has_more === true && data.next_cursor && String(data.next_cursor) !== cur
            ? String(data.next_cursor)
            : null;
        return { playlist, items, nextCursor };
      },
    });
  },
});
