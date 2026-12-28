# Space（Android · Java）

仿 Flome「Space」的安卓应用：一个 **Java 编写的 WebView 容器**，内置 Space 首页与 `.kod` 运行时。导入 `.kod` 包后可以直接进入应用、看内容、播放视频，而不是只能看源码。

- 应用名：Space
- 包名：`com.space.kodet`
- 语言：Java（`MainActivity.java`，约 230 行）
- 最低系统：Android 8.0（API 26），targetSdk 34
- 构建产物：`dist/Space.apk`（由 GitHub Actions 自动构建并回传仓库）
- 直接下载：`https://raw.githubusercontent.com/xyi77543-hash/Space-Kodet/main/dist/Space.apk`

## 功能

1. **Space 首页**：仿 Flome 首页（添加应用 / 我的空间 / 已安装应用格子），已按要求去掉底部黑色胶囊导航栏。
2. **导入 `.kod`**：点「添加应用」→「本地包选择」调起系统文件选择器（Android WebView 的 `onShowFileChooser`），或「URL 包地址」远程拉取。
3. **运行 `.kod`**：点击已安装应用进入 `runtime.html`，在安全源 `https://appassets.androidplatform.net/assets/www/` 下通过 `WebViewAssetLoader` 运行包内 ES Module，支持：
   - 页面与导航：`defineApp` / `Page.create` / `app.home` / `app.search` / `app.page` / `app.searchFilter` / `Host.openPage` / `Host.openDetail` / `Host.openPlayer` / `Host.openReader` / `Host.back` 等
   - 积木组件：文本 Markdown、分割线、列表（`info_tile` / `cover_row` / `row` 等）、横幅 Banner、工具入口 tools、入口卡片、开关、选择、输入框、按钮、WebView
   - 内容与播放：`Content.create`（`video_general` / `book_text` / `comic` 等）、`Info.video` / `Info.book` / `Info.comic`、原生 `<video>` 播放器（MP4 / WebM 直链；HLS 优先用系统能力，不支持时在线加载 hls.js 兜底）、阅读器（章节、上一章 / 下一章）、搜索、筛选、分页
   - 核心能力：`@kodet/core` 的 `toast`、`storage` / `cache`、`http`（`createFetch` / `session` / `download`）、`files`、`html`、`web`、`links`、`capabilities`、`defineUpdater` 等常用子集
   - 弹窗 / 加载 / 错误页：`Dialog`、`Loading`、`UI(id)` 局部更新、出错时显示「这个页面没能打开」+ 重试 / 返回
4. **系统返回键**：运行时里有弹窗先关弹窗 → 有上一级就返回上一级 → 回到 Space 首页；首页再按两次返回退出应用。
5. **本地持久化**：IndexedDB（`space-kodet-db`）保存已安装 `.kod` 与设置，重启应用后仍在。

> `.kod` 的 API 面很大（原生加密、原生 HLS 桥、WebView 模块等），Space 实现的是日常应用最常用的子集；遇到未实现的 API 会给出错误页而不是白屏。示例包见 `tools/sample_src/`，构建时自动打包进 APK 的 `assets/www/samples/`（星海书屋 · 离线阅读；星海影院 · 视频/播放器演示）。

## 工程结构

```
app/src/main/java/com/space/kodet/MainActivity.java   Java 容器：WebView 配置、文件选择、外链、返回键
app/src/main/res/                                    布局 / 主题 / 自适应图标（纯 XML 矢量）
app/src/main/assets/www/                             构建时由 www/ + 示例 .kod 填充（已 gitignore）
www/                                                 index.html / runtime.html / runtime.js（Actions 构建后回填到仓库）
tools/sample_src/                                    两个示例应用源码（星海书屋、星海影院）
tools/build_samples.py                               生成海报图标并打包示例 .kod
tools/fetch_web_assets.sh                            首次构建时拉取网页资源
.github/workflows/build.yml                          GitHub Actions：JDK 17 + Gradle 8.9 + Android SDK → dist/Space.apk
```

## 云端构建 / 自己安装

- 推送到 `main` 自动触发 **Build Space APK**：`gradle assembleDebug` → `dist/Space.apk` 自动提交回仓库，同时上传 artifact `Space-apk`。
- 手机直接下载：`https://raw.githubusercontent.com/xyi77543-hash/Space-Kodet/main/dist/Space.apk`（仓库为 Public），下载后允许「安装未知来源应用」即可安装。
- 也可以手动在 Actions 页面点 **Run workflow** 触发。
- 本地构建：装好 JDK 17 与 Android SDK 34 后执行 `gradle assembleDebug`（本项目不用 Gradle Wrapper，任意 Gradle 8.7+ 均可）。

## 说明

- 本应用只提供通用 `.kod` 容器与运行时，不内置任何视频源或第三方内容；示例视频地址为公开测试片源（MDN CC0、W3C、Mux 公共测试流）。
- 需要联网：拉取 `.kod` 内请求的网络内容、HLS 兜底脚本（jsDelivr）与在线视频。
