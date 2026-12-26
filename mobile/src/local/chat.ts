import { ApiError } from '../api/errors'
import { loadLocalResult } from './db'
import { chatCompletion } from './llm'
import type { LocalProvider } from './prompts'

interface Chunk {
  text: string
  source_type: 'markdown' | 'transcript'
  section_title?: string
  start_time?: number
  end_time?: number
}

function tokenize(input: string): string[] {
  const text = (input || '').toLowerCase()
  const tokens: string[] = []
  const latin: string[] = text.match(/[a-z0-9]+/g) || []
  tokens.push(...latin.filter(t => t.length >= 2))
  const cjkRuns: string[] = text.match(/[\u4e00-\u9fff]+/g) || []
  for (const run of cjkRuns) {
    if (run.length <= 2) {
      tokens.push(run)
    } else {
      for (let i = 0; i < run.length - 1; i++) tokens.push(run.slice(i, i + 2))
    }
  }
  return tokens
}

function splitMarkdown(markdown: string): Chunk[] {
  const chunks: Chunk[] = []
  const sections = (markdown || '').split(/\n(?=#{1,3}\s+)/)
  for (const raw of sections) {
    const text = raw.trim()
    if (!text) continue
    const titleMatch = text.match(/^#{1,3}\s+(.+)/)
    chunks.push({
      text: text.slice(0, 4000),
      source_type: 'markdown',
      section_title: titleMatch ? titleMatch[1].slice(0, 60) : undefined,
    })
  }
  return chunks
}

function splitTranscript(transcript: any): Chunk[] {
  const segments = Array.isArray(transcript?.segments) ? transcript.segments : []
  const chunks: Chunk[] = []
  let buffer: any[] = []
  let length = 0
  const flush = () => {
    if (!buffer.length) return
    chunks.push({
      text: buffer.map(s => s.text).join(' '),
      source_type: 'transcript',
      start_time: buffer[0].start,
      end_time: buffer[buffer.length - 1].end,
    })
    buffer = []
    length = 0
  }
  for (const seg of segments) {
    const text = String(seg?.text || '').trim()
    if (!text) continue
    buffer.push({ ...seg, text })
    length += text.length
    if (length >= 600) flush()
  }
  flush()
  return chunks
}

function rankChunks(chunks: Chunk[], question: string): Chunk[] {
  const queryTokens = tokenize(question)
  const uniqueQuery = Array.from(new Set(queryTokens))
  const scored = chunks.map((chunk, index) => {
    if (uniqueQuery.length === 0) return { chunk, score: 0, index }
    const chunkText = (chunk.text + ' ' + (chunk.section_title || '')).toLowerCase()
    let score = 0
    for (const token of uniqueQuery) {
      if (chunkText.includes(token)) score += token.length >= 3 ? 2 : 1
    }
    return { chunk, score, index }
  })
  const withScore = scored.filter(x => x.score > 0).sort((a, b) => b.score - a.score || a.index - b.index)
  if (withScore.length > 0) return withScore.slice(0, 8).map(x => x.chunk)
  return scored.slice(0, 8).map(x => x.chunk)
}

function buildContext(chunks: Chunk[]): string {
  return chunks
    .map(c => {
      if (c.source_type === 'markdown') return `[笔记 - ${c.section_title || '内容'}]\n${c.text}`
      const start = Math.floor(c.start_time || 0)
      const end = Math.floor(c.end_time || 0)
      return `[转写 - ${start}s~${end}s]\n${c.text}`
    })
    .join('\n\n')
}

export interface LocalAskRequest {
  task_id: string
  question: string
  history: { role: string; content: string }[]
  provider_override?: LocalProvider
  model_name: string
}

/** 本地问答：先从笔记和转写里找出相关片段，再交给用户自己配置的大模型回答 */
export async function localChatAsk(data: LocalAskRequest) {
  const result = await loadLocalResult(data.task_id)
  if (!result) throw new ApiError('没有找到这条笔记的内容，无法问答', 404)
  if (!data.provider_override || !data.provider_override.base_url || !data.provider_override.api_key) {
    throw new ApiError('请先在「设置 → AI 模型」配置云服务与 API Key', 400)
  }
  const chunks = [...splitMarkdown(result.markdown || ''), ...splitTranscript(result.transcript)]
  const top = rankChunks(chunks, data.question)
  const context = buildContext(top) || '（未检索到相关内容）'
  const title = result.audio_meta?.title || '视频笔记'

  const system = `你是一个视频笔记问答助手。下面是视频「${title}」的笔记与转写片段检索结果：

---
${context}
---

回答要求：
- 只依据上面的笔记与转写内容作答；内容不足时明确说明无法从笔记中确定
- 回答关于视频具体原话、细节时可引用时间点（秒）
- 请用中文回答，保持简洁准确`

  const messages: any[] = [{ role: 'system', content: system }]
  for (const msg of (data.history || []).slice(-20)) {
    if (msg && (msg.role === 'user' || msg.role === 'assistant') && msg.content) {
      messages.push({ role: msg.role, content: msg.content })
    }
  }
  messages.push({ role: 'user', content: data.question })

  const answer = await chatCompletion(data.provider_override, data.model_name, messages, {
    timeoutMs: 240000,
    temperature: 0.7,
  })

  const sources = top.map(c => ({
    text: c.text.slice(0, 200),
    source_type: c.source_type,
    ...(c.section_title ? { section_title: c.section_title } : {}),
    ...(c.start_time != null ? { start_time: c.start_time, end_time: c.end_time } : {}),
  }))
  return { answer, sources }
}
