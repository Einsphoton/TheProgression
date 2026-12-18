import type { Clip, Note, Project } from '../types'
import { beatToSec, bpmAt, hasTempoChanges, secToBeat } from './timemap'
import { beatOfSrc, srcOfBeat } from './warp'

export function noteOverlapsClip(note: Note, duration: number): boolean {
  return note.startTime < duration && note.startTime + note.duration > 0
}

/** The audible part of a note, measured from the visible start of the clip. */
export function clipNoteTime(note: Note, duration: number): Pick<Note, 'startTime' | 'duration'> {
  const startTime = Math.max(0, note.startTime)
  return { startTime, duration: Math.max(0, Math.min(duration, note.startTime + note.duration) - startTime) }
}

export function visibleClipNotes(clip: Pick<Clip, 'notes' | 'duration'>): Note[] {
  return (clip.notes ?? []).filter(note => noteOverlapsClip(note, clip.duration)).map(note => {
    const time = clipNoteTime(note, clip.duration)
    return time.startTime === note.startTime && time.duration === note.duration ? note : { ...note, ...time }
  })
}

export function audioClipTempo(clip: Clip, project: Project): number {
  return bpmAt(project, clip.startTime + (clip.warpTempoOffset ?? 0))
}

/** Map timeline beats to file seconds at the same rate the audio engine plays this clip. */
export function audioClipMapping(clip: Clip, project: Project) {
  const tempo = audioClipTempo(clip, project)
  const secondsPerFileBeat = 60 / tempo
  const sourceSecondsPerBeat = 60 / (clip.warpBpm || tempo)
  const fileStart = beatOfSrc(clip.warpMarkers, clip.offset ?? 0, sourceSecondsPerBeat)
  const hasChanges = hasTempoChanges(project)
  const startSec = beatToSec(project, clip.startTime)
  const constantBeat = 60 / (project.bpm || 120)
  const fileBeatAt = (local: number): number => fileStart
    + (hasChanges ? beatToSec(project, clip.startTime + local) - startSec : local * constantBeat) / secondsPerFileBeat

  return {
    sourceSecondsPerBeat,
    fileBeatAt,
    sourceAt: (local: number): number => srcOfBeat(clip.warpMarkers, fileBeatAt(local), sourceSecondsPerBeat),
    localAt: (source: number): number => {
      const elapsed = (beatOfSrc(clip.warpMarkers, source, sourceSecondsPerBeat) - fileStart) * secondsPerFileBeat
      return hasChanges ? secToBeat(project, startSec + elapsed) - clip.startTime : elapsed / constantBeat
    }
  }
}

/** Crop a clip from the left, keeping the original end and the timing of its contents. */
export function trimClipStart(clip: Clip, startTime: number, project: Project, minimum: number): Partial<Clip> {
  const end = clip.startTime + clip.duration
  const latest = end - Math.min(minimum, clip.duration)
  let earliest = 0
  const mapping = clip.audioFile ? audioClipMapping(clip, project) : undefined
  if (mapping) earliest = Math.max(0, clip.startTime + mapping.localAt(0))
  const start = Math.max(earliest, Math.min(latest, startTime))
  const delta = start - clip.startTime
  const patch: Partial<Clip> = { startTime: start, duration: end - start }
  if (mapping && delta !== 0) {
    patch.offset = Math.max(0, mapping.sourceAt(delta))
    if (clip.warpBpm || clip.warpMarkers?.length) patch.warpTempoOffset = (clip.warpTempoOffset ?? 0) - delta
  }
  if (clip.notes) patch.notes = delta ? clip.notes.map(note => ({ ...note, startTime: note.startTime - delta })) : clip.notes
  // Pointer moves use the same original clip, including when the pointer returns to the exact starting position.
  return clip.audioFile ? { offset: clip.offset, warpTempoOffset: clip.warpTempoOffset, ...patch } : patch
}
