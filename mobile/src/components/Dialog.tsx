import { useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Icon from './Icon'
import { useFocusTrap } from '../hooks/useFocusTrap'

interface DialogProps {
  open: boolean
  title?: string
  icon?: string
  children?: ReactNode
  actions?: ReactNode
  onClose?: () => void
}

export default function Dialog({ open, title, icon, children, actions, onClose }: DialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useFocusTrap(dialogRef, open, onClose)

  if (!open) return null

  return createPortal(
    <div
      className="dialog-scrim"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose?.()
      }}
    >
      <div
        ref={dialogRef}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : '对话框'}
        tabIndex={-1}
      >
        {icon && (
          <div className="dialog-icon">
            <Icon name={icon} />
          </div>
        )}
        {title && (
          <div id={titleId} className={`dialog-title${icon ? '' : ' left'}`}>
            {title}
          </div>
        )}
        {children && <div className="dialog-content">{children}</div>}
        {actions && <div className="dialog-actions">{actions}</div>}
      </div>
    </div>,
    document.body,
  )
}

interface ConfirmDialogProps {
  open: boolean
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确定',
  cancelLabel = '取消',
  danger,
  loading,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onCancel}
      actions={
        <>
          <button type="button" className="btn btn-text" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className="btn btn-text"
            style={danger ? { color: 'var(--md-sys-color-error)' } : undefined}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? <span className="circular-progress small" /> : confirmLabel}
          </button>
        </>
      }
    >
      {message}
    </Dialog>
  )
}
