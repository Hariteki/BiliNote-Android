import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface QueueEntry {
  taskId: string
  /** 存下来的生成参数，里面不带任何密钥；真跑的时候再把本地的 Key 补上 */
  payload: any
  addedAt: number
}

interface QueueState {
  entries: QueueEntry[]
  /** 正在跑的那个任务，一次只允许有一个 */
  activeTaskId: string | null
  /** 用户点过「开始」、但前面还有任务没跑完的，按点的顺序排着等自动开始 */
  startQueue: string[]
  addEntry: (taskId: string, payload: any) => void
  /** 一次加多条（收藏夹批量入队用），只触发一次持久化写入 */
  addEntries: (items: { taskId: string; payload: any }[]) => void
  updatePayload: (taskId: string, payload: any) => void
  removeEntry: (taskId: string) => void
  setActiveTask: (taskId: string | null) => void
  /** 排进「等着开始」的队伍，已经在里面了就返回 false */
  enqueueStart: (taskId: string) => boolean
  dequeueStart: (taskId: string) => void
  shiftStart: () => string | null
  clearStartQueue: () => void
}

/** 等待识别的任务队列：加进来不会自动开始，要用户自己点 */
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

      addEntries: items =>
        set(state => {
          if (items.length === 0) return state
          const ids = new Set(items.map(i => i.taskId))
          const rest = state.entries.filter(e => !ids.has(e.taskId))
          const now = Date.now()
          return {
            entries: [
              ...rest,
              ...items.map(i => ({ taskId: i.taskId, payload: i.payload, addedAt: now })),
            ],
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
