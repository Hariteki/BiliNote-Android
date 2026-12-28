// tinyasr JNI 桥：把 TinyASR 的 C 接口包成 Java 可调用的静态方法。
// 模型加载是全局单例；识别按「文件会话」流式推进：new -> push(分块) / next(取结果) -> finish -> free。
// 另带 tinylid 语种识别：转写前先判断说的是什么语言（TinyASR 一次只能认一种，中文包只认中文/英文）。
#include <jni.h>
#include <android/log.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include "tinyasr.h"
#include "tinylid.h"

#define TAG "TinyAsrJni"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)

static tinyasr_models *g_models = NULL;
static TinylidModel *g_lid = NULL;
static char g_last_error[512] = {0};

// 读整个文件到内存（tinylid_load / tinylid_set_vad 要字节数组）
static uint8_t *read_file(const char *path, size_t *len_out) {
    if (!path || !path[0]) return NULL;
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long sz = ftell(f);
    fseek(f, 0, SEEK_SET);
    if (sz <= 0) {
        fclose(f);
        return NULL;
    }
    uint8_t *buf = (uint8_t *) malloc((size_t) sz);
    if (!buf) {
        fclose(f);
        return NULL;
    }
    size_t n = fread(buf, 1, (size_t) sz, f);
    fclose(f);
    if (n != (size_t) sz) {
        free(buf);
        return NULL;
    }
    *len_out = n;
    return buf;
}

JNIEXPORT jint JNICALL
Java_com_bilinote_android_TinyAsr_jniVersion(JNIEnv *env, jclass cls) {
    return (jint) tinyasr_version();
}

