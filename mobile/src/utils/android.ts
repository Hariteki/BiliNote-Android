/**
 * 安卓 App（WebView 套壳）运行时检测与原生桥接工具。
 *
 * 安卓壳会在 User-Agent 追加 `BiliNoteAndroid/x.y`，同时注入 `window.BiliNoteAndroid`
 * JS 桥；网页端（桌面/移动浏览器）不会走到这里的逻辑。
 */

const ANDROID_MODE_KEY = 'bilinote-android-mode'

function detectAndroidMode(): boolean {
  if (typeof window === 'undefined') return false
  const w = window as any
  if (w.__BILINOTE_ANDROID__ === true) return true
  if (typeof navigator !== 'undefined' && /BiliNoteAndroid/i.test(navigator.userAgent || '')) {
    return true
  }
  try {
    const params = new URLSearchParams(window.location.search)
    if (params.get('android') === '0') {
      localStorage.removeItem(ANDROID_MODE_KEY)
      return false
    }
    if (params.get('android') === '1') {
      localStorage.setItem(ANDROID_MODE_KEY, '1')
      return true
    }
    if (localStorage.getItem(ANDROID_MODE_KEY) === '1') return true
  } catch {
    /* localStorage 不可用时忽略 */
  }
  return false
}

/** 当前是否运行在安卓 App 内（或通过 ?android=1 强制启用安卓模式） */
export const isAndroidMode = detectAndroidMode()

export interface BiliNoteNativeBridge {
  getClipboardText?: () => string
  copyText?: (text: string) => boolean
  saveBase64File?: (filename: string, mime: string, base64: string) => string
  getServerUrl?: () => string
  openServerSettings?: () => boolean
  isStandalone?: () => boolean
  invokeAsync?: (reqId: string, action: string, argsJson: string) => void
  getBiliLoginState?: () => string
  openBiliLogin?: () => boolean
  biliLogout?: () => boolean
}

export function getNativeBridge(): BiliNoteNativeBridge | null {
  if (typeof window === 'undefined') return null
  const bridge = (window as any).BiliNoteAndroid
  return bridge && typeof bridge === 'object' ? (bridge as BiliNoteNativeBridge) : null
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.onload = () => {
      const result = String(reader.result || '')
      const idx = result.indexOf(',')
      resolve(idx >= 0 ? result.slice(idx + 1) : result)
    }
    reader.readAsDataURL(blob)
  })
}

/**
 * 保存 Blob：App 内走原生桥写入系统「下载」目录，浏览器走 a[download]。
 * 返回 'native' | 'browser'，调用方据此提示用户。
 */
export async function saveBlob(blob: Blob, filename: string): Promise<'native' | 'browser'> {
  const bridge = getNativeBridge()
  if (bridge?.saveBase64File) {
    try {
      const base64 = await blobToBase64(blob)
      bridge.saveBase64File(filename, blob.type || 'application/octet-stream', base64)
      return 'native'
    } catch {
      /* 原生保存失败则退回浏览器下载 */
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return 'browser'
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  const bridge = getNativeBridge()
  if (bridge?.copyText) {
    try {
      if (bridge.copyText(text)) return true
    } catch {
      /* 继续尝试浏览器 API */
    }
  }
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export async function readClipboardText(): Promise<string> {
  const bridge = getNativeBridge()
  if (bridge?.getClipboardText) {
    try {
      const text = bridge.getClipboardText()
      if (text) return text
    } catch {
      /* 继续尝试浏览器 API */
    }
  }
  try {
    if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
      return (await navigator.clipboard.readText()) || ''
    }
  } catch {
    /* 忽略，调用方会尝试旧版兜底 */
  }
  return ''
}
