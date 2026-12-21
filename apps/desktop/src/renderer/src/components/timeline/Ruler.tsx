// The ruler on top of the Studio: markers (Ableton locators / Cubase marker track with cycle markers),
// the loop brace (Ableton) / cycle range between the left and right locator (Cubase), and the bar numbers
// with time-signature changes.
import React, { useRef, useState } from 'react'
import { useProjectStore } from '../../stores/project.store'
import { useAudioStore } from '../../stores/audio.store'
import { seek } from '../../audio/engine'
import { barAt, bars, beatAtBar, beatToSec, type Bar } from '../../audio/timemap'
import { mmss, RULER_TIME_MIN_PX } from '../../audio/transport'
import { gridLineStride, snapBeat } from '../../edit/grid'
import { TimeGrid } from '../../edit/TimeGrid'
import { LOOP_H, MARKER_H, NUM_H, trackPointer } from './studioLayout'
import type { PopoverSpec } from './Popover'
import { tr, trf } from '../../i18n/tr'
import { markStep } from '../../shortcuts/history'
import { placeTimelinePoint } from './arrangementOps'

const EDGE = 6

export function Ruler({ measures, beatWidth, totalBeats, popover }: {
  measures: Bar[]; beatWidth: number; totalBeats: number; popover: (p: PopoverSpec) => void
}): React.ReactElement {
  const project = useProjectStore((s) => s.project)
  const { setLoop, addMarker, updateMarker, removeMarker } = useProjectStore.getState()
  const ref = useRef<HTMLDivElement>(null)
  const beatAt = (clientX: number): number => Math.max(0, (clientX - ref.current!.getBoundingClientRect().left) / beatWidth)
  const loop = project.loop
  const markers = project.markers ?? []

  // ── loop brace ──
  const loopDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    const b0 = beatAt(e.clientX)
    const x = loop ? (b0 - loop.start) * beatWidth : -1
    const w = loop ? (loop.end - loop.start) * beatWidth : 0
    const on = loop && x >= -EDGE && x <= w + EDGE
    const mode = !on ? 'new' : x < EDGE ? 'start' : x > w - EDGE ? 'end' : 'move'
    const orig = loop ? { ...loop } : { start: 0, end: 0, enabled: true }
    let moved = false
    trackPointer((ev) => {
      const b = beatAt(ev.clientX)
      if (!moved && Math.abs(b - b0) * beatWidth < 3) return
      moved = true
      const free = ev.altKey
      if (mode === 'new') {
        const a = snapBeat(Math.min(b0, b), free, 'floor')
        const z = Math.max(a + 0.25, snapBeat(Math.max(b0, b), free))
        setLoop({ start: a, end: z, enabled: true })
      } else if (mode === 'move') {
        const s = Math.max(0, snapBeat(orig.start + b - b0, free))
        setLoop({ start: s, end: s + orig.end - orig.start })
      } else if (mode === 'start') {
        setLoop({ start: Math.min(orig.end - 0.25, Math.max(0, snapBeat(b, free))) })
      } else {
        setLoop({ end: Math.max(orig.start + 0.25, snapBeat(b, free)) })
      }
    }, () => { if (!moved && loop && on) setLoop({ enabled: !loop.enabled }) })
  }

  // ── markers ──
  const markerDown = (e: React.PointerEvent, id: string, beat: number): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    const b0 = beatAt(e.clientX)
    const m = markers.find((x) => x.id === id)
    let moved = false
    trackPointer((ev) => {
      const b = beatAt(ev.clientX)
      if (!moved && Math.abs(b - b0) * beatWidth < 3) return
      moved = true
      const nb = Math.max(0, snapBeat(beat + b - b0, ev.altKey))
      updateMarker(id, m?.end !== undefined ? { beat: nb, end: nb + (m.end - m.beat) } : { beat: nb })
    }, () => { if (!moved) seek(beat) })
  }

  // click or drag in the bar numbers: the playhead follows the mouse; playback (if running) jumps there on release
  const scrub = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    const at = (ev: { clientX: number; altKey: boolean }): number => Math.max(0, snapBeat(beatAt(ev.clientX), ev.altKey))
    let last = at(e)
    const playing = useAudioStore.getState().isPlaying
    if (!playing) useAudioStore.setState({ currentBeat: last })
    trackPointer((ev) => {
      last = at(ev)
      if (!playing) useAudioStore.setState({ currentBeat: last })
    }, () => seek(last))
  }

  const editMarker = (e: React.MouseEvent, id: string): void => {
    e.preventDefault(); e.stopPropagation()
    const m = markers.find((x) => x.id === id)
    if (!m) return
    popover({
      x: e.clientX, y: e.clientY, title: m.end !== undefined ? 'Cycle marker' : 'Marker',
      fields: [{ key: 'name', label: 'Name', value: m.name }],
      onOk: (v) => updateMarker(id, { name: v.name.trim() || m.name }),
      danger: { label: 'Delete', run: () => removeMarker(id) }
    })
  }

  const editSignature = (e: React.MouseEvent): void => {
    e.preventDefault()
    openSignature(e, beatAt(e.clientX), popover)
  }

  let prevSig = ''
  return (
    <div ref={ref} data-zoom-axis="x" style={{ position: 'relative', flex: 1, height: '100%' }}>
      {/* markers */}
      <div title={tr('Double-click: add a marker. Drag a marker to move it, click it to jump there, right-click to rename or delete. Double-click a cycle marker to loop it.')}
        onDoubleClick={(e) => { if (e.target === e.currentTarget) addMarker(snapBeat(beatAt(e.clientX))) }}
        style={{ position: 'absolute', left: 0, right: 0, top: 0, height: MARKER_H, borderBottom: '1px solid var(--border)', background: 'var(--bg-primary)' }}>
        {markers.map((m) => (
          <div key={m.id} className="marker-label"
            onPointerDown={(e) => markerDown(e, m.id, m.beat)}
            onContextMenu={(e) => editMarker(e, m.id)}
            onDoubleClick={(e) => { e.stopPropagation(); if (m.end !== undefined) setLoop({ start: m.beat, end: m.end, enabled: true }); else editMarker(e, m.id) }}
            style={{
              position: 'absolute', left: m.beat * beatWidth, top: 1, height: MARKER_H - 3, cursor: 'grab',
              width: m.end !== undefined ? Math.max(8, (m.end - m.beat) * beatWidth) : undefined,
              background: m.end !== undefined ? 'rgba(234,179,8,0.25)' : 'transparent',
              borderLeft: '2px solid #eab308', borderRadius: 2, paddingLeft: 3,
              fontSize: 10, color: '#fde68a', whiteSpace: 'nowrap', overflow: 'hidden', userSelect: 'none'
            }}>{m.name}</div>
        ))}
      </div>
      {/* loop brace */}
      <div onPointerDown={loopDown}
        title={tr('Loop: drag here to set the loop range, drag the brace to move it, its edges to resize, click it to switch the loop on or off')}
        style={{ position: 'absolute', left: 0, right: 0, top: MARKER_H, height: LOOP_H, background: 'var(--ruler-surface)', cursor: 'pointer' }}>
        {loop && (
          <div style={{
            position: 'absolute', left: loop.start * beatWidth, width: Math.max(2, (loop.end - loop.start) * beatWidth), top: 2, height: LOOP_H - 4, borderRadius: 3,
            background: loop.enabled ? 'var(--accent)' : 'rgba(148,163,184,0.45)', boxShadow: loop.enabled ? '0 0 0 1px #fff4 inset' : 'none',
            pointerEvents: 'none'
          }} />
        )}
        {loop && (project.punchIn || project.punchOut) && (
          <>
            {project.punchIn && <div style={{ position: 'absolute', left: loop.start * beatWidth - 1, top: 0, width: 3, height: LOOP_H, background: 'var(--red)', pointerEvents: 'none' }} />}
            {project.punchOut && <div style={{ position: 'absolute', left: loop.end * beatWidth - 2, top: 0, width: 3, height: LOOP_H, background: 'var(--red)', pointerEvents: 'none' }} />}
          </>
        )}
      </div>
      {/* bar numbers */}
      <div onPointerDown={scrub} onContextMenu={editSignature}
        title={tr('Click or drag: move the playhead (Alt: off the grid). Right-click: change the time signature from this bar on. The small grey numbers are the time (minutes:seconds)')}
        style={{ position: 'absolute', left: 0, right: 0, top: MARKER_H + LOOP_H, height: NUM_H, cursor: 'text' }}>
        <TimeGrid measures={measures} length={totalBeats} beatWidth={beatWidth} variant="ruler" />
        {measures.map((b) => {
          const sig = `${b.num}/${b.den}`
          const show = sig !== prevSig
          prevSig = sig
          // zoomed far out, only every 2nd, 4th, 8th … bar gets its number, so the numbers do not run into each other
          const every = gridLineStride(b.length * beatWidth, 24)
          if (b.index % every !== 0 && !show) return null
          return (
            <div key={b.index} style={{ position: 'absolute', left: b.beat * beatWidth, top: 0, height: '100%', display: 'flex', alignItems: 'center', paddingLeft: 4, pointerEvents: 'none' }}>
              {b.index % every === 0 && <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{b.index + 1}</span>}
              {b.index % every === 0 && b.length * beatWidth * every >= RULER_TIME_MIN_PX && (
                <span style={{ fontSize: 9, color: 'var(--text-muted)', opacity: 0.7, marginLeft: 5 }}>{mmss(beatToSec(project, b.beat))}</span>
              )}
              {show && <span style={{ fontSize: 9, color: 'var(--accent-light)', marginLeft: 4 }}>{sig}</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function openSignature(e: { clientX: number; clientY: number }, beat: number, popover: (p: PopoverSpec) => void): void {
  const { project, updateProject } = useProjectStore.getState()
  const bar = barAt(project, beat)
  const existing = project.signatures?.some(s => s.bar === bar.index)
  const other = (): NonNullable<typeof project.signatures> =>
    (useProjectStore.getState().project.signatures ?? []).filter(s => s.bar !== bar.index)
  popover({
    x: e.clientX, y: e.clientY, title: trf('Time signature from bar {n}', { n: bar.index + 1 }),
    fields: [{ key: 'num', label: 'Beats per bar', value: String(bar.num), type: 'number' },
      { key: 'den', label: 'Note value', value: String(bar.den), options: ['1', '2', '4', '8', '16', '32'] }],
    onOk: v => {
      const num = Math.max(1, Math.min(32, Math.round(Number(v.num) || bar.num)))
      const den = Number(v.den) || bar.den
      if (bar.index === 0) updateProject({ timeSignature: [num, den] })
      else updateProject({ signatures: [...other(), { bar: bar.index, num, den }].sort((a, b) => a.bar - b.bar) })
    },
    danger: existing ? { label: 'Remove change', run: () => updateProject({ signatures: other() }) } : undefined
  })
}

export function SignatureLane({ beatWidth, totalBeats, popover }: {
  beatWidth: number
  totalBeats: number
  popover: (p: PopoverSpec) => void
}): React.ReactElement {
  const project = useProjectStore(s => s.project)
  const selection = useProjectStore(s => s.arrangementSelection)
  const [preview, setPreview] = useState<{ point: Bar; bar: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const beatAt = (x: number): number => Math.max(0, (x - (ref.current?.getBoundingClientRect().left ?? 0)) / beatWidth)
  const changes = new Set(project.signatures?.map(s => s.bar))
  const points = bars(project, totalBeats).filter(b => b.index === 0 || changes.has(b.index))
  const edit = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget) return
    e.preventDefault()
    const beat = Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / beatWidth)
    openSignature(e, beat, popover)
  }
  const drag = (e: React.PointerEvent, point: Bar): void => {
    if (e.button !== 0) return
    useProjectStore.getState().selectArrangement({ kind: 'signature', position: point.index }, null)
    const copy = e.altKey
    if (!copy && point.index === 0) return
    const x0 = e.clientX
    const offset = beatAt(x0) - point.beat
    let target: number | undefined
    trackPointer(ev => {
      if (Math.abs(ev.clientX - x0) < 3 && target === undefined) return
      const bar = barAt(project, Math.max(0, beatAt(ev.clientX) - offset)).index
      target = bar === 0 || changes.has(bar) ? undefined : bar
      setPreview(target === undefined ? null : { point, bar: target })
    }, () => {
      setPreview(null)
      if (target === undefined || useProjectStore.getState().project.id !== project.id) return
      markStep()
      placeTimelinePoint({ kind: 'signature', bar: point.index, num: point.num, den: point.den }, target, copy ? 'copy' : 'move')
    }, () => setPreview(null))
  }
  return <div ref={ref} className="signature-lane" data-zoom-axis="x" onDoubleClick={edit} onContextMenu={edit}
    title={tr('Double-click a bar to change its time signature')}
    onPointerDown={e => {
      if (e.button !== 0 || e.target !== e.currentTarget) return
      useProjectStore.getState().selectArrangement(null, null)
      seek(barAt(project, beatAt(e.clientX)).beat)
    }}>
    {points.map(b => <button key={b.index} style={{ left: b.beat * beatWidth }}
      type="button" aria-pressed={selection?.kind === 'signature' && selection.position === b.index}
      title={trf('Time signature from bar {n}', { n: b.index + 1 })}
      onPointerDown={e => drag(e, b)}
      onContextMenu={e => {
        e.preventDefault()
        useProjectStore.getState().selectArrangement({ kind: 'signature', position: b.index }, null)
        openSignature(e, b.beat, popover)
      }}
      onDoubleClick={e => openSignature(e, b.beat, popover)}
      onClick={e => {
        if (e.detail !== 0) return
        const rect = e.currentTarget.getBoundingClientRect()
        openSignature({ clientX: rect.left, clientY: rect.bottom }, b.beat, popover)
      }}>{b.num}/{b.den}</button>)}
    {preview && <span className="signature-point point-preview" aria-hidden="true" style={{ left: beatAtBar(project, preview.bar) * beatWidth }}>
      {preview.point.num}/{preview.point.den}
    </span>}
  </div>
}
