import Icon from '../../components/Icon'

interface FavSelectionBarProps {
  count: number
  max: number
  /** 刚碰到 50 上限：计数闪红 + 冒一句提示 */
  flashLimit: boolean
  adding: boolean
  canSelectAll: boolean
  onSelectAll: () => void
  onClear: () => void
  onAdd: () => void
}

/** 选中视频后从底部升起的操作条：已选 N/50 · 全选 · 清空 · 加入识别队列 */
export default function FavSelectionBar({
  count,
  max,
  flashLimit,
  adding,
  canSelectAll,
  onSelectAll,
  onClear,
  onAdd,
}: FavSelectionBarProps) {
  return (
    <div className="fav-bottom-bar">
      {flashLimit && (
        <div className="fav-limit-tip" aria-hidden="true">
          已达上限 {max} · 先取消一些
        </div>
      )}
      <div className="fav-bar-info">
        <span className={`fav-count${flashLimit ? ' flash' : ''}`}>
          已选 <b>{count}</b>/{max}
        </span>
      </div>
      <div className="fav-bar-actions">
        <button
          type="button"
          className="btn btn-text btn-sm fav-bar-btn"
          disabled={!canSelectAll || count >= max}
          onClick={onSelectAll}
        >
          {count >= max ? '已满' : '全选'}
        </button>
        <button
          type="button"
          className="btn btn-text btn-sm fav-bar-btn"
          disabled={adding}
          onClick={onClear}
        >
          清空
        </button>
        <button
          type="button"
          className="btn btn-filled btn-sm fav-add-btn"
          disabled={adding || count === 0}
          onClick={onAdd}
        >
          {adding ? (
            <span className="circular-progress small on-primary" />
          ) : (
            <Icon name="playlist_add" filled />
          )}
          {adding ? '正在加入…' : `加入识别队列 ${count}`}
        </button>
      </div>
    </div>
  )
}
