import { useEffect, useState } from 'react'
import type { UpdateState } from '../../../../shared/update-state'
import { saveProject } from '../../project/io'
import { useProjectStore } from '../../stores/project.store'
import { tr, trf } from '../../i18n/tr'

export function useDesktopUpdate(): UpdateState {
  const [state, setState] = useState<UpdateState>({ phase: 'idle' })

  useEffect(() => {
    const updater = window.api.updater
    let active = true
    let received = false
    const unsubscribe = updater.onState((next) => {
      received = true
      setState(next)
    })
    void updater.state().then((next) => {
      if (active && !received) setState(next)
    }).catch(() => {
      if (active && !received) setState({ phase: 'unsupported' })
    })
    return () => { active = false; unsubscribe() }
  }, [])

  return state
}

export async function installDesktopUpdate(): Promise<void> {
  if (useProjectStore.getState().dirty) {
    try {
      if (!await saveProject()) return
    } catch (error) {
      window.alert(trf('Saving failed: {m}', { m: (error as Error).message }))
      return
    }
  }
  await window.api.updater.install()
}

export function updateStatusText(state: UpdateState): string {
  switch (state.phase) {
    case 'idle': return tr('Waiting to check for updates…')
    case 'checking': return tr('Checking for updates…')
    case 'current': return tr('Up to date')
    case 'unsupported': return tr('Update checks are available in the installed Windows x64 and macOS Apple silicon apps.')
    case 'available': return trf('Update available: v{v}', { v: state.release.version })
    case 'downloading': return trf('Downloading… {p}%', { p: state.percent })
    case 'ready': return trf('v{v} is ready to install', { v: state.release.version })
    case 'installing': return tr('Restarting to install the update…')
    case 'error': return tr(state.message)
  }
}
