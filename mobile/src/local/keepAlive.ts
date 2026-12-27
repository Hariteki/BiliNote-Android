import { invoke, isStandaloneApp } from './native'
import { useQueueStore } from './queueStore'

/**
 * 后台保活：有任务在跑时让原生开前台服务 + 唤醒锁，切后台、锁屏也不被冻结。
 * 前端只管谁在占用：任务开始占上，结束放开。
 */

/** 开关存在这里：'1' 开（默认），'0' 关 */
const STORAGE_KEY = 'bilinote-keepalive'
/** 任务结束后等 5 秒再关服务：后台排队时下一个任务马上就来，别断档 */
const STOP_DELAY_MS = 5000

export function isKeepAliveEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

interface HoldInfo {
  /** 通知正文里的视频名（《标题》正在后台处理） */
  title: string
  /** 通知标题行，空着就用默认的「BiliNote 正在识别」 */
  heading: string
}

// 谁在占着保活：key 是任务 id / 模型下载，value 是通知上显示的文字
const holders = new Map<string, HoldInfo>()
let started = false
let startedKey: string | null = null
let stopTimer: number | null = null

function desired(): boolean {
  if (!isStandaloneApp() || !isKeepAliveEnabled()) return false
  // 有排队任务也算占用：不然断档后安卓 12+ 在后台拉不起前台服务
  return holders.size > 0 || useQueueStore.getState().startQueue.length > 0
}

/** 通知显示谁：正在识别的任务优先，没有就用模型下载 */
function currentInfo(): HoldInfo {
  let fallback: HoldInfo | null = null
  for (const h of holders.values()) {
    if (h.title) return h
    if (!fallback && h.heading) fallback = h
  }
  return fallback || { title: '', heading: '' }
}

/** 按现在的需求开关原生保活服务 */
function syncKeepAlive() {
  if (!isStandaloneApp()) return
  if (desired()) {
    if (stopTimer != null) {
      clearTimeout(stopTimer)
      stopTimer = null
    }
    const info = currentInfo()
    const key = `${info.heading}|${info.title}`
    if (!started || key !== startedKey) {
      started = true
      startedKey = key
      invoke<{ ok?: boolean }>('keepAliveStart', { title: info.title, heading: info.heading })
        .then(res => {
          if (res && res.ok === false) {
            started = false
            startedKey = null
          }
        })
        .catch(() => {
          started = false
          startedKey = null
        })
    }
    return
  }
  if (!started || stopTimer != null) return
  stopTimer = window.setTimeout(() => {
    stopTimer = null
    if (desired()) {
      syncKeepAlive()
      return
    }
    started = false
    startedKey = null
    invoke('keepAliveStop').catch(() => {})
  }, STOP_DELAY_MS)
}

/** 占住保活；传了标题会显示在通知里 */
export function holdKeepAlive(key: string, title = '', heading = '') {
  const prev = holders.get(key)
  if (prev && prev.title === title && prev.heading === heading) return
  holders.set(key, { title, heading })
  syncKeepAlive()
}

/** 放开保活，没人占着就等会儿自动关 */
export function releaseKeepAlive(key: string) {
  if (!holders.delete(key)) return
  syncKeepAlive()
}

/** 开 / 关后台保活（关掉会立刻停服务） */
export function setKeepAliveEnabled(on: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, on ? '1' : '0')
  } catch {
    /* 存不了就只在这次生效 */
  }
  syncKeepAlive()
}

/** App 启动时调一次：盯排队变化，顺手收掉上次残留的服务 */
export function initKeepAlive() {
  if (!isStandaloneApp()) return
  useQueueStore.subscribe(() => syncKeepAlive())
  invoke<{ running?: boolean }>('keepAliveStatus')
    .then(s => {
      if (s?.running && !desired()) invoke('keepAliveStop').catch(() => {})
      else if (desired()) syncKeepAlive()
    })
    .catch(() => {})
}
