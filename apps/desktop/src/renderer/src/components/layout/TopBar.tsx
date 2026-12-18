import { useUIStore } from '../../stores/ui.store'
import { tr } from '../../i18n/tr'
import React, { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useAudioStore } from '../../stores/audio.store'
import { useProjectStore } from '../../stores/project.store'
import { masterLevel, pause, play, stop } from '../../audio/engine'
import { startAnyRecording } from '../../audio/midiRecord'
import { stopAction } from '../../audio/transport'
import { historySize, redo, undo } from '../../shortcuts/history'
import { FileMenu } from './FileMenu'
import { runSyncAll, runSyncSelected, selectedAudioIds, useBeatMatch } from '../../beatmatch/store'
import logo from '../../brand/logo.png'
import { barAt, beatToSec } from '../../audio/timemap'
import { Icon } from './StudioIcon'
import { toggleLoop } from '../timeline/studioOps'
import { runAction } from '../../shortcuts/handlers'
import { PRODUCT_NAME } from '../../brand/identity'

// Level meter of the master output: real peaks from the audio engine, with a short fall-back
function LevelMeter(): React.ReactElement {
  const [level, setLevel] = useState(0)
  const { isPlaying } = useAudioStore()

  useEffect(() => {
    if (!isPlaying) { setLevel(0); return }
    let raf = 0
    let held = 0
    const loop = (): void => {
      held = Math.max(masterLevel(), held * 0.9)
      setLevel(held)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [isPlaying])

  const bars = 8
  return (
    <div title={tr('Master level')} style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 18, padding: '0 4px' }}>
      {Array.from({ length: bars }, (_, i) => {
        const on = level * bars > i + 0.2
        const hot = i >= bars - 1 ? 'var(--red)' : i >= bars - 3 ? 'var(--yellow)' : 'var(--green)'
        return <div key={i} style={{ width: 3, height: `${30 + (i / bars) * 70}%`, background: on ? hot : 'var(--bg-elevated)', borderRadius: 1 }} />
      })}
    </div>
  )
}

// Position display (bar.beat.tick) that follows the real play position
// The song position of the playhead: bar . beat . sixteenth (like a DAW), or minutes:seconds. A click switches.
function PositionDisplay(): React.ReactElement {
  const beat = useAudioStore((s) => s.currentBeat)
  const project = useProjectStore(s => s.project)
  const { index, beat: start, num, den } = barAt(project, beat)
  const [asTime, setAsTime] = useState(() => { try { return localStorage.getItem('ams-pos-time') === '1' } catch { return false } })
  const local = (beat - start) * den / 4
  const sec = beatToSec(project, beat)
  const text = asTime
    ? `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}.${String(Math.floor((sec % 1) * 10))}`
    : `${String(index + 1).padStart(3, '0')} ${Math.floor(local) + 1} ${Math.floor((local % 1) * 4) + 1} ${String(Math.floor((local * 4 % 1) * 240) + 1).padStart(3, '0')}`
  return (
    <><div className="tb-position" style={{ cursor: 'pointer' }}
      data-tooltip={asTime ? 'Song position in minutes:seconds. Click: bar . beat . sixteenth' : 'Song position: bar . beat . sixteenth (1.1.1 = the very start). Click: minutes:seconds'}
      onClick={() => { const v = !asTime; setAsTime(v); try { localStorage.setItem('ams-pos-time', v ? '1' : '0') } catch { /* no storage */ } }}>
      <small>{asTime ? tr('Time') : tr('Position')}</small>{text}
    </div><div className="signature"><small>{tr('Meter')}</small>{num}/{den}</div></>
  )
}

