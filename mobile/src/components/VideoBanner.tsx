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
      {coverUrl && (
        <img
          className="video-banner-bg"
          src={coverUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setCoverError(true)}
        />
      )}
      <div className="video-banner-shade" />
      <div className="video-banner-content">
        {coverUrl && (
          <img
            className="video-banner-cover"
            src={coverUrl}
            alt={title}
            referrerPolicy="no-referrer"
            onError={() => setCoverError(true)}
          />
        )}
        <div className="video-banner-text">
          <div className="video-banner-title">{title}</div>
          <div className="video-banner-meta">
            {uploader && <span>{uploader}</span>}
            {uploader && platform && <span>·</span>}
            {platform && <span>{platform}</span>}
            {durationText && (uploader || platform) && <span>·</span>}
            {durationText && <span>{durationText}</span>}
          </div>
        </div>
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
