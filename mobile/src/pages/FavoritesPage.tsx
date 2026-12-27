import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import TopAppBar from '../components/TopAppBar'
import Icon from '../components/Icon'
import EmptyState from '../components/EmptyState'
import FilterChip from '../components/FilterChip'
import BottomSheet from '../components/BottomSheet'
import { useSnackbar } from '../components/Snackbar'
import { errorMessage } from '../api/client'
import type { GenerateNotePayload } from '../api/services'
import {
  applyAndroidPayload,
  getDefaultModelOption,
  stripSecrets,
  useAndroidStore,
} from '../store/androidStore'
import { useTaskStore } from '../store/taskStore'
import { createPendingTask } from '../local/pipeline'
import { useQueueStore } from '../local/queueStore'
import { invoke } from '../local/native'

interface FavFolder {
  id: number
  title: string
  media_count: number
  cover?: string
  intro?: string
  isDefault?: boolean
}

interface FavVideo {
  bvid: string
  title: string
  cover?: string
  duration?: number
  upper?: string
  aid?: number
}

const MAX_BATCH = 50

function formatDuration(sec?: number): string {
  const s = Math.max(0, Math.floor(sec || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${m}:${pad(ss)}`
}

export default function FavoritesPage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const generation = useAndroidStore(s => s.generation)
  const tasks = useTaskStore(s => s.tasks)
  const addPendingTask = useTaskStore(s => s.addPendingTask)

  const [loggedIn, setLoggedIn] = useState(false)
  const [uname, setUname] = useState('')
  const [folders, setFolders] = useState<FavFolder[]>([])
  const [loading, setLoading] = useState(true)
  const [loggingIn, setLoggingIn] = useState(false)
  const [error, setError] = useState('')

  const [activeFolder, setActiveFolder] = useState<FavFolder | null>(null)
  const [videos, setVideos] = useState<FavVideo[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loadingVideos, setLoadingVideos] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [videoError, setVideoError] = useState('')

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'unprocessed'>('all')
  const [adding, setAdding] = useState(false)
  // 搜索框直接换掉顶栏，不额外占一行；批量操作收进底部弹层
  const [searchOpen, setSearchOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  const loadFolders = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await invoke<{
        loggedIn: boolean
        uname?: string
        folders?: FavFolder[]
        error?: string
      }>('biliFavFolders')
      setLoggedIn(!!res?.loggedIn)
      setUname(res?.uname || '')
      setFolders(Array.isArray(res?.folders) ? res!.folders! : [])
      if (res?.error) setError(res.error)
    } catch (err: any) {
      setError(errorMessage(err, '获取收藏夹失败'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadFolders()
  }, [loadFolders])

  const handleLogin = async () => {
    setLoggingIn(true)
    try {
      const res = await invoke<{ loggedIn?: boolean; uname?: string }>('openBiliLogin')
      if (res?.loggedIn) {
        show(`已登录：${res.uname || '哔哩哔哩账号'}`)
        await loadFolders()
      } else {
        show('未登录或登录未完成')
      }
    } catch (err: any) {
      show(errorMessage(err, '登录失败'))
    } finally {
      setLoggingIn(false)
    }
  }

  const loadFolderVideos = useCallback(async (folder: FavFolder, nextPage: number) => {
    if (nextPage === 1) {
      setLoadingVideos(true)
      setVideoError('')
    } else {
      setLoadingMore(true)
    }
    try {
      const res = await invoke<{
        videos: FavVideo[]
        hasMore: boolean
        error?: string
      }>('biliFavVideos', { mediaId: folder.id, page: nextPage })
      if (res?.error) {
        // 加载失败：保留已有的列表和分页进度，方便用户重试
        setVideoError(res.error)
        if (nextPage === 1) {
          setVideos([])
          setHasMore(false)
          setPage(1)
        }
        return
      }
      const list = (res?.videos || []).map(v => ({ ...v }))
      setVideoError('')
      setVideos(prev => (nextPage === 1 ? list : [...prev, ...list]))
      setPage(nextPage)
      setHasMore(!!res?.hasMore)
    } catch (err: any) {
      setVideoError(errorMessage(err, '获取收藏夹内容失败'))
      if (nextPage === 1) {
        setVideos([])
        setHasMore(false)
        setPage(1)
      }
    } finally {
      setLoadingVideos(false)
      setLoadingMore(false)
    }
  }, [])

  const closeFolder = useCallback(() => {
    setActiveFolder(null)
    setVideos([])
    setSelected(new Set())
    setSearchOpen(false)
    setQuery('')
    setFilter('all')
    setMenuOpen(false)
  }, [])

  const openFolder = (folder: FavFolder) => {
    setActiveFolder(folder)
    setVideos([])
    setSelected(new Set())
    setSearchOpen(false)
    setQuery('')
    setFilter('all')
    setMenuOpen(false)
    setVideoError('')
    setHasMore(false)
    void loadFolderVideos(folder, 1)
  }

  // 手机返回键：先关弹层 / 搜索，再回收藏夹列表（由 App 统一处理返回）
  useEffect(() => {
    if (!activeFolder) return
    ;(window as any).__bilinoteOverlayBack = () => {
      if (menuOpen) {
        setMenuOpen(false)
        return true
      }
      if (searchOpen) {
        setSearchOpen(false)
        setQuery('')
        return true
      }
      closeFolder()
      return true
    }
    return () => {
      delete (window as any).__bilinoteOverlayBack
    }
  }, [activeFolder, menuOpen, searchOpen, closeFolder])

  /** 在队列里、正在识别、已完成的都算处理过，别重复加 */
  const processedBvids = useMemo(() => {
    const set = new Set<string>()
    for (const t of tasks) {
      if (t.status === 'FAILED') continue
      const url = String(t.formData?.video_url || '')
      const m = url.match(/BV[0-9A-Za-z]{10}/i)
      if (m) set.add(m[0].toLowerCase())
      const vid = String(t.audioMeta?.video_id || '')
      const m2 = vid.match(/BV[0-9A-Za-z]{10}/i)
      if (m2) set.add(m2[0].toLowerCase())
    }
    return set
  }, [tasks])

  const filteredVideos = useMemo(() => {
    const kw = query.trim().toLowerCase()
    return videos.filter(v => {
      if (filter === 'unprocessed' && processedBvids.has(v.bvid.toLowerCase())) return false
      if (kw && !(v.title || '').toLowerCase().includes(kw)) return false
      return true
    })
  }, [videos, query, filter, processedBvids])

  const toggleSelect = (bvid: string) => {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(bvid)) next.delete(bvid)
      else next.add(bvid)
      return next
    })
  }

  const selectAll = () => {
    setSelected(new Set(filteredVideos.map(v => v.bvid)))
  }
  const invertSelect = () => {
    setSelected(prev => {
      const next = new Set<string>()
      for (const v of filteredVideos) {
        if (!prev.has(v.bvid)) next.add(v.bvid)
      }
      return next
    })
  }
  const clearSelect = () => setSelected(new Set())

  const handleAddToQueue = async () => {
    if (adding) return
    if (selected.size === 0) return
    if (selected.size > MAX_BATCH) {
      show(`一次最多加入 ${MAX_BATCH} 个视频，请减少勾选数量`)
      return
    }
    const dm = getDefaultModelOption()
    if (!dm) {
      show('默认模型不可用，请先到「设置 → AI 模型」重新配置')
      navigate('/settings/models')
      return
    }
    setAdding(true)
    let added = 0
    let skipped = 0
    const queue = useQueueStore.getState()
    for (const v of videos) {
      if (!selected.has(v.bvid)) continue
      if (processedBvids.has(v.bvid.toLowerCase())) {
        skipped++
        continue
      }
      const payload: GenerateNotePayload = {
        video_url: `https://www.bilibili.com/video/${v.bvid}`,
        platform: 'bilibili',
        quality: 'medium',
        model_name: dm.modelName,
        provider_id: dm.providerId,
        format: generation.formats || [],
        style: generation.style || 'minimal',
        extras: '',
        screenshot: false,
        link: false,
        video_understanding: true,
        video_interval: generation.videoInterval || 6,
        grid_size: [generation.gridCols || 2, generation.gridRows || 2],
      }
      try {
        const resolved = applyAndroidPayload(payload)
        const stripped = stripSecrets(resolved)
        const taskId = createPendingTask(stripped)
        addPendingTask(taskId, 'bilibili', {
          ...(stripped as any),
          // 任务还没解析出信息，先用收藏夹里的标题和封面顶上
          _favTitle: v.title,
          _favCover: v.cover || '',
          _favDuration: v.duration || 0,
        })
        queue.addEntry(taskId, stripped)
        added++
      } catch (err: any) {
        show(errorMessage(err, '加入队列失败'))
        break
      }
    }
    setAdding(false)
    if (added > 0) {
      show(`已加入识别队列 ${added} 个${skipped ? `，跳过 ${skipped} 个重复/已处理视频` : ''}`)
      setSelected(new Set())
      navigate('/history?tab=queue')
    } else if (skipped > 0) {
      show(`所选视频都已处理过，已跳过 ${skipped} 个`)
    }
  }

  const renderFolderList = () => (
    <>
      <TopAppBar
        compact
        title="收藏夹"
        subtitle={loggedIn ? `${uname ? `${uname} · ` : ''}共 ${folders.length} 个` : undefined}
      />
      <div className="page-scroll hide-scrollbar">
        {loading ? (
          <div className="note-loading">
            <span className="circular-progress large" />
            <div className="note-loading-desc">正在读取哔哩哔哩收藏夹…</div>
          </div>
        ) : !loggedIn ? (
          error ? (
            <EmptyState
              icon="error"
              error
              title="收藏夹加载失败"
              description={error}
              action={
                <button type="button" className="btn btn-filled" onClick={loadFolders}>
                  <Icon name="refresh" />
                  重试
                </button>
              }
            />
          ) : (
            <EmptyState
              icon="bookmarks"
              title="登录后查看 B 站收藏夹"
              action={
                <button
                  type="button"
                  className="btn btn-filled"
                  disabled={loggingIn}
                  onClick={handleLogin}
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
                    <button type="button" className="btn btn-filled" onClick={loadFolders}>
                      <Icon name="refresh" />
                      重试
                    </button>
                  }
                />
              ) : (
                <EmptyState icon="folder_off" title="没有读取到收藏夹" />
              )
            ) : (
              <div className="fav-list" style={{ paddingTop: 8 }}>
                {folders.map(folder => (
                  <button
                    key={folder.id}
                    type="button"
                    className="fav-row"
                    onClick={() => openFolder(folder)}
                  >
                    <div className="fav-thumb">
                      {folder.cover ? (
                        <img src={folder.cover} alt="" referrerPolicy="no-referrer" />
                      ) : (
                        <Icon name="folder" />
                      )}
                    </div>
                    <div className="fav-info">
                      <div className="fav-title">{folder.title}</div>
                      <div className="fav-meta">
                        <span>{folder.media_count} 个视频</span>
                        {folder.isDefault && <span className="badge secondary">默认</span>}
                        {folder.intro && <span className="fav-upper">· {folder.intro}</span>}
                      </div>
                    </div>
                    <span className="fav-check">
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

  if (!activeFolder) {
    return <div className="page">{renderFolderList()}</div>
  }

  const folder = activeFolder
  const emptyTitle =
    videos.length === 0
      ? '这个收藏夹没有视频'
      : query.trim()
        ? '没有匹配的视频'
        : filter === 'unprocessed'
          ? '没有未处理的视频'
          : '没有匹配的视频'

  return (
    <div className="page fav-page">
      {searchOpen ? (
        <header className="top-app-bar compact">
          <div className="top-app-bar-row">
            <button
              type="button"
              className="icon-btn"
              aria-label="关闭搜索"
              onClick={() => {
                setSearchOpen(false)
                setQuery('')
              }}
            >
              <Icon name="arrow_back" />
            </button>
            <div className="fav-search-input">
              <Icon name="search" />
              <input
                type="search"
                placeholder="筛选视频标题"
                value={query}
                autoFocus
                onChange={e => setQuery(e.target.value)}
                aria-label="筛选收藏夹视频标题"
              />
              {query && (
                <button
                  type="button"
                  className="icon-btn sm"
                  aria-label="清空筛选"
                  onClick={() => setQuery('')}
                >
                  <Icon name="close" />
                </button>
              )}
            </div>
          </div>
        </header>
      ) : (
        <TopAppBar
          compact
          leading="back"
          title={folder.title}
          onBack={closeFolder}
          actions={
            <>
              <FilterChip
                label="未处理"
                selected={filter === 'unprocessed'}
                onClick={() => setFilter(f => (f === 'unprocessed' ? 'all' : 'unprocessed'))}
              />
              <button
                type="button"
                className="icon-btn"
                aria-label="筛选视频标题"
                onClick={() => setSearchOpen(true)}
              >
                <Icon name="search" />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="批量选择"
                onClick={() => setMenuOpen(true)}
              >
                <Icon name="more_vert" />
              </button>
            </>
          }
        />
      )}

      <div
        className="page-scroll hide-scrollbar"
        style={{ paddingBottom: selected.size > 0 ? 88 : 16 }}
      >
        {videoError && videos.length > 0 && (
          <div style={{ padding: '8px 12px 0' }}>
            <div className="banner error">
              <Icon name="error" />
              <div className="banner-body">{videoError}</div>
              <button
                type="button"
                className="btn btn-text btn-sm"
                style={{ flexShrink: 0 }}
                onClick={() => loadFolderVideos(folder, page + 1)}
              >
                重试
              </button>
            </div>
          </div>
        )}
        {loadingVideos ? (
          <div className="note-loading">
            <span className="circular-progress large" />
            <div className="note-loading-desc">正在读取收藏夹内容…</div>
          </div>
        ) : videos.length === 0 && videoError ? (
          <EmptyState
            icon="error"
            error
            title="收藏夹加载失败"
            description={videoError}
            action={
              <button
                type="button"
                className="btn btn-filled"
                onClick={() => loadFolderVideos(folder, 1)}
              >
                <Icon name="refresh" />
                重试
              </button>
            }
          />
        ) : filteredVideos.length === 0 ? (
          <EmptyState icon="video_library" title={emptyTitle} />
        ) : (
          <div className="fav-list">
            {filteredVideos.map(v => {
              const isSel = selected.has(v.bvid)
              const processed = processedBvids.has(v.bvid.toLowerCase())
              return (
                <button
                  key={v.bvid}
                  type="button"
                  className={`fav-row${isSel ? ' selected' : ''}`}
                  onClick={() => toggleSelect(v.bvid)}
                >
                  <div className="fav-thumb">
                    {v.cover ? (
                      <img src={v.cover} alt="" referrerPolicy="no-referrer" />
                    ) : (
                      <Icon name="movie" />
                    )}
                  </div>
                  <div className="fav-info">
                    <div className="fav-title">{v.title}</div>
                    <div className="fav-meta">
                      <span>{formatDuration(v.duration)}</span>
                      {v.upper && <span className="fav-upper">· {v.upper}</span>}
                      {processed && <span className="badge tertiary">已处理</span>}
                    </div>
                  </div>
                  <span className="fav-check">
                    <Icon name={isSel ? 'check_box' : 'check_box_outline_blank'} filled={isSel} />
                  </span>
                </button>
              )
            })}
          </div>
        )}
        {hasMore && (
          <div style={{ padding: '8px 12px 16px', textAlign: 'center' }}>
            <button
              type="button"
              className="btn btn-tonal btn-sm"
              disabled={loadingMore}
              onClick={() => loadFolderVideos(folder, page + 1)}
            >
              {loadingMore ? <span className="circular-progress small" /> : <Icon name="expand_more" />}
              {loadingMore
                ? '加载中…'
                : `加载更多（${videos.length}${folder.media_count ? `/${folder.media_count}` : ''}）`}
            </button>
          </div>
        )}
      </div>

      {selected.size > 0 && (
        <button type="button" className="fav-fab" disabled={adding} onClick={handleAddToQueue}>
          {adding ? (
            <span className="circular-progress small on-primary" />
          ) : (
            <Icon name="playlist_add" filled />
          )}
          <span>{adding ? '正在加入…' : `加入识别队列 ${selected.size}`}</span>
        </button>
      )}

      <BottomSheet open={menuOpen} title="批量选择" onClose={() => setMenuOpen(false)}>
        <button
          type="button"
          className="sheet-option"
          disabled={filteredVideos.length === 0}
          onClick={() => {
            selectAll()
            setMenuOpen(false)
          }}
        >
          <Icon name="select_all" />
          <span>全选（当前 {filteredVideos.length} 个）</span>
        </button>
        <button
          type="button"
          className="sheet-option"
          disabled={filteredVideos.length === 0}
          onClick={() => {
            invertSelect()
            setMenuOpen(false)
          }}
        >
          <Icon name="swap_horiz" />
          <span>反选</span>
        </button>
        <button
          type="button"
          className="sheet-option"
          disabled={selected.size === 0}
          onClick={() => {
            clearSelect()
            setMenuOpen(false)
          }}
        >
          <Icon name="deselect" />
          <span>清空选择</span>
        </button>
      </BottomSheet>
    </div>
  )
}
