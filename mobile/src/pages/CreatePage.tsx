import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import TopAppBar from '../components/TopAppBar'
import Icon from '../components/Icon'
import TextField from '../components/TextField'
import { useSnackbar } from '../components/Snackbar'
import { errorMessage } from '../api/client'
import { generateNote, type GenerateNotePayload } from '../api/services'
import { useTaskStore } from '../store/taskStore'
import { useThemeStore, resolveTheme } from '../store/themeStore'
import {
  applyAndroidPayload,
  getDefaultModelOption,
  isSetupComplete,
  stripSecrets,
  useAndroidStore,
} from '../store/androidStore'
import { useQueueStore } from '../local/queueStore'
import { isStandaloneApp } from '../local/native'
import { isLikelyBiliInput, normalizeBiliInput } from '../local/biliUrl'
import { getNativeBridge, readClipboardText } from '../utils/android'
import { styleLabel } from '../constants'

export default function CreatePage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const addPendingTask = useTaskStore(state => state.addPendingTask)
  const themeMode = useThemeStore(state => state.mode)
  const setThemeMode = useThemeStore(state => state.setMode)
  const generation = useAndroidStore(state => state.generation)
  const defaultModel = useAndroidStore(state => state.defaultModel)
  const providers = useAndroidStore(state => state.providers)
  const standalone = isStandaloneApp()

  const [videoUrl, setVideoUrl] = useState('')
  const [extras, setExtras] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // 从 B 站 App 分享进来时，自动把视频链接填好
  useEffect(() => {
    if (!standalone) return
    try {
      const params = new URLSearchParams(window.location.search)
      const share = params.get('share')
      if (share) {
        setVideoUrl(normalizeBiliInput(share))
        window.history.replaceState(null, '', window.location.pathname)
        show('已从分享内容填入视频链接')
      }
    } catch {
      /* 地址栏解析失败就跳过 */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (standalone && !isSetupComplete()) {
    return <Navigate to="/onboarding" replace />
  }

  const modelOption = getDefaultModelOption()
  const modelLabel = modelOption
    ? `${modelOption.modelName} · ${modelOption.providerName}`
    : defaultModel
      ? (() => {
          const p = providers.find(x => x.id === defaultModel.providerId)
          return `${defaultModel.modelName} · ${p?.name || '未配置'}`
        })()
      : '未设置'

  const handleThemeToggle = () => {
    const resolved = resolveTheme(themeMode)
    setThemeMode(resolved === 'dark' ? 'light' : 'dark')
  }

  const handlePaste = async () => {
    const text = await readClipboardText()
    if (!text.trim()) {
      if (getNativeBridge()?.getClipboardText) {
        show('剪贴板为空，请先复制视频链接或分享文本')
      } else {
        show('剪贴板为空')
      }
      return
    }
    setVideoUrl(normalizeBiliInput(text))
    setError('')
    show('已粘贴并识别哔哩哔哩内容')
  }

  const handleSubmit = async () => {
    if (submitting) return
    const raw = videoUrl.trim()
    if (!raw) {
      setError('请输入哔哩哔哩视频链接、BV 号或分享文本')
      return
    }
    if (!isLikelyBiliInput(raw)) {
      setError('仅支持哔哩哔哩视频链接、BV 号或分享文本')
      return
    }
    const dm = getDefaultModelOption()
    if (!dm) {
      show('默认模型不可用，请重新在设置中配置 API Key 与模型')
      navigate('/settings/models')
      return
    }
    if (!standalone) {
      show('网页模式暂不支持本地生成，请使用 BiliNote 安卓客户端')
      return
    }

    const payload: GenerateNotePayload = {
      video_url: normalizeBiliInput(raw),
      platform: 'bilibili',
      quality: 'medium',
      model_name: dm.modelName,
      provider_id: dm.providerId,
      format: generation.formats || [],
      style: generation.style || 'minimal',
      extras: extras.trim(),
      screenshot: false,
      link: false,
      video_understanding: true,
      video_interval: generation.videoInterval || 6,
      grid_size: [generation.gridCols || 2, generation.gridRows || 2],
    }

    setSubmitting(true)
    try {
      // 先检查本地配的 Key 和转写是否可用，再把密钥去掉，别存进任务队列
      const resolved = applyAndroidPayload(payload)
      const stripped = stripSecrets(resolved)
      const data = await generateNote(stripped)
      const taskId = data.task_id
      addPendingTask(taskId, 'bilibili', stripped as any)
      useQueueStore.getState().addEntry(taskId, stripped)
      setVideoUrl('')
      setExtras('')
      setError('')
      show('已加入识别队列')
      navigate('/history?tab=queue')
    } catch (err: any) {
      show(errorMessage(err, '提交失败，请稍后重试'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="page">
      <TopAppBar
        title="BiliNote"
        actions={
          <>
            <button
              type="button"
              className="icon-btn"
              aria-label="切换深浅色"
              onClick={handleThemeToggle}
            >
              <Icon name={resolveTheme(themeMode) === 'dark' ? 'light_mode' : 'dark_mode'} />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="设置"
              onClick={() => navigate('/settings')}
            >
              <Icon name="settings" />
            </button>
          </>
        }
      />

      <div className="page-scroll create-scroll hide-scrollbar">
        <div className="form-stack">
          <section className="form-card">
            <div className="form-card-title">
              <Icon name="link" />
              视频链接
            </div>
            <TextField
              label="视频链接 / BV 号 / 分享文本"
              value={videoUrl}
              onChange={v => {
                setVideoUrl(v)
                if (error) setError('')
              }}
              leadingIcon="link"
              inputMode="text"
              autoComplete="off"
              error={!!error}
              supportingText={error || undefined}
              trailingWide={!!videoUrl}
              trailing={
                <>
                  <button
                    type="button"
                    className="icon-btn sm"
                    aria-label="一键粘贴视频链接"
                    title="一键粘贴"
                    onClick={handlePaste}
                  >
                    <Icon name="content_paste" />
                  </button>
                  {videoUrl && (
                    <button
                      type="button"
                      className="icon-btn sm"
                      aria-label="清空链接"
                      onClick={() => {
                        setVideoUrl('')
                        setError('')
                      }}
                    >
                      <Icon name="close" />
                    </button>
                  )}
                </>
              }
              onEnter={handleSubmit}
            />
          </section>

          <section className="form-card">
            <TextField
              label="备注/要求"
              value={extras}
              onChange={setExtras}
              multiline
              rows={3}
            />
          </section>

          <section className="form-card">
            <button
              type="button"
              className="list-item"
              style={{ padding: '4px 0', minHeight: 56 }}
              onClick={() => navigate('/settings/generation')}
            >
              <span className="list-leading icon-tone tone-tertiary">
                <Icon name="tune" />
              </span>
              <span className="list-body">
                <span className="list-headline">当前默认设置</span>
                <span className="list-supporting spec-chips">
                  <span className="spec-chip">
                    <Icon name="smart_toy" />
                    {modelLabel}
                  </span>
                  <span className="spec-chip">
                    <Icon name="palette" />
                    {styleLabel(generation.style)}
                  </span>
                  <span className="spec-chip">
                    <Icon name="timer" />
                    每 {generation.videoInterval}s
                  </span>
                  <span className="spec-chip">
                    <Icon name="grid_view" />
                    {generation.gridCols}×{generation.gridRows}
                  </span>
                </span>
              </span>
              <span className="list-trailing">
                <Icon name="chevron_right" />
              </span>
            </button>
          </section>

          <button
            type="button"
            className="btn btn-filled btn-block"
            disabled={submitting}
            onClick={handleSubmit}
          >
            {submitting ? (
              <>
                <span className="circular-progress small on-primary" />
                提交中…
              </>
            ) : (
              <>
                <Icon name="playlist_add" filled />
                加入识别队列
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
