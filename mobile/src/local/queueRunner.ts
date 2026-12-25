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

/**
 * 开始任务的结果：
 * - started：已立即开始
 * - queued：已有任务在运行，该任务已加入排队序列，前序任务完成后自动开始
 * - error：未能开始的原因
 */
export type StartOutcome = { started: true } | { queued: true } | { error: string }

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

/** 按队列顺序把一组任务加入排队开始序列，返回实际新加入的个数 */
function enqueueStartInOrder(ids: string[]): number {
  const q = useQueueStore.getState()
  const order = q.entries.filter(e => ids.includes(e.taskId)).map(e => e.taskId)
  let added = 0
  for (const id of order) {
    if (q.enqueueStart(id)) added++
  }
  return added
}

/**
 * 开始队列里的某个任务；若已有任务在运行则自动加入排队序列，
 * 前序任务完成后会按排队顺序自动开始（不影响未被点过的其他等待任务）。
 */
export function tryStartQueuedTask(taskId: string): StartOutcome {
  const q = useQueueStore.getState()
  const entry = q.entries.find(e => e.taskId === taskId)
  if (!entry) return { error: '任务不在等待队列中' }
  if (hasRunningTask()) {
    q.enqueueStart(taskId)
    return { queued: true }
  }
  const err = startEntry(taskId)
  return err ? { error: err } : { started: true }
}

/** 批量开始：按队列顺序依次执行选中的等待任务；有任务在运行则整体排队 */
export function startBatchQueuedTasks(ids: string[]): StartOutcome {
  const q = useQueueStore.getState()
  const order = q.entries.filter(e => ids.includes(e.taskId)).map(e => e.taskId)
  if (order.length === 0) return { error: '请选择等待中的任务' }
  if (hasRunningTask()) {
    enqueueStartInOrder(ids)
    return { queued: true }
  }
  // 其余任务进入排队序列，当前任务立即开始
  for (const id of order.slice(1)) q.enqueueStart(id)
  const err = startEntry(order[0])
  return err ? { error: err } : { started: true }
}

export function cancelBatchQueue() {
  useQueueStore.getState().clearStartQueue()
}

/** 把等待中的任务按队列顺序追加到排队开始序列（去重），用于「全部继续」后继续处理剩余等待任务 */
export function appendBatchQueue(ids: string[]) {
  enqueueStartInOrder(ids)
}

export function pauseQueuedTask(taskId: string) {
  pauseTask(taskId)
}

export function resumeQueuedTask(taskId: string) {
  resumeTask(taskId)
}

/** 任务结束（成功/失败）后清理当前活动任务标记，并自动开始排队序列中的下一个 */
export function useQueueRunner() {
  useEffect(() => {
    if (!isStandaloneApp()) return
    const cleanup = () => {
      const q = useQueueStore.getState()
      if (hasRunningTask()) return
      if (q.activeTaskId) q.setActiveTask(null)
      if (q.startQueue.length === 0) return
      const next = q.shiftStart()
      if (!next) return
      if (q.entries.some(e => e.taskId === next)) {
        const err = startEntry(next)
        if (err) {
          // 配置缺失等导致无法开始：任务已标记失败，等待下一个周期继续其后的任务
        }
      }
    }
    cleanup()
    const timer = setInterval(cleanup, 800)
    return () => clearInterval(timer)
  }, [])
}
