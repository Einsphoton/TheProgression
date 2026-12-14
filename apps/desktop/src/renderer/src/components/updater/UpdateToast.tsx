import React, { useState } from 'react'
import { tr } from '../../i18n/tr'
import { installDesktopUpdate, updateStatusText, useDesktopUpdate } from './useDesktopUpdate'

export function UpdateToast(): React.ReactElement | null {
  const state = useDesktopUpdate()
  const [dismissed, setDismissed] = useState<string | null>(null)
  if (!('release' in state) || !state.release) return null
  const notice = `${state.release.version}/${state.phase}`
  if (dismissed === notice) return null

  const updater = window.api.updater
  return (
    <div style={{
      position: 'fixed', bottom: 32, right: 24, zIndex: 60,
      background: 'var(--bg-elevated)', border: '1px solid var(--border-mid)',
      borderRadius: 10, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10,
      width: 340, maxWidth: 'calc(100vw - 48px)', boxShadow: '0 8px 32px rgba(0,0,0,0.5)', fontSize: 12
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <strong role="status">{updateStatusText(state)}</strong>
        <button className="btn btn-ghost" aria-label={tr('Dismiss update notice')} onClick={() => setDismissed(notice)}>×</button>
      </div>
      {state.phase === 'downloading' && <progress value={state.percent} max={100} style={{ width: '100%' }} />}
      {state.phase !== 'downloading' && state.phase !== 'installing' && <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        {state.phase === 'available' && (
          <button className="btn btn-primary" onClick={() => void (state.release.inApp ? updater.download() : updater.openDownload())}>
            {state.release.inApp ? tr('Download update') : tr('Download installer')}
          </button>
        )}
        {state.phase === 'error' && (
          <button className="btn btn-primary" onClick={() => void updater.openDownload()}>{tr('Download installer')}</button>
        )}
        {state.phase === 'ready' && (
          <button className="btn btn-primary" onClick={() => void installDesktopUpdate()}>
            {tr('Restart and install')}
          </button>
        )}
      </div>}
    </div>
  )
}
