// The Studio (formerly "Timeline"): the arrangement of tracks and clips, with the functions of the Ableton
// Live arrangement view and the Cubase project window - loop range and locators, markers and cycle markers,
// tempo and signature track, several clips at once, consolidate, crossfades, automation lanes, return
// tracks with sends, group tracks, take lanes for comping, warp markers and a channel tab.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { nanoid } from 'nanoid'
import { useProjectStore } from '../../stores/project.store'
import { useUIStore } from '../../stores/ui.store'
import { useAudioStore } from '../../stores/audio.store'
import { minMax } from '../../audio/wave'
import { dbOf, PanKnob, SquareBtn } from './HeaderParts'
import { bufferOf, failedFiles, loadBuffer, onBuffersChanged, projectEndBeat, secToBeats, seek } from '../../audio/engine'
import { isArrangementTrack, type ArrangementRegion, type Clip, type Track } from '../../types'
import { makeMaster, retune, runSyncAll, runSyncSelected, syncOne, useBeatMatch } from '../../beatmatch/store'
import { minLength, snapBeat, snapDrag } from '../../edit/grid'
import { runAction } from '../../shortcuts/handlers'
import { quantizeSelection } from '../../edit/quantize'
import { GridControls, SnapButton } from '../../edit/GridControls'
import { TimeGrid } from '../../edit/TimeGrid'
import { CountInSelect } from '../common/CountInSelect'
import { EXPORT_EVENT } from '../layout/FileMenu'
import { validMarkers } from '../../audio/warp'
import { audioClipMapping, trimClipStart, visibleClipNotes } from '../../audio/clipWindow'
import { barAt, bars, beatAtBar, hasTempoChanges } from '../../audio/timemap'
import { Ruler, SignatureLane } from './Ruler'
import { ArrangementLane, RegionEditor, folderSummary, type RegionDragPreview, type RegionEdit } from './ArrangementLanes'
import { useEditorZoom, ZoomSlider } from '../../edit/editorZoom'
import { Popover, type PopoverSpec } from './Popover'
import { openPlugin, AutomationHeader, AutomationLane, FxHeader, FxLane, MasterFxBar, MiniMeter, ReturnRow, TakeHeader, TempoLane } from './StudioLanes'
import { Icon } from '../layout/StudioIcon'
import { editPlayer, newTracks, players } from './NewTracks'
import { useStemHandoff, sendToAudioToMidi } from '../../stores/stemHandoff'
import { TIMBRES } from '../../audio/synth'
import { LiveTake } from './LiveTake'
import { canRecordAudio } from '../../audio/recInput'
import { TrackInput } from './TrackInput'
import { tr, trf } from '../../i18n/tr'
import { parseMidi, writeMidi } from '../../lib/midiFile'
import {
  AUTO_HEIGHT, BEAT_WIDTH, buildRows, TRACK_HEIGHT, groupBigHeight, GROUP_MAX_HEIGHT, HANDLE, HEADER_WIDTH, RULER_HEIGHT, rowHeight, rowTops, TAKE_HEIGHT, TEMPO_HEIGHT, SIGNATURE_HEIGHT, TRACK_MAX_HEIGHT, TRACK_MIN_HEIGHT, trackHeight, trackPointer, openLanes, toggleAutomationLanes, visualParent, type Row
} from './studioLayout'
import {
  addCycleMarkerFromLoop, addMarkerAtPlayhead, addWarpMarker, beatsLeft, canPasteArrangementRegions, copyRegionsForDrag, copySelection, deleteSelection, duplicateTrack, consolidate, crossfade, groupSelectedTracks, loopToSelection, pasteClipboard, splitIntoStems, convertRegion, togglePunch, toggleLoop
} from './studioOps'
import { markStep } from '../../shortcuts/history'


// colours to choose for a track (right-click on the track header, or the colour strip at its left)
const TRACK_PALETTE = ['#7c3aed', '#2563eb', '#0891b2', '#059669', '#65a30d', '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#9333ea', '#64748b', '#e2e8f0']
const AUDIO_TYPES: Track['type'][] = ['audio', 'vocal', 'instrument']
const NOTE_TYPES: Track['type'][] = ['midi', 'instrument', 'vocal']

// ── importing audio ──────────────────────────────────────────────────────────

export async function importAudioFiles(
  paths: string[],
  at?: { trackId?: string; startBeat?: number; warpBpm?: number; gridFirst?: number; noBeatMatch?: boolean }
): Promise<string[]> {
  const problems: string[] = []
  const owner = useProjectStore.getState().project.id
  const startBeat = at?.startBeat ?? useAudioStore.getState().currentBeat
  for (const [i, path] of paths.entries()) {
    if (/\.midi?$/i.test(path)) { const p = await importMidiFile(path, startBeat); if (p) problems.push(p); continue }
    const buf = await loadBuffer(path)
    if (useProjectStore.getState().project.id !== owner) break
    const name = (path.split(/[\\/]/).pop() ?? 'Audio').replace(/\.[^.]+$/, '')
    if (!buf) { problems.push(`${name}: this file cannot be read as audio.`); continue }
    const store = useProjectStore.getState()
    let trackId = i === 0 ? at?.trackId : undefined
    const target = store.project.tracks.find((t) => t.id === trackId)
    if (!target || !AUDIO_TYPES.includes(target.type)) {
      store.addTrack('audio')
      const tracks = useProjectStore.getState().project.tracks
      trackId = tracks[tracks.length - 1].id
      useProjectStore.getState().updateTrack(trackId, { name })
    }
    const warp = at?.warpBpm && buf.duration >= 1 ? at.warpBpm : undefined      // one-shots are not stretched
    const hadAudio = useProjectStore.getState().project.tracks.some((t) => t.clips.some((c) => c.audioFile))
    useProjectStore.getState().addClip(trackId!, {
      startTime: startBeat,
      // a synced sample is measured in its own tempo: a 2-bar loop stays 8 beats long at any project tempo
      duration: secToBeats(buf.duration, warp ?? store.project.bpm),
      // gridFirst: where beat 1 is in the file. Known for loops (0): Sync all / AUTO SYNC then leave the clip
      // alone instead of measuring it again and nudging it off the grid
      audioFile: path, name, warpBpm: warp, gridFirst: warp !== undefined ? at?.gridFirst : undefined
    })
    useProjectStore.getState().selectTrack(trackId!)
    // the new clip is selected, so its clip bar (gain, fades, SYNC, MASTER) is right there
    const t = useProjectStore.getState().project.tracks.find((x) => x.id === trackId)
    const created = t?.clips[t.clips.length - 1]
    if (created) useProjectStore.getState().selectClip(created.id)
    // new audio: offer to bring it in time with the project (not for one-shots or already synced samples)
    if (created && !warp && !at?.noBeatMatch && buf.duration >= 1) {
      void useBeatMatch.getState().propose(trackId!, created.id, path, name, !hadAudio)
    }
  }
  return problems
}

// A MIDI file (.mid): one MIDI track per track (and channel) of the file, the notes in a clip at `startBeat`.
// In an empty project the file's tempo becomes the project tempo. Returns a problem text, or null.
export async function importMidiFile(path: string, startBeat: number): Promise<string | null> {
  const name = (path.split(/[\\/]/).pop() ?? 'MIDI').replace(/\.[^.]+$/, '')
  let data
  try { data = parseMidi(await window.api.fs.readFile(path)) } catch (e) { return trf('{name}: this MIDI file cannot be read ({error}).', { name, error: (e as Error).message }) }
  if (!data.tracks.length) return trf('{name}: the MIDI file has no notes.', { name })
  const store = useProjectStore.getState()
  if (!store.project.tracks.length && data.bpm && data.bpm >= 20 && data.bpm <= 400) store.setBpm(Math.round(data.bpm * 100) / 100)
  const bar = barAt(store.project, startBeat).length
  const id = (): string => Math.random().toString(36).slice(2, 10)
  let firstTrack: string | null = null
  for (const t of data.tracks) {
    useProjectStore.getState().addTrack('midi')
    const tracks = useProjectStore.getState().project.tracks
    const trackId = tracks[tracks.length - 1].id
    firstTrack ??= trackId
    useProjectStore.getState().updateTrack(trackId, { name: data.tracks.length > 1 ? t.name : name })
    const end = Math.max(...t.notes.map((n) => n.startTime + n.duration))
    useProjectStore.getState().addClip(trackId, {
      startTime: startBeat, duration: Math.max(bar, Math.ceil(end / bar) * bar), name: data.tracks.length > 1 ? t.name : name,
      notes: t.notes.map((n) => ({ ...n, id: id() }))
    })
  }
  if (firstTrack) useProjectStore.getState().selectTrack(firstTrack)
  return null
}

// A MIDI clip saved as a .mid file (with the project tempo)
export async function exportMidiClip(trackId: string, clipId: string): Promise<string | null> {
  const p = useProjectStore.getState().project
  const track = p.tracks.find((t) => t.id === trackId)
  const clip = track?.clips.find((c) => c.id === clipId)
  if (!track || !clip?.notes) return tr('Choose a MIDI clip first.')
  const file = await window.api.exporter.saveDialog(`${(clip.name || track.name).replace(/[\\/:*?"<>|]/g, '_')}.mid`, 'mid')
  if (!file) return null
  await window.api.exporter.write(file, writeMidi([{ name: track.name, notes: visibleClipNotes(clip), channel: 0 }], p.bpm))
  return trf('Saved: {file}', { file })
}

export async function pickAndImport(at?: { trackId?: string; startBeat?: number; warpBpm?: number }): Promise<string[]> {
  const paths = await window.api.dialog.openAudio()
  return paths.length ? importAudioFiles(paths, at) : []
}

// ── waveform (with sync grid and warp markers) ───────────────────────────────

// the largest zoom: 16 × 80 px per beat, fine enough to line up beats by eye (a pixel is under half a millisecond at 120 BPM)
const MAX_ZOOM = 16

// the visible part of the lanes (screen x): waveforms draw only what is seen, so they stay sharp when zoomed in
const ViewportCtx = React.createContext<{ left: number; right: number; x: number } | null>(null)

const Waveform = React.memo(function Waveform({ clip, color, height, width, warpEdit, trackId }: {
  clip: Clip; color: string; height: number; width: number; warpEdit: boolean; trackId: string
}): React.ReactElement | null {
  const ref = useRef<HTMLCanvasElement>(null)
  const [version, bump] = useState(0)
  useEffect(() => onBuffersChanged(() => bump((n) => n + 1)), [])
  const view = React.useContext(ViewportCtx)
  // the drawn span of the clip (px from its left edge): the visible part with a margin, or all of a short clip
  const [span, setSpan] = useState<[number, number]>([0, width])
  const project = useProjectStore((s) => s.project)
  const path = clip.audioFile
  const mapping = useMemo(() => audioClipMapping(clip, project), [
    clip.startTime, clip.offset, clip.warpBpm, clip.warpMarkers, clip.warpTempoOffset, project.bpm, project.tempoMap
  ])

  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas || !path || !bufferOf(path)) return
    let a = 0; let b = width
    const parent = canvas.parentElement
    if (view && parent && width > 4096) {
      const left = parent.getBoundingClientRect().left
      const margin = (view.right - view.left) * 0.5
      a = Math.max(0, Math.floor(view.left - left - margin)); b = Math.min(width, Math.ceil(view.right - left + margin))
      if (b <= a) { a = 0; b = Math.min(width, 1) }
    }
    if (a !== span[0] || b !== span[1]) setSpan([a, b])
    const buf = bufferOf(path!)
    if (!buf) return
    // drawn in device pixels, each column the lowest and highest sample of its time span (like the Mastering view)
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const w = Math.max(1, Math.min(8192, Math.floor((b - a) * dpr)))
    const h = Math.max(1, Math.round(height * dpr))
    canvas.width = w
    canvas.height = h
    const g = canvas.getContext('2d')
    if (!g) return
    g.clearRect(0, 0, w, h)
    g.fillStyle = color
    const mid = h / 2
    const beatsPerPx = clip.duration / Math.max(1e-6, width)
    const b0 = a * beatsPerPx
    const perPx = ((b - a) * beatsPerPx) / w
    const gain = clip.gain ?? 1
    for (let x = 0; x < w; x++) {
      const t0 = mapping.sourceAt(b0 + x * perPx)
      const t1 = mapping.sourceAt(b0 + (x + 1) * perPx)
      const [lo, hi] = minMax(buf, t0, t1)
      const top = Math.max(0, mid - Math.min(1, hi * gain) * mid * 0.95)
      const bot = Math.min(h, mid - Math.max(-1, lo * gain) * mid * 0.95)
      if (bot - top >= 0.5 || hi - lo > 0.002) g.fillRect(x, top, 1, Math.max(1, bot - top))
    }
    // the beat grid of a measured clip: one line per beat, a stronger one every fourth beat
    if (clip.warpBpm && clip.gridFirst !== undefined && !clip.warpMarkers?.length) {
      const secPerBeat = 60 / clip.warpBpm
      const off = clip.offset ?? 0
      const k0 = Math.max(0, Math.ceil((off - clip.gridFirst) / secPerBeat - 1e-6))
      for (let k = k0; ; k++) {
        const beat = mapping.localAt(clip.gridFirst + k * secPerBeat)
        if (beat > clip.duration + 1e-6) break
        const x = Math.round((beat / beatsPerPx - a) * (w / Math.max(1, b - a)))
        if (x < 0) continue
        if (x > w) break
        g.fillStyle = k % 4 === 0 ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.22)'
        g.fillRect(x, 0, 1, k % 4 === 0 ? h : Math.round(h * 0.45))
      }
    }
  }, [path, clip.offset, clip.duration, clip.warpBpm, clip.gridFirst, clip.warpMarkers, clip.gain, width, height, color, version, mapping, view, clip.startTime])

  if (!path || !bufferOf(path)) return null
  const markers = clip.warpMarkers ?? []
  const pxPerBeat = width / Math.max(1e-6, clip.duration)
  return (
    <>
      <canvas ref={ref} style={{ position: 'absolute', left: span[0], top: 0, width: Math.max(1, span[1] - span[0]), height: '100%', opacity: 0.9, pointerEvents: 'none' }} />
      {(warpEdit || markers.length > 0) && markers.map((m, i) => {
        const local = mapping.localAt(m.src)
        const x = local * pxPerBeat
        if (x < -2 || x > width + 2) return null
        return (
          <div key={i}
            onPointerDown={(e) => {
              if (!warpEdit || e.button !== 0) return
              e.stopPropagation()
              if (e.altKey) { useProjectStore.getState().updateClip(trackId, clip.id, { warpMarkers: markers.filter((_, k) => k !== i) }); return }
              const x0 = e.clientX
              trackPointer((ev) => {
                const dBeat = (ev.clientX - x0) / pxPerBeat
                const free = ev.altKey
                const target = mapping.fileBeatAt(snapBeat(clip.startTime + local + dBeat, free) - clip.startTime)
                const next = markers.map((mm, k) => (k === i ? { ...mm, beat: target } : mm))
                if (validMarkers(next)) useProjectStore.getState().updateClip(trackId, clip.id, { warpMarkers: next })
              })
            }}
            title={warpEdit ? tr('Warp marker: drag to move this moment of the audio onto another beat, Alt+click to delete') : tr('Warp marker')}
            style={{ position: 'absolute', left: x - 4, top: 0, width: 9, height: '100%', cursor: warpEdit ? 'ew-resize' : 'default', pointerEvents: warpEdit ? 'auto' : 'none', zIndex: 2 }}>
            <div style={{ position: 'absolute', left: 4, top: 0, width: 1, height: '100%', background: '#facc15' }} />
            <div style={{ position: 'absolute', left: 0, top: 0, width: 9, height: 7, background: '#facc15', clipPath: 'polygon(0 0, 100% 0, 50% 100%)' }} />
          </div>
        )
      })}
    </>
  )
})

