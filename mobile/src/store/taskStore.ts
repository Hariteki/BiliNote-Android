import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { v4 as uuidv4 } from 'uuid'
import { get, set, del } from 'idb-keyval'
import {
  deleteHistoryTask,
  generateNote,
  type GenerateNotePayload,
  type HistoryDetail,
} from '../api/services'
import type { AudioMeta, MarkdownVersion, Task, TaskFormData, Transcript } from '../types'
import { isAndroidMode } from '../utils/android'
import { applyAndroidPayload, stripSecrets } from './androidStore'
import { useQueueStore } from '../local/queueStore'
import { clearTaskLocal, createPendingTask } from '../local/pipeline'
import { isStandaloneApp } from '../local/native'
import { useNoteSelection } from './noteSelectionStore'

const emptyTranscript = (): Transcript => ({
  full_text: '',
  language: '',
  raw: null,
  segments: [],
})

const emptyAudioMeta = (): AudioMeta => ({
  cover_url: '',
  duration: 0,
  file_path: '',
  platform: '',
  raw_info: null,
  title: '',
  video_id: '',
})

function reconstructVideoUrl(meta: Partial<AudioMeta> | undefined): string {
  if (!meta) return ''
  const raw = (meta.raw_info || {}) as any
  if (typeof raw.webpage_url === 'string' && raw.webpage_url) return raw.webpage_url
  const platform = meta.platform || ''
  const vid = String(meta.video_id || '')
  if (platform === 'bilibili' && vid) {
    const m = vid.match(/^(BV[0-9A-Za-z]+)(?:_p(\d+))?/)
    if (m) return `https://www.bilibili.com/video/${m[1]}${m[2] ? `?p=${m[2]}` : ''}`
  }
  if (platform === 'youtube' && vid) return `https://www.youtube.com/watch?v=${vid}`
  if (platform === 'local') return raw.path || meta.file_path || ''
  return ''
}

function buildBaseFormData(
  detail: HistoryDetail,
  defaults: { model_name: string; provider_id: string },
): TaskFormData {
  const meta = detail.audio_meta
  return {
    video_url: reconstructVideoUrl(meta),
    platform: meta?.platform || 'bilibili',
    quality: 'medium',
    model_name: defaults.model_name || '',
    provider_id: defaults.provider_id || '',
    style: 'minimal',
    extras: '',
    format: [],
  }
}

export type HistorySyncStatus = 'idle' | 'ok' | 'error'

interface TaskStore {
  tasks: Task[]
  hydrated: boolean
  syncStatus: HistorySyncStatus
  /** 点底栏「新建」时会加一，创建页看到它变了就清空表单 */
  createFormTick: number
  setHydrated: () => void
  setSyncStatus: (status: HistorySyncStatus) => void
  requestNewNote: () => void
  addPendingTask: (taskId: string, platform: string, formData: TaskFormData) => void
  /** 一次加多条待处理任务（收藏夹批量入队用），只触发一次列表更新与落盘 */
  addPendingTasks: (
    items: { taskId: string; platform: string; formData: TaskFormData }[],
  ) => void
  updateTaskContent: (id: string, data: Partial<Omit<Task, 'id' | 'createdAt'>>) => void
  mergeServerTask: (
    detail: HistoryDetail,
    defaults: { model_name: string; provider_id: string },
  ) => void
  pruneSyncedTasks: (serverIds: string[]) => void
  removeTask: (id: string) => Promise<void>
  clearTasks: () => void
  retryTask: (id: string, payload?: GenerateNotePayload) => Promise<void>
}

/**
 * 全部笔记任务，存在浏览器本地的 IndexedDB 里，键名和数据结构都跟桌面端一样。
 * 其他设备生成的历史记录也会同步过来，所以换哪台设备都能看到全部笔记。
 */

// 删除墓碑：刚删掉的任务如果被运行中的旧逻辑（轮询 / persist 旧快照）写回来，这里统一拦掉。
// 内存级即可：应用重启后管线都已不存在，不会再有写回源。
const deletedTaskIds = new Set<string>()
let taskStoreWriteChain: Promise<void> = Promise.resolve()

