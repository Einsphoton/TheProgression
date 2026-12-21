import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useProjectStore } from '../../stores/project.store'
import { useUIStore } from '../../stores/ui.store'
import { useAudioStore } from '../../stores/audio.store'
import { nanoid } from 'nanoid'
import { barAt, bars } from '../../audio/timemap'
import { clipNoteTime, noteOverlapsClip } from '../../audio/clipWindow'
import { pause, previewNote, seek } from '../../audio/engine'
import { connectMidiKeyboards, noteOff, noteOn, startMidiRecording } from '../../audio/midiRecord'
import type { Note } from '../../types'
import { gridLineStride, minLength, snapBeat, snapStep } from '../../edit/grid'
import { GridControls } from '../../edit/GridControls'
import { TimeGrid } from '../../edit/TimeGrid'
import { PinchAxisButton, useEditorZoom, ZoomSlider } from '../../edit/editorZoom'
import { anchoredScroll } from '../../edit/zoomGeometry'
import { pianoFocus, PIANO_SELECT_ALL } from '../timeline/studioOps'
import { useMidiHw } from '../../midi/hardware'
import { tr, trf } from '../../i18n/tr'
import { exportMidiClip, pickAndImport } from '../timeline/Timeline'

const KEYS_HEIGHT = 56
const PIANO_WIDTH = 56
const BEAT_WIDTH = 80
const TOTAL_PITCHES = 128
const EDGE = 6
const VEL_FULL = 96            // the velocity lane below the notes (smaller in the Studio's detail area)
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const BLACK_NOTES = [1, 3, 6, 8, 10]

const isBlack = (pitch: number): boolean => BLACK_NOTES.includes(pitch % 12)
export const noteName = (pitch: number): string => `${NOTE_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`

interface NoteDrag {
  noteId: string
  kind: 'move' | 'resize'
  startX: number
  startY: number
  orig: Note
  moved: boolean
  copy: boolean
  group?: Map<string, Note>     // several selected notes move together
}

