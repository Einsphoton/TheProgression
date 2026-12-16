import { useId, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactElement } from 'react'
import { nanoid } from 'nanoid'
import { barAt, formatPosition } from '../../audio/timemap'
import { snapDrag } from '../../edit/grid'
import { tr, trf } from '../../i18n/tr'
import { useProjectStore } from '../../stores/project.store'
import type { ArrangementRegion, Track } from '../../types'
import { Icon } from '../layout/StudioIcon'
import { ChordEditor } from './ChordEditor'
import { trackPointer } from './studioLayout'

export interface RegionEdit { trackId: string; beat: number; id?: string; lyrics?: boolean }

export function updateArrangementRegion(trackId: string, id: string, region: ArrangementRegion | null): void {
  const st = useProjectStore.getState()
  const track = st.project.tracks.find(t => t.id === trackId)
  if (!track) return
  const regions = (track.regions ?? []).filter(r => r.id !== id)
  if (region) regions.push(region)
  st.updateTrack(trackId, { regions: regions.sort((a, b) => a.beat - b.beat) })
}

export function ArrangementLane({ track, beatWidth, edit, menu }: {
  track: Track
  beatWidth: number
  edit: (region: RegionEdit) => void
  menu: (e: MouseEvent, region?: ArrangementRegion) => void
}): ReactElement {
  const [preview, setPreview] = useState<ArrangementRegion>()
  const chord = track.type === 'chord'
  const label = tr(chord ? 'Right-click to add a chord' : 'Right-click to add a note or lyrics')
  const start = (e: PointerEvent, region: ArrangementRegion, resize: boolean): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    const st = useProjectStore.getState()
    st.selectTrack(track.id); st.selectClip(null); st.selectNotes([])
    const x0 = e.clientX
    let next: ArrangementRegion | undefined
    trackPointer(ev => {
      if (!next && Math.abs(x0 - ev.clientX) < 3) return
      const delta = (ev.clientX - x0) / beatWidth
      next = resize
        ? { ...region, duration: Math.max(0.125, snapDrag(region.beat + region.duration + delta, ev.altKey, beatWidth) - region.beat) }
        : { ...region, beat: Math.max(0, snapDrag(region.beat + delta, ev.altKey, beatWidth)) }
      setPreview(next)
    }, () => {
      setPreview(undefined)
      if (next && (next.beat !== region.beat || next.duration !== region.duration)) updateArrangementRegion(track.id, region.id, next)
    })
  }

  return <div className="arrangement-lane" title={label} onContextMenu={e => menu(e)}
    onPointerDown={e => {
      e.stopPropagation()
      if (e.button !== 0) return
      const st = useProjectStore.getState()
      st.selectTrack(track.id); st.selectClip(null); st.selectNotes([])
    }}
    onDoubleClick={e => {
      if (e.target !== e.currentTarget) return
      e.stopPropagation()
      const x = e.clientX - e.currentTarget.getBoundingClientRect().left
      edit({ trackId: track.id, beat: Math.max(0, snapDrag(x / beatWidth, e.altKey, beatWidth)) })
    }}>
    {(track.regions ?? []).map(saved => {
      const region = preview?.id === saved.id ? preview : saved
      const title = region.title || tr(region.lyrics ? 'Lyrics' : 'Note')
      const open = (): void => edit({ trackId: track.id, beat: region.beat, id: region.id })
      return <div className={`arrangement-region ${chord ? 'chord-region' : region.lyrics ? 'lyric-region' : 'memo-region'}`}
        key={region.id} style={{ left: region.beat * beatWidth, width: Math.max(16, region.duration * beatWidth) }}
        onDoubleClick={e => { e.stopPropagation(); open() }}
        onContextMenu={e => menu(e, region)}
        onPointerDown={e => start(e, region, false)}>
        <button type="button" className="arrangement-card" title={region.text ? `${title}\n${region.text}` : title}
          onClick={e => { if (e.detail === 0) open() }}>
          <span className="arrangement-card-title">
            {!chord && <Icon name={region.lyrics ? 'chord' : 'notepad'} size={13} />}
            <bdi>{title}</bdi>
          </span>
          {region.text && <span className="arrangement-card-text" dir="auto">{region.text}</span>}
        </button>
        <span className="arrangement-resize" title={tr('Drag to change length')} onPointerDown={e => start(e, region, true)} />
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
      updateArrangementRegion(track.id, id, { id, beat: edit.beat, duration,
        title: title.trim(), ...(!chord ? { text: body.trim(), lyrics } : {}) })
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
          updateArrangementRegion(track.id, existing.id, null); close()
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
