import { useEffect, useRef } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import NavigationBar from './components/NavigationBar'
import RunningNotice from './components/RunningNotice'
import Icon from './components/Icon'
import { SnackbarProvider } from './components/Snackbar'
import { useBackendCheck } from './hooks/useBackendCheck'
import { useTaskPolling } from './hooks/useTaskPolling'
import { useHistorySync } from './hooks/useHistorySync'
import { useThemeStore, resolveTheme } from './store/themeStore'
import { getDefaultModelOption, useAndroidStore } from './store/androidStore'
import { useQueueRunner } from './local/queueRunner'
import { isStandaloneApp } from './local/native'
import CreatePage from './pages/CreatePage'
import HistoryPage from './pages/HistoryPage'
import FavoritesPage from './pages/FavoritesPage'
import NotePage from './pages/NotePage'
import SettingsPage from './pages/SettingsPage'
import OnboardingPage from './pages/OnboardingPage'
import ModelsPage from './pages/settings/ModelsPage'
import ProviderFormPage from './pages/settings/ProviderFormPage'
import TranscriberPage from './pages/settings/TranscriberPage'
import DownloadSettingsPage from './pages/settings/DownloadSettingsPage'
import CookiePage from './pages/settings/CookiePage'
import MonitorPage from './pages/settings/MonitorPage'
import AndroidModelsPage from './pages/settings/AndroidModelsPage'
import AndroidProviderFormPage from './pages/settings/AndroidProviderFormPage'
import AndroidTranscriberPage from './pages/settings/AndroidTranscriberPage'
import GenerationSettingsPage from './pages/settings/GenerationSettingsPage'
import { isAndroidMode } from './utils/android'

const mainRoutes = ['/', '/history', '/favorites', '/note', '/settings']

/**
 * 页面层级：返回键回到「上一级」而不是浏览器历史里的「上一个页面」。
 * 子页面 → 父级路由；底部导航的顶层页面（历史/收藏夹/设置）→ 首页；首页/引导页 → 退出 App（返回 null）。
 */
function parentRoute(pathname: string): string | null {
  const p = pathname.replace(/\/+$/, '') || '/'
  if (p === '/') return null
  if (p === '/note') return '/history'
  if (p === '/settings/models') return '/settings'
  if (p.startsWith('/settings/models/')) return '/settings/models'
  if (p === '/settings/download') return '/settings'
  if (p.startsWith('/settings/download/')) return '/settings/download'
  if (p === '/settings/generation' || p === '/settings/transcriber' || p === '/settings/monitor') {
    return '/settings'
  }
  if (p === '/history' || p === '/favorites' || p === '/settings') return '/'
  if (p === '/onboarding') return null
  return '/'
}

/**
 * 手机返回键（原生 onBackPressed 会调用 window.__bilinoteBack()）：
 *  - 返回 'handled' 表示已处理（页面已变化 / 弹层已关闭）
 *  - 返回 'exit' 表示已是顶层页面，由原生侧退出 App
 * 优先级：页面注册的浮层（如历史页多选模式）→ 打开的对话框/底部弹层/图片预览 → 上一级路由 → 退出
 */
function useAndroidBackHandler() {
  const navigate = useNavigate()
  const location = useLocation()
  const locRef = useRef(location.pathname)
  locRef.current = location.pathname

  useEffect(() => {
    const handler = (): string => {
      // 1) 打开的对话框 / 底部弹层 / 图片预览：返回 = 关闭弹层（各组件都在 Esc 上挂了关闭逻辑）
      if (document.querySelector('.dialog-scrim, .sheet-scrim, .image-viewer')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        return 'handled'
      }
      // 2) 页面自己注册的返回拦截（例如历史页多选模式：返回 = 取消多选）
      const overlayBack = (window as any).__bilinoteOverlayBack
      if (typeof overlayBack === 'function') {
        try {
          if (overlayBack() === true) return 'handled'
        } catch {
          /* ignore */
        }
      }
      // 3) 子页面 → 上一级父页面
      const parent = parentRoute(locRef.current)
      if (parent) {
        navigate(parent)
        return 'handled'
      }
      // 4) 顶层页面 → 退出 App
      return 'exit'
    }
    ;(window as any).__bilinoteBack = handler
    return () => {
      if ((window as any).__bilinoteBack === handler) delete (window as any).__bilinoteBack
    }
  }, [navigate])
}

