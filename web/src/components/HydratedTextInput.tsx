import { useState } from 'react'

interface Props {
  id: string
  /** The formatted value, shown whenever the field is not being edited. */
  display: string
  disabled: boolean
  placeholder?: string
  onChange: (value: string) => void
}

// The persisted model is numeric, but the editing buffer deliberately remains
// text. This keeps partially typed values such as `3.` visible until blur while
// still letting a completed external hydrate replace every unfocused field.
export default function HydratedTextInput({ id, display, disabled, placeholder, onChange }: Props) {
  const [editing, setEditing] = useState(false)
  const [buffer, setBuffer] = useState('')

  return (
    <input
      type="text"
      id={id}
      inputMode="decimal"
      autoComplete="off"
      disabled={disabled}
      placeholder={placeholder}
      value={editing ? buffer : display}
      onFocus={() => {
        setBuffer(display)
        setEditing(true)
      }}
      onChange={(e) => {
        const next = e.target.value
        setBuffer(next)
        onChange(next)
      }}
      onBlur={() => setEditing(false)}
    />
  )
}
