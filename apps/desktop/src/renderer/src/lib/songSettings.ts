// What a Library song was made with, as short lines for the details panel ("Settings"): label, value.
// `settings` is the Create music settings saved with the song (since 1.0.8).
const ENGINE_NAME: Record<string, string> = {
  'ace-step': 'ACE-Step v1 (3.5B)', 'ace-step-1.5': 'ACE-Step 1.5 Turbo', 'ace-step-cpp': 'ACE-Step 1.5 Turbo (fast)', 'ace-step-cpp-xl': 'ACE-Step 1.5 XL Turbo (fast)', 'ace-music-flash': 'ACE Music v1 Flash',
  'musicgen-small': 'MusicGen small', 'musicgen-medium': 'MusicGen medium', 'musicgen-large': 'MusicGen large',
}

export function settingLines(s: Record<string, unknown>): Array<[string, string]> {
  const str = (k: string): string => (typeof s[k] === 'string' ? (s[k] as string).trim() : '')
  const out: Array<[string, string]> = []
  const engine = str('engine')
  if (engine) out.push(['Model', ENGINE_NAME[engine] ?? engine])
  // the Turbo engine always renders with 8 steps: the slider value would be misleading there
  if (typeof s.steps === 'number' && engine !== 'ace-step-1.5' && engine !== 'ace-music-flash') out.push(['Steps', String(s.steps)])
  if (str('duration')) out.push(['Length', `${str('duration')} s`])
  if (str('bpm')) out.push(['Tempo', `${str('bpm')} BPM`])
  if (str('key')) out.push(['Key', str('key')])
  if (str('language')) out.push(['Language', str('language')])
  if (s.voice === 'male' || s.voice === 'female') out.push(['Voice', s.voice === 'male' ? 'Male' : 'Female'])
  const loras = s.selectedLoras && typeof s.selectedLoras === 'object' ? Object.keys(s.selectedLoras as object) : []
  if (loras.length) out.push(['LoRA', loras.join(', ')])
  if (s.instrumental === true) out.push(['Mode', 'Instrumental'])
  else if (s.acapella === true) out.push(['Mode', 'A cappella'])
  if (str('sourceTrack')) out.push(['Source Track', str('sourceTrack').split(/[\\/]/).pop() ?? ''])
  return out
}
