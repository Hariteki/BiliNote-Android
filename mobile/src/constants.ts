export const noteFormats = [
  { label: '目录', value: 'toc' },
  { label: '原片跳转', value: 'link' },
  { label: '原片截图', value: 'screenshot' },
  { label: 'AI总结', value: 'summary' },
] as const

export const noteStyles = [
  { label: '精简', value: 'minimal' },
  { label: '详细', value: 'detailed' },
  { label: '教程', value: 'tutorial' },
  { label: '学术', value: 'academic' },
  { label: '小红书', value: 'xiaohongshu' },
  { label: '生活向', value: 'life_journal' },
  { label: '任务导向', value: 'task_oriented' },
  { label: '商业风格', value: 'business' },
  { label: '会议纪要', value: 'meeting_minutes' },
] as const

export const videoPlatforms = [
  { label: '哔哩哔哩', value: 'bilibili', icon: 'live_tv' },
  { label: 'YouTube', value: 'youtube', icon: 'smart_display' },
  { label: '抖音', value: 'douyin', icon: 'music_video' },
  { label: '快手', value: 'kuaishou', icon: 'video_library' },
  { label: '本地视频', value: 'local', icon: 'folder_open' },
] as const

export const platformLabel: Record<string, string> = {
  bilibili: '哔哩哔哩',
  youtube: 'YouTube',
  douyin: '抖音',
  kuaishou: '快手',
  local: '本地视频',
}

export function detectPlatform(url: string): string | null {
  const s = url.toLowerCase()
  if (s.includes('bilibili.com') || s.includes('b23.tv')) return 'bilibili'
  if (s.includes('youtube.com') || s.includes('youtu.be')) return 'youtube'
  if (s.includes('douyin.com')) return 'douyin'
  if (s.includes('kuaishou.com')) return 'kuaishou'
  return null
}

export const styleLabel = (value?: string) =>
  noteStyles.find(s => s.value === value)?.label || value || ''

export const providerIcon = (logo?: string, name?: string): string => {
  const key = `${logo || ''} ${name || ''}`.toLowerCase()
  if (key.includes('openai')) return 'auto_awesome'
  if (key.includes('deepseek')) return 'psychology'
  if (key.includes('qwen') || key.includes('通义')) return 'hub'
  if (key.includes('claude')) return 'auto_awesome_mosaic'
  if (key.includes('gemini')) return 'star'
  if (key.includes('groq')) return 'bolt'
  if (key.includes('openrouter')) return 'route'
  if (key.includes('ollama')) return 'dns'
  return 'smart_toy'
}

/* ---------------- 安卓版：云服务商预设（用户自带 API Key） ---------------- */

export interface CloudProviderPreset {
  id: string
  name: string
  logo: string
  baseUrl: string
  /** 预设推荐的视觉模型；接口拉取失败时作为兜底展示 */
  models: string[]
  hint?: string
  /** 根据 API Key 前缀自动识别服务商（可识别时优先） */
  keyPrefixes?: string[]
}

/**
 * 2026-12 已核对官方文档的 OpenAI 兼容接入模板：
 * - OpenAI: https://platform.openai.com/docs/models（gpt-5.5/gpt-5.4 系列均支持文本+图片输入）
 * - Anthropic: https://platform.claude.com/docs/en/cli-sdks-libraries/libraries/openai-sdk（base https://api.anthropic.com/v1/）
 * - DeepSeek: https://api-docs.deepseek.com/guides/vision（deepseek-flash 支持视觉；deepseek-v4-pro 不支持）
 * - 通义千问: https://help.aliyun.com/zh/model-studio/qwen-vl-compatible-with-openai（旧域名仍可用）
 * - Gemini: https://ai.google.dev/gemini-api/docs/openai（base https://generativelanguage.googleapis.com/v1beta/openai/）
 * - Groq: https://console.groq.com/docs/vision（qwen/qwen3.8-27b，单请求最多 3 张图片）
 * - OpenRouter: https://openrouter.ai/docs（模型列表动态获取）
 */
