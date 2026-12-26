import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import EmptyState from '../../components/EmptyState'
import ProviderLogo from '../../components/ProviderLogo'
import { ConfirmDialog } from '../../components/Dialog'
import { useSnackbar } from '../../components/Snackbar'
import {
  useAndroidStore,
  type AndroidProvider,
} from '../../store/androidStore'

function maskKey(key: string): string {
  const k = (key || '').trim()
  if (!k) return ''
  if (k.length <= 8) return '*'.repeat(k.length)
  return `${k.slice(0, 4)}${'*'.repeat(Math.min(k.length - 8, 12))}${k.slice(-4)}`
}

/** 云服务列表页，API Key 只存在这台手机上 */
export default function AndroidModelsPage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const providers = useAndroidStore(s => s.providers)
  const removeProvider = useAndroidStore(s => s.removeProvider)
  const [pendingDelete, setPendingDelete] = useState<AndroidProvider | null>(null)

  const defaultOption = useAndroidStore(state => {
    const dm = state.defaultModel
    if (!dm) return null
    const p = state.providers.find(
      x => x.id === dm.providerId && x.apiKey.trim() && x.models.includes(dm.modelName),
    )
    return p ? `${dm.modelName} · ${p.name}` : null
  })

  const handleDelete = () => {
    if (!pendingDelete) return
    removeProvider(pendingDelete.id)
    show(`已删除 ${pendingDelete.name}`)
    setPendingDelete(null)
  }

  return (
    <div className="page">
      <TopAppBar
        leading="back"
        title="AI 模型"
        onBack={() => navigate('/settings')}
        actions={
          <button
            type="button"
            className="icon-btn"
            aria-label="添加云服务"
            onClick={() => navigate('/settings/models/new')}
          >
            <Icon name="add" />
          </button>
        }
      />

      <div className="page-scroll hide-scrollbar settings-page-padding">
        <section className="form-card" style={{ marginBottom: 16 }}>
          <div className="form-card-title">
            <Icon name="star" />
            当前默认模型
          </div>
          <div>{defaultOption || '未设置'}</div>
        </section>

        <button
          type="button"
          className="btn btn-filled btn-block"
          onClick={() => navigate('/settings/models/new')}
        >
          <Icon name="add" />
          添加云服务
        </button>

        <div className="settings-section-title">已配置的云服务</div>

        {providers.length === 0 ? (
          <EmptyState
            icon="cloud"
            title="还没有配置云服务"
            action={
              <button
                type="button"
                className="btn btn-filled"
                onClick={() => navigate('/settings/models/new')}
              >
                <Icon name="add" />
                添加云服务
              </button>
            }
          />
        ) : (
          <div className="list-section settings-list">
            {providers.map(provider => {
              const ready = !!provider.apiKey.trim() && provider.models.length > 0
              return (
                <div key={provider.id} className="list-item two-line provider-row">
                  <button
                    type="button"
                    className="provider-row-main"
                    onClick={() => navigate(`/settings/models/${provider.id}`)}
                  >
                    <span className="provider-icon">
                      <ProviderLogo presetId={provider.presetId} name={provider.name} size={24} />
                    </span>
                    <span className="list-body">
                      <span className="list-headline" style={{ display: 'block', fontWeight: 500 }}>
                        {provider.name}
                        {!ready && (
                          <span className="badge error" style={{ marginLeft: 8 }}>
                            {provider.models.length === 0 ? '未选择模型' : '未填 Key'}
                          </span>
                        )}
                      </span>
                      <span className="list-supporting" style={{ display: 'block' }}>
                        {provider.models[0] || '—'} · {maskKey(provider.apiKey)}
                      </span>
                    </span>
                  </button>
                  <span className="list-trailing" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className="icon-btn danger sm"
                      aria-label={`删除 ${provider.name}`}
                      onClick={() => setPendingDelete(provider)}
                    >
                      <Icon name="delete" />
                    </button>
                  </span>
                </div>
              )
            })}
          </div>
        )}

      </div>

      <ConfirmDialog
        open={!!pendingDelete}
        title="删除云服务？"
        message={`将删除「${pendingDelete?.name || ''}」的 API Key 与已选模型，仅影响本机。`}
        confirmLabel="删除"
        danger
        onConfirm={handleDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  )
}
