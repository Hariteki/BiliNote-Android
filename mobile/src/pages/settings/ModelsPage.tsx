import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import Switch from '../../components/Switch'
import EmptyState from '../../components/EmptyState'
import { useSnackbar } from '../../components/Snackbar'
import { errorMessage } from '../../api/client'
import { getAllProviders, updateProvider } from '../../api/services'
import { providerIcon } from '../../constants'
import type { Provider } from '../../types'

export default function ModelsPage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const [providers, setProviders] = useState<Provider[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [togglingId, setTogglingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const list = await getAllProviders()
      setProviders(Array.isArray(list) ? list : [])
    } catch (err: any) {
      setError(errorMessage(err, '加载模型供应商失败'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const handleToggle = async (provider: Provider, checked: boolean) => {
    setTogglingId(provider.id)
    const nextEnabled = checked ? 1 : 0
    setProviders(prev =>
      prev.map(p => (p.id === provider.id ? { ...p, enabled: nextEnabled } : p)),
    )
    try {
      await updateProvider({ id: provider.id, enabled: nextEnabled })
      show(`${provider.name} 已${checked ? '启用' : '停用'}`)
    } catch (err: any) {
      setProviders(prev =>
        prev.map(p => (p.id === provider.id ? { ...p, enabled: provider.enabled } : p)),
      )
      show(errorMessage(err, '更新供应商状态失败'))
    } finally {
      setTogglingId(null)
    }
  }

  return (
    <div className="page">
      <TopAppBar
        leading="back"
        title="AI 模型设置"
        onBack={() => navigate('/settings')}
        actions={
          <button
            type="button"
            className="icon-btn"
            aria-label="添加模型供应商"
            onClick={() => navigate('/settings/models/new')}
          >
            <Icon name="add" />
          </button>
        }
      />

      <div className="page-scroll hide-scrollbar settings-page-padding">
        <button
          type="button"
          className="btn btn-filled btn-block"
          onClick={() => navigate('/settings/models/new')}
        >
          <Icon name="add" />
          添加模型供应商
        </button>

        <div className="settings-section-title">模型供应商列表</div>

        {loading && providers.length === 0 ? (
          <div className="empty-state">
            <span className="circular-progress large" />
            <div className="empty-state-desc">正在加载供应商…</div>
          </div>
        ) : error ? (
          <EmptyState
            icon="cloud_off"
            error
            title="加载失败"
            description={error}
            action={
              <button type="button" className="btn btn-tonal" onClick={load}>
                重试
              </button>
            }
          />
        ) : providers.length === 0 ? (
          <EmptyState
            icon="smart_toy"
            title="还没有模型供应商"
          />
        ) : (
          <div className="list-section settings-list">
            {providers.map(provider => (
              <div key={provider.id} className="list-item two-line provider-row">
                <button
                  type="button"
                  className="provider-row-main"
                  onClick={() => navigate(`/settings/models/${provider.id}`)}
                >
                  <span className="provider-icon">
                    <Icon name={providerIcon(provider.logo, provider.name)} />
                  </span>
                  <span className="list-body">
                    <span className="list-headline" style={{ display: 'block', fontWeight: 500 }}>
                      {provider.name}
                    </span>
                    <span className="list-supporting" style={{ display: 'block' }}>
                      {provider.type === 'custom' ? '自定义' : '内置'} · {provider.base_url}
                    </span>
                  </span>
                </button>
                <span className="list-trailing" style={{ gap: 4 }}>
                  <Switch
                    checked={provider.enabled === 1}
                    disabled={togglingId === provider.id}
                    ariaLabel={`${provider.name} 启用开关`}
                    onChange={checked => handleToggle(provider, checked)}
                  />
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
