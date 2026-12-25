import { ApiError } from '../api/errors'
import { cloudProviderPresets } from '../constants'
import { httpRequest } from './native'
import { chatCompletion, normalizeBaseUrl } from './llm'
import type { LocalProvider } from './prompts'
import { filterVisionModels, resolveProviderPresetKey } from './modelFilter'

function parseModalities(raw: any): string[] | null {
  if (Array.isArray(raw)) {
    const list = raw.map((x: any) => String(x).toLowerCase()).filter(Boolean)
    return list.length ? list : null
  }
  if (typeof raw === 'string') {
    const list = raw
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter(Boolean)
    return list.length ? list : null
  }
  return null
}

/** 解析模型列表并过滤掉不支持视觉的模型（优先使用接口返回的 input_modalities 元数据） */
function parseModels(body: string, providerName?: string): { ids: string[]; rawCount: number } {
  try {
    const json = JSON.parse(body || '{}')
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : []
    const entries = list
      .map((m: any) => {
        const id = typeof m === 'string' ? m : m?.id || m?.name
        if (typeof id !== 'string' || !id) return null
        const mods =
          parseModalities(m?.architecture?.input_modalities) ||
          parseModalities(m?.architecture?.modality) ||
          parseModalities(m?.input_modalities) ||
          parseModalities(m?.modalities)
        return { id, mods }
      })
      .filter(Boolean) as { id: string; mods: string[] | null }[]

    const ids: string[] = []
    const withoutMods: string[] = []
    const seen = new Set<string>()
    for (const entry of entries) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      if (entry.mods) {
        if (entry.mods.includes('image')) ids.push(entry.id)
      } else {
        withoutMods.push(entry.id)
      }
    }
    if (withoutMods.length) {
      ids.push(...filterVisionModels(providerName, withoutMods))
    }
    return { ids, rawCount: entries.length }
  } catch {
    return { ids: [], rawCount: 0 }
  }
}

function errorText(body: string, status: number): string {
  try {
    const json = JSON.parse(body || '{}')
    return String(json?.error?.message || json?.message || json?.msg || `请求失败 (HTTP ${status})`)
  } catch {
    return (body || '').slice(0, 200) || `请求失败 (HTTP ${status})`
  }
}

/** 本地实现：用用户自带 Key 拉取模型列表，失败时回退到预设清单 */
export async function localProviderModels(data: {
  base_url: string
  api_key: string
  name?: string
}): Promise<{ models: { id: string }[]; fallback?: boolean }> {
  const baseUrl = normalizeBaseUrl(data.base_url || '')
  const apiKey = (data.api_key || '').trim()
  if (!baseUrl || !apiKey) throw new ApiError('请填写 API 地址和 API Key', 400)

  const presetKey = resolveProviderPresetKey(data.name)
  const preset = cloudProviderPresets.find(p => p.id === presetKey)
  let models: string[] = []
  let rawCount = 0
  let lastError = ''
  try {
    const res = await httpRequest({
      method: 'GET',
      url: `${baseUrl}/models`,
      headers: { Authorization: `Bearer ${apiKey}` },
      timeoutMs: 20000,
    })
    if (res.status >= 200 && res.status < 300) {
      const parsed = parseModels(res.body, presetKey || data.name)
      models = parsed.ids
      rawCount = parsed.rawCount
    } else {
      lastError = errorText(res.body || res.error || '', res.status)
      // Key 明确错误时直接反馈，不要用预设掩盖
      if (res.status === 401 || res.status === 403) throw new ApiError(lastError, res.status)
    }
  } catch (err: any) {
    if (err instanceof ApiError) throw err
    lastError = err?.message || '网络请求失败'
  }

  if (models.length > 0) return { models: models.map(id => ({ id })) }
  if (rawCount > 0) lastError = '未找到支持视觉的模型，请更换服务商或模型'

  if (preset && preset.models.length > 0) {
    return { models: preset.models.map(id => ({ id })), fallback: true }
  }
  throw new ApiError(lastError || '未获取到模型列表，请手动填写模型名称', -1)
}

export async function localTestProvider(data: {
  base_url: string
  api_key: string
  model: string
  name?: string
}): Promise<null> {
  const baseUrl = normalizeBaseUrl(data.base_url || '')
  const apiKey = (data.api_key || '').trim()
  const model = (data.model || '').trim()
  if (!baseUrl || !apiKey) throw new ApiError('请填写 API 地址和 API Key', 400)
  if (!model) throw new ApiError('请先选择或填写一个模型再测试', 400)

  const res = await httpRequest({
    method: 'POST',
    url: `${baseUrl}/chat/completions`,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 1,
      temperature: 0,
    }),
    timeoutMs: 30000,
  })
  if (res.status >= 200 && res.status < 300) return null
  throw new ApiError(errorText(res.body || res.error || '', res.status), res.status)
}

let probeImageCache = ''

/** 生成一张极小的测试图片（64x64 JPEG），用于真实检测模型是否支持视觉输入 */
export function getVisionProbeImage(): string {
  if (probeImageCache) return probeImageCache
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 64
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.fillStyle = '#d93f5c'
      ctx.fillRect(0, 0, 64, 64)
      ctx.fillStyle = '#ffffff'
      ctx.font = 'bold 44px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('V', 32, 34)
      probeImageCache = canvas.toDataURL('image/jpeg', 0.8)
      return probeImageCache
    }
  } catch {
    /* fallback 见下 */
  }
  // 兜底：64x64 纯红 PNG（极小）
  probeImageCache =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAWElEQVR4nO3PMQEAAAjAILV/aM3g4QcF6G4mAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB4A5BQAAFq6Q0zAAAAAElFTkSuQmCC'
  return probeImageCache
}

/**
 * 真实视觉能力检测：向模型发送一张图片并让它回复。
 * 只有通过的模型才允许作为笔记模型（强制视觉识别）。失败时抛出带原因的 ApiError。
 */
export async function probeModelVision(
  provider: LocalProvider,
  model: string,
): Promise<void> {
  const modelName = (model || '').trim()
  if (!modelName) throw new ApiError('模型名称不能为空', 400)
  if (!provider.base_url || !provider.api_key) {
    throw new ApiError('请先填写 API 地址和 API Key', 400)
  }
  try {
    const messages: any[] = [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: 'This is a vision capability test. Look at the image and reply with exactly: OK',
          },
          {
            type: 'image_url',
            image_url: { url: getVisionProbeImage(), detail: 'low' },
          },
        ],
      },
    ]
    await chatCompletion(
      { ...provider, type: provider.type || 'custom' },
      modelName,
      messages,
      { timeoutMs: 45000, maxRetries: 1, temperature: null },
    )
  } catch (err: any) {
    const msg = err?.message || '模型未返回有效响应'
    throw new ApiError(
      `视觉能力检测未通过：${msg}。\n请确认该模型支持图片输入（如 OpenAI gpt-5.4 系列 / DeepSeek deepseek-flash / Qwen VL / Gemini / Groq qwen3.8-27b 等）`,
      400,
    )
  }
}
