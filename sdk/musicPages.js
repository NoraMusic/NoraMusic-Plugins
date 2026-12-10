// Shared layout for plugin-owned album and artist pages.
const catalogMusic = (() => {
  const { feed, group, listPage, navTabs, note, openPage, section, size } = catalogHome;

  function id(value, pattern = /^[1-9]\d{0,31}$/) {
    const key = typeof value === 'string' || Number.isSafeInteger(value) ? String(value).trim() : '';
    return pattern.test(key) ? key : '';
  }

  function clean(value, max = 160) {
    return typeof value === 'string' ? value.replace(/\u0000/g, '').trim().slice(0, max).trim() : '';
  }

  function credits(rows) {
    return Array.isArray(rows) ? rows.map((row) => clean(row?.name)).filter(Boolean).join('、') : '';
  }

  function countLabel(value, unit) {
    const count = Number(value);
    return Number.isSafeInteger(count) && count > 0 ? `${count} ${unit}` : '';
  }

  function dateLabel(value) {
    if (typeof value === 'string') return value.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? '';
    return Number.isFinite(value) && value > 0 && value <= 8.64e15 ? new Date(value).toISOString().slice(0, 10) : '';
  }

  function subtitle(...values) {
    return values.filter(Boolean).join(' · ');
  }

  function rows(value, message) {
    if (!Array.isArray(value)) throw new Error(message);
    return value;
  }

  function unique(items, key = 'id') {
    const seen = new Set();
    return items.filter((item) => {
      const value = item?.[key];
      if (!value || seen.has(value)) return false;
      seen.add(value);
      return true;
    });
  }

  async function settleInPairs(items, load) {
    const results = [];
    for (let index = 0; index < items.length; index += 2) {
      // The desktop host permits two concurrent requests per plugin.
      results.push(...await Promise.allSettled(items.slice(index, index + 2).map(load)));
    }
    return results;
  }

  function text(id, value, tone = 'muted', size = 'medium') {
    return { type: 'text', id, text: value, tone, size };
  }

  function image(item, type, action) {
    return {
      type: 'image', id: 'artwork', artworkUrl: item.artworkUrl, alt: action ? clean(item.title) : '',
      shape: type === 'artist' ? 'circle' : undefined, action,
    };
  }

  function cards(items, type, nextCursor, cursor) {
    const nodes = unique(items).filter((item) => clean(item.title)).map((item) => ({
      ...group(`${type}-${item.id}`, 'stack', [
        image(item, type, openPage(type, item.id)),
        text('name', clean(item.title), 'default'),
        ...(clean(item.subtitle) ? [text('caption', clean(item.subtitle), 'muted', 'small')] : []),
      ]),
      presentation: 'artwork-card',
    }));
    return {
      nodes: nodes.length ? [group('items', 'grid', nodes, 6)] : cursor ? [] : [note('当前没有可显示的内容。')],
      nextCursor: nextCursor ?? null,
    };
  }

  function header(item, type) {
    const details = [
      clean(item.subtitle, 500) && text('metadata', clean(item.subtitle, 500)),
      clean(item.description, 1200) && text('description', clean(item.description, 1200), 'default'),
    ].filter(Boolean);
    return {
      ...group('details', 'row', [
        image(item, type),
        group('metadata', 'stack', details),
      ]),
      presentation: 'artwork-header',
    };
  }

  function create({
    albums, artists, album, artist, albumTracks, artistTracks, artistAlbums,
    albumLabel = '专辑', artistLabel = '歌手', artistFilters,
    albumTrackLabel = '曲目', artistTrackLabel = '歌曲', artistAlbumLabel = '专辑',
    artistScope,
  }) {
    const tabs = (selected) => navTabs(selected, [{ id: 'albums', label: '专辑' }, { id: 'artists', label: '歌手' }]);

    function listScreen(type, label, selection, filters, scope) {
      const pageId = `${type}s`;
      const filter = filters?.find(({ id }) => id === selection) ?? filters?.[0];
      const nodes = [tabs(pageId)];
      if (filter) nodes.push({
        type: 'choices', id: 'artist-filters', label: '歌手分类', selected: filter.id, shortcuts: 5,
        options: filters.map(({ id, label }) => ({ id, label, action: openPage(pageId, id) })),
      });
      nodes.push(section('catalog', label, [
        ...(scope ? [note(scope)] : []),
        feed(`${type}-list`, label, filter?.id),
      ]));
      return { title: label, nodes };
    }

    async function cardPage(load, input, type) {
      const { items, nextCursor } = await load(input);
      return cards(items, type, nextCursor, input.cursor);
    }

    async function trackPage(load, input) {
      const { items, nextCursor } = await load(input);
      if (!items.length && input.cursor) return { nodes: [], nextCursor: nextCursor ?? null };
      return listPage(items, { type: 'track', style: 'row', layout: 'stack', empty: '当前没有可显示的曲目。', nextCursor });
    }

    async function detail(load, type, selection, sections) {
      const item = await load(selection);
      if (!item || item.id !== selection || !clean(item.title)) throw new Error('未找到对应的曲库条目。');
      return {
        title: clean(item.title),
        nodes: [
          header(item, type),
          ...sections.map(([pageId, label]) => section(`${pageId}-section`, label, [feed(pageId, label, selection)])),
        ],
      };
    }

    return {
      tabs,
      home({ pageId, selection, cursor, limit }) {
        const input = { selection, cursor, limit: size(limit, 24) };
        switch (pageId) {
          case 'albums': return listScreen('album', albumLabel);
          case 'artists': return listScreen('artist', artistLabel, selection, artistFilters, artistScope);
          case 'album-list': return cardPage(albums, input, 'album');
          case 'artist-list': return cardPage(artists, input, 'artist');
          case 'album': return detail(album, 'album', selection, [['album-tracks', albumTrackLabel]]);
          case 'artist': return detail(artist, 'artist', selection, [
            ['artist-tracks', artistTrackLabel], ['artist-albums', artistAlbumLabel],
          ]);
          case 'album-tracks': return trackPage(albumTracks, input);
          case 'artist-tracks': return trackPage(artistTracks, input);
          case 'artist-albums': return cardPage(artistAlbums, input, 'album');
          default: return undefined;
        }
      },
    };
  }

  return { id, clean, credits, countLabel, dateLabel, subtitle, rows, unique, settleInPairs, create };
})();
