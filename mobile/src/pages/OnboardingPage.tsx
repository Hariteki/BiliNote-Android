import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icon from '../components/Icon'
import TextField from '../components/TextField'
import SelectField from '../components/SelectField'
import LocalAsrPanel from '../components/LocalAsrPanel'
import FilterChip from '../components/FilterChip'
import StepperField from '../components/StepperField'
import { useSnackbar } from '../components/Snackbar'
import { errorMessage } from '../api/client'
import { fetchProviderModelsDirect } from '../api/services'
import { probeModelVision } from '../local/providers'
import { filterVisionModels } from '../local/modelFilter'
import {
  androidTranscriberOptions,
  cloudProviderPresets,
  detectProviderByKey,
  getCloudPreset,
  noteFormats,
  noteStyles,
} from '../constants'
import { useAndroidStore } from '../store/androidStore'
import { readClipboardText } from '../utils/android'

function normalizeModelNames(data: any): string[] {
  const list = Array.isArray(data) ? data : data?.models || []
  if (!Array.isArray(list)) return []
  return list
    .map((m: any) => (typeof m === 'string' ? m : m?.id))
    .filter((v: any): v is string => typeof v === 'string' && v.length > 0)
}

function dedupe(list: string[]): string[] {
  return Array.from(new Set(list))
}

