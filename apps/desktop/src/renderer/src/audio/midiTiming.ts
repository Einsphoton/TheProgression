import { beatToSec, secToBeat, type TimeProject } from './timemap'

type OutputClock = Pick<AudioContext, 'currentTime' | 'getOutputTimestamp' | 'baseLatency' | 'outputLatency'>

// The live safety limiter sits between the transport's scheduled events and the output, with 6 ms of lookahead.
const LIMITER_DELAY = 0.006

export function midiEventAudioTime(clock: OutputClock, eventTime: number, now: number, directOutput: boolean): number {
  const inputTime = Number.isFinite(eventTime) && eventTime > 0 ? Math.min(eventTime, now) : now
  // On the direct output, the browser correlates performance time with the sample being played by the device.
  const output = directOutput ? clock.getOutputTimestamp?.() : undefined
  if (output?.contextTime !== undefined && Number.isFinite(output.contextTime)
    && output.performanceTime !== undefined && Number.isFinite(output.performanceTime) && output.performanceTime > 0) {
    return Math.min(clock.currentTime, output.contextTime + (inputTime - output.performanceTime) / 1000 - LIMITER_DELAY)
  }
  // The plugin host has its own output clock. The browser's silent sink does not track that hardware.
  const deviceDelay = directOutput ? (clock.baseLatency || 0) + (clock.outputLatency || 0) : 0
  return clock.currentTime + (inputTime - now) / 1000 - deviceDelay - LIMITER_DELAY
}

export interface MidiPlaybackAnchor { when: number; beat: number; project: TimeProject }

/** A MIDI event can precede the loop boundary even after the renderer has switched to the next pass. */
export function midiBeatAtTime(time: number, current: MidiPlaybackAnchor, previous: MidiPlaybackAnchor | null): number | null {
  const anchor = time + 1e-9 >= current.when ? current : previous
  if (!anchor || time + 1e-9 < anchor.when) return null
  return secToBeat(anchor.project, beatToSec(anchor.project, anchor.beat) + Math.max(0, time - anchor.when))
}
