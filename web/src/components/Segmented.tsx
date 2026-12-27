import SlidingMark from './SlidingMark'

// Segmented radio-group control shared by the tool pages. With `responsive`
// set, a sibling <select class="seg-select"> renders as the narrow-viewport
// fallback (CSS decides which of the two is visible).
//
// The active fill is one SlidingMark behind the buttons.
export default function Segmented<T extends string>({ value, options, onChange, small, responsive, ariaLabel }: {
  value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; small?: boolean; responsive?: boolean; ariaLabel?: string
}) {
  return (
    <>
      <div className={'segmented' + (small ? ' segmented-sm' : '') + (responsive ? ' segmented-responsive' : '')} role="radiogroup" aria-label={ariaLabel}>
        <SlidingMark className="seg-pill" at={value} />
        {options.map(o => {
          const active = value === o.v
          return (
            <button key={o.v} type="button" role="radio" aria-checked={active}
              className={'seg' + (active ? ' is-active' : '')} onClick={() => onChange(o.v)}>
              <span className="seg-label">{o.label}</span>
            </button>
          )
        })}
      </div>
      {responsive && (
        <select className="seg-select" value={value} aria-label={ariaLabel}
          onChange={e => onChange(e.target.value as T)}>
          {options.map(o => <option key={o.v} value={o.v}>{o.label}</option>)}
        </select>
      )}
    </>
  )
}
