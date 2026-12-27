import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import Switch from '../../components/Switch'
import { useSnackbar } from '../../components/Snackbar'
import { invoke, isStandaloneApp } from '../../local/native'
import { isKeepAliveEnabled, setKeepAliveEnabled } from '../../local/keepAlive'

interface KeepAliveStatus {
  running: boolean
  batteryWhitelisted: boolean
  notifications: boolean
  foreground: boolean
}

/** 后台保活设置：开关 + 电池优化白名单 */
export default function KeepAliveSettingsPage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const [enabled, setEnabled] = useState(isKeepAliveEnabled)
  const [status, setStatus] = useState<KeepAliveStatus | null>(null)
  const aliveRef = useRef(true)

  const refresh = useCallback(async () => {
    if (!isStandaloneApp()) return
    try {
      const s = await invoke<KeepAliveStatus>('keepAliveStatus')
      if (aliveRef.current) setStatus(s)
    } catch {
      /* 查不到状态就先空着 */
    }
  }, [])

  useEffect(() => {
    aliveRef.current = true
    void refresh()
    const timer = window.setInterval(() => void refresh(), 1500)
    return () => {
      aliveRef.current = false
      window.clearInterval(timer)
    }
  }, [refresh])

  // 从系统弹窗回来，刷新一下白名单状态
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  const handleToggle = (on: boolean) => {
    setEnabled(on)
    setKeepAliveEnabled(on)
  }

  const handleBattery = async () => {
    try {
      const res = await invoke<{ whitelisted?: boolean; opened?: boolean }>('requestIgnoreBattery')
      if (res?.whitelisted) {
        show('已在电池优化白名单里')
        void refresh()
      }
    } catch (err: any) {
      show(err?.message || '打开设置失败')
    }
  }

  const running = !!status?.running
  const whitelisted = !!status?.batteryWhitelisted

  return (
    <div className="page">
      <TopAppBar leading="back" title="后台保活" onBack={() => navigate('/settings')} />
      <div className="page-scroll hide-scrollbar settings-page-padding">
        <div className="form-stack">
          <section className="form-card">
            <div className="switch-row">
              <div className="switch-row-label">
                <Icon name="battery_saver" />
                <div className="switch-row-text">
                  <div className="title">识别时保持后台运行</div>
                </div>
              </div>
              <Switch checked={enabled} onChange={handleToggle} ariaLabel="后台保活开关" />
            </div>
            {enabled && (
              <div className="helper-text" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Icon name={running ? 'bolt' : 'schedule'} size={16} />
                {running ? '保活中' : '开始识别后自动生效'}
              </div>
            )}
          </section>

          <section className="form-card">
            <div className="form-card-title">
              <Icon name="battery_alert" />
              电池优化
            </div>
            <div className="helper-text" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon name={whitelisted ? 'check_circle' : 'warning'} size={16} />
              {whitelisted ? '已允许后台运行' : '未允许'}
            </div>
            {!whitelisted && (
              <button type="button" className="btn btn-tonal btn-block" onClick={handleBattery}>
                <Icon name="battery_saver" />
                允许后台运行
              </button>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
