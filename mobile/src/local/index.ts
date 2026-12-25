import { ApiError } from '../api/errors'
import type { RequestOptions } from '../api/client'
import { androidTranscriberOptions } from '../constants'
import { localChatAsk } from './chat'
import { createPendingTask, localTaskStatus, clearTaskLocal } from './pipeline'
import { localProviderModels, localTestProvider } from './providers'
import { stripSecrets } from '../store/androidStore'

/**
 * 独立模式的本地接口路由：
 * 保持原项目 /api/* 的路径语义，但全部在手机本地完成（不访问任何自建服务器）。
 */
export async function localRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const [pathname, queryString] = path.split('?')
  const method = (options.method || 'GET').toUpperCase()
  const body: any = options.body
  const query = new URLSearchParams(queryString || '')

  try {
    if (pathname === '/sys_check') {
      return null as T
    }
    if (pathname === '/sys_health') {
      return {
        backend: 'ok',
        ffmpeg: 'ok',
        db: 'ok',
        whisper_model: { size: null, type: 'cloud', downloaded: true, checked: false },
      } as T
    }
    if (pathname === '/generate_note') {
      if (!body) throw new ApiError('缺少任务参数', 400)
      // 独立模式统一走识别队列：这里只登记任务并返回 task_id，由队列调度器串行执行
      const stripped = stripSecrets(body)
      const taskId = createPendingTask(stripped)
      return { task_id: taskId, stripped } as T
    }
    if (pathname.startsWith('/task_status/')) {
      const taskId = decodeURIComponent(pathname.slice('/task_status/'.length))
      return (await localTaskStatus(taskId)) as T
    }
    if (pathname === '/delete_task') {
      if (body?.task_id) clearTaskLocal(body.task_id)
      return null as T
    }
    if (pathname.startsWith('/history/tasks/')) {
      const taskId = decodeURIComponent(pathname.slice('/history/tasks/'.length))
      if (method === 'DELETE') {
        clearTaskLocal(taskId)
        return { removed: 1 } as T
      }
      return null as T
    }
    if (pathname === '/history/tasks') {
      return [] as T
    }
    if (pathname === '/provider_models') {
      return (await localProviderModels(body)) as T
    }
    if (pathname === '/test_provider') {
      return (await localTestProvider(body)) as T
    }
    if (pathname === '/chat/status') {
      return { indexed: true, status: 'indexed' } as T
    }
    if (pathname === '/chat/index') {
      return null as T
    }
    if (pathname === '/chat/ask') {
      return (await localChatAsk(body)) as T
    }
    if (pathname === '/transcriber_config') {
      return {
        transcriber_type: 'bcut',
        whisper_model_size: '',
        available_types: androidTranscriberOptions.map(o => ({ value: o.value, label: o.label })),
        whisper_model_sizes: [],
        mlx_whisper_available: false,
      } as T
    }
    if (pathname === '/model_list' || pathname === '/get_all_providers') {
      return [] as T
    }
    if (pathname === '/connect_test') {
      return (await localTestProvider({
        base_url: body?.base_url,
        api_key: body?.api_key,
        model: body?.model,
      })) as T
    }
    throw new ApiError(`本地模式暂不支持该操作：${pathname}`, 404)
  } catch (err: any) {
    if (err instanceof ApiError) throw err
    throw new ApiError(err?.message || '本地操作失败', -1)
  }
}
