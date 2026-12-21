export type ZoomAxis = 'x' | 'y'

export const otherZoomAxis = (axis: ZoomAxis): ZoomAxis => axis === 'x' ? 'y' : 'x'

export function anchoredScroll(scroll: number, anchor: number, previousScale: number, scale: number,
  inset?: { before: number; after: number }): number {
  const position = Math.max(0, scroll + anchor - (inset?.before ?? 0))
  return Math.max(0, position * scale / previousScale + (inset?.after ?? 0) - anchor)
}

export function zoomAcrossRows(scroll: number, anchor: number, before: number[], after: number[]): number {
  const position = scroll + anchor
  const row = before.findIndex((top, i) => i + 1 < before.length && position >= top && position < before[i + 1])
  if (row < 0) return Math.max(0, scroll + after[after.length - 1] - before[before.length - 1])
  const fraction = (position - before[row]) / (before[row + 1] - before[row])
  return Math.max(0, after[row] + fraction * (after[row + 1] - after[row]) - anchor)
}

export function scrollZoomAxis(x: number, y: number): ZoomAxis {
  return Math.abs(x) > Math.abs(y) ? 'x' : 'y'
}

export function wheelZoomAmount(delta: number, mode: number, pinch: boolean): number {
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? 100 : 1)
  return Math.max(-0.35, Math.min(0.35, -pixels * (pinch ? 0.01 : 0.004)))
}
