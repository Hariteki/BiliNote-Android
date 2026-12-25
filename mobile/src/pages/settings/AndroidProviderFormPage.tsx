import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import TextField from '../../components/TextField'
import SelectField from '../../components/SelectField'
import EmptyState from '../../components/EmptyState'
import { ConfirmDialog } from '../../components/Dialog'
import { useSnackbar } from '../../components/Snackbar'
import { errorMessage } from '../../api/client'
import { fetchProviderModelsDirect, testProviderDirect } from '../../api/services'
import { probeModelVision } from '../../local/providers'
import { filterVisionModels } from '../../local/modelFilter'
import { cloudProviderPresets, detectProviderByKey, getCloudPreset } from '../../constants'
import { useAndroidStore } from '../../store/androidStore'
import { readClipboardText } from '../../utils/android'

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

/** 云服务设置：服务商模板 + API Key + 模型（仅使用云服务商提供的模型，需通过视觉检测） */
export default function AndroidProviderFormPage({ isCreate = false }: { isCreate?: boolean }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const providers = useAndroidStore(s => s.providers)
  const defaultModel = useAndroidStore(s => s.defaultModel)
  const addProvider = useAndroidStore(s => s.addProvider)
  const updateProvider = useAndroidStore(s => s.updateProvider)
  const removeProvider = useAndroidStore(s => s.removeProvider)
  const setDefaultModel = useAndroidStore(s => s.setDefaultModel)

  const existing = isCreate ? undefined : providers.find(p => p.id === id)

  const [presetId, setPresetId] = useState(() => existing?.presetId || 'openai')
  const [name, setName] = useState(() => existing?.name || cloudProviderPresets[0].name)
  const [baseUrl, setBaseUrl] = useState(() => existing?.baseUrl || cloudProviderPresets[0].baseUrl)
  const [apiKey, setApiKey] = useState(() => existing?.apiKey || '')
  const [showKey, setShowKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [pendingDelete, setPendingDelete] = useState(false)

  const [upstreamModels, setUpstreamModels] = useState<string[]>([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [probing, setProbing] = useState('')

  const preset = getCloudPreset(presetId)
  // 使用服务商模板时固定用官方默认 API 地址，仅自定义服务需要手动填写
  const isCustomPreset = presetId === 'custom' || !preset?.baseUrl
  const effectiveBaseUrl = (isCustomPreset ? baseUrl : preset?.baseUrl || baseUrl).trim()
  const existingPreset = existing ? getCloudPreset(existing.presetId) : undefined
  const existingBaseUrl =
    existing && existing.presetId !== 'custom' && existingPreset?.baseUrl
      ? existingPreset.baseUrl.trim()
      : (existing?.baseUrl || '').trim()

  const applyPreset = (nextPresetId: string) => {
    setPresetId(nextPresetId)
    const p = getCloudPreset(nextPresetId)
    if (!p) return
    setName(p.name)
    setBaseUrl(p.baseUrl)
    setUpstreamModels([])
  }

  const handleFetchModels = useCallback(async () => {
    const base = effectiveBaseUrl
    const key = apiKey.trim()
    if (!base || !key) {
      show('请先填写 API 地址和 API Key')
      return
    }
    setLoadingModels(true)
    try {
      const data = await fetchProviderModelsDirect({
        base_url: base,
        api_key: key,
        name,
      })
      setUpstreamModels(normalizeModelNames(data))
    } catch {
      setUpstreamModels([])
    } finally {
      setLoadingModels(false)
    }
  }, [apiKey, effectiveBaseUrl, name, show])

  useEffect(() => {
    if (!isCreate && existing?.apiKey && existing?.baseUrl && !loadingModels && !upstreamModels.length) {
      handleFetchModels()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCreate, existing?.id])

  const candidateModels = useMemo(() => {
    const providerKey = existing?.presetId || presetId
    return dedupe([
      ...(existing?.models || []),
      ...filterVisionModels(providerKey, upstreamModels),
      ...filterVisionModels(providerKey, preset?.models || []),
    ])
  }, [existing?.models, existing?.presetId, presetId, upstreamModels, preset])

  const selectedModel = existing?.models[0] || ''

  const handlePasteKey = async () => {
    const text = await readClipboardText()
    const key = (text || '').trim()
    if (!key) {
      show('剪贴板为空')
      return
    }
    setApiKey(key)
    const detected = detectProviderByKey(key)
    if (detected && isCreate && detected !== presetId) {
      applyPreset(detected)
    }
    show('已粘贴 API Key')
  }

  const handleSave = () => {
    const trimmedName = name.trim()
    const trimmedBase = effectiveBaseUrl.replace(/\/+$/, '')
    const trimmedKey = apiKey.trim()
    if (trimmedName.length < 2) {
      show('名称不能少于 2 个字符')
      return
    }
    try {
      const u = new URL(trimmedBase)
      if (!['http:', 'https:'].includes(u.protocol)) throw new Error()
    } catch {
      show('API 地址必须是合法 URL')
      return
    }
    if (!trimmedKey) {
      show('请填写 API Key')
      return
    }
    setSaving(true)
    try {
      if (isCreate || !existing) {
        const newId = addProvider({
          presetId,
          name: trimmedName,
          baseUrl: trimmedBase,
          apiKey: trimmedKey,
          models: [],
        })
        navigate(`/settings/models/${newId}`, { replace: true })
      } else {
        updateProvider(existing.id, {
          presetId,
          name: trimmedName,
          baseUrl: trimmedBase,
          apiKey: trimmedKey,
        })
        show('已保存')
      }
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    const testModel = selectedModel || candidateModels[0] || ''
    if (!effectiveBaseUrl || !apiKey.trim()) {
      show('请先填写 API 地址和 API Key')
      return
    }
    if (!testModel) {
      show('请先选择模型')
      return
    }
    setTesting(true)
    try {
      await testProviderDirect({
        base_url: effectiveBaseUrl,
        api_key: apiKey.trim(),
        model: testModel,
        name,
      })
      show('连接成功')
    } catch (err: any) {
      show(errorMessage(err, '连接失败'))
    } finally {
      setTesting(false)
    }
  }

  const handleChooseModel = async (modelName: string) => {
    if (!existing || !modelName) return
    if (!existing.apiKey.trim() || !existingBaseUrl) {
      show('请先填写 API 地址和 API Key 并保存')
      return
    }
    setProbing(modelName)
    try {
      await probeModelVision(
        {
          base_url: existingBaseUrl,
          api_key: existing.apiKey.trim(),
          name: existing.name,
          type: existing.presetId,
        },
        modelName,
      )
      updateProvider(existing.id, { models: [modelName] })
      setDefaultModel({ providerId: existing.id, modelName })
      show(`已选择模型 ${modelName}`)
    } catch (err: any) {
      show(errorMessage(err, '该模型不支持视觉能力'))
    } finally {
      setProbing('')
    }
  }

  const handleDeleteProvider = () => {
    if (!existing) return
    removeProvider(existing.id)
    setPendingDelete(false)
    navigate('/settings/models', { replace: true })
  }

  if (!isCreate && !existing) {
    return (
      <div className="page">
        <TopAppBar leading="back" title="云服务" onBack={() => navigate('/settings/models')} />
        <EmptyState
          icon="error"
          error
          title="云服务不存在"
          action={
            <button type="button" className="btn btn-tonal" onClick={() => navigate('/settings/models')}>
              返回列表
            </button>
          }
        />
      </div>
    )
  }

  const presetOptions = cloudProviderPresets.map(p => ({
    value: p.id,
    label: p.name,
    logo: p.id,
  }))
  const modelOptions = candidateModels.map(m => ({ value: m, label: m }))

  return (
    <div className="page">
      <TopAppBar
        leading="back"
        title={isCreate ? '添加云服务' : '云服务'}
        onBack={() => navigate('/settings/models')}
      />

      <div className="page-scroll hide-scrollbar settings-page-padding">
        <div className="form-stack">
          <section className="form-card">
            <div className="form-card-title">
              <Icon name="cloud" />
              服务商与 API Key
            </div>

            {isCreate && (
              <SelectField
                label="服务商模板"
                value={presetId}
                options={presetOptions}
                onChange={applyPreset}
              />
            )}

            <TextField
              label="API Key"
              value={apiKey}
              onChange={setApiKey}
              type={showKey ? 'text' : 'password'}
              leadingIcon="key"
              autoComplete="off"
              trailingWide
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
            />
            <TextField
              label="名称"
              value={name}
              onChange={setName}
              disabled={presetId !== 'custom' && !!preset?.baseUrl}
              leadingIcon="badge"
            />
            {isCustomPreset && (
              <TextField
                label="API 地址"
                value={baseUrl}
                onChange={setBaseUrl}
                inputMode="url"
                leadingIcon="public"
                autoComplete="off"
              />
            )}

            <div className="provider-form-actions">
              <button
                type="button"
                className="btn btn-filled"
                disabled={saving}
                onClick={handleSave}
              >
                {saving ? (
                  <span className="circular-progress small on-primary" />
                ) : (
                  <Icon name="save" />
                )}
                {isCreate ? '保存' : '保存修改'}
              </button>
              <button
                type="button"
                className="btn btn-outlined"
                disabled={testing || isCreate}
                onClick={handleTest}
              >
                {testing ? (
                  <span className="circular-progress small" />
                ) : (
                  <Icon name="network_check" />
                )}
                {testing ? '测试中…' : '测试连通性'}
              </button>
            </div>
          </section>

          {isCreate ? null : (
            <>
              <section className="form-card">
                <div className="form-card-title">
                  <Icon name="smart_toy" />
                  模型
                </div>
                <div className="row-between gap-12" style={{ alignItems: 'center' }}>
                  <div style={{ flex: 1 }}>
                    <SelectField
                      label="选择模型"
                      value={probing ? probing : selectedModel}
                      options={modelOptions}
                      disabled={!!probing}
                      placeholder={loadingModels ? '加载中…' : '请选择模型'}
                      onChange={handleChooseModel}
                    />
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="刷新模型列表"
                    disabled={loadingModels || !!probing}
                    onClick={handleFetchModels}
                  >
                    {loadingModels ? (
                      <span className="circular-progress small" />
                    ) : (
                      <Icon name="refresh" />
                    )}
                  </button>
                </div>
                {probing && (
                  <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                    <span className="circular-progress small" />
                    <span>正在检测…</span>
                  </div>
                )}
              </section>

              <button
                type="button"
                className="btn btn-outlined btn-block"
                style={{ color: 'var(--md-sys-color-error)' }}
                onClick={() => setPendingDelete(true)}
              >
                <Icon name="delete" />
                删除此云服务
              </button>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={pendingDelete}
        title="删除云服务？"
        message={`将删除「${existing?.name || ''}」的 API Key 与已选模型。`}
        confirmLabel="删除"
        danger
        onConfirm={handleDeleteProvider}
        onCancel={() => setPendingDelete(false)}
      />
    </div>
  )
}
