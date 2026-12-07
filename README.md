# NoraMusic Plugins

这里维护 NoraMusic 桌面端的曲库插件、LX 音源样本、SDK 类型、打包工具和插件商店索引。当前示例使用 NoraMusic 自制的合成音频。`kw` 和 `tx` 仅用于验证 LX 字段映射，示例数据由本仓库提供。

| 路径 | 用途 |
| --- | --- |
| `examples/catalog-studio` | 离线曲库，演示搜索分页、发现、歌单和私有 KV。 |
| `examples/catalog-sessions` | HTTPS 曲库，演示必需权限、歌曲、榜单、歌单和封面。 |
| `examples/catalog-typescript` | 最小 TypeScript 曲库，演示 SDK 类型、搜索、推荐及歌单详情。 |
| `examples/lx/nora-sample.js` | LX `musicUrl` 样本，分别识别两个曲库的 `id` 和 `songmid`。 |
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

打开桌面端插件中心，从 `dist/examples` 导入任意一个 `.nmp`，再启用曲库。未签名包只供确认后本地安装。搜索 `Nora` 可看到两个分页结果。在线示例需要授权 `https://raw.githubusercontent.com`。LX 样本从音源管理导入，确认同一 origin 后激活。网络曲库、封面和音频的 GitHub 地址在 `main` 上发布示例文件后可用。在此之前，桌面仓库的 `node scripts/smoke-desktop.mjs` 会使用本仓库里的真实 `.nmp`、LX 脚本和媒体，以及可控的响应，无需远端发布。

## 插件开发

每个待打包目录包含 `manifest.json` 与 `entry` 指向的 JavaScript。`validate` 校验 v1 曲库清单和包输入。TypeScript 插件可以用 `import type` 引用 `sdk/v1.d.ts`。示例将默认导出编译为单文件 CommonJS JavaScript，宿主在运行时提供 `definePlugin`。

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

## 签名及归档

下列命令生成一套测试密钥、SPKI 公钥记录和用来审阅的签名成品。示例公钥只应供临时测试 profile 使用。

```powershell
node tools/plugin.mjs keygen --publisher com.noramusic.examples --name "NoraMusic Local Test" --key dist/dev-key.pem --out dist/trusted-publishers.json
node tools/plugin.mjs pack --plugin examples/catalog-studio --key dist/dev-key.pem --out dist/studio-signed.nmp
node tools/plugin.mjs release --plugin examples/catalog-studio --plugin examples/catalog-sessions --key dist/dev-key.pem --base-url https://github.com/mynora-dot/NoraMusic-Plugins/releases/download/v1.0.0/ --out dist/release
node tools/plugin.mjs verify-release --index dist/release/registry.json --against registry.json --publishers dist/trusted-publishers.json
```

测试桌面从新测试 profile 的 `desktop/plugins/trusted-publishers.json` 加载本地与社区源的公钥记录。`keyId` 是 DER SPKI 的 SHA-256。签名输入是排序后的包内文件路径、长度和 SHA-256，覆盖清单和入口。商店下载还会比对 ZIP 本身的 SHA-256 和长度。桌面仓库的 `node scripts/smoke-desktop.mjs --official-store-preview` 会让本仓库的 `tools/smoke-fixtures.mjs` 生成临时签名包和公钥，验证官方源路径。

正式发布时使用正式发布者 ID 和对应的受控 Ed25519 私钥。用 `release --index <现行索引>` 将版本化 `.nmp` 和新索引输出到独立目录。用 `verify-release` 检查成品的 ZIP SHA-256、清单、签名和索引历史。`--publishers` 输入桌面构建使用的 `NORA_OFFICIAL_PUBLISHERS_FILE` 公钥记录，`--against` 输入发布前的现行索引。先上传版本化 `.nmp` 并核对实际下载摘要，再用新索引更新 `main` 根目录。已发布的同 ID 同版本保持不变，修复时递增版本。
