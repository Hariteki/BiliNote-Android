import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import TopAppBar from '../components/TopAppBar'
import Icon from '../components/Icon'
import FilterChip from '../components/FilterChip'
import { useSnackbar } from '../components/Snackbar'
import { useThemeStore } from '../store/themeStore'
import type { ThemeMode } from '../store/themeStore'
import { getNativeBridge, isAndroidMode } from '../utils/android'
import { invoke, isStandaloneApp } from '../local/native'

const webMenuItems = [
  {
    icon: 'smart_toy',
    title: 'AI 模型设置',
    path: '/settings/models',
    tone: 'primary',
  },
  {
    icon: 'graphic_eq',
    title: '音频转写配置',
    path: '/settings/transcriber',
    tone: 'secondary',
  },
  {
    icon: 'download',
    title: '下载配置',
    path: '/settings/download',
    tone: 'tertiary',
  },
  {
    icon: 'monitor_heart',
    title: '部署监控',
    path: '/settings/monitor',
    tone: 'success',
  },
]

const androidMenuItems = [
  {
    icon: 'smart_toy',
    title: 'AI 模型',
    path: '/settings/models',
    tone: 'primary',
  },
  {
    icon: 'tune',
    title: '生成设置',
    path: '/settings/generation',
    tone: 'tertiary',
  },
  {
    icon: 'graphic_eq',
    title: '音频转写',
    path: '/settings/transcriber',
    tone: 'secondary',
  },
  {
    icon: 'battery_saver',
    title: '后台保活',
    path: '/settings/keepalive',
    tone: 'success',
  },
]

const menuItems = isAndroidMode ? androidMenuItems : webMenuItems

const themeOptions: { value: ThemeMode; label: string; icon: string }[] = [
  { value: 'system', label: '跟随系统', icon: 'brightness_auto' },
  { value: 'light', label: '浅色', icon: 'light_mode' },
  { value: 'dark', label: '深色', icon: 'dark_mode' },
]

function readBiliLoginState(): { loggedIn?: boolean; uname?: string } {
  try {
    const raw = getNativeBridge()?.getBiliLoginState?.()
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export default function SettingsPage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const themeMode = useThemeStore(state => state.mode)
  const setThemeMode = useThemeStore(state => state.setMode)
  const standalone = isStandaloneApp()
  const [biliState, setBiliState] = useState(readBiliLoginState)

  const handleBiliLogin = async () => {
    try {
      const res = await invoke<{ loggedIn?: boolean; uname?: string }>('openBiliLogin')
      setBiliState(res || {})
      show(res?.loggedIn ? `已登录：${res.uname || '哔哩哔哩账号'}` : '未登录')
    } catch (err: any) {
      show(err?.message || '登录失败')
    }
  }

  const handleBiliLogout = async () => {
    try {
      await invoke('biliLogout')
      setBiliState({})
      show('已退出哔哩哔哩账号')
    } catch (err: any) {
      show(err?.message || '退出失败')
    }
  }

  return (
    <div className="page">
      <TopAppBar title="设置" />
      <div className="page-scroll hide-scrollbar settings-page-padding">
        <div className="settings-section-title">功能设置</div>
        <div className="list-section settings-list">
          {menuItems.map(item => (
            <button
              key={item.path}
              type="button"
              className="list-item"
              onClick={() => navigate(item.path)}
            >
              <span className={`list-leading icon-tone tone-${item.tone}`}>
                <Icon name={item.icon} />
              </span>
              <span className="list-body">
                <span className="list-headline">{item.title}</span>
              </span>
              <span className="list-trailing">
                <Icon name="chevron_right" />
              </span>
            </button>
          ))}
        </div>

        <div className="settings-section-title">外观</div>
        <div className="card card-outlined card-pad">
          <div className="chip-row">
            {themeOptions.map(opt => (
              <FilterChip
                key={opt.value}
                label={opt.label}
                icon={opt.icon}
                selected={themeMode === opt.value}
                onClick={() => setThemeMode(opt.value)}
              />
            ))}
          </div>
        </div>

        <div className="settings-section-title">其他</div>
        <div className="list-section settings-list">
          {isAndroidMode && standalone && (
            <button type="button" className="list-item two-line" onClick={handleBiliLogin}>
              <span className="list-leading icon-tone tone-primary">
                <Icon name="account_circle" />
              </span>
              <span className="list-body">
                <span className="list-headline">哔哩哔哩账号</span>
                <span className="list-supporting">
                  {biliState.loggedIn ? biliState.uname || '已登录' : '未登录'}
                </span>
              </span>
              <span className="list-trailing">
                <Icon name={biliState.loggedIn ? 'check_circle' : 'login'} />
              </span>
            </button>
          )}
          {isAndroidMode && standalone && biliState.loggedIn && (
            <button type="button" className="list-item" onClick={handleBiliLogout}>
              <span className="list-leading icon-tone tone-warning">
                <Icon name="logout" />
              </span>
              <span className="list-body">
                <span className="list-headline">退出哔哩哔哩账号</span>
              </span>
              <span className="list-trailing">
                <Icon name="chevron_right" />
              </span>
            </button>
          )}
          {isAndroidMode && !standalone && (
            <button
              type="button"
              className="list-item two-line"
              onClick={() => getNativeBridge()?.openServerSettings?.()}
            >
              <span className="list-leading icon-tone tone-secondary">
                <Icon name="dns" />
              </span>
              <span className="list-body">
                <span className="list-headline">服务器地址</span>
                <span className="list-supporting">
                  {getNativeBridge()?.getServerUrl?.() || ''}
                </span>
              </span>
              <span className="list-trailing">
                <Icon name="edit" />
              </span>
            </button>
          )}
          {!isAndroidMode && (
            <a
              className="list-item"
              href="/?desktop=1"
              style={{ color: 'inherit' }}
            >
              <span className="list-leading icon-tone tone-primary">
                <Icon name="desktop_windows" />
              </span>
              <span className="list-body">
                <span className="list-headline">打开桌面版</span>
              </span>
              <span className="list-trailing">
                <Icon name="open_in_new" />
              </span>
            </a>
          )}
        </div>

        <div className="helper-text" style={{ textAlign: 'center', padding: '24px 0 8px' }}>
          BiliNote {isAndroidMode ? 'Android' : 'Mobile'} v{__APP_VERSION__}
        </div>
      </div>
    </div>
  )
}