// ── the Studio ───────────────────────────────────────────────────────────────

interface ClipDrag { copy?: boolean; kind: 'move' | 'trimL' | 'trimR' | 'fadeIn' | 'fadeOut' | 'gain'; trackId: string; clipId: string; startX: number; startY: number; orig: Clip; moved: boolean; group?: Map<string, number>; toNew?: boolean; h?: number }

export function Timeline(): React.ReactElement {
  const project = useProjectStore((s) => s.project)
  const selectedTrackId = useProjectStore((s) => s.selectedTrackId)
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds)
  const { updateTrack, removeTrack, selectTrack, selectClip, selectClips, toggleClipSelection, updateClip, moveClip, addClip, promoteTake, updateProject } = useProjectStore.getState()
  const zoom = useUIStore((s) => s.zoom)
  const trackZoom = useUIStore(s => s.trackZoom)
  const verticalPinch = useUIStore(s => s.studioVerticalPinch)
  const tool = useUIStore((s) => s.tool)
  const setTool = useUIStore((s) => s.setTool)
  // Esc puts the scissors away
  useEffect(() => {
    const k = (e: KeyboardEvent): void => { if (e.key === 'Escape' && useUIStore.getState().tool !== 'pointer') useUIStore.getState().setTool('pointer') }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])
  const setZoom = useUIStore((s) => s.setZoom)
  const setActiveView = useUIStore((s) => s.setActiveView)
  const loadingAudio = useAudioStore((s) => s.loading)
  const retiming = useAudioStore((s) => s.retiming)
  const isRecording = useAudioStore((s) => s.isRecording)
  const scrollRef = useRef<HTMLDivElement>(null)
  const lanesRef = useRef<HTMLDivElement>(null)
  const [arrangementDrag, setArrangementDrag] = useState<RegionDragPreview | null>(null)
  const [cutRange, setCutRange] = useState<{ a: number; b: number; top: number; bottom: number } | null>(null)   // the scissors' range while dragging
  const [cutOut, setCutOut] = useState<string[] | null>(null)                                                    // the clips just cut out (Delete / Keep)
  // the visible screen span of the lanes, for the waveforms (updated on scroll, zoom and resize, once per frame)
  const [viewport, setViewport] = useState<{ left: number; right: number; x: number } | null>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let raf = 0
    const update = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => { const r = el.getBoundingClientRect(); setViewport({ left: r.left, right: r.right, x: el.scrollLeft }) })
    }
    const observer = new ResizeObserver(update)
    observer.observe(el)
    el.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    update()
    return () => { observer.disconnect(); el.removeEventListener('scroll', update); window.removeEventListener('resize', update); cancelAnimationFrame(raf) }
  }, [])
  const drag = useRef<ClipDrag | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)
  const [newTrackHint, setNewTrackHint] = useState<'audio' | 'midi' | null>(null)   // a clip dragged below the last track
  const [syncing, setSyncing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [frame, setFrame] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [popover, setPopover] = useState<PopoverSpec | null>(null)
  const [warpClip, setWarpClip] = useState<string | null>(null)
  const [regionEdit, setRegionEdit] = useState<RegionEdit | null>(null)
  const [legacyTempoVisible] = useState(() => {
    try { return localStorage.getItem('ams-show-tempo') === '1' } catch { return false }
  })
  const showTempo = project.showTempoTrack ?? (hasTempoChanges(project) || legacyTempoVisible)
  const showSignature = project.showSignatureTrack ?? !!project.signatures?.length
  const [showMasterFx, setShowMasterFx] = useState(() => { try { return localStorage.getItem('ams-show-master-fx') === '1' } catch { return false } })
  const remember = (k: string, v: boolean): void => { try { localStorage.setItem(k, v ? '1' : '0') } catch { /* storage unavailable */ } }
  const notice = useBeatMatch((s) => s.notice)
  const [menu, setMenu] = useState<{ x: number; y: number; kind: 'track' | 'clip' | 'take' | 'arrangement'; trackId: string; clipId?: string; laneId?: string; beat?: number } | null>(null)
  useEffect(() => {
    if (!menu) return undefined
    const close = (e: Event): void => { if (!(e instanceof KeyboardEvent) || e.key === 'Escape') setMenu(null) }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close) }
  }, [menu])
  const [, rerender] = useState(0)
  useEffect(() => onBuffersChanged(() => rerender((n) => n + 1)), [])
  // the audio files of the project are read as soon as the Studio shows them, not only on Play: the waveforms
  // appear right away (owner: with a song already in the project they came only after pressing Play)
  useEffect(() => {
    for (const t of project.tracks) for (const c of [...t.clips, ...(t.takes ?? []).flatMap((l) => l.clips)]) {
      if (c.audioFile && !bufferOf(c.audioFile) && !failedFiles.has(c.audioFile)) void loadBuffer(c.audioFile)
    }
  }, [project.tracks])

  const bpm = project.bpm || 120
  const beatWidth = BEAT_WIDTH * zoom
  const arrangementEnd = project.tracks.reduce((end, t) =>
    (t.regions ?? []).reduce((last, r) => Math.max(last, r.beat + r.duration), end), projectEndBeat(project))
  const tempoEnd = (project.tempoMap ?? []).reduce((end, t) => Math.max(end, t.beat), 0)
  const lastSignatureBar = (project.signatures ?? []).reduce((last, sig) => Math.max(last, sig.bar), 0)
  const totalBeats = Math.max(128, Math.ceil(arrangementEnd) + 32, Math.ceil(project.loop?.end ?? 0) + 16,
    tempoEnd + 16, lastSignatureBar ? beatAtBar(project, lastSignatureBar) + 16 : 0)
  // zoomed out all the way, the whole song and a few bars after its end fit on the screen (also a long song)
  const fitZoom = (): number => {
    const w = (viewport ? viewport.right - viewport.left : 1200) - HEADER_WIDTH - 20
    const beats = Math.max(16, Math.ceil(Math.max(arrangementEnd, tempoEnd, beatAtBar(project, lastSignatureBar))) + 16)
    return Math.max(0.01, Math.min(1, w / (beats * BEAT_WIDTH)))
  }
  const { timeSignature, signatures, bpm: projectBpm } = project
  const measures = useMemo(() => bars({ timeSignature, signatures, bpm: projectBpm }, totalBeats),
    [timeSignature, signatures, projectBpm, totalBeats])
  const minZoom = Math.min(0.25, fitZoom())
  // free = Alt held, or Snap is off; zoomed in the grid is magnetic (edit/grid.ts snapDrag): fine moves between lines
  const snap = (b: number, free: boolean): number => snapDrag(b, free, beatWidth)
  const rows = useMemo(() => buildRows(project), [project])
  const tops = useMemo(() => rowTops(rows, trackZoom), [rows, trackZoom])
  const lanesTop = RULER_HEIGHT + (showTempo ? TEMPO_HEIGHT : 0) + (showSignature ? SIGNATURE_HEIGHT : 0)
  const annotationRows = rows.flatMap((r, i) => r.kind === 'track' && (r.track.type === 'chord' || r.track.type === 'notepad')
    ? [{ top: lanesTop + tops[i], bottom: lanesTop + tops[i + 1] }] : [])
  const zoomAt = useEditorZoom(scrollRef, (axis, factor, at) => {
    const el = scrollRef.current!
    if (axis === 'x') {
      const next = Math.min(MAX_ZOOM, Math.max(minZoom, zoom * factor))
      if (next === zoom) return
      setZoom(next)
      return (el.scrollLeft + at) * next / zoom - at
    }
    const next = Math.min(3, Math.max(0.5, trackZoom * factor))
    if (next === trackZoom) return
    useUIStore.setState({ trackZoom: next })
    const pos = el.scrollTop + at
    const i = rows.findIndex((_, k) => pos >= tops[k] && pos < tops[k + 1])
    const scaled = rowTops(rows, next)
    if (i < 0) return el.scrollTop + scaled[rows.length] - tops[rows.length]
    return scaled[i] + (pos - tops[i]) * (scaled[i + 1] - scaled[i]) / (tops[i + 1] - tops[i]) - at
  }, HEADER_WIDTH, lanesTop, verticalPinch)
  useLayoutEffect(() => {
    const el = scrollRef.current
    const row = el?.querySelector<HTMLElement>('.track-header.chosen')
    if (!el || !row || !el.clientHeight) return
    const top = row.getBoundingClientRect().top - el.getBoundingClientRect().top
    if (top < lanesTop) el.scrollTop += top - lanesTop
    else if (top + row.offsetHeight > el.clientHeight) el.scrollTop += Math.min(top - lanesTop, top + row.offsetHeight - el.clientHeight)
  }, [selectedTrackId])
  const selected = new Set(selectedClipIds)
  // selected audio clips (songs, loops, stems): two or more are synced together
  const selAudio = project.tracks.flatMap((t) => t.clips.filter((c) => selected.has(c.id) && c.audioFile).map((c) => c.id))

  const beatAt = useCallback((clientX: number): number => {
    const rect = lanesRef.current!.getBoundingClientRect()
    return Math.max(0, (clientX - rect.left) / beatWidth)
  }, [beatWidth])

  const rowAt = (clientY: number): Row | undefined => {
    const y = clientY - lanesRef.current!.getBoundingClientRect().top
    const i = tops.findIndex((top, k) => k < rows.length && y >= top && y < tops[k + 1])
    return i >= 0 ? rows[i] : undefined
  }

  // ── dragging clips ─────────────────────────────────────────────────────────

  useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      const d = drag.current
      if (!d) return
      if (!d.moved && Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) < 3) return
      if (!d.moved && (d.kind === 'trimL' || d.kind === 'trimR')) markStep()
      if (d.copy && !d.moved) {
        const ids = copyRegionsForDrag(d.group ? [...d.group.keys()] : [d.clipId])
        const id = ids.get(d.clipId)
        if (!id) { drag.current = null; return }
        d.clipId = id
        if (d.group) d.group = new Map([...d.group].map(([key, beat]) => [ids.get(key)!, beat]))
      }
      d.moved = true
      const dBeats = (e.clientX - d.startX) / beatWidth
      const free = e.altKey && !d.copy
      const o = d.orig
      const p = useProjectStore.getState().project
      if (d.kind === 'move' && d.group) {
        // several clips: all move by the same snapped amount and stay on their tracks
        const delta = Math.max(-Math.min(...d.group.values()), snap(o.startTime + dBeats, free) - o.startTime)
        useProjectStore.setState((s) => ({
          project: { ...s.project, tracks: s.project.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (d.group!.has(c.id) ? { ...c, startTime: d.group!.get(c.id)! + delta } : c)) })) }
        }))
      } else if (d.kind === 'move') {
        const start = snap(o.startTime + dBeats, free)
        const from = p.tracks.find((t) => t.clips.some((c) => c.id === d.clipId))
        let toId = from?.id ?? d.trackId
        const hover = rowAt(e.clientY)
        const accepts = (t: Track): boolean => (o.audioFile ? AUDIO_TYPES.includes(t.type) : NOTE_TYPES.includes(t.type))
        if (hover?.kind === 'track' && accepts(hover.track)) toId = hover.track.id
        // below the last track: on release the clip gets a new track of its kind (audio or MIDI)
        const y = e.clientY - lanesRef.current!.getBoundingClientRect().top
        d.toNew = !hover && y >= (tops[rows.length] ?? 0)
        setNewTrackHint(d.toNew ? (o.audioFile ? 'audio' : 'midi') : null)
        moveClip(from?.id ?? d.trackId, d.clipId, toId, Math.max(0, start))
        d.trackId = toId
      } else if (d.kind === 'fadeIn' || d.kind === 'fadeOut') {
        // the fade handles at the top corners of an audio clip: drag inwards for a longer fade (no grid)
        const other = d.kind === 'fadeIn' ? (o.fadeOut ?? 0) : (o.fadeIn ?? 0)
        const was = d.kind === 'fadeIn' ? (o.fadeIn ?? 0) : (o.fadeOut ?? 0)
        const v = Math.max(0, Math.min(o.duration - other, was + (d.kind === 'fadeIn' ? dBeats : -dBeats)))
        updateClip(d.trackId, d.clipId, { [d.kind]: v })
      } else if (d.kind === 'gain') {
        // the gain line: up is louder (0..2, 1 = as recorded, in the middle of the clip)
        const g = Math.max(0, Math.min(2, (o.gain ?? 1) + ((d.startY - e.clientY) / Math.max(20, d.h ?? 60)) * 2))
        updateClip(d.trackId, d.clipId, { gain: Math.abs(g - 1) < 0.02 ? 1 : g })
      } else if (d.kind === 'trimR') {
        let dur = Math.max(Math.min(o.duration, minLength()), snap(o.startTime + o.duration + dBeats, free) - o.startTime)
        if (o.audioFile) dur = Math.min(dur, Math.max(o.duration, beatsLeft(o, p)))
        updateClip(d.trackId, d.clipId, { duration: dur })
      } else {
        updateClip(d.trackId, d.clipId, trimClipStart(o, snap(o.startTime + dBeats, free), p, minLength()))
      }
    }
    const onUp = (): void => {
      const d = drag.current
      drag.current = null
      setNewTrackHint(null)
      if (!d || !d.moved || d.kind !== 'move' || d.group || !d.toNew) return
      const st = useProjectStore.getState()
      const clip = st.project.tracks.find((t) => t.id === d.trackId)?.clips.find((c) => c.id === d.clipId)
      if (!clip) return
      st.addTrack(clip.audioFile ? 'audio' : 'midi')
      const tracks = useProjectStore.getState().project.tracks
      const newId = tracks[tracks.length - 1].id
      if (clip.name) useProjectStore.getState().updateTrack(newId, { name: clip.name })
      useProjectStore.getState().moveClip(d.trackId, d.clipId, newId, clip.startTime)
      useProjectStore.getState().selectTrack(newId)
      useProjectStore.getState().selectClip(d.clipId)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beatWidth, bpm, rows, tops])

  const startDrag = (e: React.PointerEvent, track: Track, clip: Clip, width: number): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    if (useUIStore.getState().tool === 'scissors') { startScissors(e, { trackId: track.id, clip }); return }
    if (e.ctrlKey || e.metaKey || e.shiftKey) { toggleClipSelection(clip.id); selectTrack(track.id); return }
    const keepGroup = selected.has(clip.id) && selected.size > 1
    selectTrack(track.id)
    if (!keepGroup) selectClip(clip.id)
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const x = e.clientX - rect.left
    // warp editing: a double-click on the waveform sets a marker (handled on the clip)
    const edge = Math.min(HANDLE, width / 3)
    const kind: ClipDrag['kind'] = x < edge ? 'trimL' : x > width - edge ? 'trimR' : 'move'
    const group = keepGroup && kind === 'move'
      ? new Map(project.tracks.flatMap((t) => t.clips.filter((c) => selected.has(c.id)).map((c) => [c.id, c.startTime] as [string, number])))
      : undefined
    drag.current = { kind, trackId: track.id, clipId: clip.id, startX: e.clientX, startY: e.clientY, orig: { ...clip }, moved: false, group, copy: kind === 'move' && e.altKey }
  }

  const clipDoubleClick = (e: React.MouseEvent, track: Track, clip: Clip, width: number): void => {
    e.stopPropagation()
    if (clip.audioFile && warpClip === clip.id) {
      const x = e.clientX - (e.currentTarget as HTMLElement).getBoundingClientRect().left
      const local = (x / width) * clip.duration
      addWarpMarker(track.id, clip, audioClipMapping(clip, project).sourceAt(local))
      return
    }
    if (clip.audioFile) return
    selectTrack(track.id)
    selectClip(clip.id)
    setActiveView('piano-roll')
  }

  // a double-click on a group makes the group's own row large: every stem bar in it with a big waveform.
  // Another double-click brings it back to its normal height. The group stays as it is (open or closed).
  const openGroup = (group: Track, trackId?: string, clipId?: string): void => {
    const real = useProjectStore.getState().project.tracks.find((t) => t.id === group.id)
    const kids = useProjectStore.getState().project.tracks.filter((t) => t.parentId === group.id).length
    const big = groupBigHeight(kids)
    updateTrack(group.id, { height: (real?.height ?? 0) >= big ? undefined : big })
    if (trackId) { selectTrack(trackId); selectClip(clipId ?? null) }
    // no scrolling: the row grows downwards where it is, so a second double-click lands on it again
  }

  const laneDoubleClick = async (e: React.MouseEvent, track: Track): Promise<void> => {
    const beat = snap(beatAt(e.clientX), false)
    seek(Math.max(0, snapBeat(beatAt(e.clientX), e.altKey)))       // double-click anywhere: the playhead jumps there
    if (NOTE_TYPES.includes(track.type)) {
      const bar = barAt(project, beat)
      addClip(track.id, { startTime: bar.beat, duration: bar.length, notes: [], name: 'MIDI clip' })
      const t = useProjectStore.getState().project.tracks.find((x) => x.id === track.id)
      const created = t?.clips[t.clips.length - 1]
      if (created) { selectClip(created.id); selectTrack(track.id); setActiveView('piano-roll') }
    }
  }

  // drag a frame on empty lanes: selects every clip it touches (Ctrl/Shift: adds to the selection)
  // the scissors: a click cuts the clip there; dragging marks a range (over one or more tracks) that is cut out
  // at both ends, so it becomes its own clip(s), selected. On the grid (zoomed in: magnetic), Alt: exactly.
  // After the cut the pointer is back (no Esc needed).
  const startScissors = (e: React.PointerEvent, on?: { trackId: string; clip: Clip }): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    const rect = lanesRef.current!.getBoundingClientRect()
    const x0 = e.clientX - rect.left
    const y0 = e.clientY - rect.top
    let moved = false
    // the tracks under the range, and the range as it will be cut (on the grid): shown over the whole track height
    const span = (x1: number, y1: number, alt: boolean): { a: number; b: number; ids: string[]; top: number; bottom: number } => {
      const a = Math.max(0, snap(Math.min(x0, x1) / beatWidth, alt))
      const b = snap(Math.max(x0, x1) / beatWidth, alt)
      const [ya, yb] = [Math.min(y0, y1), Math.max(y0, y1)]
      const ids: string[] = []; let top = Infinity; let bottom = -Infinity
      rows.forEach((r, i) => { if (r.kind === 'track' && tops[i + 1] > ya && tops[i] <= yb) { ids.push(r.track.id); top = Math.min(top, tops[i]); bottom = Math.max(bottom, tops[i + 1]) } })
      return { a, b, ids, top: Number.isFinite(top) ? top : ya, bottom: Number.isFinite(bottom) ? bottom : yb }
    }
    trackPointer((ev) => {
      const x1 = ev.clientX - rect.left
      const y1 = ev.clientY - rect.top
      if (!moved && Math.abs(x1 - x0) < 4) return
      moved = true
      const sp = span(x1, y1, ev.altKey)
      setCutRange({ a: sp.a, b: sp.b, top: sp.top, bottom: sp.bottom })
    }, (ev) => {
      setCutRange(null)
      ;(document.activeElement as HTMLElement | null)?.blur?.()      // the keys (Delete) go to the Studio
      const st = useProjectStore.getState()
      if (!moved) {
        if (!on) return
        const at = snap(x0 / beatWidth, ev.altKey)
        const c = on.clip
        if (at > c.startTime + 1e-6 && at < c.startTime + c.duration - 1e-6 && st.splitClip(on.trackId, c.id, at)) setMessage(tr('Cut.'))
        useUIStore.getState().setTool('pointer')
        return
      }
      const { a, b, ids: trackIds } = span(ev.clientX - rect.left, ev.clientY - rect.top, ev.altKey)
      if (b - a < 1e-6) { useUIStore.getState().setTool('pointer'); return }
      const cutAt = (trackId: string, at: number): void => {
        const t = useProjectStore.getState().project.tracks.find((x) => x.id === trackId)
        const c = t?.clips.find((x) => at > x.startTime + 1e-6 && at < x.startTime + x.duration - 1e-6)
        if (c) useProjectStore.getState().splitClip(trackId, c.id, at)
      }
      for (const id of trackIds) { cutAt(id, a); cutAt(id, b) }
      const inside = useProjectStore.getState().project.tracks.filter((t) => trackIds.includes(t.id))
        .flatMap((t) => t.clips.filter((c) => c.startTime >= a - 1e-6 && c.startTime + c.duration <= b + 1e-6).map((c) => c.id))
      if (inside.length) { selectClips(inside); setCutOut(inside) }
      useUIStore.getState().setTool('pointer')
    })
  }

  const startFrame = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    const rect = lanesRef.current!.getBoundingClientRect()
    const x0 = e.clientX - rect.left
    const y0 = e.clientY - rect.top
    const add = e.ctrlKey || e.shiftKey
    const before = add ? [...useProjectStore.getState().selectedClipIds] : []
    let moved = false
    trackPointer((ev) => {
      const x1 = ev.clientX - rect.left
      const y1 = ev.clientY - rect.top
      if (!moved && Math.abs(x1 - x0) + Math.abs(y1 - y0) < 4) return
      moved = true
      setFrame({ x0, y0, x1, y1 })
      const [bx0, bx1] = [Math.min(x0, x1) / beatWidth, Math.max(x0, x1) / beatWidth]
      const [ya, yb] = [Math.min(y0, y1), Math.max(y0, y1)]
      const ids: string[] = []
      rows.forEach((r, i) => {
        if (r.kind !== 'track' || tops[i + 1] < ya || tops[i] > yb) return
        for (const c of r.track.clips) if (c.startTime < bx1 && c.startTime + c.duration > bx0) ids.push(c.id)
      })
      selectClips([...new Set([...before, ...ids])])
    }, (ev) => {
      setFrame(null)
      if (moved) return
      if (!add) selectClip(null)
      // a click (no drag) on an empty place: the playhead jumps there (snapped to the grid, Alt: free)
      seek(Math.max(0, snapBeat(x0 / beatWidth, ev.altKey)))
    })
  }

  // ── drag and drop of files from the desktop ────────────────────────────────

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    setDropping(false)
    const files = [...e.dataTransfer.files].filter((f) => /\.(wav|mp3|flac|ogg|opus|m4a|aif|aiff|mid|midi)$/i.test(f.name))
    const paths = files.map((f) => (f as File & { path?: string }).path).filter((p): p is string => !!p)
    if (!paths.length) { setMessage(tr('Drop audio files (wav, mp3, flac, ogg, m4a, aiff) or MIDI files (.mid).')); return }
    const lanes = lanesRef.current
    const beat = lanes ? snap(beatAt(e.clientX), false) : 0
    const row = lanes ? rowAt(e.clientY) : undefined
    const problems = await importAudioFiles(paths, { trackId: row?.track.id, startBeat: beat })
    setMessage(problems.length ? problems.join(' ') : null)
  }

  // ── view ───────────────────────────────────────────────────────────────────

  // with a panel below (mixer, piano roll, ...) the Studio takes the rest of the height; the line between them moves it
  const empty = project.tracks.length === 0
  const selectedAudioClip = (() => {
    const id = useProjectStore.getState().selectedClipId
    for (const t of project.tracks) {
      const c = t.clips.find((x) => x.id === id && x.audioFile)
      if (c) return { trackId: t.id, clip: c }
    }
    return null
  })()
  const run = async (label: string, fn: () => Promise<string | null> | string | null): Promise<void> => {
    setBusy(label); setMessage(null)
    try { const m = await fn(); if (m) setMessage(tr(m)) } catch (e) { setMessage((e as Error).message) }
    setBusy(null)
  }
  const loop = project.loop
  const returns = project.returns ?? []
  const lanesHeight = tops[rows.length] ?? 0
  const childCount = (g: Track): number => project.tracks.filter((t) => t.parentId === g.id).length

  const menuTrack = project.tracks.find(t => t.id === menu?.trackId)
  const regions = menuTrack?.clips.filter(c => c.audioFile) ?? []
  const region = regions.find(c => c.id === menu?.clipId) ?? (menu?.kind === 'track' ? regions.find(c => selectedClipIds.includes(c.id)) ?? regions[0] : undefined)
  const [sourceId, setSourceId] = useState('')
  useEffect(() => { setMessage(null); setMenu(null); setWarpClip(null); setRegionEdit(null); setPopover(null) }, [project.id])
  const source = menu?.kind === 'track' ? regions.find(c => c.id === sourceId) ?? region : region
  const separate = (trackId: string, clipId: string): void => {
    void run(tr('Separating stems'), () => splitIntoStems(trackId, clipId, (pct, text) => setBusy(`${tr('Separating stems')} ${Math.floor(pct)}% · ${text}`)))
  }
  const pending = useStemHandoff(s => s.pending)
  useEffect(() => {
    if (!pending || busy) return
    const request = useStemHandoff.getState().take()
    if (!request) return
    const projectId = project.id
    void run(tr('Separating stems'), async () => {
      const problems = await importAudioFiles([request.path], { noBeatMatch: true })
      const st = useProjectStore.getState()
      if (problems.length || st.project.id !== projectId || !st.selectedTrackId || !st.selectedClipId) return problems.join(' ')
      return splitIntoStems(st.selectedTrackId, st.selectedClipId, (pct, text) => setBusy(`${Math.floor(pct)}% · ${text}`))
    })
  }, [pending, busy])
  const menuRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!menu) { setSourceId(''); return }
    const el = menuRef.current!
    el.style.left = `${Math.max(6, Math.min(menu.x, window.innerWidth - el.offsetWidth - 8))}px`
    el.style.top = `${Math.max(6, Math.min(menu.y, window.innerHeight - el.offsetHeight - 8))}px`
    if (menu.kind === 'arrangement') el.querySelector('button')?.focus({ preventScroll: true })
  }, [menu])
  const importFiles = async (): Promise<void> => setMessage((await pickAndImport({ trackId: selectedTrackId ?? undefined })).join(' ') || null)
  const showInspector = (id: string): void => { selectTrack(id); useUIStore.setState({ sidebarOpen: true }) }

  const dropTrack = (id: string, target: Track): void => {
    const byId = new Map(project.tracks.map(t => [t.id, t]))
    const source = byId.get(id)
    if (!source || source.id === target.id) return
    const seen = new Set([id])
    for (let ancestor: Track | undefined = target; ancestor; ancestor = visualParent(ancestor, byId)) {
      if (seen.has(ancestor.id)) return
      seen.add(ancestor.id)
    }
    const grouping = target.type === 'group' && !isArrangementTrack(source.type) && source.type !== 'group'
    const folderId = target.type === 'folder' ? target.id : grouping ? undefined : target.folderId
    const canJoinAudioGroup = source.type !== 'group' && !isArrangementTrack(source.type)
    let parentId = source.parentId
    if (grouping) parentId = target.id
    else if (canJoinAudioGroup && !folderId && !source.folderId) parentId = target.parentId
    const tracks = project.tracks.filter(t => t.id !== id).map(t =>
      (t.id === folderId || (grouping && t.id === parentId)) && t.collapsed ? { ...t, collapsed: false } : t)
    tracks.splice(project.tracks.findIndex(t => t.id === target.id), 0, { ...source, folderId, parentId })
    updateProject({ tracks })
  }

  const arrangementMenu = (e: React.MouseEvent, track: Track, region?: ArrangementRegion): void => {
    e.preventDefault(); e.stopPropagation()
    const st = useProjectStore.getState()
    const selection = st.arrangementSelection
    const selected = selection?.kind === 'regions' ? selection.regions : []
    const regions = region && selected.some(item => item.trackId === track.id && item.id === region.id)
      ? selected : region ? [{ trackId: track.id, id: region.id }] : []
    st.selectArrangement(regions.length ? { kind: 'regions', regions } : null, track.id)
    setMenu({ x: e.clientX, y: e.clientY, kind: 'arrangement', trackId: track.id, clipId: region?.id,
      beat: region?.beat ?? Math.max(0, snap(beatAt(e.clientX), e.altKey)) })
  }

  const arrangementOptions = (track: Track, target: { beat?: number; clipId?: string }): Array<{ label: string; run: () => void; danger?: boolean }> => {
    const edit = { trackId: track.id, beat: target.beat ?? 0, id: target.clipId }
    if (target.clipId) {
      return [
        { label: track.type === 'chord' ? 'Open Chord Editor…' : 'Edit card…', run: () => setRegionEdit(edit) },
        { label: 'Copy', run: () => { copySelection() } },
        { label: 'Delete', danger: true, run: () => { markStep(); deleteSelection() } }
      ]
    }
    const actions = track.type === 'chord' ? [{ label: 'Add chord…', run: () => setRegionEdit(edit) }] : [
      { label: 'Add note…', run: () => setRegionEdit(edit) },
      { label: 'Add lyrics…', run: () => setRegionEdit({ ...edit, lyrics: true }) }
    ]
    if (canPasteArrangementRegions(track.type)) actions.push({
      label: 'Paste here',
      run: () => { markStep(); const message = pasteClipboard(edit.beat, track.id); if (message) setMessage(tr(message)) }
    })
    return actions
  }

  // ── one row: header on the left, lane on the right ──
  const renderRow = (row: Row, i: number): React.ReactElement => {
    const h = rowHeight(row, trackZoom)
    const track = row.track
    const addRegion = (): void => {
      selectTrack(track.id); selectClip(null)
      setRegionEdit({ trackId: track.id, beat: Math.max(0, snap(useAudioStore.getState().currentBeat, false)) })
    }
    const isSel = selectedTrackId === track.id && row.kind === 'track'
    let header: React.ReactNode
    let lane: React.ReactNode
    if (row.kind === 'auto') {
      header = <AutomationHeader track={track} param={row.param} min={row.min} />
      lane = <AutomationLane track={track} param={row.param} beatWidth={beatWidth} min={row.min} />
    } else if (row.kind === 'fx') {
      header = <FxHeader track={track} />
      lane = <FxLane track={track} />
    } else if (row.kind === 'take') {
      header = <TakeHeader track={track} lane={row.lane} />
      lane = row.lane.clips.map((clip) => {
        const width = Math.max(6, clip.duration * beatWidth)
        return (
          <div key={clip.id}
            onPointerDown={(e) => { if (e.button === 0) { e.stopPropagation(); promoteTake(track.id, row.lane.id, clip.id); setMessage(`${row.lane.name} now plays on ${track.name}.`) } }}
            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, kind: 'take', trackId: track.id, clipId: clip.id, laneId: row.lane.id }) }}
            title={tr('Click: use this take on the track (comping)')}
            style={{ position: 'absolute', left: clip.startTime * beatWidth, top: 4, width, height: TAKE_HEIGHT - 8, background: `${track.color}22`, border: `1px dashed ${track.color}aa`, borderRadius: 4, overflow: 'hidden', cursor: 'pointer' }}>
            {clip.audioFile && <Waveform clip={clip} color={track.color} height={TAKE_HEIGHT - 10} width={width} warpEdit={false} trackId={track.id} />}
            <span style={{ position: 'relative', fontSize: 10, color: '#fff', padding: '1px 6px', pointerEvents: 'none' }}>{clip.name}</span>
          </div>
        )
      })
    } else if (isArrangementTrack(track.type)) {
      const folder = track.type === 'folder'
      const label = track.type === 'chord' ? 'Add chord' : 'Add note or lyrics'
      const kids = project.tracks.filter(t => t.folderId === track.id)
      header = <>
        <button className="track-symbol" style={{ color: track.color }}
          draggable onDragStart={e => { e.dataTransfer.setData('text/ams-track', track.id); e.dataTransfer.effectAllowed = 'move' }}
          title={tr('Drag to change the order of the tracks')}
          aria-label={track.name}
          onClick={e => {
            if (folder) return
            e.stopPropagation()
            addRegion()
          }}><Icon name={track.type} size={23} /></button>
        <div className="arrangement-track-head">
          {folder && <button className="btn btn-ghost" aria-expanded={!track.collapsed}
            aria-label={tr(track.collapsed ? 'Expand folder' : 'Collapse folder')}
            onClick={e => { e.stopPropagation(); updateTrack(track.id, { collapsed: !track.collapsed }) }}>{track.collapsed ? '▸' : '▾'}</button>}
          {renaming === track.id ? <input autoFocus defaultValue={track.name}
            onBlur={e => { updateTrack(track.id, { name: e.target.value.trim() || track.name }); setRenaming(null) }}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setRenaming(null) }} />
            : <b onDoubleClick={() => setRenaming(track.id)} title={track.name}>{track.name}</b>}
          {!folder && <button className="btn btn-ghost" aria-label={tr(label)} title={tr(label)}
            onClick={e => {
              e.stopPropagation()
              addRegion()
            }}><Icon name="plus" size={14} /></button>}
        </div>
        {folder && h >= 46 && <span className="folder-track-count">{folderSummary(kids.length)}</span>}
      </>
      lane = folder ? <div className="folder-lane" /> : <ArrangementLane track={track} beatWidth={beatWidth} edit={setRegionEdit}
        menu={(e, region) => arrangementMenu(e, track, region)} preview={arrangementDrag} setPreview={setArrangementDrag}
        trackAt={y => { const row = rowAt(y); return row?.kind === 'track' ? row.track : undefined }} />
    } else {
      const isGroup = track.type === 'group'
      header = (
        <>
          <button className="track-symbol" style={{ color: track.color }} title={tr(track.aiPlayer ? 'Edit AI Instrument' : track.instrument ? 'Open the plugin window' : track.type === 'midi' ? 'Instrument' : 'Inspector')}
            onClick={e => {
              e.stopPropagation(); showInspector(track.id)
              if (track.aiPlayer) editPlayer(track.id)
              else if (track.instrument) void openPlugin(track.instrument, track.name)
              else if (track.type === 'midi') requestAnimationFrame(() => {
                const select = document.querySelector<HTMLSelectElement>('.inspector .instrument-select')
                select?.focus()
                try { select?.showPicker?.() } catch { /* focus still enables keyboard selection */ }
              })
            }}>
            <Icon name={track.aiPlayer ? 'ai' : isGroup ? 'group' : track.type === 'midi' ? 'midi' : 'audio'} size={25} />
            <small>{String(project.tracks.findIndex(t => t.id === track.id) + 1).padStart(2, '0')}</small>
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            {isGroup ? (
              <span onClick={(e) => { e.stopPropagation(); updateTrack(track.id, { collapsed: !track.collapsed }) }} title={track.collapsed ? tr('Show the tracks of this group') : tr('Hide the tracks of this group')}
                style={{ cursor: 'pointer', color: 'var(--text-muted)', fontSize: 10, width: 10 }}>{track.collapsed ? '▶' : '▼'}</span>
            ) : (
              <span draggable onDragStart={(e) => { e.dataTransfer.setData('text/ams-track', track.id); e.dataTransfer.effectAllowed = 'move' }} onClick={(e) => e.stopPropagation()}
                title={tr('Drag to change the order of the tracks')} style={{ cursor: 'grab', color: 'var(--text-muted)', fontSize: 11, userSelect: 'none' }}>⋮⋮</span>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              {renaming === track.id ? (
                <input autoFocus defaultValue={track.name} style={{ width: '100%', fontSize: 12 }}
                  onBlur={(e) => { updateTrack(track.id, { name: e.target.value.trim() || track.name }); setRenaming(null) }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); e.stopPropagation() }} />
              ) : (
                <div className="track-title" onDoubleClick={() => setRenaming(track.id)} title={`${track.name} · ${tr('Double-click to rename')}`}
                  style={{ fontSize: 12.5, fontWeight: 650, color: 'var(--text-primary)', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>{track.name}</div>
              )}
            </div>
          </div>
          {/* row 1 above: name; row 2: type, ● M S and ⋯ (the rest: FX, channel, automation, takes, delete); row 3: fader, dB, pan */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
            <span style={{ flex: 1, minWidth: 0, fontSize: 9.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              title={isGroup ? `group · ${childCount(track)} tracks` : track.instrument?.vst ? `${track.type} · ${track.instrument.vst.name}` : track.type}>
              {isGroup ? `${tr('Group')} · ${childCount(track)}` : track.aiPlayer ? `AI · ${tr(players[track.aiPlayer])}` : track.type === 'midi' ? track.instrument?.vst?.name ?? (track.program === undefined ? tr(TIMBRES.find(t => t.id === track.sound)?.label ?? 'Built-in synth') : `GM ${track.program + 1}`) : tr('Audio')}
              {track.takes?.length ? ` · ${track.takes.length} takes` : ''}
            </span>
            {isGroup && (
              <button onClick={(e) => { e.stopPropagation(); openGroup(track) }} style={{ ...tinyBtn, width: 22, height: 20, color: track.height !== undefined ? 'var(--accent-light)' : 'var(--text-muted)' }}
                title={tr('Show the stems large / normal (or double-click the group)')}>⇕</button>
            )}
            {!isGroup && (
              // record arm: the recording (Record button, Ctrl+R) goes to this track; only one track is armed
              <SquareBtn on={!!track.armed} onColor={isRecording ? '#dc2626' : '#b91c1c'} color="#ef4444" glow={!!track.armed && isRecording}
                title={track.armed ? tr('Armed for recording: Record (Ctrl+R) records on this track. Click to disarm') : tr('Arm for recording: Record (Ctrl+R) records on this track')}
                onClick={() => { for (const t of project.tracks) if (t.armed && t.id !== track.id) updateTrack(t.id, { armed: false }); updateTrack(track.id, { armed: !track.armed }); selectTrack(track.id) }}>●</SquareBtn>
            )}
            <SquareBtn on={!!track.muted} onColor="#b45309" title={tr('Mute')} onClick={() => updateTrack(track.id, { muted: !track.muted })}>M</SquareBtn>
            <SquareBtn on={!!track.soloed} onColor="#0e7490" title={tr('Solo')} onClick={() => updateTrack(track.id, { soloed: !track.soloed })}>S</SquareBtn>
            {(track.fx?.length ?? 0) > 0 && (
              <button onClick={(e) => { e.stopPropagation(); updateTrack(track.id, { showFx: !track.showFx }) }} title={tr('Effects of this track (EQ, compressor, delay, reverb, filter)')}
                style={{ ...tinyBtn, width: 22, height: 20, color: track.showFx ? 'var(--accent-light)' : '#22c55e' }}>FX</button>
            )}
            <button onClick={(e) => { e.stopPropagation(); selectTrack(track.id); setMenu({ x: e.clientX, y: e.clientY, kind: 'track', trackId: track.id }) }}
              title={tr('More: effects, channel, automation, takes, colour, delete')} style={{ ...tinyBtn, width: 22, height: 20, fontSize: 12 }}>⋯</button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
            {canRecordAudio(track) && <TrackInput track={track} />}
            <input type="range" min={0} max={1} step={0.01} value={track.volume} title={`${tr('Volume')}: ${dbOf(track.volume)} dB`} onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => { e.stopPropagation(); updateTrack(track.id, { volume: 0.8 }) }}
              onChange={(e) => updateTrack(track.id, { volume: parseFloat(e.target.value) })} style={{ flex: 1, minWidth: 40, accentColor: track.color }} />
            <span style={{ fontSize: 10, fontFamily: 'ui-monospace, Consolas, monospace', color: 'var(--text-secondary)', width: 38, textAlign: 'right', flexShrink: 0 }}>{dbOf(track.volume)}</span>
            <PanKnob value={track.pan ?? 0} color={track.color} onChange={(v) => updateTrack(track.id, { pan: v })} />
          </div>
          <div style={{ position: 'absolute', right: 3, top: 6, bottom: 6, width: 4 }}><MiniMeter id={track.id} vertical /></div>
        </>
      )
      const kids = isGroup ? project.tracks.filter((t) => t.parentId === track.id) : []
      // bars fill the height of the group lane: one row per track of the group
      const barH = kids.length ? Math.max(4, Math.floor((h - 10) / kids.length) - 2) : 0
      lane = isGroup
        ? kids.flatMap((t, k) => t.clips.map((c) => (
          // a group shows the clips of its tracks as bars; double-click: the group opens with all its tracks large (again: normal height)
          <div key={c.id} title={`${t.name} · ${tr('double-click: show the tracks with their waveforms')}`}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => { e.stopPropagation(); openGroup(track, t.id, c.id) }}
            style={{ position: 'absolute', left: c.startTime * beatWidth, width: Math.max(2, c.duration * beatWidth), top: 5 + k * (barH + 2), height: barH, background: `${t.color}55`, border: `1px solid ${t.color}`, boxSizing: 'border-box', borderRadius: 3, overflow: 'hidden', cursor: 'pointer' }}>
            {c.audioFile && barH >= 12 && <Waveform clip={c} color={t.color} height={barH - 2} width={Math.max(2, c.duration * beatWidth)} warpEdit={false} trackId={t.id} />}
            {barH >= 14 && <span style={{ position: 'relative', fontSize: 9, color: '#fff', padding: '0 4px', pointerEvents: 'none', whiteSpace: 'nowrap', textShadow: '0 0 3px #000' }}>{t.name}</span>}
          </div>
        )))
        : <>{renderClips(track)}<LiveTake trackId={track.id} beatWidth={beatWidth} height={h} /></>
    }
    return (
      <div key={`${row.kind}-${track.id}-${row.kind === 'take' ? row.lane.id : row.kind === 'auto' ? row.param : ''}`} style={{ display: 'flex', height: h, position: 'relative' }}>
        {row.kind === 'track' && (
          // the lower edge of the track: drag to make it higher or lower, double-click for the normal height
          <div title={tr('Drag: track height · double-click: normal height')}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.preventDefault(); e.stopPropagation()
              const y0 = e.clientY, h0 = h
              trackPointer((ev) => updateTrack(track.id, { height: Math.round(Math.max(TRACK_MIN_HEIGHT, Math.min(track.type === 'group' ? GROUP_MAX_HEIGHT : TRACK_MAX_HEIGHT, (h0 + ev.clientY - y0) / trackZoom))) }))
            }}
            onDoubleClick={(e) => { e.stopPropagation(); updateTrack(track.id, { height: undefined }) }}
            style={{ position: 'absolute', left: 0, right: 0, bottom: -3, height: 7, cursor: 'ns-resize', zIndex: 6 }} />
        )}
        <div
          className={row.kind === 'track' ? `track-header${isArrangementTrack(track.type) ? ' arrangement-track-header' : ''}${isSel ? ' chosen' : ''}${h < 65 ? ' compact' : ''}${h < 46 ? ' miniature' : ''}` : undefined}
          onContextMenu={row.kind === 'track' ? (e) => { e.preventDefault(); selectTrack(track.id); if (!track.clips.some(c => selected.has(c.id))) selectClip(null); setMenu({ x: e.clientX, y: e.clientY, kind: 'track', trackId: track.id }) } : undefined}
          onClick={row.kind === 'track' ? () => { selectTrack(track.id); selectClip(null) } : undefined}
          onDragOver={(e) => { if (e.dataTransfer.types.includes('text/ams-track')) { e.preventDefault(); e.stopPropagation() } }}
          onDrop={(e) => {
            const id = e.dataTransfer.getData('text/ams-track')
            if (!id || row.kind !== 'track') return
            e.preventDefault(); e.stopPropagation()
            dropTrack(id, track)
          }}
          style={{
            width: HEADER_WIDTH, flexShrink: 0, position: 'sticky', left: 0, zIndex: 4, boxSizing: 'border-box',
            borderBottom: '1px solid var(--border)', borderRight: '1px solid var(--border)', borderLeft: `5px solid ${track.color}`, boxShadow: row.kind === 'track' && track.armed ? `inset 0 0 0 1px ${isRecording ? '#ef4444' : '#ef444466'}` : undefined,
            '--track-indent': row.kind === 'track' ? `${Math.min(5, row.depth) * 12}px` : '0px',
            padding: row.kind === 'track' ? '5px 12px 3px 8px' : 0, cursor: row.kind === 'track' ? 'pointer' : 'default',
            // always opaque: the selected colour is see-through in some looks, and clips scrolled under the header showed
            // through it (owner: a clicked clip covered the track header)
            backgroundColor: row.kind === 'track' ? (track.type === 'group' ? 'var(--bg-panel)' : 'var(--bg-secondary)') : 'var(--bg-primary)',
            backgroundImage: isSel ? 'linear-gradient(var(--bg-hover), var(--bg-hover))' : undefined
          } as React.CSSProperties}>
          {row.kind === 'track' && (
            <div title={tr('Track colour: click to change')} onClick={(e) => { e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, kind: 'track', trackId: track.id }) }}
              style={{ position: 'absolute', left: -3, top: 0, bottom: 0, width: 7, cursor: 'pointer', zIndex: 2 }} />
          )}
          {header}
        </div>
        <div
          data-lane={track.id}
          onContextMenu={row.kind === 'track' ? e => { e.preventDefault(); selectTrack(track.id); if (!track.clips.some(c => selected.has(c.id))) selectClip(null); setMenu({ kind: 'track', trackId: track.id, x: e.clientX, y: e.clientY }) } : undefined}
          onDoubleClick={row.kind === 'track' ? (e) => { if (e.target !== e.currentTarget) return; if (track.type === 'group') openGroup(track); else if (track.type === 'folder') updateTrack(track.id, { collapsed: !track.collapsed }); else if (!isArrangementTrack(track.type)) void laneDoubleClick(e, track) } : undefined}
          onPointerDown={row.kind === 'track' ? (e) => { if (e.target === e.currentTarget) { selectTrack(track.id); if (useUIStore.getState().tool === 'scissors') startScissors(e); else startFrame(e) } } : undefined}
          style={{ flex: 1, position: 'relative', zIndex: 1, borderBottom: '1px solid var(--border)', background: isSel ? 'color-mix(in srgb, var(--accent) 5%, transparent)' : 'transparent' }}>
          {lane}
        </div>
      </div>
    )
    void i
  }

  const renderClips = (track: Track): React.ReactNode => {
    const audio = track.clips.filter((c) => c.audioFile)
    const th = trackHeight(track, trackZoom)
    return (
      <>
        {track.clips.map((clip) => {
          const width = Math.max(6, clip.duration * beatWidth)
          const sel = selected.has(clip.id)
          const missing = !!clip.audioFile && failedFiles.has(clip.audioFile)
          const warpEdit = warpClip === clip.id
          return (
            <div key={clip.id} className={`region${sel ? ' chosen' : ''}`}
              onPointerDown={(e) => startDrag(e, track, clip, width)}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); selectTrack(track.id); if (!selected.has(clip.id)) selectClip(clip.id); setMenu({ x: e.clientX, y: e.clientY, kind: 'clip', trackId: track.id, clipId: clip.id }) }}
              onDoubleClick={(e) => clipDoubleClick(e, track, clip, width)}
              style={{
                position: 'absolute', left: clip.startTime * beatWidth, top: 6, width, height: th - 12, boxSizing: 'border-box',
                background: missing ? 'rgba(239,68,68,0.15)' : `${track.color}${sel ? '44' : '26'}`,
                border: `1px solid ${warpEdit ? '#facc15' : sel ? '#fff' : track.color + 'aa'}`, borderRadius: 5, overflow: 'hidden', cursor: tool === 'scissors' ? 'crosshair' : 'grab', userSelect: 'none'
              }}>
              {/* the clip: a title bar in the track colour, below it the waveform or the notes (0.99.4) */}
              <div className={missing ? undefined : 'clip-bar'} style={{ position: 'absolute', left: 0, right: 0, top: 0, height: CLIP_BAR, background: missing ? 'transparent' : track.muted ? `${track.color}77` : track.color, pointerEvents: 'none' }} />
              <div style={{ position: 'absolute', left: 0, right: 0, top: CLIP_BAR, bottom: 0, pointerEvents: 'none' }}>
                {clip.audioFile && !missing && <Waveform clip={clip} color={track.color} height={Math.max(4, th - 14 - CLIP_BAR)} width={width} warpEdit={warpEdit} trackId={track.id} />}
                {clip.audioFile && !missing && !bufferOf(clip.audioFile) && <span style={{ position: 'sticky', left: 0, display: 'inline-block', padding: '4px 8px', fontSize: 10.5, color: 'var(--text-muted)' }}>{tr('Reading audio files…')}</span>}
                {clip.notes && <MiniNotes clip={clip} color={track.color} height={Math.max(4, th - 14 - CLIP_BAR)} />}
              </div>
              <span className={missing ? undefined : 'clip-title'} style={{ position: 'relative', display: 'block', lineHeight: `${CLIP_BAR}px`, fontSize: 10.5, color: missing ? 'var(--red)' : '#0b0f14', fontWeight: 700, padding: clip.audioFile && !missing ? '0 8px 0 14px' : '0 6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', pointerEvents: 'none' }}>
                {missing ? `Missing: ${clip.name ?? clip.audioFile}` : `${clip.name ?? (clip.notes ? `${clip.notes.length} notes` : 'Clip')}${clip.warpBpm ? ` · synced from ${Math.round(clip.warpBpm)} BPM` : ''}${clip.warpMarkers?.length ? ` · ${clip.warpMarkers.length} warp markers` : ''}`}
              </span>
              <div title={tr('Trim clip start')} style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: Math.min(HANDLE, width / 3), cursor: 'ew-resize' }} />
              <div title={tr('Trim clip end')} style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: Math.min(HANDLE, width / 3), cursor: 'ew-resize' }} />
              {clip.audioFile && !missing && width >= 40 && th >= 40 && <ClipHandles clip={clip} width={width} height={th - 14} beatWidth={beatWidth} bpm={bpm}
                onGrab={(e, kind) => { e.stopPropagation(); if (e.button !== 0) return; selectTrack(track.id); selectClip(clip.id)
                  drag.current = { kind, trackId: track.id, clipId: clip.id, startX: e.clientX, startY: e.clientY, orig: { ...clip }, moved: false, h: th - 14 } }}
                onReset={(kind) => updateClip(track.id, clip.id, kind === 'gain' ? { gain: 1 } : { [kind]: 0 })} />}
            </div>
          )
        })}
        {/* crossfades: where two audio clips overlap */}
        {audio.flatMap((a) => audio.filter((b) => b.startTime > a.startTime && b.startTime < a.startTime + a.duration).map((b) => {
          const from = b.startTime
          const to = Math.min(a.startTime + a.duration, b.startTime + b.duration)
          return (
            <svg key={`x${a.id}${b.id}`} style={{ position: 'absolute', left: from * beatWidth, top: 6, width: Math.max(2, (to - from) * beatWidth), height: th - 12, pointerEvents: 'none', zIndex: 3 }} viewBox="0 0 100 100" preserveAspectRatio="none">
              <title>{tr('Crossfade')}</title>
              <path d="M0,100 L100,0 M0,0 L100,100" stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" opacity={0.8} />
            </svg>
          )
        }))}
      </>
    )
  }

  const clipInspector = (sel: { trackId: string; clip: Clip }): React.ReactElement => (
    <ClipInspector trackId={sel.trackId} clip={sel.clip} bpm={bpm} warpEdit={warpClip === sel.clip.id} onWarpEdit={(on) => setWarpClip(on ? sel.clip.id : null)} />
  )

  const toolbarBtn = (label: string, title: string, onClick: () => void, active = false, disabled = false): React.ReactElement => (
    <button className={`btn ${active ? 'btn-primary' : 'btn-ghost'}`} style={tb} title={tr(title)} disabled={disabled} onClick={onClick}>{tr(label)}</button>
  )

  return (
    <div
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true) } }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => void onDrop(e)}
      style={{ display: 'flex', flexDirection: 'column', background: 'var(--bg-primary)', borderBottom: '1px solid var(--border)', position: 'relative', flex: 1, minHeight: 0 }}
    >
      {/* toolbar: one row, the functions in groups (0.99.4) */}
      <div className="studio-toolbar" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, padding: '5px 8px', borderBottom: '1px solid var(--border)', background: 'var(--bg-secondary)', flexShrink: 0 }}>
        <ToolGroup>
          <button className="btn btn-primary" title={tr('New Tracks') + ' (⌥⌘N / Ctrl+Alt+N)'} onClick={() => newTracks()}><Icon name="plus" />{tr('Track')}</button>
          <button className="btn btn-ghost" title={tr('Import audio…')} onClick={importFiles}><Icon name="import" />{tr('Import')}</button>
        </ToolGroup>
        <ToolGroup>
          <button className={`btn ${tool === 'pointer' ? 'btn-primary' : 'btn-ghost'}`} style={{ ...tb, padding: '2px 7px' }} title={tr('Pointer: select, move and trim clips')} onClick={() => setTool('pointer')}><Icon name="pointer" /></button>
          <button className={`btn ${tool === 'scissors' ? 'btn-primary' : 'btn-ghost'}`} style={{ ...tb, padding: '2px 7px' }} title={tr('Scissors: click a clip to cut it there, or drag over a range (also over several tracks) to cut it out as its own clip. On the grid; Alt: exactly. Afterwards the pointer is back.')} onClick={() => setTool(tool === 'scissors' ? 'pointer' : 'scissors')}><Icon name="scissors" /></button>
          <SnapButton />
        </ToolGroup>
        <ToolGroup><GridControls noSnap /></ToolGroup>
        <ToolGroup><CountInSelect /></ToolGroup>
        <ToolGroup>
          {toolbarBtn('+ Marker', 'Add a marker at the playhead (Cubase: Insert). Right-click the ruler for time signatures.', addMarkerAtPlayhead)}
          {toolbarBtn('Tempo', 'Show / hide the tempo track (tempo changes during the song)', () => updateProject({ showTempoTrack: !showTempo }), showTempo)}
          {toolbarBtn('Time signature', 'Show / hide the time signature track', () => updateProject({ showSignatureTrack: !showSignature }), showSignature)}
        </ToolGroup>
        <span style={{ flex: 1 }} />
        <ToolGroup label={tr('Zoom')}>
          <ZoomSlider axis="y" label="All track heights" value={trackZoom} min={0.5} max={3} set={value => zoomAt('y', value / trackZoom)} />
          <button type="button" className={`btn ${verticalPinch ? 'btn-primary' : 'btn-ghost'}`} style={tb} aria-pressed={verticalPinch}
            title={tr('Pinch over the Studio to zoom track heights. Shift + pinch and Option + two-finger scroll also zoom vertically.')}
            onClick={() => useUIStore.setState({ studioVerticalPinch: !verticalPinch })}>
            {tr('Vertical pinch')}
          </button>
          <button className="btn btn-ghost" style={{ ...tb, padding: '2px 7px' }} title={tr('Zoom out (Ctrl + wheel)')} onClick={() => setZoom(Math.max(minZoom, +(zoom * 0.8).toFixed(4)))}>−</button>
          <button className="btn btn-ghost" style={{ ...tb, padding: '2px 7px' }} title={tr('Zoom in (Ctrl + wheel)')} onClick={() => setZoom(Math.min(MAX_ZOOM, +(zoom * 1.25).toFixed(4)))}>+</button>
          <button className="btn btn-ghost" style={{ ...tb, padding: '2px 7px' }} title={tr('Show the whole song (and a few bars after its end)')} onClick={() => { setZoom(fitZoom()); if (scrollRef.current) scrollRef.current.scrollLeft = 0 }}>⤢</button>
        </ToolGroup>
        <ToolGroup>
          <select value="" className="studio-more" title={tr('More')} disabled={syncing}
            onChange={async (e) => {
              const v = e.target.value; e.target.value = ''; e.target.blur()
              if (v === 'master') { setShowMasterFx(!showMasterFx); remember('ams-show-master-fx', !showMasterFx) }
              if (v === 'export') window.dispatchEvent(new CustomEvent(EXPORT_EVENT))
              if (v === 'punchIn' || v === 'punchOut') togglePunch(v)
              if (v === 'sync') { setSyncing(true); setMessage(null); await (selAudio.length > 1 ? runSyncSelected(selAudio) : runSyncAll()); setSyncing(false) }
              if (v === 'match' && selectedAudioClip) void useBeatMatch.getState().propose(selectedAudioClip.trackId, selectedAudioClip.clip.id, selectedAudioClip.clip.audioFile!, selectedAudioClip.clip.name ?? 'Audio', false, true)
            }}>
            <option value="">⋯</option>
            <option value="master">{showMasterFx ? '✓ ' : ''}{tr('Master FX')}</option>
            <option value="export">{tr('Export')}</option>
            <option value="punchIn">{project.punchIn ? '✓ ' : ''}{tr('Punch in')}</option>
            <option value="punchOut">{project.punchOut ? '✓ ' : ''}{tr('Punch out')}</option>
            <option value="sync" disabled={!project.tracks.some((t) => t.clips.some((c) => c.audioFile))}>{selAudio.length > 1 ? trf('Sync {n} selected to {bpm} BPM', { n: selAudio.length, bpm: project.bpm }) : trf('Sync all to {bpm} BPM', { bpm: project.bpm })}</option>
            <option value="match" disabled={!selectedAudioClip}>{tr('Beat match…')}{selectedAudioClip ? '' : ` (${tr('Select an audio clip first')})`}</option>
          </select>
        </ToolGroup>
      </div>

      {(busy || loadingAudio || retiming || message || notice) && <div className="studio-notice" role="status">
        {busy || (loadingAudio ? tr('Reading audio files…') : retiming ? tr('Adjusting to the new tempo…') : message || notice)}
        {!busy && !loadingAudio && !retiming && <button onClick={() => { setMessage(null); useBeatMatch.getState().setNotice(null) }}>×</button>}
      </div>}
      {showMasterFx && <MasterFxBar />}
      {selectedAudioClip && clipInspector(selectedAudioClip)}
      {cutOut && cutOut.some((id) => project.tracks.some((t) => t.clips.some((c) => c.id === id))) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 10px', borderBottom: '1px solid var(--border)', background: 'rgba(250,204,21,0.12)', fontSize: 12, color: 'var(--text-primary)' }}>
          <b>✂ {trf('Cut out: {n} clip(s), selected.', { n: cutOut.length })}</b>
          <button className="btn btn-primary" style={{ fontSize: 11, padding: '2px 10px', background: 'var(--red)', borderColor: 'var(--red)' }} onClick={() => { useProjectStore.getState().removeClips(cutOut); setCutOut(null) }}>{tr('Delete it')}</button>
          <button className="btn btn-ghost" style={{ fontSize: 11, padding: '2px 10px' }} onClick={() => setCutOut(null)}>{tr('Keep it (move it by dragging)')}</button>
          <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{tr('Or press Delete.')}</span>
        </div>
      )}
      {selectedClipIds.length > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 10px', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)', fontSize: 11, color: 'var(--text-secondary)' }}>
          <b style={{ color: 'var(--text-primary)' }}>{selectedClipIds.length} {tr('clips selected')}</b>
          <span>{tr('Drag one to move all · Delete removes them')}</span>
          {selAudio.length > 1 && (
            <button className="btn btn-primary" style={{ fontSize: 10, padding: '1px 8px' }} disabled={syncing}
              title={tr('Stretch every selected song, loop or stem to the master BPM and start them together: beat 1 of each on the same bar')}
              onClick={async () => { setSyncing(true); setMessage(null); await runSyncSelected(selAudio); setSyncing(false) }}>
              {syncing ? tr('Syncing…') : trf('Sync together ({n})', { n: selAudio.length })}
            </button>
          )}
          <button className="btn btn-ghost" style={{ fontSize: 10, padding: '1px 8px' }} onClick={() => void run('Consolidating', consolidate)} title={tr('Join into one clip (Ableton Ctrl+J)')}>{tr('Consolidate')}</button>
          <button className="btn btn-ghost" style={{ fontSize: 10, padding: '1px 8px' }} onClick={() => loopToSelection()} title={tr('Loop around the selection (Ableton Ctrl+L, Cubase P)')}>{tr('Loop selection')}</button>
          <button className="btn btn-ghost" style={{ fontSize: 10, padding: '1px 8px' }} onClick={() => groupSelectedTracks()} title={tr('Put their tracks into a group track (Ctrl+G)')}>{tr('Group tracks')}</button>
          <button className="btn btn-ghost" style={{ fontSize: 10, padding: '1px 8px' }} onClick={() => selectClip(null)}>{tr('Clear selection')}</button>
        </div>
      )}

      <div style={{ flex: 1, display: 'flex', minHeight: 0, position: 'relative' }}>
        <ViewportCtx.Provider value={viewport}>
        {empty && !returns.length && <div className="start-session">
          <button className="empty-wave" onClick={importFiles} aria-label={tr('Import audio…')}>
            {Array.from({ length: 47 }, (_, i) => <i key={i} style={{ height: 3 + 50 * Math.abs(Math.cos(i * 0.68) * Math.sin(i / 9) * Math.sin(Math.PI * i / 46)) }} />)}
          </button>
          <strong>{tr('Drop audio or MIDI files here')}</strong>
          <button className="btn btn-ghost" onClick={() => newTracks()}><Icon name="plus"/>{tr('New Tracks')} <kbd>{/Mac/.test(navigator.platform) ? '⌥⌘N' : 'Ctrl Alt N'}</kbd></button>
        </div>}
        <div className="tracks-scroll" ref={scrollRef} style={{ flex: 1, overflow: 'auto', position: 'relative' }}>
          <div className="track-grid" style={{ '--beat': `${beatWidth}px`, '--header': `${HEADER_WIDTH}px`, width: HEADER_WIDTH + totalBeats * beatWidth, minHeight: '100%', position: 'relative' } as React.CSSProperties}>
            <div style={{ position: 'absolute', inset: `0 0 0 ${HEADER_WIDTH}px`, pointerEvents: 'none' }}>
              <TimeGrid measures={measures} length={totalBeats} beatWidth={beatWidth} variant="arrangement" />
            </div>
            {/* ruler */}
            <div style={{ display: 'flex', height: RULER_HEIGHT, position: 'sticky', top: 0, zIndex: 5, background: 'var(--bg-secondary)', borderBottom: '1px solid var(--border)' }}>
              <div style={{ width: HEADER_WIDTH, flexShrink: 0, position: 'sticky', left: 0, zIndex: 6, background: 'var(--bg-secondary)', borderRight: '1px solid var(--border)', fontSize: 10, color: 'var(--text-muted)', padding: '3px 8px', boxSizing: 'border-box', lineHeight: 1.6 }}>
                <div className="tracks-title"><strong>{tr('Tracks')}</strong><span>{project.tracks.length}</span>
                  {loop && <button title={tr('Save the loop range as a cycle marker')} onClick={() => addCycleMarkerFromLoop()}>+ {tr('Cycle')}</button>}
                  <button onClick={() => newTracks()} aria-label={tr('New Tracks')}><Icon name="plus" size={18}/></button>
                </div>
              </div>
              <Ruler measures={measures} beatWidth={beatWidth} totalBeats={totalBeats} popover={setPopover} />
            </div>
            {showTempo && (
              <div style={{ display: 'flex', height: TEMPO_HEIGHT, position: 'sticky', top: RULER_HEIGHT, zIndex: 8, background: 'var(--bg-primary)', borderBottom: '1px solid var(--border)' }}>
                <div style={{ width: HEADER_WIDTH, flexShrink: 0, position: 'sticky', left: 0, zIndex: 6, background: 'var(--bg-secondary)', borderRight: '1px solid var(--border)', borderLeft: '3px solid #10b981', fontSize: 11, color: 'var(--text-secondary)', padding: '4px 8px', boxSizing: 'border-box' }}>
                  <b>{tr('Tempo track')}</b><div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{tr('double-click: tempo change')}</div>
                </div>
                <div style={{ flex: 1, position: 'relative' }}><TempoLane beatWidth={beatWidth} popover={setPopover} /></div>
              </div>
            )}

            {showSignature && <div className="signature-row" style={{ height: SIGNATURE_HEIGHT, top: RULER_HEIGHT + (showTempo ? TEMPO_HEIGHT : 0) }}>
              <div className="signature-head" style={{ width: HEADER_WIDTH }}><b>{tr('Time signature track')}</b></div>
              <SignatureLane beatWidth={beatWidth} totalBeats={totalBeats} popover={setPopover} />
            </div>}

            {empty && !returns.length && <div className="empty-tracks">
              <button onClick={() => newTracks()}><Icon name="midi" />{tr('Software Instrument')}</button>
              <button onClick={() => newTracks('audio')}><Icon name="audio" />{tr('Audio track')}</button>
              <button onClick={() => newTracks('ai')}><Icon name="ai" />{tr('AI Instrument')}</button>
            </div>}
            {rows.map(renderRow)}
            {/* room for the "new track" drop zone below the last track, so it does not cover the return tracks */}
            {newTrackHint && returns.length > 0 && <div style={{ height: 48 }} />}
            {returns.map((r) => <ReturnRow key={r.id} r={r} />)}

            {/* the lane area (for coordinates) with bar lines, the loop range, the frame and the playhead */}
            <div ref={lanesRef} style={{ position: 'absolute', left: HEADER_WIDTH, top: lanesTop, width: totalBeats * beatWidth, height: lanesHeight, pointerEvents: 'none', zIndex: 0 }}>
              {loop && <div style={{ position: 'absolute', left: loop.start * beatWidth, width: (loop.end - loop.start) * beatWidth, top: 0, height: '100%', background: loop.enabled ? 'color-mix(in srgb, var(--accent) 8%, transparent)' : 'rgba(148,163,184,0.05)', borderLeft: '1px solid color-mix(in srgb, var(--accent) 50%, transparent)', borderRight: '1px solid color-mix(in srgb, var(--accent) 50%, transparent)' }} />}
              {(project.markers ?? []).map((m) => <div key={m.id} style={{ position: 'absolute', left: m.beat * beatWidth, top: 0, width: 1, height: '100%', background: 'rgba(234,179,8,0.35)' }} />)}
            </div>
            {cutRange && (
              <div style={{ position: 'absolute', left: HEADER_WIDTH + cutRange.a * beatWidth, top: lanesTop + cutRange.top, width: Math.max(1, (cutRange.b - cutRange.a) * beatWidth), height: cutRange.bottom - cutRange.top,
                border: '2px dashed #facc15', background: 'rgba(250,204,21,0.18)', zIndex: 9, pointerEvents: 'none', boxSizing: 'border-box', display: 'flex', alignItems: 'flex-start', justifyContent: 'center' }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#facc15', background: 'rgba(0,0,0,0.55)', padding: '0 5px', borderRadius: 3, marginTop: 2 }}>✂</span>
              </div>
            )}
            {frame && (
              <div style={{ position: 'absolute', left: HEADER_WIDTH + Math.min(frame.x0, frame.x1), top: lanesTop + Math.min(frame.y0, frame.y1), width: Math.abs(frame.x1 - frame.x0), height: Math.abs(frame.y1 - frame.y0), border: '1px solid var(--accent-light)', background: 'color-mix(in srgb, var(--accent) 12%, transparent)', zIndex: 8, pointerEvents: 'none' }} />
            )}
            {newTrackHint && (
              // always there under the last track: drop a clip (or an audio file) here for a new track
              <div style={{ position: 'absolute', left: 0, right: 0, top: lanesTop + lanesHeight + 4, height: 40, borderRadius: 8, display: 'flex', alignItems: 'center', paddingLeft: 16, fontSize: 12, zIndex: 9, pointerEvents: 'none',
                border: `2px dashed ${newTrackHint ? 'var(--accent)' : 'var(--border-mid)'}`, background: newTrackHint ? 'color-mix(in srgb, var(--accent) 12%, transparent)' : 'transparent',
                color: newTrackHint ? 'var(--accent-light)' : 'var(--text-muted)', fontWeight: newTrackHint ? 700 : 400 }}>
                {newTrackHint ? `+ Release here: new ${newTrackHint === 'audio' ? 'audio' : 'MIDI'} track` : tr('+ Drag a clip or an audio file here for a new track')}
              </div>
            )}
            <Playhead scrollRef={scrollRef} beatWidth={beatWidth} annotationRows={annotationRows} />
          </div>
        </div>
        </ViewportCtx.Provider>
      </div>

      {menu && (
        <div ref={menuRef} className="region-menu" onPointerDown={(e) => e.stopPropagation()}
          style={{ position: 'fixed', left: menu.x, top: menu.y, zIndex: 9900, minWidth: 210, background: 'var(--bg-panel)', border: '1px solid var(--border-mid)', borderRadius: 8, padding: 4, boxShadow: '0 8px 24px #000a' }}>
          {menu.kind !== 'take' && region && source && <div className="audio-actions">
            {regions.length > 1 && menu.kind === 'track' ? <select value={source.id} onChange={e => setSourceId(e.target.value)}>
              {regions.map(c => <option key={c.id} value={c.id}>{c.name} · {tr('Beat')} {c.startTime + 1}</option>)}</select> : <small>{source.name ?? menuTrack?.name}</small>}
            <button disabled={!!busy} onClick={() => { setMenu(null); separate(menu.trackId, source.id) }}><Icon name="audio" />{tr('Split into stems')}</button>
            <button disabled={!!busy} onClick={() => { setMenu(null); void run(tr('Audio → MIDI'), () => convertRegion(menu.trackId, source)) }}><Icon name="midi" />{tr('Audio → MIDI')}</button>
            <button disabled={!!busy} onClick={() => { setMenu(null); sendToAudioToMidi(source.audioFile!) }}>{tr('Transcribe full song by instrument…')}</button>
          </div>}
          {menu.kind === 'track' && (
            // the track colour: a palette, and any colour with the last field
            <div style={{ padding: '6px 10px 4px' }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>{tr('Track colour')}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, maxWidth: 200 }}>
                {TRACK_PALETTE.map((c) => (
                  <span key={c} title={c} onClick={() => { updateTrack(menu.trackId, { color: c }); setMenu(null) }}
                    style={{ width: 18, height: 18, borderRadius: 4, background: c, cursor: 'pointer',
                      outline: project.tracks.find((t) => t.id === menu.trackId)?.color === c ? '2px solid #fff' : 'none' }} />
                ))}
                <input type="color" title={tr('Any colour')} value={project.tracks.find((t) => t.id === menu.trackId)?.color ?? '#7c3aed'}
                  onChange={(e) => updateTrack(menu.trackId, { color: e.target.value })}
                  style={{ width: 22, height: 20, padding: 0, border: 'none', background: 'none', cursor: 'pointer' }} />
              </div>
            </div>
          )}
          {(menu.kind === 'arrangement' && menuTrack ? arrangementOptions(menuTrack, menu) : menu.kind === 'track'
            ? menuTrack && isArrangementTrack(menuTrack.type) ? [
              { label: 'Rename track', run: () => setRenaming(menu.trackId) },
              ...(menuTrack.folderId ? [{ label: 'Take out of folder', run: () => updateTrack(menu.trackId, { folderId: undefined }) }] : []),
              { label: 'Delete track', run: () => removeTrack(menu.trackId), danger: true }
            ] : [
              { label: 'Rename track', run: () => setRenaming(menu.trackId) },
              { label: 'Effects (FX)', run: () => { const t = project.tracks.find((x) => x.id === menu.trackId); updateTrack(menu.trackId, { showFx: !t?.showFx }) } },
              ...(project.tracks.find((t) => t.id === menu.trackId)?.type !== 'group' ? [{ label: 'Channel (instrument, effects, sends)', run: () => { showInspector(menu.trackId) } }] : []),
              { label: 'Show / hide the automation lane (volume, pan, sends)', run: () => { const t = project.tracks.find((x) => x.id === menu.trackId); if (t) updateTrack(t.id, toggleAutomationLanes(t)) } },
              ...((project.tracks.find((t) => t.id === menu.trackId)?.takes?.length ?? 0) > 0 ? [{ label: 'Show / hide the take lanes', run: () => { const t = project.tracks.find((x) => x.id === menu.trackId); updateTrack(menu.trackId, { showTakes: !t?.showTakes }) } }] : []),
              ...(menuTrack?.folderId ? [{ label: 'Take out of folder', run: () => updateTrack(menu.trackId, { folderId: undefined }) }] : []),
              ...(menuTrack && menuTrack.type !== 'group' ? [{ label: 'New track with duplicate settings', run: () => duplicateTrack(menuTrack, `${menuTrack.name} ${tr('Copy')}`, true) }] : []),
              { label: 'Duplicate track', run: () => { selectTrack(menu.trackId); selectClip(null); runAction('edit.duplicate') } },
              ...(project.tracks.find((t) => t.id === menu.trackId)?.type === 'group'
                ? [{ label: 'Ungroup (keep the tracks)', run: () => useProjectStore.getState().ungroup(menu.trackId) }]
                : [{ label: 'Put into a new group (Ctrl+G)', run: () => useProjectStore.getState().groupTracks([menu.trackId]) },
                  ...(project.tracks.find((t) => t.id === menu.trackId)?.parentId ? [{ label: 'Take out of the group', run: () => updateTrack(menu.trackId, { parentId: undefined }) }] : [])]),
              { label: 'Delete track', run: () => removeTrack(menu.trackId), danger: true }
            ]
            : menu.kind === 'take'
              ? [
                { label: 'Use this take', run: () => promoteTake(menu.trackId, menu.laneId!, menu.clipId!) },
                { label: 'Delete this take lane', run: () => { const t = project.tracks.find((x) => x.id === menu.trackId); updateTrack(menu.trackId, { takes: (t?.takes ?? []).filter((l) => l.id !== menu.laneId) }) }, danger: true }
              ]
              : [
                ...(!region ? [{ label: 'Piano Roll', run: () => setActiveView('piano-roll') }] : selAudio.length > 1 && selAudio.includes(menu.clipId!)
                  ? [{ label: `SYNC the ${selAudio.length} selected clips together`, run: () => { void runSyncSelected(selAudio) } }]
                  : [{ label: 'SYNC to the master BPM', run: () => { void syncOne(menu.trackId, menu.clipId!).then((m) => useBeatMatch.getState().setNotice(m)) } }]),
                ...(region ? [{ label: 'Make this the MASTER tempo', run: () => { void makeMaster(menu.trackId, menu.clipId!).then((m) => useBeatMatch.getState().setNotice(m)) } }] : []),
                { label: 'Split at the playhead', run: () => runAction('clip.split') },
                { label: 'Duplicate clip', run: () => runAction('edit.duplicate') },
                { label: 'Quantize', run: () => { quantizeSelection() } },
                { label: 'Consolidate selection (Ctrl+J)', run: () => void run('Consolidating', consolidate) },
                ...(project.tracks.find((t) => t.id === menu.trackId)?.clips.find((c) => c.id === menu.clipId)?.notes
                  ? [{ label: 'Export as MIDI file (.mid)…', run: () => { void exportMidiClip(menu.trackId, menu.clipId!).then((m) => { if (m) setMessage(m) }) } }]
                  : []),
                ...(region ? [{ label: 'Crossfade with the clip before', run: () => setMessage(crossfade()) }] : []),
                { label: 'Loop this clip (Ctrl+L)', run: () => loopToSelection() },
                ...(region ? [{ label: 'Edit warp markers', run: () => { setWarpClip(menu.clipId!); setMessage(tr('Warp: double-click the waveform to set a marker, drag a marker onto another beat, Alt+click deletes it.')) } }] : []),
                ...(project.tracks.find((t) => t.id === menu.trackId)?.clips.find((c) => c.id === menu.clipId)?.audioFile
                  ? [{ label: 'My singing → MIDI melody (Vocal Editor)', run: () => { selectClip(menu.clipId!); useUIStore.getState().setSingingToMidi(true); setActiveView('vocal-editor') } }]
                  : []),
                { label: 'Delete clip', run: () => { const ids = selected.size > 1 && selected.has(menu.clipId!) ? [...selected] : [menu.clipId!]; useProjectStore.getState().removeClips(ids) }, danger: true }
              ]
          ).map((it) => (
            <button type="button" key={it.label} className={`region-menu-action${(it as { danger?: boolean }).danger ? ' danger' : ''}`}
              onClick={() => { it.run(); setMenu(null) }}>
              {tr(it.label)}
            </button>
          ))}
        </div>
      )}

      {regionEdit && <RegionEditor edit={regionEdit} close={() => setRegionEdit(null)} />}
      {popover && <Popover spec={popover} onClose={() => setPopover(null)} />}

      {dropping && (
        <div style={{ position: 'absolute', inset: 0, background: 'color-mix(in srgb, var(--accent) 18%, transparent)', border: '2px dashed var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 700, pointerEvents: 'none', zIndex: 20 }}>
          {tr('Drop audio files to add them')}
        </div>
      )}
    </div>
  )
}

