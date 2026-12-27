import { useCallback, useEffect, useRef, useState } from 'react'
import Icon from './Icon'
import { useSnackbar } from './Snackbar'
import { getNativeBridge, invoke } from '../local/native'

interface LocalAsrStatus {
  installed: boolean
  downloading: boolean
  downloadedBytes: number
  totalBytes: number
  percent: number
  stage: string
  source: string
  error: string
  engine: string
  model: string
  sizeMB: number
}

interface LocalAsrPanelProps {
  /** 模型装好 / 删掉时通知父组件（设置页用来提示“已保存但还要下载模型”） */
  onInstalledChange?: (installed: boolean) => void
}

const MB = 1024 * 1024
const fmtMB = (bytes: number) => (bytes / MB).toFixed(1)

/**
 * 本地语音转写设置卡片：显示模型有没有下载、下载进度条，以及下载 / 删除按钮。
 * 模型存在 App 私有目录里（约 228MB），下载一次之后离线就能一直用。
 */
export default function LocalAsrPanel({ onInstalledChange }: LocalAsrPanelProps) {
  const { show } = useSnackbar()
  const [status, setStatus] = useState<LocalAsrStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const aliveRef = useRef(true)
  const installedRef = useRef(false)

  const refresh = useCallback(async () => {
    if (!getNativeBridge()) return
    try {
      const s = await invoke<LocalAsrStatus>('localAsrStatus')
      if (!aliveRef.current) return
      setStatus(s)
      if (s.installed !== installedRef.current) {
        installedRef.current = s.installed
        onInstalledChange?.(s.installed)
      }
    } catch (err: any) {
      if (aliveRef.current) setActionError(err?.message || '读取本地模型状态失败')
    }
  }, [onInstalledChange])

  useEffect(() => {
    aliveRef.current = true
    void refresh()
    const timer = window.setInterval(() => {
      void refresh()
    }, 900)
    return () => {
      aliveRef.current = false
      window.clearInterval(timer)
    }
  }, [refresh])

  const handleDownload = async () => {
    setActionError('')
    setBusy(true)
    try {
      const s = await invoke<LocalAsrStatus>('localAsrDownload')
      if (aliveRef.current) setStatus(s)
      await refresh()
    } catch (err: any) {
      setActionError(err?.message || '开始下载失败')
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }

  const handleDelete = async () => {
    setActionError('')
    setBusy(true)
    try {
      const s = await invoke<LocalAsrStatus>('localAsrDelete')
      if (aliveRef.current) setStatus(s)
      show('已删除本地模型')
      await refresh()
    } catch (err: any) {
      setActionError(err?.message || '删除失败')
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }

  const downloading = !!status?.downloading
  const installed = !!status?.installed
  const verifying = downloading && status?.stage === 'verifying'
  const percent = Math.max(0, Math.min(100, Number(status?.percent) || 0))

  return (
    <section className="form-card">
      <div className="form-card-title">
        <Icon name="phone_android" />
        本地语音转写（离线）
      </div>
      <p className="helper-text" style={{ marginTop: 0 }}>
        在手机 CPU 上跑 SenseVoice 小模型：不用联网、不用 API Key，骁龙 / 联发科都能用，支持中英日韩粤。
        模型约 {status?.sizeMB || 228}MB，只需下载一次。
      </p>

      {!status && (
        <div className="helper-text">正在检查本地模型…</div>
      )}

      {status && installed && (
        <>
          <div className="helper-text" style={{ color: 'var(--md-sys-color-primary)' }}>
            <Icon name="check_circle" size={16} /> 模型已就绪，可离线转写
          </div>
          <button
            type="button"
            className="btn btn-outlined btn-block"
            disabled={busy || downloading}
            onClick={handleDelete}
          >
            <Icon name="delete" />
            删除本地模型（释放 {status.sizeMB}MB）
          </button>
        </>
      )}

      {status && !installed && downloading && (
        <>
          <div className="linear-progress" style={{ margin: '8px 0' }}>
            <div className="bar" style={{ width: `${verifying ? 100 : percent}%` }} />
          </div>
          <div className="helper-text">
            {verifying
              ? '下载完成，正在校验模型文件…'
              : `正在下载本地模型 ${percent}%（${fmtMB(status.downloadedBytes)} / ${fmtMB(status.totalBytes)} MB）${
                  status.source ? ` · 源：${status.source}` : ''
                }`}
          </div>
        </>
      )}

      {status && !installed && !downloading && (
        <>
          {status.error && <div className="helper-text text-error">{status.error}</div>}
          <button
            type="button"
            className="btn btn-filled btn-block"
            disabled={busy}
            onClick={handleDownload}
          >
            <Icon name="download" />
            {status.error ? '重新下载本地模型' : `下载本地模型（约 ${status.sizeMB}MB）`}
          </button>
          <div className="helper-text">下载过程中建议保持页面在前台、别锁屏。</div>
        </>
      )}

      {actionError && <div className="helper-text text-error">{actionError}</div>}
    </section>
  )
}
