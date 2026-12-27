export interface FavFolder {
  id: number
  title: string
  media_count: number
  cover?: string
  intro?: string
  isDefault?: boolean
}

export interface FavVideo {
  bvid: string
  title: string
  cover?: string
  duration?: number
  upper?: string
  aid?: number
}

/** 视频在本机的处理状态：已处理 / 识别中 / 排队中 / 上次失败（可重试） */
export type ProcessedState = 'done' | 'running' | 'queued' | 'failed'

/** 一次最多加入识别队列的数量 */
export const MAX_BATCH = 50

/** 收藏夹不超过这个数时，搜索/未处理会自动把剩余页扫完；超过则让用户手动点「搜索全部」 */
export const SCAN_AUTO_LIMIT = 300
