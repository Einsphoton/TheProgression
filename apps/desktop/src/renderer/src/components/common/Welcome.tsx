import React, { useEffect, useState } from 'react'
import { api, type CapabilityReport } from '../../lib/api'
import { adoptRecovered, recoverableProject } from '../../project/io'
import type { Project } from '../../types'
import { useUIStore } from '../../stores/ui.store'
import { tr } from '../../i18n/tr'
import { SetupWizard } from './SetupWizard'

/** opens the setup assistant (also from Settings → AI Engines) */
export const OPEN_SETUP_EVENT = 'ams-open-setup'

const SEEN = 'ams-welcome-seen'

// First start: what this computer can do and where to begin. Also offers to restore unsaved work after a crash.
export function Welcome(): React.ReactElement | null {
  const [open, setOpen] = useState(false)
  const [rec, setRec] = useState<{ project: Project; mtime: number } | null>(null)
  const [cap, setCap] = useState<CapabilityReport | null>(null)
  const setActiveView = useUIStore((s) => s.setActiveView)
  // the first start on a PC without the AI environment: the setup assistant instead of the welcome text
  const [setup, setSetup] = useState<EngineStatus | null>(null)
  useEffect(() => {
    const open = (): void => { void window.api.engines.status().then(setSetup).catch(() => undefined) }
    window.addEventListener(OPEN_SETUP_EVENT, open)
    // the setup assistant opens after a new installation (the installer leaves a mark), and on a PC without the AI
    // environment until it was done or put off
    let decided = ''
    try { decided = localStorage.getItem('ams-setup-done') ?? '' } catch { /* storage unavailable */ }
    let active = true
    void (async () => {
      const [fresh, st] = await Promise.all([
        window.api.engines?.setupPending?.().catch(() => false),
        window.api.engines?.status?.().catch(() => null)
      ])
      // The installer's first-run marker can also be present when reusing an existing engine folder.
      if (!active || !st || st.installed.core !== false || (!fresh && decided)) return
      setSetup(st)
      try { localStorage.setItem(SEEN, '1') } catch { /* storage */ }
      setOpen(false)
    })()
    return () => {
      active = false
      window.removeEventListener(OPEN_SETUP_EVENT, open)
    }
  }, [])

  useEffect(() => {
    let seen = false
    try { seen = localStorage.getItem(SEEN) === '1' } catch { /* storage unavailable */ }
    void recoverableProject().then((r) => { if (r) { setRec(r); setOpen(true) } })
    if (!seen) {
      setOpen(true)
      const t = window.setInterval(() => {
        api.system.capabilities().then((c) => { setCap(c); window.clearInterval(t) }).catch(() => undefined)
      }, 2500)
      api.system.capabilities().then((c) => { setCap(c); window.clearInterval(t) }).catch(() => undefined)
      return () => window.clearInterval(t)
    }
    return undefined
  }, [])

  if (setup) {
    return <SetupWizard status={setup}
      onClose={() => { try { localStorage.setItem('ams-setup-done', 'later') } catch { /* storage */ } setSetup(null) }}
      onFinish={(view) => { setSetup(null); setActiveView(view) }} />
  }
  if (!open) return null
  const close = (): void => {
    try { localStorage.setItem(SEEN, '1') } catch { /* ignore */ }
    setOpen(false)
  }
  const go = (view: 'create' | 'timeline'): void => { close(); setActiveView(view) }
  const goSettings = (): void => { close(); sessionStorage.setItem('ams-settings-tab', 'engines'); setActiveView('settings') }
  const ready = cap?.features.filter((f) => f.status === 'ready').length ?? 0
  const slow = cap?.features.filter((f) => f.status === 'slow').length ?? 0

  return (
    <div className="welcome-overlay" role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, zIndex: 9800, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: 'min(560px, 100%)', maxHeight: '100%', overflow: 'auto', background: 'var(--bg-primary)', border: '1px solid var(--border-mid)', borderRadius: 12, padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {rec && (
          <div style={{ border: '1px solid var(--orange)', borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>{tr('Restore unsaved work?')}</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '4px 0 8px' }}>
              {tr('The app found an automatic backup of “')}{rec.project.name}” ({rec.project.tracks.length} {tr('tracks) from')} {new Date(rec.mtime).toLocaleString()}{tr('.\n              That usually means the last session ended without saving.')}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-primary" onClick={() => { adoptRecovered(rec.project); setRec(null); close() }}>{tr('Restore it')}</button>
              <button className="btn btn-ghost" onClick={() => { void window.api.project.autosaveClear(); setRec(null) }}>{tr('Discard it')}</button>
            </div>
          </div>
        )}

        <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--text-primary)' }}>{tr('Welcome to {name}').replace('{name}', 'The Progression')}</div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {cap
            ? <> {tr('Your computer:')} <b>{cap.label.split(':')[0]}</b>. {ready} {tr('features run well,')} {slow} {tr('run slowly (see Settings → Hardware).')}</>
            : <> {tr('Checking your computer…')}</>}
        </div>

        <div className="welcome-workflows">
          <b>Studio</b><span>{tr('Add a track or drag in audio and MIDI files.')}</span>
          <b>Piano Roll</b><span>{tr('Double-click a MIDI region to edit its notes.')}</span>
          <b>{tr('Mixer')} · X</b><span>{tr('Adjust effects and sends without leaving the arrangement.')}</span>
          <b>{tr('Audio')}</b><span>{tr('Right-click an audio region to split stems or convert it to MIDI.')}</span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-primary" onClick={() => { go('timeline'); useUIStore.setState({ newTrackOpen: 'midi' }) }}>+ {tr('New Tracks')}</button>
          <button className="btn btn-ghost" onClick={() => go('timeline')}>{tr('Start in the Studio')}</button>
          <button className="btn btn-ghost" onClick={goSettings}>{tr('Install AI engines')}</button>
          <span style={{ flex: 1 }} />
          <button className="btn btn-ghost" onClick={close}>{tr('Close')}</button>
        </div>
      </div>
    </div>
  )
}
