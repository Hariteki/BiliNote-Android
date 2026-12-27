import { useMemo } from 'react'
import { useTaskStore } from '../../store/taskStore'
import type { ProcessedState } from './types'

const BVID_RE = /BV[0-9A-Za-z]{10}/i

/** 已处理（完成 / 识别中 / 排队中）的都不能再选；失败或没跑过的可以选 */
export function isProcessedState(state?: ProcessedState): boolean {
  return state === 'done' || state === 'running' || state === 'queued'
}

/**
 * 本机任务表 → 每个 BV 号对应的处理状态：
 * 只要有一条成功就算已处理；有在跑/排队的算进行中；只剩失败记录的算「上次失败」。
 */
export function useProcessedVideos(): Map<string, ProcessedState> {
  const tasks = useTaskStore(s => s.tasks)
  return useMemo(() => {
    const map = new Map<string, ProcessedState>()
    for (const t of tasks) {
      const raw = String(t.formData?.video_url || '')
      const m = raw.match(BVID_RE) || String(t.audioMeta?.video_id || '').match(BVID_RE)
      if (!m) continue
      const key = m[0].toLowerCase()
      const prev = map.get(key)
      if (t.status === 'FAILED') {
        if (!prev) map.set(key, 'failed')
      } else if (t.status === 'SUCCESS') {
        map.set(key, 'done')
      } else if (t.status === 'PENDING') {
        if (prev !== 'done' && prev !== 'running') map.set(key, 'queued')
      } else if (prev !== 'done') {
        map.set(key, 'running')
      }
    }
    return map
  }, [tasks])
}
