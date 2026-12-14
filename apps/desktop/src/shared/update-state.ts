export interface DesktopRelease {
  version: string
  installer: string
  downloadUrl: string
  inApp: boolean
}

export type UpdateState =
  | { phase: 'idle' | 'checking' | 'current' | 'unsupported' }
  | { phase: 'available' | 'ready' | 'installing'; release: DesktopRelease }
  | { phase: 'downloading'; release: DesktopRelease; percent: number }
  | { phase: 'error'; message: string; release?: DesktopRelease }

export interface DesktopUpdater {
  state: () => Promise<UpdateState>
  check: () => Promise<void>
  download: () => Promise<void>
  openDownload: () => Promise<void>
  install: () => Promise<void>
  onState: (callback: (state: UpdateState) => void) => () => void
}
