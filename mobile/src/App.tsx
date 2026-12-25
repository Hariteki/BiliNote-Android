import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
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
