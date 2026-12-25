import { useId } from 'react'
import Icon from './Icon'

interface StepperFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  min: number
  max: number
  step?: number
  /** 当前值无效或为空时，点按增减按钮使用的起始值 */
  fallback: number
  icon?: string
  error?: string
  disabled?: boolean
}

/** MD3 数字步进输入：左侧标签，右侧数值框 + 48dp 填充色调图标按钮（− / +） */
export default function StepperField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  fallback,
  icon,
  error,
  disabled,
}: StepperFieldProps) {
  const id = useId()
  const numeric = value !== '' && Number.isFinite(Number(value)) ? Math.round(Number(value)) : null
  const canDecrease = !disabled && (numeric === null || numeric > min)
  const canIncrease = !disabled && (numeric === null || numeric < max)

  const applyStep = (delta: number) => {
    if (disabled) return
    const base = numeric === null ? fallback : numeric
    const next = Math.min(max, Math.max(min, base + delta))
    if (String(next) !== value) onChange(String(next))
  }

  return (
    <div className="stepper-field">
      <div className="stepper-field-main">
        <label className="stepper-field-label" htmlFor={id}>
          {icon && <Icon name={icon} />}
          <span>{label}</span>
        </label>
        <div className="stepper-controls" role="group" aria-label={label}>
          <input
            id={id}
            className={`stepper-value${error ? ' error' : ''}`}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={value}
            disabled={disabled}
            aria-label={label}
            aria-invalid={error ? true : undefined}
            onChange={e => onChange(e.target.value.replace(/[^\d]/g, '').slice(0, 2))}
          />
          <button
            type="button"
            className="stepper-btn"
            aria-label={`减少${label}`}
            disabled={!canDecrease}
            onClick={() => applyStep(-step)}
          >
            <Icon name="remove" />
          </button>
          <button
            type="button"
            className="stepper-btn"
            aria-label={`增加${label}`}
            disabled={!canIncrease}
            onClick={() => applyStep(step)}
          >
            <Icon name="add" />
          </button>
        </div>
      </div>
      {error && <div className="helper-text text-error">{error}</div>}
    </div>
  )
}
