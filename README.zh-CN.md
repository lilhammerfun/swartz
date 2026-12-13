<p align="center">
  <img src="app/public/logo.png" alt="Swartz 标志" width="96" height="96" />
</p>

# Swartz

[English](README.md) · 简体中文

一个关于理解与分享知识的公益项目：把疑问与探索慢慢变成一本自己的书。

> **WIP：** Swartz 正在开发中，尚未发布稳定版本。

**[阅读我们的信念 →](https://lilhammerfun.github.io/swartz/)**

## 本地运行

需要 Node.js 24+、Rust stable 和 [Tauri 平台依赖](https://tauri.app/start/prerequisites/)。

```sh
git clone https://github.com/lilhammerfun/swartz.git
cd swartz
pnpm install --frozen-lockfile
pnpm desktop
```

浏览器界面预览使用 `pnpm dev`。AI 交流和模型配置需要启动桌面应用（`pnpm desktop`），所有模型请求均由 Rust Tutor 处理。

## 许可证

[PolyForm Noncommercial 1.0.0](LICENSE)。第三方组件与字体的许可证见 [third-party](third-party/)。

头像 Logo 改编自 Fred Benenson 的照片，原照片采用 [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) 许可。详见 [Logo 署名说明](third-party/swartz-logo/NOTICE.txt)。
