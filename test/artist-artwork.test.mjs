import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { readSource } from '../tools/nmp.mjs';

async function loadCatalog(key, respond, storage = new Map()) {
  const { source } = await readSource(fileURLToPath(new URL(`../catalogs/${key}/`, import.meta.url)));
  const module = { exports: null };
  runInNewContext(source, { module, definePlugin: (plugin) => plugin, Intl: undefined, setTimeout, clearTimeout });
  let provider;
  module.exports.setup({
    catalog: { register(key, value) { provider = value; } },
    kv: {
      async get(key) { return storage.get(key); },
      async set(key, value) { storage.set(key, structuredClone(value)); },
    },
    net: { async request(permission, { url }) {
      assert.equal(permission, 'api');
      const data = await respond(new URL(url));
      return { status: data ? 200 : 503, body: JSON.stringify(data) };
    } },
  });
  return (pageId, selection, cursor = null, limit = 2, artworkJsonLookup = false) =>
    provider.home({ pageId, selection, cursor, limit, artworkJsonLookup });
}

function cards(page) {
  const grid = page.nodes.find(({ id }) => id === 'items');
  return Array.from(grid?.children ?? [], ({ children }) => ({
    name: children[1].text, artworkUrl: children[0].artworkUrl,
  }));
}

test('MiGu filters the full Chinese directory before loading and caching a page of avatars', async () => {
  const host = 'https://d.musicapp.migu.cn';
  const directoryImage = (key) => `${host}/data/oss/${key}_s.webp`;
  const detailImage = (key) => `${host}/data/oss/${key}-medium.webp`;
  const singer = (key, name) => ({ resId: String(key), txt: name, img: directoryImage(key) });
  const directory = [
    ...Array.from({ length: 140 }, (_, i) => singer(i + 1, `张${i}`)),
    singer(141, '戴佩妮'), singer(142, '邓紫棋'), singer(143, '动力火车'),
  ];
  const requests = [];
  let directoryRequests = 0;
  const respond = (url) => {
    if (url.pathname === '/pc/bmw/singer-index/list/v1.0') {
      directoryRequests++;
      assert.equal(url.searchParams.get('tab'), 'huayu-nan');
      return { data: { contents: directory } };
    }
    assert.equal(url.pathname, '/pc/bmw/singer/info/v1.1');
    const key = Number(url.searchParams.get('singerId'));
    requests.push(key);
    if (key === 142) return null;
    return { data: { contents: [{ contents: [{
      view: 'ZJ-SingerDetail-Item', action: `mgmusic://singer-info?id=${key}`,
      txt: directory[key - 1].txt, img: directoryImage(key), img2: detailImage(key),
    }] }] } };
  };
  const storage = new Map();
  let home = await loadCatalog('mg', respond, storage);
  const lazy = await home('artist-list', 'huayu-nan::D', null, 2, true);
  assert.deepEqual(cards(lazy), [
    { name: '戴佩妮', artworkUrl: directoryImage(141) },
    { name: '邓紫棋', artworkUrl: directoryImage(142) },
  ]);
  const image = lazy.nodes[0].children[0].children[0];
  assert.equal(new URL(image.artworkLookupUrl).searchParams.get('singerId'), '141');
  assert.deepEqual(requests, [], 'The list does not request a singer profile when the host can load images separately');
  const lazyLast = await home('artist-list', 'huayu-nan::D', lazy.nextCursor, 2, true);
  assert.deepEqual(cards(lazyLast), [{ name: '动力火车', artworkUrl: directoryImage(143) }]);
  assert.equal(lazyLast.nextCursor, null);

  const page = await home('artist-list', 'huayu-nan::D');
  assert.equal(page.nextCursor, '2');
  assert.deepEqual(cards(page), [
    { name: '戴佩妮', artworkUrl: detailImage(141) },
    { name: '邓紫棋', artworkUrl: directoryImage(142) },
  ]);
  const last = await home('artist-list', 'huayu-nan::D', page.nextCursor);
  assert.equal(last.nextCursor, null);
  assert.deepEqual(cards(last), [{ name: '动力火车', artworkUrl: detailImage(143) }]);
  assert.deepEqual(requests, [141, 142, 143]);

  home = await loadCatalog('mg', respond, storage);
  assert.deepEqual(cards(await home('artist-list', 'huayu-nan::D')), cards(page));
  assert.deepEqual(cards(await home('artist-list', 'huayu-nan::D', page.nextCursor)), cards(last));
  assert.deepEqual(requests, [141, 142, 143, 142], 'Only the failed detail lookup should be retried');
  await home('artist-list', 'huayu-nan::Z', null, 2, true);
  assert.equal(directoryRequests, 1, 'Letters share the same category after reopening');

  const key = 'artist-directories-v1';
  storage.set(key, storage.get(key).map(([category, , value]) => [category, 0, value]));
  home = await loadCatalog('mg', respond, storage);
  await home('artist-list', 'huayu-nan::D', null, 2, true);
  assert.equal(directoryRequests, 2, 'An expired category is fetched again');
});

