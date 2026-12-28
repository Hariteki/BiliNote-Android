import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { v4 as uuidv4 } from 'uuid'
import { isAndroidMode } from '../utils/android'
import type { GenerateNotePayload, ProviderOverridePayload } from '../api/services'

export interface AndroidProvider {
  id: string
  presetId: string
  name: string
  baseUrl: string
  apiKey: string
  /** 只放真的发过图片测过、确认能看图的模型 */
  models: string[]
}

export interface AndroidGenerationSettings {
  style: string
  formats: string[]
  videoInterval: number
  gridCols: number
  gridRows: number
}

export interface AndroidDefaultModel {
  providerId: string
  modelName: string
}

interface AndroidState {
  providers: AndroidProvider[]
  defaultModel: AndroidDefaultModel | null
  generation: AndroidGenerationSettings
  /** 用哪家把语音转成文字：tinyasr（内置默认）、local（SenseVoice 可选下载）、bcut、openai 或 groq */
  transcriberType: string
  groqApiKey: string
  onboardingCompleted: boolean

  addProvider: (data: Omit<AndroidProvider, 'id'>) => string
  updateProvider: (id: string, patch: Partial<Omit<AndroidProvider, 'id'>>) => void
  removeProvider: (id: string) => void
  addModel: (providerId: string, modelName: string) => boolean
  removeModel: (providerId: string, modelName: string) => void
  setDefaultModel: (model: AndroidDefaultModel | null) => void
  updateGeneration: (patch: Partial<AndroidGenerationSettings>) => void
  setTranscriberType: (type: string) => void
  setGroqApiKey: (key: string) => void
  completeOnboarding: () => void
  resetOnboarding: () => void
}

export const defaultGenerationSettings: AndroidGenerationSettings = {
  style: 'minimal',
  formats: [],
  videoInterval: 6,
  gridCols: 2,
  gridRows: 2,
}

/**
 * 安卓 App 自己的设置：服务商 Key、测过能看图的模型、默认生成参数、语音转文字配置。
 * 全都只存在手机本地，不上传服务器。
 */
export const useAndroidStore = create<AndroidState>()(
  persist(
    (set, get) => ({
      providers: [],
      defaultModel: null,
      generation: { ...defaultGenerationSettings },
      transcriberType: 'tinyasr',
      groqApiKey: '',
      onboardingCompleted: false,

      addProvider: data => {
        const id = uuidv4()
        set(state => ({ providers: [...state.providers, { ...data, id }] }))
        return id
      },

      updateProvider: (id, patch) =>
        set(state => ({
          providers: state.providers.map(p => (p.id === id ? { ...p, ...patch } : p)),
        })),

      removeProvider: id => {
        set(state => {
          const next: Partial<AndroidState> = {
            providers: state.providers.filter(p => p.id !== id),
          }
          if (state.defaultModel?.providerId === id) next.defaultModel = null
          return next
        })
      },

      addModel: (providerId, modelName) => {
        const name = (modelName || '').trim()
        const provider = get().providers.find(p => p.id === providerId)
        if (!provider || !name) return false
        if (provider.models.includes(name)) return false
        set(state => ({
          providers: state.providers.map(p =>
            p.id === providerId ? { ...p, models: [...p.models, name] } : p,
          ),
        }))
        return true
      },

      removeModel: (providerId, modelName) => {
        set(state => {
          const providers = state.providers.map(p =>
            p.id === providerId ? { ...p, models: p.models.filter(m => m !== modelName) } : p,
          )
          let defaultModel = state.defaultModel
          if (defaultModel?.providerId === providerId && defaultModel.modelName === modelName) {
            defaultModel = null
          }
          return { providers, defaultModel }
        })
      },

      setDefaultModel: model => set({ defaultModel: model }),

      updateGeneration: patch =>
        set(state => ({ generation: { ...state.generation, ...patch } })),

      setTranscriberType: type => set({ transcriberType: type }),
      setGroqApiKey: key => set({ groqApiKey: key }),
      completeOnboarding: () => set({ onboardingCompleted: true }),
      resetOnboarding: () => set({ onboardingCompleted: false }),
    }),
    {
      name: 'bilinote-android-settings-v2',
      version: 1,
      // v1：默认转写引擎从「必剪」换成内置的 TinyASR。老用户没主动改过的（还是默认值 bcut）跟着换过来
      migrate: (persisted: any, version: number) => {
        if (version < 1 && persisted && persisted.transcriberType === 'bcut') {
          persisted.transcriberType = 'tinyasr'
        }
        return persisted
      },
    },
  ),
)

export function findAndroidProvider(id?: string): AndroidProvider | undefined {
  if (!id) return undefined
  return useAndroidStore.getState().providers.find(p => p.id === id)
}

export function findProviderByPreset(presetId: string): AndroidProvider | undefined {
  return useAndroidStore
    .getState()
    .providers.find(p => p.presetId === presetId && p.apiKey.trim())
}

export interface VisionModelOption {
  value: string
  providerId: string
  providerName: string
  modelName: string
  presetId: string
}

