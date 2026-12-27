/** 秒数转成 3:24 / 1:02:03 这种时长；0、空或非法值返回空串 */
export function fmtDuration(sec?: number): string {
  const s = Math.round(Number(sec) || 0)
  if (s <= 0) return ''
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${m}:${pad(ss)}`
}
