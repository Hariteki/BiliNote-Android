import { memo, useState } from 'react'
import Icon from '../../components/Icon'
import StatusPill from '../../components/StatusPill'
import { fmtDuration } from '../../utils/format'
import type { FavVideo, ProcessedState } from './types'

interface FavVideoRowProps {
  video: FavVideo
  processed?: ProcessedState
  selected: boolean
  /** 达到 50 上限后，没被选中的可选项点不动（aria-disabled） */
  disabled?: boolean
  onToggle: (video: FavVideo) => void
}

/**
 * 收藏夹里的一个视频：
 * - 缩略图干干净净，不叠任何角标（封面 / 占位图标而已）；时长写在下面 meta 行右侧
 * - 状态胶囊永远贴在 meta 行最左边同一位置，UP 主名字放中间（长了就省略号），不影响别人
 * - 可选项右侧是空心勾选圈，选中变实心 + 浅紫底 + 左侧主色竖条
 * - 行本身是 checkbox 语义，读屏能念出「已勾选 / 未勾选 / 不可用」
 */
function FavVideoRow({ video, processed, selected, disabled, onToggle }: FavVideoRowProps) {
  const [coverError, setCoverError] = useState(false)
  const selectable = !processed || processed === 'failed'
  const showCover = !!video.cover && !coverError
  const duration = fmtDuration(video.duration)
  const ariaDisabled = !selectable || (!selected && !!disabled)

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-disabled={ariaDisabled || undefined}
      className={`fav-row${selected ? ' selected' : ''}`}
      data-bvid={video.bvid}
      onClick={() => onToggle(video)}
    >
      <div className="fav-thumb">
        {showCover ? (
          <img
            src={video.cover}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setCoverError(true)}
          />
        ) : (
          <Icon name="movie" filled />
        )}
      </div>
      <div className="fav-info">
        <div className="fav-title">{video.title}</div>
        <div className="fav-meta">
          {processed === 'done' && <StatusPill status="SUCCESS" label="已处理" />}
          {processed === 'running' && <StatusPill status="TRANSCRIBING" label="识别中" />}
          {processed === 'queued' && <StatusPill status="PENDING" label="排队中" />}
          {processed === 'failed' && <StatusPill status="FAILED" label="上次失败" />}
          <span className="fav-upper">{video.upper || ''}</span>
          {duration && <span className="fav-dur">{duration}</span>}
        </div>
      </div>
      {selectable && (
        <span className={`fav-check${selected ? ' checked' : ''}`} aria-hidden="true">
          {selected && <Icon name="check" />}
        </span>
      )}
    </button>
  )
}

export default memo(FavVideoRow)