/** 列出所有测过能看图的模型，给设置页和编辑排队任务时挑选 */
export function getVisionModelOptions(): VisionModelOption[] {
  return useAndroidStore
    .getState()
    .providers.filter(p => p.apiKey.trim() && p.baseUrl.trim())
    .flatMap(p =>
      p.models.map(m => ({
        value: `${p.id}::${m}`,
        providerId: p.id,
        providerName: p.name,
        modelName: m,
        presetId: p.presetId,
      })),
    )
}

/** 取当前默认模型；没填全或模型已经不在列表里就返回 null */
export function getDefaultModelOption(): VisionModelOption | null {
  const state = useAndroidStore.getState()
  const dm = state.defaultModel
  if (!dm) return null
  const provider = state.providers.find(
    p => p.id === dm.providerId && p.apiKey.trim() && p.baseUrl.trim(),
  )
  if (!provider || !provider.models.includes(dm.modelName)) return null
  return {
    value: `${provider.id}::${dm.modelName}`,
    providerId: provider.id,
    providerName: provider.name,
    modelName: dm.modelName,
    presetId: provider.presetId,
  }
}

export function isSetupComplete(): boolean {
  const state = useAndroidStore.getState()
  return !!state.onboardingCompleted && !!getDefaultModelOption()
}

/** 把选中的服务商信息打包好，带上类型，方便本地引擎对 Anthropic 这类做特殊处理 */
export function buildAndroidProviderOverride(providerId?: string): ProviderOverridePayload | undefined {
  const provider = findAndroidProvider(providerId)
  if (!provider || !provider.apiKey.trim() || !provider.baseUrl.trim()) return undefined
  return {
    base_url: provider.baseUrl.trim(),
    api_key: provider.apiKey.trim(),
    name: provider.name,
    type: provider.presetId || 'custom',
  }
}

export interface ResolvedAndroidModel {
  provider_id: string
  model_name: string
  provider: AndroidProvider
}

/** 找一个能用的模型：先按指定的精确找，再退到同一服务商的其他模型、默认模型，最后用第一个能用的 */
export function resolveAndroidModel(
  providerId?: string,
  modelName?: string,
): ResolvedAndroidModel | null {
  const state = useAndroidStore.getState()
  const usable = state.providers.filter(
    p => p.apiKey.trim() && p.baseUrl.trim() && p.models.length > 0,
  )
  if (providerId && modelName) {
    const exact = usable.find(p => p.id === providerId && p.models.includes(modelName))
    if (exact) return { provider_id: exact.id, model_name: modelName, provider: exact }
  }
  if (providerId) {
    const byProvider = usable.find(p => p.id === providerId)
    if (byProvider) {
      return { provider_id: byProvider.id, model_name: byProvider.models[0], provider: byProvider }
    }
  }
  const dm = getDefaultModelOption()
  if (dm) {
    const provider = usable.find(p => p.id === dm.providerId)
    if (provider) return { provider_id: provider.id, model_name: dm.modelName, provider }
  }
  const first = usable[0]
  if (!first) return null
  return { provider_id: first.id, model_name: first.models[0], provider: first }
}

export function getFirstAndroidModel(): ResolvedAndroidModel | null {
  return resolveAndroidModel()
}

/**
 * 给生成任务带上本机的配置：用户自己的服务商 Key，以及语音转文字用哪家、用什么 Key。
 * 这些只在内存里传给本地引擎，不会存进任务队列。
 */
export function applyAndroidPayload(payload: GenerateNotePayload): GenerateNotePayload {
  if (!isAndroidMode) return payload
  const state = useAndroidStore.getState()
  const next: GenerateNotePayload = { ...payload }

  const override = buildAndroidProviderOverride(payload.provider_id)
  if (override) {
    next.provider_override = override
  } else {
    const fallback = resolveAndroidModel(payload.provider_id, payload.model_name)
    if (!fallback) throw new Error('尚未配置可用的视觉模型，请先完成设置')
    next.provider_id = fallback.provider_id
    next.model_name = fallback.model_name
    const fbOverride = buildAndroidProviderOverride(fallback.provider_id)
    if (!fbOverride) throw new Error('模型服务的 API Key 未配置')
    next.provider_override = fbOverride
  }

  const transcriber = state.transcriberType || 'tinyasr'
  next.transcriber_type = transcriber
  if (transcriber === 'groq') {
    const groqKey = state.groqApiKey.trim() || findProviderByPreset('groq')?.apiKey.trim() || ''
    if (!groqKey) throw new Error('Groq 转写需要 API Key，请在「音频转写」设置中填写')
    next.transcriber_api_key = groqKey
  } else if (transcriber === 'openai') {
    const openai = findProviderByPreset('openai')
    if (!openai || !openai.apiKey.trim()) {
      throw new Error('OpenAI 语音转写需要先配置 OpenAI API Key')
    }
    next.transcriber_api_key = openai.apiKey.trim()
    next.transcriber_base_url = openai.baseUrl.trim() || 'https://api.openai.com/v1'
  }
  return next
}

export function stripSecrets(payload: GenerateNotePayload): GenerateNotePayload {
  const copy: any = { ...payload }
  delete copy.provider_override
  delete copy.transcriber_api_key
  delete copy.transcriber_base_url
  return copy as GenerateNotePayload
}
