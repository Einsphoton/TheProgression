import React, { useEffect, useState } from 'react'
import { api, type EngineConnections as Connections, type MusicEngineInfo } from '../lib/api'
import { tr } from '../i18n/tr'

export const ENGINE_CONNECTIONS_CHANGED = 'progression-engine-connections-changed'

export function EngineConnections(): React.ReactElement {
  const [values, setValues] = useState<Connections | null>(null)
  const [services, setServices] = useState<MusicEngineInfo[] | null>(null)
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

  useEffect(() => {
    if (busy) return
    let active = true
    let checking = false
    const refresh = async (): Promise<void> => {
      if (checking) return
      checking = true
      try {
        const { engines } = await api.music.engines()
        if (active) setServices(engines)
      } catch {
        if (active) setServices(null)
      } finally {
        checking = false
      }
    }
    const update = (): void => { if (!document.hidden) void refresh() }
    void refresh()
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    const timer = window.setInterval(update, 15000)
    return () => {
      active = false
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
      window.clearInterval(timer)
    }
  }, [busy])

  async function save(): Promise<void> {
    if (!values) return
    setBusy(true)
    setMessage('')
    try {
      setValues(await api.music.saveEngineConnections(values))
      setMessage(tr('Saved'))
      window.dispatchEvent(new Event(ENGINE_CONNECTIONS_CHANGED))
    } catch (error) {
      setMessage(String((error as Error).message))
    } finally {
      setBusy(false)
    }
  }

  const serviceStatus = (id: string): React.ReactElement => {
    const service = services?.find((engine) => engine.id === id)
    const connected = service?.status === 'ready'
    return <span title={service?.reason} style={{ fontSize: 11, color: connected ? 'var(--green)' : 'var(--text-muted)' }}>
      {tr(!services ? 'Unknown' : connected ? 'Connected' : 'Service unavailable')}
    </span>
  }

  return (
    <form className="progression-engine-settings" onSubmit={(event) => { event.preventDefault(); void save() }}>
      <strong>{tr('External music engines')}</strong>
      <div>ACE Music V1 Flash · {serviceStatus('ace-music-flash')}</div>
      <label>
        <span>YuE2 · {serviceStatus('yue2')}</span>
        <input aria-label="YuE2" type="url" placeholder="http://127.0.0.1:8087" value={values?.yue2 ?? ''}
          disabled={!values || busy} onChange={(event) => setValues((current) => current && { ...current, yue2: event.target.value })} />
      </label>
      <p>{tr('Start YuE2 Studio or yue2.cpp. If it uses a custom address, enter its service URL.')}</p>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button className="btn btn-primary" disabled={!values || busy} type="submit">{tr('Save and check')}</button>
        <span role="status">{message}</span>
      </div>
    </form>
  )
}
