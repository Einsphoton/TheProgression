import { create } from 'zustand'
import { useUIStore } from './ui.store'

interface Handoff {
  pending: { path: string; name: string } | null
  take: () => { path: string; name: string } | null
  // the Audio → MIDI page: a song, or stems that are already split (name -> wav) with the song they came from
  midi: { path: string; stems?: Record<string, string> } | null
  takeMidi: () => { path: string; stems?: Record<string, string> } | null
}

export const useStemHandoff = create<Handoff>()((set, get) => ({
  pending: null,
  take: () => { const p = get().pending; if (p) set({ pending: null }); return p },
  midi: null,
  takeMidi: () => { const p = get().midi; if (p) set({ midi: null }); return p },
}))

export function sendToAudioToMidi(path: string, stems?: Record<string, string>): void {
  useStemHandoff.setState({ midi: { path, stems } })
  useUIStore.setState({ transcriptionOpen: true })
  useUIStore.getState().setActiveView('timeline')
}

export function sendToStemSplitter(path: string, name?: string): void {
  const n = name ?? (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, '')
  useStemHandoff.setState({ pending: { path, name: n } })
  useUIStore.getState().setActiveView('timeline')
}
