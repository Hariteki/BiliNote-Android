import { useEffect } from 'react'
import { useQueueStore } from './queueStore'
import { applyAndroidPayload } from '../store/androidStore'
import {
  hasRunningTask,
  pauseTask,
  resumeTask,
  setStatus,
  startTaskNow,
} from './pipeline'
import { isStandaloneApp } from './native'
import { useTaskStore } from '../store/taskStore'

/** 批量开始后等待串行执行的任务 ID 队列（仅内存，不持久化） */
let batchQueue: string[] = []

function startEntry(taskId: string): string | null {
  const q = useQueueStore.getState()
  const entry = q.entries.find(e => e.taskId === taskId)
  if (!entry) return '任务不在等待队列中'
  let runPayload: any
  try {
    runPayload = applyAndroidPayload({ ...entry.payload, task_id: taskId })
  } catch (err: any) {
    q.removeEntry(taskId)
    setStatus(taskId, 'FAILED', err?.message || '缺少可用模型配置，请重新编辑任务参数')
    return err?.message || '缺少可用模型配置'
  }
  q.removeEntry(taskId)
  q.setActiveTask(taskId)
  startTaskNow(taskId, runPayload)
  // 立即更新任务卡片状态，避免等待下一个轮询周期
  try {
    useTaskStore.getState().updateTaskContent(taskId, { status: 'PARSING', statusMessage: '' })
  } catch {
    /* ignore */
  }
  return null
}

/**
 * 开始队列里的某个任务；若已有任务在运行则返回错误提示。
 * 返回 null 表示已开始，返回字符串表示未能开始的原因。
 */
export function tryStartQueuedTask(taskId: string): string | null {
  if (hasRunningTask()) return '有任务正在识别或已暂停，请先处理当前任务'
  return startEntry(taskId)
}

/** 批量开始：按队列顺序依次执行选中的等待任务 */
export function startBatchQueuedTasks(ids: string[]): string | null {
  if (hasRunningTask()) return '有任务正在识别或已暂停，请先处理当前任务'
  const entries = useQueueStore.getState().entries
  const order = entries.filter(e => ids.includes(e.taskId)).map(e => e.taskId)
  if (order.length === 0) return '请选择等待中的任务'
  batchQueue = order.slice(1)
  return tryStartQueuedTask(order[0])
}

export function cancelBatchQueue() {
  batchQueue = []
}

/** 把等待中的任务追加到批量串行队列尾部（按队列顺序、去重），用于「全部继续」后继续处理剩余等待任务 */
export function appendBatchQueue(ids: string[]) {
  const entries = useQueueStore.getState().entries
  for (const entry of entries) {
    if (ids.includes(entry.taskId) && !batchQueue.includes(entry.taskId)) {
      batchQueue.push(entry.taskId)
    }
  }
}

export function pauseQueuedTask(taskId: string) {
  pauseTask(taskId)
}

export function resumeQueuedTask(taskId: string) {
  resumeTask(taskId)
}

/** 任务结束（成功/失败）后清理当前活动任务标记，并继续执行批量队列中的下一个 */
export function useQueueRunner() {
  useEffect(() => {
    if (!isStandaloneApp()) return
    const cleanup = () => {
      const q = useQueueStore.getState()
      if (hasRunningTask()) return
      if (q.activeTaskId) q.setActiveTask(null)
      if (batchQueue.length > 0) {
        const next = batchQueue.shift() as string
        if (q.entries.some(e => e.taskId === next)) {
          const err = startEntry(next)
          if (err) {
            // 配置缺失等导致无法开始：任务已标记失败，继续下一个
          }
        }
      }
    }
    cleanup()
    const timer = setInterval(cleanup, 800)
    return () => clearInterval(timer)
  }, [])
}