/** compact: inside the Studio's detail area (smaller toolbar and velocity lane) */
export function PianoRoll({ compact = false }: { compact?: boolean } = {}): React.ReactElement {
  const VEL_HEIGHT = compact ? 58 : VEL_FULL
  const project = useProjectStore((s) => s.project)
  const selectedTrackId = useProjectStore((s) => s.selectedTrackId)
  const selectedClipId = useProjectStore((s) => s.selectedClipId)
  const { addNote, updateNote, removeNote, addClip, selectClip } = useProjectStore.getState()
  const tool = useUIStore((s) => s.pianoTool)
  const setTool = useUIStore((s) => s.setPianoTool)
  const octave = useMidiHw((s) => s.octave)
  const setOctave = useMidiHw((s) => s.setOctave)
  const zoom = useUIStore((s) => s.pianoZoom)
  const pitchZoom = useUIStore((s) => s.pianoPitchZoom)
  const pinchPitch = useUIStore(s => s.pianoPinchPitch)
  const noteHeight = 14 * pitchZoom
  const keyWidth = 16 * pitchZoom
  const beat = useAudioStore((s) => s.currentBeat)
  const recording = useAudioStore((s) => s.isRecording)
  const countingIn = useAudioStore((s) => s.countingIn)
  const [midiInputs, setMidiInputs] = useState(0)
  useEffect(() => { void connectMidiKeyboards().then(setMidiInputs) }, [])     // a MIDI keyboard plays right away
  const scrollRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const drag = useRef<NoteDrag | null>(null)
  const lastLength = useRef(0.5)
  // selected notes: one (click), several (Shift+click, a frame drawn with Select or Shift+drag, Ctrl+A).
  // Shared with the store so that Quantize acts on them.
  const noteIds = useProjectStore(s => s.selectedNoteIds)
  const sel = React.useMemo(() => new Set(noteIds), [noteIds])
  const selectMany = useProjectStore(s => s.selectNotes)
  const select = (id: string | null): void => selectMany(id ? [id] : [])
  const [frame, setFrame] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const [scrollX, setScrollX] = useState(0)
  const velDrag = useRef<{ ids: string[]; orig: Map<string, number>; startY: number; abs: boolean } | null>(null)
  // the view: keys on the left and time to the right (as before), or turned: the keyboard across the bottom and the
  // notes coming down onto it, time running upwards (owner, 25.11.2026). Remembered.
  const [turned, setTurned] = useState(() => { try { return localStorage.getItem('ams-piano-turned') === '1' } catch { return false } })
  const turn = (on: boolean): void => { setTurned(on); try { localStorage.setItem('ams-piano-turned', on ? '1' : '0') } catch { /* storage unavailable */ } }

  const track = project.tracks.find((t) => t.id === selectedTrackId && ['midi', 'instrument', 'vocal'].includes(t.type))
  const clip = track?.clips.find((c) => c.id === selectedClipId && !c.audioFile) ?? track?.clips.find((c) => !c.audioFile)
  const allNotes = clip?.notes
  const notes = React.useMemo(() => allNotes?.filter(note => noteOverlapsClip(note, clip?.duration ?? 0)) ?? [], [allNotes, clip?.duration])
  const beatWidth = BEAT_WIDTH * zoom
  const clipStart = clip?.startTime ?? 0
  const clipBeats = clip?.duration ?? 4
  const gridBeats = Math.max(16, Math.ceil(clipBeats) + 4)
  const pinchAxis = turned !== pinchPitch ? 'y' : 'x'
  const { zoomAt, bindZoomSurface } = useEditorZoom(scrollRef, {
    pinchAxis, left: turned ? 0 : PIANO_WIDTH, bottom: turned ? KEYS_HEIGHT : 0,
    change(axis, factor, anchor, scroll) {
      const ui = useUIStore.getState()
      const time = turned ? axis === 'y' : axis === 'x'
      const current = time ? ui.pianoZoom : ui.pianoPitchZoom
      const next = Math.min(time ? 4 : 2.5, Math.max(time ? 0.25 : 0.55, current * factor))
      if (next === current) return
      if (time) ui.setPianoZoom(next)
      else useUIStore.setState({ pianoPitchZoom: next })
      if (turned && time) {
        const available = Math.max(0, (scrollRef.current?.clientHeight ?? 0) - KEYS_HEIGHT)
        return anchoredScroll(scroll, anchor, current, next, {
          before: Math.max(0, available - gridBeats * BEAT_WIDTH * current),
          after: Math.max(0, available - gridBeats * BEAT_WIDTH * next)
        })
      }
      return anchoredScroll(scroll, anchor, current, next)
    }
  })

  const measures = React.useMemo(() => bars(project, clipStart + gridBeats)
    .filter(b => b.beat + b.length > clipStart), [project, clipStart, gridBeats])
  const playing = useAudioStore(s => s.isPlaying)
  const litKeys = new Set(playing && beat >= clipStart && beat < clipStart + clipBeats
    ? notes.filter(n => beat >= clipStart + n.startTime && beat < clipStart + n.startTime + n.duration).map(n => n.pitch) : [])
  // open around the middle of the keyboard (or the notes of the clip) instead of the very top
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollLeft = 0
    setScrollX(0)
    const pitches = notes.map((n) => n.pitch)
    const centre = pitches.length ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : 60
    if (turned) {
      el.scrollLeft = Math.max(0, (centre + 0.5) * keyWidth - el.clientWidth / 2)
      el.scrollTop = el.scrollHeight                      // the start of the clip is at the bottom, on the keys
    } else el.scrollTop = Math.max(0, (TOTAL_PITCHES - 1 - centre) * noteHeight - el.clientHeight / 2)
    // only when another clip or track is shown, or the view is turned
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip?.id, track?.id, turned])

  const snap = (b: number, free: boolean): number => snapBeat(b, free, 'floor')    // free = Alt held, or Snap is off

  // rectAtDown: where the grid was when the button went down (a click is placed there, even if the layout moved by the time it is released)
  const pointer = (e: { clientX: number; clientY: number }, rectAtDown?: { left: number; top: number }): { beat: number; pitch: number } => {
    const rect = rectAtDown ?? gridRef.current!.getBoundingClientRect()
    if (turned) return {
      beat: Math.max(0, gridBeats - (e.clientY - rect.top) / beatWidth),
      pitch: Math.max(0, Math.min(TOTAL_PITCHES - 1, Math.floor((e.clientX - rect.left) / keyWidth)))
    }
    return {
      beat: Math.max(0, (e.clientX - rect.left) / beatWidth),
      pitch: Math.max(0, Math.min(TOTAL_PITCHES - 1, TOTAL_PITCHES - 1 - Math.floor((e.clientY - rect.top) / noteHeight)))
    }
  }

  const ensureClip = useCallback((): { trackId: string; clipId: string } | null => {
    if (!track) return null
    if (clip) return { trackId: track.id, clipId: clip.id }
    const bar = barAt(project, 0)
    addClip(track.id, { startTime: 0, duration: bar.length * 2, notes: [], name: 'MIDI clip' })
    const t = useProjectStore.getState().project.tracks.find((x) => x.id === track.id)
    const created = t?.clips[t.clips.length - 1]
    if (!created) return null
    selectClip(created.id)
    return { trackId: track.id, clipId: created.id }
  }, [track, clip, project, addClip, selectClip])

  const onGridDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).dataset.bg) return
    // a frame: with the Select tool, or Shift+drag with any tool
    if (tool === 'select' || e.shiftKey) {
      const rect = gridRef.current!.getBoundingClientRect()
      const x = e.clientX - rect.left, y = e.clientY - rect.top
      frameRef.current = { x0: x, y0: y, x1: x, y1: y }
      setFrame(frameRef.current)
      if (!e.shiftKey) select(null)
      return
    }
    select(null)
    if (tool !== 'draw' || !track) return
    // Draw tool: a click places a note; dragging on empty space draws a frame that selects notes (crosshair)
    const rect = gridRef.current!.getBoundingClientRect()
    const x = e.clientX - rect.left, y = e.clientY - rect.top
    frameRef.current = { x0: x, y0: y, x1: x, y1: y }
    pendingNote.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey, rect: { left: rect.left, top: rect.top } }
  }

  // a note where the draw tool was clicked (without dragging)
  const drawNoteAt = (e: { clientX: number; clientY: number; altKey: boolean; rect?: { left: number; top: number } }): void => {
    if (!track) return
    const target = ensureClip()
    if (!target) return
    const p = pointer(e, e.rect)
    const start = snap(p.beat, e.altKey)
    const duration = Math.max(snapStep(), lastLength.current)
    const current = useProjectStore.getState().project.tracks.find(t => t.id === target.trackId)?.clips.find(c => c.id === target.clipId)
    if (current && start + duration > current.duration) useProjectStore.getState().updateClip(target.trackId, target.clipId, { duration: Math.ceil(start + duration) })
    addNote(target.trackId, target.clipId, { pitch: p.pitch, startTime: start, duration, velocity: 100 })
    void previewNote(p.pitch, 100, track)
    const added = useProjectStore.getState().project.tracks.find((t) => t.id === target.trackId)?.clips.find((c) => c.id === target.clipId)?.notes?.slice(-1)[0]
    if (added) select(added.id)
  }

  const onNoteDown = (e: React.PointerEvent, note: Note): void => {
    e.stopPropagation()
    if (e.button !== 0 || !track || !clip) return
    if (tool === 'erase') { removeNote(track.id, clip.id, note.id); selectMany(noteIds.filter(id => id !== note.id)); return }
    if (e.shiftKey || e.ctrlKey || e.metaKey) {                         // add to / take out of the selection
      const next = new Set(sel); if (next.has(note.id)) next.delete(note.id); else next.add(note.id)
      selectMany([...next]); return
    }
    const keepGroup = sel.has(note.id) && sel.size > 1
    if (!keepGroup) select(note.id)
    void previewNote(note.pitch, note.velocity, track)
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const nearEnd = !e.altKey && note.startTime + note.duration <= clip.duration
      && (turned ? e.clientY < rect.top + Math.min(EDGE, rect.height / 3) : e.clientX > rect.right - Math.min(EDGE, rect.width / 3))
    const group = keepGroup && !nearEnd ? new Map(notes.filter((n) => sel.has(n.id)).map((n) => [n.id, { ...n }])) : undefined
    drag.current = { noteId: note.id, kind: nearEnd ? 'resize' : 'move', startX: e.clientX, startY: e.clientY, orig: { ...note }, moved: false, copy: e.altKey, group }
  }

  useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      if (frameRef.current) {
        const rect = gridRef.current!.getBoundingClientRect()
        const f = { ...frameRef.current, x1: e.clientX - rect.left, y1: e.clientY - rect.top }
        frameRef.current = f
        const pn = pendingNote.current
        if (!pn || Math.abs(e.clientX - pn.clientX) + Math.abs(e.clientY - pn.clientY) > 5) { pendingNote.current = null; setFrame(f) }
        return
      }
      const v = velDrag.current
      if (v && track && clip) {
        // velocity: one note follows the mouse; several selected notes all move by the same amount
        const dv = Math.round(((v.startY - e.clientY) / (VEL_HEIGHT - 8)) * 127)
        useProjectStore.getState().updateClip(track.id, clip.id, { notes: (allNotes ?? []).map(n => {
          const orig = v.orig.get(n.id)
          return orig === undefined ? n : { ...n, velocity: Math.max(1, Math.min(127, orig + dv)) }
        }) })
        return
      }
      const d = drag.current
      if (!d || !track || !clip) return
      if (!d.moved && Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) < 3) return
      // Option held at mouse-down duplicates once. Holding it after starting a drag bypasses snap.
      if (d.copy && !d.moved) {
        const copies = [...(d.group?.values() ?? [d.orig])].map(n => ({ ...n, id: nanoid() }))
        useProjectStore.getState().updateClip(track.id, clip.id, { notes: [...(allNotes ?? []), ...copies] })
        selectMany(copies.map(n => n.id))
        if (d.group) d.group = new Map(copies.map(n => [n.id, n]))
        else d.noteId = copies[0].id
      }
      d.moved = true
      const dBeats = turned ? (d.startY - e.clientY) / beatWidth : (e.clientX - d.startX) / beatWidth
      const dPitchOf = (): number => (turned ? Math.round((e.clientX - d.startX) / keyWidth) : -Math.round((e.clientY - d.startY) / noteHeight))
      if (d.kind === 'resize') {
        const dur = Math.max(minLength(), snapBeat(d.orig.duration + dBeats, e.altKey))
        lastLength.current = dur
        updateNote(track.id, clip.id, d.noteId, { duration: dur })
      } else if (d.group) {
        // several notes: same shift in time and pitch for all of them
        const minStart = Math.min(...[...d.group.values()].map((n) => n.startTime))
        const shift = Math.max(-Math.max(0, minStart), dBeats ? snapBeat(d.orig.startTime + dBeats, e.altKey && !d.copy) - d.orig.startTime : 0)
        const dPitch = dPitchOf()
        const st = useProjectStore.getState()
        const current = st.project.tracks.find(t => t.id === track.id)?.clips.find(c => c.id === clip.id)
        if (current) st.updateClip(track.id, clip.id, { notes: current.notes?.map(note => {
          const n = d.group!.get(note.id)
          return n ? { ...note, startTime: n.startTime + shift, pitch: Math.max(0, Math.min(127, n.pitch + dPitch)) } : note
        }) })
      } else {
        const start = dBeats ? Math.max(Math.min(0, d.orig.startTime), snapBeat(d.orig.startTime + dBeats, e.altKey && !d.copy)) : d.orig.startTime
        const dPitch = dPitchOf()
        const pitch = Math.max(0, Math.min(127, d.orig.pitch + dPitch))
        if (pitch !== (drag.current as NoteDrag & { lastPitch?: number }).lastPitch) {
          (drag.current as NoteDrag & { lastPitch?: number }).lastPitch = pitch
          if (pitch !== d.orig.pitch) void previewNote(pitch, d.orig.velocity, track)
        }
        updateNote(track.id, clip.id, d.noteId, { startTime: start, pitch })
      }
    }
    const onUp = (e: PointerEvent): void => {
      const d = drag.current
      if (d?.moved && track && clip) {
        const now = useProjectStore.getState().project.tracks.find(t => t.id === track.id)?.clips.find(c => c.id === clip.id)
        const end = now?.notes?.reduce((v, n) => {
          const orig = d.group ? d.group.get(n.id) : n.id === d.noteId ? d.orig : undefined
          const end = n.startTime + n.duration
          return orig && (d.copy || end > orig.startTime + orig.duration) ? Math.max(v, end) : v
        }, 0) ?? 0
        if (now && end > now.duration) useProjectStore.getState().updateClip(track.id, clip.id, { duration: end })
      }
      drag.current = null
      velDrag.current = null
      const f = frameRef.current
      if (!f) return
      frameRef.current = null; setFrame(null)
      const pn = pendingNote.current
      pendingNote.current = null
      if (pn) { drawNoteAt(pn); return }                // a click with the draw tool: a note
      // notes inside the frame
      const [bx0, bx1, py0, py1] = turned
        ? [gridBeats - Math.max(f.y0, f.y1) / beatWidth, gridBeats - Math.min(f.y0, f.y1) / beatWidth, Math.floor(Math.min(f.x0, f.x1) / keyWidth), Math.floor(Math.max(f.x0, f.x1) / keyWidth)]
        : [Math.min(f.x0, f.x1) / beatWidth, Math.max(f.x0, f.x1) / beatWidth, TOTAL_PITCHES - 1 - Math.floor(Math.max(f.y0, f.y1) / noteHeight), TOTAL_PITCHES - 1 - Math.floor(Math.min(f.y0, f.y1) / noteHeight)]
      const inside = notes.filter((n) => n.startTime < bx1 && n.startTime + n.duration > bx0 && n.pitch >= py0 && n.pitch <= py1).map((n) => n.id)
      selectMany(e.shiftKey ? [...new Set([...sel, ...inside])] : inside)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, clip, beatWidth, updateNote, allNotes, notes, sel, turned, gridBeats, VEL_HEIGHT, keyWidth, noteHeight])

  // the frame while it is drawn (a ref too: the move handler must see it without waiting for a render)
  const frameRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const pendingNote = useRef<{ clientX: number; clientY: number; altKey: boolean; rect: { left: number; top: number } } | null>(null)

  // Ctrl+A selects all notes while the Piano Roll was clicked last
  useEffect(() => {
    const onAll = (): void => selectMany(notes.map((n) => n.id))
    const onDown = (e: PointerEvent): void => {
      pianoFocus.active = !!rootRef.current?.closest('.piano-pane')?.contains(e.target as Node)
    }
    window.addEventListener(PIANO_SELECT_ALL, onAll)
    window.addEventListener('pointerdown', onDown, true)
    return () => { window.removeEventListener(PIANO_SELECT_ALL, onAll); window.removeEventListener('pointerdown', onDown, true) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes])

  // the shortcut handler asks whether notes are selected: Delete then removes the notes, never the clip or the track
  useEffect(() => { pianoFocus.selected = sel.size > 0; return () => { pianoFocus.selected = false } }, [sel])

  const visible = useUIStore(s => s.activeView === 'piano-roll')
  useEffect(() => {
    const el = scrollRef.current
    const pos = (beat - clipStart) * beatWidth
    if (!el || !playing || !visible || turned || pos < 0 || pos > clipBeats * beatWidth || drag.current) return
    if (pos < el.scrollLeft || pos > el.scrollLeft + el.clientWidth - PIANO_WIDTH - 24) el.scrollLeft = Math.max(0, pos - 48)
  }, [playing, beat, visible, turned, clipStart, clipBeats, beatWidth])
  useLayoutEffect(() => {
    if (!visible) pianoFocus.active = false
    return () => { pianoFocus.active = false }
  }, [visible])
  useLayoutEffect(() => {
    const current = useProjectStore.getState().selectedNoteIds
    if (current.length) selectMany(current.filter(id => notes.some(n => n.id === id)))
    drag.current = null; frameRef.current = null; pendingNote.current = null; velDrag.current = null
    setFrame(null)
    // Only reset on region change, not every note drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip?.id, track?.id])
  useEffect(() => () => selectMany([]), [selectMany])

  if (!track) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-muted)', fontSize: 13 }}>
        {tr('Select a MIDI track to edit its notes here.')} <button style={{ marginLeft: 12 }} className="btn btn-primary" onClick={() => useUIStore.setState({ newTrackOpen: 'midi' })}>+ {tr('Software Instrument')}</button>
      </div>
    )
  }

  const playheadX = (beat - clipStart) * beatWidth
  const gridWidth = gridBeats * beatWidth

  return (
    <div ref={rootRef} style={{ display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--bg-primary)', userSelect: 'none' }}>
      <div className={compact ? "piano-tools compact" : "piano-tools"} style={{ minHeight: 36, flexWrap: 'wrap', rowGap: 4, display: 'flex', alignItems: 'center', padding: '4px 8px', gap: 6, borderBottom: '1px solid var(--border)', background: 'var(--bg-secondary)', flexShrink: 0 }}>
        {(['draw', 'select', 'erase'] as const).map((t) => (
          <button key={t} onClick={() => setTool(t)}
            style={{ padding: '3px 10px', borderRadius: 4, border: '1px solid var(--border)', background: tool === t ? 'var(--accent)' : 'var(--bg-primary)', color: tool === t ? 'white' : 'var(--text-secondary)', cursor: 'pointer', fontSize: 11 }}>
            {tr(t === 'draw' ? 'Draw' : t === 'select' ? 'Select' : 'Erase')}
          </button>
        ))}
        <GridControls piano compact={compact} />
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }} title={tr('Keyboard octave: shifts the notes of your MIDI keyboard up or down, for small keyboards')}>
          <button className="btn btn-ghost" style={{ fontSize: 11, padding: '2px 6px' }} onClick={() => setOctave(octave - 1)}>◀</button>
          <span style={{ fontSize: 11, color: octave ? 'var(--accent-light)' : 'var(--text-secondary)', minWidth: 42, textAlign: 'center' }}>{tr('Oct')} {octave > 0 ? `+${octave}` : octave}</span>
          <button className="btn btn-ghost" style={{ fontSize: 11, padding: '2px 6px' }} onClick={() => setOctave(octave + 1)}>▶</button>
        </span>
        <button title={tr('Record MIDI (Ctrl+R): the song plays, and what you play on the keyboard on the left or on a MIDI keyboard becomes notes. Press again (or Space) to stop.')}
          onClick={() => { if (recording) pause(); else void startMidiRecording().then(problem => { if (problem) window.alert(tr(problem)) }) }}
          style={{ padding: '3px 10px', borderRadius: 4, border: `1px solid ${recording ? 'var(--red)' : 'var(--border)'}`, background: recording ? 'var(--red)' : 'var(--bg-primary)', color: recording ? 'white' : 'var(--red)', cursor: 'pointer', fontSize: 11, fontWeight: 700 }}>
          ● {countingIn ? tr('Counting in…') : recording ? tr('Recording…') : tr('Rec')}
        </button>
        {!compact && <><button title={tr('Save this clip as a MIDI file (.mid) for other programs')} disabled={!clip}
          onClick={() => { if (clip) void exportMidiClip(track.id, clip.id) }}
          style={{ padding: '3px 10px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg-primary)', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 11, whiteSpace: 'nowrap' }}>
          {tr('Export .mid')}
        </button>
        <button title={tr('Open a MIDI file (.mid): its tracks become MIDI tracks in the Studio')}
          onClick={() => { void pickAndImport({ startBeat: 0 }) }}
          style={{ padding: '3px 10px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg-primary)', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 11, whiteSpace: 'nowrap' }}>
          {tr('Import .mid…')}
        </button></>}
        {midiInputs > 0 && <span style={{ fontSize: 10, color: 'var(--green)' }} title={tr('MIDI keyboards found')}>🎹 {midiInputs}</span>}
        {!compact && <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 8 }}>
          {clip ? `${track.name} · ${clip.name ?? 'clip'} · ${notes.length} notes${sel.size > 1 ? ` · ${sel.size} selected` : ''}` : tr('No clip yet: click in the grid to create one')}
        </span>}
        {clip && (() => {
          const chosen = notes.filter((n) => sel.has(n.id))
          const none = !chosen.length
          const vel = none ? 100 : Math.round(chosen.reduce((a, n) => a + n.velocity, 0) / chosen.length)
          const len = !none && chosen.every((n) => n.duration === chosen[0].duration) ? String(chosen[0].duration) : ''
          const setAll = (patch: Partial<Note>): void => {
            const ids = new Set(chosen.map(n => n.id))
            const edited = (allNotes ?? []).map(n => ids.has(n.id) ? { ...n, ...patch } : n)
            const duration = patch.duration === undefined ? clip.duration
              : Math.max(clip.duration, ...chosen.map(n => n.startTime + patch.duration!))
            useProjectStore.getState().updateClip(track.id, clip.id, { notes: edited, duration })
          }
          return (
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-secondary)', marginLeft: 8 }}>
              <label title={tr('Velocity (how hard the note is played) of the selected notes, 1 to 127')} style={{ opacity: none ? 0.5 : 1, display: 'flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}>{tr('Velocity')}{' '}
                <input key={`v${[...sel].join()}${vel}`} type="number" min={1} max={127} defaultValue={none ? '' : vel} disabled={none} placeholder="–" style={{ width: 58 }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                  onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 1 && v <= 127) setAll({ velocity: v }) }} /></label>
              <label title={tr('Length of the selected notes in beats (1 = a quarter note)')} style={{ opacity: none ? 0.5 : 1, display: 'flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}>{tr('Length')}{' '}
                <select disabled={none} value={['0.125', '0.25', '0.5', '1', '2', '4'].includes(len) ? len : ''} onChange={(e) => { if (e.target.value) setAll({ duration: Number(e.target.value) }) }} style={{ fontSize: 11 }}>
                  <option value="">{len ? trf('{n} beats', { n: Number(len).toFixed(2) }) : '–'}</option>
                  <option value="0.125">1/32</option><option value="0.25">1/16</option><option value="0.5">1/8</option>
                  <option value="1">1/4</option><option value="2">1/2</option><option value="4">1/1</option>
                </select></label>
            </span>
          )
        })()}
        <div style={{ flex: 1 }} />
        <span style={{ display: 'inline-flex', border: '1px solid var(--border)', borderRadius: 5, overflow: 'hidden' }} title={tr('View: keys on the left (time to the right) or the keyboard across the bottom (the notes come down onto the keys)')}>
          {([false, true] as const).map((t) => (
            <button key={String(t)} onClick={() => turn(t)}
              style={{ padding: '3px 8px', border: 'none', background: turned === t ? 'var(--accent)' : 'var(--bg-primary)', color: turned === t ? 'white' : 'var(--text-secondary)', cursor: 'pointer', fontSize: 11, whiteSpace: 'nowrap' }}>
              {tr(t ? 'Keys below' : 'Keys left')}
            </button>
          ))}
        </span>
        <ZoomSlider axis="x" label="Piano Roll horizontal zoom" value={turned ? pitchZoom : zoom}
          min={turned ? 0.55 : 0.25} max={turned ? 2.5 : 4} set={value => zoomAt('x', value / (turned ? pitchZoom : zoom))} />
        <ZoomSlider axis="y" label="Piano Roll vertical zoom" value={turned ? zoom : pitchZoom}
          min={turned ? 0.25 : 0.55} max={turned ? 4 : 2.5} set={value => zoomAt('y', value / (turned ? zoom : pitchZoom))} />
        <PinchAxisButton axis={pinchAxis} onClick={() => useUIStore.setState({ pianoPinchPitch: !pinchPitch })} />
      </div>

      <div className="piano-zoom-surface" ref={bindZoomSurface}>
      {turned ? (
        // turned: one column per note, the keyboard across the bottom, time running upwards (the notes come down onto the keys)
        <div className="editor-scroll piano-scroll" ref={scrollRef} style={{ flex: 1, overflow: 'auto', position: 'relative' }}>
          <div className="piano-turned-content" style={{ width: TOTAL_PITCHES * keyWidth }}>
            <div ref={gridRef} onPointerDown={onGridDown}
              style={{ height: gridBeats * beatWidth, flexShrink: 0, position: 'relative', cursor: tool === 'draw' ? 'crosshair' : 'default', touchAction: 'none' }}>
              {Array.from({ length: TOTAL_PITCHES }, (_, pitch) => (
                <div key={pitch} data-bg="1" style={{
                  position: 'absolute', left: pitch * keyWidth, top: 0, bottom: 0, width: keyWidth, boxSizing: 'border-box',
                  background: isBlack(pitch) ? 'rgba(0,0,0,0.3)' : pitch % 12 === 0 ? 'rgba(255,255,255,0.03)' : 'transparent',
                  borderRight: '1px solid rgba(255,255,255,0.05)'
                }} />
              ))}
              <TimeGrid measures={measures} startBeat={clipStart} length={gridBeats} beatWidth={beatWidth} turned />
              {clip && (
                <div style={{ position: 'absolute', top: (gridBeats - clipBeats) * beatWidth, left: 0, right: 0, height: 2, background: 'color-mix(in srgb, var(--accent) 60%, transparent)', pointerEvents: 'none' }} title={tr('End of the clip')} />
              )}
              {notes.map((note) => {
                const time = clipNoteTime(note, clipBeats)
                return (
                <div key={note.id} onPointerDown={(e) => onNoteDown(e, note)} title={noteName(note.pitch)}
                  style={{
                    position: 'absolute', left: note.pitch * keyWidth + 1, top: (gridBeats - time.startTime - time.duration) * beatWidth,
                    width: keyWidth - 2, height: time.duration * beatWidth, boxSizing: 'border-box',
                    background: `${track.color}${sel.has(note.id) ? 'ff' : 'cc'}`,
                    border: `1px solid ${sel.has(note.id) ? '#fff' : track.color}`, borderRadius: 3,
                    cursor: tool === 'erase' ? 'not-allowed' : 'grab', overflow: 'hidden', opacity: sel.has(note.id) ? 1 : 0.52 + (note.velocity / 127) * 0.48
                  }}>
                  {note.startTime + note.duration <= clipBeats && <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: EDGE, cursor: 'ns-resize' }} />}
                </div>
                )
              })}
              {frame && (
                <div style={{ position: 'absolute', left: Math.min(frame.x0, frame.x1), top: Math.min(frame.y0, frame.y1), width: Math.abs(frame.x1 - frame.x0), height: Math.abs(frame.y1 - frame.y0),
                  border: '1px solid var(--accent-light)', background: 'color-mix(in srgb, var(--accent) 15%, transparent)', pointerEvents: 'none', zIndex: 4 }} />
              )}
              {clip && playheadX >= 0 && playheadX <= gridWidth && (
                <div style={{ position: 'absolute', top: (gridBeats - (beat - clipStart)) * beatWidth, left: 0, right: 0, height: 2, background: '#e7edf5', pointerEvents: 'none', zIndex: 2 }} />
              )}
            </div>
            {/* the keyboard: stays at the bottom while the notes scroll */}
            <div data-zoom-axis="x" style={{ position: 'sticky', bottom: 0, height: KEYS_HEIGHT, flexShrink: 0, zIndex: 3, display: 'flex', borderTop: '2px solid var(--border-mid)', background: '#111' }}>
              {Array.from({ length: TOTAL_PITCHES }, (_, pitch) => {
                const black = isBlack(pitch)
                const lit = litKeys.has(pitch)
                return (
                  <div key={pitch}
                    onPointerDown={(e) => { if (e.button !== 0) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); noteOn(pitch, 100, e.timeStamp) }}
                    onPointerUp={e => noteOff(pitch, e.timeStamp)} onPointerCancel={e => noteOff(pitch, e.timeStamp)}
                    title={`${noteName(pitch)} · ${tr('Play this note. While recording (● or Ctrl+R), what you play here becomes notes in the clip.')}`}
                    style={{ width: keyWidth, flexShrink: 0, boxSizing: 'border-box', cursor: 'pointer', position: 'relative', borderRight: '1px solid #444',
                      background: black ? 'linear-gradient(#f4f4f4 0 0) bottom / 100% 40% no-repeat, #1b1b1b' : '#f4f4f4' }}>
                    {lit && <div style={{ position: 'absolute', inset: 0, background: track.color, opacity: 0.85 }} />}
                    {pitch % 12 === 0 && <span style={{ position: 'absolute', bottom: 2, left: 0, right: 0, textAlign: 'center', fontSize: 8, color: '#555' }}>{noteName(pitch)}</span>}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      ) : (
      <>
      <div className="piano-ruler" data-zoom-axis="x" style={{ marginLeft: PIANO_WIDTH }} onPointerDown={e => {
        if (e.button !== 0) return
        const local = (e.clientX - e.currentTarget.getBoundingClientRect().left + scrollX) / beatWidth
        seek(clipStart + Math.min(gridBeats, Math.max(0, snapBeat(local, e.altKey))))
      }}>
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: -scrollX, width: gridWidth }}>
          <TimeGrid measures={measures} startBeat={clipStart} length={gridBeats} beatWidth={beatWidth} variant="ruler" />
          {measures.map(b => b.index % gridLineStride(b.length * beatWidth, 24) === 0 &&
            <span key={b.index} style={{ left: (b.beat - clipStart) * beatWidth }}>{b.index + 1}</span>)}
        </div>
        <i style={{ left: playheadX - scrollX }} />
      </div>
      <div className="editor-scroll piano-scroll" ref={scrollRef} onScroll={e => setScrollX(e.currentTarget.scrollLeft)} style={{ flex: 1, overflow: 'auto', position: 'relative' }}>
        <div style={{ display: 'flex', width: PIANO_WIDTH + gridWidth, height: TOTAL_PITCHES * noteHeight, position: 'relative' }}>
          <div data-zoom-axis="y" style={{ width: PIANO_WIDTH, flexShrink: 0, position: 'sticky', left: 0, zIndex: 3, borderRight: '1px solid var(--border)' }}>
            {Array.from({ length: TOTAL_PITCHES }, (_, i) => {
              const pitch = TOTAL_PITCHES - 1 - i
              const black = isBlack(pitch)
              return (
                <div key={pitch}
                  onPointerDown={(e) => { if (e.button !== 0) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); noteOn(pitch, 100, e.timeStamp) }}
                  onPointerUp={e => noteOff(pitch, e.timeStamp)} onPointerCancel={e => noteOff(pitch, e.timeStamp)}
                  title={tr('Play this note. While recording (● or Ctrl+R), what you play here becomes notes in the clip.')} 
                  className={`piano-key${black ? ' black' : ''}${litKeys.has(pitch) ? ' lit' : ''}`} style={{ height: noteHeight }}>
                  {pitch % 12 === 0 && <span style={{ fontSize: 9, color: black ? '#888' : '#555' }}>{noteName(pitch)}</span>}
                </div>
              )
            })}
          </div>

          <div ref={gridRef} onPointerDown={onGridDown}
            style={{ width: gridWidth, position: 'relative', cursor: tool === 'draw' ? 'crosshair' : 'default', touchAction: 'none' }}>
            {Array.from({ length: TOTAL_PITCHES }, (_, i) => {
              const pitch = TOTAL_PITCHES - 1 - i
              return (
                <div key={i} data-bg="1" style={{
                  position: 'absolute', top: i * noteHeight, left: 0, right: 0, height: noteHeight, boxSizing: 'border-box',
                  background: isBlack(pitch) ? 'rgba(0,0,0,0.3)' : pitch % 12 === 0 ? 'rgba(255,255,255,0.03)' : 'transparent',
                  borderBottom: '1px solid rgba(255,255,255,0.05)'
                }} />
              )
            })}
            <TimeGrid measures={measures} startBeat={clipStart} length={gridBeats} beatWidth={beatWidth} />
            {clip && (
              <div style={{ position: 'absolute', left: clipBeats * beatWidth, top: 0, bottom: 0, width: 2, background: 'color-mix(in srgb, var(--accent) 60%, transparent)', pointerEvents: 'none' }} title={tr('End of the clip')} />
            )}

            {notes.map((note) => {
              const time = clipNoteTime(note, clipBeats)
              return (
              <div key={note.id} className="midi-note" title={`${noteName(note.pitch)} · ${tr('Velocity')} ${note.velocity}`} onPointerDown={(e) => onNoteDown(e, note)}
                style={{
                  position: 'absolute', left: time.startTime * beatWidth, top: (TOTAL_PITCHES - 1 - note.pitch) * noteHeight + 1,
                  width: time.duration * beatWidth, height: noteHeight - 2, boxSizing: 'border-box',
                  background: `${track.color}${sel.has(note.id) ? 'ff' : 'cc'}`,
                  border: `1px solid ${sel.has(note.id) ? '#fff' : track.color}`, borderRadius: 2,
                  cursor: tool === 'erase' ? 'not-allowed' : 'grab', display: 'flex', alignItems: 'center', paddingLeft: 3, overflow: 'hidden', opacity: sel.has(note.id) ? 1 : 0.52 + (note.velocity / 127) * 0.48
                }}>
                {(note.lyric || time.duration * beatWidth >= 32) && <span>{note.lyric || noteName(note.pitch)}</span>}
                {note.startTime + note.duration <= clipBeats && <div style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: EDGE, cursor: 'ew-resize' }} />}
              </div>
              )
            })}

            {frame && (
              <div style={{ position: 'absolute', left: Math.min(frame.x0, frame.x1), top: Math.min(frame.y0, frame.y1), width: Math.abs(frame.x1 - frame.x0), height: Math.abs(frame.y1 - frame.y0),
                border: '1px solid var(--accent-light)', background: 'color-mix(in srgb, var(--accent) 15%, transparent)', pointerEvents: 'none', zIndex: 4 }} />
            )}
            {clip && playheadX >= 0 && playheadX <= gridWidth && (
              <div style={{ position: 'absolute', left: playheadX, top: 0, bottom: 0, width: 2, background: '#e7edf5', pointerEvents: 'none', zIndex: 2 }} />
            )}
          </div>
        </div>
      </div>

      </>
      )}

      {/* velocity lane: one bar per note, drag a bar up or down (selected notes move together) */}
      {clip && !turned && (
        <div data-zoom-axis="x" style={{ height: VEL_HEIGHT, flexShrink: 0, display: 'flex', borderTop: '1px solid var(--border)', background: 'var(--bg-secondary)', overflow: 'hidden' }}>
          <div style={{ width: PIANO_WIDTH, flexShrink: 0, fontSize: 10, fontWeight: 600, color: 'var(--text-secondary)', padding: '4px 3px', boxSizing: 'border-box', borderRight: '1px solid var(--border)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', wordBreak: 'break-word', lineHeight: 1.15 }}>
            <span>{tr('Velocity')}</span>
            <span style={{ fontSize: 9, fontWeight: 400, color: 'var(--text-muted)' }}>127 · 1</span>
          </div>
          <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
            <div style={{ position: 'absolute', left: -scrollX, top: 0, width: gridWidth, height: '100%' }}>
              {[32, 64, 96].map((v) => <div key={v} style={{ position: 'absolute', left: 0, right: 0, bottom: 4 + (v / 127) * (VEL_HEIGHT - 8), height: 1, background: 'rgba(255,255,255,0.05)' }} />)}
              {notes.map((n) => {
                const h = (n.velocity / 127) * (VEL_HEIGHT - 8)
                const on = sel.has(n.id)
                return (
                  <div key={n.id} title={trf('Velocity {v}', { v: n.velocity })}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return
                      e.stopPropagation()
                      const ids = on && sel.size > 1 ? [...sel] : [n.id]
                      if (!on) select(n.id)
                      velDrag.current = { ids, orig: new Map(notes.filter((x) => ids.includes(x.id)).map((x) => [x.id, x.velocity])), startY: e.clientY, abs: false }
                    }}
                    style={{ position: 'absolute', left: Math.max(0, n.startTime) * beatWidth - 3, bottom: 4, width: 9, height: Math.max(h, 3) + 4, cursor: 'ns-resize', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div style={{ width: 9, height: 4, borderRadius: 2, background: on ? '#fff' : track.color, flexShrink: 0 }} />
                    <div style={{ width: 2, flex: 1, background: on ? '#fff' : track.color, opacity: 0.8 }} />
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  )
}
