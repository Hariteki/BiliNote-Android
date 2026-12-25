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
  addEntry: (taskId: string, payload: any) => void
  updatePayload: (taskId: string, payload: any) => void
  removeEntry: (taskId: string) => void
  setActiveTask: (taskId: string | null) => void
}

/** 等待识别的队列：加入后不自动开始，由用户逐个点击开始 */
export const useQueueStore = create<QueueState>()(
  persist(
    set => ({
      entries: [],
      activeTaskId: null,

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
        set(state => ({ entries: state.entries.filter(e => e.taskId !== taskId) })),

      setActiveTask: taskId => set({ activeTaskId: taskId }),
    }),
    {
      name: 'bilinote-local-queue',
    },
  ),
)