export const cloudProviderPresets: CloudProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    logo: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.4-nano'],
    hint: '在 platform.openai.com 创建 API Key；gpt-5.4 系列支持视觉识别',
    keyPrefixes: ['sk-proj-'],
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    logo: 'Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    models: ['claude-opus-5-6', 'claude-sonnet-4-6'],
    hint: '在 platform.claude.com 创建 API Key（sk-ant- 开头）；通过官方 OpenAI 兼容层调用',
    keyPrefixes: ['sk-ant-'],
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    logo: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    models: ['gemini-3.8-flash'],
    hint: '在 Google AI Studio 创建 API Key（AIza 开头）',
    keyPrefixes: ['AIza'],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    logo: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    models: ['deepseek-flash'],
    hint: '在 platform.deepseek.com 创建 API Key；deepseek-flash 支持视觉（deepseek-v4-pro 不支持）',
  },
  {
    id: 'qwen',
    name: '通义千问 Qwen',
    logo: 'Qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen3.8-flash', 'qwen4-max', 'qwen3-vl-plus', 'qwen-vl-max'],
    hint: '在阿里云百炼控制台创建 API Key；qwen3.8-flash / qwen4-max / qwen-vl 系列支持视觉',
  },
  {
    id: 'groq',
    name: 'Groq',
    logo: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: ['qwen/qwen3.8-27b'],
    hint: '在 console.groq.com 创建 API Key（gsk_ 开头）；同一个 Key 也可用于 Groq 语音转写',
    keyPrefixes: ['gsk_'],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    logo: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [],
    hint: '在 openrouter.ai 创建 API Key（sk-or-v1- 开头）；聚合大量视觉模型',
    keyPrefixes: ['sk-or-v1-'],
  },
  {
    id: 'custom',
    name: '自定义',
    logo: 'custom',
    baseUrl: '',
    models: [],
    hint: '',
  },
]

export function getCloudPreset(presetId: string): CloudProviderPreset | undefined {
  return cloudProviderPresets.find(p => p.id === presetId)
}

/** 根据 API Key 前缀推测服务商（仅用于可明确识别的前缀） */
export function detectProviderByKey(rawKey: string): string | null {
  const key = (rawKey || '').trim()
  if (!key) return null
  if (key.startsWith('sk-ant-')) return 'anthropic'
  if (key.startsWith('sk-or-v1-')) return 'openrouter'
  if (key.startsWith('gsk_')) return 'groq'
  if (key.startsWith('AIza')) return 'gemini'
  return null
}

/** 兼容旧引用：所有可选模型都会经过真实视觉探测，这里不再靠模型名判断 */
export function modelSupportsVision(modelName: string): boolean {
  return !!modelName
}

export const androidTranscriberOptions = [
  { value: 'bcut', label: '必剪' },
  { value: 'openai', label: 'OpenAI 语音转写' },
  { value: 'groq', label: 'Groq 语音转写' },
] as const

export interface TaskPhase {
  key: string
  label: string
  historyLabel: string
  loadingTitle: string
  desc: string
}

/** 与后端 TaskStatus 一一对应的真实生成阶段（顺序即执行顺序） */
export const taskPhases: TaskPhase[] = [
  {
    key: 'PENDING',
    label: '排队等待',
    historyLabel: '排队中',
    loadingTitle: '任务排队中…',
    desc: '任务已进入后台串行队列，前一个任务完成后会自动开始',
  },
  {
    key: 'PARSING',
    label: '解析链接与字幕',
    historyLabel: '解析链接',
    loadingTitle: '正在解析视频信息…',
    desc: '正在解析视频元信息，并优先尝试获取平台字幕',
  },
  {
    key: 'DOWNLOADING',
    label: '下载视频与画面',
    historyLabel: '下载视频',
    loadingTitle: '正在下载视频与画面…',
    desc: '正在下载视频/音频并生成视频理解画面（视频较长时耗时较久）',
  },
  {
    key: 'TRANSCRIBING',
    label: '转写音频',
    historyLabel: '转写音频',
    loadingTitle: '正在转写音频…',
    desc: '平台无字幕时，正在使用本地 Whisper 模型将音频转写为文字',
  },
  {
    key: 'SUMMARIZING',
    label: 'AI 总结内容',
    historyLabel: 'AI 总结',
    loadingTitle: '正在生成笔记内容…',
    desc: '正在调用大模型总结内容（当前思考强度较高时耗时较长）',
  },
  {
    key: 'SAVING',
    label: '保存笔记',
    historyLabel: '保存中',
    loadingTitle: '正在保存笔记…',
    desc: '正在保存笔记内容、转写结果与截图',
  },
]

export function phaseForStatus(status?: string): TaskPhase {
  return taskPhases.find(p => p.key === status) || taskPhases[0]
}

export function phaseIndexForStatus(status?: string): number {
  const index = taskPhases.findIndex(p => p.key === status)
  return index >= 0 ? index : 0
}

export function formatDateTime(input?: string | Date): string {
  if (!input) return ''
  const d = typeof input === 'string' ? new Date(input) : input
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
