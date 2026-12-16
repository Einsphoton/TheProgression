// The VST plugins found on this PC (Settings → Plugins): the result of the last search, which ones are ticked
// (shown in the app), the extra folders, and the search itself. Kept in plugins.json in the app's data folder.
// The search runs on first use and when a saved list predates the macOS scanner update.
import { create } from 'zustand'
import { host, vstInUse, type FailedPlugin, type PluginInfo } from '../audio/vst/host'
import { cleanFailed, cleanPlugins } from '../lib/pluginList'

const SCAN_VERSION = 1 // WaveShell results are read from a file and macOS Audio Units are included.

interface Saved { plugins: PluginInfo[]; failed: FailedPlugin[]; off: string[]; folders: string[]; scannedAt: number; scanVersion: number }

interface PluginsState extends Saved {
  defaultFolders: string[]            // the usual places of THIS system (see plugin-folders.ts)
  available: boolean | null          // the plugin host is installed
  loaded: boolean
  scanning: { done: number; total: number; file: string } | null
  error: string | null
  load: () => Promise<void>
  scan: () => Promise<void>
  setOn: (id: string, on: boolean) => void
  setAll: (on: boolean) => void
  addFolder: (path: string) => void
  removeFolder: (path: string) => void
  enabled: () => PluginInfo[]
}

// the folders plugins are usually installed in (the host also searches its own default places)
export const DEFAULT_FOLDERS = [
  'C:\\Program Files\\Common Files\\VST3',
  'C:\\Program Files\\VSTPlugins',
  'C:\\Program Files\\Steinberg\\VSTPlugins',
  'C:\\Program Files\\Common Files\\VST2',
  'C:\\Program Files\\Common Files\\Steinberg\\VST2',
  // 32-bit plugins (Windows puts them under "Program Files (x86)")
  'C:\\Program Files (x86)\\Common Files\\VST3',
  'C:\\Program Files (x86)\\VSTPlugins',
  'C:\\Program Files (x86)\\Steinberg\\VSTPlugins',
  'C:\\Program Files (x86)\\Common Files\\VST2',
  'C:\\Program Files (x86)\\Common Files\\Steinberg\\VST2',
]

const persist = (s: Saved): void => {
  void window.api?.plugins?.listWrite?.({ plugins: s.plugins, failed: s.failed, off: s.off, folders: s.folders, scannedAt: s.scannedAt, scanVersion: s.scanVersion })
}

export const usePluginsStore = create<PluginsState>()((set, get) => ({
  plugins: [], failed: [], off: [], folders: [], scannedAt: 0, scanVersion: 0, defaultFolders: [],
  available: null, loaded: false, scanning: null, error: null,

  load: async () => {
    if (get().loaded) return
    const available = await host.available()
    // the folder list of the system the app runs on: Windows Program Files, or ~/.vst3, /usr/lib/vst3 …
    let defaultFolders: string[] = DEFAULT_FOLDERS
    try { defaultFolders = (await window.api?.plugins?.folders?.()) ?? DEFAULT_FOLDERS } catch { /* older preload */ }
    let saved: Partial<Saved> | null = null
    try { saved = (await window.api?.plugins?.listRead?.()) as Partial<Saved> | null } catch { saved = null }
    if (get().loaded) return
    const scanVersion = saved?.scanVersion ?? 0
    set({
      available, loaded: true, defaultFolders,
      plugins: cleanPlugins(saved?.plugins), failed: cleanFailed(saved?.failed), off: saved?.off ?? [],
      folders: saved?.folders ?? [], scannedAt: saved?.scannedAt ?? 0, scanVersion,
    })
    const outdatedMacScan = scanVersion < SCAN_VERSION && defaultFolders.some((path) => path.endsWith('/Components'))
    if (available && (!saved || outdatedMacScan)) void get().scan()
  },

  scan: async () => {
    if (get().scanning) return
    set({ scanning: { done: 0, total: 0, file: '' }, error: null })
    const off = host.onEvent((m) => { if (m.event === 'scan') set({ scanning: { done: m.done, total: m.total, file: m.file } }) })
    try {
      await host.ensure()
      // the folder of the free instruments (Dexed, Surge XT) is always searched, also if it was taken out of the list
      let free = ''
      try { free = (await window.api?.plugins?.freeDir?.()) ?? '' } catch { /* not in the app */ }
      const usual = get().defaultFolders.length ? get().defaultFolders : DEFAULT_FOLDERS
      const paths = [...new Set([...usual, ...get().folders, ...(free ? [free] : [])])]
      const before = get().plugins
      const raw = await host.call<{ plugins: unknown; failed: unknown }>('scan', { paths, known: [], includeAudioUnits: true }, 3600000)
      const r = { plugins: cleanPlugins(raw?.plugins), failed: cleanFailed(raw?.failed) }
      // a plugin that worked before but failed this time (busy, slow to answer) keeps its place: it is not dropped
      const failedFiles = new Set(r.failed.map((f) => f.file))
      const audioUnitsFailed = r.failed.some((f) => f.format === 'AU')
      const foundIds = new Set(r.plugins.map((p) => p.id))
      const kept = before.filter((p) => !foundIds.has(p.id) && (failedFiles.has(p.file) || (audioUnitsFailed && p.format === 'AU')))
      const plugins = [...r.plugins, ...kept].sort((a, b) => a.name.localeCompare(b.name))
      set({ plugins, failed: r.failed, scannedAt: Date.now(), scanVersion: SCAN_VERSION })
      persist(get())
    } catch (e) {
      set({ error: (e as Error).message })
    } finally {
      off()
      set({ scanning: null })
      // the host was only started for the search: stop it again unless a plugin is playing
      if (!vstInUse()) host.release()
    }
  },

  setOn: (id, on) => {
    const offList = get().off.filter((x) => x !== id)
    if (!on) offList.push(id)
    set({ off: offList })
    persist(get())
  },
  setAll: (on) => { set({ off: on ? [] : get().plugins.map((p) => p.id) }); persist(get()) },
  addFolder: (path) => { if (!get().folders.includes(path)) { set({ folders: [...get().folders, path] }); persist(get()) } },
  removeFolder: (path) => { set({ folders: get().folders.filter((f) => f !== path) }); persist(get()) },
  enabled: () => get().plugins.filter((p) => !get().off.includes(p.id)),
}))
