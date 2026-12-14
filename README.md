# 会话上下文进度条

在会话列表及活动会话列表底部显示当前上下文占用细进度条。

## 安装

在 Codex # 管理器打开「拓展 → 社区拓展」，搜索 `session-context-bars` 点安装；
或从 [Releases](https://github.com/bighamx/codexpp-session-context-bars/releases) 下载 `session-context-bars-v<版本>.zip`，解压到 Codex # 的拓展目录。

## 需要的能力

| 能力 | 内容 |
| --- | --- |
| 本地路由 | `/thread-usage-live` |
| 页面脚本 | `renderer.js` |

## 开发验证

使用已有的 Playwright 和 Chromium 运行 `node tests/render-performance.cjs`。
可通过 `NODE_PATH` 指向已有依赖，通过 `CODEX_TEST_BROWSER_PATH` 指定 Chromium 可执行文件。
测试覆盖重复扫描合并、布局读写分批、用量数值显示和卸载清理。

---

这是一个 [Codex #](https://github.com/BigPizzaV3/CodexPlusPlus) 拓展（topic：`codexpp-extension`）。
