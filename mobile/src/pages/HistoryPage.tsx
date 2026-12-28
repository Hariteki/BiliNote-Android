import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import PinyinMatch from 'pinyin-match'
import TopAppBar from '../components/TopAppBar'
import Icon from '../components/Icon'
import EmptyState from '../components/EmptyState'
import FilterChip from '../components/FilterChip'
import StatusPill from '../components/StatusPill'
import BottomSheet from '../components/BottomSheet'
import SelectField from '../components/SelectField'
import StepperField from '../components/StepperField'
import TextField from '../components/TextField'
import { ConfirmDialog } from '../components/Dialog'
import { useSnackbar } from '../components/Snackbar'
import { errorMessage } from '../api/client'
import { useTaskStore } from '../store/taskStore'
import { useNoteSelection } from '../store/noteSelectionStore'
import { useViewedStore } from '../store/viewedStore'
import { useQueueStore } from '../local/queueStore'
import {
  applyAndroidPayload,
  getDefaultModelOption,
  getVisionModelOptions,
  stripSecrets,
  useAndroidStore,
} from '../store/androidStore'
import { getStatusEntry, isTaskPaused } from '../local/pipeline'
import {
  appendBatchQueue,
  pauseQueuedTask,
  resumeQueuedTask,
  startBatchQueuedTasks,
  tryStartQueuedTask,
} from '../local/queueRunner'
import { resolveCoverUrl } from '../utils/media'
import {
  noteFormats,
  noteStyles,
  phaseForStatus,
} from '../constants'
import type { Task } from '../types'

const RUNNING_STATUSES = ['PARSING', 'DOWNLOADING', 'TRANSCRIBING', 'SUMMARIZING', 'SAVING']

type HistoryTab = 'history' | 'queue'

const TAB_STORAGE_KEY = 'bilinote-history-tab'

/** 记住上次看的是「历史」还是「队列」 */
function readSavedTab(): HistoryTab {
  try {
    return localStorage.getItem(TAB_STORAGE_KEY) === 'queue' ? 'queue' : 'history'
  } catch {
    return 'history'
  }
}

function saveTab(tab: HistoryTab) {
  try {
    localStorage.setItem(TAB_STORAGE_KEY, tab)
  } catch {
    /* 存不了就算了 */
  }
}

function extractBvid(url?: string): string {
  const m = String(url || '').match(/BV[0-9A-Za-z]{10}/i)
  return m ? m[0] : ''
}

/** 卡片上地方小，今年的日期省掉年份：12-27 21:01；往年的才带完整年份 */
function formatShortTime(input?: string): string {
  if (!input) return ''
  const d = new Date(input)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  return d.getFullYear() === new Date().getFullYear() ? md : `${d.getFullYear()}-${md}`
}

/**
 * 卡片左边的视频缩略图：只放封面（没有就放占位图标），不叠任何角标。
 * 没封面时按状态给不同底色：失败=红、进行中=主色、普通=中性。
 */
function TaskThumb({ task }: { task: Task }) {
  const [failed, setFailed] = useState(false)
  const raw = task.formData?._favCover || task.audioMeta?.cover_url
  const isFailed = task.status === 'FAILED'
  const isRunning = RUNNING_STATUSES.includes(task.status)
  const hasImg = !!raw && !failed
  return (
    <div
      className={`task-thumb${hasImg ? '' : ' placeholder'}${isFailed ? ' is-failed' : isRunning ? ' is-running' : ''}`}
    >
      {hasImg ? (
        <img
          src={resolveCoverUrl(raw, false)}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <Icon name={isFailed ? 'error' : 'movie'} filled />
      )}
    </div>
  )
}

function taskTitle(task: Task): string {
  return (
    task.audioMeta?.title ||
    task.formData?._favTitle ||
    extractBvid(task.formData?.video_url) ||
    '未命名笔记'
  )
}

const historyFilters = [
  { value: 'all', label: '全部' },
  { value: 'SUCCESS', label: '已完成' },
  { value: 'FAILED', label: '失败' },
]

interface EditState {
  taskId: string
  modelValue: string
  style: string
  formats: string[]
  interval: string
  cols: string
  rows: string
  extras: string
}

