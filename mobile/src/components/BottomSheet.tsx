import { useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useFocusTrap } from '../hooks/useFocusTrap'

interface BottomSheetProps {
  open: boolean
  title?: string
  onClose: () => void
  children: ReactNode
}

export default function BottomSheet({ open, title, onClose, children }: BottomSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useFocusTrap(sheetRef, open, onClose)

  if (!open) return null

  return createPortal(
    <div
      className="sheet-scrim"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={sheetRef}
        className="bottom-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : '底部弹层'}
        tabIndex={-1}
      >
        <div className="sheet-handle" />
        {title && (
          <div id={titleId} className="sheet-title">
            {title}
          </div>
        )}
        <div className="sheet-content">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
