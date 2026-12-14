import React, { useEffect, useRef, useState } from 'react'
import { tr } from '../../i18n/tr'
import { EngineConnections } from '../../brand/EngineConnections'

interface Group { id: string; name: string; desc: string; note?: string; recommended?: boolean }

const GROUPS: Group[] = [
  { id: 'core', name: 'Core backend', desc: 'API server, AI chat (Claude/ChatGPT), MIDI tools. Always installed.', recommended: true },
  { id: 'torch', name: 'PyTorch', desc: 'Needed by Demucs and most local AI models.', note: 'Large download. Variant below.', recommended: true },
  { id: 'demucs', name: 'Stem separation (Demucs)', desc: 'Vocals, drums, bass, piano, guitar.', recommended: true },
  { id: 'separator', name: 'Fast vocal separation (vocals + instrumental, 4 stems)', desc: 'Stem Splitter modes "Vocals + Instrumental" and "4 Stems on the graphics card": much faster than Demucs, ideal for karaoke and acapellas. Uses the graphics card on AMD / Intel (DirectX 12, also older cards like the R9 290) and NVIDIA, otherwise the processor. Needs Python 3.10 to 3.12.', note: 'Installs its own environment (about 1.5 GB, MDX-Net models through audio-separator); the model (about 60 MB) downloads on the first split. Graphics card use on AMD / Intel is experimental: it falls back to the processor if DirectML fails.' },
  { id: 'basicpitch', name: 'Audio → MIDI (basic-pitch)', desc: 'Default transcription engine.', recommended: true },
  { id: 'matchering', name: 'Mastering (Matchering)', desc: 'Match a mix to a reference track.', recommended: true },
  { id: 'whisper', name: 'Lyric timing (faster-whisper)', desc: 'Word timestamps for karaoke export.', recommended: true },
  { id: 'video', name: 'Video analysis', desc: 'OpenCV + librosa for the video composer.' },
  { id: 'acestep', name: 'Music generator (ACE-Step)', desc: 'Full songs + LoRA. Needs Git installed. Model weights download on first use.', note: 'Large download.' },
  { id: 'musicgen', name: 'Light music generators (MusicGen, AudioLDM 2, MusicLDM)', desc: 'Instrumental clips of 10 to 30 s. They run on old PCs without a graphics card, but take minutes.', note: 'Model weights are for non-commercial use (CC-BY-NC). Each model downloads 2 to 13 GB on first use.' },
  { id: 'acecpp', name: 'ACE-Step fast (AMD / Intel / NVIDIA graphics cards, Vulkan)', desc: 'ACE-Step 1.5 as a compact program instead of PyTorch: a 60 s song in well under a minute on a graphics card of any make, also old AMD and Intel cards (tested on a Radeon R9 290). Adds "ACE-Step 1.5 XL Turbo, fast" and "ACE-Step 1.5 Turbo, fast" to Create, with vocals and LoRA. No Python needed.', note: 'About 7 GB: the program (acestep.cpp, MIT) and the models in 4 bit (downloaded from Hugging Face into the models folder). Windows only for now.' },
  { id: 'gpuamd', name: 'Graphics card support (AMD / Intel, DirectX 12)', desc: 'Lets MusicGen small compose on your graphics card, about 3 times faster than the processor on an AMD Radeon R9 290. Installs its own environment (about 1.5 GB).', note: 'Experimental: torch-directml is a 2024 preview build. Only MusicGen small uses it so far; ACE-Step needs more graphics memory than old cards have.' },
  { id: 'ace15', name: 'ACE-Step 1.5: songs with vocals, also without a graphics card (experimental)', desc: 'Songs with vocals from your lyrics, 10 s to 10 min. The small turbo model (2B, 8 steps) also runs on the processor: slow, but it works with 16 GB RAM. With an NVIDIA card choose the CUDA variant of PyTorch above. Needs Python 3.11 or 3.12 and Git.', note: 'Installs its own environment (several GB) and fetches the project from GitHub; the model (about 10 GB) downloads on the first song. Code MIT; check the model card on Hugging Face for the weights. Written from the project documentation and not yet tested on real hardware: please report what happens.' },
  { id: 'singer', name: 'Singer: built-in voices sing your melody (Vocal Editor)', desc: 'Your MIDI melody and lyrics sung by one of the app\'s voices (pop, rock, rap). Runs on the processor; also works with a graphics card.', note: 'Installs its own environment and the singing model SoulX-Singer (about 4 GB in all, Apache 2.0). Voices: singers of the VocalSet dataset (CC BY 4.0).' },
  { id: 'voicechange', name: 'Voice exchange: a song sung by a built-in voice (Create → Singer)', desc: 'The music model makes the song, then its vocals are turned into the voice you chose in Create (Singer). Runs on the processor (about 15 minutes per minute of song) or much faster on an NVIDIA card.', note: 'Uses the singer\'s environment (installed with it) plus Seed-VC (GPL-3) and its models (about 2.4 GB).' },
  { id: 'aiinst', name: 'AI Instruments (MIDI-DDSP): orchestral instruments played by AI', desc: 'Plays your MIDI notes like a real musician: violin, viola, cello, double bass, flute, oboe, clarinet, saxophone, bassoon, trumpet, horn, trombone, tuba, with vibrato, bowing and breath. Runs on the processor, no graphics card needed. Needs Python 3.10 or 3.11.', note: 'Installs its own environment (TensorFlow, about 1.5 GB); the models (about 80 MB) download from GitHub. MIDI-DDSP by Google Magenta, Apache 2.0.' },
  { id: 'diffrhythm', name: 'DiffRhythm: full songs in one go (experimental, NVIDIA only)', desc: 'Songs with vocals from your lyrics, 95 s up to 4:45 in one step. Needs an NVIDIA graphics card with 8 GB or more, Git, and eSpeak NG on Windows.', note: 'Installs its own environment (several GB) and fetches the project from GitHub. Written from the project code and not yet tested on real hardware: please report what happens.' },
  { id: 'training', name: 'LoRA training (ACE-Step)', desc: 'Packages for training your own LoRA. Needs an NVIDIA graphics card to run; without one you can still build a bundle for another PC.', note: 'The trainer itself (35 MB) is fetched once from the ACE-Step project when you start a training. Needs Git.' },
  { id: 'muscriptor', name: 'Audio → MIDI (MuScriptor)', desc: 'More accurate transcription.', note: 'CC BY-NC 4.0: non-commercial use only, and only for music you have the rights to transcribe.' },
]

