// MIDI recording: notes played on the Piano Roll's keyboard (mouse) or on a MIDI keyboard (Web MIDI) become note boxes
// on the selected MIDI track while the song plays, at the beat they were played and as long as the key was held.
import { useProjectStore } from '../stores/project.store'
import { useAudioStore } from '../stores/audio.store'
import { useUIStore } from '../stores/ui.store'
import { isPlaying, midiRecordBeat, onTransportStop, pause, play, previewNote, releaseNote, setRecordingClip, startRecording } from './engine'
import { barAt, countInBars } from './timemap'
import type { Track } from '../types'
import { pianoFocus } from '../components/timeline/studioOps'
import { armedTrack, canRecordAudio } from './recInput'

const NOTE_TRACKS: Track['type'][] = ['midi', 'instrument', 'vocal']

let rec: { projectId: string; trackId: string; clipId?: string; startBeat: number; held: Map<number, { beat: number; velocity: number }> } | null = null

export const isMidiRecording = (): boolean => rec !== null

function noteTrack(): Track | undefined {
  const st = useProjectStore.getState()
  // an armed MIDI track (red button) first, then the selected one
  const armed = armedTrack(st.project)
  if (armed && NOTE_TRACKS.includes(armed.type)) return armed
  return st.project.tracks.find((t) => t.id === st.selectedTrackId && NOTE_TRACKS.includes(t.type))
}

/** Record: MIDI when a MIDI track or a MIDI clip is selected, the Piano Roll is open or was clicked last;
 *  audio (microphone) otherwise. */
export async function startAnyRecording(): Promise<string | null> {
  const st = useProjectStore.getState()
  // an armed track decides: audio (microphone) or MIDI
  const armed = armedTrack(st.project)
  if (armed && canRecordAudio(armed) && armed.type !== 'vocal') return startRecording()
  if (armed && NOTE_TRACKS.includes(armed.type) && armed.type !== 'vocal') return startMidiRecording()
  const midiClip = st.project.tracks.some((t) => NOTE_TRACKS.includes(t.type) && t.clips.some((c) => c.id === st.selectedClipId && !c.audioFile))
  if (noteTrack() || midiClip || pianoFocus.active || useUIStore.getState().activeView === 'piano-roll') return startMidiRecording()
  return startRecording()
}

export async function startMidiRecording(): Promise<string | null> {
  if (rec) return null
  const st = useProjectStore.getState()
  let track = noteTrack()
  if (!track) {
    st.addTrack('midi')
    track = useProjectStore.getState().project.tracks.at(-1)!
    useProjectStore.getState().selectTrack(track.id)
  }
  const at = midiRecordBeat() ?? useAudioStore.getState().currentBeat
  const sel = track.clips.find((c) => c.id === st.selectedClipId && !c.audioFile && at >= c.startTime && at < c.startTime + c.duration)
  const session = { projectId: st.project.id, trackId: track.id, clipId: sel?.id, startBeat: at, held: new Map() }
  setRecordingClip(sel?.id ?? null)
  useProjectStore.getState().selectTrack(track.id)
  rec = session
  useAudioStore.setState({ isRecording: true })
  void connectMidiKeyboards()
  try {
    if (!isPlaying()) await play(countInBars(st.project.countIn))
  } catch {
    if (rec === session) pause()
    return 'Could not start MIDI recording.'
  }
  return null
}

export function stopMidiRecording(): void {
  if (!rec) return
  for (const pitch of [...rec.held.keys()]) noteOff(pitch)
  rec = null
  setRecordingClip(null)
  useAudioStore.setState({ isRecording: false })
}

onTransportStop(stopMidiRecording)

/** A key goes down (Piano Roll keyboard, MIDI keyboard): it sounds, and while recording it starts a note. */
export function noteOn(pitch: number, velocity = 100, eventTime?: number): void {
  const st = useProjectStore.getState()
  const session = rec
  const track = session ? st.project.tracks.find((t) => t.id === session.trackId) : noteTrack()
  const beat = track && session && st.project.id === session.projectId ? midiRecordBeat(eventTime) : null
  void previewNote(pitch, velocity, track, !!track?.instrument?.vst)
  if (!track || !session || beat === null) return
  if (!session.clipId) {
    const bar = barAt(st.project, Math.min(session.startBeat, beat))
    st.addClip(track.id, { startTime: bar.beat, duration: bar.length, notes: [], name: 'Recorded MIDI' })
    session.clipId = useProjectStore.getState().project.tracks.find(t => t.id === track.id)?.clips.at(-1)?.id
    setRecordingClip(session.clipId ?? null)
    st.selectTrack(track.id)
    st.selectClip(session.clipId ?? null)
  }
  session.held.set(pitch, { beat, velocity })
}

/** The key comes up: while recording, the note is written into the clip (which grows bar by bar if needed). */
export function noteOff(pitch: number, eventTime?: number): void {
  const st0 = useProjectStore.getState()
  const endBeat = rec?.held.has(pitch) ? midiRecordBeat(eventTime) : null
  releaseNote(pitch, rec ? st0.project.tracks.find((t) => t.id === rec!.trackId) : noteTrack())
  if (!rec?.clipId || st0.project.id !== rec.projectId) return
  const h = rec.held.get(pitch)
  if (!h) return
  rec.held.delete(pitch)
  const st = useProjectStore.getState()
  const clip = st.project.tracks.find((t) => t.id === rec!.trackId)?.clips.find((c) => c.id === rec!.clipId)
  if (!clip) return
  const end = endBeat ?? h.beat + 0.25
  const startTime = Math.max(0, h.beat - clip.startTime)
  const duration = Math.max(0.0625, end - h.beat)
  st.addNote(rec.trackId, rec.clipId, { pitch, startTime, duration, velocity: h.velocity })
  if (startTime + duration > clip.duration) {
    const bar = barAt(st.project, clip.startTime + startTime + duration - 1e-6)
    st.updateClip(rec.trackId, rec.clipId, { duration: bar.beat + bar.length - clip.startTime })
  }
}

// ── MIDI keyboards: see midi/hardware.ts (Settings → MIDI) ──────────────────────

export async function connectMidiKeyboards(): Promise<number> {
  const { startMidiHardware } = await import('../midi/hardware')
  return startMidiHardware()
}
