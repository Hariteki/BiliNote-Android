import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import PinyinMatch from 'pinyin-match'
import Icon from '../../components/Icon'
import EmptyState from '../../components/EmptyState'
import TopAppBar from '../../components/TopAppBar'
import { useSnackbar } from '../../components/Snackbar'
import { errorMessage } from '../../api/client'
import type { GenerateNotePayload } from '../../api/services'
import {
  applyAndroidPayload,
  getDefaultModelOption,
  stripSecrets,
  useAndroidStore,
} from '../../store/androidStore'
import { useTaskStore } from '../../store/taskStore'
import { createPendingTasks } from '../../local/pipeline'
import { useQueueStore } from '../../local/queueStore'
import { invoke } from '../../local/native'
import FavFolderList from './FavFolderList'
import FavFilterRow from './FavFilterRow'
import FavSelectionBar from './FavSelectionBar'
import FavSkeleton from './FavSkeleton'
import FavVideoRow from './FavVideoRow'
import { useFavVideos } from './useFavVideos'
import { isProcessedState, useProcessedVideos } from './useProcessedVideos'
import { MAX_BATCH, SCAN_AUTO_LIMIT, type FavFolder, type FavVideo } from './types'

const SESSION_KEY = 'bilinote-fav-session'
const SESSION_TTL = 10 * 60 * 1000

interface FavSession {
  folderId: number
  scrollTop: number
  ts: number
}

function readSession(): FavSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as FavSession
    if (!s || typeof s.folderId !== 'number') return null
    if (Date.now() - (s.ts || 0) > SESSION_TTL) {
      sessionStorage.removeItem(SESSION_KEY)
      return null
    }
    return s
  } catch {
    return null
  }
}

function writeSession(s: FavSession | null) {
  try {
    if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s))
    else sessionStorage.removeItem(SESSION_KEY)
  } catch {
    /* 存不了就算了 */
  }
}

/**
 * 收藏夹页：
 * - 目录页（文件夹列表） ↔ 详情页（文件夹内视频），同一个路由原地切换
 * - 详情页点行即勾选（已处理不可选、满 50 即时拦），底部出选择条
 * - 搜索 /「未处理」激活时：小收藏夹自动把剩余页扫完，大收藏夹给「搜索全部」按钮
 */
