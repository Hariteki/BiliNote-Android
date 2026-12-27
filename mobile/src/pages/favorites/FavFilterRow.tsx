import FilterChip from '../../components/FilterChip'
import Icon from '../../components/Icon'

interface FavFilterRowProps {
  filter: 'all' | 'unprocessed'
  onFilterChange: (f: 'all' | 'unprocessed') => void
  loaded: number
  total: number
  unprocessed: number
  hasMore: boolean
  scanning: boolean
  /** 搜索/未处理激活但还没扫完时，右边显示的按钮文案；null 表示不显示按钮 */
  scanAction: string | null
  onScan: () => void
  onCancelScan: () => void
}

/**
 * 筛选行：左边「全部 / 未处理」+ 已加载范围内的数量，右边常驻作用域说明：
 * - 已加载 20/312（还有没拉的）
 * - 共 312 条（已经全部加载完）
 * - 正在搜索 60/312 ✕（可以取消）
 * - 「搜索全部 312 条」/「继续搜索」/「搜索中断 · 继续」按钮
 */
export default function FavFilterRow({
  filter,
  onFilterChange,
  loaded,
  total,
  unprocessed,
  hasMore,
  scanning,
  scanAction,
  onScan,
  onCancelScan,
}: FavFilterRowProps) {
  return (
    <div className="fav-filter-row">
      <div className="chip-row">
        <FilterChip
          label="全部"
          trailing={loaded}
          selected={filter === 'all'}
          onClick={() => onFilterChange('all')}
        />
        <FilterChip
          label="未处理"
          trailing={unprocessed}
          selected={filter === 'unprocessed'}
          onClick={() => onFilterChange('unprocessed')}
        />
      </div>
      {scanning ? (
        <button
          type="button"
          className="fav-scope scanning"
          onClick={onCancelScan}
          aria-label="取消搜索"
        >
          <span className="circular-progress small" aria-hidden="true" />
          <span>
            正在搜索 {loaded}/{total}
          </span>
          <Icon name="close" />
        </button>
      ) : scanAction ? (
        <button type="button" className="fav-scope action" onClick={onScan}>
          {scanAction}
        </button>
      ) : hasMore ? (
        <span className="fav-scope">
          已加载 {loaded}/{total}
        </span>
      ) : (
        <span className="fav-scope">共 {loaded} 条</span>
      )}
    </div>
  )
}
