/**
 * 判断是不是跑在安卓 App 里，以及调用安卓壳给的原生能力。
 * 安卓壳会在 User-Agent 里加上 BiliNoteAndroid，并注入 window.BiliNoteAndroid；普通浏览器里这两样都没有。
 */

import { bytesToBase64 } from './sharePack'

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
    /* 本地存储用不了就算了 */
  }
  return false
}

/** 现在是不是在安卓 App 里；网址带 ?android=1 也算，带 ?android=0 则不算 */
export const isAndroidMode = detectAndroidMode()

export interface BiliNoteNativeBridge {
  getClipboardText?: () => string
  copyText?: (text: string) => boolean
  shareNoteFile?: (filename: string, base64: string) => string
  saveBase64File?: (filename: string, mime: string, base64: string) => string
  getServerUrl?: () => string
  openServerSettings?: () => boolean
  isStandalone?: () => boolean
  invokeAsync?: (reqId: string, action: string, argsJson: string) => void
  getBiliLoginState?: () => string
  openBiliLogin?: () => boolean
  biliLogout?: () => boolean
  /** 把状态栏、底部手势条的颜色同步成当前主题色（顶部传表面色，底部传底栏色） */
  setSystemBars?: (statusColor: string, navColor: string, dark: boolean) => void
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

/** 保存文件：在 App 里用原生能力存进系统「下载」目录，普通浏览器就走普通下载。返回值告诉调用方走的是哪条路 */
export async function saveBlob(blob: Blob, filename: string): Promise<'native' | 'browser'> {
  const bridge = getNativeBridge()
  if (bridge?.saveBase64File) {
    try {
      const base64 = await blobToBase64(blob)
      const result = bridge.saveBase64File(filename, blob.type || 'application/octet-stream', base64)
      /* 原生保存失败会返回 error:xxx / insert_failed / open_failed，这时别当成成功 */
      if (typeof result === 'string' && !result.startsWith('ok')) {
        throw new Error(result || '保存失败')
      }
      return 'native'
    } catch {
      /* App 里没存成，就退回去用普通下载 */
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
      /* App 里没复制成，再试试浏览器的方法 */
    }
  }
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * 把笔记正文做成 .md 文件，交给系统「打开方式」选其它应用打开原文件。
 * 返回值：'ok' 面板已打开；'empty' 正文为空；'no-native' 不在 App 里；'fail' 出错。
 */
export async function shareNoteFileViaAndroid(
  filename: string,
  content: string,
): Promise<'ok' | 'empty' | 'no-native' | 'fail'> {
  const bridge = getNativeBridge()
  if (!bridge?.shareNoteFile) return 'no-native'
  if (!content || /^\s*$/.test(content)) return 'empty'
  try {
    const base64 = await blobToBase64(new Blob([content], { type: 'text/markdown;charset=utf-8' }))
    const result = bridge.shareNoteFile(filename, base64)
    if (result === 'ok') return 'ok'
    if (result === 'error:empty') return 'empty'
    return 'fail'
  } catch {
    return 'fail'
  }
}

/**
 * 把已经是二进制内容的文件（如打包好的 ZIP）交给系统「打开方式」。
 * 与 shareNoteFileViaAndroid 共用原生桥，只是这里直接传字节、自行 base64。
 * 返回值同上。
 */
export function shareBinaryFileViaAndroid(
  filename: string,
  bytes: Uint8Array,
): 'ok' | 'no-native' | 'fail' {
  const bridge = getNativeBridge()
  if (!bridge?.shareNoteFile) return 'no-native'
  try {
    const base64 = bytesToBase64(bytes)
    const result = bridge.shareNoteFile(filename, base64)
    return result === 'ok' ? 'ok' : 'fail'
  } catch {
    return 'fail'
  }
}

export async function readClipboardText(): Promise<string> {
  const bridge = getNativeBridge()
  if (bridge?.getClipboardText) {
    try {
      const text = bridge.getClipboardText()
      if (text) return text
    } catch {
      /* App 里读不到，再试试浏览器的方法 */
    }
  }
  try {
    if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
      return (await navigator.clipboard.readText()) || ''
    }
  } catch {
    /* 读不到就算了，下面返回空字符串 */
  }
  return ''
}

/**
 * 把安卓状态栏、最底部手势条的颜色跟着当前主题（以及有没有底栏）同步过去，
 * 免得页面是深色、系统条区域却露出一条白或黑。
 */
export function syncSystemBars(hasDock?: boolean) {
  const bridge = getNativeBridge()
  if (!bridge?.setSystemBars) return
  try {
    const root = document.documentElement
    const dark = root.dataset.theme === 'dark'
    const cs = getComputedStyle(root)
    const surface =
      cs.getPropertyValue('--md-sys-color-surface').trim() || (dark ? '#10131c' : '#faf8ff')
    const container =
      cs.getPropertyValue('--md-sys-color-surface-container').trim() || (dark ? '#1c1f29' : '#ecedfb')
    const hasNavBar = hasDock ?? !!document.querySelector('.nav-bar')
    bridge.setSystemBars(surface, hasNavBar ? container : surface, dark)
  } catch {
    /* 老版本壳没有这个方法就算了 */
  }
}
