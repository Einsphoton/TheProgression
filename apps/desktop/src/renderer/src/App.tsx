import { useAudioStore } from './stores/audio.store'
import { usePluginsStore } from './stores/plugins.store'
import { host, host32, onVstEdited, vstInUse, vstStateOf } from './audio/vst/host'
import { useMasteringStore } from './stores/mastering.store'
import { CloseGuard } from './components/common/CloseGuard'
import React, { useEffect, useState } from 'react'
import { UpdateToast } from './components/updater/UpdateToast'
import { api, baseUrl } from './lib/api'
import { useShortcuts } from './shortcuts/useShortcuts'
import { useMusicJob, watchExternalJobs } from './stores/musicJob.store'
import { useUIStore } from './stores/ui.store'
import { useProjectStore } from './stores/project.store'
import { TopBar } from './components/layout/TopBar'
import { Icon } from './components/layout/StudioIcon'
import { ChannelTab } from './components/timeline/ChannelTab'
import { NewTracks } from './components/timeline/NewTracks'
import { PianoRoll } from './components/piano-roll/PianoRoll'
import { Timeline } from './components/timeline/Timeline'
import { AiInstruments } from './components/instruments/AiInstruments'
import { Mixer } from './components/mixer/Mixer'
import { AudioToMidi } from './components/audio-to-midi/AudioToMidi'
import { VocalEditor } from './components/vocal-editor/VocalEditor'
import { AIChat } from './components/ai-chat/AIChat'
import { ComingSoon } from './components/common/ComingSoon'
import { Settings } from './components/settings/Settings'
import { CreateMusic } from './components/create/CreateMusic'
import { Library } from './components/library/Library'
import { Welcome } from './components/common/Welcome'
import { BeatMatchCard } from './beatmatch/BeatMatchCard'
import { QuantizeDialog } from './edit/GridControls'
import { AskTextDialog } from './components/common/AskText'
import { FeedbackButton } from './components/common/Feedback'
import { CrashPrompt } from './components/common/CrashPrompt'
import { Mastering } from './components/mastering/Mastering'
import { watchHostDevice } from './audio/output'
import { RackPanel } from './components/layout/RackPanel'
import { tr, trf } from './i18n/tr'
import { HardwareStatus } from './components/common/HardwareRings'

// Hardware info fetched from backend
interface HardwareInfo {
  gpu: string
  backend: string
  cores: number
  low_cpu: boolean
}

// A running music job stays visible in every view, with a click back to it.
function GeneratingBadge(): React.ReactElement | null {
  const job = useMusicJob((st) => st.job)
  const busy = job?.status === 'queued' || job?.status === 'running'
  if (!job || (!busy && job.status !== 'error')) return null
  const pct = job.step_total ? Math.round(((job.step ?? 0) / job.step_total) * 100) : null
  return (
    <>
      <span style={{ color: 'var(--border-mid)' }}>·</span>
      <button
        onClick={() => useUIStore.getState().setActiveView('create')}
        title={tr('Back to Create music')}
        style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 700,
          color: job.status === 'error' ? 'var(--red)' : 'var(--accent-light)' }}
      >
        {job.status === 'error' ? tr('Music generation failed: open') : `${tr('Generating music')}${pct !== null ? ` ${pct}%` : '…'}${job.stage_text ? ` · ${job.stage_text.slice(0, 40)}` : ''}`}
      </button>
      {busy && !job.cancel && (
        <button onClick={() => void useMusicJob.getState().cancel()} title={tr('Cancel music generation')}
          style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 700, color: 'var(--red)', padding: '0 2px' }}>✕</button>
      )}
    </>
  )
}

