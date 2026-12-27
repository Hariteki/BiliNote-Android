export type TaskStatus =
  | 'PENDING'
  | 'PARSING'
  | 'DOWNLOADING'
  | 'TRANSCRIBING'
  | 'SUMMARIZING'
  | 'SAVING'
  | 'SUCCESS'
  | 'FAILED'

export interface Segment {
  start: number
  end: number
  text: string
  speaker?: string
}

export interface Transcript {
  full_text: string
  language: string
  raw: any
  segments: Segment[]
}

export interface AudioMeta {
  cover_url: string
  duration: number
  file_path: string
  platform: string
  raw_info: any
  title: string
  video_id: string
}

export interface MarkdownVersion {
  ver_id: string
  content: string
  style: string
  model_name: string
  created_at: string
}

export interface TaskFormData {
  video_url: string
  platform: string
  quality: string
  model_name: string
  provider_id: string
  style?: string
  extras?: string
  format?: string[]
  video_understanding?: boolean
  video_interval?: number
  grid_size?: number[]
  screenshot?: boolean
  link?: boolean
  /** 排队时先拿来显示的标题、封面和时长，来自收藏夹，解析完会被真实信息替换 */
  _favTitle?: string
  _favCover?: string
  _favDuration?: number
}

export interface Task {
  id: string
  markdown: string | MarkdownVersion[]
  transcript: Transcript
  status: TaskStatus
  audioMeta: AudioMeta
  createdAt: string
  formData: TaskFormData
  platform?: string
  statusMessage?: string
  /** 视频没有音轨，笔记是靠画面识别出来的 */
  noAudio?: boolean
  /** 服务端那条记录最后更新的时间（单位秒），用来判断别的设备有没有更新过 */
  remoteUpdatedAt?: number
}

export interface Provider {
  id: string
  name: string
  logo: string
  type: string
  enabled: number
  base_url: string
  api_key: string
  created_at?: string
}

export interface EnabledModel {
  id: number
  provider_id?: string
  model_name: string
  created_at?: string
}

export interface UpstreamModel {
  id: string
  object?: string
  owned_by?: string
}

export interface TranscriberConfig {
  transcriber_type: string
  whisper_model_size: string
  available_types: { value: string; label: string }[]
  whisper_model_sizes: string[]
  whisper_builtin_models?: Record<string, string>
  whisper_custom_models?: Record<string, string>
  mlx_whisper_available: boolean
}

export interface ModelStatus {
  model_size: string
  downloaded: boolean
  downloading: boolean
  failed?: boolean
  error?: string
}

export interface ModelsStatusResponse {
  whisper: ModelStatus[]
  mlx_whisper: ModelStatus[]
  mlx_available: boolean
}

export interface ProxyConfig {
  enabled: boolean
  url: string
  effective: string
}

export interface SysHealth {
  backend: string
  ffmpeg: string
  db: string
  whisper_model: {
    size: string | null
    type: string | null
    downloaded: boolean
    checked: boolean
  }
}

export interface DeployStatus {
  backend: { status: string; port: number }
  cuda: {
    available: boolean
    torch_installed?: boolean
    version: string | null
    gpu_name: string | null
  }
  whisper: {
    model_size: string
    transcriber_type: string
    downloaded: boolean
  }
  ffmpeg: { available: boolean }
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  sources?: ChatSource[]
}

export interface ChatSource {
  text: string
  source_type: 'markdown' | 'transcript'
  section_title?: string
  start_time?: number
  end_time?: number
}

export type IndexStatus = 'idle' | 'indexing' | 'indexed' | 'failed'
