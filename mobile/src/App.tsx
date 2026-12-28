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
import { useTaskStore } from './store/taskStore'
import { initViewedTasks } from './store/viewedStore'
import { getDefaultModelOption, useAndroidStore } from './store/androidStore'
import { useQueueRunner } from './local/queueRunner'
import { isStandaloneApp } from './local/native'
import CreatePage from './pages/CreatePage'
import HistoryPage from './pages/HistoryPage'
import FavoritesPage from './pages/favorites/FavoritesPage'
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
import KeepAliveSettingsPage from './pages/settings/KeepAliveSettingsPage'
import { initKeepAlive } from './local/keepAlive'
import { isAndroidMode, syncSystemBars } from './utils/android'

const mainRoutes = ['/', '/history', '/favorites', '/note', '/settings']

/** 按返回键该回哪个页面：子页面回上一级，底栏那几个大页面回首页，首页和引导页返回 null 表示该退出 App 了 */
function parentRoute(pathname: string): string | null {
  const p = pathname.replace(/\/+$/, '') || '/'
  if (p === '/') return null
  if (p === '/note') return '/history'
  if (p === '/settings/models') return '/settings'
  if (p.startsWith('/settings/models/')) return '/settings/models'
  if (p === '/settings/download') return '/settings'
  if (p.startsWith('/settings/download/')) return '/settings/download'
  if (
    p === '/settings/generation' ||
    p === '/settings/transcriber' ||
    p === '/settings/keepalive' ||
    p === '/settings/monitor'
  ) {
    return '/settings'
  }
  if (p === '/history' || p === '/favorites' || p === '/settings') return '/'
  if (p === '/onboarding') return null
  return '/'
}

/**
 * 接管手机的物理返回键：安卓壳按下返回键时会调用 window.__bilinoteBack()。
 * 返回 'handled' 表示页面这边处理掉了，返回 'exit' 表示已经退到头，让安卓壳退出 App。
 */
function useAndroidBackHandler() {
  const navigate = useNavigate()
  const location = useLocation()
  const locRef = useRef(location.pathname)
  locRef.current = location.pathname

  useEffect(() => {
    const handler = (): string => {
      // 1) 有弹窗、底部弹层或图片预览开着：返回就当按了 Esc，把它关掉
      if (document.querySelector('.dialog-scrim, .sheet-scrim, .image-viewer')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        return 'handled'
      }
      // 2) 页面自己要先处理返回的情况，比如历史页多选时，返回就是取消多选
      const overlayBack = (window as any).__bilinoteOverlayBack
      if (typeof overlayBack === 'function') {
        try {
          if (overlayBack() === true) return 'handled'
        } catch {
          /* 页面自己处理时出错，就当它没处理 */
        }
      }
      // 3) 普通子页面，回到它的上一级
      const parent = parentRoute(locRef.current)
      if (parent) {
        navigate(parent)
        return 'handled'
      }
      // 4) 已经是顶层页面了，交给安卓壳退出 App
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
      syncSystemBars()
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
  const taskStoreHydrated = useTaskStore(state => state.hydrated)

  // 第一次启用「没看过黄点」：把升级前已经有的笔记先记成看过的，旧笔记不会突然全亮黄点
  useEffect(() => {
    if (!taskStoreHydrated) return
    initViewedTasks(useTaskStore.getState().tasks.map(t => t.id))
  }, [taskStoreHydrated])

  // 页面有没有底栏会影响最底部手势条要匹配的颜色，路由一变就同步给安卓壳
  useEffect(() => {
    syncSystemBars(showNav)
  }, [showNav, location.pathname])

  // 接上后台保活：收掉上次残留的服务，盯着排队变化
  useEffect(() => {
    initKeepAlive()
  }, [])

  // 独立 App 第一次打开，要先做完设置（Key、能看图的模型、生成参数）才能用
  if (standalone && !setupOk && location.pathname !== '/onboarding') {
    return <Navigate to="/onboarding" replace />
  }

  if (!backend.initialized) {
    return (
      <div className="app-frame">
        <div className="boot-screen">
          <img src="/m/icon.svg" alt="哔哩笔记" />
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
          <Route
            path="/settings/keepalive"
            element={isAndroidMode ? <KeepAliveSettingsPage /> : <SettingsPage />}
          />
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
