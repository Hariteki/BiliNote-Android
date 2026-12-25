import { useCallback, useEffect, useRef, useState } from 'react'
import { isStandaloneApp } from '../local/native'

const TOTAL_TIMEOUT_MS = 60_000
const POLL_INTERVAL_MS = 2_000
const PROBE_TIMEOUT_MS = 5_000

async function probeSysCheck(): Promise<boolean> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS)
  try {
    const res = await fetch('/api/sys_check', { signal: ctrl.signal })
    if (!res.ok) return false
    const json = await res.json().catch(() => null)
    return json?.code === 0
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

interface Status {
  loading: boolean
  initialized: boolean
  failed: boolean
  lastError: string | null
}

export interface BackendCheck extends Status {
  retry: () => void
}

const initialStatus: Status = {
  loading: true,
  initialized: false,
  failed: false,
  lastError: null,
}

/** 后端就绪检测：轮询 /api/sys_check，60 秒超时后展示失败与重试 */
export function useBackendCheck(): BackendCheck {
  const [status, setStatus] = useState<Status>(initialStatus)
  const [tick, setTick] = useState(0)
  const settledRef = useRef(false)

  const retry = useCallback(() => {
    settledRef.current = false
    setStatus(initialStatus)
    setTick(t => t + 1)
  }, [])

  useEffect(() => {
    if (isStandaloneApp()) {
      // 独立模式：无远程后端，直接进入就绪状态
      settledRef.current = true
      setStatus({ loading: false, initialized: true, failed: false, lastError: null })
      return
    }
    let timeoutId: ReturnType<typeof setTimeout> | null = null
    let pollTimerId: ReturnType<typeof setTimeout> | null = null
    let cancelled = false

    const markReady = () => {
      if (cancelled || settledRef.current) return
      settledRef.current = true
      setStatus({ loading: false, initialized: true, failed: false, lastError: null })
    }

    const markFailed = (msg: string) => {
      if (cancelled || settledRef.current) return
      settledRef.current = true
      setStatus({ loading: false, initialized: false, failed: true, lastError: msg })
    }

    const poll = async () => {
      if (cancelled || settledRef.current) return
      const ok = await probeSysCheck()
      if (cancelled || settledRef.current) return
      if (ok) {
        markReady()
        return
      }
      setStatus(s => ({ ...s, lastError: '后端尚未响应' }))
      pollTimerId = setTimeout(poll, POLL_INTERVAL_MS)
    }

    timeoutId = setTimeout(() => {
      markFailed(`后端 ${TOTAL_TIMEOUT_MS / 1000}s 内未就绪，请检查后端日志或重启`)
    }, TOTAL_TIMEOUT_MS)

    poll()

    return () => {
      cancelled = true
      if (timeoutId) clearTimeout(timeoutId)
      if (pollTimerId) clearTimeout(pollTimerId)
    }
  }, [tick])

  return { ...status, retry }
}
