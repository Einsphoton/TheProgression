import { useEffect, useId, useRef, useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { countInBars } from '../../audio/timemap'
import { tr, trf } from '../../i18n/tr'
import { useAudioStore } from '../../stores/audio.store'
import { useProjectStore } from '../../stores/project.store'
import { Icon } from './StudioIcon'

export function MetronomeControl(): ReactElement {
  const { t } = useTranslation()
  const enabled = useAudioStore(s => s.metronomeEnabled)
  const toggle = useAudioStore(s => s.toggleMetronome)
  const bars = useProjectStore(s => countInBars(s.project.countIn))
  const [open, setOpen] = useState(false)
  const control = useRef<HTMLDivElement>(null)
  const disclosure = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent): void => {
      if (!control.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', away)
    return () => window.removeEventListener('pointerdown', away)
  }, [open])

  const close = (): void => {
    setOpen(false)
    disclosure.current?.focus()
  }

  return <div className="tb-section metronome-control" ref={control} onKeyDown={e => {
    if (open && e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }}>
    <button type="button" className={`tb-btn${enabled ? ' active' : ''}`} aria-pressed={enabled}
      aria-label={t('toolbar.metronome')} data-tooltip={t('toolbar.metronome')} onClick={toggle}
      onContextMenu={e => { e.preventDefault(); setOpen(true) }}>
      <Icon name="tempo" size={17} />
    </button>
    <button type="button" className="tb-btn metronome-disclosure" ref={disclosure} aria-label={tr('Count-in')}
      aria-expanded={open} aria-controls={open ? panelId : undefined} title={tr('Count-in')}
      onClick={() => setOpen(value => !value)}>
      <svg aria-hidden="true" width="10" height="6" viewBox="0 0 10 6"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
    </button>
    {open && <div className="metronome-popover" id={panelId} role="group" aria-label={tr('Count-in')}>
      <b title={tr('Count-in: bars of clicks before recording starts')}>{tr('Count-in')}</b>
      {[0, 1, 2, 3, 4].map(n => <button type="button" className="region-menu-action" key={n} autoFocus={n === bars}
        aria-pressed={n === bars} onClick={() => { useProjectStore.getState().updateProject({ countIn: n }); close() }}>
        {n === 0 ? tr('Off') : n === 1 ? tr('1 bar') : trf('{n} bars', { n })}
      </button>)}
    </div>}
  </div>
}
