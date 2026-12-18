import { useLayoutEffect, useRef, type RefObject } from 'react'
import { tr } from '../i18n/tr'

type Axis = 'x' | 'y'

export function useEditorZoom(
  ref: RefObject<HTMLDivElement>,
  change: (axis: Axis, factor: number, at: number) => number | undefined,
  insetX = 0,
  insetY = 0,
  verticalPinch = false
): (axis: Axis, factor: number) => void {
  const next = useRef<Partial<Record<Axis, number>>>({})
  const changeRef = useRef(change)
  const shiftHeld = useRef(false)
  const apply = (axis: Axis, factor: number, anchor: number): void => {
    const offset = changeRef.current(axis, factor, anchor)
    if (offset !== undefined) next.current[axis] = offset
  }
  useLayoutEffect(() => {
    changeRef.current = change
    const el = ref.current
    if (!el) return
    const { x, y } = next.current
    next.current = {}
    if (x !== undefined) el.scrollLeft = x
    if (y !== undefined) el.scrollTop = y
  })
  useLayoutEffect(() => {
    const modifiers = (e: KeyboardEvent): void => { shiftHeld.current = e.shiftKey }
    const reset = (): void => { shiftHeld.current = false }
    window.addEventListener('keydown', modifiers, true)
    window.addEventListener('keyup', modifiers, true)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', modifiers, true)
      window.removeEventListener('keyup', modifiers, true)
      window.removeEventListener('blur', reset)
    }
  }, [])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const pending = new Map<Axis, { factor: number; anchor: number }>()
    let frame: number | undefined
    const flush = (): void => {
      frame = undefined
      for (const [axis, { factor, anchor }] of pending) apply(axis, factor, anchor)
      pending.clear()
    }
    const wheel = (e: WheelEvent): void => {
      if (!(e.ctrlKey || e.altKey)) return
      const mode = e.deltaMode
      const delta = e.deltaY || e.deltaX
      if (!delta) return
      if (e.cancelable) e.preventDefault()
      const rect = el.getBoundingClientRect()
      const x = e.clientX - rect.left - insetX
      const y = e.clientY - rect.top - insetY
      // Chromium delivers trackpad pinch as Ctrl+wheel with a scalar amount and can omit Shift.
      const vertical = e.altKey || e.shiftKey || shiftHeld.current || verticalPinch || x < 0
      const axis = vertical ? 'y' : 'x'
      const sensitivity = mode === 1 ? 0.08 : mode === 2 ? 0.22 : 0.012
      const factor = Math.exp(Math.min(0.3, Math.max(-0.3, -delta * sensitivity)))
      pending.set(axis, { factor: factor * (pending.get(axis)?.factor ?? 1), anchor: Math.max(0, vertical ? y : x) })
      frame ??= requestAnimationFrame(flush)
    }
    el.addEventListener('wheel', wheel, { capture: true, passive: false })
    return () => {
      el.removeEventListener('wheel', wheel, true)
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }, [ref, insetX, insetY, verticalPinch])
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
