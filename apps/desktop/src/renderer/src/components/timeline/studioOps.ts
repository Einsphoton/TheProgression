// Studio commands that menus, buttons and keyboard shortcuts share (Ableton / Cubase functions).
import { useUIStore } from '../../stores/ui.store'
import { nanoid } from 'nanoid'
import { useProjectStore } from '../../stores/project.store'
import { useAudioStore } from '../../stores/audio.store'
import { bufferOf, putBuffer, renderClips, seek } from '../../audio/engine'
import { barAt } from '../../audio/timemap'
import { beatOfSrc } from '../../audio/warp'
import { audioClipMapping, trimClipStart, visibleClipNotes } from '../../audio/clipWindow'
import { encodeWav } from '../../audio/wav'
import { api } from '../../lib/api'
import type { ArrangementRegion, AutoParam, Clip, InsertFx, Note, Project, Track } from '../../types'
import { deleteArrangementSelection, placeTimelinePoint, regionRef, selectedArrangementRegions, selectedTimelinePoint, writeArrangementRegions, type RegionPlacement, type TimelinePoint } from './arrangementOps'
import { toggleAutomationLanes } from './studioLayout'

// ── clip <-> file positions (sync and warp markers included) ───────────────────

// how many beats of the file are left after `offset` (the longest the clip can be)
export function beatsLeft(clip: Clip, p: Project): number {
  const buf = clip.audioFile ? bufferOf(clip.audioFile) : undefined
  return buf ? audioClipMapping(clip, p).localAt(buf.duration) : Infinity
}

// ── selection ────────────────────────────────────────────────────────────────

export function selectedClips(): Array<{ track: Track; clip: Clip }> {
  const st = useProjectStore.getState()
  const ids = new Set(st.selectedClipIds.length ? st.selectedClipIds : st.selectedClipId ? [st.selectedClipId] : [])
  const out: Array<{ track: Track; clip: Clip }> = []
  for (const t of st.project.tracks) for (const c of t.clips) if (ids.has(c.id)) out.push({ track: t, clip: c })
  return out
}

// set by the Piano Roll: true after a click in it, false after a click anywhere else
export const pianoFocus = { active: false, selected: false }
/** Delete / Backspace belongs to the selected notes while the Piano Roll was clicked last (the clip or track must stay) */
export const deleteBelongsToNotes = (): boolean => pianoFocus.active && pianoFocus.selected
export const PIANO_SELECT_ALL = 'ams:piano-select-all'

// Keep the note clipboard separate from the arrangement clipboard. An empty note
// selection must never let Delete/Cut fall through to a whole track or region.
let noteClipboard: Note[] = []
export function editPianoNotes(action: string): boolean {
  if (!['edit.copy', 'edit.cut', 'edit.duplicate', 'edit.paste', 'clip.delete'].includes(action)) return false
  const st = useProjectStore.getState()
  const track = st.project.tracks.find(t => t.id === st.selectedTrackId && ['midi', 'instrument', 'vocal'].includes(t.type))
  if (!track) return true
  const clip = track.clips.find(c => c.id === st.selectedClipId && !c.audioFile) ?? track.clips.find(c => !c.audioFile)
  const notes = clip?.notes ?? []
  const ids = new Set(st.selectedNoteIds)
  const paste = action === 'edit.paste'
  const selected = paste ? noteClipboard : clip ? visibleClipNotes(clip).filter(n => ids.has(n.id)) : []
  if (!selected.length) return true
  if (action === 'edit.copy' || action === 'edit.cut') noteClipboard = selected
  if (action === 'edit.copy') return true
  if (action === 'clip.delete' || action === 'edit.cut') {
    if (clip) st.updateClip(track.id, clip.id, { notes: notes.filter(n => !ids.has(n.id)) })
    st.selectNotes([])
    return true
  }
  const from = Math.min(...selected.map(n => n.startTime))
  const end = Math.max(...selected.map(n => n.startTime + n.duration))
  const playhead = useAudioStore.getState().currentBeat
  const target = paste ? Math.max(0, playhead - (clip?.startTime ?? playhead)) : end
  const copies = selected.map(n => ({ ...n, id: nanoid(), startTime: target + n.startTime - from }))
  const duration = Math.max(clip?.duration ?? 0, target + end - from)
  if (clip) st.updateClip(track.id, clip.id, { notes: [...notes, ...copies], duration })
  else {
    st.addClip(track.id, { startTime: playhead, notes: copies, duration, name: 'MIDI' })
    st.selectClip(useProjectStore.getState().project.tracks.find(t => t.id === track.id)!.clips.at(-1)!.id)
  }
  st.selectNotes(copies.map(n => n.id))
  return true
}