export function EnginesTab(): React.ReactElement {
  const [status, setStatus] = useState<EngineStatus | null>(null)
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const picked = selection ?? new Set(GROUPS.filter((group) => group.recommended && status?.installed[group.id] === false).map((group) => group.id))
  const [torch, setTorch] = useState('cpu')
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState<string[]>([])
  const [result, setResult] = useState<string | null>(null)
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (busy) return
    let active = true
    let checking = false
    const refresh = async (): Promise<void> => {
      if (checking) return
      checking = true
      try {
        const current = await window.api.engines.status()
        if (!active) return
        setStatus(current)
        setTorch((variant) => variant === 'cpu' && current.gpu === 'nvidia' ? 'cuda' : variant)
      } catch {
        if (active) setStatus(null)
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

  useEffect(() => window.api.engines.onLog((line) => setLog((previous) => [...previous.slice(-400), line])), [])

  useEffect(() => { logRef.current?.scrollTo(0, logRef.current.scrollHeight) }, [log])

  const toggle = (id: string) =>
    setSelection((previous) => {
      const next = new Set(previous ?? picked)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const chooseDir = async (dir: string | null) => {
    const next = dir ?? await window.api.dialog.pickFolder(tr('Engines folder'))
    if (dir === null && !next) return
    setBusy(true)
    try {
      const result = await window.api.engines.setDir(dir === '' ? null : next)
      setResult(result.ok ? null : (result.error ?? 'Could not change the folder.'))
      if (result.ok) setSelection(null)
    } catch {
      setResult('Could not change the folder.')
    } finally {
      setBusy(false)
    }
  }

  const install = async (): Promise<void> => {
    if (!status) return
    setBusy(true); setResult(null); setLog([])
    const groups = [...picked]
    if (status.installed.core === false && !groups.includes('core')) groups.unshift('core')
    const repair = groups.some((group) => status.installed[group] === true)
    try {
      const result = await window.api.engines.install(groups, torch, !repair)
      setResult(result.ok ? 'Installation finished.' : (result.error ?? 'Installation failed.'))
      if (result.ok) setSelection(null)
    } catch {
      setResult('Installation failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '10px 12px', border: '1px solid var(--border-mid)', borderRadius: 8, background: 'var(--bg-secondary)', marginBottom: 12 }}>
        <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', flex: 1 }}>{tr('New here, or something does not work? The setup assistant installs a complete package with one click, and repairs a broken installation.')}</span>
        <button className="btn btn-primary" style={{ fontSize: 12 }} onClick={() => window.dispatchEvent(new CustomEvent('ams-open-setup'))}>{tr('Setup assistant')}</button>
      </div>
      <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)', borderBottom: '1px solid var(--border)', paddingBottom: 10 }}>
        {tr('AI Engines')}
      </div>

      <EngineConnections key={String(status?.serverReady ?? false)} />

      {status?.enginesDir && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 12px', border: '1px solid var(--border-subtle)', borderRadius: 8 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>{tr('Engines folder')}</span>
            <span style={{ flex: 1, fontSize: 11, color: 'var(--text-secondary)', wordBreak: 'break-all' }}>{status.enginesDir}{status.diskFreeGb != null ? ` · ${status.diskFreeGb} GB ${tr('free')}` : ''}</span>
            <button className="btn" style={{ fontSize: 11 }} disabled={busy} onClick={() => chooseDir(null)}>{tr('Choose…')}</button>
            {!status.enginesDirIsDefault && <button className="btn" style={{ fontSize: 11 }} disabled={busy} onClick={() => chooseDir('')}>{tr('Default')}</button>}
          </div>
          <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{tr('Where the engines are installed (each takes 1 to 3 GB). Already installed engines stay in their old folder and are not found there any more after you change it: install them again in the new one. The models folder is set in Settings → Models.')}</span>
        </div>
      )}

      {status && !status.pythonFound && (
        <div style={{ color: 'var(--yellow)', fontSize: 12 }}>
          {tr('Python 3.10 to 3.12 was not found.')} {status.pythonHint && tr(status.pythonHint)}
        </div>
      )}
      {status && status.pythonFound && (
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          {tr('Python')} {status.pythonVersion} {tr('· GPU:')} {status.gpu === 'unknown' ? tr('could not be detected') : status.gpu} {tr('· AI backend:')} {status.serverReady ? tr('running') : tr('not running')}
        </div>
      )}
      {status?.pythonVersion && Number(status.pythonVersion.split('.')[1]) >= 13 && (
        <div style={{ color: 'var(--yellow)', fontSize: 11 }}>
          {tr('Python')} {status.pythonVersion} {tr('is very new: some engines (PyTorch, basic-pitch, Whisper) may fail to install. Python 3.11 is recommended.')} {status.pythonHint && tr(status.pythonHint)}
        </div>
      )}

      <div className="panel">
        {/* the DirectML add-on exists on Windows only: off Windows it would be a download that cannot work */}
        {GROUPS.filter(g => (g.id !== 'gpuamd' && g.id !== 'acecpp') || status?.platform === 'win32').map(g => {
          const done = status?.installed[g.id]
          const weights = status?.weights?.[g.id] ?? []
          return (
            <label key={g.id} style={{ display: 'flex', gap: 10, padding: '10px 12px', borderBottom: '1px solid var(--border-subtle)', alignItems: 'flex-start' }}>
              <input type="checkbox" checked={picked.has(g.id) || (g.id === 'core' && status?.installed.core === false)} disabled={g.id === 'core' || busy || !status} onChange={() => toggle(g.id)} />
              <span style={{ flex: 1 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>{g.name}</span>
                <span style={{ display: 'block', fontSize: 11, color: 'var(--text-secondary)' }}>{g.desc}</span>
                {weights.map((model) => <span key={model.name} title={model.dir} style={{ display: 'block', fontSize: 10, color: model.status === 'complete' ? 'var(--green)' : 'var(--text-muted)' }}>
                  {model.name}{' · '}{tr(model.status === 'complete' ? 'Downloaded' : model.status === 'partial' ? 'Partially downloaded' : 'Not downloaded yet')}
                </span>)}
                {g.note && <span style={{ display: 'block', fontSize: 10, color: 'var(--orange)' }}>{g.note}</span>}
              </span>
              <span style={{ fontSize: 10, color: done ? 'var(--green)' : 'var(--text-muted)' }}>{done === undefined ? tr('Unknown') : done ? tr('installed') : tr('not installed')}</span>
            </label>
          )
        })}
      </div>

      {(picked.has('torch') || picked.has('ace15')) && (
        <label style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
          {tr('PyTorch variant')}{' '}
          <select value={torch} onChange={e => setTorch(e.target.value)} disabled={busy}>
            <option value="cpu">{tr('CPU (works everywhere)')}</option>
            <option value="cuda">{tr('NVIDIA CUDA')}</option>
            {status?.platform === 'win32' && <option value="directml">{tr('AMD / any DirectX 12 GPU (DirectML, optional add-on)')}</option>}
          </select>
          <span style={{ display: 'block', marginTop: 4, fontSize: 10, color: 'var(--text-muted)' }}>
            {status?.platform === 'win32' ? tr('DirectML needs Python 3.12 or older. If it is not available the installer keeps the CPU build and carries on.') : tr('The CUDA variant is for NVIDIA cards. With an AMD card the AI runs on the processor in this version.')}
          </span>
        </label>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-primary" disabled={busy || !status?.pythonFound || (picked.size === 0 && status.installed.core !== false)} onClick={install}>
          {busy ? tr('Installing…') : tr('Install selected')}
        </button>
        {busy && <button className="btn btn-ghost" onClick={() => window.api.engines.cancel()}>{tr('Cancel')}</button>}
      </div>

      {result && <div style={{ fontSize: 12, color: result.startsWith('Installation finished') ? 'var(--green)' : 'var(--red)' }}>{result}</div>}
      {log.length > 0 && (
        <div ref={logRef} style={{ maxHeight: 180, overflow: 'auto', background: 'var(--bg-primary)', border: '1px solid var(--border-mid)', borderRadius: 6, padding: 8, fontFamily: 'monospace', fontSize: 10, color: 'var(--text-secondary)' }}>
          {log.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      )}
    </div>
  )
}
