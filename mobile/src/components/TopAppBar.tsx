import type { ReactNode } from 'react'
import Icon from './Icon'

interface TopAppBarProps {
  title: string
  subtitle?: string
  leading?: 'back' | 'none'
  onBack?: () => void
  actions?: ReactNode
  scrolled?: boolean
}

export default function TopAppBar({
  title,
  subtitle,
  leading = 'none',
  onBack,
  actions,
  scrolled,
}: TopAppBarProps) {
  return (
    <header className={`top-app-bar${scrolled ? ' scrolled' : ''}`}>
      <div className={`top-app-bar-row${leading === 'none' ? '' : ' has-leading'}`}>
        {leading === 'back' && (
          <button type="button" className="icon-btn" aria-label="返回" onClick={onBack}>
            <Icon name="arrow_back" />
          </button>
        )}
        <div className="flex-1" style={{ minWidth: 0 }}>
          <div className="top-app-bar-title">{title}</div>
          {subtitle && <div className="top-app-bar-subtitle">{subtitle}</div>}
        </div>
        {actions && <div className="top-app-bar-actions">{actions}</div>}
      </div>
    </header>
  )
}
