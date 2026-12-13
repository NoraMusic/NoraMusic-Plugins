# NoraMusic Plugins

这里维护 NoraMusic 桌面端的曲库和音乐源插件、SDK 类型、打包工具及插件商店索引。洛雪插件负责导入和管理自定义音源。自制合成音频用于曲库和解址联调。

| 路径 | 用途 |
| --- | --- |
| `examples/catalog-studio` | 离线曲库，演示搜索分页、发现、歌单和私有 KV。 |
| `examples/catalog-sessions` | HTTPS 曲库，演示必需权限、歌曲、榜单、歌单和封面。 |
| `examples/catalog-typescript` | 最小 TypeScript 曲库，演示 SDK 类型、搜索、推荐及歌单详情。 |
| `catalogs` | 六个曲库。各插件通过 `home()` 定义主页布局、子页、分类及上游分页。 |
| `sources/luoxue` | 洛雪音源导入插件 `.nmp`，需要 NoraMusic 桌面端 0.1.1 或更高版本。 |
| `sources/ceru` | 官方澜音音源 `.nmp`，使用 Ceru v3 `music.resolve@1`。 |
| `examples/lx/nora-sample.js` | 旧版联调脚本。测试从此文件生成 LX 播放样本。 |
| `examples/demo-media` | 合成 WAV 和 PNG 封面，可用 `node tools/demo-media.mjs` 重新生成。 |
| `sdk/v1.d.ts` | Nora Plugin API v1 的 TypeScript 声明。 |
| `registry.json` | NoraMusic 插件商店的 v1 索引，记录已收录的版本、图标和包信息。 |

## 本地打包和试用

使用 Node.js 22.12 或更高版本。打包和签名命令使用 Node.js 内置模块。编译 TypeScript 示例时安装锁文件中的开发依赖。

```powershell
node tools/plugin.mjs pack --plugin sources/luoxue --out dist/com.noramusic.source.luoxue-1.1.0.nmp
```

在 NoraMusic 桌面端打开「设置 → 插件中心」，导入并启用 `.nmp`。然后打开「音乐源 → 导入洛雪音源」，选择本地 `.js` 或输入 HTTPS 脚本链接。也可以将文件拖进主窗口。选用脚本时，按提示核对该脚本的访问域。线上曲目仍需对应的曲库插件。

安装洛雪导入插件后，音乐源页只显示用户导入的洛雪脚本。其他音乐源插件保留在插件中心。如果之前选用了其他协议，当前在线选择会清空。旧版 NoraMusic 联调脚本会从洛雪列表隐藏。使用本地包替换同 ID 的旧版时，先从插件中心卸载旧版再导入。之后启用新版，原有自定义脚本和授权会恢复显示。

运行 `node --test` 检查打包工具，运行 `node tools/examples.mjs` 构建曲库和音源示例。`node tools/catalogs.mjs` 将六个曲库打包到 `dist/catalogs`。曲库 1.0.3 需要桌面端 0.1.4 或更高版本，带歌词的曲库 1.0.4 需要桌面端 0.1.5 或更高版本。桌面仓库的 `node scripts/smoke-desktop.mjs` 可用合成音频及测试脚本验证导入与播放。

## 插件开发

每个待打包目录包含 `manifest.json` 与 `entry` 指向的 JavaScript。`validate` 校验 v1 清单和包输入。TypeScript 曲库可以用 `import type` 引用 `sdk/v1.d.ts`。示例将默认导出编译为单文件 CommonJS JavaScript，宿主在运行时提供 `definePlugin`。

```powershell
npm ci --ignore-scripts
npm run build:examples -- --typescript
node tools/plugin.mjs validate --plugin dist/examples/catalog-typescript-build
```

在桌面端导入 `dist/examples/com.noramusic.examples.typescript-1.0.0.nmp` 并启用，搜索 `Nora` 或从推荐打开「Nora TypeScript 示例选集」。该曲库读取自带的元数据。需要签名时，将 `dist/examples/catalog-typescript-build` 传给 `plugin.mjs pack --plugin`，并指定私钥及输出文件。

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

- `setup` 注册清单声明的 Provider 和方法。初始化阶段可读取 KV。`search`、`home`、`discover`、`getPlaylist` 和 `getLyrics` 可以使用授权网络和写入私有 KV。
- 每个列表返回 `items` 和可选 `nextCursor`。分页结束时返回 `null`。歌曲的 `platform` 必须在清单声明，`trackId` 在同一平台内保持稳定。支持 LX 时，在 `sourceBindings.lx` 提供对应平台的 ID。
- `net.request` 使用权限 key 和精确的 HTTPS origin。封面通过已授权的 `artworkUrl` 交给宿主按需读取和缓存，支持 PNG、JPEG、WebP，大小上限 1 MiB。若平台没有直接提供封面，可用 `artworkLookupUrl` 指向返回纯文本图片地址的接口。插件可以用 `artworkLookupOrigins` 将该地址中的指定主机名映射到已授权的 HTTPS origin，保留路径和查询参数。宿主检查查询、图片和各次重定向的访问权限。
- 更改 KV 结构时提高 `storageSchemaVersion`。升级期间 `migrate` 使用暂存数据。抛错会保留旧包和旧数据，回退会恢复上一版本的 KV。
- `pack` 默认只放入清单和入口。ZIP 文件顺序、日期以及签名输入固定。同一份输入和签名密钥能重现相同的 SHA-256。

