import { memo, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import TopAppBar from '../components/TopAppBar'
import Icon from '../components/Icon'
import EmptyState from '../components/EmptyState'
import BottomSheet from '../components/BottomSheet'
import VideoBanner from '../components/VideoBanner'
import MarkdownContent from '../components/MarkdownContent'
import MarkmapView from '../components/MarkmapView'
import TranscriptView from '../components/TranscriptView'
import ChatView from '../components/ChatView'
import NoteSkeleton from '../components/NoteSkeleton'
import { useSnackbar } from '../components/Snackbar'
import { errorMessage, ApiError } from '../api/client'
import { useTaskStore } from '../store/taskStore'
import { useNoteSelection } from '../store/noteSelectionStore'
import { useViewedStore } from '../store/viewedStore'
import { copyTextToClipboard, saveBlob } from '../utils/android'
import {
  formatDateTime,
  phaseForStatus,
  phaseIndexForStatus,
  styleLabel,
  taskPhases,
} from '../constants'
import type { MarkdownVersion } from '../types'

type NoteTab = 'note' | 'map' | 'transcript' | 'chat'

const tabItems: { key: NoteTab; label: string; icon: string }[] = [
  { key: 'note', label: '笔记', icon: 'article' },
  { key: 'map', label: '导图', icon: 'account_tree' },
  { key: 'transcript', label: '原文', icon: 'subtitles' },
  { key: 'chat', label: '问答', icon: 'question_answer' },
]

/** 正文超过这个字数（通常是带了很多原片截图的长笔记）就先出占位页，等第一帧画完再渲染正文 */
const HEAVY_CONTENT_CHARS = 50000

/** 去掉正文开头的「来源链接」引用行；memo 住，页面其他状态变化时不重复处理长字符串 */
const NoteBody = memo(function NoteBody({ raw }: { raw: string }) {
  const cleaned = useMemo(() => raw.replace(/^>\s*来源链接：[^\n]*\n*/m, ''), [raw])
  return <MarkdownContent content={cleaned} />
})

/**
 * 长笔记的正文渲染很吃时间：返回 false 表示还在占位阶段。
 * 等页面外壳和骨架真正画到屏幕上（两帧 + 一点余量）之后才返回 true 去挂载正文，
 * 这样点开笔记的瞬间就能看到正文页，而不是卡在历史列表里没反应。
 */
function useContentReady(key: string, heavy: boolean) {
  const [ready, setReady] = useState(!heavy)
  useEffect(() => {
    if (!heavy) {
      setReady(true)
      return
    }
    setReady(false)
    let cancelled = false
    let raf1 = 0
    let raf2 = 0
    let timer = 0
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        timer = window.setTimeout(() => {
          if (!cancelled) setReady(true)
        }, 24)
      })
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      clearTimeout(timer)
    }
  }, [key, heavy])
  return ready
}

