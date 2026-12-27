#!/bin/bash
# 打 BiliNote 安卓独立版的 APK：前端页面和原生代码全打进包里，离线可用，不靠 Gradle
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

# 0) 把前端编译好的页面复制到 assets/m（没编译过或加了 --build-web 就先编译一次）
if [ "${1:-}" = "--build-web" ] || [ ! -f "$WEB_DIST/index.html" ]; then
  (cd "$MOBILE_DIR" && npm run build)
fi
rm -rf "$PROJ/assets/m"
mkdir -p "$PROJ/assets/m"
cp -R "$WEB_DIST"/. "$PROJ/assets/m/"
find "$PROJ/assets" -name '._*' -delete 2>/dev/null || true

# 1) 编译资源文件，连带 assets 一起打成基础 APK
"$BT/aapt2" compile --dir "$PROJ/res" -o "$OUT/res.zip"
"$BT/aapt2" link "$OUT/res.zip" -I "$PLATFORM" \
  -A "$PROJ/assets" \
  --manifest "$PROJ/AndroidManifest.xml" \
  --java "$OUT/gen" \
  -o "$OUT/base.apk" \
  --min-sdk-version 30 --target-sdk-version 35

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

# 4) 把 dex 和本地转写用的原生库（libsherpa-onnx-jni.so）塞进刚才的基础 APK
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
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:android --key-pass pass:android \
  --out "$OUT/BiliNote-standalone.apk" "$OUT/app-unsigned.apk"
"$BT/apksigner" verify --verbose "$OUT/BiliNote-standalone.apk" | head -5

echo "APK: $OUT/BiliNote-standalone.apk ($(ls -lh "$OUT/BiliNote-standalone.apk" | awk '{print $5}'))"
