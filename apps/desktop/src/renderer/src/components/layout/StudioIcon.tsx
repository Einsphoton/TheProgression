import React from 'react'

const paths = {
  snap: 'M4 3h5v10a3 3 0 0 0 6 0V3h5v10a8 8 0 0 1-16 0z M4 8h5 M15 8h5',
  audition: 'M3 9h4l5-5v16l-5-5H3z M16 8a6 6 0 0 1 0 8 M19 5a10 10 0 0 1 0 14',
  studio: 'M3 4h18v16H3z M7 4v16 M3 9h18 M3 15h18 M10 6.5h6 M14 12h5 M10 17.5h4',
  midi: 'M2 5h20v14H2z M7 12v7 M12 12v7 M17 12v7 M6 5v7h2V5 M11 5v7h2V5 M16 5v7h2V5',
  audio: 'M2 10v4 M5.3 7v10 M8.6 3v18 M12 8v8 M15.4 5v14 M18.7 8v8 M22 11v2',
  ai: 'M10 3c1 6 2 8 8 9-6 1-7 3-8 9-1-6-2-8-8-9 6-1 7-3 8-9z M19 2v6 M16 5h6 M19 17v4 M17 19h4',
  aux: 'M4 3v8m0 5v5M12 3v3m0 5v10M20 3v11m0 5v2 M2 11h4v5H2z M10 6h4v5h-4z M18 14h4v5h-4z',
  inspector: 'M3 4h18v16H3z M9 4v16 M5.5 8h1 M5.5 11h1',
  library: 'M3 4v16M7 4v16M11 4v16M15 5l5 15',
  settings: 'M10 2h4l.7 3 2 .9 2.9-1 2 3.6-2.2 2v3l2.2 2-2 3.6-2.9-1-2 .9-.7 3h-4l-.7-3-2-.9-2.9 1-2-3.6 2.2-2v-3l-2.2-2 2-3.6 2.9 1 2-.9z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  loop: 'M5 17a6 6 0 0 1 2-11h11l-3-3 M18 6l-3 3 M19 7a6 6 0 0 1-2 11H6l3 3 M6 18l3-3',
  pointer: 'M5 3l15 10-7 1-3 7z', scissors: 'M9 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M9 17a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M8 10l13 10 M8 15L21 4',
  plus: 'M5 12h14M12 5v14', close: 'M6 6l12 12M18 6L6 18', expand: 'M3 10V4h6m6 0h6v6m0 4v6h-6M9 20H3v-6',
  import: 'M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5', group: 'M2 6h8l2 2h10v12H2z',
  create: 'M5 6l3-3 13 13-3 3z M9 10l3-3 M17 2v6m-3-3h6 M5 14v7m-3-3.5h6',
  folder: 'M2 8V5h7l3 3h10v12H2z M2 11h20',
  chord: 'M5 20V8m0 2 7-3m0 12V6m0 2 7-3m0 11V4 M3 20c0-1 2-2 3-1 1 1-1 3-2 3s-1-1-1-2z M10 18c0-1 2-2 3-1 1 1-1 3-2 3s-1-1-1-2z M17 15c0-1 2-2 3-1 1 1-1 3-2 3s-1-1-1-2z',
  notepad: 'M5 3h10l4 4v14H5z M15 3v5h4 M8 11h8m-8 3h8m-8 3h5',
  tempo: 'M3 20 8 4h8l5 16z M12 15l6-8 M9 18h6',
  signature: 'M9 3H5v5h4V3zm10 0h-4v5h4V3z M4 12h16m-11 3-4 4h5m-1-4v7m10-7-4 4h5m-1-4v7',
  power: 'M12 2v10M7 5a9 9 0 1 0 10 0',
}
export function Icon({ name, size = 16 }: { name: keyof typeof paths; size?: number }): React.ReactElement {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size > 24 ? 1.25 : 1.75} strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>
}
