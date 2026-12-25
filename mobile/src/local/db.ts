import { createStore, get, set, del } from 'idb-keyval'

/** 独立模式本地持久化（IndexedDB），用于保存笔记结果与任务状态 */
const store = createStore('bilinote-local', 'kv')

export function dbGet<T = any>(key: string): Promise<T | undefined> {
  return get<T>(key, store)
}

export function dbSet(key: string, value: any): Promise<void> {
  return set(key, value, store)
}

export function dbDel(key: string): Promise<void> {
  return del(key, store)
}

export interface LocalNoteResult {
  markdown: string
  transcript: any
  audio_meta: any
}

export const resultKey = (taskId: string) => `result:${taskId}`
export const loadLocalResult = (taskId: string) => dbGet<LocalNoteResult>(resultKey(taskId))
export const saveLocalResult = (taskId: string, result: LocalNoteResult) =>
  dbSet(resultKey(taskId), result)
export const deleteLocalResult = (taskId: string) => dbDel(resultKey(taskId))
