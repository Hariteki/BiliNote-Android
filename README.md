<p align="center">
  <img src="mobile/public/icon.svg" width="112" height="112" alt="哔哩笔记" />
</p>

<h1 align="center">哔哩笔记</h1>

**B 站视频转笔记** App：在手机上粘个 B 站视频链接，自动转成文字笔记，还带导图、原片截图、看图问答。

当前版本：**v1.1.4**

<p align="center">
  <img src="docs/screenshots/home.jpg" width="42%" alt="首页：粘贴 B 站链接" />
  &nbsp;&nbsp;
  <img src="docs/screenshots/note.jpg" width="42%" alt="生成的笔记" />
</p>

## 能干啥

- **B 站视频转笔记**：填 B 站视频链接 / BV 号 / 分享文本，自动转成 Markdown 笔记（导图、原片截图、转写原文、笔记问答）
- AI 模型自己配 Key：OpenAI、Claude、Gemini、DeepSeek、通义千问、Groq、OpenRouter、自定义
- 转文字：**内置本地转写（TinyASR，装好就能用）**，可选下载 SenseVoice（中文更准），也可以走必剪 / OpenAI / Groq
- 笔记能分享到别的应用（Markdown 原文件 / 带截图的 ZIP），导图能分享成 XMind
- 可以排队、后台识别、识别完弹通知；收藏夹能批量导入；历史记录、搜索、深色浅色主题
- 界面按 Material Design 3 设计：状态用颜色和图标一眼看懂（完成绿、失败红、进行中转圈），列表带封面缩略图；提示是屏幕顶部的小胶囊，不挡按钮
- 只能竖屏用；界面上的文字不能长按复制，笔记正文可以

## 两个版本

| 版本 | 大小 | 本地转写 |
|---|---|---|
| 标准版 `bilibiji-android-v1.1.4.apk` | 约 58MB | 内置 TinyASR 中文模型，装好就能离线转写；SenseVoice 用到时再在 App 里下载 |
| 完整版 `bilibiji-android-v1.1.4-with-model.apk` | 约 290MB | 把 SenseVoice 也打包在里面，不用再下载 |

两个包签名一样，互相覆盖安装不会丢笔记。

## 目录

```
mobile/    前端页面（React + TypeScript + Vite）
android/   安卓原生部分（Java，不用 Gradle，build.sh 直接打包）
  src/com/bilinote/android/   原生代码
  assets/bili-login/          内置登录页
  assets/bili-asr/            本地转写用的模型（TinyASR + VAD）
  jni/                        TinyASR 的 JNI 桥（C 源码）
  jniLibs/                    编译好的原生库（libsherpa-onnx-jni.so、libtinyasr-jni.so）
  build.sh                    打包脚本
```

## 怎么打包

需要 Node 18+、JDK 17、Android SDK（build-tools 35.0.0、android-35）。

```bash
cd mobile && npm install
cd ../android
./build.sh --build-web     # 标准版 → build/哔哩笔记-standalone.apk
./build.sh --with-model    # 完整版 → build/哔哩笔记-standalone-with-model.apk
adb install -r build/哔哩笔记-standalone.apk   # 装到手机
```

- `--with-model` 要先把 SenseVoice 模型 `model.int8.onnx` 和 `tokens.txt` 放到 `android/bundled-model/`（模型较大，仓库里没带）
- 用的是仓库自带的 debug 签名，以后发新版可以直接覆盖升级

## 版本记录

- `v1.1.4`（当前）：
  - **本地转写换成内置 TinyASR**：中文模型直接打包在 App 里（约 40MB），装好就能离线转写，不用下载、不用 Key；SenseVoice 改成可选下载（中文更准，约 228MB）
  - **自动认语种**：转写前先判断说的是什么话——中文/英文直接用内置模型；日语、韩语等（下载了 SenseVoice 时）自动切过去；纯音乐或没人声的视频直接跳过转写，改看画面生成
  - **笔记页大改版**：顶栏只留标题，复制 / 分享 / 导出三个按钮改成正文右上角的悬浮圆钮；视频封面改成一张完整大图，标题放大加粗放到封面下面完整显示
  - **分享更好用**：分享按钮弹出小菜单，自己选「Markdown 文件」还是「带截图的 ZIP 包」；导图页也能分享成 XMind 文件
  - **首次设置精简为 3 步**：删掉「选转写商」那一步（默认用内置 TinyASR），填完 API Key → 选模型 → 生成参数就完成
  - 其余小修：分享菜单和原文页各留一个复制/分享入口，不再有两排按钮打架
- `v1.1.3`：历史列表里没点开过的笔记右上角亮个小黄点，点开就消失；系统通知带上软件图标；按钮的蓝色降了点饱和度；历史页搜索框改成一直悬浮在顶部的胶囊。同时修了三处：删掉正在识别的任务后立刻停止，不会再悄悄跑完「复活」；断网时的报错统一成中文提示；不存在的视频提示改成「视频不存在、已被删除或不可见」
- `v1.1.2`：修了两个兜底小毛病——① 纯音乐、没人声的视频偶尔被听成一句很短的语气词（如 Yeah.），以前会当作有人说话、生成一篇空笔记，现在会自动改看画面写；② 有些视频开头音频时间戳是负的（如 ffmpeg 压的 AAC），以前会被误判成「没有音轨」，现在能正常提取
- `v1.1.1`：改名叫「哔哩笔记」（桌面应用名和界面里的 BiliNote 字样都换成中文）；状态栏、底部手势条的颜色跟着界面走，不再露出白边黑边；底栏选中高亮改成包住图标和文字的圆角矩形；导出的文件改存到「下载/哔哩笔记」
- `v1.1.0`：提示改成屏幕顶部的小胶囊（不挡按钮，出现收起都有动画）；点开长笔记立刻进正文页，没渲染好先显示占位页；修了生成页点「清空链接」红框不消失
- `v1.0.2`：本地转写、内置模型版 APK、后台保活、后台通知、排队续跑、纯画面识别、内置登录页、竖屏锁定；界面翻新（Material Design 3、收藏夹重做、实心卡片）
- `v1.0.1`：换了粉色图标
- `v1.0.0`：第一个版本

## 致谢

本项目基于 [JefferyHcool/BiliNote](https://github.com/JefferyHcool/BiliNote) 改造而来，感谢原作者 Jeffery Huang。沿用 MIT 开源协议，详见 [LICENSE](LICENSE)。

本地转写用到的 TinyASR 模型（[dkaraush/tinyasr](https://github.com/dkaraush/tinyasr) / [TelegramMessenger/TinyASR](https://huggingface.co/TelegramMessenger/TinyASR)）和 SenseVoice 模型（[FunAudioLLM/SenseVoice](https://github.com/FunAudioLLM/SenseVoice)）各有自己的开源协议，详见 `android/assets/bili-asr/tinyasr/LICENSE-GPL-3.0.txt` 等文件。
