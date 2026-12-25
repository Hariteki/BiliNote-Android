import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import Icon from './Icon'

interface TextFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  type?: string
  inputMode?: 'text' | 'numeric' | 'decimal' | 'tel' | 'email' | 'url' | 'search'
  leadingIcon?: string
  trailing?: ReactNode
  trailingWide?: boolean
  supportingText?: string
  error?: boolean
  disabled?: boolean
  multiline?: boolean
  rows?: number
  autoComplete?: string
  name?: string
  maxLength?: number
  autoFocus?: boolean
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void
  onFocus?: () => void
  onBlur?: () => void
  onEnter?: () => void
}

export default function TextField({
  label,
  value,
  onChange,
  type = 'text',
  inputMode,
  leadingIcon,
  trailing,
  trailingWide,
  supportingText,
  error,
  disabled,
  multiline,
  rows = 4,
  autoComplete,
  name,
  maxLength,
  autoFocus,
  onKeyDown,
  onFocus,
  onBlur,
  onEnter,
}: TextFieldProps) {
  const id = useId()
  const [focused, setFocused] = useState(false)
  const filled = value !== undefined && value !== null && String(value).length > 0

  const boxClass = [
    'text-field-box',
    focused ? 'focused' : '',
    filled ? 'filled' : '',
    error ? 'error' : '',
    disabled ? 'disabled' : '',
    multiline ? 'textarea' : '',
    leadingIcon ? 'has-leading' : '',
    trailing ? 'has-trailing' : '',
    trailingWide ? 'has-trailing-wide' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const commonProps = {
    id,
    name,
    value,
    disabled,
    maxLength,
    autoComplete,
    autoFocus,
    'aria-invalid': error || undefined,
    onFocus: () => {
      setFocused(true)
      onFocus?.()
    },
    onBlur: () => {
      setFocused(false)
      onBlur?.()
    },
    onKeyDown: (e: React.KeyboardEvent<any>) => {
      onKeyDown?.(e)
      if (e.key === 'Enter' && !multiline && !e.shiftKey) {
        onEnter?.()
      }
    },
  }

  return (
    <div className="text-field">
      <div className={boxClass}>
        {leadingIcon && (
          <span className="text-field-leading">
            <Icon name={leadingIcon} />
          </span>
        )}
        <label className="text-field-label" htmlFor={id}>
          {label}
        </label>
        {multiline ? (
          <textarea
            {...commonProps}
            className="text-field-input"
            rows={rows}
            onChange={e => onChange(e.target.value)}
          />
        ) : (
          <input
            {...commonProps}
            className="text-field-input"
            type={type}
            inputMode={inputMode}
            onChange={e => onChange(e.target.value)}
          />
        )}
        {trailing && <span className="text-field-trailing">{trailing}</span>}
      </div>
      {supportingText && (
        <div className={`text-field-supporting${error ? ' error-text' : ''}`}>{supportingText}</div>
      )}
    </div>
  )
}
