import { useState } from 'react'
import BottomSheet from './BottomSheet'
import Icon from './Icon'
import ProviderLogo from './ProviderLogo'

export interface SelectOption {
  value: string
  label: string
  sub?: string
  icon?: string
  /** 服务商 presetId，填了就显示它家的单色图标 */
  logo?: string
  disabled?: boolean
}

interface SelectFieldProps {
  label: string
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  title?: string
}

export default function SelectField({
  label,
  value,
  options,
  onChange,
  placeholder = '请选择',
  disabled,
  title,
}: SelectFieldProps) {
  const [open, setOpen] = useState(false)
  const selected = options.find(o => o.value === value)

  return (
    <>
      <button
        type="button"
        className="select-field"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span className="select-label">{label}</span>
        <span className={`select-value${selected ? '' : ' placeholder'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <span className="select-arrow">
          <Icon name="expand_more" />
        </span>
      </button>
      <BottomSheet open={open} title={title || label} onClose={() => setOpen(false)}>
        <div role="listbox" aria-label={title || label}>
          {options.map(option => {
            const isSelected = option.value === value
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={option.disabled}
                className={`sheet-option${isSelected ? ' selected' : ''}`}
                onClick={() => {
                  onChange(option.value)
                  setOpen(false)
                }}
              >
                <Icon
                  name={isSelected ? 'radio_button_checked' : 'radio_button_unchecked'}
                  className="option-radio"
                />
                {option.logo ? (
                  <ProviderLogo presetId={option.logo} size={20} />
                ) : (
                  option.icon && <Icon name={option.icon} />
                )}
                <span className="option-body">
                  <span className="option-title" style={{ display: 'block' }}>
                    {option.label}
                  </span>
                  {option.sub && (
                    <span className="option-sub" style={{ display: 'block' }}>
                      {option.sub}
                    </span>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      </BottomSheet>
    </>
  )
}
