import React, { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../../stores/project.store'
import { useUIStore } from '../../stores/ui.store'
import { bufferOf, onBuffersChanged } from '../../audio/engine'
import { minMax } from '../../audio/wave'
import { bars } from '../../audio/timemap'
import { audioClipMapping, visibleClipNotes } from '../../audio/clipWindow'
import type { Clip, Track } from '../../types'

// the notes of a MIDI clip on a small piano-roll grid, or the waveform of an audio clip, over the whole width
export function ClipPicture({ clip, track }: { clip: Clip; track: Track }): React.ReactElement {
  const ref = useRef<HTMLCanvasElement>(null)
  const project = useProjectStore((s) => s.project)
  const [version, bump] = useState(0)
  useEffect(() => onBuffersChanged(() => bump((n) => n + 1)), [])
  const [size, setSize] = useState({ w: 600, h: 120 })
  useEffect(() => {
    const el = ref.current?.parentElement
    if (!el) return undefined
    const ro = new ResizeObserver(() => setSize({ w: Math.max(50, el.clientWidth), h: Math.max(40, el.clientHeight) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const W = size.w, H = size.h
    cv.width = Math.floor(W * dpr); cv.height = Math.floor(H * dpr)
    const g = cv.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.fillStyle = '#0f1318'; g.fillRect(0, 0, W, H)
    const beats = Math.max(1e-6, clip.duration)
    // beat lines, stronger every bar
    for (const bar of bars(project, clip.startTime + beats)) {
      if (bar.beat + bar.length <= clip.startTime) continue
      for (let i = 0; i < bar.num; i++) {
        const x = (bar.beat + i * 4 / bar.den - clip.startTime) / beats * W
        g.fillStyle = i ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.14)'
        g.fillRect(Math.round(x), 0, 1, H)
      }
    }
    const notes = visibleClipNotes(clip)
    if (notes.length) {
      const lo = Math.min(...notes.map((n) => n.pitch)) - 2, hi = Math.max(...notes.map((n) => n.pitch)) + 2
      const rows = Math.max(12, hi - lo + 1), rh = H / rows
      for (let r = 0; r < rows; r++) { if ([1, 3, 6, 8, 10].includes((hi - r) % 12)) { g.fillStyle = 'rgba(255,255,255,0.025)'; g.fillRect(0, r * rh, W, rh) } }
      g.fillStyle = track.color
      for (const n of notes) {
        const x = (n.startTime / beats) * W, w = Math.max(2, (n.duration / beats) * W - 1)
        g.globalAlpha = 0.55 + 0.45 * Math.min(1, (n.velocity ?? 100) / 127)
        g.fillRect(x, (hi - n.pitch) * rh + 1, w, Math.max(2, rh - 2))
      }
      g.globalAlpha = 1
    } else if (clip.audioFile) {
      const buf = bufferOf(clip.audioFile)
      if (!buf) return
      const mid = H / 2, cols = Math.floor(W * dpr), gain = clip.gain ?? 1
      const { sourceAt } = audioClipMapping(clip, project)
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.fillStyle = track.color
      for (let x = 0; x < cols; x++) {
        const t0 = sourceAt((x / cols) * beats), t1 = sourceAt(((x + 1) / cols) * beats)
        const [l, h] = minMax(buf, t0, t1)
        const top = (mid - Math.min(1, h * gain) * mid * 0.95) * dpr, bot = (mid - Math.max(-1, l * gain) * mid * 0.95) * dpr
        g.fillRect(x, top, 1, Math.max(1, bot - top))
      }
      g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(0, Math.floor(mid * dpr), cols, 1)
    }
  }, [clip, track.color, size, project, version])
  return (
    <div style={{ height: 64, marginTop: 3, position: 'relative' }}>
      <canvas ref={ref} onDoubleClick={() => { if (clip.notes) useUIStore.getState().setActiveView('piano-roll') }}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
    </div>
  )
}
