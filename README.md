# 夸克网盘网页字幕增强

为夸克网盘网页播放器提供内嵌非分片 MP4 tx3g/WebVTT 字幕、外挂 SRT/VTT/ASS/SSA/TTML/DFXP 字幕、同目录匹配、双字幕、字幕记忆、繁简转换、ASS 原始特效、字号缩放、SRT 导出、轨道缓存状态、主动预缓存、自适应预加载。

当前正式版：**v0.5.0**。详细安装及使用步骤见 [README.txt](README.txt)。

## 安装

安装 Tampermonkey 等兼容的用户脚本管理器，导入仓库根目录的 [`quark-drive-subtitles.user.js`](quark-drive-subtitles.user.js)。安装文件为单个 JS。OpenCC 与可选 ASS 引擎资源仍按脚本中的固定版本加载；ASS 特效默认关闭。

## 界面与缓存

一级菜单提供字幕轨道、繁简转换、字幕工具和字幕设置。字幕工具提供导出和预缓存。字幕设置包含普通样式、位置与布局、时间校准、ASS 特效、存储与自动化。所有滑块支持键盘输入与拖动实时预览，主副 ASS 字号独立设置。菜单随鼠标移出自动关闭，拖动和编辑期间保持打开。

全局缓存清理位于「字幕设置 → 存储与自动化」，内嵌字幕缓存与 ASS 引擎缓存独立。轨道状态显示内存和磁盘覆盖情况。全局清理保留正在播放的字幕，并阻止清理前的任务写回磁盘。内嵌字幕缓存上限 128 MiB，有效期 30 天；单次全轨道任务的原始样本内存估算上限 64 MiB，SRT 输出上限 32 MiB。

主副字幕、预缓存与导出共享范围请求调度，最多 4 个并发请求，后台任务最多占用 3 个配额。强 ETag、长度及 URL 一致的请求复用重叠字节。自适应预加载根据倍速、方向及请求耗时调整，最多 3 个固定 60 秒窗口。

开启 ASS 原始特效后可导入本地 TTF/OTF 字体，最多 4 个、单文件 8 MiB、总计 16 MiB。字体在当前页面使用，新选择替换旧字体。字体诊断显示 ASS 声明的字体与已知字体名称的匹配情况。双 ASS 同步模式采用分区渲染，主副 ASS 字号分别设置。

支持非分片 MP4 的 tx3g、WebVTT（wvtt）内嵌轨道，以及 SRT、VTT、ASS、SSA、TTML、DFXP 外挂字幕。WebVTT 提取文本及样本时间，TTML 支持 media 时钟、并行容器、段落起止时间及帧/tick 表达式。MKV 内嵌字幕、分片 MP4、MP4 stpp、PGS/OCR，以及 TTML 图像、独立计时 span、顺序容器、SMPTE/drop-frame 时间基准未实现。

外挂字幕原始字节缓存上限为 32 个文件、32 MiB，优先淘汰闲置网盘字幕。正在使用和本地导入的字幕受保护。导入或下载失败时保留原字幕；可在设置中清理未使用外挂字幕。

## 界面预览

以下为真实 Chromium 中运行的插件截图，播放器及夸克 API 采用合成测试环境。

| 字幕菜单 | 字幕设置 |
| --- | --- |
| ![字幕菜单](docs/images/01-menu.png) | ![字幕设置](docs/images/02-settings.png) |

| 高级样式 | 字幕工具 |
| --- | --- |
| ![高级样式](docs/images/03-advanced.png) | ![字幕工具](docs/images/04-tools.png) |

## 版本记录

- v0.5.0：基于通过用户实机验收的 beta.3 发布正式版，补充完整使用说明。
- v0.5.0-beta.3：移除按视频及轨道管理缓存，简化界面文案，统一标题、状态和数值的字号与颜色。
- v0.5.0-beta.2：主副 ASS 独立实时字号，条件隐藏设置，菜单自动关闭，滑块数值输入。
- v0.5.0-beta.1：MP4 WebVTT、外挂 TTML/DFXP、外挂字幕资源管理。
- v0.4.3：本地 ASS 字体、字体诊断、主副字幕渲染优化。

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

各模块采用标准 ES Module 的显式 named import/export。数据层（core/parsers/services/storage）不依赖浏览器或 UI，且无循环依赖。浏览器层仍存在会话、渲染和 UI 之间的协作循环，以延迟执行的函数和 `runtimeState`、`choiceState`、`viewState` 管理共享状态。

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

可设置环境变量 `QDS_CHROMIUM` 指定 Chromium 可执行文件、`QDS_BROWSER_WORKERS` 控制并发。测试使用合成 MP4、SRT、ASS 和模拟 Quark API、OpenCC、libass WASM 接口，不需要账号、Cookie 或真实视频地址；实际媒体播放、DOM、TextTrack、Canvas 与全屏容器由 Chromium 验证。v0.5.0 基于用户确认功能正常的 beta.3；自动化仍使用上述模拟依赖。

### 修改约定

1. 编辑 `src/` 源码，不直接修改根目录发布脚本。
2. 新模块加入 `src/modules.json`，使用文件顶部的无别名 named import 与末尾的 `export { ... };`。当前零依赖静态链接器仅支持这种形式，模块顶层绑定名称在整个 bundle 中必须唯一；需要别名、npm 包或动态拆包时应迁移至标准 bundler。
3. 避免在模块顶层访问尚未初始化的跨模块状态；浏览器模块初始化发生在重复实例检查之后。共享状态仅由明确的状态对象承载，独立字幕任务和渲染实例保持各自的生命周期。
4. 修改版本时同步更新 `src/userscript.meta.js`、`package.json`，运行构建和测试。
5. 每项功能完成后先测试、再独立提交源码、测试及生成后的 `quark-drive-subtitles.user.js`；沿用仓库作者配置，不擅自推送远程。
6. 每完成三个功能，执行一次专项审查，检查模块耦合、扩展性、运行性能、内存和持久化存储占用；确认问题后修复、复测并独立提交。
7. 对已验证的功能可直接提交，不将人工验收作为每项功能的必需步骤。明确区分真实环境和模拟测试结果。常规发布仅上传单文件安装产物；本次正式版按用户要求同时归档完整仓库。

许可证：GPL-3.0，详见 [LICENSE](LICENSE)。
