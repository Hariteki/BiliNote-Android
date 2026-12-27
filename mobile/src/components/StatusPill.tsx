import Icon from './Icon'
import type { TaskStatus } from '../types'

type Tone = 'success' | 'error' | 'warning' | 'info' | 'neutral'

interface StatusPillProps {
  status: TaskStatus
  paused?: boolean
  /** 覆盖默认文案，比如队列页显示「等待开始」 */
  label?: string
}

/** 进行中的几个阶段，各自一个短词，比「识别中」更直观 */
const PHASE_TEXT: Partial<Record<TaskStatus, string>> = {
  PARSING: '解析中',
  DOWNLOADING: '下载中',
  TRANSCRIBING: '转写中',
  SUMMARIZING: '生成中',
  SAVING: '保存中',
}

/**
 * 任务状态胶囊：彩色图标 + 文字，扫一眼就能分清 完成 / 失败 / 进行 / 暂停 / 等待。
 * 图标形状和文字同时保留，不靠颜色单通道也能认出来。
 */
export default function StatusPill({ status, paused = false, label }: StatusPillProps) {
  let tone: Tone = 'neutral'
  let icon = ''
  let spinning = false
  let text = label || ''

  if (status === 'SUCCESS') {
    tone = 'success'
    icon = 'check_circle'
    text = label || '已完成'
  } else if (status === 'FAILED') {
    tone = 'error'
    icon = 'error'
    text = label || '失败'
  } else if (paused) {
    tone = 'warning'
    icon = 'pause_circle'
    text = label || '已暂停'
  } else if (status === 'PENDING') {
    tone = 'neutral'
    icon = 'schedule'
    text = label || '等待中'
  } else {
    tone = 'info'
    spinning = true
    text = label || PHASE_TEXT[status] || '识别中'
  }

  return (
    <span className={`status-pill tone-${tone}`}>
      {spinning ? (
        <span className="circular-progress small" aria-hidden="true" />
      ) : (
        <Icon name={icon} filled className="status-pill-icon" />
      )}
      <span>{text}</span>
    </span>
  )
}
