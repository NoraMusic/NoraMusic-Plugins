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
      ...(item.artworkLookupUrl && { artworkLookupUrl: item.artworkLookupUrl, artworkLookupJson: item.artworkLookupJson }),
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
      nodes: nodes.length ? [group('items', 'grid', nodes, type === 'album' ? 5 : 6)] : cursor ? [] : [note('当前没有可显示的内容。')],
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

  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const PINYIN_BOUNDS = [
    ['A', '阿'], ['B', '芭'], ['C', '擦'], ['D', '搭'], ['E', '蛾'], ['F', '发'],
    ['G', '噶'], ['H', '哈'], ['J', '击'], ['K', '喀'], ['L', '垃'], ['M', '妈'],
    ['N', '拿'], ['O', '哦'], ['P', '啪'], ['Q', '期'], ['R', '然'], ['S', '撒'],
    ['T', '塌'], ['W', '挖'], ['X', '昔'], ['Y', '压'], ['Z', '匝'],
  ];
  const zhCollator = typeof Intl !== 'undefined' && Intl.Collator
    ? new Intl.Collator('zh-Hans-CN-u-co-pinyin')
    : null;

  function artistInitialOf(name) {
    const first = clean(name).replace(/^[\s"'“”‘’《》【】()（）·.\-]+/, '').slice(0, 1);
    if (!first) return '';
    if (/^[A-Za-z]$/.test(first)) return first.toUpperCase();
    if (zhCollator && /[\u4e00-\u9fff]/.test(first)) {
      let matched = 'A';
      for (const [letter, boundary] of PINYIN_BOUNDS) {
        if (zhCollator.compare(first, boundary) >= 0) matched = letter;
        else break;
      }
      return matched;
    }
    return '';
  }

  function parseArtistSelection(raw, filters) {
    const textValue = typeof raw === 'string' ? raw : '';
    const sep = textValue.indexOf('::');
    const rawFilter = sep >= 0 ? textValue.slice(0, sep) : textValue;
    const rawInitial = sep >= 0 ? textValue.slice(sep + 2).toUpperCase() : '';
    const filter = filters?.find(({ id }) => id === rawFilter) ?? filters?.[0];
    const initial = ALPHABET.includes(rawInitial) ? rawInitial : '';
    return { filter, initial };
  }

  function encodeArtistSelection(filterId, initial) {
    if (!initial) return filterId || undefined;
    return `${filterId ?? ''}::${initial}`;
  }

  function parseAlbumSelection(raw, filters, sorts) {
    const textValue = typeof raw === 'string' ? raw : '';
    const sep = textValue.indexOf('::');
    const rawFilter = sep >= 0 ? textValue.slice(0, sep) : textValue;
    const rawSort = sep >= 0 ? textValue.slice(sep + 2) : '';
    const filter = filters?.find(({ id }) => id === rawFilter) ?? filters?.[0];
    const sort = sorts?.find(({ id }) => id === rawSort) ?? sorts?.[0];
    return { filter, sort };
  }

  function encodeAlbumSelection(filterId, sortId, defaultSortId) {
    if (!sortId || sortId === defaultSortId) return filterId || undefined;
    return `${filterId ?? ''}::${sortId}`;
  }

  function create({
    albums, artists, album, artist, albumTracks, artistTracks, artistAlbums,
    albumLabel = '专辑', artistLabel = '歌手', artistFilters,
    albumFilters, albumSorts, albumScope,
    albumTrackLabel = '曲目', artistTrackLabel = '歌曲', artistAlbumLabel = '专辑',
    artistScope,
  }) {
    const tabs = (selected) => navTabs(selected, [{ id: 'albums', label: albumLabel }, { id: 'artists', label: artistLabel }]);

    function listScreen(type, label, selection, filters, scope) {
      const pageId = `${type}s`;
      const nodes = [tabs(pageId)];
      let feedSelection = selection;

      if (type === 'album' && (albumFilters?.length || albumSorts?.length)) {
        const { filter, sort } = parseAlbumSelection(selection, albumFilters, albumSorts);
        const defaultSortId = albumSorts?.[0]?.id;
        feedSelection = encodeAlbumSelection(filter?.id, sort?.id, defaultSortId);
        if (filter && albumFilters?.length) {
          nodes.push({
            type: 'choices', id: 'album-filters', label: '地区', selected: filter.id, shortcuts: Math.min(albumFilters.length, 10),
            options: albumFilters.map(({ id, label: optLabel }) => ({
              id, label: optLabel, action: openPage(pageId, encodeAlbumSelection(id, sort?.id, defaultSortId)),
            })),
          });
        }
        if (sort && albumSorts?.length) {
          nodes.push({
            type: 'choices', id: 'album-sorts', label: '排序', selected: sort.id, shortcuts: Math.min(albumSorts.length, 6),
            options: albumSorts.map(({ id, label: optLabel }) => ({
              id, label: optLabel, action: openPage(pageId, encodeAlbumSelection(filter?.id, id, defaultSortId)),
            })),
          });
        }
      }

      if (type === 'artist') {
        const { filter, initial } = parseArtistSelection(selection, filters);
        feedSelection = encodeArtistSelection(filter?.id, initial);
        const hasSplitFilters = Boolean(filters?.length && filters.some((f) => f.region && f.kind));
        if (filter && hasSplitFilters) {
          const allFilter = filters.find((f) => !f.region && !f.kind);
          const regions = [];
          const kinds = [];
          if (allFilter) {
            regions.push('全部');
            kinds.push('全部');
          }
          for (const f of filters) {
            if (f.region && !regions.includes(f.region)) regions.push(f.region);
            if (f.kind && !kinds.includes(f.kind)) kinds.push(f.kind);
          }
          const activeRegion = filter.region || '全部';
          const activeKind = filter.kind || '全部';
          const resolveFilter = (nextRegion, nextKind, clicked) => {
            const targetRegion = nextRegion === '全部' ? undefined : nextRegion;
            const targetKind = nextKind === '全部' ? undefined : nextKind;
            const exact = filters.find((f) => f.region === targetRegion && f.kind === targetKind);
            if (exact) return exact;
            if ((clicked === 'region' && targetRegion === undefined) || (clicked === 'kind' && targetKind === undefined)) {
              return allFilter ?? filters[0];
            }
            if (clicked === 'region' && targetRegion !== undefined) {
              return filters.find((f) => f.region === targetRegion) ?? allFilter ?? filters[0];
            }
            if (clicked === 'kind' && targetKind !== undefined) {
              return filters.find((f) => f.kind === targetKind) ?? allFilter ?? filters[0];
            }
            return allFilter ?? filters[0];
          };
          nodes.push({
            type: 'choices', id: 'artist-regions', label: '地区', selected: `region-${activeRegion}`, shortcuts: Math.min(regions.length, 10),
            options: regions.map((r) => ({
              id: `region-${r}`, label: r,
              action: openPage(pageId, encodeArtistSelection(resolveFilter(r, activeKind, 'region').id, initial)),
            })),
          });
          nodes.push({
            type: 'choices', id: 'artist-types', label: '类型', selected: `type-${activeKind}`, shortcuts: Math.min(kinds.length, 10),
            options: kinds.map((k) => ({
              id: `type-${k}`, label: k,
              action: openPage(pageId, encodeArtistSelection(resolveFilter(activeRegion, k, 'kind').id, initial)),
            })),
          });
        } else if (filter && filters?.length) {
          nodes.push({
            type: 'choices', id: 'artist-filters', label: '歌手分类', selected: filter.id, shortcuts: Math.min(filters.length, 10),
            options: filters.map(({ id, label: optLabel }) => ({
              id, label: optLabel, action: openPage(pageId, encodeArtistSelection(id, initial)),
            })),
          });
        }
        // The host limits shortcuts to 12. The full alphabet stays in options.
        nodes.push({
          type: 'choices', id: 'artist-initials', label: '首字母筛选', selected: initial || 'ALL', shortcuts: 12,
          options: [
            { id: 'ALL', label: '热门', action: openPage(pageId, encodeArtistSelection(filter?.id, '')) },
            ...ALPHABET.map((letter) => ({
              id: letter, label: letter, action: openPage(pageId, encodeArtistSelection(filter?.id, letter)),
            })),
          ],
        });
      }

      nodes.push(section('catalog', label, [
        ...(scope ? [note(scope)] : []),
        feed(`${type}-list`, label, feedSelection),
      ]));
      return { title: label, nodes };
    }

    async function cardPage(load, input, type) {
      if (type === 'album' && (albumFilters?.length || albumSorts?.length)) {
        const { filter, sort } = parseAlbumSelection(input.selection, albumFilters, albumSorts);
        const { items, nextCursor } = await load({ ...input, selection: filter?.id, sort: sort?.id });
        return cards(items, type, nextCursor, input.cursor);
      }
      if (type === 'artist') {
        const { filter, initial } = parseArtistSelection(input.selection, artistFilters);
        const baseInput = { ...input, selection: filter?.id, initial };
        const first = await load(baseInput);
        if (!initial || first.initialHandled) {
          return cards(first.items, type, first.nextCursor, input.cursor);
        }
        // Fallback client-side A-Z initial filter for providers without native initial query
        const matched = first.items.filter((item) => artistInitialOf(item?.title) === initial);
        let nextCursor = first.nextCursor ?? null;
        let hops = 0;
        while (matched.length < 18 && nextCursor && hops < 4) {
          const more = await load({ ...baseInput, cursor: nextCursor });
          matched.push(...more.items.filter((item) => artistInitialOf(item?.title) === initial));
          if (more.nextCursor === nextCursor) { nextCursor = null; break; }
          nextCursor = more.nextCursor ?? null;
          hops++;
        }
        return cards(matched, type, nextCursor, input.cursor);
      }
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
      home({ pageId, selection, cursor, limit, deadline, artworkJsonLookup }) {
        const input = { selection, cursor, limit: size(limit, 24), deadline, artworkJsonLookup };
        switch (pageId) {
          case 'albums': return listScreen('album', albumLabel, selection, albumFilters, albumScope);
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
