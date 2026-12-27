<p align="center">
  <img src="mobile/public/icon.svg" width="112" height="112" alt="BiliNote" />
</p>

<h1 align="center">BiliNote Android</h1>

在手机上本地运行的哔哩哔哩视频笔记 App：离线 React 前端内嵌在 WebView 里，配合原生 Java 引擎，不依赖远程后端或自建服务器。仅支持哔哩哔哩。

当前版本：**v1.0.2**（versionCode 3）

## 功能

- **自带 API Key**：OpenAI、Claude、Gemini、DeepSeek、通义千问、Groq、OpenRouter、自定义 OpenAI 兼容端点；只展示支持视觉的模型（预筛 + 真实探测）。
- **两种生成方式**：「原片截图」勾选时下载视频、抽帧拼图，结合字幕 / 转写做图文笔记；不勾只按文字生成。没音轨或识别不到语音时自动改纯画面识别（没勾截图也会自动兜底）。
- **转写**：云转写（必剪默认 / OpenAI / Groq）+ **本地离线转写**（sherpa-onnx + SenseVoice-Small int8，CPU，骁龙 / 联发科通用，中英日韩粤，约 228MB）。
- **识别队列**：手动开始 / 暂停 / 继续；运行中点其它任务开始会排队，前面的完成自动续跑；长按批量操作；每个任务可单独改选项。
- **后台保活**：识别、下载模型时自动开前台服务 + 唤醒锁 + Wi-Fi 锁，切后台、锁屏也能跑完，结束自动关闭；「设置 → 后台保活」可开关、加电池优化白名单。退后台每完成一项弹系统通知（前台不弹），点通知回 App。
- **历史与笔记**：历史 / 队列双 tab，搜索、收藏；笔记 / 导图 / 原文 / 问答；原片截图、Markdown 导出、深浅色；图片预览手势缩放。
- **登录与收藏夹**：内置移动端登录页（默认短信，也支持密码 / 扫码 + 人机验证）；在线收藏夹批量入队。
- **返回键**按层级返回；API Key 与笔记只存本机。
- **竖屏 + 防误选**：只支持竖屏使用，不随自动旋转；底栏、顶栏、卡片等界面文字不能长按选中，笔记正文 / 原文 / 问答 / 输入框照常选中复制。

## 两个版本

| 版本 | 大小 | 本地模型 |
|---|---|---|
| 标准版 `BiliNote-Android-v1.0.2.apk` | 约 16MB | 应用内下载（约 228MB，一键下载 + 校验） |
| 内置模型版 `BiliNote-Android-v1.0.2-with-model.apk` | 约 244MB | 已打进 APK，装好即用；首次启动自动解压 |

## 目录

```
mobile/                离线 React 前端（React 19 + TS + Vite 6）
  src/local/           本地引擎：桥、任务管线、队列、LLM、保活等
  src/pages/           生成 / 历史队列 / 收藏夹 / 笔记 / 设置 / 引导页
android/               原生 Java 引擎 + WebView 壳（aapt2 + javac + d8 + apksigner，无 Gradle）
  src/com/bilinote/android/
    MainActivity.java           WebView、JS 桥、返回键、登录弹窗
    NativeEngine.java           本地动作分发
    BiliApi.java                B 站签名、视频信息、字幕、播放流、收藏夹、登录
    MediaProc.java              音轨提取、抽帧拼图（去重）、原片截图
    CloudAsr.java / LocalAsr.java  云转写 / 本地转写（下载、内置模型解压、VAD、识别）
    KeepAliveService.java / TaskNotifier.java  后台保活 / 后台完成通知
    HttpClient.java             HTTP 客户端
  src/com/k2fsa/sherpa/onnx/    sherpa-onnx Java API
  jniLibs/arm64-v8a/libsherpa-onnx-jni.so   本地转写原生库（含 ONNX Runtime）
  assets/bili-login/   内置登录页
  assets/bili-asr/     Silero VAD 小模型
  build.sh             构建脚本
```

## 构建

需要 Node 18+、JDK 17、Android SDK（`build-tools;35.0.0`、`platforms;android-35`，默认 `~/Library/Android/sdk`，可用 `ANDROID_HOME` / `ANDROID_SDK_ROOT` 覆盖）。

```bash
cd mobile && npm install
cd ../android
./build.sh --build-web                 # 标准版 → build/BiliNote-standalone.apk
./build.sh --with-model                # 内置模型版 → build/BiliNote-standalone-with-model.apk
```

- `--with-model` 需要先把 `model.int8.onnx` 和 `tokens.txt` 放到 `android/bundled-model/`（默认不随仓库分发，可用 `BUNDLED_MODEL_DIR` 指定别的目录）；模型权重遵循 FunASR 原始开源许可。
- 可选环境变量：`JAVA_HOME`、`ANDROID_SDK_ROOT`、`MOBILE_DIR`、`WEB_DIST`、`BUILD_TOOLS`、`ANDROID_PLATFORM`。
- 签名用调试签名：`android/debug.keystore`（store / key 密码 `android`，alias `debug`），同签名可覆盖升级。
- 本地转写原生库已随仓库提供，不用装 NDK。

## 发布

- `v1.0.2`（当前）：本地离线转写、内置模型版 APK、无声视频纯视觉兜底、后台保活、后台完成通知、队列排队、抽帧去重、内置登录页、返回键层级、原片截图开关、图片手势缩放等。
- `v1.0.1`：粉色图标；`v1.0.0`：首个版本。

Release 附件：`BiliNote-Android-v1.0.2.apk`（标准版）、`BiliNote-Android-v1.0.2-with-model.apk`（内置模型版）。
