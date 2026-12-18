import type { ReactElement } from 'react'
import { countInBars } from '../../audio/timemap'
import { tr, trf } from '../../i18n/tr'
import { useProjectStore } from '../../stores/project.store'

export function CountInSelect(): ReactElement {
  const bars = useProjectStore(s => countInBars(s.project.countIn))
  return (
    <label className="count-in-control" title={tr('Count-in: bars of clicks before recording starts')}>
      <span>{tr('Count-in')}</span>
      <select value={bars} onChange={e => {
        useProjectStore.getState().updateProject({ countIn: Number(e.target.value) })
        e.currentTarget.blur()
      }}>
        <option value={0}>{tr('off')}</option>
        {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n === 1 ? tr('1 bar') : trf('{n} bars', { n })}</option>)}
      </select>
    </label>
  )
}
