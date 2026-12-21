import { useId, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactElement } from 'react'
import { nanoid } from 'nanoid'
import { seek } from '../../audio/engine'
import { barAt, formatPosition } from '../../audio/timemap'
import { snapBeat, snapDrag } from '../../edit/grid'
import { tr, trf } from '../../i18n/tr'
import { markStep } from '../../shortcuts/history'
import { useProjectStore } from '../../stores/project.store'
import type { ArrangementRegion, ArrangementRegionRef, Track } from '../../types'
import { Icon } from '../layout/StudioIcon'
import { ChordEditor } from './ChordEditor'
import { readChordSymbol } from '../../edit/chordSymbols'
import { regionRef, selectedArrangementRegions, writeArrangementRegions, type RegionPlacement } from './arrangementOps'
import { trackPointer } from './studioLayout'

export interface RegionEdit { trackId: string; beat: number; id?: string; lyrics?: boolean }

export interface RegionDragPreview { items: RegionPlacement[]; moving: ArrangementRegionRef[] }

function ChordNotation({ title }: { title: string }): ReactElement {
  const chord = readChordSymbol(title)
  const note = (value: string): string => value.replace('#', '♯').replace('b', '♭')
  return <bdi className="chord-notation" aria-hidden="true">
    {chord ? <>
      <span className="chord-root">{note(chord.root)}</span>
      {chord.suffix && <sup>{chord.suffix}</sup>}
      {chord.bass && <span className="chord-bass">/{note(chord.bass)}</span>}
    </> : title}
  </bdi>
}

