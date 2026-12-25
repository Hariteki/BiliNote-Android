import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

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

export function SnackbarProvider({ children }: { children: ReactNode }) {
  const [snack, setSnack] = useState<SnackState | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  const show = useCallback((message: string, options: SnackOptions = {}) => {
    clearTimer()
    const id = Date.now()
    const duration = options.duration ?? 3400
    setSnack({
      id,
      message,
      actionLabel: options.actionLabel,
      onAction: options.onAction,
      duration,
    })
    timerRef.current = setTimeout(() => {
      setSnack(current => (current?.id === id ? null : current))
    }, duration)
  }, [])

  useEffect(() => clearTimer, [])

  return (
    <SnackbarContext.Provider value={{ show }}>
      {children}
      {snack && (
        <div className="snackbar" role="status" aria-live="polite" key={snack.id}>
          <span className="snackbar-message">{snack.message}</span>
          {snack.actionLabel && (
            <button
              type="button"
              className="snackbar-action"
              onClick={() => {
                snack.onAction?.()
                setSnack(null)
                clearTimer()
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
