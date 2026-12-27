import type { ReactNode } from 'react'
import Icon from './Icon'

interface FilterChipProps {
  label: string
  selected: boolean
  onClick: () => void
  icon?: string
  disabled?: boolean
  className?: string
  /** 标签后面的小数量角标，比如「全部 16」 */
  trailing?: ReactNode
}

export default function FilterChip({
  label,
  selected,
  onClick,
  icon,
  disabled,
  className = '',
  trailing,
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
      {trailing !== undefined && <span className="chip-count">{trailing}</span>}
    </button>
  )
}
