import { request } from './client'
import type {
  ChatMessage,
  ChatSource,
  DeployStatus,
  EnabledModel,
  IndexStatus,
  ModelStatus,
  ModelsStatusResponse,
  Provider,
  ProxyConfig,
  SysHealth,
  Task,
  TaskStatus,
  TranscriberConfig,
  UpstreamModel,
} from '../types'

/* ---------------- 系统 / 监控 ---------------- */

export const sysCheck = () => request<null>('/sys_check', { timeout: 5000 })
export const getSysHealth = () => request<SysHealth>('/sys_health')
export const getDeployStatus = () => request<DeployStatus>('/deploy_status')

/* ---------------- 笔记生成 / 任务 ---------------- */

export interface ProviderOverridePayload {
  base_url: string
  api_key: string
  name?: string
  type?: string
}

export interface GenerateNotePayload {
  video_url: string
  platform: string
  quality: string
  model_name: string
  provider_id: string
  task_id?: string
  format: string[]
  style: string
  extras?: string
  screenshot?: boolean
  link?: boolean
  video_understanding?: boolean
  video_interval?: number
  grid_size: number[]
  /** 安卓版：这次用哪个服务商（用户自己的 Key），不会存进后端数据库 */
  provider_override?: ProviderOverridePayload
  /** 安卓版：这次用哪家把语音转成文字：bcut、local（本地离线）、openai 或 groq */
  transcriber_type?: string
  /** 安卓版：语音转文字用的 Key（Groq 或 OpenAI 的） */
  transcriber_api_key?: string
  /** 安卓版：选 OpenAI 转写时用的接口地址 */
  transcriber_base_url?: string
}

export const generateNote = (data: GenerateNotePayload) =>
  request<{ task_id: string }>('/generate_note', { method: 'POST', body: data, timeout: 30000 })

export const deleteTask = (data: { video_id: string; platform: string }) =>
  request<any>('/delete_task', { method: 'POST', body: data })

export interface TaskStatusResponse {
  status: TaskStatus
  message?: string
  task_id?: string
  result?: {
    markdown: string
    transcript: Task['transcript']
    audio_meta: Task['audioMeta']
    no_audio?: boolean
  }
}

export const getTaskStatus = (taskId: string) =>
  request<TaskStatusResponse>(`/task_status/${taskId}`, { timeout: 15000 })

export const uploadFile = (formData: FormData) =>
  request<{ url: string }>('/upload', { method: 'POST', body: formData, isForm: true, timeout: 600000 })

export const imageProxyUrl = (url: string) => {
  // 独立 App 没有后端图片代理，直接用原链接
  if (typeof window !== 'undefined' && (window as any).BiliNoteAndroid?.isStandalone?.()) {
    return url
  }
  return `/api/image_proxy?url=${encodeURIComponent(url)}`
}

/* ---------------- 各设备共用的历史记录 ---------------- */

export interface HistorySummary {
  id: string
  status: TaskStatus
  message: string
  createdAt: string
  updatedAt: number
  title: string
  platform: string
  cover_url: string
  duration: number
  video_id: string
  has_result: boolean
}

export interface HistoryDetail {
  id: string
  status: TaskStatus
  message: string
  createdAt: string
  updatedAt: number
  markdown: string
  transcript: Task['transcript']
  audio_meta: Task['audioMeta']
}

export const fetchHistoryList = () => request<HistorySummary[]>('/history/tasks', { timeout: 12000 })

export const fetchHistoryDetail = (taskId: string) =>
  request<HistoryDetail>(`/history/tasks/${encodeURIComponent(taskId)}`, { timeout: 30000 })