export function ArrangementLane({ track, beatWidth, edit, menu, trackAt, preview, setPreview }: {
  track: Track
  beatWidth: number
  edit: (region: RegionEdit) => void
  menu: (e: MouseEvent, region?: ArrangementRegion) => void
  trackAt: (y: number) => Track | undefined
  preview: RegionDragPreview | null
  setPreview: (preview: RegionDragPreview | null) => void
}): ReactElement {
  const selection = useProjectStore(s => s.arrangementSelection)
  const selected = selection?.kind === 'regions' ? selection.regions.filter(item => item.trackId === track.id).map(item => item.id) : []
  const chord = track.type === 'chord'
  const label = tr(chord ? 'Right-click to add a chord' : 'Right-click to add a note or lyrics')
  const start = (e: PointerEvent, region: ArrangementRegion, edge?: 'left' | 'right'): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    const st = useProjectStore.getState()
    const before = st.arrangementSelection?.kind === 'regions' ? st.arrangementSelection.regions : []
    const current = { trackId: track.id, id: region.id }
    const includesCurrent = before.some(item => item.trackId === track.id && item.id === region.id)
    if (!edge && (e.ctrlKey || e.metaKey || e.shiftKey)) {
      const regions = includesCurrent ? before.filter(item => item.trackId !== track.id || item.id !== region.id) : [...before, current]
      st.selectArrangement(regions.length ? { kind: 'regions', regions } : null, track.id)
      return
    }
    const regions = !edge && includesCurrent ? before : [current]
    st.selectArrangement({ kind: 'regions', regions }, track.id)
    const sources = selectedArrangementRegions()
    const earliest = Math.min(...sources.map(item => item.region.beat))
    const x0 = e.clientX, y0 = e.clientY
    const grid = e.currentTarget.closest('.track-grid')
    const gridLeft = grid?.getBoundingClientRect().left ?? 0
    let copy = !edge && e.altKey
    let copyIds: string[] = []
    let replacementId: string | undefined
    let next: RegionDragPreview | null = null
    trackPointer(ev => {
      if (!next && Math.abs(x0 - ev.clientX) + Math.abs(y0 - ev.clientY) < 3) return
      copy ||= !edge && ev.altKey
      if (copy && !copyIds.length) copyIds = sources.map(() => nanoid())
      const offset = gridLeft - (grid?.getBoundingClientRect().left ?? 0)
      const delta = (ev.clientX - x0 + offset) / beatWidth
      const hover = !edge && sources.length === 1 ? trackAt(ev.clientY) : undefined
      const target = hover?.type === track.type ? hover.id : undefined
      // Older track duplicates may already have a card with this ID on the destination track.
      const collision = target && target !== track.id && hover?.regions?.some(saved => saved.id === region.id)
      if (collision) replacementId ??= nanoid()
      const shift = Math.max(-earliest, snapDrag(region.beat + delta, false, beatWidth) - region.beat)
      const end = region.beat + region.duration
      const minimum = Math.min(region.duration, 0.125)
      const left = Math.max(0, Math.min(end - minimum, snapDrag(region.beat + delta, ev.altKey, beatWidth)))
      next = {
        moving: copy ? [] : sources.map(regionRef),
        items: sources.map((item, i) => ({
          trackId: target ?? item.trackId,
          region: edge === 'left'
            ? { ...region, beat: left, duration: end - left }
            : edge === 'right'
              ? { ...region, duration: Math.max(minimum, snapDrag(end + delta, ev.altKey, beatWidth) - region.beat) }
              : { ...item.region, id: copyIds[i] ?? (collision ? replacementId! : item.region.id), beat: item.region.beat + shift }
        }))
      }
      setPreview(next)
    }, () => {
      setPreview(null)
      const current = useProjectStore.getState()
      if (!next || current.project.id !== st.project.id || !sources.every(item =>
        current.project.tracks.find(t => t.id === item.trackId)?.regions?.includes(item.region))) return
      const changed = next.items.some((item, i) => item.trackId !== sources[i].trackId
        || item.region.beat !== sources[i].region.beat || item.region.duration !== sources[i].region.duration)
      if (!changed) return
      markStep()
      if (writeArrangementRegions(next.items, next.moving)) {
        const focus = next.items[sources.findIndex(item => item.trackId === track.id && item.region.id === region.id)]
        st.selectArrangement({ kind: 'regions', regions: next.items.map(regionRef) }, focus.trackId)
      }
    }, () => setPreview(null))
  }

  const stationary = (track.regions ?? []).filter(region => !preview?.moving.some(item => item.trackId === track.id && item.id === region.id))
  const moving = preview?.items.filter(item => item.trackId === track.id).map(item => item.region) ?? []
  const previewIds = new Set(moving.map(region => region.id))
  return <div className={`arrangement-lane${chord ? ' chord-lane' : ''}`} title={label} onContextMenu={e => menu(e)}
    onPointerDown={e => {
      e.stopPropagation()
      if (e.button !== 0) return
      useProjectStore.getState().selectArrangement(null, track.id)
      const x = e.clientX - e.currentTarget.getBoundingClientRect().left
      seek(Math.max(0, snapBeat(x / beatWidth, e.altKey)))
    }}
    onDoubleClick={e => {
      if (e.target !== e.currentTarget) return
      e.stopPropagation()
      const x = e.clientX - e.currentTarget.getBoundingClientRect().left
      edit({ trackId: track.id, beat: Math.max(0, snapDrag(x / beatWidth, e.altKey, beatWidth)) })
    }}>
    {[...stationary, ...moving].map(region => {
      const title = region.title || tr(chord ? 'Chord' : region.lyrics ? 'Lyrics' : 'Note')
      const open = (): void => edit({ trackId: track.id, beat: region.beat, id: region.id })
      const isSelected = selected.includes(region.id)
      return <div className={`arrangement-region ${chord ? 'chord-region' : region.lyrics ? 'lyric-region' : 'memo-region'}${isSelected ? ' selected' : ''}${previewIds.has(region.id) ? ' drag-preview' : ''}`}
        key={region.id} style={{ left: region.beat * beatWidth, width: chord ? region.duration * beatWidth : Math.max(16, region.duration * beatWidth) }}
        onDoubleClick={e => { e.stopPropagation(); open() }}
        onContextMenu={e => menu(e, region)}
        onPointerDown={e => start(e, region)}>
        <button type="button" className="arrangement-card" aria-pressed={isSelected} aria-label={chord ? title : undefined} title={region.text ? `${title}\n${region.text}` : title}
          onFocus={e => {
            if (e.currentTarget.matches(':focus-visible') && !isSelected && !preview)
              useProjectStore.getState().selectArrangement({ kind: 'regions', regions: [{ trackId: track.id, id: region.id }] }, track.id)
          }}
          onClick={e => { if (e.detail === 0) open() }}>
          {chord ? <><ChordNotation title={title} /><span className="chord-duration" aria-hidden="true" /></> :
            <span className="arrangement-card-title">
              <Icon name={region.lyrics ? 'chord' : 'notepad'} size={13} />
              <bdi>{title}</bdi>
            </span>}
          {!chord && region.text && <span className="arrangement-card-text" dir="auto">{region.text}</span>}
        </button>
        <span className="arrangement-resize start" title={tr('Trim clip start')} onPointerDown={e => start(e, region, 'left')} />
        <span className="arrangement-resize" title={tr('Trim clip end')} onPointerDown={e => start(e, region, 'right')} />
      </div>
    })}
  </div>
}