export function selectAll(): void {
  if (pianoFocus.active) { window.dispatchEvent(new CustomEvent(PIANO_SELECT_ALL)); return }
  const st = useProjectStore.getState()
  const track = st.project.tracks.find(t => t.id === st.selectedTrackId)
  if (track?.type === 'chord' || track?.type === 'notepad') {
    const regions = (track.regions ?? []).map(region => ({ trackId: track.id, id: region.id }))
    st.selectArrangement(regions.length ? { kind: 'regions', regions } : null, track.id)
    return
  }
  st.selectClips(st.project.tracks.flatMap((t) => t.clips.map((c) => c.id)))
}

export function deleteSelection(): boolean {
  if (deleteArrangementSelection()) return true
  const sel = selectedClips()
  if (!sel.length) return false
  useProjectStore.getState().removeClips(sel.map((x) => x.clip.id))
  return true
}

// ── clipboard: Ctrl+C / Ctrl+X / Ctrl+V (Ableton and Cubase) ─────────────────

interface Copied { trackId: string; audio: boolean; clip: Omit<Clip, 'id'>; rel: number }
interface CopiedRegion { trackId: string; type: Track['type']; region: ArrangementRegion }
let clipboard: { kind: 'clips'; items: Copied[]; length: number }
  | { kind: 'regions'; items: CopiedRegion[]; length: number; start: number }
  | { kind: 'point'; point: TimelinePoint }
  | null = null

const AUDIO_TRACKS: Track['type'][] = ['audio', 'vocal', 'instrument']
const fits = (t: Track, audio: boolean): boolean => audio ? AUDIO_TRACKS.includes(t.type) : ['midi', 'instrument', 'vocal'].includes(t.type)

function snapshot(sel: Array<{ track: Track; clip: Clip }>): { items: Copied[]; length: number; start: number } {
  const start = Math.min(...sel.map((x) => x.clip.startTime))
  const end = Math.max(...sel.map((x) => x.clip.startTime + x.clip.duration))
  const items = sel.map(({ track, clip }) => {
    const { id: _id, ...rest } = clip
    return { trackId: track.id, audio: !!clip.audioFile, clip: JSON.parse(JSON.stringify(rest)) as Omit<Clip, 'id'>, rel: clip.startTime - start }
  })
  return { items, length: end - start, start }
}

export function copySelection(): boolean {
  const regions = selectedArrangementRegions()
  if (regions.length) {
    clipboard = { kind: 'regions', ...snapshotRegions(regions) }
    return true
  }
  const point = selectedTimelinePoint()
  if (point) {
    clipboard = { kind: 'point', point }
    return true
  }
  const sel = selectedClips()
  if (!sel.length) return false
  const { items, length } = snapshot(sel)
  clipboard = { kind: 'clips', items, length }
  return true
}

export function cutSelection(): boolean {
  if (!copySelection()) return false
  deleteSelection()
  return true
}

export function hasClipboard(): boolean {
  return clipboard !== null
}

export function canPasteArrangementRegions(type: Track['type']): boolean {
  return clipboard?.kind === 'regions' && clipboard.items.every(item => item.type === type)
}

function snapshotRegions(regions: RegionPlacement[]): { items: CopiedRegion[]; length: number; start: number } {
  const { project } = useProjectStore.getState()
  const start = Math.min(...regions.map(({ region }) => region.beat))
  const end = Math.max(...regions.map(({ region }) => region.beat + region.duration))
  const items = regions.map(({ trackId, region }) =>
    ({ trackId, region: { ...region }, type: project.tracks.find(t => t.id === trackId)!.type }))
  return { items, length: end - start, start }
}

