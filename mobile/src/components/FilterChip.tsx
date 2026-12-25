import Icon from './Icon'

interface FilterChipProps {
  label: string
  selected: boolean
  onClick: () => void
  icon?: string
  disabled?: boolean
  className?: string
}

export default function FilterChip({
  label,
  selected,
  onClick,
  icon,
  disabled,
  className = '',
}: FilterChipProps) {
  return (
    <button
      type="button"
      className={`chip${selected ? ' selected' : ''}${icon ? ' leading-icon' : ''} ${className}`}
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
    >
      {selected ? (
        <Icon name="check" className="chip-check" />
      ) : icon ? (
        <Icon name={icon} />
      ) : null}
      <span>{label}</span>
    </button>
  )
}
