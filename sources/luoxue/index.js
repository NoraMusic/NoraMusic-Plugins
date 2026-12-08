/**
 * @name 洛雪音源
 * @description NoraMusic 自制示例曲目的 LX 播放插件
 * @version 1.0.0
 * @author NoraMusic
 */
const media = 'https://raw.githubusercontent.com/NoraMusic/NoraMusic-Plugins/main/examples/demo-media/tone.wav';
const platforms = {
  kw: { field: 'id', track: /^nora-studio-[1-3]$/ },
  tx: { field: 'songmid', track: /^nora-session-[1-3]$/ },
};

lx.on(lx.EVENT_NAMES.request, ({ source, action, info }) => {
  const platform = platforms[source];
  if (action !== 'musicUrl' || info?.type !== '128k' || !platform?.track.test(info.musicInfo?.[platform.field])) {
    throw new Error('NoraMusic sample track not available');
  }
  return { url: media, headers: { accept: 'audio/wav' } };
});

const capability = { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] };
lx.send(lx.EVENT_NAMES.inited, { sources: { kw: capability, tx: capability } });
