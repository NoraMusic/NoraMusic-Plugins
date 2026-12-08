# NoraMusic Plugins

这里维护 NoraMusic 桌面端的曲库和音乐源插件、SDK 类型、打包工具及插件商店索引。两个官方音乐源播放本仓库自制的合成音频。`kw` 和 `tx` 用于验证两种协议的平台和曲目字段映射。

| 路径 | 用途 |
| --- | --- |
| `examples/catalog-studio` | 离线曲库，演示搜索分页、发现、歌单和私有 KV。 |
| `examples/catalog-sessions` | HTTPS 曲库，演示必需权限、歌曲、榜单、歌单和封面。 |
| `examples/catalog-typescript` | 最小 TypeScript 曲库，演示 SDK 类型、搜索、推荐及歌单详情。 |
| `sources/luoxue` | 官方洛雪音源 `.nmp`，使用 LX `musicUrl`。 |
| `sources/ceru` | 官方澜音音源 `.nmp`，使用 Ceru v3 `music.resolve@1`。 |
| `examples/lx/nora-sample.js` | 洛雪音源启用后可导入的 LX 附加脚本，用于验证 `id` 和 `songmid`。 |
| `examples/demo-media` | 合成 WAV 和 PNG 封面，可用 `node tools/demo-media.mjs` 重新生成。 |
| `sdk/v1.d.ts` | Nora Plugin API v1 的 TypeScript 声明。 |
| `registry.json` | 官方商店预留的 v1 索引，正式签名包发布后填充。 |

## 本地打包和试用

使用 Node.js 22.12 或更高版本。打包和签名命令使用 Node.js 内置模块。编译 TypeScript 示例时安装锁文件中的开发依赖。

```powershell
node --test
node tools/plugin.mjs validate --plugin examples/catalog-studio
node tools/examples.mjs
```

`dist/examples` 中的 `com.noramusic.source.luoxue-1.0.0.nmp` 和 `com.noramusic.source.ceru-1.0.0.nmp` 是两份本地联调用的音乐源包。打开桌面端插件中心，导入一个曲库包和一个音乐源包，确认未签名包的提示，授权并启用。到「音乐源」选用洛雪或澜音，搜索 `Nora` 后播放示例。两个音乐源和在线曲库需要授权 `https://raw.githubusercontent.com`。启用洛雪后还可导入 LX `.js` 样本，为该脚本单独确认域名。在线目录、封面和音频从 GitHub `main` 分支读取。桌面仓库的 `node scripts/smoke-desktop.mjs` 可在本地验证这些流程。

## 插件开发

每个待打包目录包含 `manifest.json` 与 `entry` 指向的 JavaScript。`validate` 校验 v1 清单和包输入。TypeScript 曲库可以用 `import type` 引用 `sdk/v1.d.ts`。示例将默认导出编译为单文件 CommonJS JavaScript，宿主在运行时提供 `definePlugin`。

```powershell
npm ci --ignore-scripts
npm run build:examples -- --typescript
node tools/plugin.mjs validate --plugin dist/examples/catalog-typescript-build
```

在桌面端导入 `dist/examples/com.noramusic.examples.typescript-1.0.0.nmp` 并启用，搜索 `Nora` 或从推荐打开「Nora TypeScript 示例选集」。该曲库读取自带的元数据，曲目可搭配同仓库的 LX 样本播放。需要签名时，将 `dist/examples/catalog-typescript-build` 传给 `plugin.mjs pack --plugin`，并指定私钥及输出文件。

```ts
import type { CatalogPlugin } from '../../sdk/v1';

const plugin: CatalogPlugin = {
  setup({ catalog }) {
    catalog.register('studio', {
      search({ query }) {
        return {
          items: 'nora'.includes(query.toLowerCase())
            ? [{ platform: 'kw', trackId: 'nora-studio-1', title: 'Nora 正弦波', artists: ['NoraMusic 示例'] }]
            : [],
          nextCursor: null,
        };
      },
    });
  },
};

export default definePlugin(plugin);
```

