import React, { useEffect, useState } from 'react'
import { api, type EngineConnections as Connections } from '../lib/api'
import { tr } from '../i18n/tr'

export const ENGINE_CONNECTIONS_CHANGED = 'progression-engine-connections-changed'

export function EngineConnections(): React.ReactElement {
  const [values, setValues] = useState<Connections | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    void api.music.engineConnections().then(
      (saved) => { if (active) setValues(saved) },
      () => { if (active) setMessage(tr('Start the core backend to configure engine connections.')) }
    )
    return () => { active = false }
  }, [])

  async function save(): Promise<void> {
    if (!values) return
    setBusy(true)
    setMessage('')
    try {
      setValues(await api.music.saveEngineConnections(values))
      const { engines } = await api.music.engines()
      const connected = engines.filter((engine) => engine.kind === 'external' && engine.usable)
      setMessage(connected.length ? connected.map((engine) => engine.name).join(', ') + ' · ' + tr('Connected')
        : tr('Saved. No external engine answered.'))
      window.dispatchEvent(new Event(ENGINE_CONNECTIONS_CHANGED))
    } catch (error) {
      setMessage(String((error as Error).message))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="progression-engine-settings" onSubmit={(event) => { event.preventDefault(); void save() }}>
      <strong>{tr('External music engines')}</strong>
      <label>
        ACE Music V1 Flash
        <input aria-label="ACE Music V1 Flash" type="url" placeholder="http://127.0.0.1:23765" value={values?.flash ?? ''}
          disabled={!values || busy} onChange={(event) => setValues((current) => current && { ...current, flash: event.target.value })} />
      </label>
      <label>
        YuE2
        <input aria-label="YuE2" type="url" placeholder="http://127.0.0.1:8087" value={values?.yue2 ?? ''}
          disabled={!values || busy} onChange={(event) => setValues((current) => current && { ...current, yue2: event.target.value })} />
      </label>
      <p>{tr('Start yue2.cpp with the YuE2 weights, then enter its service URL.')}</p>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button className="btn btn-primary" disabled={!values || busy} type="submit">{tr('Save and check')}</button>
        <span role="status">{message}</span>
      </div>
    </form>
  )
}
