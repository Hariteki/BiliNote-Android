export class ApiError extends Error {
  code: number
  data: any

  constructor(message: string, code = -1, data: any = null) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.data = data
  }
}

export function errorMessage(err: any, fallback = '操作失败，请稍后重试'): string {
  if (err instanceof ApiError) return err.message || fallback
  if (typeof err === 'string' && err) return err
  if (err?.message) return err.message
  return fallback
}
