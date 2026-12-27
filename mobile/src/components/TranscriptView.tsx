import { useState } from 'react'
import Icon from './Icon'
import type { Transcript } from '../types'

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

export default function TranscriptView({
  transcript,
  noAudio,
}: {
  transcript?: Transcript
  noAudio?: boolean
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const segments = transcript?.segments || []

  if (!segments.length) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon">
          <Icon name={noAudio ? 'volume_off' : 'subtitles_off'} />
        </div>
        <div className="empty-state-title">{noAudio ? '该视频没有声音' : '暂无转写内容'}</div>
        {noAudio && <div className="empty-state-desc">笔记已根据画面识别生成</div>}
      </div>
    )
  }

  const total = segments[segments.length - 1]?.end || 0

  return (
    <div>
      <div className="transcript-header">
        <span>共 {segments.length} 条片段</span>
        <span>总时长 {formatTime(total)}</span>
      </div>
      <div className="transcript-list">
        {segments.map((segment, index) => (
          <button
            key={index}
            type="button"
            className={`transcript-seg${activeIndex === index ? ' active' : ''}`}
            onClick={() => setActiveIndex(index === activeIndex ? null : index)}
          >
            <span className="transcript-time">{formatTime(segment.start)}</span>
            <span className="transcript-text">
              {segment.speaker && (
                <span className="badge secondary" style={{ marginRight: 6 }}>
                  {segment.speaker}
                </span>
              )}
              {segment.text}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
