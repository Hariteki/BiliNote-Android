import { ApiError, errorMessage } from './errors'
import { isStandaloneApp } from '../local/native'
import { localRequest } from '../local'

export { ApiError, errorMessage }

export interface RequestOptions {
  method?: string
  body?: any
  timeout?: number
  isForm?: boolean
}

function extractDetail(json: any): string {
  if (!json) return ''
  if (typeof json.msg === 'string' && json.msg) return json.msg
  if (typeof json.detail === 'string') return json.detail
  if (Array.isArray(json.detail)) {
    return json.detail
      .map((d: any) => (typeof d === 'string' ? d : d?.msg || JSON.stringify(d)))
      .join('；')
  }
  if (typeof json.message === 'string') return json.message
  return ''
}

/**
 * 统一请求封装：
 * - 独立安卓 App（Standalone）内：全部走本地引擎 localRequest，不访问任何服务器
 * - 浏览器访问远程后端时：保持原有 HTTP 行为
 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (isStandaloneApp()) {
    return localRequest<T>(path, options)
  }

  const { method = 'GET', body, timeout = 15000, isForm = false } = options
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)

  try {
    const res = await fetch(`/api${path}`, {
      method,
      headers:
        body && !isForm
          ? {
              'Content-Type': 'application/json',
            }
          : undefined,
      body: body == null ? undefined : isForm ? body : JSON.stringify(body),
      signal: controller.signal,
    })

    let json: any = null
    try {
      json = await res.json()
    } catch {
      json = null
    }

    if (!res.ok) {
      const msg = extractDetail(json) || `请求失败 (${res.status})`
      throw new ApiError(msg, json?.code ?? res.status, json?.data ?? null)
    }

    if (!json || typeof json !== 'object') {
      throw new ApiError('服务响应格式异常', -1)
    }

    if (json.code === 0) {
      return json.data as T
    }

    throw new ApiError(extractDetail(json) || '操作失败', json.code ?? -1, json.data ?? null)
  } catch (err: any) {
    if (err instanceof ApiError) throw err
    if (err?.name === 'AbortError') {
      throw new ApiError('请求超时，请检查网络或稍后重试', -1)
    }
    throw new ApiError('请求失败，请检查网络连接', -1)
  } finally {
    clearTimeout(timer)
  }
}
