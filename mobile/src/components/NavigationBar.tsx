import { useLocation, useNavigate } from 'react-router-dom'
import Icon from './Icon'
import { useTaskStore } from '../store/taskStore'
import { useQueueStore } from '../local/queueStore'

const navItems = [
  { path: '/', label: '生成', icon: 'auto_awesome' },
  { path: '/history', label: '历史', icon: 'history' },
  { path: '/favorites', label: '收藏夹', icon: 'bookmarks' },
  { path: '/settings', label: '设置', icon: 'settings' },
]

export default function NavigationBar() {
  const navigate = useNavigate()
  const location = useLocation()
  const tasks = useTaskStore(state => state.tasks)
  const queueEntries = useQueueStore(state => state.entries)
  const activeTasks = tasks.filter(
    t =>
      t.status !== 'SUCCESS' &&
      t.status !== 'FAILED' &&
      t.status !== 'PENDING',
  ).length
  const waiting = queueEntries.filter(e => tasks.some(t => t.id === e.taskId)).length
  const activeCount = activeTasks + waiting

  return (
    <nav className="nav-bar" aria-label="主导航">
      {navItems.map(item => {
        const active = location.pathname === item.path
        return (
          <button
            key={item.path}
            type="button"
            className={`nav-item${active ? ' active' : ''}`}
            aria-current={active ? 'page' : undefined}
            onClick={() => navigate(item.path)}
          >
            <span className="nav-indicator">
              <Icon name={item.icon} filled={active} />
            </span>
            <span className="nav-label">{item.label}</span>
            {item.path === '/history' && activeCount > 0 && (
              <span className="nav-badge">{activeCount > 9 ? '9+' : activeCount}</span>
            )}
          </button>
        )
      })}
    </nav>
  )
}