export const deleteHistoryTask = (taskId: string) =>
  request<{ removed: number }>(`/history/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' })

/* ---------------- AI 问答 ---------------- */

export const indexTask = (taskId: string) =>
  request<any>('/chat/index', { method: 'POST', body: { task_id: taskId } })

export const getChatStatus = (taskId: string) =>
  request<{ indexed: boolean; status: IndexStatus }>(
    `/chat/status?task_id=${encodeURIComponent(taskId)}`,
  )

export const askQuestion = (data: {
  task_id: string
  question: string
  history: { role: string; content: string }[]
  provider_id: string
  model_name: string
  provider_override?: ProviderOverridePayload
}) =>
  request<{ answer: string; sources: ChatSource[] }>('/chat/ask', {
    method: 'POST',
    body: data,
    timeout: 120000,
  })

/* ---------------- 模型供应商 / 模型 ---------------- */

export const getAllProviders = () => request<Provider[]>('/get_all_providers')
export const getProviderById = (id: string) => request<Provider>(`/get_provider_by_id/${id}`)
export const addProvider = (data: {
  name: string
  api_key: string
  base_url: string
  logo?: string
  type?: string
}) => request<string>('/add_provider', { method: 'POST', body: data })
export const updateProvider = (data: {
  id: string
  name?: string
  api_key?: string
  base_url?: string
  logo?: string
  type?: string
  enabled?: number
}) => request<any>('/update_provider', { method: 'POST', body: data })

export const testConnection = (data: { id: string; model?: string }) =>
  request<any>('/connect_test', { method: 'POST', body: data, timeout: 30000 })

export const fetchProviderModels = (providerId: string) =>
  request<{ models?: (UpstreamModel | string)[]; error?: string } | (UpstreamModel | string)[]>(
    `/model_list/${providerId}`,
    { timeout: 30000 },
  )

/* ---------------- 安卓版：直接用用户自己的 Key 试模型，不存到后端 ---------------- */

export const fetchProviderModelsDirect = (data: {
  base_url: string
  api_key: string
  name?: string
}) =>
  request<{ models?: (UpstreamModel | string)[]; fallback?: boolean }>('/provider_models', {
    method: 'POST',
    body: data,
    timeout: 30000,
  })

export const testProviderDirect = (data: {
  base_url: string
  api_key: string
  model: string
  name?: string
}) => request<any>('/test_provider', { method: 'POST', body: data, timeout: 30000 })

export const fetchEnabledModelsByProvider = (providerId: string) =>
  request<EnabledModel[]>(`/model_enable/${providerId}`)

export const fetchEnabledModels = () => request<EnabledModel[]>('/model_list')

export const addModel = (data: { provider_id: string; model_name: string }) =>
  request<any>('/models', { method: 'POST', body: data })

export const deleteModel = (modelId: number) => request<any>(`/models/delete/${modelId}`)

/* ---------------- 转写配置 ---------------- */

export const getTranscriberConfig = () => request<TranscriberConfig>('/transcriber_config')

export const updateTranscriberConfig = (data: {
  transcriber_type: string
  whisper_model_size?: string
}) => request<any>('/transcriber_config', { method: 'POST', body: data })

export const getTranscriberModelsStatus = () =>
  request<ModelsStatusResponse>('/transcriber_models_status')

export const downloadTranscriberModel = (data: { model_size: string; transcriber_type?: string }) =>
  request<any>('/transcriber_download', { method: 'POST', body: data })

export const listWhisperModels = () =>
  request<{ builtin: Record<string, string>; custom: Record<string, string> }>('/whisper_models')

export const addWhisperModel = (data: { name: string; target: string }) =>
  request<any>('/whisper_models', { method: 'POST', body: data })

export const deleteWhisperModel = (name: string) =>
  request<any>(`/whisper_models/${encodeURIComponent(name)}`, { method: 'DELETE' })

/* ---------------- 下载配置 / 代理 / Cookie ---------------- */

export const getProxyConfig = () => request<ProxyConfig>('/proxy_config')

export const updateProxyConfig = (data: { enabled: boolean; url?: string }) =>
  request<ProxyConfig>('/proxy_config', { method: 'POST', body: data })

export const getDownloaderCookie = (platform: string) =>
  request<{ platform?: string; cookie?: string } | null>(`/get_downloader_cookie/${platform}`)

export const updateDownloaderCookie = (data: { platform: string; cookie: string }) =>
  request<any>('/update_downloader_cookie', { method: 'POST', body: data })

export type { ModelStatus, ChatMessage }
