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
 * 跨设备历史同步：
 * 每 5 秒（以及页面重新可见 / 获得焦点时）拉取服务端历史摘要，
 * 仅对新增或已更新的任务拉取详情并合并进本地任务库。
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
      // 安卓版：不依赖后端 DB 里的模型配置，默认模型取本机云服务配置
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
      /* 模型列表拉取失败不阻塞历史同步，下次再试 */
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
          /* 单个任务拉取失败不影响其余任务 */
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
      // 独立模式：笔记历史全部保存在本机 IndexedDB，无需远端同步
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