// The playhead is its own component: it changes every frame while playing and must not redraw the clips.
// It can be dragged anywhere (the line or the handle on top): snapped to the grid, Alt for free. While playing, a
// ghost line follows the mouse and playback jumps there on release.
function Playhead({ scrollRef, beatWidth, annotationRows }: {
  scrollRef: React.RefObject<HTMLDivElement>
  beatWidth: number
  annotationRows: Array<{ top: number; bottom: number }>
}): React.ReactElement {
  const beat = useAudioStore((s) => s.currentBeat)
  const playing = useAudioStore((s) => s.isPlaying)
  const [drag, setDrag] = useState<number | null>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !playing || drag !== null) return
    const x = HEADER_WIDTH + beat * beatWidth
    if (x > el.scrollLeft + el.clientWidth - 60 || x < el.scrollLeft + HEADER_WIDTH) {
      el.scrollLeft = Math.max(0, x - HEADER_WIDTH - 80)         // follow the playhead
    }
  }, [beat, playing, beatWidth, scrollRef, drag])
  const down = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    const content = e.currentTarget.parentElement
    const el = scrollRef.current
    if (!content || !el) return
    const at = (ev: { clientX: number; altKey: boolean }): number =>
      Math.max(0, snapBeat((ev.clientX - content.getBoundingClientRect().left - HEADER_WIDTH) / beatWidth, ev.altKey))
    let last = at(e)
    let pointer = { clientX: e.clientX, altKey: e.altKey }
    const put = (): void => {
      last = at(pointer)
      if (useAudioStore.getState().isPlaying) setDrag(last)
      else useAudioStore.setState({ currentBeat: last })
    }
    // dragged past the left or right edge of the lanes: the view scrolls along (owner: dragging to the left, even
    // into the menu, did not move the song back), faster the further out
    const edge = window.setInterval(() => {
      const r = el.getBoundingClientRect()
      const left = r.left + HEADER_WIDTH + 12, right = r.right - 12
      const d = pointer.clientX < left ? pointer.clientX - left : pointer.clientX > right ? pointer.clientX - right : 0
      if (!d) return
      const before = el.scrollLeft
      el.scrollLeft = Math.max(0, before + Math.sign(d) * Math.min(60, 4 + Math.abs(d) / 3))
      if (el.scrollLeft !== before) put()
    }, 30)
    const move = (ev: PointerEvent): void => { pointer = { clientX: ev.clientX, altKey: ev.altKey }; put() }
    const up = (): void => {
      window.clearInterval(edge)
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up)
      setDrag(null)
      // at the edge the position is where the view ends (not somewhere hidden under the track headers)
      const r = el.getBoundingClientRect()
      if (pointer.clientX < r.left + HEADER_WIDTH) last = Math.max(0, snapBeat(el.scrollLeft / beatWidth, pointer.altKey))
      seek(last)
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  const x = HEADER_WIDTH + (drag ?? beat) * beatWidth
  const hitZones = [...annotationRows, { top: undefined }].map((row, i) => {
    const top = annotationRows[i - 1]?.bottom ?? 0
    return { top, height: row.top === undefined ? undefined : row.top - top }
  })
  return (
    <div onPointerDown={down} title={tr('Drag to move the playhead (Alt: off the grid)')}
      className="studio-playhead" style={{ position: 'absolute', left: x - 5, top: 0, width: 11, height: '100%', zIndex: 7, pointerEvents: 'none' }}>
      {hitZones.map(zone => <div key={zone.top} style={{
        position: 'absolute', insetInline: 0, top: zone.top, height: zone.height,
        bottom: zone.height === undefined ? 0 : undefined, pointerEvents: 'auto', cursor: 'ew-resize', touchAction: 'none'
      }} />)}
      <div style={{ position: 'absolute', left: 5, top: 0, width: 2, height: '100%', background: 'var(--accent)', pointerEvents: 'none' }} />
      <div style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, borderLeft: '6px solid transparent', borderRight: '6px solid transparent', borderTop: '9px solid var(--accent)', pointerEvents: 'none' }} />
      {drag !== null && <div style={{ position: 'absolute', left: 5, top: 0, width: 2, height: '100%', background: 'var(--accent-light)', opacity: 0.6, pointerEvents: 'none' }} />}
    </div>
  )
}

