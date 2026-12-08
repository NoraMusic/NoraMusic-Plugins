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

  return { openPage, button, feed, section, group, note, choices, nodes, listPage, offset, size, slice, memo };
})();
