const catalogPlaylistRef = (() => {
  const DOMAINS = {
    kw: ['kuwo.cn'],
    kg: ['kugou.com'],
    tx: ['y.qq.com', 'qqmusic.qq.com', 'qm.qq.com'],
    wy: ['music.163.com', '163cn.tv'],
    mg: ['migu.cn'],
    qs: ['qishui.douyin.com', 'music.douyin.com'],
  };

  function extractUrl(input) {
    const match = String(input || '').match(/https?:\/\/[^\s<>“”"']+/i);
    if (!match) return null;
    const cleaned = match[0].replace(/[。，、；！？）)\]】]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function detectSource(input) {
    const uri = extractUrl(input);
    if (!uri) return null;
    const host = uri.hostname.toLowerCase();
    for (const [code, list] of Object.entries(DOMAINS)) {
      if (list.some((d) => host === d || host.endsWith(`.${d}`))) return code;
    }
    return null;
  }

  function isValidId(id, platform) {
    if (/^\d{1,100}$/.test(id)) return true;
    if (platform === 'kg' && /^(gcid_[A-Za-z0-9]{1,100}|collection_[A-Za-z0-9_]{1,100})$/.test(id)) {
      return true;
    }
    return false;
  }

  function validateUrl(uri, platform) {
    if (uri.username || uri.password) {
      throw new Error('链接格式无效');
    }
    if (uri.port && uri.port !== '80' && uri.port !== '443') {
      throw new Error('链接格式无效');
    }
    if (detectSource(uri.href) !== platform) {
      throw new Error('链接与所选平台不符，请切换对应曲库或粘贴正确链接');
    }
    if (platform === 'qs') {
      const host = uri.hostname.toLowerCase();
      const ok =
        (host === 'qishui.douyin.com' && uri.pathname.startsWith('/s/')) ||
        (host === 'music.douyin.com' && uri.pathname === '/qishui/share/playlist');
      if (!ok) throw new Error('请使用汽水音乐官方歌单分享链接');
    }
    const combinedPath = `${uri.pathname}/${uri.hash || ''}`;
    if (/(?:^|\/)(?:song|songDetail|songdetail|album|artist|singer|video)(?:\/|\.|$)/.test(combinedPath)) {
      throw new Error('请提供歌单链接，而不是歌曲、专辑或歌手链接');
    }
  }

  function parseQueryFromUrl(uri) {
    const out = {};
    for (const [k, v] of uri.searchParams.entries()) {
      if (v) out[k] = v;
    }
    const hash = uri.hash || '';
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
      for (const [k, v] of hashParams.entries()) {
        if (v && !out[k]) out[k] = v;
      }
    }
    return out;
  }

  function parseLocal(input, platform) {
    const raw = String(input || '').trim();
    if (!raw || raw.length > 2048) {
      throw new Error('请输入有效的歌单 ID 或分享链接');
    }
    if (platform === 'qs') {
      const uri = extractUrl(raw);
      if (!uri) throw new Error('请粘贴汽水歌单分享链接');
      validateUrl(uri, platform);
      const id = uri.searchParams.get('playlist_id') || '';
      if (uri.hostname.toLowerCase() === 'music.douyin.com' && /^\d{1,24}$/.test(id)) {
        return id;
      }
      return null;
    }

    let id = raw;
    if (platform === 'kg' && id.startsWith('id_')) id = id.slice(3);
    if (isValidId(id, platform)) return id;

    const uri = extractUrl(raw);
    if (!uri) throw new Error('未识别到歌单链接或 ID');
    validateUrl(uri, platform);

    const query = parseQueryFromUrl(uri);
    const keysByPlatform = {
      kg: ['global_collection_id', 'gcid', 'specialid'],
      tx: ['disstid', 'id'],
      mg: ['playlistId', 'id'],
      kw: ['pid', 'id'],
      wy: ['id'],
    };
    const keys = keysByPlatform[platform] || ['id'];

    const isShort =
      uri.hostname.toLowerCase() === '163cn.tv' ||
      (platform === 'tx' && uri.pathname.includes('/base/fcgi-bin/')) ||
      (platform === 'kg' && Boolean(query.chain) && !query.global_collection_id);

    id = '';
    if (!isShort) {
      for (const key of keys) {
        if (query[key]) {
          id = query[key];
          break;
        }
      }
    }
    if (!id) {
      const pathMatch = `${uri.pathname}${uri.hash}`.match(
        /(?:playlist(?:_detail)?|playsquare|songlist|special\/single)\/(\d+|gcid_[A-Za-z0-9]+|collection_[A-Za-z0-9_]+)(?:\/|\.html|-[0-9-]+\.html|[?#]|$)/
      );
      if (pathMatch) id = pathMatch[1];
    }
    if (isValidId(id, platform)) return id;
    return null;
  }

  function createResolver({ platform, net, permissionKey = 'api' }) {
    return async function resolvePlaylistRef({ input }) {
      const raw = String(input || '').trim();
      if (!raw || raw.length > 2048) {
        throw new Error('请输入有效的歌单 ID 或分享链接');
      }

      if (platform === 'kg') {
        const codeMatch = raw.match(/^(?:酷狗码|分享码|code)\s*[:：]?\s*(\d{1,100})$/i);
        if (codeMatch && net) {
          const res = await net.request({
            permissionKey,
            url: 'https://t.kugou.com/command/',
            method: 'POST',
            headers: {
              'KG-RC': '1',
              'KG-THash': 'network_super_call.cpp:3676261689:379',
            },
            body: {
              appid: 1001,
              clientver: 9020,
              mid: '21511157a05844bd085308bc76ef3343',
              clienttime: 640612895,
              key: '36164c4015e704673c588ee202b9ecb8',
              data: codeMatch[1],
            },
          });
          const root = JSON.parse(res.body || '{}');
          const errCode = String(root.error_code ?? root.errcode ?? root.err_code ?? '');
          if (String(root.status) === '1' && errCode === '0') {
            const data = root.data || root.info;
            const info = data && typeof data === 'object' ? data.info : null;
            if (info && (String(info.type) === '2' || String(info.type) === '4')) {
              const collection = String(info.global_collection_id || '');
              if (/^collection_[A-Za-z0-9_]{1,100}$/.test(collection)) {
                return { playlistId: collection };
              }
              const numId = String(info.id || '');
              if (String(info.type) === '2' && !collection && /^\d{1,100}$/.test(numId)) {
                return { playlistId: numId };
              }
            }
          }
          throw new Error('酷狗分享码无效、已过期或不是歌单');
        }
      }

      const localId = parseLocal(raw, platform);
      if (localId) return { playlistId: localId };

      const uri = extractUrl(raw);
      if (!uri || !net) {
        throw new Error('未识别到有效歌单 ID，请检查分享链接');
      }
      validateUrl(uri, platform);

      const targetUrl = uri.protocol === 'http:' ? `https://${uri.host}${uri.pathname}${uri.search}${uri.hash}` : uri.href;
      const res = await net.request({
        permissionKey,
        url: targetUrl,
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
        },
      });

      const finalUrl = res.url || res.headers?.location || '';
      if (finalUrl) {
        try {
          const resolvedId = parseLocal(finalUrl, platform);
          if (resolvedId) return { playlistId: resolvedId };
        } catch {
          // fall through to body inspection
        }
      }

      const body = String(res.body || '');
      if (platform === 'kg') {
        const match = body.match(/"global_collection_id"\s*:\s*"(collection_[A-Za-z0-9_]{1,100})"/);
        if (match) return { playlistId: match[1] };
      }
      if (platform === 'qs') {
        const match = body.match(/playlist_id=(\d{1,24})/);
        if (match) return { playlistId: match[1] };
      }

      throw new Error('分享链接未返回有效歌单，请复制完整歌单链接后重试');
    };
  }

  return { createResolver, detectSource, parseLocal };
})();
