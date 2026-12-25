interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  ariaLabel?: string
}

export default function Switch({ checked, onChange, disabled, ariaLabel }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      className={`switch${checked ? ' checked' : ''}`}
      onClick={e => {
        e.stopPropagation()
        onChange(!checked)
      }}
    >
      <span className="switch-thumb" />
    </button>
  )
}