function StatusBar({ hw, base, onSetup }: {
  hw: HardwareInfo | null; base: string; onSetup: () => void
}): React.ReactElement {
  const { project } = useProjectStore()
  const gpuLabel = hw
    ? `${hw.gpu || 'CPU'} · ${hw.backend.toUpperCase()}`
    : tr('AI backend offline — click to open Settings → AI Engines')

  return (
    <footer className="app-statusbar">
      <span>The Progression v{__APP_VERSION__}</span>
      <span style={{ color: 'var(--border-mid)' }}>·</span>
      <span>{project.name === 'Untitled Project' ? tr('Untitled Project') : project.name}</span>
      <span style={{ color: 'var(--border-mid)' }}>·</span>
      {hw ? <HardwareStatus /> : (
        <span onClick={onSetup} style={{ color: 'var(--accent-light)', cursor: 'pointer' }}>{gpuLabel}</span>
      )}
      {hw?.low_cpu && (
        <>
          <span style={{ color: 'var(--border-mid)' }}>·</span>
          <span style={{ color: 'var(--orange)' }}>{tr('Low-CPU mode')}</span>
        </>
      )}
      <GeneratingBadge />
      <span style={{ flex: 1 }} />
      <FeedbackButton />
    </footer>
  )
}

// VST plugins: the list (and the first search after installing), unsaved plugin settings, a crashed host
function usePluginWatch(): void {
  useEffect(() => {
    void usePluginsStore.getState().load()
    // a plugin's window changed its settings: a Studio plugin makes the project unsaved; a Mastering plugin's
    // settings are kept with the song's chain at once (they are used for the export too)
    const pending = new Map<string, number>()
    const offChanged = onVstEdited((id, scope) => {
      if (scope === 'studio') { if (!useProjectStore.getState().dirty) useProjectStore.setState({ dirty: true }); return }
      window.clearTimeout(pending.get(id))
      pending.set(id, window.setTimeout(() => {
        void vstStateOf(id).then((state) => {
          if (!state) return
          const m = useMasteringStore.getState()
          const slot = m.chain.slots.find((x) => x.id === id)
          if (slot?.type !== 'vst' || !slot.p.vst) return
          m.setChain({ ...m.chain, slots: m.chain.slots.map((x) => (x.id === id && x.type === 'vst' ? { ...x, p: { vst: { ...x.p.vst!, state } } } : x)) })
        })
      }, 800))
    })
    const warn = (): void => {
      if (!vstInUse() && !useAudioStore.getState().isPlaying) return
      window.alert(tr('The plugin host stopped (a plugin may have crashed). Press Play again: the plugins are loaded again with their last saved settings.'))
    }
    const offExit = [host.onExit(warn), host32.onExit(warn)]
    // the output device chosen in Settings → Audio is not connected: say so once, the app plays on the default device
    let told = false
    const noDevice = (): void => { if (told) return; told = true; window.alert(tr('The audio output device chosen in Settings → Audio is not connected. The app plays through the Windows default device for now.')) }
    window.addEventListener('ams-audio-device-missing', noDevice)
    return () => { offChanged(); offExit.forEach((o) => o()); window.removeEventListener('ams-audio-device-missing', noDevice) }
  }, [])
}