export function TopBar(): React.ReactElement {
  const { activeView, setActiveView, sidebarOpen, toggleSidebar, shortcutPreset } = useUIStore()
  const chatOpen = useUIStore((s) => s.chatOpen)
  const setChatOpen = useUIStore((s) => s.setChatOpen)
  const { t } = useTranslation()
  const {
    isPlaying, isRecording, countingIn, bpm, loading,
    setBpm, masterVolume, setMasterVolume,
    toggleMetronome, metronomeEnabled
  } = useAudioStore()
  const project = useProjectStore((s) => s.project)
  const dirty = useProjectStore((s) => s.dirty)
  const setProjectBpm = useProjectStore((s) => s.setBpm)
  // re-render when the undo history changes size
  useProjectStore((s) => s.project)
  const hist = historySize()
  // Stop button: jumps back to the start (default) or stays where it is; right-click chooses (kept for next time)
  const [stopStays, setStopStays] = useState(() => { try { return localStorage.getItem('ams-stop-stays') === '1' } catch { return false } })
  const [stopMenu, setStopMenu] = useState<{ x: number; y: number } | null>(null)
  const chooseStop = (stays: boolean): void => { setStopStays(stays); setStopMenu(null); try { localStorage.setItem('ams-stop-stays', stays ? '1' : '0') } catch { /* no storage */ } }
  const autoSync = useBeatMatch((s) => s.mode === 'auto')
  const setSyncMode = useBeatMatch((s) => s.setMode)

  // the tempo field: typed freely, taken on Enter or when leaving the field (before, every key was checked at once,
  // so typing "1" on the way to 128 was refused and the field jumped back: the tempo could not be changed)
  const curBpm = project.bpm || bpm                 // the project's tempo is the master (a loaded project brings its own)
  const [bpmDraft, setBpmDraft] = useState(String(curBpm))
  useEffect(() => { setBpmDraft(String(curBpm)) }, [curBpm])
  const applyBpm = (val: number): void => {
    const v = Math.round(Math.max(20, Math.min(300, val)) * 100) / 100
    setBpm(v)
    setProjectBpm(v)
    setBpmDraft(String(v))
  }
  const commitBpm = (text: string): void => {
    const val = parseFloat(text.replace(',', '.'))
    if (val >= 20 && val <= 300) applyBpm(val)
    else setBpmDraft(String(curBpm))
  }
  const stepBpm = (d: number): void => applyBpm(Math.round((curBpm + d) * 10) / 10)

  const toggleRecord = async (): Promise<void> => {
    if (isRecording) { pause(); return }
    const problem = await startAnyRecording()                    // MIDI on a MIDI track / in the Piano Roll
    if (problem) window.alert(tr(problem))
  }

  return (
    <>
    <header className={`app-topbar${/Mac/.test(navigator.platform) && navigator.userAgent.includes('Electron/') ? ' progression-topbar-mac' : ''}`} style={{ paddingInlineEnd: 8, gap: 0 }}>

      {/* Logo — no-drag region */}
      <div className="tb-section" style={{ marginRight: 4 }}>
        <div className="progression-wordmark">
          <img src={logo} alt="" width={32} height={32} />
          <span className="app-title">{PRODUCT_NAME}</span>
        </div>
      </div>

      <div className="tb-divider" />

      {/* File and undo */}
      <div className="tb-section" style={{ gap: 3 }}>
        <FileMenu />
        <button className="tb-btn" onClick={() => void undo()} disabled={hist.undo === 0} data-tooltip="Undo (Ctrl+Z)" style={{ opacity: hist.undo ? 1 : 0.35, fontSize: 14 }}>↶</button>
        <button className="tb-btn" onClick={() => void redo()} disabled={hist.redo === 0} data-tooltip="Redo (Ctrl+Y)" style={{ opacity: hist.redo ? 1 : 0.35, fontSize: 14 }}>↷</button>
      </div>

      <div className="tb-divider" />

      <span className="session-name">{dirty ? '• ' : ''}{project.name === 'Untitled Project' ? tr('Untitled Project') : project.name}</span>
      <div className="transport tb-section">
        <button className="tb-btn" title={tr('Go to beginning')} onClick={() => runAction('transport.toStart')}>
          <svg width="15" height="14" viewBox="0 0 15 14" fill="currentColor"><path d="M1 1h2v12H1zM13 1L4 7l9 6z"/></svg>
        </button>
        {/* Back to start */}
        <button className="tb-btn" onClick={() => (stopAction(isPlaying, stopStays) === 'pause' ? pause() : stop())}
          onContextMenu={(e) => { e.preventDefault(); setStopMenu({ x: e.clientX, y: e.clientY }) }}
          data-tooltip={stopStays ? tr('Stop: stays where it is, a second press goes back to the start. Right-click: change') : tr('Stop and back to the start. Right-click: stay where it is instead')}>
          <svg width="13" height="13" viewBox="0 0 13 13" fill="currentColor">
            <rect x="2" y="2" width="9" height="9" rx="1" />
          </svg>
        </button>

        {/* Play/Pause */}
        <button
          className={`tb-btn${isPlaying ? ' active' : ''}`}
          title={loading ? tr('Reading audio files…') : undefined}
          onClick={() => (isPlaying || isRecording ? pause() : void play())}
          data-tooltip={isPlaying ? t('toolbar.pause') : t('toolbar.play')}
          data-play="1"
          style={{ width: 36, height: 36, borderRadius: 8 }}
        >
          {isPlaying
            ? <svg width="13" height="13" viewBox="0 0 13 13" fill="currentColor">
                <rect x="2" y="2" width="3.5" height="9" rx="1"/>
                <rect x="7.5" y="2" width="3.5" height="9" rx="1"/>
              </svg>
            : <svg width="13" height="13" viewBox="0 0 13 13" fill="currentColor">
                <path d="M3 2 L11 6.5 L3 11 Z"/>
              </svg>
          }
        </button>

        {/* Record */}
        <button
          className={`tb-btn record${isRecording ? ' active' : ''}`}
          aria-label={countingIn ? tr('Counting in…') : t('toolbar.record')}
          onClick={() => void toggleRecord()}
          data-tooltip={countingIn ? tr('Counting in…') : t('toolbar.record')}
        >
          <svg width="11" height="11" viewBox="0 0 11 11" fill="currentColor">
            <circle cx="5.5" cy="5.5" r="4.5" />
          </svg>
        </button>
        {countingIn && <span className="transport-count-in" role="status">{tr('Counting in…')}</span>}
      </div>

      <div className="tb-divider" />

      <div className="tb-section lcd">
        <PositionDisplay />
        <div className="tb-bpm">
          <span style={{ color: 'var(--text-muted)', fontSize: 9, fontWeight: 600, letterSpacing: '0.08em' }}>BPM</span>
          <input
            type="text" inputMode="decimal"
            value={bpmDraft}
            title={tr('Project tempo: type a value (20–300) and press Enter, or use the arrow keys / mouse wheel (Shift: 0.1)')}
            onChange={(e) => setBpmDraft(e.target.value.replace(/[^0-9.,]/g, ''))}
            onFocus={(e) => e.target.select()}
            onBlur={() => commitBpm(bpmDraft)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              else if (e.key === 'Escape') { setBpmDraft(String(curBpm)); (e.target as HTMLInputElement).blur() }
              else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); stepBpm((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 0.1 : 1)) }
              e.stopPropagation()
            }}
            onWheel={(e) => { e.preventDefault(); stepBpm((e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.1 : 1)) }}
          />
        </div>
      </div>

      {/* Auto sync: new audio is stretched to the master BPM */}
      <div className="tb-section" style={{ marginLeft: 4 }}>
        <button
          className={`tb-btn${autoSync ? ' active' : ''}`}
          onClick={() => {
            const sel = selectedAudioIds()
            // several clips selected: sync them together (same start bar), whether auto-sync was on or not
            if (sel.length > 1) { if (!autoSync) setSyncMode('auto'); void runSyncSelected(sel); return }
            const on = !autoSync; setSyncMode(on ? 'auto' : 'ask'); if (on) void runSyncAll()
          }}
          data-tooltip={autoSync ? 'Auto-sync is ON: every audio is kept in time with the master BPM, beats on the grid. With several clips selected: click syncs them together (same start bar).' : 'Auto-sync is off. Click: all audio in the project is synced to the master BPM now, and new audio automatically. With several clips selected: they are synced together, beat 1 of each on the same bar.'}
          style={{ width: 'auto', padding: '0 8px', fontSize: 10, fontWeight: 800, letterSpacing: '0.05em' }}
        >
          {tr('AUTO SYNC')}
        </button>
      </div>

      <button className="tb-btn cycle-button" aria-pressed={!!project.loop?.enabled} title={tr('Cycle')} onClick={toggleLoop}><Icon name="loop" size={18}/></button>
      {/* Metronome */}
      <div className="tb-section">
        <button
          className={`tb-btn${metronomeEnabled ? ' active' : ''}`}
          onClick={toggleMetronome}
          data-tooltip={t('toolbar.metronome')}
          style={{ fontSize: 15 }}
        >
          ♩
        </button>
      </div>

      {/* Level meters */}
      <div className="tb-section" style={{ marginLeft: 4 }}>
        <LevelMeter />
      </div>

      {/* Spacer */}
      <div style={{ flex: 1, WebkitAppRegion: 'drag' } as React.CSSProperties} />

      {/* Master volume */}
      <div className="tb-section tb-volume">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="var(--text-muted)">
          <path d="M1 5h3l4-3v10l-4-3H1V5z"/>
          <path d="M9.5 4.5c1 1 1.5 1.5 1.5 2.5s-.5 1.5-1.5 2.5" stroke="var(--text-muted)" strokeWidth="1.2" fill="none" strokeLinecap="round"/>
          <path d="M11.5 2.5c1.5 1.5 2 3 2 4.5s-.5 3-2 4.5" stroke="var(--text-secondary)" strokeWidth="1.2" fill="none" strokeLinecap="round" opacity="0.5"/>
        </svg>
        <input
          type="range" min={0} max={1} step={0.01}
          value={masterVolume}
          onChange={e => setMasterVolume(parseFloat(e.target.value))}
        />
        <span style={{ fontSize: 10, color: 'var(--text-muted)', minWidth: 28, textAlign: 'right' }}>
          {Math.round(masterVolume * 100)}%
        </span>
      </div>

      {stopMenu && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 3000 }} onMouseDown={() => setStopMenu(null)} onContextMenu={(e) => { e.preventDefault(); setStopMenu(null) }}>
          <div onMouseDown={(e) => e.stopPropagation()}
            style={{ position: 'fixed', left: stopMenu.x, top: stopMenu.y, minWidth: 220, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 6, padding: 4, boxShadow: '0 6px 20px rgba(0,0,0,0.45)', fontSize: 12 }}>
            {([[false, 'Stop: back to the start'], [true, 'Stop: stay where it is']] as Array<[boolean, string]>).map(([stays, label]) => (
              <div key={String(stays)} onClick={() => chooseStop(stays)}
                style={{ padding: '6px 10px', borderRadius: 4, cursor: 'pointer', color: 'var(--text-primary)', display: 'flex', gap: 8 }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg-hover, rgba(255,255,255,0.08))' }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}>
                <span style={{ width: 12 }}>{stopStays === stays ? '✓' : ''}</span>{tr(label)}
              </div>
            ))}
          </div>
        </div>
      )}

      <button className="tb-btn" aria-label={tr('Settings')} title={tr('Settings')} onClick={() => activeView === 'settings' ? useUIStore.getState().closeSettings() : setActiveView('settings')}><Icon name="settings" size={18}/></button>
    </header>
    <nav className="workspace-nav">
      <button aria-pressed={sidebarOpen} onClick={toggleSidebar} title={tr('Inspector') + (shortcutPreset === 'cubase' ? ' (Alt+I)' : ' (I)')}><Icon name="inspector" />{tr('Inspector')}</button>
      <button aria-pressed={activeView === 'library'} onClick={() => setActiveView(activeView === 'library' ? useUIStore.getState().editor : 'library')}><Icon name="library" />{tr('Library')}</button>
      <i />
      <button aria-pressed={activeView === 'timeline'} onClick={() => setActiveView('timeline')}><Icon name="studio" />Studio</button>
      <button aria-pressed={activeView === 'piano-roll'} onClick={() => runAction('view.pianoRoll')}><Icon name="midi" />Piano Roll <kbd>{shortcutPreset === 'cubase' ? '⌃E' : 'P'}</kbd></button>
      <button aria-pressed={activeView === 'mixer'} onClick={() => runAction('view.mixer')}><Icon name="aux" />{tr('Mixer')} <kbd>X</kbd></button>
      <span style={{ flex: 1 }} />
      <button aria-pressed={activeView === 'create'} onClick={() => setActiveView('create')}><Icon name="create" />{tr('Create music')}</button>
      <select value="" aria-label={tr('Tools')} onChange={e => { setActiveView(e.target.value as 'mastering' | 'vocal-editor'); e.target.blur() }}>
        <option value="" disabled>{tr('Tools')}</option><option value="vocal-editor">{tr('Vocal Editor')}</option><option value="mastering">{tr('Mastering')}</option>
      </select>
      <i /><button className="assistant-toggle" aria-pressed={chatOpen} onClick={() => setChatOpen(!chatOpen)}><Icon name="ai" />{tr('AI Assistant')}</button>
    </nav>
    </>
  )
}
