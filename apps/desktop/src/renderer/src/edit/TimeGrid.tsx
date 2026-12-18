import React, { memo, useMemo } from 'react'
import type { Bar } from '../audio/timemap'
import { useUIStore } from '../stores/ui.store'
import { gridLineStride, MIN_GRID_LINE_PX, visibleGridStep } from './grid'

interface TimeGridProps {
  measures: Bar[]
  beatWidth: number
  length: number
  startBeat?: number
  turned?: boolean
  variant?: 'ruler' | 'arrangement'
}

type GridStyle = React.CSSProperties & { [name: `--grid-${string}`]: string | undefined }

/** The edit grid starts at local beat zero. Metrical lines follow the project's time signature. */
export const TimeGrid = memo(function TimeGrid({
  measures, beatWidth, length, startBeat = 0, turned = false, variant
}: TimeGridProps): React.ReactElement {
  const grid = useUIStore(s => s.grid)
  const division = visibleGridStep(grid, beatWidth) * beatWidth
  const sections = useMemo(() => measures.filter((bar, i) =>
    i === 0 || bar.num !== measures[i - 1].num || bar.den !== measures[i - 1].den
  ), [measures])
  const className = ['time-grid', turned && 'time-grid-turned', variant && `time-grid-${variant}`].filter(Boolean).join(' ')
  return (
    <div aria-hidden="true" className={className} style={{
      '--grid-division': division ? `${division}px` : undefined
    } as GridStyle}>
      {sections.map((bar, i) => {
        const start = bar.beat - startBeat
        const end = sections[i + 1] ? sections[i + 1].beat - startBeat : length
        const extent = (end - start) * beatWidth
        const measure = bar.length * beatWidth
        const pulse = 4 / bar.den * beatWidth
        const placement = turned
          ? { top: (length - end) * beatWidth, height: extent }
          : { left: start * beatWidth, width: extent }
        return <div className="time-grid-meter" key={bar.index} style={{
          ...placement,
          '--grid-measure': `${measure * gridLineStride(measure)}px`,
          '--grid-pulse': `${pulse}px`,
          '--grid-pulse-color': pulse >= MIN_GRID_LINE_PX ? undefined : 'transparent',
          '--grid-band': measure >= MIN_GRID_LINE_PX ? `${measure}px` : undefined
        } as GridStyle} />
      })}
    </div>
  )
})
