import { useCallback, useEffect, useReducer, useRef } from 'react'
import { invoke } from '../../local/native'
import { errorMessage } from '../../api/client'
import type { FavFolder, FavVideo } from './types'

export type ListStatus = 'idle' | 'loading' | 'ready' | 'error'
export type MoreState = 'idle' | 'loading' | 'error'

interface FavVideosState {
  folder: FavFolder | null
  videos: FavVideo[]
  page: number
  hasMore: boolean
  status: ListStatus
  error: string
  moreState: MoreState
  moreError: string
  scanActive: boolean
  scanError: string
}

const initialState: FavVideosState = {
  folder: null,
  videos: [],
  page: 0,
  hasMore: false,
  status: 'idle',
  error: '',
  moreState: 'idle',
  moreError: '',
  scanActive: false,
  scanError: '',
}

interface CachedFolder {
  videos: FavVideo[]
  page: number
  hasMore: boolean
  ts: number
}

const CACHE_TTL = 10 * 60 * 1000
const folderCache = new Map<number, CachedFolder>()

function readCache(id: number): CachedFolder | null {
  const c = folderCache.get(id)
  if (!c) return null
  if (Date.now() - c.ts > CACHE_TTL) {
    folderCache.delete(id)
    return null
  }
  return c
}

function writeCache(id: number, videos: FavVideo[], page: number, hasMore: boolean) {
  folderCache.set(id, { videos, page, hasMore, ts: Date.now() })
}

type Action =
  | { type: 'open'; folder: FavFolder; hydrated: CachedFolder | null }
  | { type: 'firstOk'; videos: FavVideo[]; hasMore: boolean }
  | { type: 'firstFail'; error: string }
  | { type: 'refreshStart' }
  | { type: 'moreStart' }
  | { type: 'moreOk'; videos: FavVideo[]; page: number; hasMore: boolean }
  | { type: 'moreFail'; error: string }
  | { type: 'scanStart' }
  | { type: 'scanEnd'; error?: string }
  | { type: 'reset' }

function reducer(state: FavVideosState, action: Action): FavVideosState {
  switch (action.type) {
    case 'open': {
      const c = action.hydrated
      return {
        ...initialState,
        folder: action.folder,
        videos: c ? c.videos : [],
        page: c ? c.page : 0,
        hasMore: c ? c.hasMore : false,
        status: c ? 'ready' : 'loading',
      }
    }
    case 'refreshStart':
      return {
        ...state,
        videos: [],
        page: 0,
        hasMore: false,
        status: 'loading',
        error: '',
        moreState: 'idle',
        moreError: '',
        scanActive: false,
        scanError: '',
      }
    case 'firstOk':
      return {
        ...state,
        status: 'ready',
        videos: action.videos,
        page: 1,
        hasMore: action.hasMore,
        error: '',
      }
    case 'firstFail':
      return { ...state, status: 'error', error: action.error }
    case 'moreStart':
      return { ...state, moreState: 'loading', moreError: '' }
    case 'moreOk': {
      const seen = new Set(state.videos.map(v => v.bvid))
      const fresh = action.videos.filter(v => !seen.has(v.bvid))
      return {
        ...state,
        videos: [...state.videos, ...fresh],
        page: action.page,
        hasMore: action.hasMore,
        moreState: 'idle',
        moreError: '',
      }
    }
    case 'moreFail':
      return { ...state, moreState: 'error', moreError: action.error }
    case 'scanStart':
      return { ...state, scanActive: true, scanError: '' }
    case 'scanEnd':
      return {
        ...state,
        scanActive: false,
        scanError: action.error || '',
        moreState: state.moreState === 'loading' ? 'idle' : state.moreState,
      }
    case 'reset':
      return initialState
  }
}

const delay = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

interface FavVideosResponse {
  videos: FavVideo[]
  hasMore: boolean
  error?: string
}

export interface FavVideosApi {
  state: FavVideosState
  /** 打开文件夹：命中缓存直接可用（返回 'cached'），否则拉第一页（返回 'fetching'） */
  open: (folder: FavFolder) => 'cached' | 'fetching'
  close: () => void
  refresh: () => void
  loadMore: () => void
  startScan: () => Promise<void>
  cancelScan: () => void
}

/**
 * 收藏夹视频列表的数据层：
 * - 每次切文件夹 / 刷新都会让 reqId 自增，过期的回包直接丢弃（不再串数据）
 * - 触底翻页 + 「搜索全部」串行扫描（可取消、连续失败会停、退后台会暂停）
 * - 按文件夹做 10 分钟内存缓存，扫到一半取消也能从断点续扫
 */
