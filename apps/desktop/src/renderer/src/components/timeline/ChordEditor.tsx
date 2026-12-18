import { useLayoutEffect, useState, type ReactElement } from 'react'
import { previewNote } from '../../audio/engine'
import { CHORD_NOTES, CHORD_QUALITIES, chordPreviewNotes, chordQuality, formatChordSymbol, readChordSymbol, recognizeChord, type ChordSymbol } from '../../edit/chordSymbols'
import { tr } from '../../i18n/tr'
import { captureMidiNotes, settingsOf, useMidiHw } from '../../midi/hardware'
import { Icon } from '../layout/StudioIcon'

const KEYBOARD = Array.from({ length: 48 }, (_, index) => 48 + index)
const isBlack = (pitch: number): boolean => [1, 3, 6, 8, 10].includes(pitch % 12)
const noteChoices = (current: string): string[] => current && !CHORD_NOTES.includes(current) ? [...CHORD_NOTES, current] : CHORD_NOTES

export function ChordEditor({ symbol, setSymbol }: { symbol: string; setSymbol: (symbol: string) => void }): ReactElement {
  const listening = useMidiHw(s => s.ports.some(port =>
    port.type === 'input' && port.state === 'connected' && settingsOf(port.name, s.devices).notes))
  const [unrecognized, setUnrecognized] = useState(false)
  useLayoutEffect(() => {
    let timer: number | undefined
    const stopCapture = captureMidiNotes(held => {
      window.clearTimeout(timer)
      // MIDI sends each key separately, so give a played chord a moment to arrive.
      timer = window.setTimeout(() => {
        const detected = recognizeChord(held)
        setUnrecognized(!detected && new Set(held.map(pitch => pitch % 12)).size > 1)
        if (detected) setSymbol(formatChordSymbol(detected))
      }, 120)
    })
    return () => {
      window.clearTimeout(timer)
      stopCapture()
    }
  }, [setSymbol])

  const parsed = readChordSymbol(symbol)
  const chord = parsed ?? { root: 'C', suffix: '', bass: '' }
  const quality = chordQuality(chord.suffix)
  const choices = CHORD_QUALITIES[quality]?.voicings
  const pitches = chordPreviewNotes(parsed)
  const update = (patch: Partial<ChordSymbol>): void => setSymbol(formatChordSymbol({ ...chord, ...patch }))
  let whites = 0

  return <div className="chord-editor-fields">
    <div className="chord-symbol-row">
      <label>{tr('Chord symbol')}
        <input required value={symbol} spellCheck={false}
          placeholder={tr('e.g. F#m7, C/E')} onChange={e => setSymbol(e.currentTarget.value)} />
      </label>
      <button type="button" className="btn btn-ghost chord-audition" disabled={!pitches.length}
        onClick={() => { for (const pitch of pitches) void previewNote(pitch, 82) }}>
        <Icon name="audition" size={15} />{tr('Audition chord')}
      </button>
    </div>
    <div className="chord-controls">
      <label>{tr('Root note')}<select value={chord.root} onChange={e => update({ root: e.currentTarget.value })}>
        {noteChoices(chord.root).map(note => <option key={note}>{note}</option>)}
      </select></label>
      <label>{tr('Chord quality')}<select value={quality} onChange={e => {
        const selected = CHORD_QUALITIES[Number(e.currentTarget.value)]
        if (selected) update({ suffix: selected.voicings[0][0] })
      }}>
        {quality < 0 && <option value={-1}>{tr('Custom symbol')}</option>}
        {CHORD_QUALITIES.map((q, i) => <option value={i} key={q.label}>{tr(q.label)}</option>)}
      </select></label>
      <label>{tr('Extension')}<select value={chord.suffix} disabled={!choices}
        onChange={e => update({ suffix: e.currentTarget.value })}>
        {choices?.map(([suffix, label]) => <option value={suffix} key={suffix}>{tr(label)}</option>)}
      </select></label>
      <label>{tr('Bass note')}<select value={chord.bass} onChange={e => update({ bass: e.currentTarget.value })}>
        <option value="">{tr('Same as root')}</option>
        {noteChoices(chord.bass).map(note => <option key={note}>{note}</option>)}
      </select></label>
    </div>
    <div className="chord-keyboard" aria-hidden="true">
      {KEYBOARD.map(pitch => {
        const black = isBlack(pitch)
        const left = black ? whites - 0.32 : whites++
        return <i key={pitch} className={`${black ? 'black' : 'white'}${pitches.includes(pitch) ? ' active' : ''}`}
          style={{ left: `${left * 100 / 28}%`, width: `${(black ? 0.64 : 1) * 100 / 28}%` }} />
      })}
    </div>
    <div className="chord-midi-status" role="status">
      <Icon name="midi" size={15} />
      {tr(!listening ? 'Connect a MIDI keyboard with Notes enabled to play a chord.'
        : unrecognized ? 'Chord not recognized. Play another voicing or type the symbol.'
          : 'Play a chord on your MIDI keyboard to fill in the symbol.')}
    </div>
  </div>
}