export default function NotePage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const tasks = useTaskStore(state => state.tasks)
  const currentTaskId = useNoteSelection(state => state.selectedTaskId)
  const retryTask = useTaskStore(state => state.retryTask)
  const markViewed = useViewedStore(state => state.markViewed)

  const currentTask = tasks.find(t => t.id === currentTaskId)
  const taskStatus = currentTask?.status || 'PENDING'
  const [activeTab, setActiveTab] = useState<NoteTab>('note')
  const [currentVerId, setCurrentVerId] = useState('')
  const [versionSheetOpen, setVersionSheetOpen] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const isRunning =
    !!currentTask && taskStatus !== 'SUCCESS' && taskStatus !== 'FAILED'

  useEffect(() => {
    if (!isRunning) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [isRunning, currentTaskId])

  const isMultiVersion = Array.isArray(currentTask?.markdown)
  const versions: MarkdownVersion[] = useMemo(() => {
    if (!currentTask || !Array.isArray(currentTask.markdown)) return []
    return [...currentTask.markdown].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    )
  }, [currentTask])

  useEffect(() => {
    setActiveTab('note')
  }, [currentTaskId])

  // 点开一篇已生成的笔记，就把「没看过黄点」消掉（失败/进行中的任务不算看过）
  useEffect(() => {
    if (currentTaskId && currentTask?.status === 'SUCCESS') markViewed(currentTaskId)
  }, [currentTaskId, currentTask?.status, markViewed])

  useEffect(() => {
    if (!currentTask) return
    if (Array.isArray(currentTask.markdown)) {
      const latest = [...currentTask.markdown].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      )[0]
      if (latest) setCurrentVerId(latest.ver_id)
    } else {
      setCurrentVerId('')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTask?.id, taskStatus])

  const selectedVersion = versions.find(v => v.ver_id === currentVerId) || versions[0]
  const content = isMultiVersion
    ? selectedVersion?.content || ''
    : typeof currentTask?.markdown === 'string'
      ? currentTask.markdown
      : ''
  const modelName = isMultiVersion
    ? selectedVersion?.model_name || ''
    : currentTask?.formData?.model_name || ''
  const style = isMultiVersion
    ? selectedVersion?.style || ''
    : currentTask?.formData?.style || ''
  const createdAt = isMultiVersion
    ? selectedVersion?.created_at || ''
    : currentTask?.createdAt || ''
  const hasContent =
    content !== 'loading' && content !== 'empty' && !/^\s*$/.test(content)
  const title = currentTask?.audioMeta?.title || '笔记详情'
  const heavyContent = hasContent && content.length > HEAVY_CONTENT_CHARS
  const contentReady = useContentReady(
    `${currentTaskId || ''}:${heavyContent ? 'heavy' : 'light'}`,
    heavyContent,
  )

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(content)
    show(ok ? '已复制到剪贴板' : '复制失败')
  }

  const handleDownload = async () => {
    const name = currentTask?.audioMeta?.title || 'note'
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
    try {
      const target = await saveBlob(blob, `${name}.md`)
      show(target === 'native' ? '已保存到系统「下载」目录' : 'Markdown 已开始下载')
    } catch {
      show('导出失败')
    }
  }

  const handleRetry = async () => {
    if (!currentTask || retrying) return
    setRetrying(true)
    try {
      await retryTask(currentTask.id)
      show('已重新加入识别队列')
      navigate('/history?tab=queue')
    } catch (err: any) {
      if (err instanceof ApiError && err.data?.reason === 'transcriber_model_not_ready') {
        const downloading = err.data?.downloading
        show(downloading ? '转写模型正在下载中，请稍候再重试' : '转写模型尚未下载，请先去「音频转写配置」页下载')
        if (!downloading) navigate('/settings/transcriber')
      } else {
        show(errorMessage(err, '重试失败，请稍后重试'))
      }
    } finally {
      setRetrying(false)
    }
  }

  const actions =
    currentTask && hasContent ? (
      <>
        <button type="button" className="icon-btn" aria-label="复制笔记" onClick={handleCopy}>
          <Icon name="content_copy" />
        </button>
        <button type="button" className="icon-btn" aria-label="导出 Markdown" onClick={handleDownload}>
          <Icon name="download" />
        </button>
      </>
    ) : undefined

  if (!currentTask) {
    return (
      <div className="page">
        <TopAppBar title="笔记" />
        <div className="page-scroll">
          <EmptyState
            icon="description"
            title="还没有选中笔记"
            action={
              <button type="button" className="btn btn-filled" onClick={() => navigate('/')}>
                <Icon name="auto_awesome" filled />
                去生成笔记
              </button>
            }
          />
        </div>
      </div>
    )
  }

  if (taskStatus !== 'SUCCESS' && taskStatus !== 'FAILED') {
    // 进度条按后端的任务状态一步步走，顺序和后端保持一致
    const currentIndex = phaseIndexForStatus(taskStatus)
    const phase = phaseForStatus(taskStatus)
    const startedAt = currentTask?.createdAt ? new Date(currentTask.createdAt).getTime() : now
    const elapsedSec = Math.max(
      0,
      Math.floor((now - (Number.isFinite(startedAt) ? startedAt : now)) / 1000),
    )
    const elapsedText = `${String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:${String(
      elapsedSec % 60,
    ).padStart(2, '0')}`

    return (
      <div className="page">
        <TopAppBar title={title} />
        <div className="note-loading page-scroll">
          <span className="circular-progress large" />
          <div>
            <div className="note-loading-title">{phase.loadingTitle}</div>
            {currentTask.statusMessage && (
              <div className="note-loading-desc">{currentTask.statusMessage}</div>
            )}
          </div>
          <div className="linear-progress indeterminate" style={{ maxWidth: 300 }} />
          <div className="stepper">
            {taskPhases.map((step, index) => {
              const done = index < currentIndex
              const active = index === currentIndex
              return (
                <div
                  key={step.key}
                  className={`step-row${done ? ' done' : ''}${active ? ' active' : ''}`}
                >
                  <Icon
                    name={done ? 'check_circle' : active ? 'radio_button_checked' : 'circle'}
                    filled={done}
                  />
                  <span>{step.label}</span>
                </div>
              )
            })}
          </div>
          <div className="helper-text">已用时 {elapsedText}</div>
        </div>
      </div>
    )
  }

  if (taskStatus === 'FAILED' && !hasContent) {
    return (
      <div className="page">
        <TopAppBar title={title} />
        <div className="page-scroll">
          <EmptyState
            icon="error"
            error
            title="笔记生成失败"
            description={currentTask.statusMessage || undefined}
            action={
              <button
                type="button"
                className="btn btn-filled"
                disabled={retrying}
                onClick={handleRetry}
              >
                {retrying ? (
                  <span className="circular-progress small on-primary" />
                ) : (
                  <Icon name="refresh" />
                )}
                重试
              </button>
            }
          />
        </div>
      </div>
    )
  }

  return (
    <div className="page">
      <TopAppBar title={title} actions={actions} />

      <div className="tabs" role="tablist" aria-label="笔记视图">
        {tabItems.map(tab => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            className={`tab${activeTab === tab.key ? ' active' : ''}`}
            onClick={() => setActiveTab(tab.key)}
          >
            <Icon name={tab.icon} filled={activeTab === tab.key} />
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'note' && (
        <div className="note-tab-content hide-scrollbar">
          {taskStatus === 'FAILED' && (
            <div className="banner error" style={{ margin: '12px 16px 0' }}>
              <Icon name="error" />
              <div className="banner-body">
                <div className="banner-title">重新生成失败</div>
                {currentTask.statusMessage && <div>{currentTask.statusMessage}</div>}
                <button
                  type="button"
                  className="btn btn-text btn-sm"
                  style={{ paddingLeft: 0, marginTop: 4 }}
                  disabled={retrying}
                  onClick={handleRetry}
                >
                  重试
                  <Icon name="refresh" />
                </button>
              </div>
            </div>
          )}

          {currentTask.noAudio && (
            <div className="banner" style={{ margin: '12px 16px 0' }}>
              <Icon name="volume_off" />
              <div className="banner-body">该视频没有声音，已根据画面生成笔记</div>
            </div>
          )}

          <div className="note-meta-bar">
            {versions.length > 1 && (
              <button
                type="button"
                className="note-version-btn"
                onClick={() => setVersionSheetOpen(true)}
              >
                <Icon name="history" />
                <span>版本（{currentVerId.slice(-6) || selectedVersion?.ver_id.slice(-6)}）</span>
                <Icon name="expand_more" />
              </button>
            )}
            {modelName && (
              <span className="badge secondary">
                <Icon name="smart_toy" />
                {modelName}
              </span>
            )}
            {style && (
              <span className="badge tertiary">
                <Icon name="style" />
                {styleLabel(style)}
              </span>
            )}
            {createdAt && (
              <span className="helper-text" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Icon name="schedule" size={14} />
                {formatDateTime(createdAt)}
              </span>
            )}
          </div>

          <div className="note-content-pad">
            <VideoBanner
              audioMeta={currentTask.audioMeta}
              videoUrl={currentTask.formData?.video_url}
            />
            {hasContent ? (
              contentReady ? (
                <NoteBody raw={content} />
              ) : (
                <NoteSkeleton />
              )
            ) : (
              <EmptyState
                icon="article"
                title="暂无笔记内容"
              />
            )}
          </div>
        </div>
      )}

      {activeTab === 'map' && <MarkmapView value={content} title={title} />}

      {activeTab === 'transcript' && (
        <div className="note-tab-content hide-scrollbar">
          <TranscriptView transcript={currentTask.transcript} noAudio={currentTask.noAudio} />
        </div>
      )}

      {activeTab === 'chat' &&
        (taskStatus === 'FAILED' ? (
          <div className="note-tab-content hide-scrollbar">
            <EmptyState
              icon="question_answer"
              title="任务失败，暂时无法问答"
              action={
                <button
                  type="button"
                  className="btn btn-filled"
                  disabled={retrying}
                  onClick={handleRetry}
                >
                  {retrying ? (
                    <span className="circular-progress small on-primary" />
                  ) : (
                    <Icon name="refresh" />
                  )}
                  重试生成
                </button>
              }
            />
          </div>
        ) : (
          <ChatView task={currentTask} />
        ))}

      <BottomSheet
        open={versionSheetOpen}
        title="选择笔记版本"
        onClose={() => setVersionSheetOpen(false)}
      >
        <div role="listbox" aria-label="笔记版本">
          {versions.map(version => {
            const selected = version.ver_id === currentVerId
            return (
              <button
                key={version.ver_id}
                type="button"
                role="option"
                aria-selected={selected}
                className={`sheet-option${selected ? ' selected' : ''}`}
                onClick={() => {
                  setCurrentVerId(version.ver_id)
                  setVersionSheetOpen(false)
                }}
              >
                <Icon
                  name={selected ? 'radio_button_checked' : 'radio_button_unchecked'}
                  className="option-radio"
                />
                <span className="option-body">
                  <span className="option-title" style={{ display: 'block' }}>
                    版本（{version.ver_id.slice(-6)}）
                  </span>
                  <span className="option-sub" style={{ display: 'block' }}>
                    {version.model_name} · {styleLabel(version.style)} ·{' '}
                    {formatDateTime(version.created_at)}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </BottomSheet>
    </div>
  )
}
