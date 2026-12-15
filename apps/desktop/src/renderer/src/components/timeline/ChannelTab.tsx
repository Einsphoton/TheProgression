import { ClipPicture } from './ClipPicture'
import React from 'react'
import { useProjectStore } from '../../stores/project.store'
import { AUTO_LABEL, hasAutomation } from '../../audio/automation'
import type { AutoParam, InsertFx } from '../../types'
import { AutomateButton, InstrumentSelect, MiniMeter, openPlugin, PresetSelect } from './StudioLanes'
import { InsertSlots, SendSlots } from './ChannelSlots'
import { Audition, editPlayer, players } from './NewTracks'
import { TrackInput } from './TrackInput'
import { Icon } from '../layout/StudioIcon'
import { openLanes } from './studioLayout'
import { tr, trf } from '../../i18n/tr'
import { useUIStore } from '../../stores/ui.store'
import { usePluginsStore } from '../../stores/plugins.store'
import { isInstrumentLike, midiStatsOf, vstFailure, type PluginInfo } from '../../audio/vst/host'
import { useAudioStore } from '../../stores/audio.store'
import { FREE_PLUGINS } from '../../lib/freeCatalog'
import { isInsertPlugin } from '../../lib/pluginList'
import type { Track } from '../../types'
import { nanoid } from 'nanoid'

/** a MIDI plugin (arpeggiator, sequencer, chord or pattern generator): the free list says so, or its name or category */
export function isMidiPlugin(p: Pick<PluginInfo, 'name' | 'category'>): boolean {
  return FREE_PLUGINS.some((f) => f.kind === 'midi' && f.match.test(p.name)) || /midi|arp|sequenc|chord|pattern|harmoni[sz]er/i.test(`${p.name} ${p.category ?? ''}`)
}

