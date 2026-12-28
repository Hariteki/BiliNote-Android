import { create } from 'zustand'

/**
 * 哪些笔记「已经点开看过」。
 *
 * 单独放一个很轻的 store，记在 localStorage（不走任务库，避免每次都把几十 MB 的任务库重新落盘）。
 * 历史列表里没看过的已完成笔记会在卡片右上角亮一个小黄点，点开笔记后黄点消失。
 */
const STORAGE_KEY = 'bilinote-viewed-tasks'

function readViewed(): Record<string, number> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, number>
    }
  } catch {
    /* 读不出来就当都没看过 */
  }
  return {}
}

function writeViewed(viewed: Record<string, number>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(viewed))
  } catch {
    /* 存不进去就算了 */
  }
}

interface ViewedState {
  viewed: Record<string, number>
  markViewed: (taskId: string) => void
}

export const useViewedStore = create<ViewedState>()((set, get) => ({
  viewed: readViewed(),
  markViewed: taskId => {
    if (!taskId || get().viewed[taskId]) return
    const next = { ...get().viewed, [taskId]: Date.now() }
    writeViewed(next)
    set({ viewed: next })
  },
}))

/**
 * 第一次启用「没看过黄点」时，把当时已经存在的笔记都记为看过，
 * 免得升级后老用户一打开历史列表满屏黄点；之后新生成、没点开过的笔记才会亮黄点。
 */
export function initViewedTasks(existingIds: string[]) {
  try {
    if (localStorage.getItem(STORAGE_KEY) !== null) return
  } catch {
    return
  }
  const now = Date.now()
  const viewed: Record<string, number> = {}
  for (const id of existingIds) viewed[id] = now
  writeViewed(viewed)
  useViewedStore.setState({ viewed })
}
