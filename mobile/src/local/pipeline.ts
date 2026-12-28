import { v4 as uuidv4 } from 'uuid'
import { ApiError } from '../api/errors'
import type { GenerateNotePayload } from '../api/services'
import { normalizeBiliInput } from './biliUrl'
import { loadLocalResult, saveLocalResult, deleteLocalResult } from './db'
import { holdKeepAlive, releaseKeepAlive } from './keepAlive'
import { invoke } from './native'
import { summarizeNote } from './llm'
import { isNegligibleTranscript } from './speechFilter'
import {
  applyScreenshotMarkers,
  prependSourceLink,
  replaceContentMarkers,
} from './postprocess'

export type LocalStatus =
  | 'PENDING'
  | 'PARSING'
  | 'DOWNLOADING'
  | 'TRANSCRIBING'
  | 'SUMMARIZING'
  | 'SAVING'
  | 'SUCCESS'
  | 'FAILED'

interface StatusEntry {
  status: LocalStatus
  message: string
}

const STATUS_STORAGE_KEY = 'bilinote-local-statuses'
const RUNNING_STATUSES: LocalStatus[] = [
  'PARSING',
  'DOWNLOADING',
  'TRANSCRIBING',
  'SUMMARIZING',
  'SAVING',
]
const ACTIVE_STATUSES: LocalStatus[] = ['PENDING', ...RUNNING_STATUSES]

const statusMap = new Map<string, StatusEntry>()

function loadPersistedStatuses() {
  try {
    const raw = localStorage.getItem(STATUS_STORAGE_KEY)
    if (!raw) return
    const obj = JSON.parse(raw) as Record<string, StatusEntry>
    for (const [id, entry] of Object.entries(obj)) {
      if (!entry || !entry.status) continue
      if (RUNNING_STATUSES.includes(entry.status)) {
        // 上次 App 被杀时还在跑的任务，改成失败让用户重试；还没开始的 PENDING 留着继续排队
        statusMap.set(id, { status: 'FAILED', message: '应用已退出或任务被中断，请重试' })
      } else {
        statusMap.set(id, entry)
      }
    }
    persistStatuses()
  } catch {
    /* 读不出来就算了 */
  }
}

function persistStatuses() {
  try {
    localStorage.setItem(STATUS_STORAGE_KEY, JSON.stringify(Object.fromEntries(statusMap)))
  } catch {
    /* 存不进去就算了 */
  }
}

loadPersistedStatuses()

export function setStatus(taskId: string, status: LocalStatus, message = '') {
  // 已删除/已取消的任务不再写回状态：运行中的长调用（LLM 请求、抽帧等）无法中途打断，
  // 调用结束后这些回调如果继续写，会把用户刚删掉的任务状态「复活」
  if (cancelledTasks.has(taskId)) return
  statusMap.set(taskId, { status, message })
  persistStatuses()
}

export function getStatusEntry(taskId: string): StatusEntry | undefined {
  return statusMap.get(taskId)
}

export function hasRunningTask(): boolean {
  for (const entry of statusMap.values()) {
    if (RUNNING_STATUSES.includes(entry.status)) return true
  }
  return false
}

export function clearTaskLocal(taskId: string) {
  cancelledTasks.add(taskId)
  pausedTasks.delete(taskId)
  statusMap.delete(taskId)
  persistStatuses()
  deleteLocalResult(taskId).catch(() => {})
}

export function createPendingTask(payload: GenerateNotePayload): string {
  const taskId = payload.task_id || uuidv4()
  cancelledTasks.delete(taskId)
  setStatus(taskId, 'PENDING')
  return taskId
}

/** 一次创建多个排队任务：状态表只写一次盘，收藏夹批量入队用 */
export function createPendingTasks(payloads: GenerateNotePayload[]): string[] {
  const ids: string[] = []
  for (const payload of payloads) {
    const taskId = payload.task_id || uuidv4()
    cancelledTasks.delete(taskId)
    statusMap.set(taskId, { status: 'PENDING', message: '' })
    ids.push(taskId)
  }
  persistStatuses()
  return ids
}

/* ---------------- 暂停 / 继续任务 ---------------- */

const pausedTasks = new Set<string>()
const cancelledTasks = new Set<string>()

export function pauseTask(taskId: string) {
  pausedTasks.add(taskId)
}