/** MIDI effects in front of the VST instrument: they change or make the notes the instrument plays */
function MidiFxSection({ track: t }: { track: Track }): React.ReactElement {
  const updateTrack = useProjectStore((s) => s.updateTrack)
  const all = usePluginsStore((s) => s.plugins)
  const off = usePluginsStore((s) => s.off)
  const usable = all.filter((p) => isInsertPlugin(p) && !off.includes(p.id))
  const midi = usable.filter(isMidiPlugin)
  // many MIDI plugins (BlueArp and other VST2 ones) call themselves instruments: they are listed too
  const others = usable.filter((p) => !isMidiPlugin(p)).sort((a, b) => Number(isInstrumentLike(b)) - Number(isInstrumentLike(a)))
  const list = t.midiFx ?? []
  const set = (next: InsertFx[]): void => updateTrack(t.id, { midiFx: next })
  // while the song plays: how many MIDI events went into the effects and how many reached the instrument
  const playing = useAudioStore((s) => s.isPlaying)
  const [stats, setStats] = React.useState<{ in: number; out: number; chain: number; playing: boolean; bpm: number } | null>(null)
  const instId = t.instrument?.vst ? t.instrument.id : ''
  React.useEffect(() => {
    if (!instId || !list.length) { setStats(null); return }
    let total = { in: 0, out: 0 }
    const timer = window.setInterval(() => {
      void midiStatsOf(instId).then((s) => {
        if (!s) { setStats(null); return }
        total = { in: total.in + s.in, out: total.out + s.out }
        setStats({ ...total, chain: s.chain, playing: s.playing, bpm: s.bpm })
      })
    }, 700)
    return () => window.clearInterval(timer)
  }, [instId, list.length, playing])
  const add = (id: string): void => {
    const p = usable.find((x) => x.id === id)
    if (!p) return
    const fx: InsertFx = { id: nanoid(), type: 'vst', on: true, p: {}, vst: { pluginId: p.id, name: p.name, vendor: p.vendor, format: p.format, xml: p.xml, arch: p.arch } }
    set([...list, fx])
    void openPlugin(fx, t.name)
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <b style={{ fontSize: 11, color: 'var(--text-primary)' }} title={tr('MIDI effects change or make the notes before the instrument plays them: arpeggiators, sequencers, chord and pattern generators.')}>{tr('MIDI effects')}</b>
      {!t.instrument?.vst && <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{tr('MIDI effects play through a VST instrument: choose one under Instrument first (for example Surge XT or Dexed).')}</span>}
      {list.map((f, i) => {
        const patch = (x: Partial<InsertFx>): void => set(list.map((y) => (y.id === f.id ? { ...y, ...x } : y)))
        const move = (d: number): void => { const j = i + d; if (j < 0 || j >= list.length) return; const nx = [...list]; [nx[i], nx[j]] = [nx[j], nx[i]]; set(nx) }
        const err = vstFailure(f.id)
        return (
          <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, border: '1px solid var(--border-mid)', borderRadius: 6, padding: '3px 4px', opacity: f.on ? 1 : 0.55 }} title={err ?? ''}>
            <button className="btn btn-ghost" style={{ fontSize: 10, padding: '0 4px', color: f.on ? 'var(--green)' : 'var(--text-muted)' }} title={f.on ? tr('On: click to bypass') : tr('Bypassed: click to switch on')} onClick={() => patch({ on: !f.on })}>⏻</button>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: err ? 'var(--red)' : 'var(--text-primary)' }}>{f.vst?.name ?? tr('VST plugin')}</span>
            <button className="btn btn-ghost" style={{ fontSize: 10, padding: '0 5px' }} title={tr('Open the plugin window')} onClick={() => void openPlugin(f, t.name)}>{tr('Open')}</button>
            <button className="btn btn-ghost" style={{ fontSize: 10, padding: '0 3px' }} disabled={i === 0} title={tr('Earlier in the chain')} onClick={() => move(-1)}>▲</button>
            <button className="btn btn-ghost" style={{ fontSize: 10, padding: '0 3px' }} disabled={i === list.length - 1} title={tr('Later in the chain')} onClick={() => move(1)}>▼</button>
            <button className="btn btn-ghost" style={{ fontSize: 10, padding: '0 3px', color: 'var(--red)' }} title={tr('Remove this MIDI effect')} onClick={() => set(list.filter((y) => y.id !== f.id))}>×</button>
          </div>
        )
      })}
      {stats && list.length > 0 && (
        <span style={{ fontSize: 10, color: stats.chain ? 'var(--text-muted)' : '#eab308' }} title={tr('Counted while the song plays: notes and other MIDI events that went into the MIDI effects, and what came out to the instrument.')}>
          {stats.chain
            ? trf('MIDI: {a} events into the effects → {b} to the instrument · song {p} at {bpm} BPM', { a: stats.in, b: stats.out, p: stats.playing ? tr('playing') : tr('stopped'), bpm: Math.round(stats.bpm) })
            : tr('The MIDI effects are not connected to the instrument yet: press Play once.')}
        </span>
      )}
      <select value="" style={{ fontSize: 11, width: '100%' }} title={tr('Add a MIDI effect in front of the instrument')} onChange={(e) => { const v = e.target.value; e.target.blur(); if (v) add(v) }}>
        <option value="">{tr('+ MIDI effect…')}</option>
        {midi.length > 0 && <optgroup label={tr('MIDI plugins')}>{midi.map((p) => <option key={p.id} value={p.id}>{p.name}{p.vendor ? ` (${p.vendor})` : ''} · {p.format}</option>)}</optgroup>}
        {!midi.length && <option value="" disabled>{tr('No MIDI plugins found yet: Settings → Plugins → Free plugins → MIDI')}</option>}
        {others.length > 0 && <optgroup label={tr('Other plugins (only if they make notes)')}>{others.map((p) => <option key={p.id} value={p.id}>{p.name}{p.vendor ? ` (${p.vendor})` : ''} · {p.format}</option>)}</optgroup>}
      </select>
    </div>
  )
}

const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-secondary)' }
const db = (v: number): string => (v <= 0.0005 ? '-inf' : (20 * Math.log10(v)).toFixed(1))