### 曲库歌词

在 `providers[].methods` 声明可选的 `getLyrics`，并将 `minAppVersion` 设置为 `0.1.5` 或更高。桌面选中在线曲目时按需调用 `getLyrics({ platform, trackId, title, artists, durationMs, … })`。插件负责选择接口、下载和解析，返回由 `startMs`、`text`、可选的 `endMs` 和 `translation` 组成的数组。平台没有同步歌词时返回 `null`。旧插件仍可随曲目提供 `lyricText`。

曲目列表可以返回 `lyricHints` 以保存该 Provider 专用的歌词引用。宿主最多保存 12 个字符串引用，每个引用最多 2048 个字符，并只传回原 Provider。宿主校验歌词并缓存本次运行中成功获取的结果。二进制响应可用 `net.request` 的 `responseEncoding: 'base64'` 获取，再用 `binary.fromBase64`、`binary.inflateZlib`、`binary.toUtf8` 处理，每项字节操作上限为 512 KiB。

### 曲库自定义主页

在 `providers[].methods` 声明 `home`，并设置 `minAppVersion` 为 `0.1.4` 或更高版本。宿主先调用 `home({ pageId: 'home', cursor: null, limit })`。插件按顺序返回布局节点，可以组合行、列、网格、文字、封面、歌单、歌曲及按钮。`openPage` 可以打开同一 Provider 下任意自定义 `pageId`。选项的 `selection` 原样传回插件，适合使用上游的分类 ID。

用 `feed` 可以先展示主页布局，待该栏目进入视野再调用指定页面。每个栏目独立加载和重试。子页及栏目都可以返回 `nextCursor`，宿主把下一页追加到当前列表。每页最多 120 个节点，布局最多嵌套 8 层。正式接入可参考 `catalogs/qs/index.js` 的曲风和榜单分组。六个内置插件入口首行的 `// @nora-sdk-home` 会让打包工具内联 `sdk/home.js` 的节点构造辅助函数。

```js
module.exports = definePlugin({
  setup({ catalog }) {
    catalog.register('demo', {
      home({ pageId, selection, cursor }) {
        if (pageId === 'home') return {
          nodes: [{
            type: 'section', id: 'cinema', title: '夜行放映室',
            link: { label: '浏览片库', action: { type: 'openPage', pageId: 'cinema' } },
            children: [{ type: 'feed', id: 'spotlight', pageId: 'spotlight' }],
          }],
        };
        if (pageId === 'spotlight') return {
          nodes: [{ type: 'text', id: 'message', text: '本周选题：电影原声' }],
        };
        if (pageId === 'cinema') return loadCinema(selection, cursor);
        return { nodes: [] };
      },
    });
  },
});
```

`loadCinema` 由插件实现，可按选项和游标访问上游。完整的节点、动作和返回类型见 `sdk/v1.d.ts`。已有 `discover` 插件仍可以使用旧栏目接口。

音乐源包使用 `kind: "source"`。洛雪导入插件声明 `source: { "protocol": "lx", "mode": "import" }`。启用状态由宿主管理，随包入口不执行。播放解址包在 `source.platforms` 声明平台和音质，在 `source.mediaPermission` 声明音频访问权限。澜音入口使用 `ctx.providers.register` 注册 `tracks.resolve`。`sdk/v1.d.ts` 中的 `SourceDeclaration` 与 `CeruSourceContext` 定义宿主支持的范围。

## 签名及归档

下列命令生成一套测试密钥、SPKI 公钥记录和用来审阅的签名成品。示例公钥只应供临时测试 profile 使用。

```powershell
node tools/plugin.mjs keygen --publisher com.noramusic.examples --name "NoraMusic Local Test" --key dist/dev-key.pem --out dist/trusted-publishers.json
node tools/plugin.mjs pack --plugin examples/catalog-studio --key dist/dev-key.pem --out dist/studio-signed.nmp
node tools/plugin.mjs release --plugin sources/luoxue --key dist/dev-key.pem --base-url https://example.org/packages/ --out dist/release
node tools/plugin.mjs verify-release --index dist/release/registry.json --against registry.json --publishers dist/trusted-publishers.json
```

测试桌面从新测试 profile 的 `desktop/plugins/trusted-publishers.json` 加载本地与社区源的公钥记录。`keyId` 是 DER SPKI 的 SHA-256。签名输入是排序后的包内文件路径、长度和 SHA-256，覆盖清单和入口。商店下载还会比对 ZIP 本身的 SHA-256 和长度。桌面仓库的 `node scripts/smoke-desktop.mjs --official-store-preview` 会让本仓库的 `tools/smoke-fixtures.mjs` 生成临时签名包和公钥，验证官方源路径。