function placeRegionCopies(items: CopiedRegion[], offset: number, targetTrack?: Track): boolean {
  const st = useProjectStore.getState()
  const tracks = st.project.tracks
  const copies: RegionPlacement[] = []
  for (const item of items) {
    const target = (targetTrack?.type === item.type ? targetTrack : undefined)
      ?? tracks.find(track => track.id === item.trackId && track.type === item.type)
      ?? tracks.find(track => track.type === item.type)
    if (!target) return false
    copies.push({ trackId: target.id, region: { ...item.region, id: nanoid(), beat: item.region.beat + offset } })
  }
  if (!writeArrangementRegions(copies)) return false
  const focus = copies.find(copy => copy.trackId === st.selectedTrackId) ?? copies[0]
  st.selectArrangement({ kind: 'regions', regions: copies.map(regionRef) }, focus.trackId)
  return true
}

// Puts copies at `at`. Clips from one track go onto the selected track when it can hold them (Ableton),
// clips from several tracks keep their tracks. Returns the ids of the new clips.
function placeCopies(items: Copied[], at: number, preferSelected: boolean): string[] {
  const st = useProjectStore.getState()
  let tracks = st.project.tracks
  const fromOne = new Set(items.map((i) => i.trackId)).size === 1
  const chosen = tracks.find((t) => t.id === st.selectedTrackId)
  const ids: string[] = []
  for (const it of items) {
    let target = preferSelected && fromOne && chosen && fits(chosen, it.audio) ? chosen : tracks.find((t) => t.id === it.trackId)
    if (!target || !fits(target, it.audio)) {
      target = tracks.find((t) => fits(t, it.audio))
      if (!target) continue                                    // no track that can hold this kind of clip
    }
    const id = nanoid()
    ids.push(id)
    const copy: Clip = { ...JSON.parse(JSON.stringify(it.clip)), id, startTime: Math.max(0, at + it.rel) }
    if (copy.notes) copy.notes = copy.notes.map((n: Note) => ({ ...n, id: nanoid() }))
    const tid = target.id
    tracks = tracks.map((t) => (t.id === tid ? { ...t, clips: [...t.clips, copy] } : t))
  }
  if (ids.length) {
    useProjectStore.setState({ project: { ...st.project, tracks } })
    useProjectStore.getState().selectClips(ids)
  }
  return ids
}

// Ctrl+V: at the playhead. The playhead then moves to the end of what was pasted, so pressing Ctrl+V again
// puts the next copy right behind it (a loop pasted several times plays on without a gap).
export function pasteClipboard(at = useAudioStore.getState().currentBeat, destinationTrackId?: string): string | null {
  if (!clipboard) return 'Nothing copied yet. Select an item in the timeline and press Ctrl+C.'
  if (clipboard.kind === 'point') {
    const point = clipboard.point
    const position = point.kind === 'tempo' ? at : barAt(useProjectStore.getState().project, at).index
    placeTimelinePoint(point, position, 'paste')
    return null
  }
  if (clipboard.kind === 'regions') {
    const { items, start, length } = clipboard
    const { project, selectedTrackId } = useProjectStore.getState()
    const [first] = items
    const fromOneTrack = items.every(item => item.trackId === first.trackId)
    const targetId = destinationTrackId ?? (fromOneTrack ? selectedTrackId : null)
    const target = project.tracks.find(track => track.id === targetId)
    const missingTrack = 'Add a matching chord or notes track before pasting these cards.'
    if (destinationTrackId && (!target || !canPasteArrangementRegions(target.type))) return missingTrack
    if (!placeRegionCopies(items, at - start, target)) return missingTrack
    if (!destinationTrackId && !useAudioStore.getState().isPlaying) seek(at + length)
    return null
  }
  const ids = placeCopies(clipboard.items, at, true)
  if (!ids.length) return 'There is no track here that can take these clips (audio clips need an audio track, MIDI clips a MIDI track).'
  if (!useAudioStore.getState().isPlaying) seek(at + clipboard.length)
  return null
}