function PianoSource(): React.ReactElement {
  const tracks = useProjectStore(s => s.project.tracks)
  const trackId = useProjectStore(s => s.selectedTrackId)
  const clipId = useProjectStore(s => s.selectedClipId)
  const midi = tracks.filter(t => t.type !== 'audio' && t.type !== 'group')
  const current = midi.find(t => t.id === trackId)
  const regions = current?.clips.filter(c => !c.audioFile) ?? []
  const st = useProjectStore.getState()
  return <div className="piano-source">
    {!!midi.length && <select aria-label={tr('Track')} value={current?.id ?? ''} style={{ color: current?.color }} onChange={e => {
      const t = midi.find(t => t.id === e.target.value)
      if (t) { st.selectTrack(t.id); st.selectClip(t.clips.find(c => !c.audioFile)?.id ?? null) }
      e.target.blur()
    }}>
      {!current && <option disabled value="">{tr('Select a MIDI track')}</option>}
      {midi.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select>}
    {regions.length > 1 && <select aria-label={tr('Clip')} value={regions.find(c => c.id === clipId)?.id ?? regions[0].id}
      onChange={e => { st.selectClip(e.target.value); e.target.blur() }}>
      {regions.map(c => <option key={c.id} value={c.id}>{c.name || 'MIDI'} · {tr('Beat')} {Number((c.startTime + 1).toFixed(2))}</option>)}
    </select>}
  </div>
}

export default function App(): React.ReactElement {
  const { theme } = useUIStore()
  // an older version may have stored the removed 'music-gen' view
  const activeView = useUIStore((s) => ((s.activeView as string) === 'music-gen' ? 'create' : s.activeView))
  const [hw, setHw] = useState<HardwareInfo | null>(null)
  usePluginWatch()
  const chatOpen = useUIStore((s) => s.chatOpen)
  const [base, setBase] = useState('')
  const setActiveView = useUIStore(s => s.setActiveView)

  // keyboard shortcuts (Ableton Live or Cubase layout, chosen in Settings → Shortcuts)
  useShortcuts()

  // Settings → Audio → ASIO: the plugin host plays the sound on the chosen device
  useEffect(() => watchHostDevice(), [])
  // MIDI keyboards and controllers (Settings → MIDI) work from the start, on every page
  useEffect(() => { void import('./midi/hardware').then((m) => m.startMidiHardware()) }, [])
  // the sound pack (real instruments for MIDI tracks), if installed
  useEffect(() => { void import('./audio/soundbank').then((m) => m.loadSoundPack()) }, [])
  // MCP: tools of the backend (Claude, agents) work on the open project through this window
  useEffect(() => { void import('./lib/appBridge').then((m) => m.startAppBridge()); watchExternalJobs() }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  useEffect(() => {
    // Poll backend for hardware info; clear it when the backend goes away
    const tryFetch = () =>
      Promise.all([api.health(), baseUrl()])
        .then(([d, url]) => { setHw(d.hardware ?? null); setBase(url) })
        .catch(() => { setHw(null); baseUrl().then(setBase) })
    tryFetch()
    const id = setInterval(tryFetch, 10000)
    return () => clearInterval(id)
  }, [])

  const renderPanel = () => {
    switch (activeView) {
      case 'vocal-editor':  return <VocalEditor />
      case 'instruments':   return <AiInstruments />
      case 'video-composer':return <ComingSoon name={tr('Video Composer')} icon="🎬" />
      case 'create':        return <CreateMusic />
      case 'library':       return <Library />
      case 'mastering':     return <Mastering />
      case 'karaoke':       return <ComingSoon name={tr('Karaoke Export')} icon="🎙" />
      case 'cloud':         return <ComingSoon name={tr('Cloud Rendering (Pro)')} icon="☁"
        text={tr('Render on fast NVIDIA graphics cards in the cloud: a song in a few minutes, also on a PC without a strong graphics card. An optional paid extra; everything you have now stays free and runs on your own PC.')}>
        </ComingSoon>
      case 'settings':      return <Settings />
      default:              return null
    }
  }

  const { editor, sidebarOpen, panelHeight, mixerHeight, pianoExpanded, newTrackOpen } = useUIStore()
  const track = useProjectStore(s => s.project.tracks.find(t => t.id === s.selectedTrackId))
  const panel = renderPanel()
  const transcription = useUIStore(s => s.transcriptionOpen)
  const piano = editor === 'piano-roll'
  const mixer = activeView === 'mixer'
  const back = (): void => activeView === 'settings' ? useUIStore.getState().closeSettings() : setActiveView(editor)
  return (
    <div className="app-shell">
      <TopBar />
      <div className="app-body">
        {sidebarOpen && <ChannelTab onClose={useUIStore.getState().toggleSidebar} />}
        <main className="app-main">
          <div className="arrangement" hidden={piano && pianoExpanded && !mixer}><Timeline /></div>
          {piano && <section className="piano-pane" hidden={mixer} style={pianoExpanded ? { flex: 1 } : { height: panelHeight, maxHeight: 'calc(100% - 140px)' }}>
            {!pianoExpanded && <PanelResizer />}
            <div className="editor-caption"><Icon name="midi" /> Piano Roll <PianoSource />
              <button title={tr('Expand / restore')} onClick={() => useUIStore.setState({ pianoExpanded: !pianoExpanded })}><Icon name="expand" size={14} /></button>
              <button title={tr('Close')} onClick={() => setActiveView('timeline')}><Icon name="close" /></button>
            </div>
            <div className="piano-body"><PianoRoll compact={!pianoExpanded} /></div>
          </section>}
          {mixer && <section className="floating-mixer" style={{ height: mixerHeight }}>
            <PanelResizer mixer /><Mixer />
          </section>}
        </main>
        {(activeView === 'instruments' || transcription) && <div className="studio-shade" />}
        {panel && <section className={`tool-window${activeView === 'instruments' ? ' player-window' : ''}`}>
          <div className="editor-caption">
            <button onClick={back}>‹ {tr('Back')}</button>
            <span className="track-tag">{activeView === 'instruments' ? track?.name : ''}</span>
            <button onClick={back} title={tr('Close')}><Icon name="close" /></button>
          </div>
          <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>{panel}</div>
        </section>}
        {transcription && <section className="tool-window transcription-window" role="dialog" aria-label={tr('Transcribe full song by instrument…')}>
          <div className="editor-caption"><Icon name="midi" /><span className="track-tag">{tr('Transcribe full song by instrument…')}</span>
            <button onClick={() => useUIStore.setState({ transcriptionOpen: false })} title={tr('Close')}><Icon name="close" /></button>
          </div>
          <div style={{ flex: 1, minHeight: 0 }}><AudioToMidi /></div>
        </section>}
        {newTrackOpen && <NewTracks />}

        {/* Hardware rack look: the effects of the selected track as rack modules */}
        {theme === 'rack' && ['timeline', 'piano-roll', 'mixer'].includes(activeView) && <RackPanel />}

        {/* AI Chat sidebar */}
        <div className={`ai-chat-sidebar${chatOpen ? '' : ' collapsed'}`} hidden={!chatOpen}>
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <AIChat compact />
          </div>
        </div>

      </div>

      <StatusBar hw={hw} base={base} onSetup={() => { sessionStorage.setItem('ams-settings-tab', 'engines'); setActiveView('settings') }} />
      <UpdateToast />
      <Welcome />
      <BeatMatchCard />
      <QuantizeDialog />
      <AskTextDialog />
      <CloseGuard />
      <CrashPrompt />
    </div>
  )
}

// The line between the Studio and the panel under it: drag it up or down to share the height.
function PanelResizer({ mixer = false }: { mixer?: boolean }): React.ReactElement {
  const setPanelHeight = (h: number): void => useUIStore.setState(mixer ? { mixerHeight: h } : { panelHeight: h })
  const start = React.useRef<{ y: number; h: number } | null>(null)
  return (
    <div title={tr('Drag to resize the Studio and the panel below (double-click: default)')}
      className="editor-resize"
      onDoubleClick={() => setPanelHeight(mixer ? 424 : 360)}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId)
        start.current = { y: e.clientY, h: e.currentTarget.parentElement!.clientHeight }
      }}
      onPointerMove={(e) => {
        if (!start.current) return
        const max = Math.max(160, window.innerHeight - 220)       // keep some Studio visible
        setPanelHeight(Math.round(Math.min(max, Math.max(mixer ? 280 : 200, start.current.h + (start.current.y - e.clientY)))))
      }}
      onLostPointerCapture={() => { start.current = null }} />
  )
}
