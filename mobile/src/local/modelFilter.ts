import { cloudProviderPresets, getCloudPreset } from '../constants'

/**
 * 过滤模型列表，只给用户看可能能看图的模型。
 * 先按名字去掉做嵌入、语音、画图、视频、审核、重排这些明摆着不能看图的，
 * 再按各家服务商的规则去掉已知只能处理文字的。这里只是粗筛，最后还会发张图实测。
 */

const NON_VISION_PATTERNS: RegExp[] = [
  /embed/i,
  /whisper/i,
  /transcribe/i,
  /(^|[-_/.])tts([-_/.]|$)/i,
  /speech/i,
  /audio/i,
  /realtime/i,
  /dall-?e/i,
  /gpt-image/i,
  /imagen/i,
  /(^|[-_/.])image([-_/.]|$)/i,
  /moderation/i,
  /rerank/i,
  /sora/i,
  /(^|[-_/.])veo\d*([-_/.]|$)/i,
  /flux/i,
  /stable-?diffusion/i,
  /sdxl/i,
  /midjourney/i,
  /ideogram/i,
  /recraft/i,
  /kolors/i,
  /cogview/i,
  /seedream/i,
  /lyria/i,
  /(^|[-_/.])music([-_/.]|$)/i,
  /kling/i,
  /hailuo/i,
  /(^|[-_/.])pika([-_/.]|$)/i,
  /cogvideo/i,
]

/** 把预设 id 或服务商名字统一换成对应的预设 id，认不出来就返回空串 */
export function resolveProviderPresetKey(input?: string): string {
  const raw = (input || '').trim().toLowerCase()
  if (!raw) return ''
  if (raw === 'custom' || raw.includes('自定义')) return 'custom'
  const byId = cloudProviderPresets.find(p => p.id === raw)
  if (byId) return byId.id
  const byName = cloudProviderPresets.find(
    p =>
      p.id !== 'custom' &&
      (p.name.toLowerCase() === raw ||
        p.name.toLowerCase().includes(raw) ||
        raw.includes(p.name.toLowerCase())),
  )
  return byName?.id || ''
}

function isKnownNonVisionName(modelName: string): boolean {
  const name = (modelName || '').toLowerCase()
  return NON_VISION_PATTERNS.some(re => re.test(name))
}

/** 按各家服务商的模型命名规则，猜这个模型能不能看图 */
function matchesProviderVisionRules(key: string, modelName: string): boolean {
  const name = (modelName || '').toLowerCase()
  switch (key) {
    case 'openai':
      if (/^gpt-3\.5/.test(name)) return false
      if (/(davinci|babbage|curie|ada)/.test(name)) return false
      if (/instruct/.test(name)) return false
      if (/^o1-(mini|preview)/.test(name) || /^o3-mini/.test(name)) return false
      if (/^gpt-4$/.test(name) || /^gpt-4-(0314|0613|32k)/.test(name)) return false
      if (/search/.test(name)) return false
      return true
    case 'anthropic':
      if (/claude-(instant|1|2)(\b|[-.])/.test(name)) return false
      return true
    case 'gemini':
      if (/aqa|learnlm/.test(name)) return false
      if (/^gemma/.test(name) && !/^gemma-?3/.test(name)) return false
      if (/^gemini-1\.0-pro/.test(name) && !/vision/.test(name)) return false
      return true
    case 'deepseek':
      return /(^|\/)deepseek-flash/.test(name) || /vl|vision/.test(name)
    case 'qwen':
      return /vl|vision|qvq|omni/.test(name)
    case 'groq':
      return /llama-?4|maverick|scout|vision|qwen3\.?8|qwen3-vl/.test(name)
    case 'openrouter':
      return /vl|vision|qvq|omni|pixtral|llava|internvl|llama-?4|gemma-?3|mistral-small-3|phi-?4.*multimodal|gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|chatgpt|claude|gemini|grok-[2-9]|o[134](-|$)|qwen3\.?8/.test(
        name,
      )
    default:
      return true
  }
}

/** 判断一个模型能不能看图：预设清单里有的算能，名字明显不是的算不能，剩下的按服务商规则猜 */
export function isVisionModelName(providerKeyOrName: string | undefined, modelName: string): boolean {
  const name = (modelName || '').trim()
  if (!name) return false
  const key = resolveProviderPresetKey(providerKeyOrName)
  const presetModels = getCloudPreset(key)?.models || []
  if (presetModels.includes(name)) return true
  if (isKnownNonVisionName(name)) return false
  return matchesProviderVisionRules(key, name)
}

/** 从模型列表里去掉不能看图的，顺便去重 */
export function filterVisionModels(
  providerKeyOrName: string | undefined,
  models: string[],
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of models) {
    const name = (raw || '').trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    if (isVisionModelName(providerKeyOrName, name)) out.push(name)
  }
  return out
}