// Fades and gain right on an audio clip: a square at each top corner sets the fade (drag inwards), the line across
// the clip is its volume (drag up or down, double-click: back to 0 dB). The shaded corners show the fades.
function ClipHandles({ clip, width, height, beatWidth, bpm, onGrab, onReset }: {
  clip: Clip; width: number; height: number; beatWidth: number; bpm: number
  onGrab: (e: React.PointerEvent, kind: 'fadeIn' | 'fadeOut' | 'gain') => void; onReset: (kind: 'fadeIn' | 'fadeOut' | 'gain') => void
}): React.ReactElement {
  const fi = Math.min(width, (clip.fadeIn ?? 0) * beatWidth)
  const fo = Math.min(width, (clip.fadeOut ?? 0) * beatWidth)
  const gain = clip.gain ?? 1
  const y = 2 + (1 - gain / 2) * (height - 4)
  const db = gain <= 0.001 ? '-inf' : `${gain >= 1 ? '+' : ''}${(20 * Math.log10(gain)).toFixed(1)}`
  const sec = (b: number | undefined): string => (((b ?? 0) * 60) / bpm).toFixed(2)
  const box: React.CSSProperties = { position: 'absolute', top: 1, width: 9, height: 9, background: '#fff', border: '1px solid #000', boxSizing: 'border-box', cursor: 'ew-resize', zIndex: 3 }
  return (
    <>
      <svg style={{ position: 'absolute', left: 0, top: 0, width, height, pointerEvents: 'none', zIndex: 2 }}>
        {fi > 0 && <path d={`M0,0 L${fi},0 L0,${height} Z`} fill="rgba(0,0,0,0.45)" />}
        {fi > 0 && <line x1={0} y1={height} x2={fi} y2={0} stroke="#fff" strokeWidth={1} opacity={0.8} />}
        {fo > 0 && <path d={`M${width},0 L${width - fo},0 L${width},${height} Z`} fill="rgba(0,0,0,0.45)" />}
        {fo > 0 && <line x1={width - fo} y1={0} x2={width} y2={height} stroke="#fff" strokeWidth={1} opacity={0.8} />}
        <line x1={0} y1={y} x2={width} y2={y} stroke="#fff" strokeWidth={1} strokeDasharray={gain === 1 ? '3 4' : undefined} opacity={gain === 1 ? 0.35 : 0.85} />
      </svg>
      <div title={trf('Fade in: {s} s. Drag to the right for a longer fade, double-click: no fade.', { s: sec(clip.fadeIn) })}
        onPointerDown={(e) => onGrab(e, 'fadeIn')} onDoubleClick={(e) => { e.stopPropagation(); onReset('fadeIn') }} style={{ ...box, left: Math.max(1, Math.min(width - 20, fi - 4)) }} />
      <div title={trf('Fade out: {s} s. Drag to the left for a longer fade, double-click: no fade.', { s: sec(clip.fadeOut) })}
        onPointerDown={(e) => onGrab(e, 'fadeOut')} onDoubleClick={(e) => { e.stopPropagation(); onReset('fadeOut') }} style={{ ...box, left: Math.max(11, Math.min(width - 10, width - fo - 5)) }} />
      <div title={trf('Clip volume: {db} dB. Drag up or down, double-click: 0 dB.', { db })}
        onPointerDown={(e) => onGrab(e, 'gain')} onDoubleClick={(e) => { e.stopPropagation(); onReset('gain') }}
        style={{ position: 'absolute', left: width / 2 - 16, top: y - 5, width: 32, height: 10, cursor: 'ns-resize', zIndex: 3, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ width: 22, height: 6, borderRadius: 3, background: gain === 1 ? 'rgba(255,255,255,0.5)' : '#fff', border: '1px solid #000' }} />
      </div>
      {gain !== 1 && <span style={{ position: 'absolute', left: width / 2 + 18, top: Math.max(0, Math.min(height - 12, y - 6)), fontSize: 9, color: '#fff', textShadow: '0 0 3px #000', pointerEvents: 'none', zIndex: 3 }}>{db} dB</span>}
    </>
  )
}

