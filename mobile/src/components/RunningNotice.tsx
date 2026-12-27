import { useTaskStore } from '../store/taskStore'
import { isStandaloneApp } from '../local/native'

export const RUNNING_STATUSES = ['PARSING', 'DOWNLOADING', 'TRANSCRIBING', 'SUMMARIZING', 'SAVING']

/** 有任务在识别时，屏幕顶部挂一个浅红色小条，提醒用户别把后台关掉 */
export default function RunningNotice() {
  const running = useTaskStore(state =>
    state.tasks.some(t => RUNNING_STATUSES.includes(t.status)),
  )
  if (!isStandaloneApp() || !running) return null
  return (
    <div className="running-notice" role="status" aria-live="polite">
      <span className="running-notice-dot" aria-hidden="true" />
      <span>识别中，请勿关闭后台</span>
    </div>
  )
}