export function RegionEditor({ edit, close }: { edit: RegionEdit; close: () => void }): ReactElement | null {
  const project = useProjectStore(s => s.project)
  const track = project.tracks.find(t => t.id === edit.trackId)
  const existing = track?.regions?.find(r => r.id === edit.id)
  const chord = track?.type === 'chord'
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const [lyrics, setLyrics] = useState(existing?.lyrics ?? edit.lyrics ?? false)
  const [title, setTitle] = useState(existing?.title ?? (chord ? 'C' : ''))
  const [body, setBody] = useState(existing?.text ?? '')
  useLayoutEffect(() => {
    const el = dialog.current
    if (!el) return
    el.showModal()
    const field = el.querySelector('input')
    field?.focus()
    field?.select()
    return () => el.close()
  }, [])
  if (!track || (edit.id && !existing)) return null
  const bar = barAt(project, edit.beat)
  const nextChord = chord ? track.regions?.find(r => r.beat > edit.beat) : undefined
  const end = Math.min(bar.beat + bar.length, nextChord?.beat ?? Infinity)
  const duration = existing?.duration ?? (chord ? Math.max(0.125, end - edit.beat) : bar.length)
  return <dialog className={`new-tracks region-editor${chord ? ' chord-editor' : ''}`} ref={dialog} aria-labelledby={headingId}
    onCancel={close} onClick={e => { if (e.target === dialog.current) close() }}>
    <form onSubmit={e => {
      e.preventDefault()
      if (!(title.trim() || (!chord && body.trim()))) return
      const id = existing?.id ?? nanoid()
      markStep()
      writeArrangementRegions([{ trackId: track.id, region: { id, beat: edit.beat, duration,
        title: title.trim(), ...(!chord ? { text: body.trim(), lyrics } : {}) } }])
      useProjectStore.getState().selectArrangement({ kind: 'regions', regions: [{ trackId: track.id, id }] }, track.id)
      close()
    }}>
      <header>
        <Icon name={chord ? 'chord' : 'notepad'} size={18} />
        <b id={headingId}>{tr(chord ? 'Chord Editor' : 'Notes & lyrics')}</b>
        <span>{formatPosition(project, edit.beat)}</span>
        <button type="button" onClick={close} aria-label={tr('Close')}><Icon name="close" /></button>
      </header>
      {chord ? <ChordEditor symbol={title} setSymbol={setTitle} /> : <div className="region-editor-fields">
        <div className="region-editor-tabs" role="group" aria-label={tr('Card type')}>
          <button type="button" className="btn btn-ghost" aria-pressed={!lyrics} onClick={() => setLyrics(false)}>{tr('Note')}</button>
          <button type="button" className="btn btn-ghost" aria-pressed={lyrics} onClick={() => setLyrics(true)}>{tr('Lyrics')}</button>
        </div>
        <label>{tr('Title')}
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder={tr('e.g. Verse 1')} />
        </label>
        <label>{tr(lyrics ? 'Lyrics' : 'Note')}
          <textarea rows={7} dir="auto" value={body} onChange={e => setBody(e.target.value)}
            placeholder={tr(lyrics ? 'Write or paste lyrics…' : 'Write a production note…')} />
        </label>
      </div>}
      <footer>
        {existing && <button className="btn btn-ghost region-editor-delete" type="button" onClick={() => {
          markStep()
          writeArrangementRegions([], [{ trackId: track.id, id: existing.id }])
          useProjectStore.getState().selectArrangement(null, track.id)
          close()
        }}>{tr('Delete')}</button>}
        <span style={{ flex: 1 }} />
        <button className="btn btn-ghost" type="button" onClick={close}>{tr('Cancel')}</button>
        <button className="btn btn-primary" type="submit" disabled={!(title.trim() || (!chord && body.trim()))}>{tr('Save')}</button>
      </footer>
    </form>
  </dialog>
}

export function folderSummary(count: number): string {
  return trf('{n} tracks in folder', { n: count })
}