/** Copy once at the drag origin, without replacing the user's clipboard. */
export function copyRegionsForDrag(ids: string[]): Map<string, string> {
  const selection = selectedClips().filter(item => ids.includes(item.clip.id))
  if (!selection.length) return new Map()
  const { items, start } = snapshot(selection)
  const copies = placeCopies(items, start, false)
  return new Map(selection.map(({ clip }, i) => [clip.id, copies[i]]))
}

/** Track slots identify live plug-in instances. A copy must own new slots and
 * automation targets, while sends still refer to the same project buses. */
export function duplicateTrack(track: Track, name: string, settingsOnly = false): void {
  const st = useProjectStore.getState()
  const tracks = [...st.project.tracks]
  const index = tracks.findIndex(t => t.id === track.id)
  if (index < 0) return
  const copy = structuredClone(track)
  copy.id = nanoid(); copy.name = name; copy.armed = false
  const slots = new Map<string, string>()
  const allocate = (slot: InsertFx): void => {
    const id = nanoid(); slots.set(slot.id, id); slot.id = id
  }
  if (copy.instrument) allocate(copy.instrument)
  copy.fx?.forEach(allocate); copy.midiFx?.forEach(allocate)
  if (settingsOnly) {
    copy.clips = []; copy.takes = []; copy.showTakes = false
    delete copy.regions
    copy.automation = {}; copy.autoLanes = []; copy.autoMin = []; copy.showAutomation = null
    copy.soloed = false; copy.muted = false
  } else {
    const remap = (key: string): AutoParam => key.replace(/^fx:([^:]+):/, (_, id) => `fx:${slots.get(id) ?? id}:`) as AutoParam
    copy.automation = Object.fromEntries(Object.entries(copy.automation ?? {}).map(([k, v]) => [remap(k), v]))
    copy.autoLanes = copy.autoLanes?.map(remap); copy.autoMin = copy.autoMin?.map(remap)
    if (copy.showAutomation) copy.showAutomation = remap(copy.showAutomation)
    const renew = (clip: Clip): void => { clip.id = nanoid(); clip.notes?.forEach(n => { n.id = nanoid() }) }
    copy.clips.forEach(renew)
    copy.regions?.forEach(region => { region.id = nanoid() })
    copy.takes?.forEach(lane => { lane.id = nanoid(); lane.clips.forEach(renew) })
  }
  tracks.splice(index + 1, 0, copy)
  st.updateProject({ tracks }); st.selectTrack(copy.id); st.selectClip(null); st.selectNotes([])
}

// Ctrl+D with several clips: copies of all of them right after the selection (the clipboard is not touched)
export function duplicateSelection(): boolean {
  const regions = selectedArrangementRegions()
  if (regions.length) {
    const { items, length } = snapshotRegions(regions)
    return placeRegionCopies(items, length)
  }
  const sel = selectedClips()
  if (!sel.length) return false
  const { items, length, start } = snapshot(sel)
  return placeCopies(items, start + length, false).length > 0
}

// ── loop and markers ─────────────────────────────────────────────────────────

export function toggleLoop(): void {
  const st = useProjectStore.getState()
  const l = st.project.loop
  if (!l) {
    const at = Math.floor(useAudioStore.getState().currentBeat / 4) * 4
    st.setLoop({ start: at, end: at + 16, enabled: true })
  } else st.setLoop({ enabled: !l.enabled })
}

// Ableton Ctrl+L / Cubase P: the loop (locators) around the selected clips
export function loopToSelection(): boolean {
  const sel = selectedClips()
  if (!sel.length) { toggleLoop(); return false }
  const start = Math.min(...sel.map((x) => x.clip.startTime))
  const end = Math.max(...sel.map((x) => x.clip.startTime + x.clip.duration))
  useProjectStore.getState().setLoop({ start, end, enabled: true })
  return true
}

export function addMarkerAtPlayhead(): void {
  useProjectStore.getState().addMarker(Math.round(useAudioStore.getState().currentBeat * 1000) / 1000)
}

