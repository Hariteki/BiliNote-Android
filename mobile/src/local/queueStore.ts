import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface QueueEntry {
  taskId: string
  /** 已去掉任何密钥的生成参数快照；真正执行时再注入本地 Key */
  payload: any
  addedAt: number
}

interface QueueState {
  entries: QueueEntry[]
  /** 当前正在识别的任务（一次只允许一个） */
  activeTaskId: string | null
  /**
   * 用户手动点过「开始」但暂时无法执行的任务，按点击顺序排队；
   * 前一个任务结束后自动按此顺序开始。未被点过的等待任务不受影响。
   */
  startQueue: string[]
  addEntry: (taskId: string, payload: any) => void
  updatePayload: (taskId: string, payload: any) => void
  removeEntry: (taskId: string) => void
  setActiveTask: (taskId: string | null) => void
  /** 加入排队开始序列（去重，保持先到先得）。返回 false 表示已在序列中 */
  enqueueStart: (taskId: string) => boolean
  dequeueStart: (taskId: string) => void
  shiftStart: () => string | null
  clearStartQueue: () => void
}

/** 等待识别的队列：加入后不自动开始，由用户逐个点击开始 */
export const useQueueStore = create<QueueState>()(
  persist(
    (set, get) => ({
      entries: [],
      activeTaskId: null,
      startQueue: [],

      addEntry: (taskId, payload) =>
        set(state => {
          const rest = state.entries.filter(e => e.taskId !== taskId)
          return {
            entries: [...rest, { taskId, payload, addedAt: Date.now() }],
          }
        }),

      updatePayload: (taskId, payload) =>
        set(state => ({
          entries: state.entries.map(e => (e.taskId === taskId ? { ...e, payload } : e)),
        })),

      removeEntry: taskId =>
        set(state => ({
          entries: state.entries.filter(e => e.taskId !== taskId),
          startQueue: state.startQueue.filter(id => id !== taskId),
        })),

      setActiveTask: taskId => set({ activeTaskId: taskId }),

      enqueueStart: taskId => {
        if (get().startQueue.includes(taskId)) return false
        set(state => ({ startQueue: [...state.startQueue, taskId] }))
        return true
      },

      dequeueStart: taskId =>
        set(state => ({ startQueue: state.startQueue.filter(id => id !== taskId) })),

      shiftStart: () => {
        const q = get().startQueue
        if (q.length === 0) return null
        const [first, ...rest] = q
        set({ startQueue: rest })
        return first
      },

      clearStartQueue: () => set({ startQueue: [] }),
    }),
    {
      name: 'bilinote-local-queue',
    },
  ),
)
