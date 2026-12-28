#!/bin/bash
# 打哔哩笔记安卓独立版的 APK：前端页面和原生代码全打进包里，离线可用，不靠 Gradle
# 用法：./build.sh [--build-web] [--with-model]
#   --build-web   先重新编译前端
#   --with-model  把本地转写模型打进 APK（从 bundled-model/ 读，产物名带 -with-model）
set -euo pipefail

PROJ="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$PROJ/.." && pwd)"
MOBILE_DIR="${MOBILE_DIR:-$REPO_ROOT/mobile}"
WEB_DIST="${WEB_DIST:-$MOBILE_DIR/dist}"
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Library/Android/sdk}}"
if [ -z "${JAVA_HOME:-}" ] || [ ! -x "$JAVA_HOME/bin/javac" ]; then
  JAVA_HOME="$("/usr/libexec/java_home" -v 17 2>/dev/null || true)"
fi
if [ -z "${JAVA_HOME:-}" ] || [ ! -x "$JAVA_HOME/bin/javac" ]; then
  echo "未找到 JDK 17，请设置 JAVA_HOME" >&2
  exit 1
fi
BT="${BUILD_TOOLS:-$SDK/build-tools/35.0.0}"
PLATFORM="${ANDROID_PLATFORM:-$SDK/platforms/android-35/android.jar}"
OUT="$PROJ/build"
mkdir -p "$OUT"

BUILD_WEB=0
WITH_MODEL=0
for arg in "$@"; do
  case "$arg" in
    --build-web) BUILD_WEB=1 ;;
    --with-model) WITH_MODEL=1 ;;
    *) echo "不认识的参数：$arg" >&2; exit 1 ;;
  esac
done

# 0) 把前端编译好的页面复制到 assets/m（没编译过或加了 --build-web 就先编译一次）
if [ "$BUILD_WEB" = "1" ] || [ ! -f "$WEB_DIST/index.html" ]; then
  (cd "$MOBILE_DIR" && npm run build)
fi
rm -rf "$PROJ/assets/m"
mkdir -p "$PROJ/assets/m"
cp -R "$WEB_DIST"/. "$PROJ/assets/m/"
find "$PROJ/assets" -name '._*' -delete 2>/dev/null || true

# 0.5) 内置模型版：把 bundled-model/ 里的模型复制进 assets（普通版确保不残留）
MODEL_ASSET="$PROJ/assets/bili-asr/model"
rm -rf "$MODEL_ASSET"
LINK_EXTRA=""
if [ "$WITH_MODEL" = "1" ]; then
  MODEL_SRC="${BUNDLED_MODEL_DIR:-$PROJ/bundled-model}"
  if [ ! -f "$MODEL_SRC/model.int8.onnx" ] || [ ! -f "$MODEL_SRC/tokens.txt" ]; then
    echo "缺少内置模型：把 model.int8.onnx 和 tokens.txt 放到 $MODEL_SRC" >&2
    exit 1
  fi
  mkdir -p "$MODEL_ASSET"
  cp "$MODEL_SRC/model.int8.onnx" "$MODEL_SRC/tokens.txt" "$MODEL_ASSET/"
  LINK_EXTRA="-0 onnx"   # .onnx 本来压不动，直接不压缩
fi

# 1) 编译资源文件，连带 assets 一起打成基础 APK
"$BT/aapt2" compile --dir "$PROJ/res" -o "$OUT/res.zip"
"$BT/aapt2" link "$OUT/res.zip" -I "$PLATFORM" \
  -A "$PROJ/assets" $LINK_EXTRA \
  --manifest "$PROJ/AndroidManifest.xml" \
  --java "$OUT/gen" \
  -o "$OUT/base.apk" \
  --min-sdk-version 30 --target-sdk-version 35
rm -rf "$MODEL_ASSET"

# 2) 编译 Java 源码
rm -rf "$OUT/classes" "$OUT/dex"
mkdir -p "$OUT/classes"
find "$PROJ/src" -name '*.java' > "$OUT/sources.txt"
"$JAVA_HOME/bin/javac" -source 11 -target 11 -encoding UTF-8 -cp "$PLATFORM" \
  -d "$OUT/classes" \
  "$OUT/gen/com/bilinote/android/R.java" \
  @"$OUT/sources.txt"

# 3) 用 d8 把编译出来的 class 转成安卓能跑的 dex
mkdir -p "$OUT/dex"
find "$OUT/classes" -name '*.class' -print0 | xargs -0 "$BT/d8" --min-api 30 --output "$OUT/dex"

# 4) 把 dex 和本地转写用的原生库（libsherpa-onnx-jni.so / libtinyasr-jni.so）塞进刚才的基础 APK
cp "$OUT/base.apk" "$OUT/app-unsigned.apk"
(cd "$OUT/dex" && zip -q "$OUT/app-unsigned.apk" classes.dex)
rm -rf "$OUT/lib"
mkdir -p "$OUT/lib/arm64-v8a"
cp "$PROJ/jniLibs/arm64-v8a/"*.so "$OUT/lib/arm64-v8a/"
(cd "$OUT" && zip -q "$OUT/app-unsigned.apk" lib/arm64-v8a/*.so)

# 5) 签名：用调试密钥签，第一次构建时会自动生成
KS="$PROJ/debug.keystore"
if [ ! -f "$KS" ]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -v -keystore "$KS" -alias debug \
    -keyalg RSA -keysize 2048 -validity 3650 \
    -storepass android -keypass android \
    -dname "CN=BiliNote Debug, OU=Dev, O=BiliNote, L=Local, ST=Local, C=CN" >/dev/null 2>&1
fi
OUT_APK="$OUT/哔哩笔记-standalone.apk"
if [ "$WITH_MODEL" = "1" ]; then OUT_APK="$OUT/哔哩笔记-standalone-with-model.apk"; fi
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:android --key-pass pass:android \
  --out "$OUT_APK" "$OUT/app-unsigned.apk"
"$BT/apksigner" verify --verbose "$OUT_APK" | head -5

echo "APK: $OUT_APK ($(ls -lh "$OUT_APK" | awk '{print $5}'))"