export default function HistoryPage() {
  const navigate = useNavigate()
  const { show } = useSnackbar()
  const tasks = useTaskStore(state => state.tasks)
  const selectTask = useNoteSelection(state => state.selectTask)
  const viewedMap = useViewedStore(state => state.viewed)
  const removeTask = useTaskStore(state => state.removeTask)
  const updateTaskContent = useTaskStore(state => state.updateTaskContent)

  const entries = useQueueStore(state => state.entries)
  const startQueue = useQueueStore(state => state.startQueue)
  const updateQueuePayload = useQueueStore(state => state.updatePayload)
  const removeQueueEntry = useQueueStore(state => state.removeEntry)

  const generation = useAndroidStore(state => state.generation)
  const providers = useAndroidStore(state => state.providers)

  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [pendingDelete, setPendingDelete] = useState<Task | null>(null)
  const [edit, setEdit] = useState<EditState | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suppressClick = useRef(false)
  // 多选模式不看勾了几个：全取消也还在多选里，点返回才退出
  const [selectionMode, setSelectionMode] = useState(false)
  const [searchParams, setSearchParams] = useSearchParams()
  const [activeTab, setActiveTab] = useState<HistoryTab>(() => {
    const t = searchParams.get('tab')
    if (t === 'queue' || t === 'history') return t
    return readSavedTab()
  })

  useEffect(() => {
    const t = searchParams.get('tab')
    if (t === 'queue' || t === 'history') {
      setActiveTab(t)
      saveTab(t)
    }
  }, [searchParams])
  // 每秒刷一下，让进行中任务的进度动起来
  const [, setTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setTick(t => t + 1), 1000)
    return () => clearInterval(timer)
  }, [])

  const taskMap = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks])

  const runningTasks = useMemo(
    () => tasks.filter(t => RUNNING_STATUSES.includes(t.status)),
    [tasks],
  )

  const waitingTasks = useMemo(() => {
    const list: Task[] = []
    for (const entry of entries) {
      const t = taskMap.get(entry.taskId)
      if (t) list.push(t)
    }
    return list
  }, [entries, taskMap])

  const activeCount = runningTasks.length + waitingTasks.length
  const pausedRunning = runningTasks.some(t => isTaskPaused(t.id))

  const queueFabLabel =
    runningTasks.length > 0 ? (pausedRunning ? '全部继续' : '全部暂停') : '全部开始'
  const queueFabIcon =
    runningTasks.length > 0 ? (pausedRunning ? 'play_arrow' : 'pause') : 'playlist_play'

  const modelOptions = useMemo(() => {
    const opts = getVisionModelOptions().map(o => ({
      value: o.value,
      label: `${o.modelName} · ${o.providerName}`,
    }))
    if (edit?.modelValue && !opts.some(o => o.value === edit.modelValue)) {
      const [pid, ...rest] = edit.modelValue.split('::')
      const p = providers.find(x => x.id === pid)
      opts.unshift({
        value: edit.modelValue,
        label: `${rest.join('::') || '模型'} · ${p?.name || '未知服务'}`,
      })
    }
    return opts
  }, [edit?.modelValue, providers, tasks])

  const successCount = tasks.filter(t => t.status === 'SUCCESS').length
  const finishedCount = tasks.filter(t => t.status === 'SUCCESS' || t.status === 'FAILED').length
  const failedCount = finishedCount - successCount

  const filteredHistory = useMemo(() => {
    const keyword = query.trim()
    return tasks
      .filter(t => t.status === 'SUCCESS' || t.status === 'FAILED')
      .filter(task => {
        if (statusFilter === 'SUCCESS' && task.status !== 'SUCCESS') return false
        if (statusFilter === 'FAILED' && task.status !== 'FAILED') return false
        if (!keyword) return true
        const title = taskTitle(task)
        if (title.toLowerCase().includes(keyword.toLowerCase())) return true
        try {
          return !!PinyinMatch.match(title, keyword)
        } catch {
          return false
        }
      })
  }, [tasks, query, statusFilter])

  const handleSelect = (taskId: string) => {
    selectTask(taskId)
    navigate('/note')
  }

  /* ---------------- 长按多选和批量操作 ---------------- */

  const toggleSelectId = (taskId: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
  }

  const clearLongPressTimer = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }

  const startLongPress = (taskId: string, selectable: boolean) => {
    if (selectionMode || !selectable) return
    clearLongPressTimer()
    longPressTimer.current = setTimeout(() => {
      longPressTimer.current = null
      suppressClick.current = true
      setSelectionMode(true)
      setSelectedIds(new Set([taskId]))
      setTimeout(() => {
        suppressClick.current = false
      }, 600)
    }, 450)
  }

  const cancelSelection = () => {
    clearLongPressTimer()
    setSelectionMode(false)
    setSelectedIds(new Set())
  }

  // 多选时按返回键就退出多选（由 App 统一处理返回）
  useEffect(() => {
    if (!selectionMode) return
    ;(window as any).__bilinoteOverlayBack = () => {
      cancelSelection()
      return true
    }
    return () => {
      delete (window as any).__bilinoteOverlayBack
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionMode])

  const selectableTasks = activeTab === 'queue' ? waitingTasks : filteredHistory

  const selectAllVisible = () => {
    const next = new Set<string>()
    for (const t of selectableTasks) next.add(t.id)
    setSelectedIds(next)
  }

  const invertSelection = () => {
    setSelectedIds(prev => {
      const next = new Set<string>()
      for (const t of selectableTasks) {
        if (!prev.has(t.id)) next.add(t.id)
      }
      return next
    })
  }

  const switchTab = (tab: HistoryTab) => {
    cancelSelection()
    setActiveTab(tab)
    saveTab(tab)
    setSearchParams({ tab }, { replace: true })
  }

  const selectedWaitingIds = entries
    .filter(e => selectedIds.has(e.taskId))
    .map(e => e.taskId)

  const handleBatchStart = () => {
    const res = startBatchQueuedTasks(selectedWaitingIds)
    if ('error' in res) {
      show(res.error)
      return
    }
    cancelSelection()
    if ('queued' in res) {
      show('已加入排队，前面的任务完成后会自动开始')
      return
    }
    show('已开始批量识别')
  }

  const handleConfirmBatchDelete = async () => {
    const ids = Array.from(selectedIds)
    setBatchDeleteOpen(false)
    for (const id of ids) {
      removeQueueEntry(id)
      await removeTask(id)
    }
    cancelSelection()
    show(`已删除 ${ids.length} 个任务`)
  }

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return
    const target = pendingDelete
    setPendingDelete(null)
    if (target.status === 'PENDING' || RUNNING_STATUSES.includes(target.status)) {
      removeQueueEntry(target.id)
    }
    await removeTask(target.id)
    show('任务已删除')
  }

  const openEdit = (task: Task) => {
    const fd: any = task.formData || {}
    const grid = Array.isArray(fd.grid_size) && fd.grid_size.length >= 2 ? fd.grid_size : [2, 2]
    setEdit({
      taskId: task.id,
      modelValue: `${fd.provider_id || ''}::${fd.model_name || ''}`,
      style: fd.style || generation.style || 'minimal',
      formats: Array.isArray(fd.format) ? fd.format : generation.formats || [],
      interval: String(fd.video_interval || generation.videoInterval || 6),
      cols: String(grid[0] || 2),
      rows: String(grid[1] || 2),
      extras: fd.extras || '',
    })
  }

  const applyDefaultForEdit = () => {
    if (!edit) return
    const dm = getDefaultModelOption()
    setEdit({
      ...edit,
      modelValue: dm ? dm.value : edit.modelValue,
      style: generation.style || 'minimal',
      formats: generation.formats || [],
      interval: String(generation.videoInterval || 6),
      cols: String(generation.gridCols || 2),
      rows: String(generation.gridRows || 2),
    })
  }

  const handleSaveEdit = () => {
    if (!edit || savingEdit) return
    const task = taskMap.get(edit.taskId)
    if (!task) {
      setEdit(null)
      return
    }
    const [providerId, ...rest] = edit.modelValue.split('::')
    const modelName = rest.join('::')
    const interval = Number(edit.interval)
    const cols = Number(edit.cols)
    const rows = Number(edit.rows)
    if (!providerId || !modelName) {
      show('请选择模型')
      return
    }
    if (!Number.isInteger(interval) || interval < 1 || interval > 30) {
      show('采样间隔需为 1–30 的整数')
      return
    }
    if (
      !Number.isInteger(cols) ||
      !Number.isInteger(rows) ||
      cols < 1 ||
      cols > 10 ||
      rows < 1 ||
      rows > 10
    ) {
      show('拼图尺寸需为 1–10 的整数')
      return
    }
    setSavingEdit(true)
    try {
      const base: any = { ...(task.formData as any) }
      delete base._favTitle
      delete base._favCover
      delete base._favDuration
      const nextPayload = {
        ...base,
        provider_id: providerId,
        model_name: modelName,
        style: edit.style,
        format: edit.formats,
        video_interval: interval,
        grid_size: [cols, rows],
        extras: edit.extras.trim(),
        screenshot: false,
        link: false,
        video_understanding: true,
      }
      // 先检查本地配的 Key 和转写能不能用
      const resolved = applyAndroidPayload(nextPayload)
      const stripped = stripSecrets(resolved)
      const storedForm: any = {
        ...stripped,
        // 把标题、封面这些展示用的字段带回去
        _favTitle: task.formData?._favTitle,
        _favCover: task.formData?._favCover,
        _favDuration: task.formData?._favDuration,
      }
      updateQueuePayload(edit.taskId, stripped)
      updateTaskContent(edit.taskId, { formData: storedForm })
      setEdit(null)
      show('已更新该任务的生成选项')
    } catch (err: any) {
      show(errorMessage(err, '保存失败'))
    } finally {
      setSavingEdit(false)
    }
  }

  const handleStartTask = (taskId: string) => {
    const res = tryStartQueuedTask(taskId)
    if ('error' in res) {
      show(res.error)
      return
    }
    if ('queued' in res) {
      show('已加入排队，前面的任务完成后会自动开始')
      return
    }
    updateTaskContent(taskId, { status: 'PARSING', statusMessage: '' })
  }

  const handleTogglePause = (taskId: string, paused: boolean) => {
    if (paused) {
      resumeQueuedTask(taskId)
      show('已继续识别')
    } else {
      pauseQueuedTask(taskId)
      show('已暂停，当前步骤结束后停止')
    }
  }

  /** 队列页右下角的按钮：全部开始、全部暂停或全部继续 */
  const handleToggleAll = () => {
    if (runningTasks.length > 0) {
      if (pausedRunning) {
        for (const t of runningTasks) resumeQueuedTask(t.id)
        appendBatchQueue(waitingTasks.map(t => t.id))
        show('已继续识别')
      } else {
        for (const t of runningTasks) pauseQueuedTask(t.id)
        show('已暂停，当前步骤结束后停止')
      }
      return
    }
    const ids = waitingTasks.map(t => t.id)
    if (ids.length === 0) return
    const res = startBatchQueuedTasks(ids)
    if ('error' in res) {
      show(res.error)
      return
    }
    if ('queued' in res) {
      show('已加入排队，前面的任务完成后会自动开始')
      return
    }
    show('已开始全部识别')
  }

  const renderQueueCard = (task: Task, running: boolean) => {
    const entry = getStatusEntry(task.id)
    const paused = running && isTaskPaused(task.id)
    const selectable = !running
    const selected = selectedIds.has(task.id)
    const detail = running
      ? paused
        ? '当前步骤结束后停止'
        : entry?.message || phaseForStatus(task.status).loadingTitle
      : startQueue.includes(task.id)
        ? '前面的完成后自动开始'
        : '点右侧按钮立即开始'
    return (
      <div
        key={task.id}
        className={`task-card queue-card${selected ? ' selected' : ''}`}
      >
        <button
          type="button"
          className="task-card-main"
          onClick={() => {
            if (suppressClick.current) return
            if (selectionMode) {
              if (selectable) toggleSelectId(task.id)
              return
            }
            if (running) handleSelect(task.id)
          }}
          onPointerDown={() => startLongPress(task.id, selectable)}
          onPointerUp={clearLongPressTimer}
          onPointerLeave={clearLongPressTimer}
          onPointerCancel={clearLongPressTimer}
          onContextMenu={e => e.preventDefault()}
        >
          <TaskThumb task={task} />
          <div className="task-body">
            <div className="task-title">{taskTitle(task)}</div>
            <div className="task-meta">
              <StatusPill
                status={task.status}
                paused={paused}
                label={
                  running
                    ? paused
                      ? '已暂停'
                      : undefined
                    : startQueue.includes(task.id)
                      ? '已排队'
                      : '等待开始'
                }
              />
              <span className="task-time">{detail}</span>
            </div>
          </div>
        </button>
        <div className="queue-actions">
          {selectionMode && selectable ? (
            <span className="icon-btn sm" aria-hidden="true">
              <Icon name={selected ? 'check_box' : 'check_box_outline_blank'} filled={selected} />
            </span>
          ) : running ? (
            <button
              type="button"
              className="queue-toggle-btn"
              aria-label={paused ? '继续识别' : '暂停识别'}
              onClick={() => handleTogglePause(task.id, paused)}
            >
              <Icon name={paused ? 'play_arrow' : 'pause'} filled />
            </button>
          ) : (
            <>
              <button
                type="button"
                className="queue-toggle-btn"
                aria-label="开始识别"
                onClick={() => handleStartTask(task.id)}
              >
                <Icon name="auto_awesome" filled />
              </button>
              <button
                type="button"
                className="icon-btn sm"
                aria-label="编辑生成选项"
                onClick={() => openEdit(task)}
              >
                <Icon name="tune" />
              </button>
            </>
          )}
          {!(selectionMode && selectable) && (
            <button
              type="button"
              className="icon-btn sm"
              aria-label="移除任务"
              onClick={() => setPendingDelete(task)}
            >
              <Icon name="delete" />
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="page">
      {selectionMode ? (
        <TopAppBar
          leading="back"
          onBack={cancelSelection}
          title={`已选 ${selectedIds.size} 项`}
        />
      ) : (
        <header className="top-app-bar">
          <div className="top-app-bar-row" style={{ paddingLeft: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                className={`tab${activeTab === 'history' ? ' active' : ''}`}
                style={{ flex: 'none', height: 48, minWidth: 60, padding: '0 16px' }}
                onClick={() => switchTab('history')}
              >
                历史
              </button>
              <button
                type="button"
                className={`tab${activeTab === 'queue' ? ' active' : ''}`}
                style={{ flex: 'none', height: 48, minWidth: 60, padding: '0 16px' }}
                onClick={() => switchTab('queue')}
              >
                队列
                {activeCount > 0 && (
                  <span className="tab-badge">{activeCount > 9 ? '9+' : activeCount}</span>
                )}
              </button>
            </div>
          </div>
        </header>
      )}

      {selectionMode && (
        <div className="selection-toolbar">
          <div className="selection-toolbar-group">
            <button type="button" className="btn btn-tonal btn-sm" onClick={selectAllVisible}>
              全选
            </button>
            <button type="button" className="btn btn-tonal btn-sm" onClick={invertSelection}>
              反选
            </button>
          </div>
          <div className="selection-toolbar-group">
            {activeTab === 'queue' && (
              <button
                type="button"
                className="btn btn-tonal btn-sm"
                disabled={selectedWaitingIds.length === 0}
                onClick={handleBatchStart}
              >
                <Icon name="auto_awesome" filled />
                批量开始
              </button>
            )}
            <button
              type="button"
              className="btn btn-filled btn-sm"
              style={
                selectedIds.size === 0
                  ? undefined
                  : {
                      background: 'var(--md-sys-color-error)',
                      color: 'var(--md-sys-color-on-error)',
                    }
              }
              disabled={selectedIds.size === 0}
              onClick={() => setBatchDeleteOpen(true)}
            >
              <Icon name="delete" />
              删除 {selectedIds.size}
            </button>
          </div>
        </div>
      )}

      <div className="page-scroll hide-scrollbar">
        {activeTab === 'queue' && (
          <div
            style={{
              padding: '16px 16px',
              paddingBottom: activeCount === 0 ? 24 : 88,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div className="card card-outlined queue-head">
              <span className="queue-head-icon">
                <Icon name="playlist_play" filled />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 500 }}>识别队列</div>
                <div className="helper-text queue-summary">
                  {activeCount === 0 ? (
                    '队列为空'
                  ) : (
                    <>
                      {runningTasks.length > 0 && (
                        <span className="queue-stat">
                          <span className={`stat-dot${pausedRunning ? ' paused' : ''}`} />
                          {pausedRunning ? '已暂停' : '进行中'} {runningTasks.length}
                        </span>
                      )}
                      {waitingTasks.length > 0 && (
                        <span className="queue-stat">
                          <span className="stat-dot waiting" />
                          等待 {waitingTasks.length}
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>

            {runningTasks.map(t => renderQueueCard(t, true))}
            {waitingTasks.map(t => renderQueueCard(t, false))}
          </div>
        )}

        {activeTab === 'history' && (
          <>
        <div className="history-search">
          <div className="search-bar">
            <Icon name="search" />
            <input
              type="search"
              placeholder="搜索标题"
              value={query}
              onChange={e => setQuery(e.target.value)}
              aria-label="搜索笔记标题"
            />
            {query && (
              <button
                type="button"
                className="icon-btn sm"
                aria-label="清空搜索"
                onClick={() => setQuery('')}
              >
                <Icon name="close" />
              </button>
            )}
          </div>
        </div>

        <div className="history-filters">
          <div className="chip-row">
            {historyFilters.map(f => (
              <FilterChip
                key={f.value}
                label={f.label}
                trailing={
                  f.value === 'all' ? finishedCount : f.value === 'SUCCESS' ? successCount : failedCount
                }
                selected={statusFilter === f.value}
                onClick={() => setStatusFilter(f.value)}
              />
            ))}
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <EmptyState
            icon="history"
            title={tasks.length === 0 ? '暂无生成记录' : '没有匹配的笔记'}
            action={
              tasks.length === 0 ? (
                <button type="button" className="btn btn-filled" onClick={() => navigate('/')}>
                  <Icon name="auto_awesome" filled />
                  去生成笔记
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="history-list">
            {filteredHistory.map(task => {
              const title = taskTitle(task)
              const selected = selectedIds.has(task.id)
              const failReason =
                task.status === 'FAILED'
                  ? getStatusEntry(task.id)?.message || task.statusMessage || ''
                  : ''
              return (
                <div
                  key={task.id}
                  className={`task-card queue-card${selected ? ' selected' : ''}`}
                >
                  <button
                    type="button"
                    className="task-card-main"
                    onClick={() => {
                      if (suppressClick.current) return
                      if (selectionMode) {
                        toggleSelectId(task.id)
                        return
                      }
                      handleSelect(task.id)
                    }}
                    onPointerDown={() => startLongPress(task.id, true)}
                    onPointerUp={clearLongPressTimer}
                    onPointerLeave={clearLongPressTimer}
                    onPointerCancel={clearLongPressTimer}
                    onContextMenu={e => e.preventDefault()}
                  >
                    <TaskThumb task={task} />
                    <div className="task-body">
                      <div className="task-title">{title}</div>
                      <div className="task-meta">
                        <StatusPill status={task.status} />
                        <span className="task-extra">
                          {task.noAudio ? (
                            <span
                              className="badge outline icon-only"
                              aria-label="无音轨"
                              title="无音轨"
                            >
                              <Icon name="music_off" />
                            </span>
                          ) : (
                            task.formData?.style && (
                              <span className="badge outline">
                                {noteStyles.find(s => s.value === task.formData?.style)?.label ||
                                  task.formData.style}
                              </span>
                            )
                          )}
                        </span>
                        <span className="task-time">{formatShortTime(task.createdAt)}</span>
                      </div>
                      {failReason && <div className="task-error">{failReason}</div>}
                    </div>
                  </button>
                  {task.status === 'SUCCESS' && !viewedMap[task.id] && (
                    <span
                      className="task-unread-dot"
                      role="img"
                      aria-label="还没看过"
                      title="还没看过"
                    />
                  )}
                  <div className="queue-actions">
                    {selectionMode ? (
                      <span className="icon-btn sm" aria-hidden="true">
                        <Icon
                          name={selected ? 'check_box' : 'check_box_outline_blank'}
                          filled={selected}
                        />
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="icon-btn sm"
                        aria-label="删除任务"
                        onClick={() => setPendingDelete(task)}
                      >
                        <Icon name="delete" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
          </>
        )}
      </div>

      {activeTab === 'queue' && !selectionMode && activeCount > 0 && (
        <button type="button" className="queue-fab" aria-label={queueFabLabel} onClick={handleToggleAll}>
          <Icon name={queueFabIcon} filled />
          <span>{queueFabLabel}</span>
        </button>
      )}

      <BottomSheet open={!!edit} title="编辑该任务的生成选项" onClose={() => setEdit(null)}>
        {edit && (
          <div className="form-stack" style={{ padding: '12px 24px 16px' }}>
            <SelectField
              label="模型"
              value={edit.modelValue}
              options={modelOptions}
              onChange={v => setEdit({ ...edit, modelValue: v })}
              placeholder="请选择模型"
            />
            <SelectField
              label="笔记风格"
              value={edit.style}
              options={noteStyles.map(s => ({ value: s.value, label: s.label }))}
              onChange={v => setEdit({ ...edit, style: v })}
            />
            <div>
              <div className="helper-text" style={{ marginBottom: 8 }}>
                笔记格式
              </div>
              <div className="chip-row">
                {noteFormats.map(f => {
                  const selected = edit.formats.includes(f.value)
                  return (
                    <FilterChip
                      key={f.value}
                      label={f.label}
                      selected={selected}
                      onClick={() =>
                        setEdit({
                          ...edit,
                          formats: selected
                            ? edit.formats.filter(v => v !== f.value)
                            : [...edit.formats, f.value],
                        })
                      }
                    />
                  )
                })}
              </div>
            </div>
            <StepperField
              label="采样间隔（秒）"
              icon="timer"
              value={edit.interval}
              min={1}
              max={30}
              fallback={6}
              onChange={v => setEdit({ ...edit, interval: v })}
            />
            <StepperField
              label="拼图列数"
              value={edit.cols}
              min={1}
              max={10}
              fallback={2}
              onChange={v => setEdit({ ...edit, cols: v })}
            />
            <StepperField
              label="拼图行数"
              value={edit.rows}
              min={1}
              max={10}
              fallback={2}
              onChange={v => setEdit({ ...edit, rows: v })}
            />
            <TextField
              label="备注/要求"
              value={edit.extras}
              onChange={v => setEdit({ ...edit, extras: v })}
              multiline
              rows={3}
            />
            <div className="provider-form-actions">
              <button type="button" className="btn btn-outlined" onClick={applyDefaultForEdit}>
                <Icon name="restart_alt" />
                恢复默认
              </button>
              <button
                type="button"
                className="btn btn-filled"
                disabled={savingEdit}
                onClick={handleSaveEdit}
              >
                {savingEdit ? (
                  <span className="circular-progress small on-primary" />
                ) : (
                  <Icon name="save" />
                )}
                保存
              </button>
            </div>
          </div>
        )}
      </BottomSheet>

      <ConfirmDialog
        open={!!pendingDelete}
        title="删除这条任务？"
        message={`将删除「${pendingDelete ? taskTitle(pendingDelete) : ''}」的本地记录与队列项，此操作无法撤销。`}
        confirmLabel="删除"
        danger
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        open={batchDeleteOpen}
        title="删除所选任务？"
        message={`将删除所选的 ${selectedIds.size} 个任务及其本地记录，此操作无法撤销。`}
        confirmLabel="删除"
        danger
        onConfirm={handleConfirmBatchDelete}
        onCancel={() => setBatchDeleteOpen(false)}
      />
    </div>
  )
}
