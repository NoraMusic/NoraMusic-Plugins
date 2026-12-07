/**
 * @name Nora LX 示例音源
 * @description 只解析 NoraMusic 自制的合成音频样本，供 LX 握手和 Range 播放联调。
 * @version 1.0.0
 * @author NoraMusic
 */
const tone = 'https://raw.githubusercontent.com/mynora-dot/NoraMusic-Plugins/main/examples/demo-media/tone.wav';
const capability = { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] };

lx.on(lx.EVENT_NAMES.request, ({ source, action, info }) => {
  if (action !== 'musicUrl' || info?.type !== '128k') throw Error('Unsupported sample action');
  const id = source === 'kw' ? info.musicInfo?.id : source === 'tx' ? info.musicInfo?.songmid : null;
  const supported = source === 'kw' && /^nora-studio-[1-3]$/.test(id)
    || source === 'tx' && /^nora-session-[1-3]$/.test(id);
  if (!supported) throw Error('Unknown sample track');
  return { url: tone, headers: { accept: 'audio/wav' } };
});

lx.send(lx.EVENT_NAMES.inited, { sources: { kw: capability, tx: capability } });
