# 夸克网盘网页字幕增强

为夸克网盘网页播放器提供内嵌非分片 MP4 tx3g/WebVTT 字幕、外挂 SRT/VTT/ASS/SSA/TTML/DFXP 字幕、同目录匹配、双字幕、字幕记忆、繁简转换、ASS 原始特效、字号缩放、SRT 导出、轨道缓存状态、主动预缓存、按媒体版本及轨道管理缓存、自适应预加载。

## 安装

安装 Tampermonkey 等兼容的用户脚本管理器，导入仓库根目录的 [`quark-drive-subtitles.user.js`](quark-drive-subtitles.user.js)。**只需这个单文件**，无需安装 Node.js 或下载源码。OpenCC 与可选 ASS 引擎资源仍按脚本中的固定版本加载；ASS 特效默认关闭。

## 界面与缓存

一级菜单保留字幕轨道、繁简转换、字幕工具和字幕设置；字幕工具下提供导出与主动预缓存，字幕设置下的存储与自动化管理记忆、自动匹配及缓存。轨道状态区分持久化、内存和混合覆盖。预缓存不改变主副字幕选择，不生成字幕文件；缓存状态基于当前可验证的媒体版本与原始样本，清理、过期或淘汰后可能重新下载。单个全轨道任务的原始样本内存估算上限为 64 MiB，SRT 输出上限仍为 32 MiB。

v0.4.2：缓存管理位于「字幕设置 → 存储与自动化」，可按媒体版本和轨道删除持久化数据；当前视频显示轨道语言和可验证样本覆盖，其他视频以媒体身份哈希及缓存窗口数表示（未存储文件名，无法推断完整覆盖）。已加载的字幕不受影响，新任务仍可按需重新缓存。删除历史在同一 IndexedDB 事务内记录，最多保留 256 次范围删除，过旧的任务保守拒绝写回。字幕缓存与 ASS 引擎缓存独立。

主副字幕、预缓存与导出共享当前媒体会话的范围请求调度，最多 4 个并发请求，后台保留至少 1 个播放配额（不抢占已发出的请求）。仅强 ETag、长度及 URL 一致的请求复用重叠字节；不会额外保存已完成的媒体字节。预加载按倍速、方向及请求完成耗时调整需求，最多 3 个固定 60 秒窗口，暂停时除首次预热外只加载当前窗口。

v0.4.3：开启 ASS 原始特效后可选择本地 TTF/OTF 字体（最多 4 个、单文件 8 MiB、总计 16 MiB）；仅在当前页面使用，不写入持久化缓存，也不上传。新选择替换上一组；无效选择保留已有字体。诊断显示文件声明的字体与已知字体名称匹配情况，不保证实际字形覆盖或引擎最终选择。副字幕设置可开启独立 ASS 字号，旧配置默认跟随主字幕；同步位置与字号独立。双 ASS 同步分区按实际显示区域限制 Canvas 像素工作量，混合字幕保持稳定分辨率。真实 libass 多实例与实际字体回退仍需实际环境验证。

v0.5.0-beta.1：非分片 MP4 的 WebVTT (`wvtt`) 轨道复用既有播放、预缓存和 SRT 导出流程，按容器样本时间播放；同一样本的多个可见文本合并为多行，忽略 WebVTT CSS、区域与行内时间样式。外挂 TTML/DFXP 支持 media 时钟、并行容器、段落起止时间及帧/tick 表达式，输出规范化纯文本；不支持图像、独立计时 span、顺序容器或 SMPTE/drop-frame 时间基准，遇到这些情况明确拒绝。暂不支持 MKV 内嵌轨道、分片 MP4、MP4 `stpp`、PGS/OCR。外挂原始字节会话缓存限制为 32 个文件、32 MiB（非整个浏览器内存限额），优先淘汰闲置网盘字幕，保护正在使用和本地导入的数据；导入/下载失败不清除原字幕，设置中可清理未使用外挂字幕。

该版本为候选测试版。自动化使用真实 Chromium 的文件选择、XML 解析、原生媒体、TextTrack、Canvas 等接口，网络与 ASS 引擎使用模拟适配器；不代表真实 Quark 登录环境、libass 字形渲染及 IndexedDB 跨标签页事务已验收。

