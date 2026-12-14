import React, { useEffect, useId, useState } from 'react'
import { tr, trf } from '../../i18n/tr'
import { customAiValue } from '../../lib/api'
import { useAIStore } from '../../stores/ai.store'

type LoadState = { kind: 'idle' | 'busy' } | { kind: 'ready'; models: string[] } | { kind: 'error'; message: string }

export function CustomProviderSettings({ labelStyle, inputStyle }: {
  labelStyle: React.CSSProperties
  inputStyle: React.CSSProperties
}): React.ReactElement {
  const id = useId()
  const [savedUrl, setSavedUrl] = useState('')
  const [address, setAddress] = useState('')
  const [key, setKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [loadingSettings, setLoadingSettings] = useState(true)
  const [state, setState] = useState<LoadState>({ kind: 'idle' })
  const [settingsError, setSettingsError] = useState('')
  const model = useAIStore((s) => s.customModel)
  const setModel = useAIStore((s) => s.setCustomModel)
  const changed = address.trim() !== savedUrl || !!key.trim()
  const busy = state.kind === 'busy'

  const fetchModels = (): Promise<string[]> => customAiValue(window.api.customAi.models())
  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const url = await customAiValue(window.api.customAi.settings())
        if (!active) return
        setSavedUrl(url)
        setAddress(url)
        if (!url) return
        setState({ kind: 'busy' })
        try {
          const models = await fetchModels()
          if (active) setState({ kind: 'ready', models })
        } catch (error) {
          if (active) setState({ kind: 'error', message: (error as Error).message })
        }
      } catch (error) {
        if (active) setSettingsError((error as Error).message)
      } finally {
        if (active) setLoadingSettings(false)
      }
    })()
    return () => { active = false }
  }, [])

  const saveAndLoad = async (): Promise<void> => {
    setSettingsError('')
    setState({ kind: 'busy' })
    if (changed) {
      try {
        const url = await customAiValue(window.api.customAi.save(address, key))
        if (url !== savedUrl) setModel('')
        setAddress(url)
        setSavedUrl(url)
        setKey('')
        setShowKey(false)
      } catch (error) {
        setSettingsError((error as Error).message)
        setState({ kind: 'idle' })
        return
      }
    }
    try { setState({ kind: 'ready', models: await fetchModels() }) }
    catch (error) { setState({ kind: 'error', message: (error as Error).message }) }
  }

  const remove = async (): Promise<void> => {
    setState({ kind: 'busy' })
    setSettingsError('')
    try {
      await customAiValue(window.api.customAi.remove())
      setSavedUrl('')
      setAddress('')
      setKey('')
      setShowKey(false)
      setModel('')
    } catch (error) { setSettingsError((error as Error).message) }
    finally { setState({ kind: 'idle' }) }
  }

  const models = state.kind === 'ready' ? state.models : []
  const helper: React.CSSProperties = { fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.5 }
  return (
    <>
      <p style={{ ...helper, margin: 0 }}>{tr('Use an OpenAI-compatible API. Enter its base URL, including any path such as /v1.')}</p>
      <form onSubmit={e => { e.preventDefault(); void saveAndLoad() }} style={{ display: 'grid', gap: 12 }}>
        <div>
          <label htmlFor={id + '-url'} style={labelStyle}>{tr('API base URL')}</label>
          <input id={id + '-url'} type="url" value={address} autoComplete="off"
            disabled={loadingSettings || busy} onChange={e => setAddress(e.target.value)}
            placeholder="https://example.com/v1" style={inputStyle} />
        </div>
        <div>
          <label htmlFor={id + '-key'} style={labelStyle}>{tr('API key')}</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input id={id + '-key'} type={showKey ? 'text' : 'password'} value={key} autoComplete="off" spellCheck={false}
              disabled={loadingSettings || busy} onChange={e => setKey(e.target.value)} style={inputStyle}
              placeholder={savedUrl && savedUrl === address.trim() ? tr('Key saved · enter a new key to replace it') : 'sk-…'} />
            <button type="button" className="btn btn-ghost" disabled={!key} onClick={() => setShowKey(v => !v)}>{tr(showKey ? 'Hide' : 'Show')}</button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-primary" type="submit" disabled={loadingSettings || busy || !address.trim()}>
            {tr(changed || !savedUrl ? 'Save and load models' : 'Refresh models')}
          </button>
          {savedUrl && <button className="btn btn-ghost" type="button" disabled={loadingSettings || busy} onClick={() => void remove()}>{tr('Remove custom provider')}</button>}
        </div>
        <div role="status" style={helper}>
          {settingsError ? tr(settingsError) : (loadingSettings || busy ? tr('Loading models…')
            : changed ? tr('Save changes to load models from this address.')
            : state.kind === 'error' ? tr(state.message)
            : state.kind === 'ready' ? (models.length ? trf('{n} models found', { n: models.length }) : tr('The provider returned no models. Enter a model ID below.'))
            : '')}
        </div>
      </form>
      {savedUrl && (
        <div style={{ display: 'grid', gap: 8 }}>
          <div>
            <label htmlFor={id + '-models'} style={labelStyle}>{tr('Available models')}</label>
            <select id={id + '-models'} value={!changed && models.includes(model) ? model : ''} style={inputStyle}
              disabled={changed || !models.length} onChange={e => setModel(e.target.value)}>
              <option value="" disabled>{tr('Choose a model')}</option>
              {!changed && models.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={id + '-model'} style={labelStyle}>{tr('Model ID')}</label>
            <input id={id + '-model'} value={model} style={inputStyle} disabled={changed}
              onChange={e => setModel(e.target.value.trim())} placeholder={tr('exact model ID')} autoComplete="off" spellCheck={false} />
            <div style={helper}>{tr('Choose a model above or enter its exact ID if it is missing from the list.')}</div>
          </div>
        </div>
      )}
    </>
  )
}