JNIEXPORT jboolean JNICALL
Java_com_bilinote_android_TinyAsr_jniLoad(JNIEnv *env, jclass cls,
        jstring asrPath, jstring vadPath, jstring paraPath, jint threads) {
    if (g_models != NULL) {
        tinyasr_free(g_models);
        g_models = NULL;
    }
    const char *asr = asrPath ? (*env)->GetStringUTFChars(env, asrPath, NULL) : NULL;
    const char *vad = vadPath ? (*env)->GetStringUTFChars(env, vadPath, NULL) : NULL;
    const char *para = paraPath ? (*env)->GetStringUTFChars(env, paraPath, NULL) : NULL;
    char err[512] = {0};
    tinyasr_models *m = tinyasr_load_file(asr, vad, err, sizeof err);
    if (m == NULL) {
        snprintf(g_last_error, sizeof g_last_error, "%s", err[0] ? err : "tinyasr_load_file failed");
        LOGE("load failed: %s", g_last_error);
    } else {
        if (para && para[0]) {
            if (tinyasr_set_para_file(m, para, err, sizeof err) != 1) {
                LOGI("para load failed (optional): %s", err);
            }
        }
        if (threads >= 1) tinyasr_set_threads(m, (uint32_t) threads);
        g_models = m;
    }
    if (asr) (*env)->ReleaseStringUTFChars(env, asrPath, asr);
    if (vad) (*env)->ReleaseStringUTFChars(env, vadPath, vad);
    if (para) (*env)->ReleaseStringUTFChars(env, paraPath, para);
    return g_models != NULL ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL
Java_com_bilinote_android_TinyAsr_jniUnload(JNIEnv *env, jclass cls) {
    if (g_models != NULL) {
        tinyasr_free(g_models);
        g_models = NULL;
    }
}

JNIEXPORT jstring JNICALL
Java_com_bilinote_android_TinyAsr_jniLastError(JNIEnv *env, jclass cls) {
    return (*env)->NewStringUTF(env, g_last_error);
}

JNIEXPORT jint JNICALL
Java_com_bilinote_android_TinyAsr_jniLangCount(JNIEnv *env, jclass cls) {
    if (!g_models) return 0;
    return (jint) tinyasr_lang_count(g_models);
}

JNIEXPORT jstring JNICALL
Java_com_bilinote_android_TinyAsr_jniLangAt(JNIEnv *env, jclass cls, jint i) {
    if (!g_models) return NULL;
    const char *s = tinyasr_lang(g_models, (uint32_t) i);
    return s ? (*env)->NewStringUTF(env, s) : NULL;
}

JNIEXPORT jlong JNICALL
Java_com_bilinote_android_TinyAsr_jniFileNew(JNIEnv *env, jclass cls, jstring langStr) {
    if (!g_models) {
        snprintf(g_last_error, sizeof g_last_error, "model not loaded");
        return 0;
    }
    const char *lang = langStr ? (*env)->GetStringUTFChars(env, langStr, NULL) : "zh-Hans";
    char err[512] = {0};
    tinyasr_file *f = tinyasr_file_new(g_models, lang, 0, err, sizeof err);
    if (!f) snprintf(g_last_error, sizeof g_last_error, "%s", err[0] ? err : "tinyasr_file_new failed");
    if (lang) (*env)->ReleaseStringUTFChars(env, langStr, lang);
    return (jlong) (intptr_t) f;
}

JNIEXPORT void JNICALL
Java_com_bilinote_android_TinyAsr_jniFilePush(JNIEnv *env, jclass cls, jlong h, jfloatArray pcm, jint off, jint count) {
    tinyasr_file *f = (tinyasr_file *) (intptr_t) h;
    if (!f || !pcm) return;
    jfloat *buf = (jfloat *) malloc(sizeof(jfloat) * (size_t) count);
    if (!buf) return;
    (*env)->GetFloatArrayRegion(env, pcm, off, count, buf);
    tinyasr_file_push(f, buf, (size_t) count);
    free(buf);
}

JNIEXPORT jstring JNICALL
Java_com_bilinote_android_TinyAsr_jniFileNext(JNIEnv *env, jclass cls, jlong h) {
    tinyasr_file *f = (tinyasr_file *) (intptr_t) h;
    if (!f) return NULL;
    const char *js = tinyasr_file_next(f);
    return js ? (*env)->NewStringUTF(env, js) : NULL;
}

JNIEXPORT void JNICALL
Java_com_bilinote_android_TinyAsr_jniFileFinish(JNIEnv *env, jclass cls, jlong h) {
    tinyasr_file *f = (tinyasr_file *) (intptr_t) h;
    if (f) tinyasr_file_finish(f);
}

JNIEXPORT void JNICALL
Java_com_bilinote_android_TinyAsr_jniFileFree(JNIEnv *env, jclass cls, jlong h) {
    tinyasr_file *f = (tinyasr_file *) (intptr_t) h;
    if (f) tinyasr_file_free(f);
}

/* ---------- tinylid 语种识别 ---------- */

// 加载语种识别模型（tinylid.bin）并挂上 VAD（同一个 silero_vad.onnx，用来滤掉音乐和静音）
JNIEXPORT jboolean JNICALL
Java_com_bilinote_android_TinyAsr_jniLidLoad(JNIEnv *env, jclass cls, jstring lidPath, jstring vadPath, jint threads) {
    if (g_lid != NULL) {
        tinylid_free(g_lid);
        g_lid = NULL;
    }
    const char *lp = lidPath ? (*env)->GetStringUTFChars(env, lidPath, NULL) : NULL;
    const char *vp = vadPath ? (*env)->GetStringUTFChars(env, vadPath, NULL) : NULL;
    size_t len = 0;
    uint8_t *data = read_file(lp, &len);
    if (!data) {
        snprintf(g_last_error, sizeof g_last_error, "tinylid model not readable");
    } else {
        TinylidModel *m = tinylid_load(data, len);
        free(data);
        if (!m) {
            snprintf(g_last_error, sizeof g_last_error, "tinylid_load failed");
        } else {
            size_t vlen = 0;
            uint8_t *vad = read_file(vp, &vlen);
            if (vad) {
                if (tinylid_set_vad(m, vad, vlen) != 0) {
                    LOGI("tinylid_set_vad failed, will use raw audio");
                }
                free(vad);
            }
            if (threads >= 1) tinylid_set_threads(m, (uint32_t) threads);
            g_lid = m;
        }
    }
    if (lp) (*env)->ReleaseStringUTFChars(env, lidPath, lp);
    if (vp) (*env)->ReleaseStringUTFChars(env, vadPath, vp);
    return g_lid != NULL ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL
Java_com_bilinote_android_TinyAsr_jniLidUnload(JNIEnv *env, jclass cls) {
    if (g_lid != NULL) {
        tinylid_free(g_lid);
        g_lid = NULL;
    }
}

/**
 * 语种检测：传入 PCM（16k 单声道 float）和候选集（逗号分隔的 tinyasr 语言代码，NULL 表示全量）。
 * 返回 "lang,p"（如 "zh,0.97"）；没检测到语音（纯音乐/静音）返回空字符串 ""；出错/未加载返回 NULL。
 */
JNIEXPORT jstring JNICALL
Java_com_bilinote_android_TinyAsr_jniLidDetect(JNIEnv *env, jclass cls, jfloatArray pcmArr, jint count, jstring candidatesStr) {
    if (!g_lid) {
        snprintf(g_last_error, sizeof g_last_error, "tinylid not loaded");
        return NULL;
    }
    if (!pcmArr || count <= 0) return NULL;
    jfloat *buf = (jfloat *) malloc(sizeof(jfloat) * (size_t) count);
    if (!buf) return NULL;
    (*env)->GetFloatArrayRegion(env, pcmArr, 0, count, buf);

    const char *cand = NULL;
    if (candidatesStr) cand = (*env)->GetStringUTFChars(env, candidatesStr, NULL);
    char lang[64] = {0};
    float p = 0;
    int r = tinylid_detect(g_lid, buf, (size_t) count, cand, lang, sizeof lang, &p);
    if (cand) (*env)->ReleaseStringUTFChars(env, candidatesStr, cand);
    free(buf);
    if (r == 0) return (*env)->NewStringUTF(env, "");   // 没有语音
    if (r != 1) return NULL;                             // 出错
    char out[128];
    snprintf(out, sizeof out, "%s,%.4f", lang, p);
    return (*env)->NewStringUTF(env, out);
}
