import { applyOutput } from '../../audio/output'
import { sendToMastering } from '../../stores/mastering.store'
import { sendToStemSplitter, sendToAudioToMidi } from '../../stores/stemHandoff'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type LibraryTrack } from '../../lib/api'
import { settingLines } from '../../lib/songSettings'
import { useProjectStore } from '../../stores/project.store'
import { useAudioStore } from '../../stores/audio.store'
import { useUIStore } from '../../stores/ui.store'
import { WaveformSeek } from '../common/WaveformSeek'
import { importAudioFiles } from '../timeline/Timeline'
import { SamplesTab } from './SamplesTab'
import { seedAnalysis } from '../../beatmatch/store'
import { ExportDialog, parseTags } from '../common/ExportDialog'
import { matchesQuery, tagCounts, type SearchScope } from '../../lib/librarySearch'
import { tr, trf } from '../../i18n/tr'

const muted: React.CSSProperties = { fontSize: 11, color: 'var(--text-muted)' }
const mmss = (s: number | null): string => (s == null ? '?' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`)
const ENGINE: Record<string, string> = {
  'ace-step': 'ACE-Step', 'musicgen-small': 'MusicGen small', 'musicgen-medium': 'MusicGen medium', 'musicgen-large': 'MusicGen large',
  'audioldm2-music': 'AudioLDM 2', musicldm: 'MusicLDM', diffrhythm: 'DiffRhythm', 'ace-step-1.5': 'ACE-Step 1.5', 'ace-step-cpp': 'ACE-Step 1.5 Turbo (fast)', 'ace-step-cpp-xl': 'ACE-Step 1.5 XL Turbo (fast)', 'ace-music-flash': 'ACE Music v1 Flash'
}

const chip: React.CSSProperties = { fontSize: 10, padding: '1px 7px', borderRadius: 10, background: 'var(--bg-hover)', color: 'var(--text-secondary)', border: '1px solid var(--border-mid)', cursor: 'pointer' }

export function Library(): React.ReactElement {
  const [tracks, setTracks] = useState<LibraryTrack[]>([])
  const [dir, setDir] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [onlyFav, setOnlyFav] = useState(false)
  const [scope, setScope] = useState<SearchScope>('all')
  const [pickedTags, setPickedTags] = useState<string[]>([])
  const toggleTag = (g: string): void => setPickedTags((p) => (p.some((x) => x.toLowerCase() === g.toLowerCase()) ? p.filter((x) => x.toLowerCase() !== g.toLowerCase()) : [...p, g]))
  const [renaming, setRenaming] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const [playBytes, setPlayBytes] = useState<Uint8Array | null>(null)     // the playing file, for its waveform
  const [notice, setNotice] = useState<string | null>(null)
  const tab = useUIStore((s) => s.libraryTab)                       // kept in the store: Stem Splitter opens the Stems tab
  const setTab = useUIStore((s) => s.setLibraryTab)
  const [editTags, setEditTags] = useState<string | null>(null)
  const [details, setDetails] = useState<string | null>(null)        // the track whose prompt and lyrics are shown
  const [copied, setCopied] = useState<string | null>(null)
  const [exporting, setExporting] = useState<{ title: string; items: Array<{ path: string; name: string }> } | null>(null)
  const [aligning, setAligning] = useState<string | null>(null)       // a track id, or 'all'
  const [confirmAll, setConfirmAll] = useState(false)
  // where a song lands on the timeline: always bar 1 (all songs start together), or at the playhead
  const [insertAt, setInsertAt] = useState<'bar1' | 'playhead'>(() => { try { return localStorage.getItem('ams-insert-at') === 'playhead' ? 'playhead' : 'bar1' } catch { return 'bar1' } })
  const chooseInsert = (v: 'bar1' | 'playhead'): void => { setInsertAt(v); try { localStorage.setItem('ams-insert-at', v) } catch { /* storage unavailable */ } }
  const audio = useRef<HTMLAudioElement | null>(null)
  const url = useRef<string | null>(null)
  const setActiveView = useUIStore((s) => s.setActiveView)

  const load = useCallback(async () => {
    try {
      const r = await api.library.list()
      setTracks(r.tracks); setDir(r.dir); setError(null)
    } catch (e) { setError((e as Error).message) }
  }, [])

  useEffect(() => {
    void load()
    const id = window.setInterval(() => void load(), 5000)             // new songs appear while this is open
    return () => { window.clearInterval(id); audio.current?.pause(); if (url.current) URL.revokeObjectURL(url.current) }
  }, [load])

  const inTab = useMemo(() => tracks.filter((t) => (tab === 'stems') === (t.source === 'stem')), [tracks, tab])
  const shown = useMemo(() => inTab.filter((t) => (!onlyFav || t.favorite) && matchesQuery(t, query, scope, pickedTags)), [inTab, query, onlyFav, scope, pickedTags])
  const allTags = useMemo(() => tagCounts(inTab), [inTab])
  // stems of one split stay together
  const stemSets = useMemo(() => {
    const m = new Map<string, LibraryTrack[]>()
    for (const t of shown) { const k = t.stem_set ?? t.id; m.set(k, [...(m.get(k) ?? []), t]) }
    return [...m.values()]
  }, [shown])

  const play = async (t: LibraryTrack): Promise<void> => {
    if (playing === t.id) { audio.current?.pause(); setPlaying(null); return }
    try {
      const bytes = await window.api.fs.readFile(t.path)
      setPlayBytes(new Uint8Array(bytes))
      if (url.current) URL.revokeObjectURL(url.current)
      url.current = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
      audio.current ??= new Audio()
      void applyOutput(audio.current)
      audio.current.src = url.current
      audio.current.onended = () => setPlaying(null)
      await audio.current.play()
      setPlaying(t.id)
    } catch (e) { setError(`Cannot play this track: ${(e as Error).message}`) }
  }

  const toProject = async (t: LibraryTrack): Promise<void> => {
    seedAnalysis(t.path, t)                                   // tempo and first beat are known: no new measurement
    const startBeat = insertAt === 'bar1' ? 0 : Math.round(useAudioStore.getState().currentBeat)
    // loops know their exact tempo and start on beat 1: synced at once and never measured again
    const problems = await importAudioFiles([t.path], t.loop_bars && t.bpm
      ? { startBeat, warpBpm: t.bpm, gridFirst: 0, noBeatMatch: true }
      : { startBeat: insertAt === 'bar1' ? 0 : useAudioStore.getState().currentBeat })
    if (problems.length) { setError(problems.join(' ')); return }
    const tracks = useProjectStore.getState().project.tracks
    useProjectStore.getState().updateTrack(tracks[tracks.length - 1].id, { name: t.title })
    setNotice(trf('"{name}" was added to the Studio.', { name: t.title }))
  }

  const act = async (fn: () => Promise<unknown>): Promise<void> => {
    try { await fn(); await load() } catch (e) { setError((e as Error).message) }
  }

  // songs made before 0.11.0 can start with a little lead-in: cut it so that they start on beat 1
  const stopIfPlaying = (id?: string): void => { if (!id || playing === id) { audio.current?.pause(); setPlaying(null) } }
  const alignOne = async (t: LibraryTrack): Promise<void> => {
    stopIfPlaying(t.id); setAligning(t.id); setError(null)
    try { const r = await api.library.align(t.id); setNotice(`"${t.title}": ${r.message}`) } catch (e) { setError((e as Error).message) }
    setAligning(null); await load()
  }
  const alignEverything = async (): Promise<void> => {
    stopIfPlaying(); setConfirmAll(false); setAligning('all'); setError(null)
    try {
      const r = await api.library.alignAll()
      setNotice(r.checked === 0 ? 'All songs already start on beat 1.'
        : `${r.checked} songs checked, ${r.trimmed} cut to start on beat 1. The originals are kept (Restore original).${r.failed.length ? ` ${r.failed.length} failed.` : ''}`)
    } catch (e) { setError((e as Error).message) }
    setAligning(null); await load()
  }
  const unaligned = tracks.filter((t) => t.exists && !t.aligned && (t.source || 'generated') === 'generated').length

  return (
    <div style={{ padding: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div>
        <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--text-primary)' }}>{tr('Library')}</div>
        <div style={muted}>
          {tr('Every song you create is kept here for good, so nothing is lost when you close the app.')}
          {dir && <> {tr('Folder:')} <span style={{ fontFamily: 'monospace' }}>{dir}</span>{' '}
            <button className="btn btn-ghost" style={{ fontSize: 10, padding: '1px 8px' }} onClick={() => tracks[0] ? void window.api.files.showItem(tracks[0].path) : void window.api.shell.openPath(dir)}>{tr('Open folder')}</button></>}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 6 }}>
        {(['tracks', 'stems', 'samples'] as const).map((t) => (
          <button key={t} className={`btn ${tab === t ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { audio.current?.pause(); setPlaying(null); setTab(t) }}>
            {t === 'tracks' ? tr('My tracks') : t === 'stems' ? trf('Stems ({n})', { n: tracks.filter((x) => x.source === 'stem').length }) : tr('Samples (Ableton and others)')}
          </button>
        ))}
      </div>

      {tab === 'samples' && <SamplesTab />}
      {tab !== 'samples' && allTags.length > 0 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ ...muted, marginRight: 2 }}>{tr('Tags:')}</span>
          {allTags.map(([g, n]) => {
            const on = pickedTags.some((x) => x.toLowerCase() === g.toLowerCase())
            return <span key={g} style={{ ...chip, ...(on ? { background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)' } : {}) }} title={on ? tr('Click: no longer filter by this tag') : tr('Click: show only tracks with this tag (several tags: all of them)')} onClick={() => toggleTag(g)}>{g} <span style={{ opacity: 0.6 }}>{n}</span></span>
          })}
          {pickedTags.length > 0 && <button className="btn btn-ghost" style={{ fontSize: 10.5, padding: '1px 7px' }} onClick={() => setPickedTags([])}>{tr('Show all')}</button>}
          {(query || pickedTags.length > 0) && <span style={muted}>{trf('{n} found', { n: shown.length })}</span>}
        </div>
      )}

      {tab !== 'samples' && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 0 }}>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={scope === 'name' ? tr('Search by name…') : scope === 'tags' ? tr('Search by tag…') : tr('Search name, tag or BPM (e.g. house, 124, 120-130)…')} style={{ width: 300 }} />
          {query && <button className="btn btn-ghost" style={{ fontSize: 11, padding: '2px 7px' }} title={tr('Clear')} onClick={() => setQuery('')}>×</button>}
        </span>
        <select value={scope} onChange={(e) => setScope(e.target.value as SearchScope)} style={{ fontSize: 11 }} title={tr('Where to search')}>
          <option value="all">{tr('Name and tags')}</option>
          <option value="name">{tr('Name only')}</option>
          <option value="tags">{tr('Tags only')}</option>
        </select>
        <label style={{ ...muted, display: 'flex', gap: 4, alignItems: 'center' }}>
          <input type="checkbox" checked={onlyFav} onChange={(e) => setOnlyFav(e.target.checked)} /> {tr('Favourites only')}
        </label>
        <button className="btn btn-ghost" style={{ fontSize: 11 }} onClick={async () => {
          const paths = await window.api.dialog.openAudio()
          for (const p of paths) await act(() => api.library.importFile(p))
        }}>{tr('Add files to the library…')}</button>
        {unaligned > 0 && (confirmAll ? (
          <span style={{ ...muted, display: 'flex', gap: 4, alignItems: 'center' }}>
            {tr('Cut the lead-in of')} {unaligned} {tr('older songs? The originals are kept.')}
            <button className="btn btn-primary" style={{ fontSize: 11 }} onClick={() => void alignEverything()}>{tr('Yes, cut')}</button>
            <button className="btn btn-ghost" style={{ fontSize: 11 }} onClick={() => setConfirmAll(false)}>{tr('No')}</button>
          </span>
        ) : (
          <button className="btn btn-ghost" style={{ fontSize: 11 }} disabled={aligning !== null}
            title={tr('Songs made before version 0.11 may start with a little silence or lead-in. This cuts it, so that every song starts exactly on beat 1. Stems and imported files are not touched.')}
            onClick={() => setConfirmAll(true)}>{aligning === 'all' ? tr('Cutting…') : trf('Start all on beat 1 ({n})', { n: unaligned })}</button>
        ))}
        <span style={{ flex: 1 }} />
        <label style={{ ...muted, display: 'flex', gap: 4, alignItems: 'center' }}>{tr('Insert at')}
          <select value={insertAt} onChange={(e) => { chooseInsert(e.target.value as 'bar1' | 'playhead'); e.target.blur() }} style={{ fontSize: 11 }}>
            <option value="bar1">{tr('bar 1')}</option><option value="playhead">{tr('the playhead')}</option>
          </select>
        </label>
        <span style={muted}>{shown.length} {tr('of')} {inTab.length} {tab === 'stems' ? tr('stems') : tr('tracks')}</span>
      </div>}

      {tab !== 'samples' && error && <div style={{ color: 'var(--red)', fontSize: 12 }}>{error}</div>}
      {tab !== 'samples' && notice && <div style={{ color: 'var(--green)', fontSize: 12 }}>{notice} <button className="btn btn-ghost" style={{ fontSize: 10, padding: '1px 8px' }} onClick={() => setActiveView('timeline')}>{tr('Show Studio')}</button></div>}

      {tab === 'stems' && inTab.length === 0 && !error && (
        <div style={{ ...muted, border: '1px dashed var(--border-mid)', borderRadius: 10, padding: 24, lineHeight: 1.7 }}>
          {tr('No stems yet. Split a song in the')} <b>{tr('Stem Splitter')}</b> {tr('and press')} <b>{tr('Save to library')}</b>{tr(': its stems are kept here together, with tags, and can be exported for any DAW later.')}
        </div>
      )}

      {tab === 'stems' && stemSets.map((set) => (
        <div key={set[0].stem_set ?? set[0].id} style={{ border: '1px solid var(--border-mid)', borderRadius: 12, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <b style={{ fontSize: 13, color: 'var(--text-primary)' }}>{set[0].song ?? set[0].title}</b>
            <span style={muted}>{set.length} {tr('stems')}{set[0].bpm ? ` · ${Math.round(set[0].bpm)} BPM` : ''} · {new Date(set[0].created * 1000).toLocaleString()}</span>
            <span style={{ flex: 1 }} />
            <button className="btn btn-ghost" style={{ fontSize: 11 }} disabled={!set.some((t) => t.exists)}
              onClick={() => setExporting({ title: `${set[0].song ?? 'stems'} (${set.length} stems)`, items: set.filter((t) => t.exists).map((t) => ({ path: t.path, name: t.title })) })}>{tr('Export all…')}</button>
          </div>
          {set.map((t) => row(t))}
        </div>
      ))}

      {tab === 'tracks' && inTab.length > 0 && tracks.some((x) => x.source === 'stem') && (
        <div style={muted}>{tr('Saved stems are kept in the')} <button className="btn btn-ghost" style={{ fontSize: 11, padding: '1px 8px' }} onClick={() => setTab('stems')}>{tr('Stems')}</button> {tr('tab, grouped by song.')}</div>
      )}
      {tab === 'tracks' && inTab.length === 0 && !error && (
        <div style={{ ...muted, border: '1px dashed var(--border-mid)', borderRadius: 10, padding: 24, lineHeight: 1.7 }}>
          {tr('No tracks yet. Songs made in')} <b>{tr('Create music')}</b> {tr('appear here automatically.')}{tracks.some((x) => x.source === 'stem') && <> {tr('Your saved stems are in the')} <b>{tr('Stems')}</b> {tr('tab.')}</>}
        </div>
      )}

      {tab === 'tracks' && shown.map((t) => row(t))}
      {exporting && <ExportDialog title={exporting.title} items={exporting.items} onClose={() => setExporting(null)} />}
    </div>
  )

  function row(t: LibraryTrack): React.ReactElement {
    return (
      <div key={t.id} style={{ background: 'var(--bg-panel)', border: `1px solid ${playing === t.id ? 'var(--accent)' : 'var(--border-mid)'}`, borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10, opacity: t.exists ? 1 : 0.55 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <button className="btn btn-primary" style={{ width: 38, height: 38, borderRadius: 19, padding: 0, justifyContent: 'center' }} disabled={!t.exists}
            title={playing === t.id ? tr('Stop') : tr('Play')} onClick={() => void play(t)}>{playing === t.id ? '■' : '▶'}</button>

          <div style={{ flex: 1, minWidth: 0 }}>
            {renaming === t.id ? (
              <input autoFocus defaultValue={t.title} style={{ width: '100%', fontSize: 13 }}
                onBlur={(e) => { const v = e.target.value.trim(); setRenaming(null); if (v && v !== t.title) void act(() => api.library.patch(t.id, { title: v })) }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null) }} />
            ) : (
              <div onDoubleClick={() => setRenaming(t.id)} title={tr('Double-click to rename')} style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', overflowWrap: 'anywhere' }}>
                {t.title}{!t.exists && tr(' (file missing)')}
              </div>
            )}
            <div style={{ ...muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t.prompt}>{t.prompt || '—'}</div>
            {editTags === t.id ? (
              <input autoFocus defaultValue={(t.tags ?? []).join(', ')} placeholder={tr('tags, separated by commas')} style={{ width: '100%', fontSize: 11, marginTop: 2 }}
                onBlur={(e) => { setEditTags(null); void act(() => api.library.patch(t.id, { tags: parseTags(e.target.value) })) }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditTags(null) }} />
            ) : (t.tags?.length ?? 0) > 0 && (
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>
                {t.tags!.map((g) => <span key={g} style={chip} title={tr('Show everything with this tag')} onClick={() => toggleTag(g)}>{g}</span>)}
              </div>
            )}
            <div style={muted}>
              {t.loop_bars ? `loop ${t.loop_bars} bars · ` : ''}{mmss(t.duration)} · {t.bpm ? `${Math.round(t.bpm)} BPM · ` : ''}{t.trimmed ? `cut ${t.trimmed.toFixed(2)} s to beat 1 · ` : ''}{ENGINE[t.engine] ?? (t.engine || t.source)} · {new Date(t.created * 1000).toLocaleString()}{t.seed ? ` · seed ${t.seed}` : ''}
            </div>
          </div>
        </div>
        {/* the buttons in their own row, so the name and the details get the whole width */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', paddingLeft: 50 }}>
          <button className="btn btn-ghost" style={{ fontSize: 11 }} title={tr('Rename this song')} onClick={() => setRenaming(t.id)}>{tr('Rename')}</button>
          <button className="btn btn-ghost" style={{ fontSize: 11 }} title={tr('Tags: genre, mood or anything you want to search for')} onClick={() => setEditTags(t.id)}>{tr('Tags')}</button>
          {(t.prompt || t.lyrics) && (
            <button className={`btn ${details === t.id ? 'btn-primary' : 'btn-ghost'}`} style={{ fontSize: 11 }} title={tr('Show the prompt and the lyrics this song was made with')} onClick={() => setDetails(details === t.id ? null : t.id)}>📝 {tr('Prompt & lyrics')}</button>
          )}
          {t.original ? (
            <button className="btn btn-ghost" style={{ fontSize: 11 }} disabled={aligning !== null} title={tr('Undo the cut: put the untouched file back')}
              onClick={() => { stopIfPlaying(t.id); void act(() => api.library.restore(t.id)).then(() => setNotice(trf('"{name}": the original is back.', { name: t.title }))) }}>{tr('Restore original')}</button>
          ) : !t.aligned && t.exists && (t.source || 'generated') === 'generated' ? (
            <button className="btn btn-ghost" style={{ fontSize: 11 }} disabled={aligning !== null} title={tr('Cut the lead-in so that the song starts exactly on beat 1 (the original is kept)')}
              onClick={() => void alignOne(t)}>{aligning === t.id ? tr('Cutting…') : tr('Start on beat 1')}</button>
          ) : null}
          <button className="btn btn-ghost" style={{ fontSize: 16, color: t.favorite ? 'var(--yellow)' : 'var(--text-muted)' }} title={tr('Favourite')}
            onClick={() => void act(() => api.library.patch(t.id, { favorite: !t.favorite }))}>{t.favorite ? '★' : '☆'}</button>
          <button className="btn btn-ghost" style={{ fontSize: 11 }} disabled={!t.exists} onClick={() => void toProject(t)}>{tr('Add to project')}</button>
          <button className="btn btn-ghost" style={{ fontSize: 11 }} disabled={!t.exists} title={tr('Open this song in Mastering')} onClick={() => sendToMastering(t.path, t.title)}>{tr('Mastering')}</button>
          <button className="btn btn-ghost" style={{ fontSize: 11 }} disabled={!t.exists} title={tr('Split this song into vocals, drums, bass and more')} onClick={() => sendToStemSplitter(t.path, t.title)}>{tr('Stem Splitter')}</button>
          <button className="btn btn-ghost" style={{ fontSize: 11 }} disabled={!t.exists} title={tr('Turn this song into MIDI tracks (Audio → MIDI)')} onClick={() => sendToAudioToMidi(t.path)}>{tr('→ MIDI')}</button>
          <button className="btn btn-ghost" style={{ fontSize: 11 }} disabled={!t.exists} title={tr('Save a copy as WAV, AIFF, FLAC or MP3')}
            onClick={() => setExporting({ title: `"${t.title}"`, items: [{ path: t.path, name: t.title }] })}>{tr('Export…')}</button>
          <button className="btn btn-ghost" style={{ fontSize: 11 }} disabled={!t.exists} onClick={() => void window.api.files.showItem(t.path)}>{tr('Show file')}</button>
          {confirmId === t.id ? (
            <>
              <button className="btn btn-primary" style={{ background: 'var(--red)', fontSize: 11 }} onClick={() => { setConfirmId(null); if (playing === t.id) { audio.current?.pause(); setPlaying(null) } void act(() => api.library.remove(t.id, true)) }}>{tr('Delete file')}</button>
              <button className="btn btn-ghost" style={{ fontSize: 11 }} onClick={() => setConfirmId(null)}>{tr('No')}</button>
            </>
          ) : (
            <button className="btn btn-ghost" style={{ fontSize: 11 }} onClick={() => setConfirmId(t.id)}>{tr('Delete')}</button>
          )}
        </div>
        {details === t.id && (
          // the prompt and lyrics the song was made with: to read, copy, or make a new song from them
          <div style={{ marginLeft: 50, display: 'grid', gridTemplateColumns: t.lyrics ? '1fr 1fr' : '1fr', gap: 10 }}>
            {[['Prompt (style)', t.prompt], ...(t.lyrics ? [['Lyrics', t.lyrics]] : [])].map(([label, text]) => (
              <div key={label} style={{ background: 'var(--bg-tertiary)', border: '1px solid var(--border-subtle)', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <b style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', flex: 1 }}>{tr(label)}</b>
                  <button className="btn btn-ghost" style={{ fontSize: 10.5, padding: '1px 8px' }} disabled={!text}
                    onClick={() => { void navigator.clipboard.writeText(text).then(() => { setCopied(`${t.id}:${label}`); setTimeout(() => setCopied(null), 1500) }) }}>
                    {copied === `${t.id}:${label}` ? `✓ ${tr('Copied')}` : tr('Copy')}
                  </button>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-primary)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 260, overflow: 'auto', userSelect: 'text', lineHeight: 1.45 }}>{text || '—'}</div>
              </div>
            ))}
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11, color: 'var(--text-muted)' }}>
              <span>{ENGINE[t.engine] ?? (t.engine || t.source)}{t.seed ? ` · seed ${t.seed}` : ''}{t.bpm ? ` · ${Math.round(t.bpm)} BPM` : ''}</span>
              {t.settings ? (
                <button className="btn btn-primary" style={{ fontSize: 11 }}
                  title={tr('Open Create music with every setting this song was made with: change what you want and render again (same seed).')}
                  onClick={() => { useUIStore.getState().setCreatePrefill({ prompt: t.prompt, lyrics: t.lyrics, seed: t.seed ?? null, settings: t.settings }); setActiveView('create') }}>✦ {tr('Open in Create with all settings')}</button>
              ) : (
                <button className="btn btn-ghost" style={{ fontSize: 11 }} title={tr('Open Create music with this prompt and these lyrics, to make a new version')}
                  onClick={() => { useUIStore.getState().setCreatePrefill({ prompt: t.prompt, lyrics: t.lyrics, seed: t.seed ?? null }); setActiveView('create') }}>✦ {tr('Use again in Create music')}</button>
              )}
            </div>
            {t.settings && (
              // what the song was made with, at a glance (the full set opens in Create music)
              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: '2px 14px', flexWrap: 'wrap', fontSize: 11, color: 'var(--text-muted)' }}>
                <b style={{ textTransform: 'uppercase', letterSpacing: '0.06em', fontSize: 10.5 }}>{tr('Settings')}</b>
                {settingLines(t.settings).map(([k, v]) => <span key={k}>{tr(k)}: <span style={{ color: 'var(--text-secondary)' }}>{v}</span></span>)}
              </div>
            )}
          </div>
        )}
        {/* while it plays: the real waveform, click or drag to jump */}
        {playing === t.id && <WaveformSeek fileKey={t.path} bytes={playBytes} audio={audio.current} />}
      </div>
    )
  }
}