function useApplyTheme() {
  const mode = useThemeStore(state => state.mode)

  useEffect(() => {
    const apply = () => {
      const resolved = resolveTheme(mode)
      document.documentElement.dataset.theme = resolved
      const meta = document.querySelector('meta[name="theme-color"]')
      if (meta) meta.setAttribute('content', resolved === 'dark' ? '#10131c' : '#faf8ff')
    }
    apply()
    if (mode === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)')
      const listener = () => apply()
      if (mq.addEventListener) mq.addEventListener('change', listener)
      else mq.addListener(listener)
      return () => {
        if (mq.removeEventListener) mq.removeEventListener('change', listener)
        else mq.removeListener(listener)
      }
    }
  }, [mode])
}

function AppShell() {
  const backend = useBackendCheck()
  useTaskPolling(3000)
  useHistorySync(5000)
  useQueueRunner()
  useApplyTheme()
  useAndroidBackHandler()
  const location = useLocation()
  const standalone = isStandaloneApp()
  const setupOk = useAndroidStore(
    state => state.onboardingCompleted && !!getDefaultModelOption(),
  )
  const showNav = mainRoutes.includes(location.pathname)

  useEffect(() => {
    document.documentElement.style.setProperty('--snackbar-offset', showNav ? '96px' : '16px')
  }, [showNav])

  // 独立 App：首次启动强制引导完成 API Key / 视觉模型 / 生成参数设置
  if (standalone && !setupOk && location.pathname !== '/onboarding') {
    return <Navigate to="/onboarding" replace />
  }

  if (!backend.initialized) {
    return (
      <div className="app-frame">
        <div className="boot-screen">
          <img src="/m/icon.svg" alt="BiliNote" />
          {backend.failed ? (
            <>
              <div className="empty-state-icon error">
                <Icon name="error" />
              </div>
              <div className="boot-title">启动失败</div>
              <div className="boot-desc">
                {backend.lastError || '应用初始化未完成'}。
              </div>
              <button type="button" className="btn btn-filled" onClick={backend.retry}>
                <Icon name="refresh" />
                重试
              </button>
            </>
          ) : (
            <>
              <span className="circular-progress large" />
              <div className="boot-title">正在初始化…</div>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="app-frame">
      <main className="app-main">
        <Routes>
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/" element={<CreatePage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/favorites" element={<FavoritesPage />} />
          <Route path="/note" element={<NotePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/models" element={isAndroidMode ? <AndroidModelsPage /> : <ModelsPage />} />
          <Route
            path="/settings/models/new"
            element={isAndroidMode ? <AndroidProviderFormPage isCreate /> : <ProviderFormPage isCreate />}
          />
          <Route
            path="/settings/models/:id"
            element={isAndroidMode ? <AndroidProviderFormPage /> : <ProviderFormPage />}
          />
          <Route
            path="/settings/generation"
            element={isAndroidMode ? <GenerationSettingsPage /> : <SettingsPage />}
          />
          <Route path="/settings/transcriber" element={isAndroidMode ? <AndroidTranscriberPage /> : <TranscriberPage />} />
          <Route path="/settings/download" element={<DownloadSettingsPage />} />
          <Route path="/settings/download/:platform" element={<CookiePage />} />
          <Route path="/settings/monitor" element={<MonitorPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <RunningNotice />
      {showNav && <NavigationBar />}
    </div>
  )
}

export default function App() {
  return (
    <SnackbarProvider>
      <BrowserRouter basename="/m">
        <AppShell />
      </BrowserRouter>
    </SnackbarProvider>
  )
}