// Gain, tempo, fades and warp of the selected audio clip
function ClipInspector({ trackId, clip, bpm, warpEdit, onWarpEdit }: { trackId: string; clip: Clip; bpm: number; warpEdit: boolean; onWarpEdit: (on: boolean) => void }): React.ReactElement {
  const updateClip = useProjectStore((s) => s.updateClip)
  const [busy, setBusy] = useState(false)
  const gain = clip.gain ?? 1
  const db = gain <= 0.001 ? '-inf' : (20 * Math.log10(gain)).toFixed(1)
  const sec = (beats: number | undefined): string => (((beats ?? 0) * 60) / bpm).toFixed(2)
  const setFade = (key: 'fadeIn' | 'fadeOut', seconds: string): void => {
    const v = Math.max(0, Math.min(clip.duration / 2, ((parseFloat(seconds.replace(',', '.')) || 0) * bpm) / 60))
    updateClip(trackId, clip.id, { [key]: v })
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '3px 10px', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)', fontSize: 11, color: 'var(--text-secondary)', flexShrink: 0, flexWrap: 'wrap' }}>
      <b style={{ color: 'var(--text-primary)', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{clip.name ?? tr('Clip')}</b>
      <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{tr('Gain')}
        <input type="range" min={0} max={2} step={0.01} value={gain} style={{ width: 90, accentColor: 'var(--accent)' }}
          onChange={(e) => updateClip(trackId, clip.id, { gain: Number(e.target.value) })} onDoubleClick={() => updateClip(trackId, clip.id, { gain: 1 })} />
        <span style={{ width: 52 }}>{db} dB</span>
      </label>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        {clip.warpBpm ? (
          <>
            <span title={tr('The tempo the song itself was made at (measured). It is NOT the project tempo: that is BPM at the top. Correct it here only if the measurement is off (half or double, or a little); SYNC then keeps your value.')}>{tr('Song tempo')}</span>
            <input key={`bp${clip.id}${clip.warpBpm}`} defaultValue={String(clip.warpBpm)} style={{ width: 56 }}
              onBlur={(e) => { const v = parseFloat(e.target.value.replace(',', '.')); if (v && v !== clip.warpBpm) retune(trackId, clip.id, v) }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
            <button className="btn btn-ghost" style={{ fontSize: 10, padding: '1px 6px' }} title={tr('Half speed')} onClick={() => retune(trackId, clip.id, clip.warpBpm! / 2)}>÷2</button>
            <button className="btn btn-ghost" style={{ fontSize: 10, padding: '1px 6px' }} title={tr('Double speed')} onClick={() => retune(trackId, clip.id, clip.warpBpm! * 2)}>×2</button>
            <span style={{ color: 'var(--text-muted)' }} title={tr('Plays at the project tempo (BPM at the top)')}>→ {Math.round(bpm * 100) / 100} {tr('project')}</span>
          </>
        ) : <span style={{ color: 'var(--text-muted)' }}>{tr('not synced')}</span>}
        <button className="btn btn-primary" style={{ fontSize: 10, padding: '1px 8px' }} disabled={busy} title={tr('Stretch this audio to the master BPM and put its beats on the project beats')}
          onClick={async () => { setBusy(true); useBeatMatch.getState().setNotice(await syncOne(trackId, clip.id)); setBusy(false) }}>{tr('SYNC')}</button>
        <button className="btn btn-ghost" style={{ fontSize: 10, padding: '1px 8px' }} disabled={busy} title={tr('Make the project tempo the tempo of this audio')}
          onClick={async () => { setBusy(true); useBeatMatch.getState().setNotice(await makeMaster(trackId, clip.id)); setBusy(false) }}>{tr('MASTER')}</button>
      </span>
      <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{tr('Fade in')}
        <input key={`fi${clip.id}${clip.fadeIn ?? 0}`} defaultValue={sec(clip.fadeIn)} style={{ width: 46 }} onBlur={(e) => setFade('fadeIn', e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} /> s
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{tr('Fade out')}
        <input key={`fo${clip.id}${clip.fadeOut ?? 0}`} defaultValue={sec(clip.fadeOut)} style={{ width: 46 }} onBlur={(e) => setFade('fadeOut', e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} /> s
      </label>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <button className={`btn ${warpEdit ? 'btn-primary' : 'btn-ghost'}`} style={{ fontSize: 10, padding: '1px 8px' }}
          title={tr('Warp markers: double-click the waveform to pin a moment of the audio, then drag it onto another beat. Alt+click deletes a marker.')}
          onClick={() => onWarpEdit(!warpEdit)}>{tr('WARP')}</button>
        {(clip.warpMarkers?.length ?? 0) > 0 && (
          <button className="btn btn-ghost" style={{ fontSize: 10, padding: '1px 6px' }} title={tr('Remove all warp markers')} onClick={() => updateClip(trackId, clip.id, { warpMarkers: [] })}>
            {tr('Clear')} {clip.warpMarkers!.length}
          </button>
        )}
      </span>
    </div>
  )
}

// a tiny picture of the notes inside a MIDI clip
function MiniNotes({ clip, color, height }: { clip: Clip; color: string; height: number }): React.ReactElement | null {
  const notes = visibleClipNotes(clip)
  if (!notes.length) return null
  const lo = Math.min(...notes.map((n) => n.pitch))
  const hi = Math.max(...notes.map((n) => n.pitch))
  const span = Math.max(12, hi - lo + 1)
  const h = height
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {notes.map((n) => (
        <div key={n.id ?? nanoid()} style={{
          position: 'absolute', left: `${(n.startTime / clip.duration) * 100}%`, width: `${Math.max(0.5, (n.duration / clip.duration) * 100)}%`,
          top: ((hi - n.pitch) / span) * Math.max(2, h - 6) + 2, height: Math.max(2, Math.min(4, h / span)), background: color, borderRadius: 1
        }} />
      ))}
    </div>
  )
}

// a group of toolbar buttons in one frame, with an optional small label
function ToolGroup({ label, children }: { label?: string; children: React.ReactNode }): React.ReactElement {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, padding: '2px 4px', border: '1px solid var(--border-mid)', borderRadius: 7, background: 'var(--bg-tertiary)' }}>
      {label && <span style={{ fontSize: 9.5, color: 'var(--text-muted)', letterSpacing: '0.08em', textTransform: 'uppercase', margin: '0 3px' }}>{label}</span>}
      {children}
    </span>
  )
}

const CLIP_BAR = 15                  // the title bar of a clip

const tb: React.CSSProperties = { fontSize: 11, padding: '3px 10px', whiteSpace: 'nowrap' }

const tinyBtn: React.CSSProperties = {
  width: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  background: 'var(--bg-primary)', border: '1px solid var(--border)', borderRadius: 3,
  cursor: 'pointer', color: 'var(--text-muted)', fontSize: 9, fontWeight: 700, padding: 0
}

void AUTO_HEIGHT
void bufferOf
void seek
