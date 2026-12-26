/**
 * 网页和安卓原生之间的传话筒。
 * 安卓那边提供 window.BiliNoteAndroid.invokeAsync(reqId, action, argsJson) 接活，
 * 干完再调 window.__bilinoteNativeCallback(reqId, resultJson) 把结果送回来。
 * resultJson 长这样：{ ok: true, data } 或 { ok: false, error }。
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

/** 当前是不是跑在独立版的安卓 App 里 */
export function isStandaloneApp(): boolean {
  const bridge = getNativeBridge()
  if (!bridge) return false
  try {
    if (typeof bridge.isStandalone === 'function') return !!bridge.isStandalone()
  } catch {
    /* 查询出错就当它不是独立版 */
  }
  return false
}

/** 调安卓原生帮忙干活（联网、解析下载 B 站视频、抽帧、语音转写等），返回 Promise */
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

/** 原生 HTTP 请求的返回：状态码、响应体字符串、出错信息 */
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
