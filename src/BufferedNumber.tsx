import { useState } from 'react'

export default function BufferedNumber({ value, onCommit, min = -Infinity, max = Infinity, integer = false, onValidityChange }: {
  value: number; onCommit: (value: number) => void; min?: number; max?: number; integer?: boolean
  onValidityChange?: (valid: boolean) => void
}) {
  const format = (number: number) => String(Number(number.toFixed(8)))
  const [text, setText] = useState(format(value))
  const [error, setError] = useState(false)
  const [editing, setEditing] = useState(false)
  function parse(input: string) {
    const number = input.trim() === '' ? NaN : Number(input)
    return Number.isFinite(number) && number >= min - 1e-8 && number <= max + 1e-8 && (!integer || Number.isInteger(number))
      ? Math.max(min, Math.min(max, number)) : null
  }
  return <>
    <input type="text" inputMode={min < 0 ? 'text' : integer ? 'numeric' : 'decimal'} value={editing ? text : format(value)} aria-invalid={error}
      onFocus={() => { if (!editing) { setText(format(value)); setEditing(true) } }}
      onChange={(event) => {
        const valid = parse(event.target.value) !== null
        setText(event.target.value); setEditing(true); setError(!valid); onValidityChange?.(valid)
      }}
      onBlur={() => {
        const next = parse(text)
        if (next === null) {
          setError(true); return
        }
        onCommit(next); setEditing(false); onValidityChange?.(true)
      }} />
    {error && <span className="field-error">Enter a valid value{Number.isFinite(min) && Number.isFinite(max) ? ` between ${min} and ${max}` : ''}.</span>}
  </>
}
