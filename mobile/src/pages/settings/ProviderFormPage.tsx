import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import TextField from '../../components/TextField'
import EmptyState from '../../components/EmptyState'
import { ConfirmDialog } from '../../components/Dialog'
import { useSnackbar } from '../../components/Snackbar'
import { errorMessage } from '../../api/client'
import {
  addModel,
  addProvider,
  deleteModel,
  fetchEnabledModelsByProvider,
  fetchProviderModels,
  getProviderById,
  testConnection,
  updateProvider,
} from '../../api/services'
import type { EnabledModel } from '../../types'

function normalizeUpstreamModels(data: any): string[] {
  const list = Array.isArray(data) ? data : data?.models || []
  if (!Array.isArray(list)) return []
  return list
    .map((m: any) => (typeof m === 'string' ? m : m?.id))
    .filter((v: any): v is string => typeof v === 'string' && v.length > 0)
}

export default function ProviderFormPage({ isCreate = false }: { isCreate?: boolean }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const { show } = useSnackbar()

  const [loading, setLoading] = useState(!isCreate)
  const [loadError, setLoadError] = useState('')
  const [name, setName] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [type, setType] = useState('custom')
  const [enabledFlag, setEnabledFlag] = useState(1)
  const [isBuiltIn, setIsBuiltIn] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)

  const [enabledModels, setEnabledModels] = useState<EnabledModel[]>([])
  const [upstreamModels, setUpstreamModels] = useState<string[]>([])
  const [modelsError, setModelsError] = useState('')
  const [loadingModels, setLoadingModels] = useState(false)
  const [modelSearch, setModelSearch] = useState('')
  const [selectedModel, setSelectedModel] = useState('')
  const [manualModel, setManualModel] = useState('')
  const [savingModel, setSavingModel] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<EnabledModel | null>(null)
  const [deleting, setDeleting] = useState(false)

  const providerId = id

  const refreshEnabledModels = useCallback(async (pid: string) => {
    try {
      const list = await fetchEnabledModelsByProvider(pid)
      setEnabledModels(Array.isArray(list) ? list : [])
    } catch {
      setEnabledModels([])
    }
  }, [])

  const loadUpstreamModels = useCallback(async (pid: string) => {
    setLoadingModels(true)
    setModelsError('')
    try {
      const data = await fetchProviderModels(pid)
      const models = normalizeUpstreamModels(data)
      setUpstreamModels(models)
      if ((data as any)?.error) {
        setModelsError(String((data as any).error))
      } else if (models.length === 0) {
        setModelsError('未获取到模型列表')
      }
    } catch (err: any) {
      setUpstreamModels([])
      setModelsError(errorMessage(err, '加载模型列表失败'))
    } finally {
      setLoadingModels(false)
    }
  }, [])

  useEffect(() => {
    if (isCreate || !id) {
      setLoading(false)
      return
    }
    let alive = true
    setLoading(true)
    setLoadError('')
    getProviderById(id)
      .then(data => {
        if (!alive) return
        setName(data.name || '')
        setApiKey(data.api_key || '')
        setBaseUrl(data.base_url || '')
        setType(data.type || 'custom')
        setEnabledFlag(data.enabled ?? 1)
        setIsBuiltIn(data.type === 'built-in')
      })
      .catch((err: any) => {
        if (alive) setLoadError(errorMessage(err, '加载供应商信息失败'))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    refreshEnabledModels(id)
    loadUpstreamModels(id)
    return () => {
      alive = false
    }
  }, [id, isCreate, refreshEnabledModels, loadUpstreamModels])

  const filteredUpstream = useMemo(() => {
    const keywords = modelSearch.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!keywords.length) return upstreamModels
    return upstreamModels.filter(m => keywords.every(k => m.toLowerCase().includes(k)))
  }, [upstreamModels, modelSearch])

  const handleSave = async () => {
    const trimmedName = name.trim()
    const trimmedBase = baseUrl.trim()
    if (trimmedName.length < 2) {
      show('名称不能少于 2 个字符')
      return
    }
    try {
      const u = new URL(trimmedBase)
      if (!['http:', 'https:'].includes(u.protocol)) throw new Error()
    } catch {
      show('API 地址必须是合法 URL（http/https）')
      return
    }

    setSaving(true)
    try {
      if (isCreate || !providerId) {
        const newId = await addProvider({
          name: trimmedName,
          api_key: apiKey,
          base_url: trimmedBase,
          logo: 'custom',
          type: 'custom',
        })
        show('新增供应商成功')
        if (typeof newId === 'string' && newId) {
          navigate(`/settings/models/${newId}`, { replace: true })
        } else {
          navigate('/settings/models', { replace: true })
        }
      } else {
        await updateProvider({
          id: providerId,
          name: trimmedName,
          api_key: apiKey,
          base_url: trimmedBase,
          type,
          enabled: enabledFlag,
        })
        show('更新供应商成功')
      }
    } catch (err: any) {
      show(errorMessage(err, '保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    if (isCreate || !providerId) {
      show('请先保存供应商信息')
      return
    }
    if (!apiKey || !baseUrl) {
      show('请填写 API Key 和 Base URL')
      return
    }
    setTesting(true)
    try {
      const model = enabledModels[0]?.model_name || selectedModel || undefined
      await testConnection({ id: providerId, model })
      show('测试连通性成功 🎉')
    } catch (err: any) {
      show(`连接失败: ${errorMessage(err, '未知错误')}`)
    } finally {
      setTesting(false)
    }
  }

  const handleAddModel = async () => {
    if (!providerId) return
    const modelName = manualModel.trim() || selectedModel
    if (!modelName) {
      show('请选择或填写模型名称')
      return
    }
    setSavingModel(true)
    try {
      await addModel({ provider_id: providerId, model_name: modelName })
      show('保存模型成功 🎉')
      setManualModel('')
      setSelectedModel('')
      await refreshEnabledModels(providerId)
    } catch (err: any) {
      show(errorMessage(err, '保存模型失败'))
    } finally {
      setSavingModel(false)
    }
  }

  const handleDeleteModel = async () => {
    if (!pendingDelete) return
    const target = pendingDelete
    setDeleting(true)
    try {
      await deleteModel(target.id)
      show('删除成功')
      setPendingDelete(null)
      if (providerId) await refreshEnabledModels(providerId)
    } catch (err: any) {
      show(errorMessage(err, '删除异常'))
    } finally {
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <div className="page">
        <TopAppBar leading="back" title="模型供应商" onBack={() => navigate('/settings/models')} />
        <div className="note-loading">
          <span className="circular-progress large" />
          <div className="note-loading-desc">加载中…</div>
        </div>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="page">
        <TopAppBar leading="back" title="模型供应商" onBack={() => navigate('/settings/models')} />
        <EmptyState
          icon="error"
          error
          title="加载失败"
          description={loadError}
          action={
            <button type="button" className="btn btn-tonal" onClick={() => navigate('/settings/models')}>
              返回列表
            </button>
          }
        />
      </div>
    )
  }

  return (
    <div className="page">
      <TopAppBar
        leading="back"
        title={isCreate ? '新增模型供应商' : '编辑模型供应商'}
        onBack={() => navigate('/settings/models')}
      />

      <div className="page-scroll hide-scrollbar settings-page-padding">
        <div className="form-stack">
          <section className="form-card">
            <div className="form-card-title">
              <Icon name="smart_toy" />
              供应商信息
            </div>

            <TextField label="名称" value={name} onChange={setName} disabled={isBuiltIn} leadingIcon="badge" />
            <TextField
              label="API Key"
              value={apiKey}
              onChange={setApiKey}
              type={showKey ? 'text' : 'password'}
              leadingIcon="key"
              autoComplete="off"
              trailing={
                <button
                  type="button"
                  className="icon-btn sm"
                  aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                  onClick={() => setShowKey(v => !v)}
                >
                  <Icon name={showKey ? 'visibility_off' : 'visibility'} />
                </button>
              }
            />
            <TextField
              label="API 地址"
              value={baseUrl}
              onChange={setBaseUrl}
              inputMode="url"
              leadingIcon="public"
              autoComplete="off"
            />
            <TextField label="类型" value={type} onChange={() => {}} disabled leadingIcon="category" />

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
                {isCreate ? '保存创建' : '保存修改'}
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
                  <Icon name="list_alt" />
                  模型列表
                </div>
                <div className="row-between gap-12">
                  <span className="helper-text">
                    {loadingModels
                      ? '正在从上游获取模型列表…'
                      : `上游返回 ${upstreamModels.length} 个模型`}
                  </span>
                  <button
                    type="button"
                    className="btn btn-tonal btn-sm"
                    disabled={loadingModels || !providerId}
                    onClick={() => providerId && loadUpstreamModels(providerId)}
                  >
                    {loadingModels ? (
                      <span className="circular-progress small" />
                    ) : (
                      <Icon name="refresh" />
                    )}
                    刷新模型
                  </button>
                </div>

                {modelsError && <div className="helper-text text-error">{modelsError}</div>}

                {upstreamModels.length > 0 && (
                  <>
                    <TextField
                      label="搜索模型"
                      value={modelSearch}
                      onChange={setModelSearch}
                      leadingIcon="search"
                    />
                    <div className="model-options" role="listbox" aria-label="上游模型列表">
                      {filteredUpstream.length === 0 ? (
                        <div className="helper-text" style={{ padding: 12 }}>
                          没有匹配的模型
                        </div>
                      ) : (
                        filteredUpstream.map(model => {
                          const selected = selectedModel === model && !manualModel
                          return (
                            <button
                              key={model}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              className={`radio-item${selected ? ' selected' : ''}`}
                              onClick={() => {
                                setSelectedModel(model)
                                setManualModel('')
                              }}
                            >
                              <Icon name={selected ? 'radio_button_checked' : 'radio_button_unchecked'} />
                              <span>{model}</span>
                            </button>
                          )
                        })
                      )}
                    </div>
                  </>
                )}

                <TextField
                  label="或手动输入模型名称"
                  value={manualModel}
                  onChange={setManualModel}
                  leadingIcon="edit"
                />

                <button
                  type="button"
                  className="btn btn-filled btn-block"
                  disabled={savingModel || (!selectedModel && !manualModel.trim())}
                  onClick={handleAddModel}
                >
                  {savingModel ? (
                    <span className="circular-progress small on-primary" />
                  ) : (
                    <Icon name="add" />
                  )}
                  保存模型
                </button>
              </section>

              <section className="form-card">
                <div className="form-card-title">
                  <Icon name="checklist" />
                  已启用模型
                  <span className="title-tip">{enabledModels.length} 个</span>
                </div>
                {enabledModels.length === 0 ? null : (
                  <div className="enabled-model-list">
                    {enabledModels.map(model => (
                      <span key={model.id} className="enabled-model-chip">
                        <span className="model-name">{model.model_name}</span>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`删除模型 ${model.model_name}`}
                          onClick={() => setPendingDelete(model)}
                        >
                          <Icon name="close" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={!!pendingDelete}
        title="删除模型？"
        message={`确定要删除模型「${pendingDelete?.model_name || ''}」吗？`}
        confirmLabel="删除"
        danger
        loading={deleting}
        onConfirm={handleDeleteModel}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  )
}
