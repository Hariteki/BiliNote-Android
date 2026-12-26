import { isStandaloneApp } from '../local/native'

/** 拿到能显示的封面地址：独立 App 直接用原图链接，网页版走后端代理，绕开跨域和防盗链 */
export function resolveCoverUrl(rawCover?: string, _isLocal?: boolean): string {
  if (!rawCover) return ''
  if (isStandaloneApp()) return rawCover
  return `/api/image_proxy?url=${encodeURIComponent(rawCover)}`
}