export default function OnboardingPage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const providers = useAndroidStore(s => s.providers)
  const addProvider = useAndroidStore(s => s.addProvider)
  const updateProvider = useAndroidStore(s => s.updateProvider)
  const removeProvider = useAndroidStore(s => s.removeProvider)
  const addModel = useAndroidStore(s => s.addModel)
  const setDefaultModel = useAndroidStore(s => s.setDefaultModel)
  const generation = useAndroidStore(s => s.generation)
  const updateGeneration = useAndroidStore(s => s.updateGeneration)
  const transcriberType = useAndroidStore(s => s.transcriberType)
  const groqApiKey = useAndroidStore(s => s.groqApiKey)
  const setTranscriberType = useAndroidStore(s => s.setTranscriberType)
  const setGroqApiKey = useAndroidStore(s => s.setGroqApiKey)
  const completeOnboarding = useAndroidStore(s => s.completeOnboarding)

  const [step, setStep] = useState(1)

  // 第 1 步要填的东西
  const [presetId, setPresetId] = useState('openai')
  const preset = getCloudPreset(presetId) || cloudProviderPresets[0]
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState(preset.baseUrl)
  const [showKey, setShowKey] = useState(false)
  const [models, setModels] = useState<string[]>(preset.models)
  const [loadingModels, setLoadingModels] = useState(false)
  const [modelSearch, setModelSearch] = useState('')
  const [probingModel, setProbingModel] = useState('')
  const [stepError, setStepError] = useState('')

  // 最后一步的转写设置
  const [trType, setTrType] = useState(transcriberType || 'bcut')
  const openaiProvider = providers.find(p => p.presetId === 'openai' && p.apiKey.trim())
  const [openaiKeyInput, setOpenaiKeyInput] = useState(openaiProvider?.apiKey || '')
  const [groqKeyInput, setGroqKeyInput] = useState(
    groqApiKey || providers.find(p => p.presetId === 'groq' && p.apiKey.trim())?.apiKey || '',
  )

  const applyPreset = (nextId: string) => {
    const p = getCloudPreset(nextId)
    if (!p) return
    setPresetId(nextId)
    setBaseUrl(p.baseUrl)
    setModels(p.models)
    setModelSearch('')
    setStepError('')
  }

  const handlePasteKey = async () => {
    const text = await readClipboardText()
    const key = (text || '').trim()
    if (!key) {
      show('剪贴板为空')
      return
    }
    setApiKey(key)
    const detected = detectProviderByKey(key)
    if (detected) {
      applyPreset(detected)
      show(`已识别为 ${getCloudPreset(detected)?.name || detected}`)
    } else {
      show('已粘贴 API Key')
    }
  }

  /** 第 1 步点「下一步」：先检查 Key、拉模型列表，然后去选模型 */
  const handleGoModels = async () => {
    const key = apiKey.trim()
    const base = baseUrl.trim()
    if (!base) {
      setStepError('请填写 API 地址')
      return
    }
    if (!key) {
      setStepError('请粘贴 API Key')
      return
    }
    setLoadingModels(true)
    setStepError('')
    let nextModels = preset.models
    try {
      const data = await fetchProviderModelsDirect({
        base_url: base,
        api_key: key,
        name: preset.name,
      })
      // 只留可能支持看图的模型
      nextModels = dedupe(filterVisionModels(presetId, [...preset.models, ...normalizeModelNames(data)]))
      if (!nextModels.length) {
        setStepError('未获取到模型列表')
        return
      }
    } catch (err: any) {
      // 拿不到模型列表就用预设的；预设也没有才拦着不让走
      if (!preset.models.length) {
        setStepError(errorMessage(err, '拉取模型列表失败'))
        return
      }
    } finally {
      setLoadingModels(false)
    }
    // 把上次选到一半留下的空服务商清掉
    for (const p of providers) {
      if (p.models.length === 0 && p.presetId !== presetId) removeProvider(p.id)
    }
    const existing = providers.find(p => p.presetId === presetId)
    if (existing) {
      updateProvider(existing.id, {
        name: preset.name,
        baseUrl: base,
        apiKey: key,
      })
    } else {
      addProvider({
        presetId,
        name: preset.name,
        baseUrl: base,
        apiKey: key,
        models: [],
      })
    }
    setModels(nextModels)
    setModelSearch('')
    setStep(2)
  }

  const handleProbeModel = async (modelName: string) => {
    const model = modelName.trim()
    if (!model) return
    if (!baseUrl.trim() || !apiKey.trim()) {
      setStepError('请先填写 API 地址和 API Key')
      return
    }
    setProbingModel(model)
    setStepError('')
    try {
      await probeModelVision(
        {
          base_url: baseUrl.trim(),
          api_key: apiKey.trim(),
          name: preset.name,
          type: preset.id,
        },
        model,
      )
      const existing = providers.find(p => p.presetId === presetId)
      let providerId: string
      if (existing) {
        providerId = existing.id
        updateProvider(existing.id, {
          name: preset.name,
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim(),
        })
      } else {
        providerId = addProvider({
          presetId,
          name: preset.name,
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim(),
          models: [],
        })
      }
      addModel(providerId, model)
      setDefaultModel({ providerId, modelName: model })
      show(`已选择模型 ${model}`)
      setStep(3)
    } catch (err: any) {
      setStepError(errorMessage(err, '该模型不支持视觉能力'))
    } finally {
      setProbingModel('')
    }
  }

  const filteredModels = useMemo(() => {
    const kw = modelSearch.trim().toLowerCase()
    if (!kw) return models
    return models.filter(m => m.toLowerCase().includes(kw))
  }, [models, modelSearch])

  const handleFinish = () => {
    setStepError('')
    setTranscriberType(trType)
    if (trType === 'groq') {
      const key =
        groqKeyInput.trim() ||
        providers.find(p => p.presetId === 'groq' && p.apiKey.trim())?.apiKey.trim() ||
        (presetId === 'groq' ? apiKey.trim() : '')
      if (!key) {
        setStepError('请填写 Groq API Key')
        return
      }
      setGroqApiKey(key)
    }
    if (trType === 'openai') {
      const key =
        openaiKeyInput.trim() ||
        openaiProvider?.apiKey.trim() ||
        (presetId === 'openai' ? apiKey.trim() : '')
      if (!key) {
        setStepError('请填写 OpenAI API Key')
        return
      }
      const existing = providers.find(p => p.presetId === 'openai')
      if (existing) {
        if (existing.apiKey !== key) updateProvider(existing.id, { apiKey: key })
      } else {
        addProvider({
          presetId: 'openai',
          name: 'OpenAI',
          baseUrl: 'https://api.openai.com/v1',
          apiKey: key,
          models: [],
        })
      }
    }
    completeOnboarding()
    navigate('/', { replace: true })
  }

  const stepTitle =
    step === 1
      ? '配置 API Key'
      : step === 2
        ? '选择模型'
        : step === 3
          ? '生成参数'
          : '语音转写'

  return (
    <div className="page" style={{ background: 'var(--md-sys-color-surface)' }}>
      <div className="page-scroll hide-scrollbar" style={{ paddingTop: 16 }}>
        <div className="form-stack" style={{ padding: '0 16px 32px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <img src="/m/icon.svg" alt="BiliNote" style={{ width: 40, height: 40, borderRadius: 12 }} />
            <div>
              <div className="md-title-large">欢迎使用 BiliNote</div>
              <div className="helper-text">
                第 {step}/4 步 · {stepTitle}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            {[1, 2, 3, 4].map(i => (
              <div
                key={i}
                style={{
                  flex: 1,
                  height: 4,
                  borderRadius: 2,
                  background:
                    i <= step ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-outline-variant)',
                }}
              />
            ))}
          </div>

          {step === 1 && (
            <>
              <section className="form-card">
                <div className="form-card-title">
                  <Icon name="cloud" />
                  服务商
                </div>
                <SelectField
                  label="服务商模板"
                  value={presetId}
                  options={cloudProviderPresets.map(p => ({
                    value: p.id,
                    label: p.name,
                    logo: p.id,
                  }))}
                  onChange={applyPreset}
                />
                <TextField
                  label="API Key"
                  value={apiKey}
                  onChange={v => {
                    setApiKey(v)
                    if (stepError) setStepError('')
                  }}
                  type={showKey ? 'text' : 'password'}
                  leadingIcon="key"
                  autoComplete="off"
                  trailing={
                    <>
                      <button
                        type="button"
                        className="icon-btn sm"
                        aria-label="一键粘贴 API Key"
                        onClick={handlePasteKey}
                      >
                        <Icon name="content_paste" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn sm"
                        aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                        onClick={() => setShowKey(v => !v)}
                      >
                        <Icon name={showKey ? 'visibility_off' : 'visibility'} />
                      </button>
                    </>
                  }
                  trailingWide
                />
                {presetId === 'custom' && (
                  <TextField
                    label="API 地址"
                    value={baseUrl}
                    onChange={setBaseUrl}
                    inputMode="url"
                    leadingIcon="public"
                    autoComplete="off"
                  />
                )}
                {stepError && <div className="helper-text text-error">{stepError}</div>}
              </section>
              <div className="provider-form-actions">
                <button
                  type="button"
                  className="btn btn-filled"
                  disabled={loadingModels}
                  onClick={handleGoModels}
                >
                  {loadingModels ? (
                    <span className="circular-progress small on-primary" />
                  ) : (
                    <Icon name="arrow_forward" />
                  )}
                  {loadingModels ? '正在验证…' : '下一步'}
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <section className="form-card">
                <div className="form-card-title">
                  <Icon name="visibility" />
                  选择模型
                </div>
                <TextField
                  label="搜索模型"
                  value={modelSearch}
                  onChange={setModelSearch}
                  leadingIcon="search"
                />
                <div className="model-options" role="listbox" aria-label="模型列表">
                  {filteredModels.length === 0 ? (
                    <div style={{ padding: 12 }}>没有匹配的模型</div>
                  ) : (
                    filteredModels.map(model => (
                      <div
                        key={model}
                        className="radio-item"
                        style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                      >
                        <span style={{ flex: 1, textAlign: 'left', wordBreak: 'break-all' }}>
                          {model}
                        </span>
                        <button
                          type="button"
                          className="btn btn-filled btn-sm"
                          disabled={!!probingModel}
                          onClick={() => handleProbeModel(model)}
                        >
                          {probingModel === model ? (
                            <span className="circular-progress small on-primary" />
                          ) : (
                            <Icon name="check_circle" />
                          )}
                          {probingModel === model ? '检测中…' : '选用'}
                        </button>
                      </div>
                    ))
                  )}
                </div>
                {stepError && <div className="helper-text text-error">{stepError}</div>}
              </section>
              <div className="provider-form-actions">
                <button
                  type="button"
                  className="btn btn-outlined"
                  disabled={!!probingModel}
                  onClick={() => {
                    setStepError('')
                    setStep(1)
                  }}
                >
                  上一步
                </button>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <section className="form-card">
                <div className="form-card-title">
                  <Icon name="style" />
                  笔记风格
                </div>
                <SelectField
                  label="笔记风格"
                  value={generation.style}
                  options={noteStyles.map(s => ({ value: s.value, label: s.label }))}
                  onChange={v => updateGeneration({ style: v })}
                />
              </section>
              <section className="form-card">
                <div className="form-card-title">
                  <Icon name="checklist" />
                  笔记格式
                </div>
                <div className="chip-row">
                  {noteFormats.map(f => {
                    const selected = (generation.formats || []).includes(f.value)
                    return (
                      <FilterChip
                        key={f.value}
                        label={f.label}
                        selected={selected}
                        onClick={() =>
                          updateGeneration({
                            formats: selected
                              ? (generation.formats || []).filter(v => v !== f.value)
                              : [...(generation.formats || []), f.value],
                          })
                        }
                      />
                    )
                  })}
                </div>
              </section>
              <section className="form-card">
                <div className="form-card-title">
                  <Icon name="visibility" />
                  视频理解
                </div>
                <StepperField
                  label="采样间隔（秒）"
                  icon="timer"
                  value={String(generation.videoInterval)}
                  min={1}
                  max={30}
                  fallback={6}
                  onChange={v => {
                    const n = Number(v)
                    if (Number.isInteger(n) && n >= 1 && n <= 30) updateGeneration({ videoInterval: n })
                  }}
                />
                <StepperField
                  label="拼图列数"
                  value={String(generation.gridCols)}
                  min={1}
                  max={10}
                  fallback={2}
                  onChange={v => {
                    const n = Number(v)
                    if (Number.isInteger(n) && n >= 1 && n <= 10) updateGeneration({ gridCols: n })
                  }}
                />
                <StepperField
                  label="拼图行数"
                  value={String(generation.gridRows)}
                  min={1}
                  max={10}
                  fallback={2}
                  onChange={v => {
                    const n = Number(v)
                    if (Number.isInteger(n) && n >= 1 && n <= 10) updateGeneration({ gridRows: n })
                  }}
                />
              </section>
              <div className="provider-form-actions">
                <button type="button" className="btn btn-outlined" onClick={() => setStep(2)}>
                  上一步
                </button>
                <button type="button" className="btn btn-filled" onClick={() => setStep(4)}>
                  下一步
                </button>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <section className="form-card">
                <div className="form-card-title">
                  <Icon name="graphic_eq" />
                  语音转写
                </div>
                <SelectField
                  label="转写引擎"
                  value={trType}
                  options={androidTranscriberOptions.map(o => ({
                    value: o.value,
                    label: o.label,
                  }))}
                  onChange={setTrType}
                />
                {trType === 'openai' && (
                  <TextField
                    label="OpenAI API Key"
                    value={openaiKeyInput}
                    onChange={setOpenaiKeyInput}
                    type="password"
                    leadingIcon="key"
                    autoComplete="off"
                  />
                )}
                {trType === 'groq' && (
                  <TextField
                    label="Groq API Key"
                    value={groqKeyInput}
                    onChange={setGroqKeyInput}
                    type="password"
                    leadingIcon="key"
                    autoComplete="off"
                  />
                )}
                {stepError && <div className="helper-text text-error">{stepError}</div>}
              </section>
              {trType === 'local' && <LocalAsrPanel />}
              <div className="provider-form-actions">
                <button type="button" className="btn btn-outlined" onClick={() => setStep(3)}>
                  上一步
                </button>
                <button type="button" className="btn btn-filled" onClick={handleFinish}>
                  <Icon name="check" />
                  完成
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