export function addCycleMarkerFromLoop(): boolean {
  const l = useProjectStore.getState().project.loop
  if (!l) return false
  useProjectStore.getState().addMarker(l.start, l.end)
  return true
}

export function jumpMarker(direction: 1 | -1): void {
  const p = useProjectStore.getState().project
  const now = useAudioStore.getState().currentBeat
  const spots = [0, ...(p.markers ?? []).map((m) => m.beat), ...(p.loop ? [p.loop.start, p.loop.end] : [])].sort((a, b) => a - b)
  const target = direction > 0 ? spots.find((b) => b > now + 0.01) : [...spots].reverse().find((b) => b < now - 0.01)
  if (target !== undefined) seek(target)
}

export function togglePunch(which: 'punchIn' | 'punchOut'): void {
  const st = useProjectStore.getState()
  st.updateProject({ [which]: !st.project[which] })
  if (!st.project.loop) st.setLoop({ start: 0, end: 16, enabled: false })
}

// ── tracks ───────────────────────────────────────────────────────────────────

export function groupSelectedTracks(): void {
  const st = useProjectStore.getState()
  const fromClips = selectedClips().map((x) => x.track.id)
  const ids = [...new Set(fromClips.length ? fromClips : st.selectedTrackId ? [st.selectedTrackId] : [])]
  if (ids.length) st.groupTracks(ids)
}

export function toggleAutomationLane(trackId?: string, param: AutoParam = 'volume'): void {
  const st = useProjectStore.getState()
  const t = st.project.tracks.find((x) => x.id === (trackId ?? st.selectedTrackId))
  if (!t) return
  void param
  st.updateTrack(t.id, toggleAutomationLanes(t))                 // volume and pan, each in its own lane
}

// ── clips ────────────────────────────────────────────────────────────────────

// Ableton "Consolidate" (Ctrl+J), Cubase "Bounce selection": the selected clips of ONE track become one clip
export async function consolidate(): Promise<string | null> {
  const sel = selectedClips()
  if (sel.length < 1) return 'Select the clips to join first (Ctrl+click or drag a frame around them).'
  const trackId = sel[0].track.id
  if (sel.some((x) => x.track.id !== trackId)) return 'Consolidate works on the clips of one track at a time.'
  const clips = sel.map((x) => x.clip)
  const from = Math.min(...clips.map((c) => c.startTime))
  const to = Math.max(...clips.map((c) => c.startTime + c.duration))
  const st = useProjectStore.getState()
  if (clips.every((c) => !c.audioFile)) {
    const notes: Note[] = clips.flatMap((c) => visibleClipNotes(c).map((n) => ({ ...n, id: nanoid(), startTime: n.startTime + c.startTime - from })))
    st.removeClips(clips.map((c) => c.id))
    st.addClip(trackId, { startTime: from, duration: to - from, notes, name: 'MIDI clip' })
    return null
  }
  if (clips.some((c) => !c.audioFile)) return 'Audio and MIDI clips cannot be joined into one clip.'
  const buf = await renderClips(st.project, clips, from, to)
  const path = await window.api.files.saveRecording(encodeWav(buf, 24))
  putBuffer(path, buf)
  const latest = useProjectStore.getState()
  latest.removeClips(clips.map((c) => c.id))
  latest.addClip(trackId, { startTime: from, duration: to - from, audioFile: path, name: `${clips[0].name ?? 'Audio'} (consolidated)` })
  const t = useProjectStore.getState().project.tracks.find((x) => x.id === trackId)
  const made = t?.clips[t.clips.length - 1]
  if (made) useProjectStore.getState().selectClip(made.id)
  return null
}

