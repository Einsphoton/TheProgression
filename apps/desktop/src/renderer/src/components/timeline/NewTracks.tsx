import React, { useEffect, useRef, useState } from 'react'
import { nanoid } from 'nanoid'
import { isArrangementTrack, type Track } from '../../types'
import { tr } from '../../i18n/tr'
import { previewNote } from '../../audio/engine'
import { isDrumSound, TIMBRES } from '../../audio/synth'
import { useProjectStore } from '../../stores/project.store'
import { useUIStore, type NewTrackKind } from '../../stores/ui.store'
import { InstrumentSelect, openPlugin } from './StudioLanes'
import { TrackInput } from './TrackInput'
import { Icon } from '../layout/StudioIcon'

const kinds = [
  ['midi', 'Software Instrument', '#65d698'], ['audio', 'Audio', '#62b4ff'],
  ['ai', 'AI Instrument', '#bb98ff'], ['aux', 'Aux Return', '#f6b861']
] as const
const arrangementKinds = [
  ['folder', 'Folder', '#91a8c4'], ['chord', 'Chord track', '#54c7b4'], ['notepad', 'Notes & lyrics', '#eab87b'],
  ['tempo', 'Tempo track', '#50c79e'], ['signature', 'Time signature track', '#a4a6ef']
] as const
const arrangementHelp = {
  folder: 'Drag track headers into the folder. Collapse it to hide its tracks.',
  chord: 'Add chord symbols directly to the timeline.',
  notepad: 'Place lyrics and production notes alongside the music.',
  tempo: 'Edit tempo changes for the whole project.',
  signature: 'Edit time signature changes at bar boundaries.'
}
export const players = { drums: 'Drummer', bass: 'Bass player', guitar: 'Guitarist', orchestra: 'Orchestra', soloist: 'AI soloist' }
export function editPlayer(id: string): void {
  useUIStore.setState({ aiTrackId: id })
  useUIStore.getState().setActiveView('instruments')
}
export function newTracks(kind: NewTrackKind = 'midi'): void { useUIStore.setState({ newTrackOpen: kind }) }

export function Audition({ track }: { track: Track }): React.ReactElement {
  return <button type="button" className="btn btn-ghost audition" title={tr('Audition instrument')} aria-label={tr('Audition instrument')}
    onClick={() => void previewNote(isDrumSound(track.sound) || (track.program ?? 0) >= 128 ? 36 : 60, 100, track)}><Icon name="audition" size={15} /></button>
}

