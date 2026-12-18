// Quantization. For MIDI: notes move toward the grid (strength 100 % = exactly on it). For audio there are no
// notes to move, so the clip itself is snapped (its start, by the same strength).
import { useProjectStore } from '../stores/project.store'
import { useUIStore } from '../stores/ui.store'
import { GRID_OPTIONS, gridOf } from './grid'
import type { Note } from '../types'
import { noteOverlapsClip } from '../audio/clipWindow'

export interface QuantizeOptions {
  grid: string          // id of a GRID_OPTIONS entry (never 'off')
  strength: number      // 0..1: how far toward the grid
  ends: boolean         // also quantize where notes end (they change length), otherwise only their starts
  swing: number         // 0..1: delays every second grid step (shuffle feel), 0 = straight
}

const KEY = 'ams-quantize'

export function loadOptions(): QuantizeOptions {
  const fallback: QuantizeOptions = { grid: '1/16', strength: 1, ends: false, swing: 0 }
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<QuantizeOptions> | null
    if (!v) return fallback
    const grid = GRID_OPTIONS.some((g) => g.id === v.grid && g.beats > 0) ? (v.grid as string) : fallback.grid
    return { grid, strength: clamp(v.strength ?? 1), ends: !!v.ends, swing: clamp(v.swing ?? 0) }
  } catch { return fallback }
}

export function saveOptions(o: QuantizeOptions): void {
  try { localStorage.setItem(KEY, JSON.stringify(o)) } catch { /* storage unavailable */ }
}

const clamp = (n: number): number => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0))

// the nearest grid line (with swing: odd lines are pushed later by up to a third of a step)
export function toGrid(beat: number, step: number, swing: number): number {
  const n = Math.round(beat / step)
  return n * step + (n % 2 !== 0 ? swing * step / 3 : 0)
}

/** Pure function: quantized copies of notes. `only` limits it to some notes (the selection). */
export function quantizeNotes(notes: Note[], o: QuantizeOptions, only?: Set<string>): Note[] {
  const step = gridOf(o.grid).beats
  if (!(step > 0)) return notes
  return notes.map((n) => {
    if (only && !only.has(n.id)) return n
    const start = n.startTime + (toGrid(n.startTime, step, o.swing) - n.startTime) * o.strength
    let duration = n.duration
    if (o.ends) {
      const end = n.startTime + n.duration
      const qEnd = end + (toGrid(end, step, o.swing) - end) * o.strength
      duration = Math.max(step / 4, qEnd - start)
    }
    return { ...n, startTime: Math.max(0, start), duration }
  })
}

export interface QuantizeResult { done: boolean; what: string }

/** Quantize the selected regions in a single undoable edit. In the Piano Roll, selected notes take priority. */
export function quantizeSelection(o: QuantizeOptions = loadOptions(), useSelectedNotes = false): QuantizeResult {
  const st = useProjectStore.getState()
  const noteIds = new Set(useSelectedNotes ? st.selectedNoteIds : [])
  const clipIds = new Set(st.selectedClipIds.length ? st.selectedClipIds : st.selectedClipId ? [st.selectedClipId] : [])
  const owner = st.project.tracks.find((t) => t.id === st.selectedTrackId)
  const pianoClip = owner?.clips.find((c) => !c.audioFile && c.id === st.selectedClipId)
    ?? owner?.clips.find((c) => !c.audioFile)
  if (pianoClip && (useSelectedNotes || !clipIds.size)) {
    clipIds.clear()
    clipIds.add(pianoClip.id)
  }
  const step = gridOf(o.grid).beats
  let regions = 0
  let count = 0
  let audio = 0
  const tracks = st.project.tracks.map((t) => {
    let changed = false
    const clips = t.clips.map((clip) => {
      if (!clipIds.has(clip.id)) return clip
      regions++
      if (clip.audioFile) {
        audio++
        const startTime = Math.max(0, clip.startTime + (toGrid(clip.startTime, step, 0) - clip.startTime) * o.strength)
        if (startTime === clip.startTime) return clip
        changed = true
        return { ...clip, startTime }
      }
      const before = clip.notes ?? []
      const selectedOnly = noteIds.size > 0 && clip.id === pianoClip?.id
      const ids = new Set(before.filter(n => n.startTime >= 0 && noteOverlapsClip(n, clip.duration)
        && (!selectedOnly || noteIds.has(n.id))).map(n => n.id))
      const notes = quantizeNotes(before, o, ids)
      count += ids.size
      if (!notes.some((n, i) => n.startTime !== before[i].startTime || n.duration !== before[i].duration)) return clip
      changed = true
      return { ...clip, notes }
    })
    return changed ? { ...t, clips } : t
  })
  if (!regions) return { done: false, what: 'Select a clip first.' }
  if (tracks.some((t, i) => t !== st.project.tracks[i])) st.updateProject({ tracks })
  if (audio && count) return { done: true, what: `${count} note(s) and ${audio} audio clip start(s) quantized.` }
  if (audio) return { done: true, what: 'Selected audio clip starts were snapped to the grid.' }
  return { done: !!count, what: count ? `${count} note(s) quantized to ${gridOf(o.grid).label}.` : 'The selected clips contain no notes.' }
}

// the dialog is opened from shortcuts too
export const QUANTIZE_DIALOG_EVENT = 'ams:quantize-dialog'
export const openQuantizeDialog = (useSelectedNotes: boolean): void => {
  window.dispatchEvent(new CustomEvent(QUANTIZE_DIALOG_EVENT, { detail: useSelectedNotes }))
}

// handy default: start from the grid currently shown, if it is a real one
export function defaultGridId(): string {
  const g = useUIStore.getState().grid
  return gridOf(g).beats > 0 ? g : loadOptions().grid
}
