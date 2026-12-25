import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import TopAppBar from '../../components/TopAppBar'
import Icon from '../../components/Icon'
import TextField from '../../components/TextField'
import { useSnackbar } from '../../components/Snackbar'
import { errorMessage } from '../../api/client'
import { getDownloaderCookie, updateDownloaderCookie } from '../../api/services'
import { videoPlatforms } from '../../constants'

const hints: Record<string, string> = {
  bilibili: '登录后可获取平台字幕与更高码率视频，任务将跳过本地转写，明显更快。',
  youtube: '用于访问需要登录才能观看的视频内容。',
  douyin: '用于访问需要登录才能获取的内容。',
  kuaishou: '用于访问需要登录才能获取的内容。',
}

export default function CookiePage() {
  const { platform = '' } = useParams()
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const info = videoPlatforms.find(p => p.value === platform)
  const label = info?.label || platform

  const [cookie, setCookie] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!platform) return
    let alive = true
    setLoading(true)
    getDownloaderCookie(platform)
      .then(res => {
        if (alive) setCookie(res?.cookie || '')
      })
      .catch((err: any) => {
        if (alive) {
          setCookie('')
          show(errorMessage(err, '加载 Cookie 失败'))
        }
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [platform, show])

  const handleSave = async () => {
    const value = cookie.trim()
    if (value.length < 10) {
      setError('请填写有效 Cookie（至少 10 个字符）')
      return
    }
    setError('')
    setSaving(true)
    try {
      await updateDownloaderCookie({ platform, cookie: value })
      show('保存成功')
    } catch (err: any) {
      show(errorMessage(err, '保存失败'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page">
      <TopAppBar
        leading="back"
        title={`设置${label}下载器 Cookie`}
        onBack={() => navigate('/settings/download')}
      />
      <div className="page-scroll hide-scrollbar settings-page-padding">
        {loading ? (
          <div className="note-loading">
            <span className="circular-progress large" />
            <div className="note-loading-desc">加载中…</div>
          </div>
        ) : (
          <div className="form-stack">
            <section className="form-card">
              <div className="form-card-title">
                <Icon name="cookie" />
                {label} Cookie
              </div>
              <TextField
                label="Cookie"
                value={cookie}
                onChange={v => {
                  setCookie(v)
                  if (error) setError('')
                }}
                multiline
                rows={6}
                error={!!error}
                supportingText={error}
                autoComplete="off"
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
                保存
              </button>
            </section>
          </div>
        )}
      </div>
    </div>
  )
}
