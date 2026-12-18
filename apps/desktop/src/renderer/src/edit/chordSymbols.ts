const MAJOR = [0, 4, 7]
const MINOR = [0, 3, 7]
const DIM = [0, 3, 6]
const AUG = [0, 4, 8]
const SUS4 = [0, 5, 7]

type Voicing = readonly [suffix: string, label: string, intervals: readonly number[]]

export const CHORD_QUALITIES: ReadonlyArray<{ label: string; voicings: readonly Voicing[] }> = [
  { label: 'Major', voicings: [
    ['', 'Triad', MAJOR], ['6', '6', [...MAJOR, 9]], ['add9', 'Add 9', [...MAJOR, 14]],
    ['maj7', 'Major 7', [...MAJOR, 11]], ['maj9', 'Major 9', [...MAJOR, 11, 14]],
    ['maj13', 'Major 13', [...MAJOR, 11, 14, 21]]
  ] },
  { label: 'Minor', voicings: [
    ['m', 'Triad', MINOR], ['m6', '6', [...MINOR, 9]], ['madd9', 'Add 9', [...MINOR, 14]],
    ['m7', '7', [...MINOR, 10]], ['m(maj7)', 'Major 7', [...MINOR, 11]],
    ['m9', '9', [...MINOR, 10, 14]], ['m11', '11', [...MINOR, 10, 14, 17]],
    ['m13', '13', [...MINOR, 10, 14, 21]]
  ] },
  { label: 'Dominant', voicings: [
    ['7', '7', [...MAJOR, 10]], ['9', '9', [...MAJOR, 10, 14]],
    ['11', '11', [...MAJOR, 10, 14, 17]], ['13', '13', [...MAJOR, 10, 14, 21]],
    ['7(b9)', '7♭9', [...MAJOR, 10, 13]], ['7(#9)', '7♯9', [...MAJOR, 10, 15]],
    ['7(#11)', '7♯11', [...MAJOR, 10, 18]], ['7(b13)', '7♭13', [...MAJOR, 10, 20]]
  ] },
  { label: 'Diminished', voicings: [['dim', 'Triad', DIM], ['dim7', '7', [...DIM, 9]], ['m7b5', 'Half-diminished 7', [...DIM, 10]]] },
  { label: 'Augmented', voicings: [['aug', 'Triad', AUG], ['aug7', '7', [...AUG, 10]]] },
  { label: 'Suspended', voicings: [['sus2', 'Sus 2', [0, 2, 7]], ['sus4', 'Sus 4', SUS4], ['7sus4', '7 sus 4', [...SUS4, 10]]] },
  { label: 'Power chord', voicings: [['5', '5', [0, 7]]] }
]

export const CHORD_NOTES = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B']
const ALIASES: Record<string, string> = {
  maj: '', M: '', min: 'm', '-': 'm', min7: 'm7', '-7': 'm7', M7: 'maj7', 'Δ': 'maj7',
  '+': 'aug', '+7': 'aug7', 'o': 'dim', '°': 'dim', '°7': 'dim7', 'ø': 'm7b5', 'ø7': 'm7b5',
  'm7(b5)': 'm7b5', sus: 'sus4', dom7: '7', '7b9': '7(b9)', '7#9': '7(#9)', '7#11': '7(#11)', '7b13': '7(b13)'
}
const PITCH_CLASS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const PITCH_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const CHORD_VOICINGS = CHORD_QUALITIES.flatMap(quality => quality.voicings)

export interface ChordSymbol { root: string; suffix: string; bass: string }

export function readChordSymbol(symbol: string): ChordSymbol | null {
  const text = symbol.trim().replaceAll('♯', '#').replaceAll('♭', 'b')
  const m = /^([A-Ga-g][#b]?)([^/]*?)(?:\s*\/\s*([A-Ga-g][#b]?))?$/.exec(text)
  if (!m) return null
  const note = (name: string): string => name ? name[0].toUpperCase() + name.slice(1) : ''
  const suffix = m[2].trim()
  return { root: note(m[1]), suffix: Object.hasOwn(ALIASES, suffix) ? ALIASES[suffix] : suffix, bass: note(m[3] ?? '') }
}

export function formatChordSymbol(chord: ChordSymbol): string {
  return chord.root + chord.suffix + (chord.bass ? '/' + chord.bass : '')
}

export function chordQuality(suffix: string): number {
  return CHORD_QUALITIES.findIndex(quality => quality.voicings.some(voicing => voicing[0] === suffix))
}

export function recognizeChord(pitches: readonly number[]): ChordSymbol | null {
  const notes = [...new Set([...pitches].sort((a, b) => a - b).map(pitch => pitch % 12))]
  if (notes.length < 2) return null
  const [bass, ...upperNotes] = notes
  const match = (tones: number[]): ChordSymbol | null => {
    for (const root of tones) {
      const voicing = CHORD_VOICINGS.find(([, , intervals]) =>
        intervals.length === tones.length && intervals.every(interval => tones.includes((root + interval) % 12)))
      if (voicing) return { root: PITCH_NAMES[root], suffix: voicing[0], bass: root === bass ? '' : PITCH_NAMES[bass] }
    }
    return null
  }
  // Prefer a complete chord (root position first, then inversions) before treating the bass as an extra note.
  const lowestPitch = Math.min(...pitches)
  const bassDoubled = pitches.some(pitch => pitch !== lowestPitch && pitch % 12 === bass)
  return match(notes) ?? (upperNotes.length >= 3 && !bassDoubled ? match(upperNotes) : null)
}

export function chordPreviewNotes(chord: ChordSymbol | null): number[] {
  if (!chord) return []
  const voicing = CHORD_QUALITIES[chordQuality(chord.suffix)]?.voicings.find(v => v[0] === chord.suffix)
  if (!voicing) return []
  const pitchClass = (name: string): number => (PITCH_CLASS[name[0]] + (name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0) + 12) % 12
  const root = 60 + pitchClass(chord.root)
  const tones = voicing[2].map(interval => root + interval)
  return chord.bass ? [48 + pitchClass(chord.bass), ...tones] : tones
}