正式发布时使用正式发布者 ID 和对应的受控 Ed25519 私钥。洛雪清单保留 `com.noramusic.examples` 作为发布者 ID，以便同一签名身份从旧版更新。若是没有发布历史的首发，可在签名前同步修改清单和发布者公钥记录。用 `release --index <现行索引>` 将版本化 `.nmp` 和新索引输出到独立目录。用 `verify-release` 检查成品的 ZIP SHA-256、清单、签名和索引历史。`--publishers` 输入桌面构建使用的 `NORA_OFFICIAL_PUBLISHERS_FILE` 公钥记录，`--against` 输入发布前的现行索引。

### 通过 GitHub 仓库发布

公开仓库可直接托管签名包。先用正式私钥构建成品，将 `.nmp` 和对应源码提交到本仓库的 `main`。`NORA_PLUGIN_SIGNING_KEY` 指向私钥文件。以下命令使用当前清单中的版本号，发布新版本时以清单为准。

```powershell
node tools/plugin.mjs pack --plugin sources/luoxue --key $env:NORA_PLUGIN_SIGNING_KEY --out packages/com.noramusic.source.luoxue-1.1.0.nmp
node tools/plugin.mjs pack --plugin sources/ceru --key $env:NORA_PLUGIN_SIGNING_KEY --out packages/com.noramusic.source.ceru-1.0.0.nmp
```

推送成品提交后，将该提交的完整 SHA 填入 `$noraPackageCommit`。`release` 用相同的源码和私钥在独立目录生成候选索引和校验用成品。

```powershell
$noraPackageCommit = '<包含签名包的完整提交 SHA>'
$noraPackageBase = "https://raw.githubusercontent.com/NoraMusic/NoraMusic-Plugins/$noraPackageCommit/packages/"
node tools/plugin.mjs release --plugin sources/luoxue --plugin sources/ceru --key $env:NORA_PLUGIN_SIGNING_KEY --base-url $noraPackageBase --out dist/release-raw
node tools/plugin.mjs verify-release --index dist/release-raw/registry.json --against registry.json --publishers $env:NORA_OFFICIAL_PUBLISHERS_FILE --check-downloads
```

校验命令按索引匿名下载成品，核对长度和 SHA-256。校验通过后，再将 `dist/release-raw/registry.json` 更新到 `main` 根目录。客户端从 `main` 读取索引，每个包从其成品提交下载。后续发版只把本次新增的版本传给 `release`，已发布的版本由现行索引保留。

### 通过 GitHub Release 发布

也可以把版本化 `.nmp` 上传到本仓库的公开 GitHub Release。生成候选索引时，将 `--base-url` 设为对应 Release 的下载目录，并在更新 `main/registry.json` 前使用相同的下载校验。

```powershell
node tools/plugin.mjs verify-release --index dist/release/registry.json --against registry.json --publishers $env:NORA_OFFICIAL_PUBLISHERS_FILE --check-downloads
```

下载校验通过后，用新索引更新 `main` 根目录。修复已发布的包时递增版本。

## 发布到 ShipHub

运行下列命令，为 ShipHub 后端 `https://shiphub.zabox.top` 的 `noramusic-desktop` 应用生成并校验 Asset Registry v1 资源。

```powershell
npm run export:shiphub
npm run export:shiphub -- --verify
```

导出器合并 `registry.json`、`catalogs/*`、`sources/luoxue` 和 `sources/ceru`，按 SemVer 为每个插件选取最新版本。默认输出到仓库根目录的 `noramusic-desktop/plugin/<插件 ID>/`。每个目录包含 `manifest.json` 和 `<插件 ID>-<版本>.nmp`，重新导出会清理该目录里的旧 `.nmp`。清单会保留索引中的 SVG 图标，并记录成品的精确字节数和 SHA-256。

`--key <私钥路径>` 可指定 Ed25519 签名私钥，省略时读取 `NORA_PLUGIN_SIGNING_KEY`。两者都未设置时，优先复用 `packages/` 中同版本的成品，缺少成品时使用同版本源码打包为无签名 `.nmp`。复用成品时，插件元数据取自包内清单。

可用 `--app-id` 和 `--out` 指定应用 ID 和输出根目录。校验时使用与导出相同的应用 ID 和输出目录。

```powershell
node tools/export-shiphub.mjs --app-id noramusic-desktop --out dist/shiphub --key path/to/ed25519.pem
node tools/export-shiphub.mjs --app-id noramusic-desktop --out dist/shiphub --verify
```

`--verify` 在本地检查目录与清单是否一致、字段是否合法，以及成品的字节数和 SHA-256 是否匹配。校验通过后，将完整的 `noramusic-desktop/` 目录交给 ShipHub 的资源导入流程，保留插件清单与 `.nmp` 的相对位置。