export function resumeTask(taskId: string) {
  pausedTasks.delete(taskId)
}

export function isTaskPaused(taskId: string): boolean {
  return pausedTasks.has(taskId)
}

function delay(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function checkpoint(taskId: string) {
  if (cancelledTasks.has(taskId)) throw new Error('任务已取消')
  while (pausedTasks.has(taskId)) {
    await delay(400)
    if (cancelledTasks.has(taskId)) throw new Error('任务已取消')
  }
}

/** 判断是不是「视频本来就没音轨」这类错（安卓那边会带 NO_AUDIO_TRACK 标记） */
function isNoAudioError(err: any): boolean {
  const msg = String(err?.message || err || '')
  return msg.includes('NO_AUDIO_TRACK') || msg.includes('没有音轨') || msg.includes('未读取到音轨数据') || msg.includes('未找到可用音频流')
}

/** 用户点了开始，任务才真正跑起来 */
export function startTaskNow(taskId: string, payload: GenerateNotePayload) {
  cancelledTasks.delete(taskId)
  setStatus(taskId, 'PARSING')
  // 任务开跑就占住后台保活
  holdKeepAlive(taskId, '')
  void runTask(taskId, payload)
}

interface BiliInfo {
  bvid: string
  cid: number
  title: string
  desc: string
  owner: string
  cover: string
  duration: number
  tname?: string
  webpage_url: string
}

interface BiliFetchPayload {
  info: BiliInfo
  transcript?: {
    language: string
    full_text: string
    segments: { start: number; end: number; text: string }[]
    raw?: any
  }
}

/** 任务结束告诉原生一声：应用在后台时由原生弹系统通知（前台原生会忽略） */
function notifyTaskFinished(taskId: string, title: string, success: boolean, message = '') {
  try {
    invoke('notifyTaskFinished', {
      taskId,
      title: title || '未命名视频',
      success,
      message: message || '',
    }).catch(() => {})
  } catch {
    /* 通知失败不影响任务本身 */
  }
}

async function runTask(taskId: string, payload: GenerateNotePayload) {
  let taskTitle = ''
  try {
    const url = normalizeBiliInput(payload.video_url)
    if (!payload.provider_override || !payload.provider_override.base_url || !payload.provider_override.api_key) {
      throw new Error('缺少模型服务配置，请先在设置中完成 API Key 与模型配置')
    }
    // 没勾选「原片截图」就不下载视频、不抽帧，只生成纯文字笔记
    const formats = payload.format || []
    const wantScreenshot = formats.includes('screenshot')

    await checkpoint(taskId)
    setStatus(taskId, 'PARSING', '正在解析视频信息与字幕…')
    const fetched = await invoke<BiliFetchPayload>('biliFetchInfo', { url })
    await checkpoint(taskId)
    const info = fetched.info
    taskTitle = info.title || '未命名视频'
    // 拿到标题了，刷新一下保活通知里的视频名
    holdKeepAlive(taskId, taskTitle)
    const tags = [info.tname, info.desc ? info.desc.slice(0, 60) : ''].filter(Boolean)

    const audioMeta = {
      cover_url: info.cover || '',
      duration: Number(info.duration) || 0,
      file_path: '',
      platform: 'bilibili',
      raw_info: {
        uploader: info.owner || '',
        webpage_url: info.webpage_url || url,
        title: info.title || '',
        tags,
      },
      title: info.title || '未命名视频',
      video_id: info.bvid || '',
    }

    let transcript = fetched.transcript
    if (transcript) {
      transcript = { ...transcript, raw: transcript.raw ?? null }
    }

    const durationSec = Number(info.duration) || 0
    // 视频越长下载清晰度越低，省手机空间和流量
    const videoQn = durationSec > 1800 ? 16 : durationSec > 600 ? 32 : 64

    // 勾选了「原片截图」才提前下载视频来抽帧；没勾的话等确认没字幕、没音轨时再下载
    let videoPath = ''
    if (wantScreenshot) {
      await checkpoint(taskId)
      setStatus(taskId, 'DOWNLOADING', '正在下载视频画面…')
      try {
        const video = await invoke<{ path: string }>('biliDownloadVideo', {
          bvid: info.bvid,
          cid: info.cid,
          qn: videoQn,
        })
        videoPath = video.path
      } catch (videoErr: any) {
        if (!transcript) throw videoErr
        // 已经有字幕的话，视频下载失败也能生成纯文字笔记
        console.warn('[local] 视频下载失败，跳过画面理解', videoErr)
      }
    }

    let noAudioTrack = false
    // 无声视频自动改成纯画面识别：哪怕没勾「原片截图」，也会自动下载视频、抽帧来生成笔记
    let visionFallback = false
    if (!transcript) {
      await checkpoint(taskId)
      let audioPath = ''
      if (videoPath) {
        setStatus(taskId, 'DOWNLOADING', '正在提取音轨…')
        try {
          const audio = await invoke<{ path: string }>('extractAudio', { path: videoPath })
          audioPath = audio.path
        } catch (audioErr) {
          if (isNoAudioError(audioErr)) {
            noAudioTrack = true
          } else {
            console.warn('[local] 从视频提取音轨失败，回退下载音频流', audioErr)
          }
        }
      }
      if (!noAudioTrack && !audioPath) {
        setStatus(taskId, 'DOWNLOADING', '正在下载音频…')
        try {
          const audio = await invoke<{ path: string }>('biliDownloadAudio', {
            bvid: info.bvid,
            cid: info.cid,
          })
          audioPath = audio.path
        } catch (audioErr) {
          if (!isNoAudioError(audioErr)) throw audioErr
          noAudioTrack = true
        }
      }
      if (!noAudioTrack) {
        audioMeta.file_path = audioPath
        await checkpoint(taskId)
        const transcriberType = payload.transcriber_type || 'tinyasr'
        setStatus(
          taskId,
          'TRANSCRIBING',
          transcriberType === 'tinyasr' || transcriberType === 'local'
            ? '正在本地语音转写…'
            : '正在语音转写…',
        )
        try {
          const tr = await invoke<{
            language: string
            full_text: string
            segments: { start: number; end: number; text: string }[]
            raw?: any
          }>('transcribe', {
            type: transcriberType,
            audioPath,
            groqApiKey: transcriberType === 'groq' ? payload.transcriber_api_key || '' : '',
            openaiApiKey: transcriberType === 'openai' ? payload.transcriber_api_key || '' : '',
            openaiBaseUrl: transcriberType === 'openai' ? payload.transcriber_base_url || '' : '',
            durationSec,
          })
          transcript = {
            language: tr.language || 'zh',
            full_text: tr.full_text || '',
            segments: tr.segments || [],
            raw: tr.raw ?? null,
          }
        } catch (trErr: any) {
          if (isNoAudioError(trErr)) {
            // 转写时才发现其实没音轨（比如音频流里是空的），也按无声视频处理
            noAudioTrack = true
          } else {
            throw trErr
          }
        }
      }
      if (noAudioTrack) {
        // 没有音轨：跳过转写，后面改走纯画面识别
        setStatus(taskId, 'DOWNLOADING', '该视频没有音轨，跳过语音转写…')
        console.warn('[local] 视频没有音轨，跳过转写，改用纯画面生成笔记')
      }
    }

    let hasTranscriptText = !!transcript && ((transcript.segments?.length || 0) > 0 || !!transcript.full_text)
    // 纯音乐/噪声可能被转写成一两个语气词（如 "Yeah."），这类不算有效语音，
    // 否则会跳过纯画面兜底，只凭标题和一句语气词生成一篇空笔记
    if (transcript && hasTranscriptText && isNegligibleTranscript(transcript, durationSec)) {
      console.warn(
        '[local] 转写内容过短，判断为没有说话内容，改为纯画面识别：',
        transcript.full_text || transcript.segments,
      )
      transcript = undefined
      hasTranscriptText = false
    }
    if (!hasTranscriptText) {
      // 没有字幕、也没识别到语音（无声视频 / 纯音乐视频）：自动改成纯画面识别，视频还没下载就补下载
      if (!videoPath) {
        setStatus(
          taskId,
          'DOWNLOADING',
          noAudioTrack ? '该视频没有音轨，正在下载视频画面…' : '没有识别到说话内容，正在下载视频画面…',
        )
        await checkpoint(taskId)
        try {
          const video = await invoke<{ path: string }>('biliDownloadVideo', {
            bvid: info.bvid,
            cid: info.cid,
            qn: videoQn,
          })
          videoPath = video.path
        } catch {
          throw new Error(
            noAudioTrack
              ? '该视频没有音轨，且画面下载失败，无法生成笔记'
              : '没有识别到字幕或语音内容，且画面下载失败，无法生成笔记',
          )
        }
      }
      visionFallback = true
      setStatus(taskId, 'DOWNLOADING', '已改为纯画面识别（不依赖语音转写）…')
      transcript = { language: 'zh', full_text: '', segments: [], raw: null }
    } else if (!transcript.segments?.length && transcript.full_text) {
      transcript.segments = [{ start: 0, end: audioMeta.duration || 0, text: transcript.full_text }]
    }

    await checkpoint(taskId)
    let images: string[] = []
    // 勾了原片截图，或者是无声视频的纯画面兜底，都要抽帧喂给模型
    if ((wantScreenshot || visionFallback) && videoPath) {
      setStatus(taskId, 'DOWNLOADING', '正在抽帧并拼图…')
      const grid = payload.grid_size && payload.grid_size.length >= 2 ? payload.grid_size : [2, 2]
      const frames = await invoke<{ images: string[] }>('extractFrames', {
        path: videoPath,
        interval: Number(payload.video_interval) || 6,
        cols: Number(grid[0]) || 2,
        rows: Number(grid[1]) || 2,
      })
      images = frames.images || []
    }

    await checkpoint(taskId)
    const provider = payload.provider_override
    setStatus(taskId, 'SUMMARIZING', '正在调用模型生成笔记…')
    // Groq 一次最多只能带 3 张图，其它服务商一次最多 10 张
    const maxImagesPerRequest = (provider.type || '').toLowerCase() === 'groq' ? 3 : 10
    let markdown = await summarizeNote({
      provider: {
        base_url: provider.base_url,
        api_key: provider.api_key,
        name: provider.name,
        type: provider.type,
      },
      model: payload.model_name,
      title: info.title || '未命名视频',
      tags,
      segments: transcript.segments,
      images,
      formats,
      style: payload.style || 'minimal',
      extras: payload.extras || '',
      maxImagesPerRequest,
      onProgress: msg => setStatus(taskId, 'SUMMARIZING', msg),
    })

    await checkpoint(taskId)
    if (wantScreenshot && videoPath) {
      setStatus(taskId, 'SAVING', '正在按时间点截取原片画面…')
      markdown = await applyScreenshotMarkers(markdown, videoPath)
    }
    if (formats.includes('link') || markdown.includes('*Content-') || markdown.includes('Content-[')) {
      markdown = replaceContentMarkers(markdown, info.webpage_url || url)
    }
    markdown = prependSourceLink(markdown, info.webpage_url || url)

    await checkpoint(taskId)
    setStatus(taskId, 'SAVING')
    await saveLocalResult(taskId, {
      markdown,
      transcript,
      audio_meta: audioMeta,
      no_audio: noAudioTrack,
    })
    setStatus(taskId, 'SUCCESS')
    notifyTaskFinished(taskId, taskTitle, true)
  } catch (err: any) {
    if (cancelledTasks.has(taskId)) return
    console.error('[local] task failed', taskId, err)
    const failMessage = err?.message || '生成失败'
    setStatus(taskId, 'FAILED', failMessage)
    notifyTaskFinished(taskId, taskTitle, false, failMessage)
  } finally {
    pausedTasks.delete(taskId)
    releaseKeepAlive(taskId)
  }
}

export async function localTaskStatus(taskId: string) {
  const entry = statusMap.get(taskId)
  if (!entry) {
    const result = await loadLocalResult(taskId)
    if (result) {
      return { status: 'SUCCESS' as LocalStatus, task_id: taskId, result }
    }
    throw new ApiError('任务记录不存在或已中断，请重试', 500)
  }
  if (entry.status === 'FAILED') {
    throw new ApiError(entry.message || '任务失败', 500)
  }
  if (entry.status === 'SUCCESS') {
    const result = await loadLocalResult(taskId)
    if (!result) throw new ApiError('任务结果已丢失，请重试', 500)
    return { status: 'SUCCESS' as LocalStatus, task_id: taskId, result }
  }
  return { status: entry.status, message: entry.message, task_id: taskId }
}

export function isActiveStatus(status: string): boolean {
  return (ACTIVE_STATUSES as string[]).includes(status)
}
