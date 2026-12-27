import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import EmptyState from '../../components/EmptyState'
import FavSkeleton from './FavSkeleton'
import type { FavFolder } from './types'

interface FavFolderListProps {
  loggedIn: boolean
  uname: string
  folders: FavFolder[]
  loading: boolean
  refreshing: boolean
  error: string
  loggingIn: boolean
  onLogin: () => void
  onRetry: () => void
  onRefresh: () => void
  onOpenFolder: (folder: FavFolder) => void
}

/** 收藏夹目录页：一个带圆角的大容器，每行 96×54 封面 + 标题 + 视频数 */
export default function FavFolderList({
  loggedIn,
  uname,
  folders,
  loading,
  refreshing,
  error,
  loggingIn,
  onLogin,
  onRetry,
  onRefresh,
  onOpenFolder,
}: FavFolderListProps) {
  return (
    <>
      <TopAppBar
        title="收藏夹"
        subtitle={loggedIn ? `${uname ? `${uname} · ` : ''}共 ${folders.length} 个` : undefined}
        actions={
          loggedIn && !loading ? (
            <button
              type="button"
              className="icon-btn"
              aria-label="刷新收藏夹"
              disabled={refreshing}
              onClick={onRefresh}
            >
              {refreshing ? <span className="circular-progress small" /> : <Icon name="refresh" />}
            </button>
          ) : undefined
        }
      />
      <div className="page-scroll hide-scrollbar">
        {loading ? (
          <FavSkeleton rows={5} />
        ) : !loggedIn ? (
          error ? (
            <EmptyState
              icon="error"
              error
              title="收藏夹加载失败"
              description={error}
              action={
                <div className="fav-empty-actions">
                  <button
                    type="button"
                    className="btn btn-filled"
                    disabled={loggingIn}
                    onClick={onLogin}
                  >
                    {loggingIn ? (
                      <span className="circular-progress small on-primary" />
                    ) : (
                      <Icon name="login" />
                    )}
                    {loggingIn ? '等待登录…' : '重新登录'}
                  </button>
                  <button type="button" className="btn btn-outlined" onClick={onRetry}>
                    <Icon name="refresh" />
                    重试
                  </button>
                </div>
              }
            />
          ) : (
            <EmptyState
              icon="bookmarks"
              title="登录后查看 B 站收藏夹"
              description="登录后自动读取你的收藏夹"
              action={
                <button
                  type="button"
                  className="btn btn-filled"
                  disabled={loggingIn}
                  onClick={onLogin}
                >
                  {loggingIn ? (
                    <span className="circular-progress small on-primary" />
                  ) : (
                    <Icon name="login" />
                  )}
                  {loggingIn ? '等待登录…' : '登录哔哩哔哩'}
                </button>
              }
            />
          )
        ) : (
          <>
            {error && folders.length > 0 && (
              <div style={{ padding: '8px 12px 0' }}>
                <div className="banner error">
                  <Icon name="error" />
                  <div className="banner-body">{error}</div>
                  <button
                    type="button"
                    className="btn btn-text btn-sm"
                    style={{ flexShrink: 0 }}
                    onClick={onRetry}
                  >
                    重试
                  </button>
                </div>
              </div>
            )}
            {folders.length === 0 ? (
              error ? (
                <EmptyState
                  icon="error"
                  error
                  title="收藏夹加载失败"
                  description={error}
                  action={
                    <button type="button" className="btn btn-filled" onClick={onRetry}>
                      <Icon name="refresh" />
                      重试
                    </button>
                  }
                />
              ) : (
                <EmptyState
                  icon="folder_off"
                  title="还没有收藏夹"
                  description="在 B 站收藏几个视频，这里就会出现啦"
                  action={
                    <button type="button" className="btn btn-tonal" onClick={onRefresh}>
                      <Icon name="refresh" />
                      刷新看看
                    </button>
                  }
                />
              )
            ) : (
              <div className="fav-list fav-folder-list">
                {folders.map(folder => (
                  <button
                    key={folder.id}
                    type="button"
                    className="fav-row fav-folder-row"
                    onClick={() => onOpenFolder(folder)}
                  >
                    <div className="fav-thumb">
                      {folder.cover ? (
                        <img
                          src={folder.cover}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <Icon name="folder" filled />
                      )}
                    </div>
                    <div className="fav-info">
                      <div className="fav-title">{folder.title}</div>
                      <div className="fav-meta">
                        <span className="spec-chip">
                          <Icon name="video_library" />
                          {folder.media_count} 个视频
                        </span>
                        {folder.isDefault && <span className="badge secondary">默认</span>}
                        {folder.intro && <span className="fav-upper">{folder.intro}</span>}
                      </div>
                    </div>
                    <span className="fav-check fav-chevron" aria-hidden="true">
                      <Icon name="chevron_right" />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </>
  )
}
