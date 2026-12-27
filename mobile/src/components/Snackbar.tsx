import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { isStandaloneApp } from '../local/native'
import { useTaskStore } from '../store/taskStore'
import { RUNNING_STATUSES } from './RunningNotice'

interface SnackOptions {
  actionLabel?: string
  onAction?: () => void
  duration?: number
}

interface SnackbarContextValue {
  show: (message: string, options?: SnackOptions) => void
}

const SnackbarContext = createContext<SnackbarContextValue>({ show: () => {} })

export function useSnackbar() {
  return useContext(SnackbarContext)
}

interface SnackState {
  id: number
  message: string
  actionLabel?: string
  onAction?: () => void
  duration: number
}

/** 退场动画时长，和 overlays.css 里 .snackbar-exit 的 180ms 对齐 */
const EXIT_MS = 180

export function SnackbarProvider({ children }: { children: ReactNode }) {
  const [snack, setSnack] = useState<SnackState | null>(null)
  const [closing, setClosing] = useState(false)
  const idRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const taskRunning = useTaskStore(state =>
    state.tasks.some(t => RUNNING_STATUSES.includes(t.status)),
  )
  // 有任务在跑时，顶部还挂着「识别中」的红色小条，提示胶囊往下让一格
  const belowNotice = isStandaloneApp() && taskRunning

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  const clearExitTimer = () => {
    if (exitTimerRef.current) {
      clearTimeout(exitTimerRef.current)
      exitTimerRef.current = null
    }
  }

  // 先播退场动画，播完再把提示卸掉
  const dismiss = useCallback(() => {
    clearExitTimer()
    setClosing(true)
    exitTimerRef.current = setTimeout(() => {
      exitTimerRef.current = null
      setSnack(null)
      setClosing(false)
    }, EXIT_MS)
  }, [])

  const show = useCallback(
    (message: string, options: SnackOptions = {}) => {
      clearTimer()
      clearExitTimer()
      const id = ++idRef.current
      const duration = options.duration ?? 3400
      setClosing(false)
      setSnack({
        id,
        message,
        actionLabel: options.actionLabel,
        onAction: options.onAction,
        duration,
      })
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        dismiss()
      }, duration)
    },
    [dismiss],
  )

  useEffect(
    () => () => {
      clearTimer()
      clearExitTimer()
    },
    [],
  )

  return (
    <SnackbarContext.Provider value={{ show }}>
      {children}
      {snack && (
        <div
          className={`snackbar${belowNotice ? ' below-notice' : ''}${closing ? ' snackbar-exit' : ''}`}
          role="status"
          aria-live="polite"
          key={snack.id}
        >
          <span className="snackbar-message">{snack.message}</span>
          {snack.actionLabel && (
            <button
              type="button"
              className="snackbar-action"
              onClick={() => {
                snack.onAction?.()
                clearTimer()
                dismiss()
              }}
            >
              {snack.actionLabel}
            </button>
          )}
        </div>
      )}
    </SnackbarContext.Provider>
  )
}
