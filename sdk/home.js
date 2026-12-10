// Author helpers. The packer inlines this file for entry scripts that opt in.
const catalogHome = (() => {
  const openPage = (pageId, selection) => ({ type: 'openPage', pageId, selection });
  const button = (pageId, label, selection) => ({ type: 'button', id: pageId, label, action: openPage(pageId, selection) });
  const feed = (pageId, label, selection) => ({ type: 'feed', id: pageId, pageId, label, selection });
  const group = (id, layout, children, columns) => ({ type: 'group', id, layout, children, columns });
  const section = (id, title, children, pageId, label = '查看全部') => ({
    type: 'section', id, title, children, link: pageId ? { label, action: openPage(pageId) } : undefined,
  });
  const note = (text) => ({ type: 'text', id: 'notice', text, tone: 'muted' });

  function choices(pageId, label, selection, categories) {
    const options = [{ id: 'all', label: '全部', action: openPage(pageId) }];
    const seen = new Set();
    const ordered = [...categories.filter(({ hot }) => hot), ...categories.filter(({ hot }) => !hot)];
    for (const { id, name, group } of ordered) {
      const value = String(id ?? '').trim();
      const title = String(name ?? '').trim();
      if (!value || value.length > 240 || /\u0000/.test(value) || !title || seen.has(value)) continue;
      seen.add(value);
      options.push({
        id: `category-${value}`, label: title.slice(0, 80),
        group: typeof group === 'string' ? group.trim().slice(0, 80) : undefined, action: openPage(pageId, value),
      });
      if (options.length >= 256) break;
    }
    return { type: 'choices', id: 'categories', label, selected: seen.has(selection) ? `category-${selection}` : 'all', options };
  }

  function nodes(items, type, key, style) {
    const unique = new Map();
    for (const item of items) {
      const id = item?.[key];
      if (id && !unique.has(id)) unique.set(id, { type, id: `${type}-${unique.size}`, [type]: item, style });
    }
    return [...unique.values()];
  }

  function listPage(items, { type = 'playlist', id = 'items', layout = 'grid', columns = 4, style, empty = '当前没有内容', nextCursor = null } = {}) {
    const cards = nodes(items, type, type === 'track' ? 'trackId' : 'playlistId', style);
    return { nodes: cards.length ? [group(id, layout, cards, columns)] : [note(empty)], nextCursor };
  }

  function offset(cursor, initial = 0) {
    const value = /^\d{1,8}$/.test(cursor ?? '') ? Number(cursor) : initial;
    return Math.max(initial, value);
  }

  function size(limit, maximum = 24) {
    return Math.min(maximum, Math.max(1, limit || maximum));
  }

  function slice(items, start, count) {
    return {
      items: items.slice(start, start + count),
      nextCursor: start + count < items.length ? String(start + count) : null,
    };
  }

  function memo(load, maximum = 12, ttl = 2 * 60_000) {
    const values = new Map();
    return async (key) => {
      const cached = values.get(key);
      values.delete(key);
      if (cached?.expiresAt > Date.now()) {
        values.set(key, cached);
        return cached.value;
      }
      const value = await load(key);
      values.set(key, { value, expiresAt: Date.now() + ttl });
      if (values.size > maximum) values.delete(values.keys().next().value);
      return value;
    };
  }

  function persistentMemo(kv, key, load, { maximum = 48, ttl = 30 * 60_000, maxChars = 260_000 } = {}) {
    const entries = new Map();
    const pending = new Map();
    let restored;

    function remember(row) {
      const [input] = row;
      const entry = { row, chars: JSON.stringify(row).length + 1 };
      entries.delete(input);
      entries.set(input, entry);
      while (entries.size > maximum) entries.delete(entries.keys().next().value);
      return entry;
    }

    function snapshot() {
      // Bound the serialized value below the host's 1 MiB message limit, including UTF-8 text.
      let chars = 2;
      const saved = [];
      for (const entry of [...entries.values()].reverse()) {
        if (chars + entry.chars > maxChars) continue;
        chars += entry.chars;
        saved.push(entry.row);
      }
      return saved.reverse();
    }

    return async (input) => {
      await (restored ??= kv.get(key).then((saved) => {
        const now = Date.now();
        if (!Array.isArray(saved)) return;
        for (const row of saved) {
          if (Array.isArray(row) && row.length === 3 && typeof row[0] === 'string' && row[1] > now) remember(row);
        }
      }).catch(() => {}));

      const prior = entries.get(input);
      if (prior?.row[1] > Date.now()) {
        entries.delete(input);
        entries.set(input, prior);
        return prior.row[2];
      }
      entries.delete(input);
      if (pending.has(input)) return pending.get(input);
      const task = (async () => {
        const value = await load(input);
        const now = Date.now();
        for (const [id, { row }] of entries) {
          if (row[1] <= now) entries.delete(id);
        }
        const entry = remember([input, now + ttl, value]);
        if (entry.chars + 2 <= maxChars) {
          await kv.set(key, snapshot()).catch(() => {});
        }
        return value;
      })();
      pending.set(input, task);
      try { return await task; }
      finally { pending.delete(input); }
    };
  }

  const ROAM_MOODS = [
    { id: 'personal', label: '私人漫游' },
    { id: 'drive', label: '开车兜风' },
    { id: 'gaming', label: '游戏上头' },
    { id: 'guofeng', label: '国风雅韵' },
    { id: 'night', label: '深夜氛围' },
  ];

  function navTabs(selected = 'home', pages = []) {
    const tabs = [
      { id: 'home', label: '精选推荐' },
      { id: 'charts', label: '排行榜' },
      { id: 'playlists', label: '分类歌单' },
      ...pages,
    ];
    // A legacy roam route still needs its selected option to pass host validation.
    if (selected === 'roam') tabs.push({ id: 'roam', label: '漫游' });
    return {
      type: 'choices',
      id: 'home-tabs',
      label: '主页视图',
      selected,
      shortcuts: Math.min(tabs.length, 12),
      options: tabs.map(({ id, label }) => ({ id, label, action: openPage(id) })),
    };
  }

  function roamMoods(selection) {
    const active = ROAM_MOODS.some((m) => m.id === selection) ? selection : 'personal';
    return {
      type: 'choices',
      id: 'roam-moods',
      label: '漫游场景',
      selected: active,
      shortcuts: ROAM_MOODS.length,
      options: ROAM_MOODS.map((m) => ({
        id: m.id,
        label: m.label,
        action: openPage('roam', m.id),
      })),
    };
  }

  function pickRoamTracks(tracks, selection, count = 16) {
    const list = Array.isArray(tracks) ? tracks.filter(Boolean) : [];
    if (list.length <= 1) return list;
    const idx = Math.max(0, ROAM_MOODS.findIndex((m) => m.id === selection));
    const shift = (idx * 3) % list.length;
    return [...list.slice(shift), ...list.slice(0, shift)].slice(0, count);
  }

  return { openPage, button, feed, section, group, note, choices, navTabs, roamMoods, pickRoamTracks, nodes, listPage, offset, size, slice, memo, persistentMemo };
})();
