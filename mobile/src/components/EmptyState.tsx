import type { ReactNode } from 'react'
import Icon from './Icon'

interface EmptyStateProps {
  icon: string
  title: string
  description?: string
  action?: ReactNode
  error?: boolean
}

export default function EmptyState({ icon, title, description, action, error }: EmptyStateProps) {
  return (
    <div className="empty-state">
      <div className={`empty-state-icon${error ? ' error' : ''}`}>
        <Icon name={icon} />
      </div>
      <div className="empty-state-title">{title}</div>
      {description && <div className="empty-state-desc">{description}</div>}
      {action && <div className="mt-8">{action}</div>}
    </div>
  )
}
