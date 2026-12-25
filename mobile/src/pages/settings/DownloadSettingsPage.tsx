import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import Switch from '../../components/Switch'
import TextField from '../../components/TextField'
import { useSnackbar } from '../../components/Snackbar'
import { errorMessage } from '../../api/client'
import { getProxyConfig, updateProxyConfig } from '../../api/services'
import { videoPlatforms } from '../../constants'

export default function DownloadSettingsPage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()

  const [enabled, setEnabled] = useState(false)
  const [url, setUrl] = useState('')
  const [effective, setEffective] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    ;(async () => {
      try {
        const cfg = await getProxyConfig()
        setEnabled(!!cfg.enabled)
        setUrl(cfg.url || '')
        setEffective(cfg.effective || '')
      } catch (err: any) {
        show(errorMessage(err, '加载代理配置失败'))
      } finally {
        setLoading(false)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSave = async () => {
    if (enabled && !url.trim()) {
      show('请填写代理地址，或关闭代理开关')
      return
    }
    setSaving(true)
    try {
      const cfg = await updateProxyConfig({ enabled, url: url.trim() })
      setEnabled(!!cfg.enabled)
      setUrl(cfg.url || '')
      setEffective(cfg.effective || '')
      show('代理配置已保存')
    } catch (err: any) {
      show(errorMessage(err, '保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const fromEnv = !enabled && !!effective
  const cookiePlatforms = videoPlatforms.filter(p => p.value !== 'local')

  return (
    <div className="page">
      <TopAppBar leading="back" title="下载配置" onBack={() => navigate('/settings')} />
      <div className="page-scroll hide-scrollbar settings-page-padding">
        <div className="form-stack">
          <section className="form-card">
            <div className="switch-row">
              <div className="switch-row-label">
                <Icon name="vpn_lock" />
                <div className="switch-row-text">
                  <div className="title">全局代理</div>
                </div>
              </div>
              <Switch checked={enabled} onChange={setEnabled} ariaLabel="全局代理开关" />
            </div>

            {loading ? (
              <div className="helper-text">加载代理配置…</div>
            ) : (
              <>
                <TextField
                  label="代理地址"
                  value={url}
                  onChange={setUrl}
                  disabled={!enabled}
                  inputMode="url"
                  leadingIcon="link"
                  autoComplete="off"
                  supportingText={
                    fromEnv
                      ? `当前生效（来自环境变量）：${effective}`
                      : enabled && effective
                        ? `当前生效：${effective}`
                        : undefined
                  }
                />
                <button
                  type="button"
                  className="btn btn-filled btn-block"
                  disabled={saving}
                  onClick={handleSave}
                >
                  {saving ? (
                    <span className="circular-progress small on-primary" />
                  ) : (
                    <Icon name="save" />
                  )}
                  {saving ? '保存中…' : '保存代理配置'}
                </button>
              </>
            )}
          </section>

          <div className="settings-section-title" style={{ paddingLeft: 4 }}>
            平台 Cookie
          </div>
          <div className="list-section settings-list">
            {cookiePlatforms.map(platform => (
              <button
                key={platform.value}
                type="button"
                className="list-item"
                onClick={() => navigate(`/settings/download/${platform.value}`)}
              >
                <span className="provider-icon">
                  <Icon name={platform.icon} />
                </span>
                <span className="list-body">
                  <span className="list-headline">{platform.label}</span>
                </span>
                <span className="list-trailing">
                  <Icon name="chevron_right" />
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