export const useTaskStore = create<TaskStore>()(
  persist(
    (setState, getState) => ({
      tasks: [],
      hydrated: false,
      syncStatus: 'idle',
      createFormTick: 0,
      setHydrated: () => setState({ hydrated: true }),
      setSyncStatus: status => setState({ syncStatus: status }),
      requestNewNote: () =>
        setState(state => ({
          createFormTick: state.createFormTick + 1,
        })),

      addPendingTask: (taskId, platform, formData) =>
        setState(state => ({
          tasks: [
            {
              formData,
              id: taskId,
              status: 'PENDING',
              markdown: '',
              platform,
              transcript: emptyTranscript(),
              createdAt: new Date().toISOString(),
              audioMeta: emptyAudioMeta(),
              statusMessage: '',
              remoteUpdatedAt: 0,
            } as Task,
            ...state.tasks,
          ],
        })),

      addPendingTasks: items =>
        setState(state => {
          if (items.length === 0) return state
          const createdAt = new Date().toISOString()
          const created = items.map(it => ({
            formData: it.formData,
            id: it.taskId,
            status: 'PENDING',
            markdown: '',
            platform: it.platform,
            transcript: emptyTranscript(),
            createdAt,
            audioMeta: emptyAudioMeta(),
            statusMessage: '',
            remoteUpdatedAt: 0,
          }))
          return {
            tasks: [...(created as Task[]), ...state.tasks],
          }
        }),

      updateTaskContent: (id, data) =>
        setState(state => ({
          // 已删除的任务顺手清掉任何残留副本，防止删除后又被旧数据带回来
          tasks: state.tasks
            .filter(task => !deletedTaskIds.has(task.id))
            .map(task => {
            if (task.id !== id) return task
            if (task.status === 'SUCCESS' && data.status === 'SUCCESS') return task

            // 兼容老数据：markdown 还是字符串时，把它包成版本数组
            if (typeof data.markdown === 'string') {
              const prev = task.markdown
              const newVersion: MarkdownVersion = {
                ver_id: `${task.id}-${uuidv4()}`,
                content: data.markdown,
                style: task.formData.style || '',
                model_name: task.formData.model_name || '',
                created_at: new Date().toISOString(),
              }

              let updatedMarkdown: MarkdownVersion[]
              if (Array.isArray(prev)) {
                updatedMarkdown = [newVersion, ...prev]
              } else {
                updatedMarkdown = [
                  newVersion,
                  ...(typeof prev === 'string' && prev
                    ? [
                        {
                          ver_id: `${task.id}-${uuidv4()}`,
                          content: prev,
                          style: task.formData.style || '',
                          model_name: task.formData.model_name || '',
                          created_at: new Date().toISOString(),
                        },
                      ]
                    : []),
                ]
              }

              return { ...task, ...data, markdown: updatedMarkdown }
            }

            return { ...task, ...data }
          }),
        })),

      mergeServerTask: (detail, defaults) =>
        setState(state => {
          const existing = state.tasks.find(t => t.id === detail.id)
          if (existing?.remoteUpdatedAt && detail.updatedAt < existing.remoteUpdatedAt) {
            return state
          }

          const baseForm = buildBaseFormData(detail, defaults)

          if (!existing) {
            const task: Task = {
              id: detail.id,
              status: detail.status,
              markdown: detail.markdown || '',
              transcript: detail.transcript || emptyTranscript(),
              audioMeta: detail.audio_meta || emptyAudioMeta(),
              createdAt: detail.createdAt || new Date().toISOString(),
              formData: baseForm,
              platform: baseForm.platform,
              statusMessage: detail.message || '',
              remoteUpdatedAt: detail.updatedAt,
            }
            return {
              tasks: [task, ...state.tasks].sort(
                (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
              ),
            }
          }

          const formData: TaskFormData = { ...baseForm, ...existing.formData }
          if (!formData.model_name && baseForm.model_name) formData.model_name = baseForm.model_name
          if (!formData.provider_id && baseForm.provider_id) {
            formData.provider_id = baseForm.provider_id
          }
          if (!formData.video_url && baseForm.video_url) formData.video_url = baseForm.video_url
          if (!formData.platform) formData.platform = baseForm.platform

          const localLatest = Array.isArray(existing.markdown)
            ? existing.markdown[0]?.content || ''
            : existing.markdown || ''

          let nextMarkdown = existing.markdown
          if (detail.markdown && detail.markdown !== localLatest) {
            const newVersion: MarkdownVersion = {
              ver_id: `${existing.id}-${uuidv4()}`,
              content: detail.markdown,
              style: formData.style || 'minimal',
              model_name: formData.model_name || '',
              created_at: detail.updatedAt
                ? new Date(detail.updatedAt * 1000).toISOString()
                : new Date().toISOString(),
            }
            const prev = existing.markdown
            const prevVersions: MarkdownVersion[] = Array.isArray(prev)
              ? prev
              : prev
                ? [
                    {
                      ver_id: `${existing.id}-${uuidv4()}`,
                      content: prev,
                      style: existing.formData.style || '',
                      model_name: existing.formData.model_name || '',
                      created_at: existing.createdAt,
                    },
                  ]
                : []
            nextMarkdown = [newVersion, ...prevVersions]
          }

          const nextTranscript =
            detail.transcript &&
            (detail.transcript.segments?.length || detail.transcript.full_text)
              ? detail.transcript
              : existing.transcript
          const nextAudio =
            detail.audio_meta && Object.keys(detail.audio_meta).length
              ? detail.audio_meta
              : existing.audioMeta

          let nextStatus = detail.status
          let nextMessage = detail.message || ''
          // 本机已经有成功的笔记时，不因为服务端一时的中间状态把它降级
          if (
            existing.status === 'SUCCESS' &&
            localLatest &&
            detail.status !== 'SUCCESS' &&
            detail.status !== 'FAILED'
          ) {
            nextStatus = 'SUCCESS'
            nextMessage = ''
          }

          const updated: Task = {
            ...existing,
            formData,
            markdown: nextMarkdown,
            transcript: nextTranscript,
            audioMeta: nextAudio,
            status: nextStatus,
            statusMessage:
              nextMessage || (nextStatus === existing.status ? existing.statusMessage : ''),
            remoteUpdatedAt: detail.updatedAt,
            platform: existing.platform || formData.platform,
          }
          return {
            tasks: state.tasks.map(t => (t.id === existing.id ? updated : t)),
          }
        }),

      pruneSyncedTasks: serverIds =>
        setState(state => {
          const ids = new Set(serverIds)
          const tasks = state.tasks.filter(t => {
            // 只删已经从服务端同步过的任务，本机刚建还没上传的留着
            if (!t.remoteUpdatedAt || t.remoteUpdatedAt <= 0) return true
            return ids.has(t.id)
          })
          if (tasks.length === state.tasks.length) return state
          return { tasks }
        }),

      retryTask: async (id, payload) => {
        const task = getState().tasks.find(t => t.id === id)
        if (!task) throw new Error('任务不存在')
        const baseForm = (payload || task.formData) as GenerateNotePayload
        if (isStandaloneApp()) {
          // 独立 App：先确认本机 Key 和模型能用，再放回队列排队执行
          const resolved = applyAndroidPayload({ ...baseForm, task_id: id })
          const stored = stripSecrets(resolved)
          setState(state => ({
            tasks: state.tasks.map(t =>
              t.id === id
                ? { ...t, formData: stored as any, status: 'PENDING', statusMessage: '' }
                : t,
            ),
          }))
          createPendingTask(stored)
          useQueueStore.getState().addEntry(id, stored)
          return
        }
        const submitPayload = isAndroidMode
          ? applyAndroidPayload({ ...baseForm, task_id: id })
          : { ...baseForm, task_id: id }
        await generateNote(submitPayload)
        const storedForm = stripSecrets(submitPayload)
        setState(state => ({
          tasks: state.tasks.map(t =>
            t.id === id
              ? { ...t, formData: storedForm as any, status: 'PENDING', statusMessage: '' }
              : t,
          ),
        }))
      },

      removeTask: async id => {
        // 记墓碑：运行中任务的后台管线 / 在途轮询可能在删除后把旧数据写回来，统一拦掉
        deletedTaskIds.add(id)
        setState(state => ({
          tasks: state.tasks.filter(t => t.id !== id),
        }))
        if (useNoteSelection.getState().selectedTaskId === id) {
          useNoteSelection.getState().selectTask(null)
        }
        if (isStandaloneApp()) {
          useQueueStore.getState().removeEntry(id)
          clearTaskLocal(id)
          return
        }
        // 服务端那条也删掉，不然别的设备会把它同步回来
        deleteHistoryTask(id).catch(() => {
          /* 历史服务连不上就算了，反正本机已经删了 */
        })
      },

      clearTasks: () => {
        setState({ tasks: [] })
        useNoteSelection.getState().selectTask(null)
      },
    }),
    {
      name: 'task-storage',
      storage: createJSONStorage(() => ({
        getItem: async (name: string): Promise<string | null> => {
          const value = await get(name)
          return value ?? null
        },
        setItem: (name: string, value: string): Promise<void> => {
          // 串行落盘：并发 setState 时禁止旧快照后写到盘上，把刚删除的任务盖回来
          taskStoreWriteChain = taskStoreWriteChain
            .then(() => set(name, value))
            .catch(() => {
              /* 写失败留给下一次 */
            })
          return taskStoreWriteChain
        },
        removeItem: async (name: string): Promise<void> => {
          await del(name)
        },
      })),
      partialize: state => ({ tasks: state.tasks }),
      onRehydrateStorage: () => state => {
        state?.setHydrated?.()
      },
    },
  ),
)
