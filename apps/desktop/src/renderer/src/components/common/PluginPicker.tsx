import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PluginInfo } from '../../audio/vst/host'
import { pluginVendors } from '../../lib/pluginList'
import { tr } from '../../i18n/tr'

type Path = [] | ['built-in'] | ['instruments', string?] | ['effects', string, string?]

interface Choice { id: string; name: string; choose: () => void }
interface Props {
  label: string
  plugins: PluginInfo[]
  instruments?: PluginInfo[]
  builtIn?: Choice[]
  onPlugin: (plugin: PluginInfo) => void
  onInstrument?: (plugin: PluginInfo) => void
  style?: React.CSSProperties
}

const row: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, width: '100%',
  textAlign: 'left', minHeight: 28, whiteSpace: 'normal'
}

export function PluginPicker({ label, plugins, instruments, builtIn, onPlugin, onInstrument, style }: Props): React.ReactElement {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [path, setPath] = useState<Path>([])
  const [query, setQuery] = useState('')
  const open = rect !== null
  const vendors = useMemo(() => pluginVendors(open ? plugins : []), [open, plugins])
  const instrumentVendors = useMemo(() => pluginVendors(open && onInstrument ? instruments ?? [] : [], true), [open, instruments, onInstrument])

  useEffect(() => {
    if (!open) return
    search.current?.focus()
    const closeOnOutside = (e: PointerEvent): void => {
      if (e.target instanceof Node && !panel.current?.contains(e.target) && !trigger.current?.contains(e.target)) setRect(null)
    }
    const close = (): void => setRect(null)
    const closeOnEscape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      close()
      trigger.current?.focus()
    }
    window.addEventListener('keydown', closeOnEscape, true)
    window.addEventListener('pointerdown', closeOnOutside)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', closeOnEscape, true)
      window.removeEventListener('pointerdown', closeOnOutside)
      window.removeEventListener('resize', close)
    }
  }, [open])

  const pick = (action: () => void): void => {
    setRect(null)
    trigger.current?.focus()
    action()
  }
  const go = (next: Path): void => { setPath(next); search.current?.focus() }
  const branch = (name: string, next: Path, details?: string): React.ReactElement => (
    <button key={name} type="button" className="btn btn-ghost" style={row} onClick={() => go(next)}>
      {tr(name)}<span style={{ color: 'var(--text-muted)', flexShrink: 0 }}>{details} ›</span>
    </button>
  )
  const leaf = (key: string, name: string, action: () => void, details?: string): React.ReactElement => (
    <button key={key} type="button" className="btn btn-ghost" style={row} onClick={() => pick(action)}>
      {name}{details && <span style={{ color: 'var(--text-muted)', fontSize: 10, textAlign: 'right' }}>{details}</span>}
    </button>
  )
  const pluginLeaf = (p: PluginInfo, action: (p: PluginInfo) => void, details = ''): React.ReactElement =>
    leaf(p.id, p.name, () => action(p), [details, p.format, p.arch === 'x86' ? '32-bit' : ''].filter(Boolean).join(' · '))

  const renderTree = (): React.ReactNode => {
    const [root, vendor, type] = path
    if (root === 'built-in') return builtIn?.map((item) => leaf(item.id, item.name, item.choose))
    if (root === 'instruments' && onInstrument) {
      if (!vendor) return [...instrumentVendors.keys()].map((name) => branch(name, ['instruments', name]))
      return instrumentVendors.get(vendor)?.get('Instruments')?.map((p) => pluginLeaf(p, onInstrument))
    }
    if (!root) return <>
      {builtIn?.length ? branch('Built in', ['built-in']) : null}
      {instrumentVendors.size > 0 && branch('Instruments', ['instruments'])}
      {[...vendors].map(([name]) => branch(name, ['effects', name]))}
      {!vendors.size && <div style={{ padding: 8, color: 'var(--text-muted)' }}>{tr('None yet: Settings → Plugins')}</div>}
    </>
    if (root === 'effects') {
      const types = vendors.get(vendor)
      if (type) return types?.get(type)?.map((p) => pluginLeaf(p, onPlugin))
      return [...(types ?? [])].sort(([a], [b]) => tr(a).localeCompare(tr(b)))
        .map(([name, entries]) => branch(name, ['effects', vendor, name], String(entries.length)))
    }
    return null
  }

  const find = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (...words: string[]): boolean => find.every((word) => words.join(' ').toLowerCase().includes(word))
  const results = find.length ? [
    ...(builtIn ?? []).filter((item) => matches(item.name, tr('Built in'))).map((item) => leaf(item.id, item.name, item.choose, tr('Built in'))),
    ...[...vendors].flatMap(([vendor, types]) => [...types].flatMap(([type, entries]) => entries
      .filter((p) => matches(p.name, vendor, type, tr(type), p.format)).map((p) => pluginLeaf(p, onPlugin, `${tr(vendor)} · ${tr(type)}`)))),
    ...(onInstrument ? (instruments ?? []).filter((p) => matches(p.name, p.vendor, p.format, tr('Instruments')))
      .map((p) => pluginLeaf(p, onInstrument, p.vendor)) : [])
  ] : null
  const [section, vendor, type] = path
  const sectionName = section === 'built-in' ? 'Built in' : section === 'instruments' ? 'Instruments' : ''
  const breadcrumbs = [sectionName, vendor, type].filter((step): step is string => !!step).map((step) => tr(step)).join(' › ')
  const back = (): void => {
    if (section === 'effects' && type) go(['effects', vendor])
    else if (section === 'instruments' && vendor) go(['instruments'])
    else go([])
  }
  const width = Math.min(340, window.innerWidth - 16)
  const below = rect ? window.innerHeight - rect.bottom - 8 : 0
  const above = rect ? rect.top - 8 : 0
  const placeAbove = below < 250 && above > below
  return <>
    <button ref={trigger} type="button" className="btn btn-ghost" style={{ fontSize: 10, padding: '2px 6px', border: '1px solid var(--border-mid)', ...style }}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => {
        setPath([])
        setQuery('')
        setRect(open ? null : trigger.current?.getBoundingClientRect() ?? null)
      }}>{label} ▾</button>
    {rect && createPortal(
      <div ref={panel} id={id} role="dialog" aria-label={label} onKeyDown={(e) => {
        if (e.key === 'ArrowDown' && e.target === search.current) {
          e.preventDefault()
          panel.current?.querySelector<HTMLElement>('[data-plugin-list] button')?.focus()
        }
      }} style={{
        position: 'fixed', zIndex: 9950, width, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        ...(placeAbove ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
        maxHeight: Math.min(420, placeAbove ? above : below), display: 'flex', flexDirection: 'column', gap: 4,
        background: 'var(--bg-panel)', border: '1px solid var(--border-mid)', borderRadius: 7, padding: 6, boxShadow: '0 8px 26px #0009'
      }}>
        <input ref={search} type="search" aria-label={tr('Search plugins')} placeholder={tr('Search plugins')} value={query} onChange={(e) => setQuery(e.target.value)} />
        {!results && path.length > 0 && <button type="button" className="btn btn-ghost" style={{ textAlign: 'left' }} onClick={back}
          aria-label={tr('Back')}>‹ {breadcrumbs}</button>}
        <div data-plugin-list style={{ overflowY: 'auto', minHeight: 0 }}>
          {results ? results.length ? results : <div style={{ padding: 8, color: 'var(--text-muted)' }}>{tr('No matching plugins')}</div> : renderTree()}
        </div>
      </div>, document.body)}
  </>
}