test('Qishui merges artwork from later chart entries and keeps Chinese artists in the letter filter', async () => {
  const template = {
    uri: 'tos-cn-v-cover/avatar', urls: ['https://p3-luna.douyinpic.com/img/'],
    template_prefix: 'tplv-b829550vbb',
  };
  const fallback = {
    medium_avatar_url: { urls: ['https://p3.douyinpic.com/aweme/720x720/aweme-avatar/profile.jpeg'] },
  };
  const tracks = [
    ...Array.from({ length: 30 }, (_, i) => [{ name: `周${i}`, id: String(100 + i) }]),
    [{ name: '戴佩妮', id: '34', user_info: fallback }],
    [{ name: '邓紫棋', id: '35', user_info: fallback }],
    [{ name: '动力火车', id: '36' }],
  ];
  let requests = 0;
  const respond = (url) => {
    requests++;
    const key = url.pathname.split('/').pop();
    const rows = key === '7036274230471712007' ? tracks
      : key === '7060812597884869927' ? [[{ name: '戴佩妮', id: '34', url_avatar: template }]]
        : [];
    return { chart: { id: key, track_ranks: rows.map((artists, i) => ({
      track: { id: `${key}${i}`, name: `歌曲${i}`, artists },
    })) } };
  };
  const storage = new Map();
  let home = await loadCatalog('qs', respond, storage);
  const page = await home('artist-list', '::D');
  const artworkUrl = 'https://p3-luna.douyinpic.com/img/tos-cn-v-cover/avatar~tplv-b829550vbb-crop-center:720:720.jpg';
  assert.deepEqual(cards(page), [
    { name: '戴佩妮', artworkUrl },
    { name: '邓紫棋', artworkUrl: 'https://p3-luna.douyinpic.com/aweme/720x720/aweme-avatar/profile.jpeg' },
  ]);
  assert.equal(page.nextCursor, '2');
  const last = await home('artist-list', '::D', page.nextCursor);
  assert.deepEqual(cards(last), [{ name: '动力火车', artworkUrl: undefined }]);
  assert.equal(last.nextCursor, null);
  const detail = await home('artist', '34');
  assert.equal(detail.nodes[0].children[0].artworkUrl, artworkUrl);
  assert.equal(requests, 4, 'The directory, pagination and artist details should share the chart index');

  home = await loadCatalog('qs', respond, storage);
  assert.deepEqual(cards(await home('artist-list', '::D')), cards(page));
  assert.deepEqual(cards(await home('artist-list', '::D', page.nextCursor)), cards(last));
  assert.equal(requests, 4, 'Reopening can build the same directory from saved chart entries');
});

test('NetEase, QQ and Kuwo keep upstream letter filtering and prefer usable large artwork', async () => {
  const wy = await loadCatalog('wy', (url) => {
    assert.equal(url.searchParams.get('initial'), '90');
    assert.equal(url.searchParams.get('offset'), '24');
    return { artists: [{
      id: 123, name: '周杰伦', img1v1Id_str: '0', img1v1Url: 'https://p1.music.126.net/cover/default.jpg',
      picUrl: '//p2.music.126.net/cover/avatar.jpg?param=100y100',
    }] };
  });
  assert.deepEqual(cards(await wy('artist-list', 'all::Z', '24')), [
    { name: '周杰伦', artworkUrl: 'https://p2.music.126.net/cover/avatar.jpg?param=400y400' },
  ]);

  const mid = '001BLpXF2DyJe2';
  const qqPhoto = (size) => `https://y.gtimg.cn/music/photo_new/T001R${size}x${size}M000${mid}.webp`;
  const tx = await loadCatalog('tx', (url) => {
    const { result: { method, param } } = JSON.parse(url.searchParams.get('data'));
    if (method === 'GetSingerSongList') {
      return { result: { code: 0, data: { songList: [{ songInfo: { singer: [{ mid, name: '林俊杰' }] } }] } } };
    }
    assert.equal(method, 'GetSingerListIndex');
    assert.equal(param.index, 12);
    assert.equal(param.sin, 80);
    return { result: { code: 0, data: {
      singerlist: [{ singer_mid: mid, singer_name: '林俊杰', singer_pic: qqPhoto(300) }], total: 81,
    } } };
  });
  const detail = await tx('artist', mid);
  assert.equal(detail.nodes[0].children[0].artworkUrl, qqPhoto(500));
  assert.deepEqual(cards(await tx('artist-list', 'all::L', '80')), [
    { name: '林俊杰', artworkUrl: qqPhoto(500) },
  ]);

  const kw = await loadCatalog('kw', (url) => {
    assert.equal(url.searchParams.get('prefix'), 'Z');
    assert.equal(url.searchParams.get('pn'), '5');
    return { code: 200, data: { artistList: [{
      id: 927, name: '赵学而', hts_pic: ' ', pic300: '//img4.kwcdn.kuwo.cn/star/starheads/300/s4s66/81/avatar.jpg',
    }] } };
  });
  assert.deepEqual(cards(await kw('artist-list', '0::Z', '5')), [
    { name: '赵学而', artworkUrl: 'https://img4.kuwo.cn/star/starheads/500/s4s66/81/avatar.jpg' },
  ]);
});
