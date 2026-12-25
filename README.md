<p align="center">
  <img src="mobile/public/icon.svg" width="112" height="112" alt="BiliNote" />
</p>

<h1 align="center">BiliNote Android</h1>

在手机上本地独立运行的哔哩哔哩视频笔记 App：内嵌离线 React 前端 + 原生 Java 引擎，不依赖远程后端或自建服务器。首版仅支持哔哩哔哩。

当前版本：**v1.0.1**

## 功能概览

- **自带 API Key**：支持 OpenAI、Anthropic Claude、Google Gemini、DeepSeek、通义千问、Groq、OpenRouter 及自定义 OpenAI 兼容端点；模型需通过真实视觉检测。
- **视频理解始终开启**：下载视频抽帧拼图 + 字幕 / 语音转写，多模态生成笔记。
- **云转写**：必剪（默认）、OpenAI 语音转写（复用 OpenAI Key）、Groq 语音转写。
- **首次启动引导**：4 步完成 API Key → 模型选择（视觉检测）→ 生成参数 → 转写设置。
- **识别队列**：加入队列后手动开始 / 暂停 / 继续；历史与队列双 tab；长按批量操作（全选 / 反选 / 批量开始 / 批量删除）；右下角悬浮胶囊一键全部开始 / 暂停 / 继续。
- **B 站收藏夹**：登录后读取在线收藏夹，支持筛选、全选 / 反选批量加入识别队列。
- **其他**：历史记录搜索（支持拼音）、收藏、笔记 / 导图 / 原文 / 问答四视图、原片截图插入、Markdown 导出、深浅色主题。

所有 API Key 与数据仅保存在本机（WebView 本地存储 / IndexedDB）。

## 目录结构

```
mobile/                离线 React 前端（React 19 + TypeScript + Vite 6 + M3 Design Tokens）
  src/local/           本地引擎：native 桥、任务管线、队列、LLM 分块总结、Provider 视觉探测等
  src/pages/           生成 / 历史队列 / 收藏夹 / 笔记 / 设置 / 引导页
android/               原生 Java 引擎与 WebView 壳（手动 aapt2 + javac + d8 + apksigner，无 Gradle）
  src/com/bilinote/android/
    MainActivity.java  WebView 容器、JS 桥、本地资源拦截、B 站登录、分享/导出
    NativeEngine.java  本地 API 路由分发
    BiliApi.java       B 站 WBI 签名、视频信息、字幕、播放流、收藏夹、登录
    MediaProc.java     提取音轨、视频抽帧拼图、原片截图
    CloudAsr.java      必剪 / OpenAI / Groq 云转写
    HttpClient.java    HTTP 客户端
  res/ android/AndroidManifest.xml
  build.sh             构建脚本（前端 dist 内嵌进 assets/m）
docs/                  开发记录
```

## 构建

环境要求（macOS）：

- Node.js 18+ 与 npm
- JDK 17
- Android SDK（`build-tools;35.0.0`、`platforms;android-35`），默认路径 `~/Library/Android/sdk`，可用 `ANDROID_HOME` / `ANDROID_SDK_ROOT` 覆盖

```bash
# 1. 安装前端依赖
cd mobile && npm install

# 2. 构建离线前端 + 打包 APK
cd ../android && ./build.sh --build-web

# 输出：android/build/BiliNote-standalone.apk
adb install -r android/build/BiliNote-standalone.apk
```

可选环境变量：`JAVA_HOME`、`ANDROID_SDK_ROOT`、`MOBILE_DIR`、`WEB_DIST`、`BUILD_TOOLS`、`ANDROID_PLATFORM`。

签名使用调试签名，仓库内附带固定 `android/debug.keystore`（storePassword / keyPassword 均为 `android`，alias `debug`），保证后续版本可直接覆盖升级；如需正式分发可替换为自己的签名。

## 发布

- `v1.0.1`：修复应用图标 —— 使用 Web 端粉色 BiliNote 图标（自适应图标 + 各密度 PNG，versionCode 2）。
- `v1.0.0`：首个可安装版本（见 GitHub Releases 附件 `BiliNote-Android-v1.0.0.apk`）。

应用图标由 `mobile/public/icon.svg` 转换生成：`android/res/mipmap-anydpi-v26/` 自适应图标 + `android/res/drawable/ic_launcher_foreground.xml` 矢量前景 + 各密度 `mipmap-*` PNG。

## 开发记录

详见 [docs/DEVLOG-2026-12-25.md](docs/DEVLOG-2026-12-25.md)。