export default function FavoritesPage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const generation = useAndroidStore(s => s.generation)
  const addPendingTasks = useTaskStore(s => s.addPendingTasks)
  const processedMap = useProcessedVideos()
  const {
    state,
    open: favOpen,
    close: favClose,
    refresh: favRefresh,
    loadMore,
    startScan,
    cancelScan,
  } = useFavVideos()
  const folder = state.folder

  /* ---------------- 目录页状态 ---------------- */
  const [loggedIn, setLoggedIn] = useState(false)
  const [uname, setUname] = useState('')
  const [folders, setFolders] = useState<FavFolder[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loggingIn, setLoggingIn] = useState(false)
  const [error, setError] = useState('')

  /* ---------------- 详情页状态 ---------------- */
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'unprocessed'>('all')
  const [searchOpen, setSearchOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [limitFlash, setLimitFlash] = useState(false)
  const [autoScanStarted, setAutoScanStarted] = useState(false)
  const [liveMsg, setLiveMsg] = useState('')

  const addingRef = useRef(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const lastScrollRef = useRef(0)
  const pendingScrollRef = useRef<number | null>(null)
  const lastSessionSaveRef = useRef(0)
  const sessionRestoreDoneRef = useRef(false)
  const initialSessionRef = useRef<FavSession | null | undefined>(undefined)
  if (initialSessionRef.current === undefined) initialSessionRef.current = readSession()
  const limitTimerRef = useRef<number | null>(null)
  const folderRef = useRef<FavFolder | null>(null)
  folderRef.current = folder

  /* ---------------- 目录数据 ---------------- */

  const loadFolders = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true)
    else setLoading(true)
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
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadFolders()
  }, [loadFolders])

  const handleLogin = useCallback(async () => {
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
  }, [loadFolders, show])

  /* ---------------- 派生数据 ---------------- */

  const isSelectable = useCallback(
    (bvid: string) => !isProcessedState(processedMap.get(bvid.toLowerCase())),
    [processedMap],
  )

  const loadedSet = useMemo(() => new Set(state.videos.map(v => v.bvid)), [state.videos])

  const effectiveSelected = useMemo(() => {
    const out = new Set<string>()
    for (const b of selected) {
      if (loadedSet.has(b) && isSelectable(b)) out.add(b)
    }
    return out
  }, [selected, loadedSet, isSelectable])

  // 任务状态变了（选完之后那边刚好跑起来了）：把已选里失效的剪掉
  useEffect(() => {
    setSelected(prev => {
      let changed = false
      const next = new Set<string>()
      for (const b of prev) {
        if (!isSelectable(b)) {
          changed = true
          continue
        }
        next.add(b)
      }
      return changed ? next : prev
    })
  }, [isSelectable])

  const keyword = query.trim().toLowerCase()
  const searching = keyword !== '' || filter === 'unprocessed'

  const filteredVideos = useMemo(() => {
    return state.videos.filter(v => {
      if (filter === 'unprocessed' && !isSelectable(v.bvid)) return false
      if (!keyword) return true
      const title = v.title || ''
      if (title.toLowerCase().includes(keyword)) return true
      try {
        return !!PinyinMatch.match(title, keyword)
      } catch {
        return false
      }
    })
  }, [state.videos, keyword, filter, isSelectable])

  const unprocessedCount = useMemo(
    () => state.videos.reduce((n, v) => n + (isSelectable(v.bvid) ? 1 : 0), 0),
    [state.videos, isSelectable],
  )

  const filteredSet = useMemo(() => new Set(filteredVideos.map(v => v.bvid)), [filteredVideos])
  const outOfViewCount = useMemo(() => {
    let n = 0
    for (const b of effectiveSelected) {
      if (!filteredSet.has(b)) n++
    }
    return n
  }, [effectiveSelected, filteredSet])

  /* ---------------- 给稳定回调用的镜像 ref ---------------- */
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const filteredRef = useRef(filteredVideos)
  filteredRef.current = filteredVideos
  const videosRef = useRef(state.videos)
  videosRef.current = state.videos
  const processedRef = useRef(processedMap)
  processedRef.current = processedMap
  const effectiveRef = useRef(effectiveSelected)
  effectiveRef.current = effectiveSelected

  /* ---------------- 打开 / 关闭文件夹 ---------------- */

  const openFolder = useCallback(
    (folderToOpen: FavFolder, restoreScroll?: number) => {
      setSelected(new Set())
      setQuery('')
      setFilter('all')
      setSearchOpen(false)
      setLimitFlash(false)
      setAutoScanStarted(false)
      pendingScrollRef.current = null
      lastScrollRef.current = 0
      const mode = favOpen(folderToOpen)
      if (mode === 'cached' && typeof restoreScroll === 'number') {
        pendingScrollRef.current = restoreScroll
      }
    },
    [favOpen],
  )

  const closeFolder = useCallback(() => {
    favClose()
    setSelected(new Set())
    setQuery('')
    setFilter('all')
    setSearchOpen(false)
    setLimitFlash(false)
    setAutoScanStarted(false)
    pendingScrollRef.current = null
    lastScrollRef.current = 0
    writeSession(null)
  }, [favClose])

  const handleRefreshFolder = useCallback(() => {
    if (addingRef.current) return
    setSelected(new Set())
    setLimitFlash(false)
    setAutoScanStarted(false)
    pendingScrollRef.current = null
    lastScrollRef.current = 0
    favRefresh()
  }, [favRefresh])

  // 回来后自动回到上次看的文件夹和位置（只恢复文件夹 + 滚动位置，不恢复搜索词和筛选）
  useEffect(() => {
    if (sessionRestoreDoneRef.current) return
    if (loading || !loggedIn) return
    sessionRestoreDoneRef.current = true
    const s = initialSessionRef.current
    initialSessionRef.current = null
    if (!s) return
    const f = folders.find(x => x.id === s.folderId)
    if (f) openFolder(f, s.scrollTop)
  }, [loading, loggedIn, folders, openFolder])

  // 列表就绪后把滚动位置放回去
  useEffect(() => {
    if (state.status !== 'ready' || pendingScrollRef.current == null) return
    const top = pendingScrollRef.current
    pendingScrollRef.current = null
    const raf = requestAnimationFrame(() => {
      const el = scrollRef.current
      if (el) {
        el.scrollTop = top
        lastScrollRef.current = el.scrollTop
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [state.status, state.folder])

  // 离开页面（比如去队列页）时把当前文件夹和滚动位置记下来
  useEffect(() => {
    return () => {
      const f = folderRef.current
      if (f) {
        writeSession({ folderId: f.id, scrollTop: lastScrollRef.current, ts: Date.now() })
      }
    }
  }, [])

  /* ---------------- 选择 ---------------- */

  const flashLimit = useCallback(() => {
    setLimitFlash(true)
    setLiveMsg(`已达上限 ${MAX_BATCH}，先取消一些`)
    if (limitTimerRef.current) window.clearTimeout(limitTimerRef.current)
    limitTimerRef.current = window.setTimeout(() => setLimitFlash(false), 1600)
  }, [])

  useEffect(
    () => () => {
      if (limitTimerRef.current) window.clearTimeout(limitTimerRef.current)
    },
    [],
  )

  const toggleSelect = useCallback(
    (v: FavVideo) => {
      if (addingRef.current) return
      const st = processedRef.current.get(v.bvid.toLowerCase())
      if (isProcessedState(st)) {
        show(
          st === 'done'
            ? '该视频已处理过，无需重复加入'
            : st === 'running'
              ? '该视频正在识别中'
              : '该视频已在识别队列里',
        )
        return
      }
      const cur = effectiveRef.current
      if (cur.has(v.bvid)) {
        setSelected(prev => {
          const next = new Set(prev)
          next.delete(v.bvid)
          return next
        })
        return
      }
      if (cur.size >= MAX_BATCH) {
        flashLimit()
        return
      }
      setSelected(prev => {
        const next = new Set(prev)
        next.add(v.bvid)
        return next
      })
    },
    [show, flashLimit],
  )

  const handleSelectAll = useCallback(() => {
    if (addingRef.current) return
    const cur = effectiveRef.current
    if (cur.size >= MAX_BATCH) {
      flashLimit()
      return
    }
    const snapshot = new Set(selectedRef.current)
    const next = new Set(selectedRef.current)
    let added = 0
    for (const v of filteredRef.current) {
      if (cur.size + added >= MAX_BATCH) break
      if (next.has(v.bvid)) continue
      if (isProcessedState(processedRef.current.get(v.bvid.toLowerCase()))) continue
      next.add(v.bvid)
      added++
    }
    if (added === 0) return
    setSelected(next)
    const total = cur.size + added
    show(total >= MAX_BATCH ? `已选满 ${MAX_BATCH} 个` : `已全选 ${total} 个`, {
      actionLabel: '撤销',
      onAction: () => setSelected(snapshot),
    })
  }, [flashLimit, show])

  const handleClearSelection = useCallback(() => {
    if (addingRef.current) return
    const snapshot = new Set(selectedRef.current)
    if (snapshot.size === 0) return
    setSelected(new Set())
    show('已取消选择', { actionLabel: '撤销', onAction: () => setSelected(snapshot) })
  }, [show])

  /* ---------------- 加入识别队列 ---------------- */

  const handleAddToQueue = useCallback(async () => {
    if (addingRef.current) return
    const ids = Array.from(effectiveRef.current)
    if (ids.length === 0) return
    const dm = getDefaultModelOption()
    if (!dm) {
      show('默认模型不可用，请先到「设置 → AI 模型」重新配置')
      navigate('/settings/models')
      return
    }
    const byBvid = new Map(videosRef.current.map(v => [v.bvid, v]))
    const list = ids.map(id => byBvid.get(id)).filter((v): v is FavVideo => !!v)
    if (list.length === 0) return
    addingRef.current = true
    setAdding(true)
    try {
      const strippedList = list.map(v => {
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
        return stripSecrets(applyAndroidPayload(payload)) as any
      })
      const taskIds = createPendingTasks(strippedList as GenerateNotePayload[])
      addPendingTasks(
        taskIds.map((taskId, i) => ({
          taskId,
          platform: 'bilibili',
          formData: {
            ...(strippedList[i] as any),
            // 任务还没解析出信息，先用收藏夹里的标题、封面和时长顶上
            _favTitle: list[i].title,
            _favCover: list[i].cover || '',
            _favDuration: list[i].duration || 0,
          },
        })),
      )
      useQueueStore
        .getState()
        .addEntries(taskIds.map((taskId, i) => ({ taskId, payload: strippedList[i] })))
      show(`已加入识别队列 ${taskIds.length} 个`)
      setSelected(new Set())
      navigate('/history?tab=queue')
    } catch (err: any) {
      show(errorMessage(err, '加入队列失败'))
    } finally {
      addingRef.current = false
      setAdding(false)
    }
  }, [addPendingTasks, generation, navigate, show])

  /* ---------------- 返回键：搜索 → 选择 → 退出文件夹 ---------------- */

  useEffect(() => {
    if (!folder) return
    ;(window as any).__bilinoteOverlayBack = () => {
      if (searchOpen) {
        setSearchOpen(false)
        setQuery('')
        return true
      }
      if (effectiveRef.current.size > 0 || selectedRef.current.size > 0) {
        handleClearSelection()
        return true
      }
      closeFolder()
      return true
    }
    return () => {
      delete (window as any).__bilinoteOverlayBack
    }
  }, [folder, searchOpen, handleClearSelection, closeFolder])

  /* ---------------- 读屏播报（节点常驻，空的时候也在） ---------------- */

  const barVisible = effectiveSelected.size > 0

  useEffect(() => {
    if (!folder) {
      setLiveMsg('')
      return
    }
    const n = effectiveSelected.size
    const rest = Math.max(0, MAX_BATCH - n)
    let msg = n >= MAX_BATCH ? '已选满 50 项，先取消一些再选' : `已选 ${n} 项，还可选 ${rest}`
    if (outOfViewCount > 0) msg += `，其中 ${outOfViewCount} 项不在当前列表`
    setLiveMsg(msg)
  }, [folder, effectiveSelected.size, outOfViewCount])

  // 选择条出现时把 Snackbar 抬高，别压住操作条 / 底部 dock 里被挡住
  useEffect(() => {
    if (!barVisible) return
    const root = document.documentElement
    const prev = root.style.getPropertyValue('--snackbar-offset')
    root.style.setProperty('--snackbar-offset', '168px')
    return () => {
      root.style.setProperty('--snackbar-offset', prev || '96px')
    }
  }, [barVisible])

  // 选择条消失后把焦点还给返回按钮（键盘 / 读屏用户不丢位置）
  const prevBarRef = useRef(false)
  useEffect(() => {
    if (prevBarRef.current && !barVisible && folder) {
      const active = document.activeElement
      const inBar = active instanceof Element && !!active.closest('.fav-bottom-bar')
      if (!active || active === document.body || inBar) {
        document
          .querySelector<HTMLButtonElement>('.fav-page .top-app-bar button[aria-label="返回"]')
          ?.focus()
      }
    }
    prevBarRef.current = barVisible
  }, [barVisible, folder])

  /* ---------------- 滚动：记位置 + 触底自动翻页 ---------------- */

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el || !folder) return
    lastScrollRef.current = el.scrollTop
    const now = Date.now()
    if (now - lastSessionSaveRef.current > 400) {
      lastSessionSaveRef.current = now
      writeSession({ folderId: folder.id, scrollTop: el.scrollTop, ts: now })
    }
    if (searching) return
    if (
      state.status === 'ready' &&
      state.hasMore &&
      state.moreState === 'idle' &&
      !state.scanActive
    ) {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 600) loadMore()
    }
  }

  // 列表太短没出滚动条时，也自动补一页
  useEffect(() => {
    if (searching || !folder) return
    if (
      state.status !== 'ready' ||
      !state.hasMore ||
      state.scanActive ||
      state.moreState !== 'idle'
    ) {
      return
    }
    const el = scrollRef.current
    if (el && el.scrollHeight <= el.clientHeight + 40) loadMore()
  }, [
    folder,
    searching,
    state.status,
    state.hasMore,
    state.scanActive,
    state.moreState,
    state.videos.length,
    filteredVideos.length,
    loadMore,
  ])

  /* ---------------- 搜索 / 未处理的「扫全部」 ---------------- */

  const loadedCount = state.videos.length
  const mediaCount = folder?.media_count || 0
  const totalShown = Math.max(mediaCount, loadedCount)
  const canAutoScan = mediaCount > 0 && mediaCount <= SCAN_AUTO_LIMIT

  useEffect(() => {
    if (!searching) {
      if (autoScanStarted) setAutoScanStarted(false)
      return
    }
    if (!folder) return
    if (state.status !== 'ready' || !state.hasMore || state.scanActive || state.scanError) return
    if (state.moreState !== 'idle') return
    if (!canAutoScan || autoScanStarted) return
    setAutoScanStarted(true)
    void startScan()
  }, [
    searching,
    folder,
    state.status,
    state.hasMore,
    state.scanActive,
    state.scanError,
    state.moreState,
    canAutoScan,
    autoScanStarted,
    startScan,
  ])

  let scanAction: string | null = null
  if (folder && searching && state.status === 'ready' && state.hasMore && !state.scanActive) {
    if (state.scanError) scanAction = '搜索中断 · 继续'
    else if (!(canAutoScan && !autoScanStarted && state.moreState === 'idle')) {
      scanAction = canAutoScan ? '继续搜索' : `搜索全部 ${totalShown} 条`
    }
  }

  const handleScanClick = useCallback(() => {
    setAutoScanStarted(true)
    void startScan()
  }, [startScan])

  /* ---------------- 目录页 ---------------- */

  if (!folder) {
    return (
      <div className="page">
        <FavFolderList
          loggedIn={loggedIn}
          uname={uname}
          folders={folders}
          loading={loading}
          refreshing={refreshing}
          error={error}
          loggingIn={loggingIn}
          onLogin={handleLogin}
          onRetry={() => void loadFolders()}
          onRefresh={() => void loadFolders(true)}
          onOpenFolder={f => openFolder(f)}
        />
      </div>
    )
  }

  /* ---------------- 详情页 ---------------- */

  const limitReached = effectiveSelected.size >= MAX_BATCH

  const renderEmpty = () => {
    const isQuery = keyword !== ''
    if (searching) {
      if (state.scanActive) {
        return (
          <EmptyState
            icon="manage_search"
            title="正在搜索全部收藏…"
            description={`已扫描 ${loadedCount}/${totalShown} 条`}
            action={
              <button type="button" className="btn btn-outlined" onClick={cancelScan}>
                <Icon name="close" />
                取消搜索
              </button>
            }
          />
        )
      }
      if (state.hasMore) {
        return (
          <EmptyState
            icon="manage_search"
            title={isQuery ? '已加载的内容里没有匹配' : '已加载的内容里暂无未处理'}
            description={`已加载 ${loadedCount}/${totalShown} 条，还有 ${Math.max(0, totalShown - loadedCount)} 条没看过`}
            action={
              <button type="button" className="btn btn-filled" onClick={handleScanClick}>
                <Icon name={state.scanError ? 'refresh' : 'search'} />
                {state.scanError
                  ? '搜索中断 · 继续'
                  : canAutoScan
                    ? '继续搜索'
                    : `搜索全部 ${totalShown} 条`}
              </button>
            }
          />
        )
      }
      return (
        <EmptyState
          icon={isQuery ? 'search_off' : 'task_alt'}
          title={isQuery ? '没有匹配的视频' : '没有未处理的视频'}
          description={`已搜索全部 ${loadedCount} 条`}
          action={
            isQuery ? (
              <button type="button" className="btn btn-tonal" onClick={() => setQuery('')}>
                <Icon name="close" />
                清空搜索
              </button>
            ) : (
              <button type="button" className="btn btn-tonal" onClick={() => setFilter('all')}>
                查看全部视频
              </button>
            )
          }
        />
      )
    }
    return <EmptyState icon="video_library" title="这个收藏夹没有视频" />
  }

  const renderFooter = () => {
    if (filteredVideos.length === 0) return null
    if (state.moreState === 'loading' || state.scanActive) {
      return (
        <div className="fav-foot loading" role="status">
          <span className="linear-progress indeterminate" aria-hidden="true" />
          <span>
            加载中…（{loadedCount}/{totalShown}）
          </span>
        </div>
      )
    }
    if (state.moreState === 'error') {
      return (
        <div className="fav-foot error" role="alert">
          <Icon name="error" />
          <span>{state.moreError || '加载失败'}</span>
          <button type="button" className="btn btn-text btn-sm" onClick={loadMore}>
            重试
          </button>
        </div>
      )
    }
    if (!state.hasMore) {
      return (
        <div className="fav-foot done">
          已全部加载 · 共 {loadedCount} 条
        </div>
      )
    }
    return null
  }

  const showList =
    state.status === 'ready' && filteredVideos.length > 0

  return (
    <div className="page fav-page">
      {searchOpen ? (
        <header className="top-app-bar">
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
          leading="back"
          title={folder.title}
          subtitle={`${mediaCount || loadedCount} 个视频`}
          onBack={closeFolder}
          actions={
            <>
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
                aria-label="刷新收藏夹"
                onClick={handleRefreshFolder}
              >
                {state.status === 'loading' ? (
                  <span className="circular-progress small" />
                ) : (
                  <Icon name="refresh" />
                )}
              </button>
            </>
          }
        />
      )}

      <FavFilterRow
        filter={filter}
        onFilterChange={setFilter}
        loaded={loadedCount}
        total={totalShown}
        unprocessed={unprocessedCount}
        hasMore={state.hasMore}
        scanning={state.scanActive}
        scanAction={scanAction}
        onScan={handleScanClick}
        onCancelScan={cancelScan}
      />

      <div
        ref={scrollRef}
        className="page-scroll hide-scrollbar fav-scroll"
        onScroll={handleScroll}
      >
        {state.status === 'loading' ? (
          <FavSkeleton rows={6} />
        ) : state.status === 'error' ? (
          <EmptyState
            icon="error"
            error
            title="收藏夹加载失败"
            description={state.error}
            action={
              <button type="button" className="btn btn-filled" onClick={handleRefreshFolder}>
                <Icon name="refresh" />
                重试
              </button>
            }
          />
        ) : !searching && state.videos.length === 0 ? (
          <EmptyState icon="video_library" title="这个收藏夹没有视频" />
        ) : !showList ? (
          renderEmpty()
        ) : (
          <>
            <div className={`fav-list${barVisible ? ' selecting' : ''}`}>
              {filteredVideos.map(v => (
                <FavVideoRow
                  key={v.bvid}
                  video={v}
                  processed={processedMap.get(v.bvid.toLowerCase())}
                  selected={selected.has(v.bvid)}
                  disabled={limitReached}
                  onToggle={toggleSelect}
                />
              ))}
            </div>
            {renderFooter()}
          </>
        )}
      </div>

      {barVisible && (
        <FavSelectionBar
          count={effectiveSelected.size}
          max={MAX_BATCH}
          flashLimit={limitFlash}
          adding={adding}
          canSelectAll={filteredVideos.some(
            v => !selected.has(v.bvid) && isSelectable(v.bvid),
          )}
          onSelectAll={handleSelectAll}
          onClear={handleClearSelection}
          onAdd={handleAddToQueue}
        />
      )}

      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveMsg}
      </div>
    </div>
  )
}
