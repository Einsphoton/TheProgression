import { app, BrowserWindow, ipcMain, net, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import log from 'electron-log'
import type { DesktopRelease, UpdateState } from '../shared/update-state'
import { LATEST_RELEASE, selectUpdate, updatePlatform } from './update-release'

const CHECK_INTERVAL = 24 * 60 * 60 * 1000
const CHECK_TIMEOUT = 15_000

export function setupUpdater(getWindow: () => BrowserWindow | null, stopBackend: () => Promise<void>): void {
  const platform = app.isPackaged ? updatePlatform(process.platform, process.arch) : null
  let state: UpdateState = { phase: platform ? 'idle' : 'unsupported' }
  let activeCheck: Promise<void> | undefined
  let reportCheckError = false

  autoUpdater.logger = log
  autoUpdater.autoDownload = false
  autoUpdater.allowPrerelease = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.on('error', (error) => {
    if (state.phase === 'installing') {
      fail(error, 'Could not start the update installer. You can download it from GitHub.', state.release)
    }
  })

  function publish(next: UpdateState): void {
    state = next
    const window = getWindow()
    if (window && !window.isDestroyed()) window.webContents.send('updater:state-changed', next)
  }

  function fail(error: unknown, message: string, release?: DesktopRelease): void {
    log.warn(message, error)
    publish({ phase: 'error', message, release })
  }

  async function checkRelease(manual: boolean): Promise<void> {
    if (!platform || ['downloading', 'ready', 'installing'].includes(state.phase)) return
    if (activeCheck) {
      if (manual && !reportCheckError) publish({ phase: 'checking' })
      reportCheckError ||= manual
      return activeCheck
    }

    const previous = state
    reportCheckError = manual
    if (manual) publish({ phase: 'checking' })
    activeCheck = (async () => {
      try {
        const response = await net.fetch(LATEST_RELEASE, {
          headers: { Accept: 'application/vnd.github+json' },
          cache: 'no-cache',
          credentials: 'omit',
          signal: AbortSignal.timeout(CHECK_TIMEOUT)
        })
        if (!response.ok) throw new Error(`GitHub Release request returned HTTP ${response.status}`)
        const release = selectUpdate(await response.json(), app.getVersion(), platform)
        if (state.phase !== 'downloading' && state.phase !== 'ready' && state.phase !== 'installing') {
          publish(release ? { phase: 'available', release } : { phase: 'current' })
        }
      } catch (error) {
        if (reportCheckError) {
          const release = 'release' in previous ? previous.release : undefined
          const message = error instanceof Error && error.message === 'The installer for this device has not been published yet.'
            ? error.message
            : 'Could not check for updates. Please try again.'
          fail(error, message, release)
        } else {
          log.warn('Background update check failed', error)
        }
      } finally {
        activeCheck = undefined
      }
    })()
    return activeCheck
  }

  ipcMain.handle('updater:state', () => state)
  ipcMain.handle('updater:check', () => checkRelease(true))
  ipcMain.handle('updater:open-download', async () => {
    if (state.phase !== 'available' && state.phase !== 'error') return
    const release = state.release
    if (!release) return
    try {
      await shell.openExternal(release.downloadUrl)
    } catch (error) {
      if (state.phase === 'available' || state.phase === 'error') {
        fail(error, 'Could not open the installer download.', release)
      }
    }
  })
  ipcMain.handle('updater:download', async () => {
    if (platform !== 'windows' || (state.phase !== 'available' && state.phase !== 'error')) return
    const release = state.release
    if (!release?.inApp) return

    publish({ phase: 'downloading', release, percent: 0 })
    const progress = ({ percent }: { percent: number }) => {
      publish({ phase: 'downloading', release, percent: Math.max(0, Math.min(100, Math.round(percent))) })
    }
    autoUpdater.on('download-progress', progress)
    try {
      // Pin the updater feed to the exact Release checked above.
      const feed = new URL('.', release.downloadUrl).toString()
      autoUpdater.setFeedURL({ provider: 'generic', url: feed })
      const result = await autoUpdater.checkForUpdates()
      if (!result?.isUpdateAvailable || result.updateInfo.version !== release.version ||
          !result.updateInfo.files.some((file) => file.url === release.installer)) {
        throw new Error('Update metadata does not match the published installer.')
      }
      await autoUpdater.downloadUpdate()
      publish({ phase: 'ready', release })
    } catch (error) {
      fail(error, 'Could not download the update. You can download the installer from GitHub.', release)
    } finally {
      autoUpdater.removeListener('download-progress', progress)
    }
  })
  ipcMain.handle('updater:install', async () => {
    if (state.phase !== 'ready') return
    const { release } = state
    publish({ phase: 'installing', release })
    try {
      await stopBackend()
    } catch (error) {
      log.warn('Could not stop the AI backend before updating', error)
    }
    try {
      autoUpdater.quitAndInstall(false, true)
    } catch (error) {
      fail(error, 'Could not start the update installer. You can download it from GitHub.', release)
    }
  })

  if (platform) {
    setTimeout(() => void checkRelease(false), 5000).unref()
    setInterval(() => void checkRelease(false), CHECK_INTERVAL).unref()
  }
}
