import { useCallback, useEffect, useRef } from 'react'
import {
  fetchEnabledModels,
  fetchHistoryDetail,
  fetchHistoryList,
} from '../api/services'
import { useTaskStore } from '../store/taskStore'
import { getFirstAndroidModel } from '../store/androidStore'
import { isAndroidMode } from '../utils/android'
import { isStandaloneApp } from '../local/native'

function hasContent(markdown: any): boolean {
  if (typeof markdown === 'string') return markdown.trim().length > 0
  if (Array.isArray(markdown)) return markdown.some(v => (v?.content || '').trim().length > 0)
  return false
}

/**
 * 同步其他设备生成的历史：每 5 秒拉一次服务端的任务列表（切回页面或窗口获得焦点时也会拉），
 * 只对新增或更新过的任务再拉详情，合并到本机任务里。
 */
export function useHistorySync(interval = 5000) {
  const mergeServerTask = useTaskStore(state => state.mergeServerTask)
  const pruneSyncedTasks = useTaskStore(state => state.pruneSyncedTasks)
  const setSyncStatus = useTaskStore(state => state.setSyncStatus)
  const syncingRef = useRef(false)
  const defaultsRef = useRef({ model_name: '', provider_id: '' })
  const defaultsFetchedAtRef = useRef(0)

  const ensureDefaults = useCallback(async () => {
    if (
      defaultsRef.current.provider_id &&
      Date.now() - defaultsFetchedAtRef.current < 60_000
    ) {
      return
    }
    if (isAndroidMode) {
      // 安卓版不用后端数据库里的模型，默认模型用本机自己配的
      const local = getFirstAndroidModel()
      defaultsRef.current = local
        ? { model_name: local.model_name, provider_id: local.provider_id }
        : { model_name: '', provider_id: '' }
      defaultsFetchedAtRef.current = Date.now()
      return
    }
    try {
      const models = await fetchEnabledModels()
      const first = Array.isArray(models) ? models[0] : undefined
      if (first) {
        defaultsRef.current = {
          model_name: first.model_name,
          provider_id: first.provider_id || '',
        }
      }
      defaultsFetchedAtRef.current = Date.now()
    } catch {
      /* 拿不到模型列表也没事，不耽误历史同步，下次再试 */
    }
  }, [])

  const run = useCallback(async () => {
    if (syncingRef.current) return
    syncingRef.current = true
    try {
      const list = await fetchHistoryList()
      const summaries = Array.isArray(list) ? list : []
      await ensureDefaults()

      const localTasks = useTaskStore.getState().tasks
      const localMap = new Map(localTasks.map(t => [t.id, t]))

      for (const summary of summaries) {
        const local = localMap.get(summary.id)
        const needDetail =
          !local ||
          !local.remoteUpdatedAt ||
          summary.updatedAt > local.remoteUpdatedAt ||
          (summary.status === 'SUCCESS' && !hasContent(local.markdown))
        if (!needDetail) continue
        try {
          const detail = await fetchHistoryDetail(summary.id)
          if (detail && detail.id) {
            mergeServerTask(detail, defaultsRef.current)
          }
        } catch {
          /* 这一个没拉到就跳过，别影响其他任务 */
        }
      }

      pruneSyncedTasks(summaries.map(s => s.id))
      setSyncStatus('ok')
    } catch {
      setSyncStatus('error')
    } finally {
      syncingRef.current = false
    }
  }, [ensureDefaults, mergeServerTask, pruneSyncedTasks, setSyncStatus])

  useEffect(() => {
    if (isStandaloneApp()) {
      // 独立 App 的笔记都在本机，不用跟远端同步
      setSyncStatus('ok')
      return
    }
    run()
    const timer = setInterval(run, interval)
    const onVisible = () => {
      if (document.visibilityState === 'visible') run()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [run, interval])
}
