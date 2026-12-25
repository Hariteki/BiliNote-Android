import { invoke, type NativeHttpResult } from './native'
import {
  buildMergeMessages,
  buildMessages,
  chunkContent,
  estimateMessagesSize,
  type ContentMessage,
  type LocalProvider,
  type LocalSegment,
  type PromptOptions,
} from './prompts'

export function normalizeBaseUrl(url: string): string {
  return (url || '').trim().replace(/\/+$/, '')
}

function extractErrorMessage(body: string, status: number): string {
  const raw = body || ''
  try {
    const json = JSON.parse(raw)
    const msg =
      json?.error?.message ||
      json?.message ||
      json?.msg ||
      (typeof json?.detail === 'string' ? json.detail : '') ||
      (Array.isArray(json?.detail) ? json.detail.map((d: any) => d?.msg || '').join('；') : '')
    if (msg) return String(msg)
  } catch {
    /* 非 JSON 响应 */
  }
  const trimmed = raw.trim()
  if (trimmed) return trimmed.slice(0, 300)
  return `请求失败 (HTTP ${status})`
}

function isRetryable(status: number, message: string): boolean {
  if ([0, 408, 409, 429, 500, 502, 503, 504, 524].includes(status)) return true
  const m = message.toLowerCase()
  return (
    m.includes('timeout') ||
    m.includes('timed out') ||
    m.includes('rate limit') ||
    m.includes('connection') ||
    m.includes('service unavailable') ||
    m.includes('bad_response_status_code')
  )
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function extractContent(data: any): string {
  const message = data?.choices?.[0]?.message
  let content = message?.content
  if (Array.isArray(content)) {
    content = content
      .map((part: any) => (typeof part === 'string' ? part : part?.text || ''))
      .join('')
  }
  if (typeof content !== 'string') content = ''
  return content.trim()
}

export interface ChatCompletionOptions {
  timeoutMs?: number
  maxRetries?: number
  temperature?: number
}

/** 调用 OpenAI 兼容的 chat/completions（经原生 HTTP 桥，绕过 WebView CORS） */
export async function chatCompletion(
  provider: LocalProvider,
  model: string,
  messages: ContentMessage[],
  options: ChatCompletionOptions = {},
): Promise<string> {
  const baseUrl = normalizeBaseUrl(provider.base_url)
  const apiKey = (provider.api_key || '').trim()
  if (!baseUrl) throw new Error('API 地址未配置')
  if (!apiKey) throw new Error('API Key 未配置')

  const url = `${baseUrl}/chat/completions`
  const timeoutMs = options.timeoutMs ?? 420000
  const maxAttempts = options.maxRetries ?? 3
  const isAnthropic = (provider.type || '').toLowerCase() === 'anthropic'
  let temperature: number | null =
    options.temperature === null || isAnthropic ? null : (options.temperature ?? 0.7)
  // Anthropic OpenAI 兼容层要求 max_tokens；部分兼容服务也会显式要求
  let maxTokens: number | null = isAnthropic ? 16384 : null
  let lastError = '模型请求失败'

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const payload: any = { model, messages }
    if (temperature !== null) payload.temperature = temperature
    if (maxTokens !== null) payload.max_tokens = maxTokens

    let result: NativeHttpResult
    try {
      result = await invoke<NativeHttpResult>('http', {
        method: 'POST',
        url,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        timeoutMs,
      })
    } catch (err: any) {
      // 桥接层异常（极少见）
      lastError = err?.message || '网络请求失败'
      if (attempt < maxAttempts - 1) {
        await sleep(1500 * Math.pow(2, attempt))
        continue
      }
      throw new Error(lastError)
    }

    if (result.status >= 200 && result.status < 300) {
      let data: any
      try {
        data = JSON.parse(result.body || '{}')
      } catch {
        throw new Error('模型返回了无法解析的数据')
      }
      const content = extractContent(data)
      if (!content) {
        // 某些推理模型把内容放在 reasoning_content；若无 content 再兜底一次
        const reasoning = data?.choices?.[0]?.message?.reasoning_content
        if (typeof reasoning === 'string' && reasoning.trim()) return reasoning.trim()
        throw new Error('模型返回内容为空')
      }
      return content
    }

    const msg = extractErrorMessage(result.body || result.error || '', result.status)
    lastError = msg

    // 新模型不接受自定义 temperature：去掉后立即重试（不消耗额外重试次数）
    if (
      temperature !== null &&
      /temperature/i.test(msg) &&
      /(does not support|unsupported|only the default|invalid|must be|below|less than)/i.test(msg)
    ) {
      temperature = null
      attempt -= 1
      continue
    }

    // 少数兼容服务要求必须携带 max_tokens：补上后重试
    if (maxTokens === null && /max_tokens/i.test(msg) && /(required|missing|must|expected)/i.test(msg)) {
      maxTokens = 16384
      attempt -= 1
      continue
    }

    if (attempt < maxAttempts - 1 && isRetryable(result.status, msg)) {
      await sleep(1500 * Math.pow(2, attempt))
      continue
    }
    throw new Error(msg)
  }
  throw new Error(lastError)
}

