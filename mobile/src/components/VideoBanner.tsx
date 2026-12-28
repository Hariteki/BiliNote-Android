import { useState } from 'react'
import Icon from './Icon'
import { resolveCoverUrl } from '../utils/media'
import { fmtDuration } from '../utils/format'
import type { AudioMeta } from '../types'

const platformLabel: Record<string, string> = {
  bilibili: '哔哩哔哩',
  youtube: 'YouTube',
  douyin: '抖音',
  kuaishou: '快手',
  xiaohongshu: '小红书',
  local: '本地视频',
}

interface VideoBannerProps {
  audioMeta?: AudioMeta
  videoUrl?: string
}

export default function VideoBanner({ audioMeta, videoUrl }: VideoBannerProps) {
  const [coverError, setCoverError] = useState(false)
  if (!audioMeta) return null

  const rawCover = audioMeta.cover_url
  const isLocal = audioMeta.platform === 'local' || (videoUrl || '').startsWith('/uploads')
  const coverUrl = rawCover && !coverError ? resolveCoverUrl(rawCover, isLocal) : ''

  const title = audioMeta.title || '未命名笔记'
  const uploader = audioMeta.raw_info?.uploader || ''
  const platform = platformLabel[audioMeta.platform] || audioMeta.platform || ''
  const originalUrl = videoUrl || audioMeta.raw_info?.webpage_url || ''
  const durationText = fmtDuration(audioMeta.duration)

  return (
    <div className="video-banner">
      {/* 封面框：只放一张完整的大封面，不叠标题、不加模糊底、不挂小缩略图 */}
      <div className="video-banner-cover-box">
        {coverUrl ? (
          <img
            className="video-banner-cover-full"
            src={coverUrl}
            alt={title}
            referrerPolicy="no-referrer"
            onError={() => setCoverError(true)}
          />
        ) : (
          <div className="video-banner-cover-empty">
            <Icon name="movie" size={40} />
          </div>
        )}
      </div>

      {/* 标题与信息放到封面下方，标题完整显示不截断 */}
      <div className="video-banner-title">{title}</div>
      <div className="video-banner-meta">
        {uploader && <span>{uploader}</span>}
        {uploader && platform && <span>·</span>}
        {platform && <span>{platform}</span>}
        {durationText && (uploader || platform) && <span>·</span>}
        {durationText && <span>{durationText}</span>}
        {originalUrl && /^https?:\/\//.test(originalUrl) && (
          <a
            className="video-banner-open"
            href={originalUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="open_in_new" />
            原视频
          </a>
        )}
      </div>
    </div>
  )
}
