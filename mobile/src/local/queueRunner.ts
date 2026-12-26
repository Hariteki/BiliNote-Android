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
 * 点「开始」后的结果：started 是已经开跑了；queued 是前面有任务在跑、这个排上队了；
 * error 是没能开始的原因。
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
  // 马上改任务卡片的状态，不用等下一轮轮询
  try {
    useTaskStore.getState().updateTaskContent(taskId, { status: 'PARSING', statusMessage: '' })
  } catch {
    /* 改不动就算了，不影响开始任务 */
  }
  return null
}

/** 按队列顺序把这批任务排进「等着开始」的队伍，返回真正排进去的个数 */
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
 * 开始队列里某个任务：有任务在跑就排到「等着开始」的队伍里，前面的跑完自动轮到它。
 * 没点过的其他任务不受影响。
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

/** 批量开始：选中的任务按队列顺序一个个跑；已经有任务在跑就整批排队 */
export function startBatchQueuedTasks(ids: string[]): StartOutcome {
  const q = useQueueStore.getState()
  const order = q.entries.filter(e => ids.includes(e.taskId)).map(e => e.taskId)
  if (order.length === 0) return { error: '请选择等待中的任务' }
  if (hasRunningTask()) {
    enqueueStartInOrder(ids)
    return { queued: true }
  }
  // 第一个马上开跑，剩下的排上队
  for (const id of order.slice(1)) q.enqueueStart(id)
  const err = startEntry(order[0])
  return err ? { error: err } : { started: true }
}

export function cancelBatchQueue() {
  useQueueStore.getState().clearStartQueue()
}

/** 「全部继续」时用：把剩下的等待任务按队列顺序排进「等着开始」的队伍（不会重复加） */
export function appendBatchQueue(ids: string[]) {
  enqueueStartInOrder(ids)
}

export function pauseQueuedTask(taskId: string) {
  pauseTask(taskId)
}

export function resumeQueuedTask(taskId: string) {
  resumeTask(taskId)
}

/** 盯着队列跑：一个任务结束后清掉「正在跑」的标记，然后自动开始排队里的下一个 */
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
          // 开不起来（比如缺配置）的话任务已经被标成失败了，下一轮再接着跑后面的
        }
      }
    }
    cleanup()
    const timer = setInterval(cleanup, 800)
    return () => clearInterval(timer)
  }, [])
}
