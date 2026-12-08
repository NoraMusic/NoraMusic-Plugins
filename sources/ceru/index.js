const providerId = 'nora-demo';

exports.manifest = {
  manifestVersion: 3,
  id: 'com.noramusic.source.ceru',
  name: '澜音音源',
  version: '1.0.0',
  engines: { hostApi: '^3.0.0', logicRuntime: 'ceru-js@1' },
  entry: { logic: { module: 'logic.main' } },
  provides: { providers: [{ id: providerId, name: 'NoraMusic 示例', protocols: ['music.resolve@1'], qualities: ['128k'] }] },
  uses: { permissions: [] },
  config: { media: 'https://raw.githubusercontent.com/NoraMusic/NoraMusic-Plugins/main/examples/demo-media/tone.wav' },
};

exports.package = { formatVersion: 2, syntax: 'js', signature: null };

exports.activate = async (ctx) => {
  const { media } = await ctx.config.get();
  ctx.providers.register(providerId, {
    tracks: {
      resolve(ref, quality) {
        const platform = ref.data?.platform;
        const supported = platform === 'kw' && /^nora-studio-[1-3]$/.test(ref.id)
          || platform === 'tx' && /^nora-session-[1-3]$/.test(ref.id);
        if (!supported || quality !== '128k') {
          return ctx.playback.failure({ code: 'UNSUPPORTED', message: 'NoraMusic sample track not available' });
        }
        return { ok: true, url: media, quality, headers: { accept: 'audio/wav' } };
      },
    },
  });
};
