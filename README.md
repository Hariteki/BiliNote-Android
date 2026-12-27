<p align="center">
  <img src="mobile/public/icon.svg" width="112" height="112" alt="BiliNote" />
</p>

<h1 align="center">BiliNote Android</h1>

在手机上本地运行的哔哩哔哩视频笔记 App：离线 React 前端内嵌在 WebView 里，配合原生 Java 引擎，不依赖远程后端或自建服务器。目前仅支持哔哩哔哩。

当前版本：**v1.0.2**（versionCode 3）

## 功能概览

- **自带 API Key**：支持 OpenAI、Anthropic Claude、Google Gemini、DeepSeek、通义千问、Groq、OpenRouter，以及自定义 OpenAI 兼容端点。只展示、只允许支持视觉的模型（元数据 + 规则预筛 + 真实视觉探测）。
- **两种生成方式**：由「原片截图」开关决定是否带图。勾选时下载视频、抽帧拼图，再结合字幕 / 转写做多模态生成；取消勾选则只用文字生成（字幕 / 转写）。视频没有音轨、或者识别不到语音时，会自动跳过转写、改为纯画面识别生成笔记（没勾「原片截图」也会自动兜底）。
- **云转写**：必剪（默认）、OpenAI 语音转写、Groq 语音转写。
- **本地离线转写**：内置「本地转写」引擎（sherpa-onnx + SenseVoice-Small int8）：在手机 CPU 上跑，不联网、不用 API Key，骁龙 / 联发科都能用，支持中英日韩粤。模型约 228MB，在「设置 → 音频转写」里一键下载，下完离线可用。
- **首次启动引导**：4 步完成 API Key → 选模型（视觉检测）→ 生成参数 → 转写设置。
- **识别队列**：加入后不会自动开始，需手动开始 / 暂停 / 继续。运行中点其它任务的开始会排队，等前面的完成后自动开始。长按可批量操作（全选 / 反选 / 批量开始 / 批量删除）；右下角悬浮胶囊一键全部开始 / 暂停 / 继续；每个任务都能单独编辑生成选项。
- **后台保活**：识别、下载模型时自动开前台服务 + 唤醒锁 + Wi-Fi 锁，切后台、锁屏也能跑完，结束自动关闭；「设置 → 后台保活」可开关、加电池优化白名单。退后台每完成一项弹系统通知（前台不弹），点通知回 App。
- **历史与笔记**：历史 / 队列双 tab，支持搜索（含拼音）、收藏；笔记 / 导图 / 原文 / 问答四视图；原片截图插入；Markdown 导出；深浅色主题。笔记图片预览支持双指缩放、拖动、双击（整页缩放已禁用）。
- **B 站登录与收藏夹**：内置移动端登录页，默认短信登录，也支持密码登录、扫码登录（含人机验证）。登录后可读取在线收藏夹，筛选、全选 / 反选后批量加入队列。
- **返回键**：按层级返回 —— 先关弹层 / 退出多选，再回到上一级页面，最后在顶层退出 App。
- **数据只在本地**：所有 API Key 与笔记数据仅保存在本机（WebView 本地存储 / IndexedDB）。

## 目录结构

```
mobile/                离线 React 前端（React 19 + TypeScript + Vite 6 + M3 Design Tokens）
  src/local/           本地引擎：native 桥、任务管线、队列、LLM 分块总结、Provider 视觉探测等
  src/pages/           生成 / 历史队列 / 收藏夹 / 笔记 / 设置 / 引导页
android/               原生 Java 引擎与 WebView 壳（手动 aapt2 + javac + d8 + apksigner，无 Gradle）
  src/com/bilinote/android/
    MainActivity.java  WebView 容器、JS 桥、本地资源拦截、返回键处理、B 站登录桥、分享/导出
    NativeEngine.java  本地 API 路由分发
    BiliApi.java       B 站 WBI 签名、视频信息、字幕、播放流、收藏夹、登录
    MediaProc.java     提取音轨、视频抽帧拼图（带去重）、原片截图
    CloudAsr.java      必剪 / OpenAI / Groq 云转写
    LocalAsr.java      本地离线转写（sherpa-onnx + SenseVoice，自带模型下载 / 校验、VAD 分段）
    KeepAliveService.java  后台保活前台服务（常驻通知、CPU 唤醒锁、Wi-Fi 锁）
    TaskNotifier.java  后台识别完成 / 失败的系统通知
    HttpClient.java    HTTP 客户端
  src/com/k2fsa/sherpa/onnx/  sherpa-onnx 官方 Java API
  jniLibs/arm64-v8a/libsherpa-onnx-jni.so  本地转写原生库（预编译，含 ONNX Runtime）
  assets/bili-login/   内置移动端登录页（HTML/CSS/JS + 二维码库）
  assets/bili-asr/     Silero VAD 小模型（643KB，本地转写分段用）
  res/                 应用图标资源（自适应图标、矢量前景、各密度 PNG）
  AndroidManifest.xml  应用清单
  build.sh             构建脚本（前端 dist 内嵌进 assets/m）
```

## 构建

环境要求（macOS）：

- Node.js 18+ 与 npm
- JDK 17
- Android SDK：`build-tools;35.0.0` 与 `platforms;android-35`，默认路径 `~/Library/Android/sdk`，可用 `ANDROID_HOME` / `ANDROID_SDK_ROOT` 覆盖

```bash
# 1. 安装前端依赖
cd mobile && npm install

# 2. 构建离线前端 + 打包 APK
cd ../android && ./build.sh --build-web

# 产物：android/build/BiliNote-standalone.apk
adb install -r android/build/BiliNote-standalone.apk
```

可选环境变量：`JAVA_HOME`、`ANDROID_SDK_ROOT`、`MOBILE_DIR`、`WEB_DIST`、`BUILD_TOOLS`、`ANDROID_PLATFORM`。

签名使用调试签名。仓库附带固定的 `android/debug.keystore`（store / key 密码均为 `android`，alias 为 `debug`），保证新版本可直接覆盖升级；正式分发时可换成自己的签名。

本地转写用的 `android/jniLibs/arm64-v8a/libsherpa-onnx-jni.so` 已随仓库提供（arm64-v8a，约 24MB，内含 ONNX Runtime），直接构建 APK 即可，不需要装 NDK。需要自行重编原生库时可参考 sherpa-onnx 仓库的 `build-android-arm64-v8a.sh`（NDK 27，`BUILD_SHARED_LIBS=OFF` 静态链接 ONNX Runtime）。

> 本地转写模型不随仓库 / APK 分发，首次使用时由 App 从 ModelScope / HuggingFace 下载到应用私有目录并按 SHA-256 校验；模型权重（SenseVoice-Small）遵循其原始 FunASR 模型开源许可协议。

## 发布

- `v1.0.2`（当前）：新增本地离线语音转写（SenseVoice int8）、无声视频自动纯视觉识别、后台保活（前台服务 + 唤醒锁 + 电池优化白名单）、后台完成通知；无音轨视频跳过转写、识别队列排队、抽帧去重、内置移动端登录页、返回键层级返回、原片截图开关、笔记图片手势缩放等。
- `v1.0.1`：更换为粉色应用图标（自适应图标 + 各密度 PNG，versionCode 2）。
- `v1.0.0`：首个可安装版本。

GitHub Releases 附件命名：`BiliNote-Android-v1.0.x.apk`。

应用图标由 `mobile/public/icon.svg` 转换生成：`android/res/mipmap-anydpi-v26/` 自适应图标 + `android/res/drawable/ic_launcher_foreground.xml` 矢量前景 + 各密度 `mipmap-*` PNG。
