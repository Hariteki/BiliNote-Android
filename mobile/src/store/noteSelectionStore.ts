import { create } from 'zustand'

/**
 * 当前打开的笔记 id。
 * 单独放一个很轻的 store：点历史卡片时只改这里，不会触发整个任务库（可能几十 MB）重新序列化落盘，
 * 这样点击能立刻响应、马上切到笔记页。同时记在 localStorage，刷新后还能回到同一篇。
 */
const STORAGE_KEY = 'bilinote-selected-task'

function readSelected(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY) || null
  } catch {
    return null
  }
}

interface NoteSelectionState {
  selectedTaskId: string | null
  selectTask: (taskId: string | null) => void
}

export const useNoteSelection = create<NoteSelectionState>()(set => ({
  selectedTaskId: readSelected(),
  selectTask: taskId => {
    try {
      if (taskId) localStorage.setItem(STORAGE_KEY, taskId)
      else localStorage.removeItem(STORAGE_KEY)
    } catch {
      /* 本地存储用不了也没关系，内存里正常切换 */
    }
    set({ selectedTaskId: taskId })
  },
}))
