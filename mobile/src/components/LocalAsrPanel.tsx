import { useCallback, useEffect, useRef, useState } from 'react'
import Icon from './Icon'
import { useSnackbar } from './Snackbar'
import { getNativeBridge, invoke } from '../local/native'
import { holdKeepAlive, releaseKeepAlive } from '../local/keepAlive'

interface LocalAsrStatus {
  installed: boolean
  bundled?: boolean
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

  // 下载模型时也占住保活，锁屏也能接着下
  useEffect(() => {
    if (!downloading) return
    holdKeepAlive('local-asr-download', '', 'BiliNote 正在下载语音模型')
    return () => releaseKeepAlive('local-asr-download')
  }, [downloading])

  const installed = !!status?.installed
  const bundled = !!status?.bundled
  const verifying = downloading && status?.stage === 'verifying'
  const extracting = downloading && status?.stage === 'extracting'
  const percent = Math.max(0, Math.min(100, Number(status?.percent) || 0))

  return (
    <section className="form-card">
      <div className="form-card-title">
        <Icon name="phone_android" />
        本地语音转写
      </div>

      {!status && (
        <div className="helper-text">正在检查本地模型…</div>
      )}

      {status && installed && (
        <>
          <div
            className="helper-text"
            style={{ color: 'var(--md-sys-color-primary)', display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <Icon name="check_circle" size={16} />
            模型已就绪
          </div>
          <button
            type="button"
            className="btn btn-outlined btn-block"
            disabled={busy || downloading}
            onClick={handleDelete}
          >
            <Icon name="delete" />
            删除本地模型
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
              : extracting
                ? `正在准备内置模型 ${percent}%（${fmtMB(status.downloadedBytes)} / ${fmtMB(status.totalBytes)} MB）`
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
            {bundled ? '恢复内置模型' : status.error ? '重新下载本地模型' : `下载本地模型（约 ${status.sizeMB}MB）`}
          </button>
        </>
      )}

      {actionError && <div className="helper-text text-error">{actionError}</div>}
    </section>
  )
}