export function useFavVideos(): FavVideosApi {
  const [state, dispatch] = useReducer(reducer, initialState)
  const stateRef = useRef(state)
  stateRef.current = state

  const tokenRef = useRef(0)
  const busyRef = useRef(false)
  const scanRunningRef = useRef(false)
  const scanCancelRef = useRef(false)

  useEffect(() => {
    return () => {
      tokenRef.current++
      scanCancelRef.current = true
    }
  }, [])

  const fetchFirst = useCallback(async (folder: FavFolder) => {
    const token = tokenRef.current
    busyRef.current = true
    try {
      const res = await invoke<FavVideosResponse>('biliFavVideos', {
        mediaId: folder.id,
        page: 1,
      })
      if (token !== tokenRef.current) return
      if (res?.error) {
        dispatch({ type: 'firstFail', error: res.error })
        return
      }
      const list = (res?.videos || []).map(v => ({ ...v }))
      writeCache(folder.id, list, 1, !!res?.hasMore)
      dispatch({ type: 'firstOk', videos: list, hasMore: !!res?.hasMore })
    } catch (err: any) {
      if (token !== tokenRef.current) return
      dispatch({ type: 'firstFail', error: errorMessage(err, '获取收藏夹内容失败') })
    } finally {
      if (token === tokenRef.current) busyRef.current = false
    }
  }, [])

  const open = useCallback(
    (folder: FavFolder): 'cached' | 'fetching' => {
      tokenRef.current++
      scanCancelRef.current = true
      busyRef.current = false
      const cached = readCache(folder.id)
      if (cached) {
        // 续一下缓存时间，回来不用重新拉
        writeCache(folder.id, cached.videos, cached.page, cached.hasMore)
        dispatch({ type: 'open', folder, hydrated: cached })
        return 'cached'
      }
      dispatch({ type: 'open', folder, hydrated: null })
      void fetchFirst(folder)
      return 'fetching'
    },
    [fetchFirst],
  )

  const close = useCallback(() => {
    tokenRef.current++
    scanCancelRef.current = true
    busyRef.current = false
    dispatch({ type: 'reset' })
  }, [])

  const refresh = useCallback(() => {
    const folder = stateRef.current.folder
    if (!folder) return
    tokenRef.current++
    scanCancelRef.current = true
    busyRef.current = false
    folderCache.delete(folder.id)
    dispatch({ type: 'refreshStart' })
    void fetchFirst(folder)
  }, [fetchFirst])

  const fetchNext = useCallback(async (nextPage: number): Promise<boolean> => {
    const st = stateRef.current
    const folder = st.folder
    if (!folder) return false
    const token = tokenRef.current
    busyRef.current = true
    dispatch({ type: 'moreStart' })
    try {
      const res = await invoke<FavVideosResponse>('biliFavVideos', {
        mediaId: folder.id,
        page: nextPage,
      })
      if (token !== tokenRef.current) return false
      if (res?.error) {
        dispatch({ type: 'moreFail', error: res.error })
        return false
      }
      const list = (res?.videos || []).map(v => ({ ...v }))
      const cur = stateRef.current
      const seen = new Set(cur.videos.map(v => v.bvid))
      const merged = [...cur.videos, ...list.filter(v => !seen.has(v.bvid))]
      writeCache(folder.id, merged, nextPage, !!res?.hasMore)
      dispatch({ type: 'moreOk', videos: list, page: nextPage, hasMore: !!res?.hasMore })
      return true
    } catch (err: any) {
      if (token !== tokenRef.current) return false
      dispatch({ type: 'moreFail', error: errorMessage(err, '获取收藏夹内容失败') })
      return false
    } finally {
      if (token === tokenRef.current) busyRef.current = false
    }
  }, [])

  const loadMore = useCallback(() => {
    const st = stateRef.current
    if (!st.folder || st.status !== 'ready' || !st.hasMore) return
    if (busyRef.current || st.scanActive) return
    void fetchNext(st.page + 1)
  }, [fetchNext])

  const startScan = useCallback(async () => {
    if (scanRunningRef.current) return
    const st0 = stateRef.current
    if (!st0.folder || st0.status !== 'ready' || !st0.hasMore) return
    scanRunningRef.current = true
    scanCancelRef.current = false
    const token = tokenRef.current
    dispatch({ type: 'scanStart' })
    let failStreak = 0
    let errText = ''
    try {
      while (token === tokenRef.current && !scanCancelRef.current) {
        const st = stateRef.current
        if (!st.hasMore || st.status !== 'ready') break
        // 页面切到后台就歇一会儿，回来再继续
        while (
          document.visibilityState === 'hidden' &&
          token === tokenRef.current &&
          !scanCancelRef.current
        ) {
          await delay(500)
        }
        if (token !== tokenRef.current || scanCancelRef.current) break
        // 刚好有手动翻页在跑就等它结束
        while (busyRef.current && token === tokenRef.current && !scanCancelRef.current) {
          await delay(120)
        }
        if (token !== tokenRef.current || scanCancelRef.current) break
        const st2 = stateRef.current
        if (!st2.hasMore) break
        const ok = await fetchNext(st2.page + 1)
        if (token !== tokenRef.current) break
        if (!ok) {
          failStreak++
          if (failStreak >= 2) {
            errText = '网络开小差了，搜索已停止'
            break
          }
        } else {
          failStreak = 0
        }
        await delay(320)
      }
    } finally {
      scanRunningRef.current = false
      if (token === tokenRef.current) {
        dispatch({ type: 'scanEnd', error: errText })
      }
    }
  }, [fetchNext])

  const cancelScan = useCallback(() => {
    scanCancelRef.current = true
    dispatch({ type: 'scanEnd' })
  }, [])

  return { state, open, close, refresh, loadMore, startScan, cancelScan }
}
