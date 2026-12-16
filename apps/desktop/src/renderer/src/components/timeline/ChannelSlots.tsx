import React, { useState } from 'react'
import { hasAutomation } from '../../audio/automation'
import { INSERT_LABEL } from '../../audio/fx'
import { tr } from '../../i18n/tr'
import { useProjectStore } from '../../stores/project.store'
import { useUIStore } from '../../stores/ui.store'
import type { InsertFx, ReturnTrack, Track } from '../../types'
import { Icon } from '../layout/StudioIcon'
import { dbOf } from './HeaderParts'
import { AutomateButton, FxAddSelect, FxParams, MASTER_TRACK_ID, openPlugin, PresetSelect } from './StudioLanes'

export function setInserts(track: Track | ReturnTrack, fx: InsertFx[]): void {
  const st = useProjectStore.getState()
  if (track.id === MASTER_TRACK_ID) st.updateProject({ masterFx: fx })
  else if (!('type' in track)) st.updateReturn(track.id, { fx })
  else {
    const removed = (track.fx ?? []).filter(old => !fx.some(f => f.id === old.id))
    if (!removed.length) { st.updateTrack(track.id, { fx }); return }
    const keep = (key: string): boolean => !removed.some(f => key.startsWith(`fx:${f.id}:`))
    st.updateTrack(track.id, { fx, autoLanes: track.autoLanes?.filter(keep), autoMin: track.autoMin?.filter(keep),
      automation: Object.fromEntries(Object.entries(track.automation ?? {}).filter(([key]) => keep(key))),
      showAutomation: track.showAutomation && keep(track.showAutomation) ? track.showAutomation : null })
  }
}

export function InsertSlots({ track: channel, onEdit }: { track: Track | ReturnTrack; onEdit?: (trackId: string, fxId: string) => void }): React.ReactElement {
  const track: Track = 'type' in channel ? channel : { ...channel, type: 'audio', color: '#f6b861', clips: [], soloed: false }
  const [expanded, expand] = useState('')
  const list = track.fx ?? []
  const set = (fx: InsertFx[]): void => setInserts(channel, fx)
  const move = (i: number, j: number): void => {
    if (i < 0 || j < 0 || j >= list.length || i === j) return
    const copy = [...list]
    copy.splice(j, 0, ...copy.splice(i, 1)); set(copy)
  }
  const edit = (fx: InsertFx): void => {
    if (fx.vst) { void openPlugin(fx, track.name); if (onEdit) return }
    if (onEdit) { onEdit(track.id, fx.id); return }
    expand(expanded === fx.id ? '' : fx.id)
  }
  return <div className="channel-slots">
    {list.map((fx, i) => {
      const patch = (change: Partial<InsertFx>): void => set(list.map(f => f === fx ? { ...f, ...change } : f))
      const label = fx.vst?.name ?? tr(INSERT_LABEL[fx.type])
      return <React.Fragment key={fx.id}>
        <div className={`insert-slot${fx.on ? ' enabled' : ''}`} draggable onDragStart={e => e.dataTransfer.setData('text/insert', fx.id)}
          onDragOver={e => { if (e.dataTransfer.types.includes('text/insert')) e.preventDefault() }}
          onDrop={e => { e.preventDefault(); move(list.findIndex(f => f.id === e.dataTransfer.getData('text/insert')), i) }}>
          <button title={tr('Bypass')} aria-pressed={!fx.on} onClick={() => patch({ on: !fx.on })}><Icon name="power" size={12} /></button>
          <button title={label} className="insert-name" onClick={() => edit(fx)}>{label}</button>
          {!onEdit && <><button title={tr('Earlier in the chain')} disabled={!i} onClick={() => move(i, i - 1)}>↑</button>
            <button title={tr('Later in the chain')} disabled={i === list.length - 1} onClick={() => move(i, i + 1)}>↓</button></>}
          <button title={tr('Remove this effect')} onClick={() => set(list.filter(f => f !== fx))}>×</button>
        </div>
        {expanded === fx.id && <div className="fx-parameters">
          {fx.vst ? <PresetSelect fx={fx} /> : <FxParams track={track} fx={fx} set={patch} />}
          {'type' in channel && <AutomateButton track={track} fx={fx} />}
        </div>}
      </React.Fragment>
    })}
    <FxAddSelect track={track} onSet={fx => { set(fx); const last = fx.at(-1); if (last && !last.vst) edit(last) }} />
  </div>
}