export function ChannelTab({ onClose }: { onClose: () => void }): React.ReactElement {
  const project = useProjectStore((s) => s.project)
  const selectedTrackId = useProjectStore((s) => s.selectedTrackId)
  const { updateTrack, ungroup } = useProjectStore.getState()
  const t = project.tracks.find((x) => x.id === selectedTrackId)
  const returns = project.returns ?? []
  const groups = project.tracks.filter((x) => x.type === 'group' && x.id !== t?.id)
  const nameOf = (id: string): string => returns.find((r) => r.id === id)?.name ?? ''

  const master = useAudioStore(s => s.masterVolume)
  const clipId = useProjectStore(s => s.selectedClipId)
  const region = t?.clips.find(c => c.id === clipId)
  return (
    <div className="inspector">
      <div className="editor-caption"><Icon name="inspector" />{tr('Inspector')}<span className="track-tag" />
        <button onClick={onClose} title={tr('Close')}><Icon name="close" /></button>
      </div>
      {!t ? <div className="project-info">
        <b>{tr('Project')}</b>
        <strong>{project.name === 'Untitled Project' ? tr('Untitled Project') : project.name}</strong>
        <label>{tr('Tempo')}<span>{project.bpm} BPM</span></label>
        <label>{tr('Meter')}<span>{project.timeSignature.join(' / ')}</span></label>
        <label>{tr('Sample rate')}<span>{project.sampleRate / 1000} kHz</span></label>
        <label>{tr('Tracks')}<span>{project.tracks.length}</span></label>
        <b>Stereo Out</b>
        <label>{tr('Volume')}<span>{db(master)} dB</span></label>
        <input type="range" min="0" max="1" step="0.01" value={master} onChange={e => useAudioStore.getState().setMasterVolume(+e.target.value)} />
        <button className="btn btn-ghost" onClick={() => useUIStore.getState().setActiveView('mixer')}><Icon name="aux"/>{tr('Mixer')}</button>
      </div> : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="color" value={t.color} onChange={(e) => updateTrack(t.id, { color: e.target.value })} title={tr('Track colour')} style={{ width: 22, height: 22, padding: 0, border: 'none', background: 'none' }} />
            <input key={t.id + t.name} defaultValue={t.name} onBlur={(e) => updateTrack(t.id, { name: e.target.value.trim() || t.name })}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 600 }} />
          </div>
          {region && <div className="region-meta"><span>{region.name || tr('Clip')}</span><small>{region.duration.toFixed(2)} {tr('beats')}{region.notes && ` · ${region.notes.length} ${tr('notes')}`}</small><ClipPicture clip={region} track={t} /></div>}
          {t.type === 'audio' && <label className="channel-input">{tr('Input')} <TrackInput track={t} /></label>}
          <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{t.type === 'group'  ? tr('Group track: the tracks inside play through it') : t.type === 'midi' ? tr('MIDI track') : tr('Audio track')}</span>
          <MiniMeter id={t.id} />
          <label style={row}>{tr('Volume')}
            <input type="range" min={0} max={1} step={0.01} value={t.volume} disabled={hasAutomation(t, 'volume')} style={{ flex: 1 }}
              onChange={(e) => updateTrack(t.id, { volume: Number(e.target.value) })} onDoubleClick={() => updateTrack(t.id, { volume: 0.8 })} />
            <span style={{ width: 40, textAlign: 'right' }}>{db(t.volume)}</span>
          </label>
          <label style={row} title={tr('Pan: where the track sits between the left and the right speaker. Double-click: center')}>{tr('Pan')}
            <span style={{ fontSize: 9, color: 'var(--text-muted)' }}>L</span>
            <input type="range" min={-1} max={1} step={0.01} value={t.pan} disabled={hasAutomation(t, 'pan')} style={{ flex: 1 }}
              onChange={(e) => updateTrack(t.id, { pan: Number(e.target.value) })} onDoubleClick={() => updateTrack(t.id, { pan: 0 })} />
            <span style={{ fontSize: 9, color: 'var(--text-muted)' }}>R</span>
            <span style={{ width: 52, textAlign: 'right' }}>{Math.abs(t.pan) < 0.005 ? tr('Center') : t.pan > 0 ? `${Math.round(t.pan * 100)} % R` : `${Math.round(-t.pan * 100)} % L`}</span>
          </label>
          {(hasAutomation(t, 'pan') || hasAutomation(t, 'volume')) && (
            <span style={{ fontSize: 10, color: '#eab308' }}>{tr('Volume or pan follows its automation lane (A on the track): change the points there, or delete the lane to use the slider.')}</span>
          )}
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn btn-ghost" style={{ fontSize: 11, color: t.muted ? '#f59e0b' : undefined }} onClick={() => updateTrack(t.id, { muted: !t.muted })}>{tr('Mute')}</button>
            <button className="btn btn-ghost" style={{ fontSize: 11, color: t.soloed ? 'var(--accent-light)' : undefined }} onClick={() => updateTrack(t.id, { soloed: !t.soloed })}>{tr('Solo')}</button>
          </div>

          {(t.type === 'midi' || t.type === 'instrument') && (
            <>
              <b style={{ fontSize: 11, color: 'var(--text-primary)' }}>{tr('Instrument')}</b>
              <div style={row}>
                {t.instrument && (
                  <button className="btn btn-ghost" style={{ fontSize: 10, padding: '0 4px', color: t.instrument.on ? 'var(--green)' : 'var(--text-muted)' }}
                    title={t.instrument.on ? tr('On: click to play the notes with the built-in synth') : tr('Off: click to switch the instrument on')}
                    onClick={() => updateTrack(t.id, { instrument: { ...t.instrument!, on: !t.instrument!.on } })}>⏻</button>
                )}
                <InstrumentSelect track={t} style={{ flex: 1, fontSize: 11, minWidth: 0 }} />
                <Audition track={t} />
                {t.instrument && <button className="btn btn-ghost" style={{ fontSize: 10, padding: '0 5px' }} title={tr('Open the plugin window')} onClick={() => void openPlugin(t.instrument!, t.name)}>{tr('Open')}</button>}
              </div>
              {t.instrument?.vst && <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}><PresetSelect fx={t.instrument} style={{ maxWidth: '100%', flex: 1 }} /><AutomateButton track={t} fx={t.instrument} /></div>}
              {t.instrument?.vst && isMidiPlugin({ name: t.instrument.vst.name, category: '' }) && (
                <span style={{ fontSize: 10, color: '#eab308' }}>{tr('This is a MIDI plugin: it makes notes but no sound. Choose a synthesizer as the instrument (for example Dexed or Surge XT) and put this plugin under MIDI effects.')}</span>
              )}
              <details><summary>{tr('MIDI effects')} · {t.midiFx?.length ?? 0}</summary><MidiFxSection track={t} /></details>
              <button className="player-button" onClick={() => editPlayer(t.id)}><Icon name="ai" />{t.aiPlayer ? `${tr(players[t.aiPlayer])} · ${tr('Edit')}` : tr('AI Instrument')}</button>
            </>
          )}
          <b>{tr('Audio FX')}</b>
          <InsertSlots key={t.id} track={t} />
          <b>{tr('Sends')}</b>
          <SendSlots track={t} />
          <b>{tr('Output')}</b>
          {t.type !== 'group' && (
            <label style={row}>{tr('Group')}
              <select value={t.parentId ?? ''} style={{ flex: 1, fontSize: 11 }} onChange={(e) => { updateTrack(t.id, { parentId: e.target.value || undefined }); e.target.blur() }}>
                <option value="">Stereo Out</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
          )}
          {t.type === 'group' && <button className="btn btn-ghost" style={{ fontSize: 11 }} onClick={() => ungroup(t.id)}>{tr('Ungroup (keep the tracks)')}</button>}

          <details><summary>{tr('Automation')}</summary>
          {(['volume', 'pan', ...returns.map((r) => `send:${r.id}`)] as AutoParam[]).map((p) => (
            <div key={p} style={row}>
              <span style={{ flex: 1 }}>{AUTO_LABEL(p, nameOf, t)}{hasAutomation(t, p) ? ` (${t.automation![p]!.length} points)` : ''}</span>
              <button className="btn btn-ghost" style={{ fontSize: 10, padding: '1px 6px' }} onClick={() => {
                const lanes = openLanes(t)
                updateTrack(t.id, { autoLanes: lanes.includes(p) ? lanes.filter((x) => x !== p) : [...lanes, p], showAutomation: null })
              }}>
                {openLanes(t).includes(p) ? tr('Hide') : tr('Show')}
              </button>
            </div>
          ))}
          </details>
        </>
      )}
    </div>
  )
}
