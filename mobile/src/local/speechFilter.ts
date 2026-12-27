/**
 * 判断转写结果是不是“基本没说话”。
 *
 * 背景：纯音乐、环境噪声这类视频，语音转写偶尔会吐出一两个语气词
 * （实测 2 分 47 秒的纯音乐被误识成 "Yeah."，1 段 5 个字符）。
 * 如果把它当成有效语音，就不会走“没有识别到说话内容 → 纯画面识别”的兜底，
 * 最后只凭标题和一句语气词生成一篇空泛笔记。
 */

/** 长视频里的有效语音，去掉标点符号后至少该有这么多字 */
export const MIN_VALID_SPEECH_CHARS = 10
/** 只对时长达到这个秒数的视频做判断：更短的视频可能真的只有一句短口播，不能误伤 */
export const MIN_CHECK_DURATION_SEC = 30

/** 数真正“字”的数量：去掉标点、符号（含表情）和空白，中英文都按字算 */
export function countSpeechChars(text: string): number {
  return (text || '').replace(/[\s\p{P}\p{S}]/gu, '').length
}

export interface TranscriptLike {
  full_text?: string
  segments?: { text?: string }[] | null
}

/**
 * 长视频（≥30 秒）的转写去掉标点后总共不到 10 个字 → 视为“没有识别到说话内容”。
 * - full_text 和分段文本取字数较多的那个来算，避免其中一边为空、或两边重复计数；
 * - 时长未知（≤0）或短视频（<30 秒）不拦，保持原来的行为。
 */
export function isNegligibleTranscript(
  transcript: TranscriptLike | null | undefined,
  durationSec: number,
): boolean {
  if (!transcript) return false
  const duration = Number(durationSec) || 0
  if (duration < MIN_CHECK_DURATION_SEC) return false
  const segs = Array.isArray(transcript.segments) ? transcript.segments : []
  const fromFull = countSpeechChars(transcript.full_text || '')
  const fromSegs = countSpeechChars(segs.map(s => s?.text || '').join(''))
  return Math.max(fromFull, fromSegs) < MIN_VALID_SPEECH_CHARS
}
