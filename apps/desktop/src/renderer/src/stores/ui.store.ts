import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** look of the app: light / dark, or one of the layouts that change more than the colours (Settings → Appearance) */
export type Theme = 'dark' | 'light' | 'rack'
import type { View } from '../types'

export type NewTrackKind = 'midi' | 'audio' | 'ai' | 'aux' | 'folder' | 'chord' | 'notepad' | 'tempo' | 'signature'

interface UIState {
  activeView: View
  editor: 'timeline' | 'piano-roll'
  newTrackOpen: false | NewTrackKind
  mixerHeight: number
  pianoExpanded: boolean
  transcriptionOpen: boolean
  theme: Theme
  sidebarWidth: number
  timelineHeight: number
  pianoRollVisible: boolean
  zoom: number
  scrollX: number
  scrollY: number
  language: string
  sidebarOpen: boolean
  shortcutPreset: 'ableton' | 'cubase'
  customKeys: Record<string, string[]>     // the user's own extra keys per action (Settings → Shortcuts)
  pianoTool: 'draw' | 'select' | 'erase'
  pianoZoom: number
  pianoPitchZoom: number
  pianoPinchPitch: boolean
  trackZoom: number
  studioVerticalPinch: boolean
  grid: string          // id of a grid size (see edit/grid.ts)
  snap: boolean         // snap to the grid while moving, trimming and drawing
  tool: 'pointer' | 'scissors'   // the Studio's tool: select and move, or cut clips with a click
  singingToMidi: boolean          // the Vocal Editor turns the selected audio clip into a melody when it opens
  createPrefill: { prompt: string; lyrics: string; seed: number | null; settings?: Record<string, unknown> | null } | null   // Create music opens with these (from the Library)
  setCreatePrefill: (p: { prompt: string; lyrics: string; seed: number | null; settings?: Record<string, unknown> | null } | null) => void
  setSingingToMidi: (on: boolean) => void
  libraryTab: 'tracks' | 'stems' | 'samples'   // open tab of the Library (other views can open it on a tab)
  panelHeight: number   // the panel under the Studio (mixer, piano roll, ...): drag its top edge
  chatOpen: boolean     // the AI assistant panel on the right
  aiTrackId?: string    // AI Instruments: the MIDI track to start with (set by the Channel tab)
  setChatOpen: (open: boolean) => void
  setPanelHeight: (h: number) => void

  setLibraryTab: (tab: 'tracks' | 'stems' | 'samples') => void

  setGrid: (id: string) => void
  toggleSnap: () => void
  setTool: (tool: 'pointer' | 'scissors') => void
  setShortcutPreset: (p: 'ableton' | 'cubase') => void
  setCustomKeys: (k: Record<string, string[]>) => void
  setPianoTool: (t: 'draw' | 'select' | 'erase') => void
  setPianoZoom: (z: number) => void
  toggleSidebar: () => void
  previousView: View
  closeSettings: () => void
  setActiveView: (view: View) => void
  setTheme: (theme: Theme) => void
  setLanguage: (lang: string) => void
  setZoom: (z: number) => void
  setScroll: (x: number, y: number) => void
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      activeView: 'timeline',
      editor: 'timeline',
      newTrackOpen: false,
      pianoExpanded: false,
      transcriptionOpen: false,
      mixerHeight: 424,
      libraryTab: 'tracks',
      panelHeight: 360,
      setPanelHeight: (panelHeight) => set({ panelHeight }),
      setLibraryTab: (libraryTab) => set({ libraryTab }),
      theme: 'dark',
      sidebarWidth: 220,
      timelineHeight: 240,
      pianoRollVisible: true,
      zoom: 0.4,
      scrollX: 0,
      scrollY: 0,
      language: 'en',
      sidebarOpen: true,
      shortcutPreset: 'ableton',
      customKeys: {},
      pianoTool: 'draw',
      pianoZoom: 1,
      pianoPitchZoom: 1,
      pianoPinchPitch: false,
      trackZoom: 1,
      studioVerticalPinch: false,
      grid: '1/16',
      snap: true,
      tool: 'pointer',
      singingToMidi: false,
      createPrefill: null,

      setGrid: (grid) => set({ grid }),
      toggleSnap: () => set((s) => ({ snap: !s.snap })),
      setTool: (tool) => set({ tool }),
      setSingingToMidi: (singingToMidi) => set({ singingToMidi }),
      setCreatePrefill: (createPrefill) => set({ createPrefill }),
      chatOpen: false,
      setChatOpen: (chatOpen) => set({ chatOpen }),
      setShortcutPreset: (shortcutPreset) => set({ shortcutPreset }),
      setCustomKeys: (customKeys) => set({ customKeys }),
      setPianoTool: (pianoTool) => set({ pianoTool }),
      setPianoZoom: (pianoZoom) => set({ pianoZoom: Math.min(4, Math.max(0.25, pianoZoom)) }),
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      previousView: 'timeline',
      // remember where we came from so Settings can be closed again (never Settings itself)
      setActiveView: (activeView) => set((s) => {
        if (activeView === 'ai-chat') return { chatOpen: true, activeView: s.editor }
        const editor = activeView === 'timeline' || activeView === 'piano-roll' ? activeView : s.editor
        return { activeView, editor, previousView: activeView === s.activeView ? s.previousView : s.activeView }
      }),
      closeSettings: () => set((s) => s.activeView === 'settings' ? { activeView: s.previousView } : s),
      setTheme: (theme) => set({ theme }),
      setLanguage: (language) => set({ language }),
      setZoom: (zoom) => set({ zoom }),
      setScroll: (scrollX, scrollY) => set({ scrollX, scrollY })
    }),
    {
      name: 'ams-ui',
      // the Analog console look (0.70.1) and the Swiss look (1.0.72) were removed: whoever had them gets Dark
      merge: (saved, cur) => {
        const s = { ...cur, ...(saved as Partial<UIState>) }
        if (!['dark', 'light', 'rack'].includes(s.theme)) s.theme = 'dark'
        // Dialogs and other project-specific tools must not reopen on a different project.
        s.transcriptionOpen = false
        s.newTrackOpen = false
        s.aiTrackId = undefined
        s.pianoExpanded = false
        s.activeView = s.editor = s.activeView === 'piano-roll' ? 'piano-roll' : 'timeline'
        return s
      }
    }
  )
)
