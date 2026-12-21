import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import { tr } from '../i18n/tr'
import { otherZoomAxis, scrollZoomAxis, wheelZoomAmount, type ZoomAxis } from './zoomGeometry'

interface ZoomOptions {
  pinchAxis: ZoomAxis
  left?: number
  top?: number
  bottom?: number
  change: (axis: ZoomAxis, factor: number, anchor: number, scroll: number) => number | undefined
}

interface Gesture {
  pinch: boolean
  axis: ZoomAxis
  anchor: number
  last: number
}

const GESTURE_PAUSE_MS = 160

export function useEditorZoom(viewport: RefObject<HTMLDivElement>, options: ZoomOptions): {
  bindZoomSurface: (node: HTMLDivElement | null) => void
  zoomAt: (axis: ZoomAxis, factor: number) => void
} {
  const settings = useRef(options)
  const surface = useRef<HTMLDivElement | null>(null)
  const shiftHeld = useRef(false)
  const gesture = useRef<Gesture | null>(null)
  const frame = useRef<number>()
  const deltas = useRef(new Map<ZoomAxis, { amount: number; anchor: number }>())
  const offsets = useRef<Partial<Record<ZoomAxis, number>>>({})
  const rounding = useRef<Partial<Record<ZoomAxis, { actual: number; error: number }>>>({})

  const apply = useCallback((axis: ZoomAxis, factor: number, anchor: number): void => {
    const el = viewport.current
    if (!el) return
    const actual = axis === 'x' ? el.scrollLeft : el.scrollTop
    const previous = rounding.current[axis]
    const scroll = offsets.current[axis] ?? (actual + (previous?.actual === actual ? previous.error : 0))
    const offset = settings.current.change(axis, factor, anchor, scroll)
    if (offset !== undefined) offsets.current[axis] = offset
  }, [viewport])

  useLayoutEffect(() => {
    settings.current = options
    const el = viewport.current
    if (!el) return
    const { x, y } = offsets.current
    offsets.current = {}
    if (x !== undefined) {
      el.scrollLeft = x
      rounding.current.x = { actual: el.scrollLeft, error: Math.abs(x - el.scrollLeft) < 1 ? x - el.scrollLeft : 0 }
    }
    if (y !== undefined) {
      el.scrollTop = y
      rounding.current.y = { actual: el.scrollTop, error: Math.abs(y - el.scrollTop) < 1 ? y - el.scrollTop : 0 }
    }
  })

  useLayoutEffect(() => {
    const modifiers = (e: KeyboardEvent): void => { shiftHeld.current = e.shiftKey }
    const reset = (): void => { shiftHeld.current = false; gesture.current = null }
    window.addEventListener('keydown', modifiers, true)
    window.addEventListener('keyup', modifiers, true)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', modifiers, true)
      window.removeEventListener('keyup', modifiers, true)
      window.removeEventListener('blur', reset)
    }
  }, [])

  const wheel = useCallback((e: WheelEvent): void => {
    const pinch = e.ctrlKey
    if (!pinch && !e.altKey) { gesture.current = null; rounding.current = {}; return }
    const el = viewport.current
    const mode = e.deltaMode
    const { deltaX, deltaY } = e
    if (!el) return
    if (!deltaX && !deltaY) {
      gesture.current = null
      return
    }
    if (e.cancelable) e.preventDefault()

    const alternate = pinch && (e.shiftKey || shiftHeld.current || e.altKey)
    const now = performance.now()
    let active = gesture.current
    if (!active || active.pinch !== pinch || now - active.last > GESTURE_PAUSE_MS) {
      const { pinchAxis, left = 0, top = 0, bottom = 0 } = settings.current
      const hint = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-zoom-axis]')?.dataset.zoomAxis : undefined
      const primary = hint === 'x' || hint === 'y' ? hint : pinchAxis
      const axis = pinch ? (alternate ? otherZoomAxis(primary) : primary) : scrollZoomAxis(deltaX, deltaY)
      const rect = el.getBoundingClientRect()
      const local = axis === 'x' ? e.clientX - rect.left - left : e.clientY - rect.top - top
      const extent = axis === 'x' ? el.clientWidth - left : el.clientHeight - top - bottom
      active = { pinch, axis, anchor: Math.max(0, Math.min(extent, local)), last: now }
      gesture.current = active
    }
    active.last = now
    // Chromium exposes the trackpad pinch as Ctrl+wheel with one scalar delta.
    const delta = pinch ? deltaY || deltaX : active.axis === 'x' ? deltaX : deltaY
    if (!delta) return
    const queued = deltas.current.get(active.axis)
    deltas.current.set(active.axis, { amount: (queued?.amount ?? 0) + wheelZoomAmount(delta, mode, pinch), anchor: active.anchor })
    frame.current ??= requestAnimationFrame(() => {
      frame.current = undefined
      for (const [axis, { amount, anchor }] of deltas.current) apply(axis, Math.exp(amount), anchor)
      deltas.current.clear()
    })
  }, [apply, viewport])

  const bindZoomSurface = useCallback((node: HTMLDivElement | null): void => {
    surface.current?.removeEventListener('wheel', wheel, true)
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
    frame.current = undefined
    deltas.current.clear()
    offsets.current = {}
    gesture.current = null
    rounding.current = {}
    surface.current = node
    node?.addEventListener('wheel', wheel, { capture: true, passive: false })
  }, [wheel])

  const zoomAt = (axis: ZoomAxis, factor: number): void => {
    const el = viewport.current
    if (!el) return
    const { left = 0, top = 0, bottom = 0 } = settings.current
    apply(axis, factor, Math.max(0, axis === 'x' ? (el.clientWidth - left) / 2 : (el.clientHeight - top - bottom) / 2))
  }
  return { bindZoomSurface, zoomAt }
}

export function PinchAxisButton({ axis, onClick }: { axis: ZoomAxis; onClick: () => void }): JSX.Element {
  const label = tr(axis === 'x' ? 'Pinch zoom axis: horizontal' : 'Pinch zoom axis: vertical')
  return <button type="button" className="btn btn-ghost pinch-axis" aria-label={label} onClick={onClick}
    title={label + ' · ' + tr('Click or Shift + pinch to switch axes')}>
    {tr('Pinch')} <span aria-hidden="true">{axis === 'x' ? '↔' : '↕'}</span>
  </button>
}

export function ZoomSlider({ value, min, max, label, axis, set }: {
  value: number
  min: number
  max: number
  label: string
  axis: ZoomAxis
  set: (value: number) => void
}): JSX.Element {
  return (
    <label className="editor-zoom" title={tr(label) + ' · ' + tr(axis === 'x' ? 'Option + two-finger scroll sideways' : 'Option + two-finger scroll up or down')}>
      <span aria-hidden="true">{axis === 'x' ? '↔' : '↕'}</span>
      <input type="range" aria-label={tr(label)} min={min} max={max} step="any"
        value={value} onChange={e => set(e.currentTarget.valueAsNumber)} onDoubleClick={() => set(1)} />
    </label>
  )
}