## 开发结构

```text
src/
  userscript.meta.js     用户脚本元信息和权限
  modules.json           构建清单（保持初始化顺序）
  main.mjs               原生 ES Module 开发入口
  core/                  通用传输、时间索引、转换、样式、身份与调度
  parsers/               MP4/tx3g/WebVTT、TTML 和外挂字幕解析
  services/              夸克文件 API、Range 提取、全轨道样本获取与 SRT 序列化
  storage/               IndexedDB 基础设施、字幕缓存、记忆
  renderers/             原生 TextTrack、ASS 渲染器及引擎资源
  browser/               播放器识别、会话、主副字幕控制、生命周期
  ui/                    设置、菜单、几何、进度
  test-api.mjs           供单元测试使用的核心函数公开入口
scripts/
  build.mjs              生成发布脚本
  test.mjs               源码/发布脚本双路径单元测试
tests/                  浏览器回归、单元测试及合成测试资源
quark-drive-subtitles.user.js  自动生成的单文件发布产物
```

各模块采用标准 ES Module 的显式 named import/export。数据层（core/parsers/services/storage）不依赖浏览器或 UI，且无循环依赖。浏览器层仍存在会话、渲染和 UI 之间的协作循环，以延迟执行的函数和 `runtimeState`、`choiceState`、`viewState` 管理共享状态；后续可通过事件接口进一步拆解，当前迁移不改变播放器行为。

### 构建和测试

要求 Node.js 22 或以上。构建与单元测试不需要 npm 第三方包，不需要联网安装依赖。

```sh
npm run build
npm run check
npm test
```

- `build`：按照 `src/modules.json` 生成仓库根目录的单文件，保持用户脚本头和原 IIFE 隔离，无运行时模块加载器。
- `check`：校验构建产物是否与源码一致。
- `test`：同时测试原生 ESM 核心函数和最终发布文件，并检查公开函数一致性、浏览器模块依赖图。

浏览器测试另外需要 Python 3、Playwright 与 Pillow：

```sh
python -m pip install -r tests/requirements.txt
python -m playwright install chromium
npm run test:browser
```

可设置环境变量 `QDS_CHROMIUM` 指定 Chromium 可执行文件、`QDS_BROWSER_WORKERS` 控制并发。测试使用合成 MP4、SRT、ASS 和模拟 Quark API、OpenCC、libass WASM 接口，不需要账号、Cookie 或真实视频地址；实际媒体播放、DOM、TextTrack、Canvas 与全屏容器由 Chromium 验证。真实 Quark 网页、WASM 渲染、跨刷新 IndexedDB 持久化不在当前自动化环境覆盖范围内，不能据此声称已实机验证。

### 修改约定

1. 编辑 `src/` 源码，不直接修改根目录发布脚本。
2. 新模块加入 `src/modules.json`，使用文件顶部的无别名 named import 与末尾的 `export { ... };`。当前零依赖静态链接器仅支持这种形式，模块顶层绑定名称在整个 bundle 中必须唯一；需要别名、npm 包或动态拆包时应迁移至标准 bundler。
3. 避免在模块顶层访问尚未初始化的跨模块状态；浏览器模块初始化发生在重复实例检查之后。共享状态仅由明确的状态对象承载，独立字幕任务和渲染实例保持各自的生命周期。
4. 修改版本时同步更新 `src/userscript.meta.js`、`package.json`，运行构建和测试。
5. 每项功能完成后先测试、再独立提交源码、测试及生成后的 `quark-drive-subtitles.user.js`；沿用仓库作者配置，不擅自推送远程。
6. 每完成三个功能，执行一次专项审查，检查模块耦合、扩展性、运行性能、内存和持久化存储占用；确认问题后修复、复测并独立提交。
7. 对已验证的功能可直接提交，不将人工验收作为每项功能的必需步骤。明确区分真实环境和模拟测试结果。仅发布单文件安装产物。

许可证：GPL-3.0，详见 [LICENSE](LICENSE)。
