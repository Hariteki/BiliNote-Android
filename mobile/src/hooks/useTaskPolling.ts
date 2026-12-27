import { useEffect, useRef } from 'react'
import { getTaskStatus } from '../api/services'
import { ApiError, errorMessage } from '../api/client'
import { useTaskStore } from '../store/taskStore'
import { useSnackbar } from '../components/Snackbar'

const MAX_NETWORK_RETRIES = 3

/** 每 3 秒查一次还没出结果的任务，直到成功或失败 */
export function useTaskPolling(interval = 3000) {
  const tasks = useTaskStore(state => state.tasks)
  const updateTaskContent = useTaskStore(state => state.updateTaskContent)
  const tasksRef = useRef(tasks)
  const pollingRef = useRef(false)
  const networkFailuresRef = useRef<Record<string, number>>({})
  const { show } = useSnackbar()

  useEffect(() => {
    tasksRef.current = tasks
  }, [tasks])

  useEffect(() => {
    const pollOnce = async () => {
      if (pollingRef.current) return
      const pendingTasks = tasksRef.current.filter(
        task => task.status !== 'SUCCESS' && task.status !== 'FAILED',
      )
      if (pendingTasks.length === 0) return
      pollingRef.current = true
      try {
        for (const task of pendingTasks) {
          try {
            const res = await getTaskStatus(task.id)
            const status = res?.status
            if (!status) continue
            delete networkFailuresRef.current[task.id]

            if (status === 'SUCCESS') {
              const result = res.result
              if (result) {
                updateTaskContent(task.id, {
                  status: 'SUCCESS',
                  markdown: result.markdown,
                  transcript: result.transcript,
                  audioMeta: result.audio_meta,
                  noAudio: !!result.no_audio,
                  statusMessage: '',
                })
                show('笔记生成成功')
              } else {
                updateTaskContent(task.id, { status: 'SUCCESS' })
              }
            } else if (status === 'FAILED') {
              updateTaskContent(task.id, {
                status: 'FAILED',
                statusMessage: res.message || '任务失败',
              })
            } else if (status !== task.status || (res.message && res.message !== task.statusMessage)) {
              updateTaskContent(task.id, {
                status,
                statusMessage: res.message || '',
              })
            }
          } catch (err: any) {
            const isNetworkError = err instanceof ApiError && err.code === -1
            if (isNetworkError) {
              const failures = (networkFailuresRef.current[task.id] || 0) + 1
              networkFailuresRef.current[task.id] = failures
              if (failures < MAX_NETWORK_RETRIES) {
                // 网络抖了一下或切后台超时了：先不改任务状态，下一轮接着查
                updateTaskContent(task.id, {
                  statusMessage: `网络波动，正在重试 (${failures}/${MAX_NETWORK_RETRIES})…`,
                })
                continue
              }
            }
            updateTaskContent(task.id, {
              status: 'FAILED',
              statusMessage: errorMessage(err, '笔记生成失败'),
            })
          }
        }
      } finally {
        pollingRef.current = false
      }
    }

    const timer = setInterval(pollOnce, interval)
    return () => clearInterval(timer)
  }, [interval, updateTaskContent, show])
}
