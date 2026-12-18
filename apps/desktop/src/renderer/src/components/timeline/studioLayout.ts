// Sizes of the Studio and a small helper for mouse drags.
import type { AutoParam, Project, TakeLane, Track } from '../../types'

export const TRACK_HEIGHT = 72       // default; every track can be made higher or lower by dragging its lower edge
export const TRACK_MIN_HEIGHT = 36
export const TRACK_MAX_HEIGHT = 320
export const GROUP_MAX_HEIGHT = 720 // a group shown large (its stems with big waveforms) may be higher than a track
const defaultTrackHeight = (type?: Track['type']): number => type === 'notepad' ? 100 : type === 'folder' || type === 'chord' ? 54 : TRACK_HEIGHT
export const trackHeight = (t: Pick<Track, 'type' | 'height'>, scale = 1): number =>
  Math.round(Math.max(TRACK_MIN_HEIGHT, Math.min(t.type === 'group' ? GROUP_MAX_HEIGHT : TRACK_MAX_HEIGHT, (t.height ?? defaultTrackHeight(t.type)) * scale)))
/** the normal height of a group: about 26 px for each of its tracks */
export const groupAutoHeight = (kids: number): number => Math.min(TRACK_MAX_HEIGHT, Math.max(TRACK_HEIGHT, 10 + kids * 26))
/** a group shown large: about 80 px for each of its tracks */
export const groupBigHeight = (kids: number): number => Math.min(GROUP_MAX_HEIGHT, Math.max(TRACK_HEIGHT * 2, 10 + kids * 80))
export const AUTO_HEIGHT = 64
export const AUTO_MIN_HEIGHT = 26     // a minimized automation lane: only its name and the curve
export const FX_HEIGHT = 40
export const TAKE_HEIGHT = 44
export const RETURN_HEIGHT = 56
export const HEADER_WIDTH = 250
export const MARKER_H = 18          // marker lane (top of the ruler)
export const LOOP_H = 12            // loop brace strip
export const NUM_H = 22             // bar numbers
export const RULER_HEIGHT = MARKER_H + LOOP_H + NUM_H
export const TEMPO_HEIGHT = 46
export const SIGNATURE_HEIGHT = 34
export const BEAT_WIDTH = 80
export const HANDLE = 6

export type Row =
  | { kind: 'track'; track: Track; depth: number }
  | { kind: 'auto'; track: Track; param: AutoParam; min: boolean }
  | { kind: 'fx'; track: Track }
  | { kind: 'take'; track: Track; lane: TakeLane }

export function rowHeight(r: Row, scale = 1): number {
  return r.kind === 'track' ? trackHeight(r.track, scale) : r.kind === 'auto' ? (r.min ? AUTO_MIN_HEIGHT : AUTO_HEIGHT) : r.kind === 'fx' ? FX_HEIGHT : TAKE_HEIGHT
}

export function visualParent(track: Track, byId: Map<string, Track>): Track | undefined {
  const folder = track.folderId ? byId.get(track.folderId) : undefined
  if (folder?.type === 'folder') return folder
  const group = track.parentId ? byId.get(track.parentId) : undefined
  if (group?.type === 'group') return group
}

// the rows of the Studio from top to bottom: tracks (children of a closed group are hidden), their
// automation lane and their take lanes
export function buildRows(p: Project): Row[] {
  const rows: Row[] = []
  const byId = new Map(p.tracks.map((t) => [t.id, t]))
  const children = new Map<string | undefined, Track[]>()
  for (const t of p.tracks) {
    const parent = visualParent(t, byId)?.id
    const siblings = children.get(parent) ?? []
    siblings.push(t)
    children.set(parent, siblings)
  }
  const visit = (t: Track, depth: number): void => {
    const kids = t.type === 'group' && t.height === undefined ? p.tracks.filter(x => x.parentId === t.id).length : 0
    const shown = kids ? { ...t, height: groupAutoHeight(kids) } : t
    rows.push({ kind: 'track', track: shown, depth })
    if (t.showFx) rows.push({ kind: 'fx', track: t })
    for (const param of openLanes(t)) rows.push({ kind: 'auto', track: t, param, min: (t.autoMin ?? []).includes(param) })
    if (t.showTakes) for (const lane of t.takes ?? []) rows.push({ kind: 'take', track: t, lane })
    if (!t.collapsed) for (const child of children.get(t.id) ?? []) visit(child, depth + 1)
  }
  for (const t of children.get(undefined) ?? []) visit(t, 0)
  return rows
}

export function rowTops(rows: Row[], scale = 1): number[] {
  const tops: number[] = []
  let y = 0
  for (const r of rows) { tops.push(y); y += rowHeight(r, scale) }
  tops.push(y)
  return tops
}

// follow the mouse until the button is released
export function trackPointer(onMove: (e: PointerEvent) => void, onUp?: (e: PointerEvent) => void, onCancel?: () => void): void {
  const move = (e: PointerEvent): void => onMove(e)
  const cleanup = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
  }
  const up = (e: PointerEvent): void => {
    cleanup()
    onUp?.(e)
  }
  const cancel = (): void => { cleanup(); onCancel?.() }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  if (onCancel) window.addEventListener('pointercancel', cancel)
}

/** The automation lanes open below a track (older projects stored a single one in showAutomation). */
export function openLanes(t: Track): AutoParam[] {
  return t.autoLanes ?? (t.showAutomation ? [t.showAutomation] : [])
}

/** Show the automation of a track: volume and pan in their own lanes (or hide all of them). */
export function toggleAutomationLanes(t: Track): Partial<Track> {
  return openLanes(t).length ? { autoLanes: [], showAutomation: null } : { autoLanes: ['volume', 'pan'], showAutomation: null }
}
