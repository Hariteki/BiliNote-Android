import { createStore, get, set, del } from 'idb-keyval'

/** 独立模式用手机本地自带的数据库（IndexedDB）存笔记结果和任务状态 */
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
  /** 视频没有音轨，笔记是靠画面识别出来的 */
  no_audio?: boolean
}

export const resultKey = (taskId: string) => `result:${taskId}`
export const loadLocalResult = (taskId: string) => dbGet<LocalNoteResult>(resultKey(taskId))
export const saveLocalResult = (taskId: string, result: LocalNoteResult) =>
  dbSet(resultKey(taskId), result)
export const deleteLocalResult = (taskId: string) => dbDel(resultKey(taskId))