// Cubase "X": a crossfade between the selected clip and the clip before it on the same track
export function crossfade(lengthBeats = 0.5): string | null {
  const sel = selectedClips()
  if (sel.length !== 1 || !sel[0].clip.audioFile) return 'Select the audio clip that should fade in over the clip before it.'
  const { track, clip } = sel[0]
  const p = useProjectStore.getState().project
  const prev = track.clips
    .filter((c) => c.audioFile && c.id !== clip.id && c.startTime < clip.startTime)
    .sort((a, b) => b.startTime + b.duration - (a.startTime + a.duration))[0]
  if (!prev) return 'There is no audio clip before this one on the track.'
  const gap = clip.startTime - (prev.startTime + prev.duration)
  if (gap > 0.01) return 'The two clips do not touch: move them together first.'
  if (gap < -0.01) return null                                 // they overlap already: the crossfade is there
  // pull the start of the selected clip back into the clip before (if the file has sound there) ...
  const room = Math.min(clip.startTime, -audioClipMapping(clip, p).localAt(0))
  const st = useProjectStore.getState()
  if (room >= lengthBeats - 1e-6 && !clip.warpMarkers?.length) {
    st.updateClip(track.id, clip.id, trimClipStart(clip, clip.startTime - lengthBeats, p, 0))
    return null
  }
  // ... or stretch the end of the clip before into this one
  if (beatsLeft(prev, p) - prev.duration >= lengthBeats - 1e-6) {
    st.updateClip(track.id, prev.id, { duration: prev.duration + lengthBeats })
    return null
  }
  return 'Neither clip has spare audio at the cut for a crossfade. Trim one of them a little shorter first.'
}

// Cubase 15: stem separation right in the project. The clip's file is split (Demucs) and the stems are
// added as new tracks in a group, at the same place; the original track is muted.
async function splitJob(filePath: string, model: 'mdx_4stems' | 'htdemucs', onProgress?: (pct: number, text: string) => void): Promise<Record<string, string>> {
  const { job_id } = await api.stems.start({ filePath, model, stems: ['vocals', 'drums', 'bass', 'other'] })
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000))
    const j = await api.stems.job(job_id)
    onProgress?.(j.progress, j.text)
    if (j.status === 'done') return j.result ?? {}
    if (j.status === 'error') throw new Error(j.error ?? 'Stem separation failed.')
    if (j.status === 'cancelled') throw new Error('Cancelled.')
  }
}

/** the file a stem track plays: the copy in the Library when the stem was saved there, else the temporary file */
export function stemFile(stem: string, tempPath: string, kept: Array<{ stem?: string; path: string }>): string {
  return kept.find((k) => k.stem === stem && k.path)?.path ?? tempPath
}

// The transcription engine returns seconds in the original file. Map both ends
// through the same warp curve used by playback, then trim to the visible region.
export function notesForRegion(clip: Clip, p: Project, source: Omit<Note, 'id'>[]): Note[] {
  const { localAt: local } = audioClipMapping(clip, p)
  return source.flatMap(n => {
    const startTime = Math.max(0, local(n.startTime))
    const end = Math.min(clip.duration, local(n.startTime + n.duration))
    return end > startTime ? [{ ...n, id: nanoid(), startTime, duration: end - startTime }] : []
  })
}

function regionStillPresent(projectId: string, trackId: string, clip: Clip): boolean {
  const p = useProjectStore.getState().project
  const current = p.tracks.find(t => t.id === trackId)?.clips.find(c => c.id === clip.id)
  return p.id === projectId && current?.audioFile === clip.audioFile && current?.offset === clip.offset && current?.startTime === clip.startTime && current?.duration === clip.duration && current?.warpBpm === clip.warpBpm && current?.warpMarkers === clip.warpMarkers
}

export async function convertRegion(trackId: string, clip: Clip): Promise<string> {
  const st = useProjectStore.getState()
  const track = st.project.tracks.find(t => t.id === trackId)
  if (!track || !clip.audioFile) return 'Choose an audio clip.'
  const result = await api.audioToMidi.convert({ filePath: clip.audioFile })
  if (!regionStillPresent(st.project.id, trackId, clip)) return 'The source region changed. Please try again.'
  const current = useProjectStore.getState().project
  const notes = notesForRegion(clip, current, result.notes)
  if (!notes.length) return result.warnings?.join(' ') || 'No MIDI notes found in this region.'
  const name = `${clip.name || track.name} · MIDI`
  const midi: Track = { id: nanoid(), name, type: 'midi', parentId: current.tracks.find(t => t.id === trackId)?.parentId, sound: 'keys', color: '#50bf86', volume: 0.8, pan: 0, muted: false, soloed: false,
    clips: [{ id: nanoid(), name, startTime: clip.startTime, duration: clip.duration, notes }] }
  const tracks = [...useProjectStore.getState().project.tracks]
  tracks.splice(tracks.findIndex(t => t.id === trackId) + 1, 0, midi)
  st.updateProject({ tracks }); st.selectTrack(midi.id); st.selectClip(midi.clips[0].id)
  useUIStore.getState().setActiveView('piano-roll')
  return result.warnings?.join(' ') || ''
}

