interface FavSkeletonProps {
  rows?: number
}

/** 收藏夹加载中的骨架屏：缩略图 + 两行文字块，比转圈更稳不乱跳 */
export default function FavSkeleton({ rows = 6 }: FavSkeletonProps) {
  return (
    <div
      className="fav-list fav-skeleton"
      role="status"
      aria-busy="true"
      aria-label="正在加载收藏夹内容"
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="fav-row fav-skel-row" aria-hidden="true">
          <div className="fav-thumb fav-skel-thumb" />
          <div className="fav-info">
            <div className="fav-skel-line" style={{ width: '78%' }} />
            <div className="fav-skel-line sm" style={{ width: `${38 + ((i * 17) % 30)}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}
