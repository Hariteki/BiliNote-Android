import { isStandaloneApp } from '../local/native'

/**
 * 解析封面地址：
 * - 独立安卓版：直接使用 B 站封面地址（WebView 图片加载不经 CORS 限制）
 * - 远程模式：通过后端 /api/image_proxy 代理，规避跨域 / Referer 限制
 */
export function resolveCoverUrl(rawCover?: string, _isLocal?: boolean): string {
  if (!rawCover) return ''
  if (isStandaloneApp()) return rawCover
  return `/api/image_proxy?url=${encodeURIComponent(rawCover)}`
}