export async function splitIntoStems(trackId: string, clipId: string, onProgress?: (pct: number, text: string) => void): Promise<string> {
  const st = useProjectStore.getState()
  const track = st.project.tracks.find((t) => t.id === trackId)
  const clip = track?.clips.find((c) => c.id === clipId)
  if (!track || !clip?.audioFile) return 'Choose an audio clip.'
  // the graphics-card models first (fast separation installed), else Demucs Fast on the processor
  let result: Record<string, string>
  try {
    result = await splitJob(clip.audioFile, 'mdx_4stems', onProgress)
  } catch (e) {
    if (!/not installed/i.test((e as Error).message)) throw e
    result = await splitJob(clip.audioFile, 'htdemucs', onProgress)
  }
  const names = Object.entries(result).filter(([, path]) => !!path) as Array<[string, string]>
  if (!names.length) return 'Demucs returned no stems.'
  // the stems are also kept in the Library (Stems tab), like "Save to library" on the Stem Splitter page; the new
  // tracks play the library copies, so they survive the temporary folder. If saving fails the temporary files stay in use.
  let kept: Array<{ stem?: string; path: string }> = []
  try {
    kept = (await api.library.saveStems({ stems: result, title: clip.name ?? track.name, tags: [], source_path: clip.audioFile })).tracks
  } catch { /* the stems still work from the temporary folder */ }
  if (!regionStillPresent(st.project.id, trackId, clip)) return 'The source region changed. Please try again.'
  // Commit the entire group in one edit using the latest mix and region gains.
  const tracks = [...useProjectStore.getState().project.tracks]
  const index = tracks.findIndex(t => t.id === trackId)
  const source = tracks[index]
  const current = source.clips.find(c => c.id === clipId)!
  const title = current.name || source.name
  const group: Track = { id: nanoid(), name: `${title} · Stems`, type: 'group', color: '#6687b0', clips: [], volume: 1, pan: 0, muted: false, soloed: false }
  const colors = ['#4e9aea', '#ae83e7', '#db8b54', '#42b5a0']
  const parts = names.map(([stem, tempPath], i): Track => {
    const name = `${title} · ${stem}`
    return { ...group, id: nanoid(), name, type: 'audio', parentId: group.id, color: colors[i % colors.length],
      clips: [{ ...current, id: nanoid(), name, audioFile: stemFile(stem, tempPath, kept) }] }
  })
  const single = source.clips.length === 1
  tracks[index] = single ? { ...source, muted: true } : { ...source, clips: source.clips.map(c => c.id === clipId ? { ...c, gain: 0 } : c) }
  const last = source.parentId ? tracks.findLastIndex(t => t.parentId === source.parentId) : index
  tracks.splice(last + 1, 0, group, ...parts)
  st.updateProject({ tracks }); st.selectTrack(group.id); st.selectClip(null); st.selectNotes([])
  return single ? 'Stems added to a new group. The source track is muted.' : 'Stems added to a new group. Only the source region is muted.'
}

// warp markers: put one at a file second, keeping the timing where it is
export function addWarpMarker(trackId: string, clip: Clip, src: number): void {
  const p = useProjectStore.getState().project
  const { sourceSecondsPerBeat: spb } = audioClipMapping(clip, p)
  const beat = beatOfSrc(clip.warpMarkers, src, spb)
  const markers = [...(clip.warpMarkers ?? []).filter((m) => Math.abs(m.src - src) > 0.01), { src, beat }].sort((a, b) => a.src - b.src)
  useProjectStore.getState().updateClip(trackId, clip.id, { warpMarkers: markers })
}
