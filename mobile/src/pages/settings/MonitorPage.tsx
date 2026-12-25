import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import { errorMessage } from '../../api/client'
import { getDeployStatus } from '../../api/services'
import type { DeployStatus } from '../../types'

export default function MonitorPage() {
  const navigate = useNavigate()
  const [status, setStatus] = useState<DeployStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)

  const fetchStatus = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await getDeployStatus()
      setStatus(data)
      setLastUpdated(new Date())
    } catch (err: any) {
      setError(errorMessage(err, '无法连接到后端服务'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchStatus()
    const timer = setInterval(fetchStatus, 30000)
    return () => clearInterval(timer)
  }, [fetchStatus])

  const isLocalWhisper =
    status?.whisper?.transcriber_type === 'fast-whisper' ||
    status?.whisper?.transcriber_type === 'mlx-whisper'

  return (
    <div className="page">
      <TopAppBar
        leading="back"
        title="部署监控"
        onBack={() => navigate('/settings')}
        actions={
          <button
            type="button"
            className="icon-btn"
            aria-label="刷新状态"
            disabled={loading}
            onClick={fetchStatus}
          >
            {loading ? <span className="circular-progress small" /> : <Icon name="refresh" />}
          </button>
        }
      />

      <div className="page-scroll hide-scrollbar settings-page-padding">
        {lastUpdated && (
          <div className="helper-text" style={{ textAlign: 'right', paddingBottom: 8 }}>
            最后更新 {lastUpdated.toLocaleTimeString('zh-CN')}
          </div>
        )}
        {error && (
          <div className="banner error mb-12">
            <Icon name="cloud_off" />
            <div className="banner-body">
              <div className="banner-title">无法连接到后端服务</div>
              <div>{error}</div>
            </div>
            <button type="button" className="btn btn-text btn-sm" onClick={fetchStatus}>
              重试
            </button>
          </div>
        )}

        {loading && !status ? (
          <div className="note-loading">
            <span className="circular-progress large" />
            <div className="note-loading-desc">正在获取部署状态…</div>
          </div>
        ) : status ? (
          <div className="monitor-grid">
            <div className="monitor-card">
              <div className="monitor-card-head">
                <div className="monitor-card-title">
                  <Icon name="dns" />
                  后端 FastAPI
                </div>
                <span
                  className={`badge ${status.backend.status === 'running' ? 'primary' : 'error'}`}
                >
                  {status.backend.status === 'running' ? '运行中' : status.backend.status}
                </span>
              </div>
              <div className="monitor-kv">
                <span className="k">状态</span>
                <span className="v">{status.backend.status}</span>
              </div>
              <div className="monitor-kv">
                <span className="k">端口</span>
                <span className="v">{status.backend.port}</span>
              </div>
            </div>

            <div className="monitor-card">
              <div className="monitor-card-head">
                <div className="monitor-card-title">
                  <Icon name="memory" />
                  CUDA GPU
                </div>
                <span className={`badge ${status.cuda.available ? 'primary' : 'outline'}`}>
                  {status.cuda.available ? '已启用' : '未启用'}
                </span>
              </div>
              {status.cuda.available ? (
                <>
                  <div className="monitor-kv">
                    <span className="k">GPU</span>
                    <span className="v">{status.cuda.gpu_name || '-'}</span>
                  </div>
                  <div className="monitor-kv">
                    <span className="k">CUDA 版本</span>
                    <span className="v">{status.cuda.version || '-'}</span>
                  </div>
                </>
              ) : (
                <div className="helper-text">CPU 模式</div>
              )}
            </div>

            <div className="monitor-card">
              <div className="monitor-card-head">
                <div className="monitor-card-title">
                  <Icon name="graphic_eq" />
                  Whisper 模型
                </div>
                {isLocalWhisper ? (
                  <span className={`badge ${status.whisper.downloaded ? 'primary' : 'error'}`}>
                    {status.whisper.downloaded ? '已下载' : '未下载'}
                  </span>
                ) : (
                  <span className="badge primary">在线引擎</span>
                )}
              </div>
              <div className="monitor-kv">
                <span className="k">模型大小</span>
                <span className="v">{status.whisper.model_size}</span>
              </div>
              <div className="monitor-kv">
                <span className="k">转写引擎</span>
                <span className="v">{status.whisper.transcriber_type}</span>
              </div>
              {isLocalWhisper && (
                <div className="monitor-kv">
                  <span className="k">本地下载</span>
                  <span className="v">
                    {status.whisper.downloaded ? '已就绪' : '未下载'}
                  </span>
                </div>
              )}
            </div>

            <div className="monitor-card">
              <div className="monitor-card-head">
                <div className="monitor-card-title">
                  <Icon name="movie_filter" />
                  FFmpeg
                </div>
                <span className={`badge ${status.ffmpeg.available ? 'primary' : 'error'}`}>
                  {status.ffmpeg.available ? '可用' : '不可用'}
                </span>
              </div>
              <div className="monitor-kv">
                <span className="k">状态</span>
                <span className="v">{status.ffmpeg.available ? '已安装' : '未安装'}</span>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