export function NewTracks(): React.ReactElement {
  const dialog = useRef<HTMLDialogElement>(null)
  const [kind, setKind] = useState<NewTrackKind>(useUIStore.getState().newTrackOpen || 'midi')
  const [player, setPlayer] = useState<keyof typeof players>('drums')
  const [effect, setEffect] = useState<'' | 'reverb' | 'delay'>('')
  const [name, setName] = useState('')
  const [count, setCount] = useState('1')
  const [arm, setArm] = useState(false)
  const [output, setOutput] = useState('')
  const [draft, setDraft] = useState<Track>({ id: '', type: 'midi', name: '', color: '', volume: 0.8, pan: 0, muted: false, soloed: false, clips: [], sound: 'keys' })
  const patch = (changes: Partial<Track>): void => setDraft(d => ({ ...d, ...changes }))
  const groups = useProjectStore(s => s.project.tracks).filter(t => t.type === 'group')
  const buses = useProjectStore(s => s.project.returns)
  const close = (): void => useUIStore.setState({ newTrackOpen: false })
  useEffect(() => { const el = dialog.current!; el.showModal(); return () => el.close() }, [])
  const arrangement = arrangementKinds.find(([id]) => id === kind)
  const global = kind === 'tempo' || kind === 'signature'
  const defaultName = arrangement ? tr(arrangement[1]) : kind === 'ai' ? tr(players[player]) : kind === 'audio' ? tr('Audio') : kind === 'aux' ? tr(effect === 'delay' ? 'Delay' : effect === 'reverb' ? 'Reverb' : 'Bus') :
    draft.instrument?.vst?.name ?? tr(draft.program !== undefined ? 'Software Instrument' : TIMBRES.find(t => t.id === draft.sound)?.label ?? 'Synth')
  const submit = (e: React.FormEvent): void => {
    e.preventDefault()
    const st = useProjectStore.getState()
    close()
    if (kind === 'tempo' || kind === 'signature') {
      st.updateProject(kind === 'tempo' ? { showTempoTrack: true } : { showSignatureTrack: true })
      useUIStore.getState().setActiveView('timeline')
      return
    }
    const selected = st.project.tracks.find(t => t.id === st.selectedTrackId)
    const folderId = selected?.type === 'folder' ? selected.id : selected?.folderId
    if (isArrangementTrack(kind)) {
      const id = nanoid()
      const track: Track = { id, type: kind, name: name.trim() || defaultName, color: arrangement![2],
        folderId, volume: 0.8, pan: 0, muted: false, soloed: false, clips: [] }
      const tracks = st.project.tracks.map(t => t.id === folderId ? { ...t, collapsed: false } : t)
      const at = tracks.findIndex(t => t.id === selected?.id)
      tracks.splice(at < 0 ? tracks.length : at + 1, 0, track)
      st.updateProject({ tracks })
      st.selectTrack(id); st.selectClip(null); st.selectNotes([])
      useUIStore.getState().setActiveView('timeline')
      return
    }
    if (kind === 'aux') {
      st.addReturn(effect || undefined, undefined, name.trim())
      useUIStore.getState().setActiveView('mixer')
      return
    }
    const groupId = groups.some(g => g.id === output) ? output : undefined
    const busId = buses?.some(b => b.id === output) ? output : undefined
    const record = arm && kind !== 'ai'
    const tracks = st.project.tracks.map(t => t.armed && record ? { ...t, armed: false } : t)
    const at = tracks.findLastIndex(t => groupId ? t.parentId === groupId || t.id === groupId : t.id === st.selectedTrackId)
    const added = Array.from({ length: kind === 'ai' ? 1 : Number(count) }, (_, i): Track => {
      const base = name.trim() || defaultName
      const n = tracks.filter(t => t.name === base || t.name.startsWith(base + ' ')).length + i
      return { id: nanoid(), name: n ? `${base} ${n + 1}` : base, type: kind === 'audio' ? 'audio' : 'midi',
        color: kind === 'audio' ? '#449dec' : kind === 'ai' ? '#ae85ed' : '#4dbd81',
        volume: 0.8, pan: 0, muted: false, soloed: false, clips: [], parentId: groupId, folderId, outputBusId: busId, armed: record && !i,
        ...(kind === 'audio' ? { input: draft.input, inputDevice: draft.inputDevice } : kind === 'ai' ? {
          aiPlayer: player, sound: player === 'drums' || player === 'bass' || player === 'guitar' ? player : 'keys'
        } : { sound: draft.sound, program: draft.program, instrument: draft.instrument && { ...draft.instrument, id: nanoid() } }) }
    })
    if (folderId) { const folder = tracks.findIndex(t => t.id === folderId); if (folder >= 0) tracks[folder] = { ...tracks[folder], collapsed: false } }
    if (groupId) { const group = tracks.findIndex(t => t.id === groupId); if (group >= 0) tracks[group] = { ...tracks[group], collapsed: false } }
    tracks.splice(at < 0 ? tracks.length : at + 1, 0, ...added)
    st.updateProject({ tracks })
    st.selectTrack(added[0].id); st.selectClip(null); st.selectNotes([])
    useUIStore.setState({ sidebarOpen: true })
    if (kind === 'audio') useUIStore.getState().setActiveView('timeline')
    if (kind === 'ai') {
      if (player === 'orchestra' || player === 'soloist') useUIStore.getState().setActiveView('piano-roll')
      else editPlayer(added[0].id)
    }
    if (added[0].instrument) void openPlugin(added[0].instrument, added[0].name)
  }
  return <dialog className="new-tracks" ref={dialog} onCancel={close} onClick={e => { if (e.target === dialog.current) close() }}>
    <form onSubmit={submit}>
      <header><b>{tr('New Tracks')}</b><button type="button" onClick={close} aria-label={tr('Close')}><Icon name="close" /></button></header>
      <div className="track-kinds">{kinds.map(([id, label, color]) => <button type="button" key={id} aria-pressed={kind === id}
        onClick={() => setKind(id)} style={{ '--tint': color } as React.CSSProperties}>
        <Icon name={id} size={36} /><span>{tr(label)}</span></button>)}</div>
      <div className="track-kinds arrangement-kinds">{arrangementKinds.map(([id, label, color]) => <button type="button" key={id} aria-pressed={kind === id}
        onClick={() => setKind(id)} style={{ '--tint': color } as React.CSSProperties}>
        <Icon name={id} size={20} /><span>{tr(label)}</span></button>)}</div>
      {arrangement ? <div className="track-fields arrangement-fields">
        {!global && <label>{tr('Name')}<input value={name} onChange={e => setName(e.target.value)} placeholder={defaultName} /></label>}
        <p>{tr(arrangementHelp[arrangement[0]])}</p>
      </div> : <div className="track-fields">
        <label>{tr('Name')}<input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder={defaultName} /></label>
        {kind === 'audio' && <label>{tr('Recording input')}<TrackInput track={draft} onChange={patch} /></label>}
        {kind === 'midi' && <div className="instrument-draft"><span>{tr('Instrument')}</span><InstrumentSelect track={draft} onChange={patch} />{!draft.instrument && <Audition track={draft} />}</div>}
        {kind === 'ai' && <label>{tr('Player')}<select value={player} onChange={e => setPlayer(e.target.value as keyof typeof players)}>
          {Object.entries(players).map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}</select></label>}
        {kind === 'aux' ? <label>{tr('Effect')}<select value={effect} onChange={e => setEffect(e.target.value as typeof effect)}>
          <option value="">{tr('No effect')}</option><option value="reverb">{tr('Reverb')}</option><option value="delay">{tr('Delay')}</option></select></label> :
          <label>{tr('Output')}<select value={output} onChange={e => setOutput(e.target.value)}><option value="">{tr('Stereo Out')}</option>
            {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            {buses?.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
        {kind === 'audio' || kind === 'midi' ? <label className="arm-check"><input type="checkbox" checked={arm} onChange={e => setArm(e.target.checked)} />{tr('Record-enable first track')}</label> :
          <p>{tr(kind === 'aux' ? 'Choose this bus in a track’s Send or Output. Add Audio FX in the Mixer.' : player === 'soloist' || player === 'orchestra' ? 'Write MIDI notes first, then render the performance.' : 'Generate a part, then refine the notes in Piano Roll.')}</p>}
      </div>}
      <footer>{(kind === 'audio' || kind === 'midi') && <label>{tr('Number of tracks')} <input type="number" min="1" max="32" required value={count} onChange={e => setCount(e.target.value)} /></label>}
        <span style={{ flex: 1 }} /><button type="button" className="btn btn-ghost" onClick={close}>{tr('Cancel')}</button>
        <button type="submit" className="btn btn-primary">{tr(global ? 'Show Track' : 'Create')}</button></footer>
    </form>
  </dialog>
}
