# 星海影院（Kodet 示例视频应用）

用 `@kodet/core` 与 `@kodet/content` 写的演示视频站应用：首页 Banner + 分类 + 海报列表 → 视频详情 → 原生播放器（MP4 / HLS）→ 搜索与分类筛选。

- 入口：`@src/main.js`，应用 ID：`org.example.sea.cinema`
- 所有海报、Banner 都是包内 `res/` 资源（构建时由 `tools/build_samples.py` 生成）。
- 播放地址为公开测试视频（MDN CC0、W3C、Mux 公共测试流），仅用于演示播放器。
