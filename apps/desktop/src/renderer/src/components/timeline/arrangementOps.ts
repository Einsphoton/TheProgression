import { useProjectStore } from '../../stores/project.store'
import type { ArrangementRegion, ArrangementRegionRef, SignaturePoint, TempoPoint } from '../../types'

export interface RegionPlacement { trackId: string; region: ArrangementRegion }
export const regionRef = ({ trackId, region }: RegionPlacement): ArrangementRegionRef => ({ trackId, id: region.id })

export function selectedArrangementRegions(): RegionPlacement[] {
  const { project, arrangementSelection } = useProjectStore.getState()
  if (arrangementSelection?.kind !== 'regions') return []
  return arrangementSelection.regions.flatMap(({ trackId, id }) => {
    const region = project.tracks.find(track => track.id === trackId)?.regions?.find(region => region.id === id)
    return region ? [{ trackId, region }] : []
  })
}

/** Apply a drag, paste, edit or deletion as one project change. */
export function writeArrangementRegions(items: RegionPlacement[], removals: ArrangementRegionRef[] = []): boolean {
  const st = useProjectStore.getState()
  if (!items.length && !removals.length) return false
  const additions = new Map<string, ArrangementRegion[]>()
  for (const { trackId, region } of items) {
    const track = st.project.tracks.find(t => t.id === trackId)
    if (track?.type !== 'chord' && track?.type !== 'notepad') return false
    const regions = additions.get(trackId) ?? []
    regions.push(region)
    additions.set(trackId, regions)
  }
  const tracks = st.project.tracks.map(track => {
    const added = additions.get(track.id) ?? []
    const replaced = new Set([...added.map(region => region.id), ...removals.filter(item => item.trackId === track.id).map(item => item.id)])
    if (!added.length && !track.regions?.some(region => replaced.has(region.id))) return track
    const regions = (track.regions ?? []).filter(region => !replaced.has(region.id))
    return { ...track, regions: [...regions, ...added].sort((a, b) => a.beat - b.beat) }
  })
  if (tracks.every((track, index) => track === st.project.tracks[index])) return false
  st.updateProject({ tracks })
  return true
}

export type TimelinePoint = ({ kind: 'tempo' } & TempoPoint) | ({ kind: 'signature' } & SignaturePoint)

export function selectedTimelinePoint(): TimelinePoint | undefined {
  const { project, arrangementSelection: selection } = useProjectStore.getState()
  if (selection?.kind === 'tempo') {
    const beat = selection.position
    const point = beat === 0 ? { beat, bpm: project.bpm || 120 } : project.tempoMap?.find(t => t.beat === beat)
    if (point) return { kind: 'tempo', ...point }
  }
  if (selection?.kind === 'signature') {
    const bar = selection.position
    const [num, den] = project.timeSignature ?? [4, 4]
    const point = bar === 0 ? { bar, num, den } : project.signatures?.find(s => s.bar === bar)
    if (point) return { kind: 'signature', ...point }
  }
}

export function placeTimelinePoint(point: TimelinePoint, position: number, mode: 'copy' | 'move' | 'paste'): boolean {
  const st = useProjectStore.getState()
  const start = point.kind === 'tempo' ? point.beat : point.bar
  const moving = mode === 'move'
  const paste = mode === 'paste'
  if (position < 0 || (!paste && (position === 0 || position === start)) || (moving && start === 0)) return false
  if (point.kind === 'tempo') {
    const list = st.project.tempoMap ?? []
    if (!paste && list.some(t => t.beat === position)) return false
    if (position === 0) st.setBpm(point.bpm)
    else st.updateProject({ tempoMap: [...list.filter(t => t.beat !== position && (!moving || t.beat !== start)),
      { beat: position, bpm: point.bpm }].sort((a, b) => a.beat - b.beat) })
  } else {
    const list = st.project.signatures ?? []
    if (!paste && list.some(s => s.bar === position)) return false
    if (position === 0) st.updateProject({ timeSignature: [point.num, point.den] })
    else st.updateProject({ signatures: [...list.filter(s => s.bar !== position && (!moving || s.bar !== start)),
      { bar: position, num: point.num, den: point.den }].sort((a, b) => a.bar - b.bar) })
  }
  st.selectArrangement({ kind: point.kind, position }, null)
  return true
}

export function deleteArrangementSelection(): boolean {
  const st = useProjectStore.getState()
  const selection = st.arrangementSelection
  if (!selection) return false
  if (selection.kind === 'regions') writeArrangementRegions([], selection.regions)
  else if (selection.position > 0) {
    if (selection.kind === 'tempo') st.updateProject({ tempoMap: (st.project.tempoMap ?? []).filter(t => t.beat !== selection.position) })
    else st.updateProject({ signatures: (st.project.signatures ?? []).filter(s => s.bar !== selection.position) })
  }
  st.selectArrangement(null, st.selectedTrackId)
  return true
}