export interface SummarizeOptions {
  provider: LocalProvider
  model: string
  title: string
  tags: string | string[]
  segments: LocalSegment[]
  images?: string[]
  formats?: string[]
  style?: string
  extras?: string
  maxRequestBytes?: number
  maxImagesPerRequest?: number
  onProgress?: (message: string) => void
}

/** 分片生成 Markdown 笔记；长视频多片时再合并 */
export async function summarizeNote(options: SummarizeOptions): Promise<string> {
  const maxBytes = options.maxRequestBytes ?? 12 * 1024 * 1024
  const maxImages = options.maxImagesPerRequest ?? 10
  const promptOpts: PromptOptions = {
    title: options.title,
    tags: options.tags,
    formats: options.formats,
    style: options.style,
    extras: options.extras,
  }
  const segments = (options.segments || []).map(s => ({
    start: Number(s.start) || 0,
    end: Number(s.end) || 0,
    text: String(s.text || ''),
  }))
  const images = options.images || []

  let chunks
  try {
    chunks = chunkContent(segments, images, promptOpts, maxBytes, maxImages)
  } catch {
    // 图片过大时退回纯文本分片
    chunks = chunkContent(segments, [], promptOpts, maxBytes, maxImages)
  }
  if (!chunks.length) chunks = [{ segments, images: [] }]

  const partials: string[] = []
  for (let i = 0; i < chunks.length; i++) {
    options.onProgress?.(
      chunks.length > 1
        ? `正在生成笔记 ${i + 1}/${chunks.length}…`
        : '正在生成笔记…',
    )
    const messages = buildMessages({
      ...promptOpts,
      segments: chunks[i].segments,
      images: chunks[i].images,
    })
    const text = await chatCompletion(options.provider, options.model, messages, {
      timeoutMs: 420000,
    })
    if (text) partials.push(text)
  }
  if (!partials.length) throw new Error('模型未返回笔记内容')
  if (partials.length === 1) return partials[0]

  let current = partials
  for (let round = 1; round <= 10 && current.length > 1; round++) {
    const groups: string[][] = []
    let group: string[] = []
    for (const partial of current) {
      const candidate = [...group, partial]
      if (estimateMessagesSize(buildMergeMessages(candidate)) <= maxBytes) {
        group = candidate
      } else {
        if (group.length) groups.push(group)
        group = [partial]
      }
    }
    if (group.length) groups.push(group)
    if (groups.length === current.length) {
      groups.length = 0
      for (let i = 0; i < current.length; i += 4) groups.push(current.slice(i, i + 4))
    }
    const next: string[] = []
    for (let i = 0; i < groups.length; i++) {
      if (groups[i].length === 1) {
        next.push(groups[i][0])
        continue
      }
      options.onProgress?.(`正在合并笔记片段（第 ${round} 轮 ${i + 1}/${groups.length}）…`)
      const merged = await chatCompletion(options.provider, options.model, buildMergeMessages(groups[i]), {
        timeoutMs: 420000,
      })
      if (merged) next.push(merged)
    }
    current = next
  }
  return current[0]
}
