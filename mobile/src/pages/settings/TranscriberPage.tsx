import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import SelectField from '../../components/SelectField'
import TextField from '../../components/TextField'
import EmptyState from '../../components/EmptyState'
import { ConfirmDialog } from '../../components/Dialog'
import { useSnackbar } from '../../components/Snackbar'
import { errorMessage } from '../../api/client'
import {
  addWhisperModel,
  deleteWhisperModel,
  downloadTranscriberModel,
  getTranscriberConfig,
  getTranscriberModelsStatus,
  updateTranscriberConfig,
} from '../../api/services'
import type { ModelStatus, TranscriberConfig } from '../../types'

const isWhisperType = (type: string) => type === 'fast-whisper' || type === 'mlx-whisper'

const sizeHints: Record<string, string> = {
  tiny: '~75MB',
  base: '~150MB',
  small: '~500MB',
  medium: '~1.5GB',
  'large-v3': '~3GB',
  'large-v3-turbo': '~1.6GB',
}

export default function TranscriberPage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()

  const [config, setConfig] = useState<TranscriberConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [selectedType, setSelectedType] = useState('')
  const [selectedModelSize, setSelectedModelSize] = useState('')
  const [modelStatuses, setModelStatuses] = useState<ModelStatus[]>([])
  const [mlxStatuses, setMlxStatuses] = useState<ModelStatus[]>([])
  const [mlxAvailable, setMlxAvailable] = useState(false)

  const [newModelName, setNewModelName] = useState('')
  const [newModelTarget, setNewModelTarget] = useState('')
  const [addingModel, setAddingModel] = useState(false)
  const [pendingDeleteName, setPendingDeleteName] = useState<string | null>(null)
  const [confirmSaveText, setConfirmSaveText] = useState<string | null>(null)
  const prevFailedRef = useRef<Set<string> | null>(null)

  const reloadConfig = useCallback(async () => {
    try {
      const data = await getTranscriberConfig()
      setConfig(data)
    } catch {
      /* 拿不到就算了 */
    }
  }, [])

  const fetchStatuses = useCallback(async () => {
    try {
      const data = await getTranscriberModelsStatus()
      setModelStatuses(data.whisper || [])
      setMlxStatuses(data.mlx_whisper || [])
      setMlxAvailable(!!data.mlx_available)

      const failedNow = new Map<string, ModelStatus>()
      ;(data.whisper || []).forEach(m => m.failed && failedNow.set(m.model_size, m))
      ;(data.mlx_whisper || []).forEach(m => m.failed && failedNow.set(`mlx-${m.model_size}`, m))
      if (prevFailedRef.current === null) {
        prevFailedRef.current = new Set(failedNow.keys())
      } else {
        failedNow.forEach((m, key) => {
          if (!prevFailedRef.current!.has(key)) {
            const detail = m.error ? `：${m.error.slice(0, 120)}` : ''
            show(`模型 ${m.model_size} 下载失败${detail}`)
          }
        })
        prevFailedRef.current = new Set(failedNow.keys())
      }
    } catch {
      /* 查不到也不提示，别影响正常用 */
    }
  }, [show])

  useEffect(() => {
    const load = async () => {
      try {
        const data = await getTranscriberConfig()
        setConfig(data)
        setSelectedType(data.transcriber_type)
        setSelectedModelSize(data.whisper_model_size)
      } catch (err: any) {
        show(errorMessage(err, '获取转写器配置失败'))
      } finally {
        setLoading(false)
      }
    }
    load()
    fetchStatuses()
  }, [fetchStatuses, show])

  useEffect(() => {
    const hasDownloading =
      modelStatuses.some(m => m.downloading) || mlxStatuses.some(m => m.downloading)
    if (!hasDownloading) return
    const timer = setInterval(fetchStatuses, 3000)
    return () => clearInterval(timer)
  }, [modelStatuses, mlxStatuses, fetchStatuses])

  const currentModels = selectedType === 'mlx-whisper' ? mlxStatuses : modelStatuses

  const doSave = async () => {
    setSaving(true)
    try {
      const payload: { transcriber_type: string; whisper_model_size?: string } = {
        transcriber_type: selectedType,
      }
      if (isWhisperType(selectedType)) payload.whisper_model_size = selectedModelSize
      await updateTranscriberConfig(payload)
      show('转写器配置已保存')
      await reloadConfig()
    } catch (err: any) {
      show(errorMessage(err, '保存失败'))
    } finally {
      setSaving(false)
      setConfirmSaveText(null)
    }
  }

  const handleSave = async () => {
    if (isWhisperType(selectedType)) {
      const pool = selectedType === 'mlx-whisper' ? mlxStatuses : modelStatuses
      const target = pool.find(m => m.model_size === selectedModelSize)
      if (target && !target.downloaded && !target.downloading) {
        setConfirmSaveText(
          `选择 ${selectedType} / ${selectedModelSize} 后，首次转写时会下载该模型（${
            sizeHints[selectedModelSize] || '体积未知'
          }）。\n网络较差时容易中断；推荐改用 Groq / 必剪 / 快手 等在线引擎。\n\n继续保存吗？`,
        )
        return
      }
    }
    await doSave()
  }

  const handleDownload = async (modelSize: string) => {
    try {
      await downloadTranscriberModel({ model_size: modelSize, transcriber_type: selectedType })
      show(`模型 ${modelSize} 开始下载`)
      setTimeout(fetchStatuses, 1000)
    } catch (err: any) {
      show(errorMessage(err, '下载请求失败'))
    }
  }

  const handleAddCustomModel = async () => {
    const name = newModelName.trim()
    const target = newModelTarget.trim()
    if (!name || !target) {
      show('请填写模型名称和 HF repo_id / 本地路径')
      return
    }
    setAddingModel(true)
    try {
      await addWhisperModel({ name, target })
      show(`已添加自定义模型 ${name}`)
      setNewModelName('')
      setNewModelTarget('')
      await reloadConfig()
      await fetchStatuses()
    } catch (err: any) {
      show(errorMessage(err, '添加失败'))
    } finally {
      setAddingModel(false)
    }
  }

  const handleDeleteCustomModel = async () => {
    if (!pendingDeleteName) return
    const name = pendingDeleteName
    setPendingDeleteName(null)
    try {
      await deleteWhisperModel(name)
      show(`已删除自定义模型 ${name}`)
      if (selectedModelSize === name) setSelectedModelSize('tiny')
      await reloadConfig()
      await fetchStatuses()
    } catch (err: any) {
      show(errorMessage(err, '删除失败'))
    }
  }

  if (loading) {
    return (
      <div className="page">
        <TopAppBar leading="back" title="音频转写配置" onBack={() => navigate('/settings')} />
        <div className="note-loading">
          <span className="circular-progress large" />
          <div className="note-loading-desc">加载中…</div>
        </div>
      </div>
    )
  }

  if (!config) {
    return (
      <div className="page">
        <TopAppBar leading="back" title="音频转写配置" onBack={() => navigate('/settings')} />
        <EmptyState
          icon="error"
          error
          title="无法加载配置"
          action={
            <button type="button" className="btn btn-tonal" onClick={() => window.location.reload()}>
              重新加载
            </button>
          }
        />
      </div>
    )
  }

  const typeOptions = config.available_types.map(t => ({ value: t.value, label: t.label }))
  const modelSizeOptions = config.whisper_model_sizes.map(size => {
    const status = currentModels.find(m => m.model_size === size)
    return {
      value: size,
      label: size,
      sub: status?.downloaded
        ? '已下载'
        : status?.downloading
          ? '下载中…'
          : status?.failed
            ? '下载失败'
            : `未下载${sizeHints[size] ? ` · ${sizeHints[size]}` : ''}`,
    }
  })

  const customModels = config.whisper_custom_models || {}
  const customEntries = Object.entries(customModels)

  return (
    <div className="page">
      <TopAppBar leading="back" title="音频转写配置" onBack={() => navigate('/settings')} />
      <div className="page-scroll hide-scrollbar settings-page-padding">
        <div className="form-stack">
          <section className="form-card">
            <div className="form-card-title">
              <Icon name="graphic_eq" />
              转写引擎
            </div>
            <SelectField
              label="转写器类型"
              value={selectedType}
              options={typeOptions}
              onChange={setSelectedType}
            />
            {isWhisperType(selectedType) && (
              <>
                <SelectField
                  label="Whisper 模型大小"
                  value={selectedModelSize}
                  options={modelSizeOptions}
                  onChange={setSelectedModelSize}
                />
              </>
            )}
            {selectedType === 'mlx-whisper' && !config.mlx_whisper_available && (
              <div className="banner error">
                <Icon name="warning" />
                <div className="banner-body">
                  MLX Whisper 当前不可用。需要 macOS 平台并安装{' '}
                  <code className="code-inline">pip install mlx_whisper</code>，安装后重启后端生效。
                </div>
              </div>
            )}
            <button
              type="button"
              className="btn btn-filled btn-block"
              disabled={saving || (selectedType === 'mlx-whisper' && !config.mlx_whisper_available)}
              onClick={handleSave}
            >
              {saving ? <span className="circular-progress small on-primary" /> : <Icon name="save" />}
              保存配置
            </button>
          </section>

          {isWhisperType(selectedType) && currentModels.length > 0 && (
            <section className="form-card">
              <div className="form-card-title">
                <Icon name="download" />
                模型管理
                <span className="title-tip">
                  {selectedType === 'mlx-whisper' ? 'MLX Whisper' : 'Faster Whisper'}
                </span>
              </div>
              {currentModels.map(model => (
                <div key={model.model_size} className="status-row">
                  <div className="flex-1">
                    <div className="status-row-name">
                      <span>{model.model_size}</span>
                      {model.downloaded ? (
                        <span className="badge primary">已下载</span>
                      ) : model.downloading ? (
                        <span className="badge secondary">
                          <span className="circular-progress small" />
                          下载中
                        </span>
                      ) : model.failed ? (
                        <span className="badge error">下载失败</span>
                      ) : (
                        <span className="badge outline">未下载</span>
                      )}
                    </div>
                    {sizeHints[model.model_size] && !model.failed && (
                      <div className="status-row-detail">约 {sizeHints[model.model_size]}</div>
                    )}
                    {model.failed && model.error && (
                      <div className="status-row-detail error">{model.error}</div>
                    )}
                  </div>
                  <div className="status-row-actions">
                    {!model.downloaded && !model.downloading && (
                      <button
                        type="button"
                        className="btn btn-tonal btn-sm"
                        onClick={() => handleDownload(model.model_size)}
                      >
                        <Icon name="download" />
                        {model.failed ? '重试' : '下载'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </section>
          )}

          {selectedType === 'fast-whisper' && (
            <section className="form-card">
              <div className="form-card-title">
                <Icon name="inventory_2" />
                自定义模型
              </div>
              {customEntries.length === 0 ? null : (
                <div>
                  {customEntries.map(([name, target]) => {
                    const status = modelStatuses.find(m => m.model_size === name)
                    return (
                      <div key={name} className="status-row">
                        <div className="flex-1">
                          <div className="status-row-name">
                            <span>{name}</span>
                            {status?.downloaded && (
                              <Icon name="check_circle" filled className="text-primary" size={18} />
                            )}
                            {status?.downloading && <span className="circular-progress small" />}
                            {status?.failed && <Icon name="error" className="text-error" size={18} />}
                          </div>
                          <div className="status-row-detail">{target}</div>
                          {status?.failed && status.error && (
                            <div className="status-row-detail error">{status.error}</div>
                          )}
                        </div>
                        <div className="status-row-actions">
                          <button
                            type="button"
                            className="icon-btn danger sm"
                            aria-label={`删除自定义模型 ${name}`}
                            onClick={() => setPendingDeleteName(name)}
                          >
                            <Icon name="delete" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              <TextField
                label="模型名称（自定义）"
                value={newModelName}
                onChange={setNewModelName}
                leadingIcon="label"
              />
              <TextField
                label="HF repo_id 或本地路径"
                value={newModelTarget}
                onChange={setNewModelTarget}
                leadingIcon="link"
              />
              <button
                type="button"
                className="btn btn-tonal btn-block"
                disabled={addingModel}
                onClick={handleAddCustomModel}
              >
                {addingModel ? (
                  <span className="circular-progress small" />
                ) : (
                  <Icon name="add" />
                )}
                添加
              </button>
            </section>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={!!confirmSaveText}
        title="确认保存转写配置？"
        message={confirmSaveText || ''}
        confirmLabel="继续保存"
        loading={saving}
        onConfirm={doSave}
        onCancel={() => setConfirmSaveText(null)}
      />
      <ConfirmDialog
        open={!!pendingDeleteName}
        title="删除自定义模型？"
        message={`将删除自定义模型映射「${pendingDeleteName || ''}」，已下载的模型文件不会被删除。`}
        confirmLabel="删除"
        danger
        onConfirm={handleDeleteCustomModel}
        onCancel={() => setPendingDeleteName(null)}
      />
    </div>
  )
}