export function SendSlots({ track }: { track: Track }): React.ReactElement {
  const returns = useProjectStore(s => s.project.returns) ?? []
  const { addReturn, setSend, updateTrack } = useProjectStore.getState()
  const routed = (id: string): boolean => track.sends?.[id] !== undefined || hasAutomation(track, `send:${id}`)
  return <div className="channel-slots">
    {returns.filter(r => routed(r.id)).map(r => {
      const automated = hasAutomation(track, `send:${r.id}`)
      const amount = track.sends?.[r.id] ?? 0
      return <div className="send-slot" key={r.id}>
        <label title={r.name}><span>{r.name}</span><output>{dbOf(amount)} dB</output>
          <input aria-label={r.name} type="range" min="0" max="1" step="0.005" disabled={automated} value={amount}
            onChange={e => setSend(track.id, r.id, Number(e.target.value))} onDoubleClick={() => setSend(track.id, r.id, 0)} /></label>
        <button title={tr(automated ? 'Automation' : 'Remove send')} disabled={automated} onClick={() => {
          const sends = { ...track.sends }; delete sends[r.id]; updateTrack(track.id, { sends })
        }}>×</button>
      </div>
    })}
    <select value="" title={tr('Sends')} onChange={e => {
      const id = e.target.value; e.target.blur()
      if (id === 'bus') addReturn(undefined, track.id)
      else if (id === 'reverb' || id === 'delay') addReturn(id, track.id)
      else if (id) setSend(track.id, id, 0.25)
    }}>
      <option value="">+ {tr('Send')}</option>
      {returns.filter(r => !routed(r.id)).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
      <optgroup label={tr('New bus')}><option value="bus">+ {tr('Bus')}</option><option value="reverb">+ {tr('Reverb')}</option><option value="delay">+ {tr('Delay')}</option></optgroup>
    </select>
  </div>
}

export function OutputSlot({ track, className }: { track: Track; className?: string }): React.ReactElement {
  const project = useProjectStore(s => s.project)
  const { addReturn, updateTrack } = useProjectStore.getState()
  const buses = project.returns ?? []
  const groups = track.type === 'group' ? [] : project.tracks.filter(t => t.type === 'group')
  const destination = buses.find(r => r.id === track.outputBusId) ?? groups.find(t => t.id === track.parentId)
  return <select className={className} aria-label={tr('Output')} title={destination?.name ?? tr('Stereo Out')} value={destination?.id ?? ''} onChange={e => {
    const id = e.target.value
    if (id === 'new-bus') addReturn(undefined, track.id, undefined, true)
    else if (buses.some(r => r.id === id)) updateTrack(track.id, { outputBusId: id })
    else updateTrack(track.id, { parentId: id || undefined, outputBusId: undefined })
    e.target.blur()
  }}>
    <option value="">{tr('Stereo Out')}</option>
    {groups.length > 0 && <optgroup label={tr('Groups')}>{groups.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}
    {buses.length > 0 && <optgroup label={tr('Bus')}>{buses.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</optgroup>}
    <option value="new-bus">+ {tr('New bus')}</option>
  </select>
}

export function selectChannel(id: string): void {
  const st = useProjectStore.getState()
  if (st.selectedTrackId !== id) { st.selectTrack(id); st.selectClip(null) }
  useUIStore.setState({ sidebarOpen: true })
}
