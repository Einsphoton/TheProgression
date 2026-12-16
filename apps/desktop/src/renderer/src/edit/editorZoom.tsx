import { useLayoutEffect, useRef, type RefObject } from 'react'
import { tr } from '../i18n/tr'

export function useEditorZoom(
  ref: RefObject<HTMLDivElement>,
  change: (axis: 'x' | 'y', factor: number, at: number) => number | undefined,
  insetX = 0,
  insetY = 0
): (axis: 'x' | 'y', factor: number) => void {
  const next = useRef<{ x?: number; y?: number }>({})
  const apply = (axis: 'x' | 'y', factor: number, anchor: number): void => {
    const offset = change(axis, factor, anchor)
    if (offset !== undefined) next.current[axis] = offset
  }
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { x, y } = next.current
    next.current = {}
    if (x !== undefined) el.scrollLeft = x
    if (y !== undefined) el.scrollTop = y
    const wheel = (e: WheelEvent): void => {
      if (!(e.ctrlKey || e.altKey) || !e.cancelable) return
      const rect = el.getBoundingClientRect()
      const vertical = e.altKey || e.shiftKey || e.clientX - rect.left < insetX
      const delta = e.deltaY || e.deltaX
      if (!delta) return
      e.preventDefault()
      const sensitivity = e.deltaMode === 1 ? 0.08 : e.deltaMode === 2 ? 0.22 : 0.012
      const factor = Math.exp(Math.min(0.3, Math.max(-0.3, -delta * sensitivity)))
      apply(vertical ? 'y' : 'x', factor,
        vertical ? Math.max(0, e.clientY - rect.top - insetY) : Math.max(0, e.clientX - rect.left - insetX))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  return (axis, factor) => {
    const el = ref.current
    if (!el) return
    apply(axis, factor, Math.max(0, axis === 'x' ? (el.clientWidth - insetX) / 2 : (el.clientHeight - insetY) / 2))
  }
}

export function ZoomSlider({ value, min, max, label, axis, set }: {
  value: number
  min: number
  max: number
  label: string
  axis: 'x' | 'y'
  set: (value: number) => void
}): JSX.Element {
  return (
    <label className="editor-zoom" title={`${tr(label)} · ${tr(axis === 'x' ? 'Pinch or Ctrl + scroll' : 'Option + two-finger scroll')}`}>
      <span aria-hidden="true">{axis === 'x' ? '↔' : '↕'}</span>
      <input type="range" aria-label={tr(label)} min={min} max={max} step="any"
        value={value} onChange={e => set(e.currentTarget.valueAsNumber)} onDoubleClick={() => set(1)} />
    </label>
  )
}
