/**
 * 独立安卓 App 的本地原生桥接。
 *
 * 约定：
 * - Java 侧提供 window.BiliNoteAndroid.invokeAsync(reqId, action, argsJson)
 * - 完成后通过 window.__bilinoteNativeCallback(reqId, resultJson) 回调
 * - resultJson: { ok: true, data: any } | { ok: false, error: string }
 */

interface PendingEntry {
  resolve: (value: any) => void
  reject: (error: Error) => void
}

const pending = new Map<string, PendingEntry>()
let seq = 0
let installed = false

function installCallback() {
  if (installed || typeof window === 'undefined') return
  installed = true
  ;(window as any).__bilinoteNativeCallback = (id: string, resultJson: string) => {
    const entry = pending.get(id)
    if (!entry) return
    pending.delete(id)
    let parsed: any
    try {
      parsed = JSON.parse(resultJson)
    } catch {
      entry.reject(new Error('原生返回数据解析失败'))
      return
    }
    if (parsed && parsed.ok) entry.resolve(parsed.data)
    else entry.reject(new Error(parsed?.error || '原生操作失败'))
  }
}

export function getNativeBridge(): any {
  if (typeof window === 'undefined') return null
  return (window as any).BiliNoteAndroid || null
}

/** 是否运行在「完全本地独立运行」的安卓 App 内 */
export function isStandaloneApp(): boolean {
  const bridge = getNativeBridge()
  if (!bridge) return false
  try {
    if (typeof bridge.isStandalone === 'function') return !!bridge.isStandalone()
  } catch {
    /* ignore */
  }
  return false
}

/** 调用原生异步能力（网络、B站解析下载、抽帧、云转写等） */
export function invoke<T = any>(action: string, args: Record<string, any> = {}): Promise<T> {
  installCallback()
  const bridge = getNativeBridge()
  if (!bridge || typeof bridge.invokeAsync !== 'function') {
    return Promise.reject(new Error('原生桥接未就绪，请在 BiliNote 安卓 App 内使用'))
  }
  const id = `cb_${Date.now()}_${++seq}`
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    try {
      bridge.invokeAsync(id, action, JSON.stringify(args))
    } catch (err: any) {
      pending.delete(id)
      reject(new Error(err?.message || '调用原生能力失败'))
    }
  })
}

/** 同步调用原生 HTTP JSON（用于较小的请求，例如 provider 探测/连通性测试） */
export interface NativeHttpResult {
  status: number
  body: string
  error?: string
}

export async function httpRequest(args: {
  method?: string
  url: string
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
}): Promise<NativeHttpResult> {
  return invoke<NativeHttpResult>('http', {
    method: args.method || 'GET',
    url: args.url,
    headers: args.headers || {},
    body: args.body ?? '',
    timeoutMs: args.timeoutMs ?? 120000,
  })
}
