// Author helpers inlined by the packer. Parsing runs inside the plugin.
const catalogLyrics = (() => {
  const timestamp = /\[(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;
  const wordTiming = /<-?\d+,-?\d+(?:,-?\d+)?>|\(\d+,\d+(?:,\d+)?\)/g;

  function readLrc(input, cleanText) {
    const result = new Map();
    if (typeof input !== 'string') return result;
    const offset = Number(input.match(/^\s*\[offset\s*:\s*([+-]?\d{1,7})\]\s*$/im)?.[1] ?? 0);
    for (const row of input.split(/\r\n?|\n/)) {
      const tags = [...row.matchAll(timestamp)].slice(0, 32);
      if (!tags.length) continue;
      const text = cleanText(row.replace(timestamp, '').replace(wordTiming, '')).trim().slice(0, 4096);
      if (!text) continue;
      for (const [, minutes, seconds, fraction = ''] of tags) {
        const startMs = Math.max(0, (Number(minutes) * 60 + Number(seconds)) * 1000
          + Number(fraction.padEnd(3, '0')) + offset);
        const previous = result.get(startMs);
        if (!previous) result.set(startMs, { startMs, text });
        else if (!previous.translation && text !== previous.text) previous.translation = text;
        if (result.size >= 2000) return result;
      }
    }
    return result;
  }

  function lrc(primary, translated, cleanText = (text) => text) {
    const lines = [...readLrc(primary, cleanText).values()].sort((a, b) => a.startMs - b.startMs);
    if (!lines.length) return null;
    const translations = readLrc(translated, cleanText);
    return lines.map((line, index) => {
      const translation = translations.get(line.startMs)?.text || line.translation;
      return { ...line, translation: translation === line.text ? undefined : translation, endMs: lines[index + 1]?.startMs };
    });
  }

  function query(values) {
    return Object.entries(values).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
  }

  return Object.freeze({ lrc, query });
})();