- `setup` 注册清单声明的 Provider 和方法。初始化阶段可读取 KV。`search`、`discover`、`getPlaylist` 可以使用授权网络和写入私有 KV。
- 每个列表返回 `items` 和可选 `nextCursor`。分页结束时返回 `null`。歌曲的 `platform` 必须在清单声明，`trackId` 在同一平台内保持稳定。支持 LX 时，在 `sourceBindings.lx` 提供对应平台的 ID。
- `net.request` 使用权限 key 和精确的 HTTPS origin。`artworkUrl` 同样要求已授权 origin。封面由桌面宿主读取，支持 PNG、JPEG、WebP，大小上限 1 MiB。
- 更改 KV 结构时提高 `storageSchemaVersion`。升级期间 `migrate` 使用暂存数据。抛错会保留旧包和旧数据，回退会恢复上一版本的 KV。
- `pack` 默认只放入清单和入口。ZIP 文件顺序、日期以及签名输入固定。同一份输入和签名密钥能重现相同的 SHA-256。

音乐源包使用 `kind: "source"`。在 `source.platforms` 声明平台及音质，在 `source.mediaPermission` 指定允许访问音频的 HTTPS 权限。LX 入口通过 `lx.on` 和 `lx.send` 完成握手及 `musicUrl`，可通过 `source.requestPermission` 单独声明解址网络权限。澜音入口提供 `exports.manifest` 和 `exports.activate`，用 `ctx.providers.register` 声明一个 `tracks.resolve`。`sdk/v1.d.ts` 中的 `SourceDeclaration` 与 `CeruSourceContext` 定义宿主支持的范围。

## 签名及归档

下列命令生成一套测试密钥、SPKI 公钥记录和用来审阅的签名成品。示例公钥只应供临时测试 profile 使用。

```powershell
node tools/plugin.mjs keygen --publisher com.noramusic.examples --name "NoraMusic Local Test" --key dist/dev-key.pem --out dist/trusted-publishers.json
node tools/plugin.mjs pack --plugin examples/catalog-studio --key dist/dev-key.pem --out dist/studio-signed.nmp
node tools/plugin.mjs release --plugin examples/catalog-studio --plugin examples/catalog-sessions --plugin sources/luoxue --plugin sources/ceru --key dist/dev-key.pem --base-url https://github.com/NoraMusic/NoraMusic-Plugins/releases/download/v1.0.0/ --out dist/release
node tools/plugin.mjs verify-release --index dist/release/registry.json --against registry.json --publishers dist/trusted-publishers.json
```

测试桌面从新测试 profile 的 `desktop/plugins/trusted-publishers.json` 加载本地与社区源的公钥记录。`keyId` 是 DER SPKI 的 SHA-256。签名输入是排序后的包内文件路径、长度和 SHA-256，覆盖清单和入口。商店下载还会比对 ZIP 本身的 SHA-256 和长度。桌面仓库的 `node scripts/smoke-desktop.mjs --official-store-preview` 会让本仓库的 `tools/smoke-fixtures.mjs` 生成临时签名包和公钥，验证官方源路径。

正式发布时使用正式发布者 ID 和对应的受控 Ed25519 私钥。当前四个清单的 `publisherId` 均为 `com.noramusic.examples`。如果首发采用另一个 ID，请在签名前同步修改清单和发布者公钥记录。用 `release --index <现行索引>` 将版本化 `.nmp` 和新索引输出到独立目录。用 `verify-release` 检查成品的 ZIP SHA-256、清单、签名和索引历史。`--publishers` 输入桌面构建使用的 `NORA_OFFICIAL_PUBLISHERS_FILE` 公钥记录，`--against` 输入发布前的现行索引。

将版本化 `.nmp` 上传到本仓库的公开 GitHub Release 后，在更新 `main` 的 `registry.json` 之前执行下载校验。命令匿名下载候选索引所指向的成品，核对长度和 SHA-256，确认用户将收到与本地验签通过的包完全相同的文件。

```powershell
node tools/plugin.mjs verify-release --index dist/release/registry.json --against registry.json --publishers $env:NORA_OFFICIAL_PUBLISHERS_FILE --check-downloads
```

下载校验通过后，用新索引更新 `main` 根目录。已发布的同 ID 同版本保持不变，修复时递增版本。
