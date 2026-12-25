import { useTaskStore } from '../store/taskStore'
import { isStandaloneApp } from '../local/native'

const RUNNING_STATUSES = ['PARSING', 'DOWNLOADING', 'TRANSCRIBING', 'SUMMARIZING', 'SAVING']

/** 有识别任务进行时，在屏幕顶部悬浮浅红色胶囊，提醒用户不要关闭应用 */
export default function RunningNotice() {
  const running = useTaskStore(state =>
    state.tasks.some(t => RUNNING_STATUSES.includes(t.status)),
  )
  if (!isStandaloneApp() || !running) return null
  return (
    <div className="running-notice" role="status" aria-live="polite">
      <span className="running-notice-dot" aria-hidden="true" />
      <span>识别中，请勿关闭应用</span>
    </div>
  )
}
