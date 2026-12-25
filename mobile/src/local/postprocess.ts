import { invoke } from './native'

/** 在笔记开头添加来源链接（与桌面端保持一致） */
export function prependSourceLink(markdown: string, sourceUrl: string): string {
  const source = (sourceUrl || '').trim()
  if (!source) return markdown
  const header = `> 来源链接：${source}`
  const lines = markdown.split(/\r?\n/)
  const firstIdx = lines.findIndex(l => l.trim().length > 0)
  if (firstIdx >= 0) {
    const first = lines[firstIdx].trim()
    if (first.startsWith('> 来源链接：') || first.startsWith('来源链接：')) {
      lines[firstIdx] = header
      return lines.join('\n')
    }
  }
  if (markdown.trim()) return `${header}\n\n${markdown}`
  return header
}

/** 把 *Content-[mm:ss] 标记替换为可跳转到原视频时间点的链接 */
export function replaceContentMarkers(markdown: string, videoPageUrl: string): string {
  const pattern = /(?:\*?)Content-(?:\[(\d{2}):(\d{2})\]|(\d{2}):(\d{2}))/g
  return markdown.replace(pattern, (_m, h1, m1, h2, m2) => {
    const mm = h1 || h2
    const ss = m1 || m2
    const sec = parseInt(mm, 10) * 60 + parseInt(ss, 10)
    const base = (videoPageUrl || '').split('#')[0]
    const url = `${base}${base.includes('?') ? '&' : '?'}t=${sec}`
    return `[原片 @ ${mm}:${ss}](${url})`
  })
}

export interface ScreenshotTimestamp {
  marker: string
  seconds: number
  mm: string
  ss: string
}

export function extractScreenshotTimestamps(markdown: string): ScreenshotTimestamp[] {
  const pattern = /(\*?Screenshot-(?:\[(\d{2}):(\d{2})\]|(\d{2}):(\d{2})))/g
  const out: ScreenshotTimestamp[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(markdown)) !== null) {
    const mm = match[2] || match[4]
    const ss = match[3] || match[5]
    out.push({
      marker: match[1],
      seconds: parseInt(mm, 10) * 60 + parseInt(ss, 10),
      mm,
      ss,
    })
  }
  return out
}

/**
 * 将模型输出的 *Screenshot-[mm:ss] 占位符替换为本地视频抽帧图片（data URL，离线可用）。
 * 这样「原片截图」格式无需任何服务器也能真正插入画面。
 */
export async function applyScreenshotMarkers(markdown: string, videoPath: string): Promise<string> {
  const stamps = extractScreenshotTimestamps(markdown)
  if (!stamps.length || !videoPath) return markdown
  // 相同时间点只抽一次
  const unique = new Map<number, string>()
  for (const s of stamps) unique.set(s.seconds, `${s.mm}:${s.ss}`)

  const dataUrls = new Map<number, string>()
  for (const seconds of unique.keys()) {
    try {
      const res = await invoke<{ image: string }>('extractScreenshot', {
        path: videoPath,
        timestamp: seconds,
      })
      if (res?.image) dataUrls.set(seconds, res.image)
    } catch (err) {
      console.warn('[local] 截图抽帧失败', seconds, err)
    }
  }

  let result = markdown
  for (const stamp of stamps) {
    const url = dataUrls.get(stamp.seconds)
    if (!url) continue
    const label = `${stamp.mm}:${stamp.ss}`
    result = result.split(stamp.marker).join(`![截图 ${label}](${url})`)
  }
  return result
}
