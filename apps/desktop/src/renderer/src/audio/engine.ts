// The audio engine: plays the project (audio clips and MIDI notes through the built-in synth), mixes
// tracks (volume, pan, mute, solo, automation, sends to return tracks, group tracks), loops the loop range,
// measures levels, records (count-in, punch, loop recording into take lanes) and renders the mix for export.
//
// The same scheduling code serves live playback (AudioContext) and export (OfflineAudioContext).

import { nanoid } from 'nanoid'
import { api } from '../lib/api'
import { useAudioStore } from '../stores/audio.store'
import { useProjectStore } from '../stores/project.store'
import type { AutoParam, Clip, InsertFx, Project, ReturnTrack, Track } from '../types'
import { playClick, playSynthNote, type Timbre } from './synth'
import { glideSources } from './glide'
import { playSampleNote, preparePreset, prepareSounds, presetFor, programOf, roomReverb, reverbOf, type Choke, type Sf2Preset } from './soundbank'
import { encodeWav, peakOf } from './wav'
import { MAX_STRETCH_SECONDS, stretchBuffer } from './stretch'
import { beatToSec, bpmAt, countInBars, countInTiming, isDownbeat, secToBeat, tempoPoints } from './timemap'
import { midiBeatAtTime, midiEventAudioTime, type MidiPlaybackAnchor } from './midiTiming'
import { fxParamOf, hasAutomation, paramEvents, scheduleLane } from './automation'
import { makeEffect, makeInsert } from './fx'
import { applyOutput, audioSettings, outputBus, contextOptions, inputConstraints, onAudioSettings, stopTests } from './output'
import { liveInstance, makeVstInstrument, prepareMidiFx, prepareOne, prepareVst, prepareVstOffline, projectHasVst, pumpOffline, releaseVstOffline, vstDelaySeconds } from './vst/host'
import { loadWorklets } from './master/worklets'
import { exportSampleRate } from '../lib/sampleRate'
import { beatOfSrc, renderWarped } from './warp'
import { audioClipTempo, visibleClipNotes } from './clipWindow'
import { armedTrack, canRecordAudio, inputChannel, pickInput } from './recInput'

// ── files → buffers ──────────────────────────────────────────────────────────

const buffers = new Map<string, AudioBuffer>()
const loading = new Map<string, Promise<AudioBuffer | null>>()
const peaksCache = new Map<string, Float32Array>()
export const PEAKS_PER_SECOND = 100
let decoder: AudioContext | null = null
export const failedFiles = new Set<string>()

export function loadBuffer(path: string): Promise<AudioBuffer | null> {
  const have = buffers.get(path)
  if (have) return Promise.resolve(have)
  let p = loading.get(path)
  if (!p) {
    p = (async () => {
      try {
        const bytes = await window.api.fs.readFile(path)
        decoder ??= new AudioContext()
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
        const buf = await decoder.decodeAudioData(ab)
        buffers.set(path, buf)
        failedFiles.delete(path)
        listeners.forEach((l) => l())
        return buf
      } catch (e) {
        console.warn('[audio] cannot load', path, e)
        failedFiles.add(path)
        listeners.forEach((l) => l())
        return null
      } finally {
        loading.delete(path)
      }
    })()
    loading.set(path, p)
  }
  return p
}

export function bufferOf(path: string): AudioBuffer | undefined {
  return buffers.get(path)
}

// for tests and for files made inside the app (recordings, consolidated clips)
export function putBuffer(path: string, buf: AudioBuffer): void {
  buffers.set(path, buf)
  peaksCache.delete(path)
  listeners.forEach((l) => l())
}

// ── synced samples: stretched copies of a file for the current project tempo ──

const warped = new Map<string, AudioBuffer>()
const warping = new Map<string, Promise<AudioBuffer | null>>()
const warpKey = (path: string, source: number, project: number): string => `${path}|${source}|${project}`

// seconds of the FILE per beat of the clip: a synced sample is measured in its own tempo
export const sourceSecPerBeat = (clipWarpBpm: number | undefined, projectBpm: number): number => 60 / (clipWarpBpm || projectBpm || 120)

export async function loadWarped(path: string, sourceBpm: number, projectBpm: number, gridFirst?: number): Promise<AudioBuffer | null> {
  const key = warpKey(path, sourceBpm, projectBpm)
  const have = warped.get(key)
  if (have) return have
  let p = warping.get(key)
  if (!p) {
    p = (async () => {
      const raw = await loadBuffer(path)
      if (!raw) return null
      if (gridFirst !== undefined && Math.abs(sourceBpm / projectBpm - 1) >= 0.002) {
        // the beat grid is known: the backend stretches beat by beat, so every kick lands exactly on its beat
        // (within 1 ms; stretching the whole file at once let single beats wander by up to 15 ms)
        try {
          const r = await api.samples.stretch(path, sourceBpm / projectBpm, { firstBeat: gridFirst, bpm: sourceBpm })
          const out = await loadBuffer(r.path)
          if (out) { warped.set(key, out); warping.delete(key); return out }
        } catch (e) { console.warn('[audio] beat-by-beat stretch not available, using the built-in one', path, e) }
      }
      if (raw.duration > MAX_STRETCH_SECONDS) {
        // a whole song: too long for the stretcher here; the backend makes a synced copy (before, it played at its
        // own tempo next to the grid and drifted away from the metronome)
        try {
          const r = await api.samples.stretch(path, sourceBpm / projectBpm)
          const out = await loadBuffer(r.path)
          if (out) { warped.set(key, out); return out }
        } catch (e) { console.warn('[audio] cannot sync a long file', path, e) }
        return raw
      }
      try {
        const out = await stretchBuffer(raw, sourceBpm / projectBpm)
        warped.set(key, out)
        return out
      } catch (e) {
        console.warn('[audio] cannot sync', path, e)
        return raw
      } finally {
        warping.delete(key)
      }
    })()
    warping.set(key, p)
  }
  return p
}

// ── warp markers: the file rendered with its markers at the tempo where the clip starts ──

const markerBufs = new Map<string, AudioBuffer>()
const markerJobs = new Map<string, Promise<AudioBuffer | null>>()

function markerKey(c: Clip, spbSrc: number, spbProject: number): string {
  return `${c.audioFile}|${spbSrc.toFixed(6)}|${spbProject.toFixed(6)}|${JSON.stringify(c.warpMarkers)}`
}

export async function loadMarkerWarp(c: Clip, spbSrc: number, spbProject: number): Promise<AudioBuffer | null> {
  const key = markerKey(c, spbSrc, spbProject)
  const have = markerBufs.get(key)
  if (have) return have
  let p = markerJobs.get(key)
  if (!p) {
    p = (async () => {
      const raw = await loadBuffer(c.audioFile!)
      if (!raw || raw.duration > MAX_STRETCH_SECONDS * 3) return null
      try {
        const out = await renderWarped(raw, c.warpMarkers ?? [], spbSrc, spbProject)
        if (markerBufs.size > 24) markerBufs.delete(markerBufs.keys().next().value as string)
        markerBufs.set(key, out)
        return out
      } catch (e) {
        console.warn('[audio] cannot warp', c.audioFile, e)
        return null
      } finally {
        markerJobs.delete(key)
      }
    })()
    markerJobs.set(key, p)
  }
  return p
}

export function forgetBuffer(path: string): void {
  buffers.delete(path)
  peaksCache.delete(path)
  failedFiles.delete(path)
}

// one peak value per 10 ms (max of both channels), for drawing waveforms
export function peaksOf(path: string): Float32Array | null {
  const cached = peaksCache.get(path)
  if (cached) return cached
  const buf = buffers.get(path)
  if (!buf) return null
  const step = Math.max(1, Math.floor(buf.sampleRate / PEAKS_PER_SECOND))
  const n = Math.ceil(buf.length / step)
  const out = new Float32Array(n)
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c)
    for (let i = 0; i < n; i++) {
      let m = 0
      const end = Math.min(buf.length, (i + 1) * step)
      for (let j = i * step; j < end; j++) {
        const a = d[j] < 0 ? -d[j] : d[j]
        if (a > m) m = a
      }
      if (m > out[i]) out[i] = m
    }
  }
  peaksCache.set(path, out)
  return out
}

const listeners = new Set<() => void>()
export function onBuffersChanged(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

// ── helpers ──────────────────────────────────────────────────────────────────

export const beatsToSec = (beats: number, bpm: number): number => (beats * 60) / (bpm || 120)
export const secToBeats = (sec: number, bpm: number): number => (sec * (bpm || 120)) / 60

export function projectEndBeat(p: Project): number {
  let end = 0
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.startTime + c.duration)
  return end
}

function timbreOf(t: Track): Timbre {
  if (t.sound) return t.sound
  const hint = `${t.name} ${t.instrumentId ?? ''}`
  if (/bass/i.test(hint)) return 'bass'
  if (/lead|synth|arp/i.test(hint)) return 'lead'
  return 'soft'
}

// mute and solo. A track is heard if it is not muted and (nothing is soloed, or it, its group, or - for a
// group - one of its tracks is soloed). Return tracks are "solo safe": they always stay audible.
export function isAudible(t: Track, tracks: Track[]): boolean {
  if (t.muted) return false
  const anySolo = tracks.some((x) => x.soloed)
  if (!anySolo || t.soloed) return true
  const parent = t.parentId ? tracks.find((x) => x.id === t.parentId) : undefined
  if (parent?.soloed) return true
  if (t.type === 'group' && tracks.some((x) => x.parentId === t.id && x.soloed)) return true
  return false
}

// kept for older callers: the fader value a track plays at
export function audibleGain(t: Track, anySolo: boolean): number {
  if (t.muted) return 0
  if (anySolo && !t.soloed) return 0
  return t.volume
}

type VstInstrumentNode = NonNullable<ReturnType<typeof makeVstInstrument>>

interface Strip {
  bus: GainNode            // everything of the track goes in here (stopped by ramping this to 0)
  mute: GainNode           // 0 or 1 (mute, solo)
  gain: GainNode           // fader, or the volume automation
  pan: StereoPannerNode
  analyser: AnalyserNode
  sends: Map<string, GainNode>
  dispose: Array<() => void>  // plugin inserts: tell them to stop when the track is freed
  automate: Map<string, { send: (events: Array<[number, number, number | string, number]>) => void; before: number }>   // VST inserts: automation in, and the plugin delay before them
  instrument?: VstInstrumentNode
}

function makeStrip(ctx: BaseAudioContext, dest: AudioNode | null, inserts: InsertFx[] = [], secPerBeat = 0.5): Strip {
  const bus = ctx.createGain()
  const mute = ctx.createGain()
  const gain = ctx.createGain()
  const pan = ctx.createStereoPanner()
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 1024
  // the track's effects (inserts) sit between its sound and the fader
  let head: AudioNode = bus
  const dispose: Array<() => void> = []
  const automate: Strip['automate'] = new Map()
  let before = 0
  for (const fx of inserts) {
    const ins = makeInsert(ctx, fx, secPerBeat)
    head.connect(ins.input)
    head = ins.output
    if (ins.dispose) dispose.push(ins.dispose)
    if (ins.automate) automate.set(fx.id, { send: ins.automate, before })
    if (fx.type === 'vst') before += vstDelaySeconds(ctx, fx)
  }
  head.connect(mute).connect(gain).connect(pan).connect(analyser)
  if (dest) analyser.connect(dest)
  return { bus, mute, gain, pan, analyser, sends: new Map(), dispose, automate }
}

function disposeStrip(strip: Strip): void {
  strip.bus.disconnect()
  strip.analyser.disconnect()
  for (const dispose of strip.dispose.splice(0)) dispose()
}

interface MixBuses {
  input: AudioNode
  returns: Map<string, Strip>
  returnInputs: Map<string, AudioNode>
  dispose: () => void
}

function makeMixBuses(ctx: BaseAudioContext, dest: AudioNode, project: Project, beat: number): MixBuses {
  const spb = 60 / bpmAt(project, beat)
  const master = makeStrip(ctx, dest, project.masterFx, spb)
  const returns = new Map<string, Strip>()
  const returnInputs = new Map<string, AudioNode>()
  for (const r of project.returns ?? []) {
    const strip = makeStrip(ctx, master.bus, r.fx, spb)
    returns.set(r.id, strip)
    if (r.effect) {
      const fx = makeEffect(ctx, r, spb)
      fx.output.connect(strip.bus)
      returnInputs.set(r.id, fx.input)
    } else {
      returnInputs.set(r.id, strip.bus)
    }
    applyReturnMix(r, strip)
  }
  return {
    input: master.bus, returns, returnInputs,
    dispose: () => {
      for (const strip of returns.values()) disposeStrip(strip)
      disposeStrip(master)
    }
  }
}

function applyReturnMix(r: ReturnTrack, strip: Strip, now?: number): void {
  const set = (param: AudioParam, value: number): void => {
    if (now === undefined) param.value = value
    else param.setTargetAtTime(value, now, 0.012)
  }
  set(strip.mute.gain, r.muted ? 0 : 1)
  set(strip.gain.gain, r.volume)
  set(strip.pan.pan, Math.max(-1, Math.min(1, r.pan ?? 0)))
}

// VST bypass preserves the bridge latency. Align a channel's direct output and any parallel sends.
function insertDelay(ctx: BaseAudioContext, fx?: InsertFx[]): number {
  return (fx ?? []).reduce((delay, f) => delay + (f.type === 'vst' ? vstDelaySeconds(ctx, f) : 0), 0)
}

function channelRouting(ctx: BaseAudioContext, project: Project) {
  const groups = new Map(project.tracks.filter(t => t.type === 'group').map(t => [t.id, t]))
  const returns = new Map((project.returns ?? []).map(r => [r.id, insertDelay(ctx, r.fx)]))
  const route = (t: Track): { group?: Track; output?: string; main: number; delay: number; sends: string[] } => {
    const output = t.outputBusId && returns.has(t.outputBusId) ? t.outputBusId : undefined
    const group = !output && t.type !== 'group' && t.parentId ? groups.get(t.parentId) : undefined
    const main = output ? returns.get(output)! : group ? latency(group) : 0
    const sends = [...returns.keys()].filter(id => (t.sends?.[id] ?? 0) > 0 || hasAutomation(t, `send:${id}`))
    return { group, output, main, delay: sends.reduce((d, id) => Math.max(d, returns.get(id)!), main), sends }
  }
  const latency = (t: Track): number => insertDelay(ctx, t.fx) + route(t).delay
    + (t.instrument?.vst && t.instrument.on ? vstDelaySeconds(ctx, t.instrument) : 0)
  return {
    latency,
    group: (t: Track) => route(t).group,
    wire(t: Track, strip: Strip, buses: MixBuses, group?: Strip, timing?: { fromBeat: number; timeAt: (beat: number) => number }): void {
      const { output, main, delay, sends } = route(t)
      const connect = (source: AudioNode, dest: AudioNode, seconds: number): void => {
        if (seconds <= 0) source.connect(dest)
        else {
          const compensation = ctx.createDelay(seconds + 0.01)
          compensation.delayTime.value = seconds
          source.connect(compensation).connect(dest)
        }
      }
      connect(strip.analyser, group?.bus ?? (output ? buses.returnInputs.get(output) : undefined) ?? buses.input, delay - main)
      for (const id of sends) {
        const input = buses.returnInputs.get(id)
        if (!input) continue
        const send = ctx.createGain()
        const lane = t.automation?.[`send:${id}`]
        const level = t.sends?.[id] ?? 0
        if (lane?.length && timing) scheduleLane(send.gain, lane, timing.fromBeat, timing.timeAt, 1, level)
        else send.gain.value = level
        strip.analyser.connect(send)
        connect(send, input, delay - returns.get(id)!)
        strip.sends.set(id, send)
      }
    },
  }
}

// the envelope of one audio clip: fade in, fade out (linear, or equal power for crossfades), starting
// `skip` seconds into the clip
function envelope(param: AudioParam, at: number, skip: number, len: number, peak: number,
  fadeIn: number, fadeOut: number, eqIn: boolean, eqOut: boolean): void {
  const total = skip + len
  const shape = (x: number, eq: boolean): number => (eq ? Math.sin((Math.max(0, Math.min(1, x)) * Math.PI) / 2) : Math.max(0, Math.min(1, x)))
  const valueAt = (t: number): number => {
    let v = 1
    if (fadeIn > 0 && t < fadeIn) v = Math.min(v, shape(t / fadeIn, eqIn))
    if (fadeOut > 0 && t > total - fadeOut) v = Math.min(v, shape((total - t) / fadeOut, eqOut))
    return v * peak
  }
  // sample the envelope where it changes; straight lines in between are close enough at 24 points per fade
  const times = new Set<number>([skip, total])
  const add = (from: number, to: number, n: number): void => { for (let i = 0; i <= n; i++) times.add(from + ((to - from) * i) / n) }
  if (fadeIn > 0) add(0, fadeIn, eqIn ? 24 : 1)
  if (fadeOut > 0) add(total - fadeOut, total, eqOut ? 24 : 1)
  const sorted = [...times].filter((t) => t >= skip && t <= total).sort((a, b) => a - b)
  param.setValueAtTime(valueAt(skip), at)
  for (const t of sorted) if (t > skip) param.linearRampToValueAtTime(valueAt(t), at + (t - skip))
}

export interface Scheduled {
  strips: Map<string, Strip>
  returns: Map<string, Strip>
  stop: (fade?: boolean) => void
  stopAt: (time: number) => void           // end the sound at a context time (loop jump)
}

export interface ScheduleOptions { untilBeat?: number; buses?: MixBuses }

// Schedules everything from `fromBeat` on. `when` is the context time that corresponds to `fromBeat`.
/** how much earlier than its place the sound of the project has to start (plugins on tracks, groups, instruments):
 *  an export starts the song this much later and cuts the time off again, so nothing at bar 1 comes late */
export function pluginLead(ctx: BaseAudioContext, project: Project): number {
  const { latency } = channelRouting(ctx, project)
  return project.tracks.reduce((m, t) => Math.max(m, latency(t)), 0) + insertDelay(ctx, project.masterFx)
}

export function scheduleProject(
  ctx: BaseAudioContext,
  dest: AudioNode,
  project: Project,
  fromBeat: number,
  when: number,
  opts: ScheduleOptions = {}
): Scheduled {
  const base = beatToSec(project, fromBeat)
  const T = (beat: number): number => when + beatToSec(project, beat) - base
  const strips = new Map<string, Strip>()
  const buses = opts.buses ?? makeMixBuses(ctx, dest, project, fromBeat)
  const nodes: Array<AudioScheduledSourceNode> = []
  const until = opts.untilBeat ?? Infinity
  // Built-in sounds while playing live: the notes are made a few seconds ahead, not all at the start. A generated
  // song has up to 5000 notes, each several audio nodes; making them all at once overloaded the audio thread of
  // older processors and everything crackled (owner, i7 of 2011). Export (offline) still makes all of them at once.
  // Export renders the same way: the offline render stops every 2 s, makes the next notes and goes on (all notes at
  // once rendered 10 s of a generated song in 83 s; this way in about 1 s).
  const live = typeof AudioContext !== 'undefined' && ctx instanceof AudioContext
  // (not with plugins: their own pump suspends the render every block and a second suspend at the same time fails)
  const offline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext && !projectHasVst(project)
  const pending: Array<{ at: number; dur: number; pitch: number; vel: number; timbre: Timbre; bus: AudioNode; preset: Sf2Preset | null; choke: Choke; glideFrom?: number }> = []
  let pendingIx = 0
  const sounding = new Set<AudioScheduledSourceNode>()
  let pumpTimer = 0
  let cutAt = Infinity
  const AHEAD = 2.5
  // a note: the sound pack's recorded instrument if the track has one, otherwise the built-in synthesizer
  const noteOf = (e: (typeof pending)[number]): AudioScheduledSourceNode[] => e.preset
    ? playSampleNote(ctx, e.bus, e.preset, e.pitch, e.vel, e.at, e.dur, e.choke)
    : playSynthNote(ctx, e.bus, e.pitch, e.vel, e.at, e.dur, e.timbre, e.glideFrom)
  const pump = (): void => {
    const horizon = (ctx as AudioContext).currentTime + AHEAD
    while (pendingIx < pending.length && pending[pendingIx].at < horizon) {
      const e = pending[pendingIx++]
      if (e.at >= cutAt) continue
      for (const n of noteOf(e)) {
        sounding.add(n)
        n.onended = () => { sounding.delete(n) }       // ended notes are let go, the set does not grow with the song
      }
    }
    if (pendingIx >= pending.length) { window.clearInterval(pumpTimer); pumpTimer = 0 }
  }
  const routing = channelRouting(ctx, project)
  const mDelay = insertDelay(ctx, project.masterFx)

  const ordered = [...project.tracks].sort((a, b) => (a.type === 'group' ? 0 : 1) - (b.type === 'group' ? 0 : 1))
  for (const track of ordered) {
    if (track.type !== 'group' && track.clips.length === 0) continue
    const parent = routing.group(track)
    const strip = makeStrip(ctx, null, track.fx, 60 / bpmAt(project, fromBeat))
    strips.set(track.id, strip)
    const on = isAudible(track, project.tracks) ? 1 : 0
    strip.mute.gain.value = on
    if (hasAutomation(track, 'volume')) scheduleLane(strip.gain.gain, track.automation!.volume, fromBeat, T, 1, track.volume)
    else strip.gain.gain.value = track.volume
    if (hasAutomation(track, 'pan')) scheduleLane(strip.pan.pan, track.automation!.pan, fromBeat, T, 1, track.pan)
    else strip.pan.pan.value = Math.max(-1, Math.min(1, track.pan))
    routing.wire(track, strip, buses, parent && strips.get(parent.id), { fromBeat, timeAt: T })
    if (track.type === 'group') continue
    const timbre = timbreOf(track)
    // the sound pack: a recorded instrument with a little room around it (wet into the same strip, so fader, mute
    // and effects act on both)
    const program = track.instrument ? null : programOf(track)
    const preset = program === null ? null : presetFor(program)
    const choke: Choke = new Map()
    let noteBus: AudioNode = strip.bus
    if (preset) {
      const input = ctx.createGain()
      input.connect(strip.bus)
      const amount = reverbOf(program!, track.reverb)
      if (amount > 0) {
        const wet = ctx.createGain(); wet.gain.value = amount
        input.connect(wet).connect(roomReverb(ctx)).connect(strip.bus)
      }
      noteBus = input
    }
    const la = routing.latency(track) + mDelay
    const TT = (beat: number): number => T(beat) - la
    // how early (seconds before `when`, so <= 0) this track's sound may start: its plugins' delay, but not in the past.
    // Clamping to `when` made the first notes and clips at the start come late by that delay.
    const earliest = Math.min(0, Math.max(ctx.currentTime, when - la) - when)
    // a VST instrument plays the notes of this track (instead of the built-in synth)
    const instrument = track.instrument?.vst ? makeVstInstrument(ctx, track.instrument) : null
    const midi: number[][] = []
    if (instrument) {
      strip.instrument = instrument
      instrument.output.connect(strip.bus); strip.dispose.push(instrument.dispose)
      // the song's tempo and position for the plugin and its MIDI effects (arpeggiators and sequencers play in time)
      const at = when + earliest
      const bpm0 = bpmAt(project, fromBeat)
      midi.push([at, 0xf5, bpm0, fromBeat + (at - TT(fromBeat)) * bpm0 / 60])
      for (const tp of tempoPoints(project)) if (tp.beat > fromBeat && tp.beat < until) midi.push([TT(tp.beat), 0xf5, tp.bpm, tp.beat])
    }

    // crossfades: where two audio clips of the track overlap, both fade over the overlap (equal power)
    const audio = track.clips.filter((c) => c.audioFile).sort((a, b) => a.startTime - b.startTime)
    const xIn = new Map<string, number>()
    const xOut = new Map<string, number>()
    for (let i = 1; i < audio.length; i++) {
      for (let j = 0; j < i; j++) {
        const ov = audio[j].startTime + audio[j].duration - audio[i].startTime
        if (ov > 0.001 && ov < Math.min(audio[i].duration, audio[j].duration)) {
          xIn.set(audio[i].id, Math.max(xIn.get(audio[i].id) ?? 0, ov))
          xOut.set(audio[j].id, Math.max(xOut.get(audio[j].id) ?? 0, ov))
        }
      }
    }

    for (const clip of track.clips) {
      const clipEnd = Math.min(clip.startTime + clip.duration, until)
      if (clipEnd <= fromBeat || clip.startTime >= until) continue
      const clipStart = TT(clip.startTime) - when                // seconds from `when` (earlier by the plugins' delay)
      const clipLen = T(clipEnd) - T(clip.startTime)
      const skip = Math.max(0, earliest - clipStart)              // playing from the middle of the clip

      if (clip.audioFile) {
        const tempo = audioClipTempo(clip, project)
        const spbProject = 60 / tempo
        let buf: AudioBuffer | undefined
        let offset: number
        if (clip.warpMarkers?.length) {
          const spbSrc = sourceSecPerBeat(clip.warpBpm, tempo)
          buf = markerBufs.get(markerKey(clip, spbSrc, spbProject))
          // the rendered file starts at the file beat of second 0
          offset = (beatOfSrc(clip.warpMarkers, clip.offset ?? 0, spbSrc) - beatOfSrc(clip.warpMarkers, 0, spbSrc)) * spbProject + skip
        } else {
          const synced = clip.warpBpm ? warped.get(warpKey(clip.audioFile, clip.warpBpm, tempo)) : undefined
          buf = synced ?? buffers.get(clip.audioFile)
          // `offset` counts seconds of the original file: a stretched copy is longer or shorter in the same proportion
          const stretch = synced && clip.warpBpm ? clip.warpBpm / tempo : 1
          offset = (clip.offset ?? 0) * stretch + skip
        }
        if (!buf) continue
        const len = clipLen - skip
        if (len <= 0 || offset >= buf.duration) continue
        const src = ctx.createBufferSource()
        src.buffer = buf
        const g = ctx.createGain()
        const at = when + Math.max(earliest, clipStart)
        const peakGain = Math.max(0, Math.min(2, clip.gain ?? 1))
        const full = clipLen
        // tiny fades remove clicks at the cut; only 2 ms, so a kick right at the clip start keeps its attack (6 ms made
        // the first beat of a clip that starts on a kick sound soft and late)
        const click = Math.min(0.002, full / 4)
        const spb = clipLen / Math.max(1e-6, clipEnd - clip.startTime)
        const xi = (xIn.get(clip.id) ?? 0) * spb
        const xo = (xOut.get(clip.id) ?? 0) * spb
        const fadeIn = Math.min(full / 2, Math.max(click, (clip.fadeIn ?? 0) * spb, xi))
        const fadeOut = Math.min(full / 2, Math.max(click, (clip.fadeOut ?? 0) * spb, xo))
        envelope(g.gain, at, skip, len, peakGain, fadeIn, fadeOut, xi > 0 && xi >= (clip.fadeIn ?? 0) * spb, xo > 0 && xo >= (clip.fadeOut ?? 0) * spb)
        src.connect(g).connect(strip.bus)
        src.start(at, offset, Math.min(len, buf.duration - offset))
        nodes.push(src)
      }

      if (clip.notes?.length && !clip.audioFile) {
        const notes = visibleClipNotes(clip)
        const glides = timbre === 'acid' && !instrument ? glideSources(notes) : null          // acid bass: which notes slide
        for (const n of notes) {
          const nb = clip.startTime + n.startTime
          const ne = Math.min(nb + n.duration, clipEnd)
          if (ne <= fromBeat || nb >= clipEnd) continue
          const nStart = TT(nb) - when
          const nLen = T(ne) - T(nb)
          const at = when + Math.max(earliest, nStart)
          const dur = nLen - Math.max(0, earliest - nStart)
          if (dur <= 0.005) continue
          if (instrument) {
            const vel = Math.max(1, Math.min(127, Math.round(n.velocity)))
            midi.push([at, 0x90, n.pitch, vel], [at + dur, 0x80, n.pitch, 0])
          } else {
            const e = { at, dur, pitch: n.pitch, vel: n.velocity, timbre, bus: noteBus, preset, choke, glideFrom: glides?.get(n) }
            if (live || offline) pending.push(e)
            else nodes.push(...noteOf(e))
          }
        }
      }
    }
    // automation of plugin parameters (lanes "fx:<insert>:<index>"): events at the time the sound reaches the plugin
    for (const [key, points] of Object.entries(track.automation ?? {})) {
      const fp = fxParamOf(key as AutoParam)
      if (!fp || !points?.length) continue
      const last = Math.max(...points.map((p) => p.beat))
      const toBeat = Math.min(until, Math.max(fromBeat, last))
      if (instrument && track.instrument?.id === fp.fxId) {
        midi.push(...paramEvents(points, fp.index, fromBeat, toBeat, (b) => Math.max(when + earliest, TT(b))) as number[][])
        continue
      }
      const ins = strip.automate.get(fp.fxId)
      const isVst = (track.fx ?? []).find((f) => f.id === fp.fxId)?.type === 'vst'
      if (ins) ins.send(paramEvents(points, isVst ? fp.index : fp.key, fromBeat, toBeat, (b) => Math.max(when + earliest, TT(b)) + ins.before))
    }
    // note-offs before note-ons at the same moment: a repeated note is not cut by the end of the one before
    if (instrument) instrument.play(midi.sort((a, b) => a[0] - b[0] || ((a[1] & 0xf0) === 0x80 ? -1 : 1) - ((b[1] & 0xf0) === 0x80 ? -1 : 1)))
  }

  if (pending.length) {
    pending.sort((a, b) => a.at - b.at)
    pump()
    if (pendingIx < pending.length && live) pumpTimer = window.setInterval(pump, 250)
    if (pendingIx < pending.length && offline) {
      const off = ctx as OfflineAudioContext
      const quantum = 128 / off.sampleRate
      for (let t = 2; t < off.length / off.sampleRate; t += 2) {
        const at = Math.round(t / quantum) * quantum                // suspend works on whole render blocks
        off.suspend(at).then(() => { pump(); return off.resume() }).catch(() => { /* render already past */ })
      }
    }
  }

  const dispose = (): void => {
    for (const strip of strips.values()) disposeStrip(strip)
    if (!opts.buses) buses.dispose()
  }
  return {
    strips,
    returns: buses.returns,
    stop: (fade = true) => {
      window.clearInterval(pumpTimer); pumpTimer = 0; pendingIx = pending.length
      const t = (ctx as AudioContext).currentTime ?? 0
      for (const s of strips.values()) {
        try {
          if (fade && 'setTargetAtTime' in s.bus.gain) s.bus.gain.setTargetAtTime(0, t, 0.008)
        } catch { /* context closed */ }
      }
      const kill = (): void => {
        for (const n of [...nodes, ...sounding]) { try { n.stop() } catch { /* not started */ } }
        dispose()
      }
      if (fade) window.setTimeout(kill, 40)
      else kill()
    },
    stopAt: (time: number) => {
      cutAt = Math.min(cutAt, time)                      // notes not made yet after this moment are never made
      for (const n of [...nodes, ...sounding]) { try { n.stop(time) } catch { /* already stopped */ } }
      // return tracks keep their tail (reverb, echoes) for a moment, then everything is freed
      const free = Math.max(0, time - ((ctx as AudioContext).currentTime ?? 0)) * 1000 + 6000
      window.setTimeout(dispose, free)
    }
  }
}

// ── live engine ──────────────────────────────────────────────────────────────

let ctx: AudioContext | null = null
let master: GainNode | null = null
let masterAnalyser: AnalyserNode | null = null
let liveBuses: { graph: MixBuses; key: string; instances: number[] } | undefined
let loadingBuses: Promise<MixBuses | undefined> | undefined
let current: Scheduled | null = null
let playing = false
let startCtxTime = 0
let startBeat = 0
let raf = 0
let metroTimer = 0
let metroBeat = 0
let epoch = 0                         // invalidates a restart that is still loading files
let restartTimer = 0
let lastSignature = ''
// the next pass of the loop, already scheduled to start at `when`
let pendingLoop: { when: number; beat: number; sched: Scheduled; project: Project } | null = null
let previousMidiLoop: MidiPlaybackAnchor | null = null
// the project as it was scheduled: the playing position is counted in ITS tempo. After a tempo change the sound keeps
// playing in the old tempo until the new one is ready; counting with the new tempo made the song jump.
let playProject: Project | null = null
const loopWraps: number[] = []        // context times at which the loop jumped back (loop recording)

function ensureContext(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext(contextOptions())          // Settings → Audio: sample rate, buffer size
    void applyOutput(ctx).then((ok) => { if (!ok) window.dispatchEvent(new CustomEvent('ams-audio-device-missing')) })
    master = ctx.createGain()
    master.gain.value = useAudioStore.getState().masterVolume
    masterAnalyser = ctx.createAnalyser()
    masterAnalyser.fftSize = 1024
    // a safety limiter at the very end: many notes or loud clips together distorted hard before
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -1.5
    limiter.knee.value = 0
    limiter.ratio.value = 20
    limiter.attack.value = 0.002
    limiter.release.value = 0.12
    master.connect(masterAnalyser).connect(limiter).connect(outputBus(ctx))       // Windows device, or the plugin host (ASIO)
  }
  return ctx
}

/** the Studio's audio context (Settings → Audio: test tone, CPU load, the latency shown) */
export function liveContext(): AudioContext { return ensureContext() }

const insertSignature = (fx?: InsertFx[]) => (fx ?? []).map(f => f.vst ? { ...f, vst: { ...f.vst, state: undefined } } : f)
const busSignature = (p: Project, bpm: number): string => JSON.stringify([
  bpm, insertSignature(p.masterFx),
  p.returns?.map(r => [r.id, r.effect, r.decay, r.delayBeats, r.feedback, insertSignature(r.fx)]) ?? []
])

// The live master and aux inserts run once across auditions, transport starts and loop wraps.
function liveBusesFor(c: AudioContext, beat = 0): Promise<MixBuses | undefined> {
  if (c !== ctx) return Promise.resolve(undefined)
  if (playing && liveBuses) return Promise.resolve(liveBuses.graph)
  const prepare = async (): Promise<MixBuses | undefined> => {
    const project = useProjectStore.getState().project
    const key = busSignature(project, bpmAt(project, beat))
    const fx = [...(project.masterFx ?? []), ...(project.returns ?? []).flatMap(r => r.fx ?? [])]
    const vst = fx.filter(f => f.vst)
    if (liveBuses?.key === key && vst.every((f, i) => liveInstance(f.id) === liveBuses?.instances[i])) return liveBuses.graph
    if (fx.length) await loadWorklets(c)
    await Promise.all(vst.filter(f => f.on).map(f => prepareOne(f, c.sampleRate)))
    if (c !== ctx) return undefined
    if (playing && liveBuses) return liveBuses.graph
    const latest = useProjectStore.getState().project
    if (key !== busSignature(latest, bpmAt(latest, beat))) return prepare()
    const graph = makeMixBuses(c, master!, latest, beat)
    liveBuses?.graph.dispose()
    liveBuses = { graph, key, instances: vst.map(f => liveInstance(f.id)) }
    return graph
  }
  if (!loadingBuses) {
    const pending = prepare().finally(() => { if (loadingBuses === pending) loadingBuses = undefined })
    loadingBuses = pending
  }
  return loadingBuses
}

// Settings → Audio changed: a new output device is switched at once; a new sample rate or buffer size makes the
// context again (playback stops first)
onAudioSettings((_s, rebuild) => {
  if (!ctx) return
  if (!rebuild) { void applyOutput(ctx); return }
  if (playing || useAudioStore.getState().isRecording) stop()
  for (const [id, m] of monitors) stopMonitor(id, m)
  monitorLoads.clear()
  liveBuses?.graph.dispose()
  liveBuses = undefined
  loadingBuses = undefined
  stopTests(ctx)
  const old = ctx
  ctx = null; master = null; masterAnalyser = null
  void old.close().catch(() => {})
})

/** the sample rate of live playback (plugins are loaded at this rate) */
export function liveSampleRate(): number { return ensureContext().sampleRate }

export function isPlaying(): boolean {
  return playing
}

function commitLoop(): void {
  if (!pendingLoop || !ctx || ctx.currentTime < pendingLoop.when) return
  if (playProject) previousMidiLoop = { when: startCtxTime, beat: startBeat, project: playProject }
  current = pendingLoop.sched
  stopScheduledMonitors(current)
  startCtxTime = pendingLoop.when
  startBeat = pendingLoop.beat
  playProject = pendingLoop.project
  metroBeat = Math.ceil(startBeat - 1e-6)
  pendingLoop = null
}

export function currentBeat(): number {
  if (!playing || !ctx) return useAudioStore.getState().currentBeat
  commitLoop()
  const p = playProject ?? useProjectStore.getState().project
  // the first moments after play (and the count-in) lie before the scheduled start: never report an earlier beat
  return secToBeat(p, beatToSec(p, startBeat) + Math.max(0, ctx.currentTime - startCtxTime))
}

export function midiRecordBeat(eventTime = performance.now()): number | null {
  if (!playing || !ctx || !playProject) return null
  commitLoop()
  const time = midiEventAudioTime(ctx, eventTime, performance.now(), audioSettings().driver !== 'asio')
  return midiBeatAtTime(time, { when: startCtxTime, beat: startBeat, project: playProject }, previousMidiLoop)
}

export function activeLoop(p: Project): { start: number; end: number } | null {
  const l = p.loop
  return l && l.enabled && l.end - l.start > 0.05 ? { start: l.start, end: l.end } : null
}

async function loadAllFiles(p: Project): Promise<void> {
  // the sound-pack samples the MIDI tracks need (compressed and file samples are decoded before they can play)
  await prepareSounds(p.tracks.filter((t) => !t.instrument && (t.type === 'midi' || t.type === 'instrument')).map((t) => programOf(t)))
  const files = new Set<string>()
  const synced = new Map<string, [string, number, number, number | undefined]>()
  const marked: Array<[Clip, number, number]> = []
  for (const t of p.tracks) {
    for (const c of t.clips) {
      if (!c.audioFile) continue
      files.add(c.audioFile)
      const tempo = audioClipTempo(c, p)
      if (c.warpMarkers?.length) marked.push([c, sourceSecPerBeat(c.warpBpm, tempo), 60 / tempo])
      else if (c.warpBpm) synced.set(warpKey(c.audioFile, c.warpBpm, tempo), [c.audioFile, c.warpBpm, tempo, c.gridFirst])
    }
  }
  await Promise.all([...files].map((f) => loadBuffer(f)))
  await Promise.all([...synced.values()].map(([f, b, tempo, g]) => loadWarped(f, b, tempo, g)))
  await Promise.all(marked.map(([c, a, b]) => loadMarkerWarp(c, a, b)))
}

// everything that needs a new schedule when it changes (fader moves and mute/solo do not)
// The MIDI clip being recorded: its notes are heard live while they are played, so a new note must not restart the
// whole playback (that made MIDI recording crackle, user report). The next loop pass picks the new notes up anyway.
const recordingClips = new Set<string>()
export function setRecordingClip(id: string | null): void {
  recordingClips.clear()
  if (id) recordingClips.add(id)
}

function structureSignature(p: Project): string {
  return JSON.stringify([
    p.tempoMap ?? [], busSignature(p, p.bpm),
    p.tracks.map((t) => [
      t.id, t.type, t.name, trackOutputKey(t), t.automation ?? {}, insertSignature(t.fx),
      t.instrument ? [t.instrument.id, t.instrument.on] : 0,
      t.clips.filter((c) => !recordingClips.has(c.id)).map((c) => [c.id, c.startTime, c.duration, c.offset ?? 0, c.audioFile ?? '', c.gain ?? 1, c.warpBpm ?? 0, c.fadeIn ?? 0, c.fadeOut ?? 0,
        c.warpTempoOffset ?? 0, c.warpMarkers ?? [], (c.notes ?? []).map((n) => `${n.pitch}/${n.startTime}/${n.duration}/${n.velocity}`).join(';')])
    ])
  ])
}

let countInClicks: OscillatorNode[] = []

export function recordingHasStarted(): boolean {
  return playing && !!ctx && ctx.currentTime >= startCtxTime
}

async function startAt(beat: number, countInBars = 0): Promise<void> {
  const my = ++epoch
  const c = ensureContext()
  if (c.state === 'suspended') await c.resume()
  if (my !== epoch || c !== ctx) return
  const project = useProjectStore.getState().project
  useAudioStore.setState({ loading: true })
  await loadWorklets(c)                                       // Mastering processors as track effects
  await loadAllFiles(project)
  await prepareVst(project, c.sampleRate).catch((e) => console.warn('[vst]', e))   // plugins (starts the host if needed)
  if (my !== epoch || c !== ctx) return                           // stopped or restarted meanwhile
  const buses = await liveBusesFor(c, beat)
  if (my !== epoch || c !== ctx || !buses) return
  useAudioStore.setState({ loading: false })
  const latest = useProjectStore.getState().project
  lastSignature = structureSignature(latest)
  playedTempo = tempoKey(latest)
  let when = c.currentTime + Math.max(0.06, pluginLead(c, latest) + 0.02)
  if (countInBars > 0) {
    const { clicks, perBar, interval } = countInTiming(latest, beat, countInBars)
    countInClicks = Array.from({ length: clicks }, (_, i) => playClick(c, master!, when + i * interval, i % perBar === 0))
    when += clicks * interval
  }
  const loop = activeLoop(latest)
  current = scheduleProject(c, master!, latest, beat, when, { buses, untilBeat: loop && beat < loop.end ? loop.end : undefined })
  stopScheduledMonitors(current)
  pendingLoop = null
  previousMidiLoop = null
  startCtxTime = when
  startBeat = beat
  playProject = latest
  playing = true
  recPlayStart = when
  useAudioStore.setState({ isPlaying: true, countingIn: countInClicks.length > 0 })
  metroBeat = Math.ceil(beat - 1e-6)
  tick()
  window.clearInterval(metroTimer)
  metronomeTick()                      // at once: waiting for the first interval could skip the click on the first beat
  metroTimer = window.setInterval(metronomeTick, 40)
}

// a little before the loop end, the next pass is scheduled to start exactly at the end: no gap
function prepareLoop(): void {
  if (!ctx || !master || pendingLoop || !current) return
  const p = useProjectStore.getState().project
  const loop = activeLoop(p)
  if (!loop || startBeat >= loop.end) return
  const pp = playProject ?? p
  const endTime = startCtxTime + beatToSec(pp, loop.end) - beatToSec(pp, startBeat)
  if (endTime - ctx.currentTime > 0.35) return
  current.stopAt(endTime)
  const sched = scheduleProject(ctx, master, p, loop.start, endTime, { untilBeat: loop.end, buses: liveBuses?.graph })
  pendingLoop = { when: endTime, beat: loop.start, sched, project: p }
  if (recorder) loopWraps.push(endTime)
}

function tick(): void {
  cancelAnimationFrame(raf)
  const frame = (): void => {
    if (!playing) return
    if (countInClicks.length && recordingHasStarted()) {
      countInClicks = []
      useAudioStore.setState({ countingIn: false })
      if (structureSignature(useProjectStore.getState().project) !== lastSignature) restartSoon()
    }
    prepareLoop()
    const beat = currentBeat()
    useAudioStore.setState({ currentBeat: beat })
    const p = useProjectStore.getState().project
    const end = projectEndBeat(p)
    if (!activeLoop(p) && end > 0 && beat > end + 1 && !useAudioStore.getState().isRecording) {
      stop()                                                       // reached the end
      return
    }
    raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)
}

function metronomeTick(): void {
  if (!playing || !ctx || !master || !useAudioStore.getState().metronomeEnabled) {
    // keep the beat counter moving so that switching it on does not play a burst of old clicks
    if (playing && ctx) metroBeat = Math.max(metroBeat, Math.ceil(currentBeat()))
    return
  }
  commitLoop()
  const project = playProject ?? useProjectStore.getState().project
  const loop = activeLoop(project)
  const base = beatToSec(project, startBeat)
  for (;;) {
    if (loop && startBeat < loop.end && metroBeat >= loop.end - 1e-6) break     // the next pass clicks itself
    const at = startCtxTime + beatToSec(project, metroBeat) - base
    if (at >= ctx.currentTime + 0.25) break
    if (at >= ctx.currentTime) playClick(ctx, master, at, isDownbeat(project, metroBeat))
    metroBeat++
  }
}

export async function play(countInBars = 0): Promise<void> {
  if (playing) return
  await startAt(useAudioStore.getState().currentBeat, countInBars)
}

function halt(): void {
  for (const click of countInClicks) click.stop()
  countInClicks = []
  current?.stop()
  pendingLoop?.sched.stop()
  current = null
  pendingLoop = null
  previousMidiLoop = null
  playing = false
}

// called when the transport stops (MIDI recording ends there)
const stopHooks: Array<() => void> = []
export function onTransportStop(fn: () => void): void { stopHooks.push(fn) }

export function pause(): void {
  epoch++
  for (const fn of stopHooks) { try { fn() } catch { /* a hook must not stop the transport from stopping */ } }
  if (playing) {
    const beat = currentBeat()
    halt()
    window.clearInterval(metroTimer)
    cancelAnimationFrame(raf)
    useAudioStore.setState({ isPlaying: false, currentBeat: beat })
  } else {
    halt()
    useAudioStore.setState({ isPlaying: false, loading: false })
  }
  useAudioStore.setState({ retiming: false, countingIn: false })
  if (useAudioStore.getState().isRecording) void stopRecording()
}

export function stop(): void {
  pause()
  useAudioStore.setState({ currentBeat: 0 })
}

export function seek(beat: number): void {
  const b = Math.max(0, beat)
  if (useAudioStore.getState().countingIn) pause()
  if (playing) {
    halt()
    void startAt(b)
  } else {
    useAudioStore.setState({ currentBeat: b })
  }
}

// restart the sound at the same position after the music changed while playing
let restartToken = 0

// the music changed while playing (tempo, a clip moved, ...): get the new sound ready first (a new tempo means
// stretching every synced song again, which takes a moment) while the old one keeps playing, then switch over at the
// same place. Before, it went silent while stretching, which looked as if pressing Enter in the tempo field stopped it.
function restartSoon(): void {
  if (useAudioStore.getState().countingIn) return
  window.clearTimeout(restartTimer)
  // a new tempo means stretching every synced song again: wait until the tempo stays put (typing, the mouse wheel,
  // the arrow keys), so not one stretch per step is started (owner: the new tempo came only after Stop and Play)
  const p0 = useProjectStore.getState().project
  const tempoChanged = playedTempo !== tempoKey(p0)
  if (tempoChanged && hasSyncedAudio(p0)) useAudioStore.setState({ retiming: true })
  restartTimer = window.setTimeout(() => {
    if (!playing || structureSignature(useProjectStore.getState().project) === lastSignature) { useAudioStore.setState({ retiming: false }); return }
    const token = ++restartToken
    void (async () => {
      try { await loadAllFiles(useProjectStore.getState().project) } catch { /* startAt reports problems */ }
      if (!playing || token !== restartToken) return
      const beat = currentBeat()
      halt()
      await startAt(beat)
      if (token === restartToken) useAudioStore.setState({ retiming: false })
    })()
  }, tempoChanged ? 450 : 90)
}

const tempoKey = (p: Project): string => JSON.stringify([p.bpm, p.tempoMap ?? []])
const hasSyncedAudio = (p: Project): boolean => p.tracks.some((t) => t.clips.some((c) => c.audioFile && (c.warpBpm || c.warpMarkers?.length)))
let playedTempo = ''

function applyMix(): void {
  if (!ctx) return
  const project = useProjectStore.getState().project
  const now = ctx.currentTime
  for (const sched of [current, pendingLoop?.sched]) {
    if (!sched) continue
    for (const t of project.tracks) {
      const s = sched.strips.get(t.id)
      if (!s) continue
      s.mute.gain.setTargetAtTime(isAudible(t, project.tracks) ? 1 : 0, now, 0.012)
      if (!hasAutomation(t, 'volume')) s.gain.gain.setTargetAtTime(t.volume, now, 0.012)
      if (!hasAutomation(t, 'pan')) s.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, t.pan)), now, 0.012)
      for (const [rid, send] of s.sends) if (!hasAutomation(t, `send:${rid}`)) send.gain.setTargetAtTime(t.sends?.[rid] ?? 0, now, 0.012)
    }
  }
  for (const r of project.returns ?? []) {
    const s = liveBuses?.graph.returns.get(r.id)
    if (s) applyReturnMix(r, s, now)
  }
}

useProjectStore.subscribe((s, prev) => {
  if (s.project === prev.project) return
  syncMonitors(s.project)
  if (!playing) {
    applyMix()
    if (ctx && liveBuses && busSignature(s.project, s.project.bpm) !== busSignature(prev.project, prev.project.bpm)) {
      void liveBusesFor(ctx).then(buses => {
        for (const [id, m] of monitors) if (buses && m.buses !== buses) void monitorFor(id)
      })
    }
    return
  }
  const sig = structureSignature(s.project)
  // a new send (level from 0 to more) needs its connection: that changes the signature too
  if (sig !== lastSignature) restartSoon()
  else applyMix()
})

useAudioStore.subscribe((s, prev) => {
  if (s.masterVolume !== prev.masterVolume && master && ctx) {
    master.gain.setTargetAtTime(s.masterVolume, ctx.currentTime, 0.012)
  }
})

// ── levels ───────────────────────────────────────────────────────────────────

const scratch = new Float32Array(1024)

function peakOfAnalyser(a: AnalyserNode): number {
  a.getFloatTimeDomainData(scratch)
  let m = 0
  for (let i = 0; i < scratch.length; i++) {
    const v = scratch[i] < 0 ? -scratch[i] : scratch[i]
    if (v > m) m = v
  }
  return Math.min(1, m)
}

export function trackLevel(trackId: string): number {
  const s = scheduledStrip(trackId) ?? monitors.get(trackId)?.strip ?? liveBuses?.graph.returns.get(trackId)
  return s ? peakOfAnalyser(s.analyser) : 0
}

export function masterLevel(): number {
  return masterAnalyser ? peakOfAnalyser(masterAnalyser) : 0
}

// ── sample preview (library): optionally at the project tempo ──────────────────

let previewing: AudioBufferSourceNode | null = null

let previewBuf: AudioBuffer | null = null
let previewStarted = 0          // context time that matches second 0 of the buffer
let previewDone: (() => void) | null = null

export function stopPreview(): void {
  const src = previewing
  previewing = null
  try { src?.stop() } catch { /* already over */ }
  previewDone?.(); previewDone = null
}

function startPreviewAt(c: AudioContext, offset: number): void {
  const old = previewing
  const src = c.createBufferSource()
  src.buffer = previewBuf
  src.connect(master!)
  src.onended = () => { if (previewing === src) { previewing = null; previewDone?.(); previewDone = null } }
  const at = Math.max(0, Math.min(offset, (previewBuf?.duration ?? 0) - 0.01))
  previewing = src                                     // set first: the old source's onended then does nothing
  try { old?.stop() } catch { /* already over */ }
  src.start(0, at)
  previewStarted = c.currentTime - at
}

/** the level (0..1) of the preview where it plays now, 0 when nothing plays: for level displays */
export function previewLevel(): number {
  if (!previewing || !previewBuf || !ctx) return 0
  const t = ctx.currentTime - previewStarted
  const sr = previewBuf.sampleRate
  const a = Math.max(0, Math.floor(t * sr)), b = Math.min(previewBuf.length, a + Math.floor(sr * 0.04))
  let m = 0
  for (let c = 0; c < Math.min(2, previewBuf.numberOfChannels); c++) {
    const d = previewBuf.getChannelData(c)
    for (let i = a; i < b; i += 4) { const v = Math.abs(d[i]); if (v > m) m = v }
  }
  return Math.min(1, m)
}

// plays a file through the master; with `sourceBpm` it is stretched to the project tempo first
export async function previewSample(path: string, sourceBpm?: number): Promise<{ seconds: number; ended: Promise<void>; buffer: AudioBuffer } | null> {
  stopPreview()
  const c = ensureContext()
  if (c.state === 'suspended') await c.resume()
  const bpm = useProjectStore.getState().project.bpm
  const buf = sourceBpm ? await loadWarped(path, sourceBpm, bpm) : await loadBuffer(path)
  if (!buf) return null
  previewBuf = buf
  const ended = new Promise<void>((res) => { previewDone = res })
  startPreviewAt(c, 0)
  return { seconds: buf.duration, ended, buffer: buf }
}

// where the preview is (for a waveform), and jumping in it
export function previewPosition(): { time: number; duration: number } | null {
  if (!previewing || !previewBuf || !ctx) return null
  return { time: Math.min(previewBuf.duration, ctx.currentTime - previewStarted), duration: previewBuf.duration }
}

export function seekPreview(seconds: number): void {
  if (!previewing || !previewBuf) return
  startPreviewAt(ensureContext(), seconds)
}

// ── note preview (piano roll) ────────────────────────────────────────────────

// Live notes share the scheduled instrument and inserts during playback. Otherwise the track has a monitor strip.
interface TrackMonitor {
  instrumentId: string | undefined
  strip: Strip
  effects: Track['fx']
  effectInstances: number[]
  bpm: number
  buses: MixBuses
  output: string
  group?: Strip
}

const monitors = new Map<string, TrackMonitor>()
const monitorLoads = new Map<string, Promise<Strip | undefined>>()

function scheduledStrip(trackId: string): Strip | undefined {
  if (!playing) return undefined
  commitLoop()
  return current?.strips.get(trackId)
}

function disconnectMonitorStrip(strip: Strip): void {
  strip.instrument?.output.disconnect(strip.bus)
  disposeStrip(strip)
}

function stopMonitor(trackId: string, m: TrackMonitor): void {
  disconnectMonitorStrip(m.strip)
  m.strip.instrument?.dispose()
  monitors.delete(trackId)
}

function stopScheduledMonitors(scheduled: Scheduled): void {
  for (const [id, m] of monitors) if (scheduled.strips.has(id)) stopMonitor(id, m)
}

function applyMonitorMix(strip: Strip, track: Track, project: Project): void {
  strip.mute.gain.value = isAudible(track, project.tracks) ? 1 : 0
  strip.gain.gain.value = track.volume
  strip.pan.pan.value = Math.max(-1, Math.min(1, track.pan))
  for (const [id, send] of strip.sends) send.gain.value = track.sends?.[id] ?? 0
}

function monitorInstrument(track: Track): InsertFx | undefined {
  return track.instrument?.vst && track.instrument.on ? track.instrument : undefined
}

function trackOutputKey(t: Track): string {
  return JSON.stringify([t.parentId, t.outputBusId, Object.keys(t.sends ?? {}).filter(id => (t.sends?.[id] ?? 0) > 0).sort(),
    Object.keys(t.automation ?? {}).filter(key => key.startsWith('send:') && hasAutomation(t, key as AutoParam)).sort()])
}

function syncMonitors(project: Project): void {
  for (const [id, m] of monitors) {
    const t = project.tracks.find((track) => track.id === id)
    if (!t) {
      stopMonitor(id, m)
      continue
    }
    applyMonitorMix(m.strip, t, project)
    if (monitorInstrument(t)?.id !== m.instrumentId || t.fx !== m.effects || project.bpm !== m.bpm ||
        trackOutputKey(t) !== m.output) void monitorFor(id)
  }
}

function monitorFor(trackId: string): Promise<Strip | undefined> {
  const scheduled = scheduledStrip(trackId)
  if (scheduled) return Promise.resolve(scheduled)
  let p = monitorLoads.get(trackId)
  if (!p) {
    p = makeMonitor(ensureContext(), trackId).finally(() => {
      if (monitorLoads.get(trackId) === p) monitorLoads.delete(trackId)
    })
    monitorLoads.set(trackId, p)
  }
  return p
}

async function makeMonitor(c: AudioContext, trackId: string): Promise<Strip | undefined> {
  const project = useProjectStore.getState().project
  const track = project.tracks.find((t) => t.id === trackId)
  if (!track) return undefined
  const buses = await liveBusesFor(c)
  if (!buses || c !== ctx) return undefined
  const active = scheduledStrip(trackId)
  if (active) return active
  const routing = channelRouting(c, project)
  const parent = routing.group(track)
  const group = parent ? await monitorFor(parent.id) : undefined
  const output = trackOutputKey(track)
  const latestTrack = useProjectStore.getState().project.tracks.find(t => t.id === trackId)
  if (c !== ctx || !latestTrack) return undefined
  if (track !== latestTrack) return makeMonitor(c, trackId)
  const fx = monitorInstrument(track)
  const m = monitors.get(trackId)
  const instrument = m?.strip.instrument
  const reuse = m && m.instrumentId === fx?.id && (!fx || instrument?.instance === liveInstance(fx.id))
  const inserts = (track.fx ?? []).filter((f) => f.on && f.vst)
  const sameInserts = reuse && m.effects === track.fx && m.bpm === project.bpm
    && inserts.every((f, i) => liveInstance(f.id) === m.effectInstances[i])
  if (sameInserts && m.buses === buses && m.output === output && m.group === group) return m.strip
  if (fx || track.fx?.length) await loadWorklets(c)
  await Promise.all([...inserts, ...(fx ? [fx] : [])].map((f) => prepareOne(f, c.sampleRate)))
  if (fx && !reuse) await prepareMidiFx(project, trackId, c.sampleRate)
  if (c !== ctx) return undefined
  const scheduled = scheduledStrip(trackId)
  if (scheduled) return scheduled
  const latest = useProjectStore.getState().project
  const t = latest.tracks.find((other) => other.id === trackId)
  if (!t) return undefined
  if (monitorInstrument(t)?.id !== fx?.id || t.fx !== track.fx || latest.bpm !== project.bpm ||
      trackOutputKey(t) !== output || buses !== liveBuses?.graph) return makeMonitor(c, trackId)

  if (sameInserts && monitors.get(trackId) === m) {
    m.strip.analyser.disconnect()
    m.strip.sends.clear()
    routing.wire(t, m.strip, buses, group)
    Object.assign(m, { buses, output, group })
    applyMonitorMix(m.strip, t, latest)
    return m.strip
  }

  const previous = monitors.get(trackId)
  let node: VstInstrumentNode | undefined
  if (fx) {
    const sameInstance = previous === m && m?.instrumentId === fx.id && instrument?.instance === liveInstance(fx.id)
    node = sameInstance ? instrument : makeVstInstrument(c, fx) ?? undefined
  }
  if (previous) {
    if (node && previous.strip.instrument === node) disconnectMonitorStrip(previous.strip)
    else stopMonitor(trackId, previous)
  }
  const strip = makeStrip(c, null, t.fx, 60 / latest.bpm)
  strip.instrument = node
  applyMonitorMix(strip, t, latest)
  routing.wire(t, strip, buses, group)
  node?.output.connect(strip.bus)
  monitors.set(trackId, { instrumentId: fx?.id, strip, effects: t.fx, effectInstances: inserts.map((f) => liveInstance(f.id)), bpm: latest.bpm, buses, output, group })
  if (previous && t.type === 'group') {
    for (const [id, m] of monitors) if (m.group === previous.strip) void monitorFor(id)
  }
  return strip
}

/** gets a track's instrument ready to play notes (when it is chosen), so the first note does not wait for it */
export function warmInstrument(track: Track): void {
  if (!track.instrument?.vst || !track.instrument.on) return
  const c = ensureContext()
  if (c.state === 'suspended') void c.resume()
  void monitorFor(track.id)
}

/** a note sounds for a moment; `hold`: it sounds until releaseNote (a key held on a MIDI keyboard) */
export async function previewNote(pitch: number, velocity = 100, track?: Track, hold = false): Promise<void> {
  const c = ensureContext()
  if (c.state === 'suspended') await c.resume()
  const program = track && !track.instrument ? programOf(track) : null
  const preset = program === null ? null : presetFor(program)
  if (preset) await preparePreset(preset)
  if (c !== ctx) return
  const monitor = track?.id ? await monitorFor(track.id) : undefined
  const buses = monitor ? undefined : await liveBusesFor(c)
  if (c !== ctx || (track?.id && !monitor) || (!monitor && !buses)) return
  // The transport may have taken over the track while its monitor was loading.
  const strip = track ? scheduledStrip(track.id) ?? monitor : undefined
  const inst = strip?.instrument
  if (inst) {
    const t = c.currentTime, v = Math.max(1, Math.min(127, Math.round(velocity)))
    inst.play(hold ? [[t, 0x90, pitch, v]] : [[t, 0x90, pitch, v], [t + 0.35, 0x80, pitch, 0]])
    return
  }
  if (hold && track?.instrument?.vst) return
  const bus = strip?.bus ?? buses!.input
  const now = c.currentTime
  if (preset) playSampleNote(c, bus, preset, pitch, velocity, now, 0.6)
  else playSynthNote(c, bus, pitch, velocity, now, 0.35, track ? timbreOf(track) : 'soft')
}

/** the key of a held note comes up (only instruments hold notes; the built-in synth plays a short note) */
export function releaseNote(pitch: number, track?: Track): void {
  if (!track) return
  const release = (node: VstInstrumentNode | null | undefined): void => {
    if (node && ctx) node.play([[ctx.currentTime, 0x80, pitch, 0]])
  }
  const node = scheduledStrip(track.id)?.instrument ?? monitors.get(track.id)?.strip.instrument
  if (node) release(node)
  else void monitorLoads.get(track.id)?.then((strip) => release(strip?.instrument))
}

// ── recording (microphone / audio interface) ─────────────────────────────────

let recorder: MediaRecorder | null = null
let recStream: MediaStream | null = null
let recChunks: Blob[] = []
let recTrackId: string | null = null
let recStartBeat = 0
let recCtxStart = 0                  // context time when the recorder started
let recPlayStart = 0                 // context time when the music (after the count-in) started

// while recording: the level of the input, a few times a second, so the Studio draws the take as it grows
interface LiveRec { trackId: string; startBeat: number; peaks: number[] }
let live: LiveRec | null = null
let liveTimer = 0
let liveNodes: AudioNode[] = []
export const LIVE_PEAKS_PER_SECOND = 20
/** the recording that is running now (track, where it starts, its level so far), for the Studio */
export function liveRecording(): LiveRec | null { return live }

function startLiveLevel(c: AudioContext, stream: MediaStream, input: Track['input']): void {
  const src = c.createMediaStreamSource(stream)
  const count = src.channelCount
  const an = c.createAnalyser()
  an.fftSize = 2048
  const ch = inputChannel(input, stream.getAudioTracks()[0]?.getSettings().channelCount ?? count)
  if (ch >= 0) {
    const split = c.createChannelSplitter(2)
    src.connect(split); split.connect(an, Math.min(ch, 1))
    liveNodes = [src, split, an]
  } else {
    src.connect(an)
    liveNodes = [src, an]
  }
  const data = new Float32Array(an.fftSize)
  window.clearInterval(liveTimer)
  liveTimer = window.setInterval(() => {
    if (!live) return
    if (c.currentTime < recPlayStart) return                     // the count-in is not part of the take
    an.getFloatTimeDomainData(data)
    let m = 0
    for (let i = 0; i < data.length; i++) { const v = Math.abs(data[i]); if (v > m) m = v }
    live.peaks.push(Math.min(1, m))
    useAudioStore.setState({ recTick: (useAudioStore.getState().recTick ?? 0) + 1 })
  }, 1000 / LIVE_PEAKS_PER_SECOND)
}

function stopLiveLevel(): void {
  window.clearInterval(liveTimer)
  for (const n of liveNodes) { try { n.disconnect() } catch { /* gone */ } }
  liveNodes = []
  live = null
}

export async function startRecording(): Promise<string | null> {
  if (recorder) return null
  const store = useProjectStore.getState()
  // the armed track (red button in its header), else the selected audio track, else a new audio track
  const armed = armedTrack(store.project)
  let trackId = armed && canRecordAudio(armed) ? armed.id : store.selectedTrackId
  const sel = store.project.tracks.find((t) => t.id === trackId)
  if (!sel || !canRecordAudio(sel)) {
    store.addTrack('audio')
    const tracks = useProjectStore.getState().project.tracks
    trackId = tracks[tracks.length - 1].id
    useProjectStore.getState().selectTrack(trackId)
  }
  const target = useProjectStore.getState().project.tracks.find((t) => t.id === trackId)
  // the take is drawn on the track it goes to: arm it, so it is clear where the recording lands
  if (target && !target.armed) {
    for (const t of useProjectStore.getState().project.tracks) if (t.armed && t.id !== trackId) useProjectStore.getState().updateTrack(t.id, { armed: false })
    useProjectStore.getState().updateTrack(trackId!, { armed: true })
  }
  try {
    if (!target?.inputDevice && audioSettings().inputId === 'none') { useAudioStore.setState({ isRecording: false }); return 'No input device is chosen: pick one in the input list of the track (next to its volume) or in Settings → Audio.' }
    // both channels of the device, so a track can take input 1 or input 2 as mono; the track's own device first
    recStream = await navigator.mediaDevices.getUserMedia({ audio: { ...inputConstraints(target?.inputDevice), channelCount: { ideal: 2 } } })
  } catch (e) {
    useAudioStore.setState({ isRecording: false })
    // "Permission denied by system": Windows' privacy settings block the microphone for desktop apps
    if ((e as Error).name === 'NotAllowedError') {
      void window.api.shell?.openProject?.('micPrivacy')
      return 'Windows does not let the app use the microphone or audio input. The Windows settings open: Privacy & security → Microphone → switch on "Microphone access" and "Let desktop apps access your microphone", then record again.'
    }
    if ((e as Error).name === 'NotFoundError') return 'No input device found: connect a microphone or audio interface, or pick another device in the input list of the track.'
    return `No microphone access: ${(e as Error).message}`
  }
  const c = ensureContext()
  if (c.state === 'suspended') await c.resume()
  recChunks = []
  recTrackId = trackId
  loopWraps.length = 0
  const project = useProjectStore.getState().project
  const countIn = countInBars(project.countIn)
  recorder = new MediaRecorder(recStream)
  recorder.ondataavailable = (e) => { if (e.data.size) recChunks.push(e.data) }
  recorder.start(250)
  recCtxStart = c.currentTime
  recPlayStart = Infinity                                         // set below: no level is drawn before the music
  useAudioStore.setState({ isRecording: true })
  if (playing) {
    recStartBeat = currentBeat()
    recPlayStart = recCtxStart                                    // already playing: the music is "now"
  } else {
    recStartBeat = useAudioStore.getState().currentBeat
  }
  live = { trackId: trackId!, startBeat: recStartBeat, peaks: [] }
  startLiveLevel(c, recStream, target?.input)
  if (!playing) await startAt(recStartBeat, countIn)
  return null
}

// what one recorded stretch becomes: a clip on the timeline (beats) that reads the file from `offset`
interface Piece { startBeat: number; endBeat: number; offset: number }

export function recordingPieces(p: Project, startBeatRec: number, recSeconds: number, lead: number, wraps: number[],
  loop: { start: number; end: number } | null): Piece[] {
  const pieces: Piece[] = []
  const at = (beat: number): number => beatToSec(p, beat)
  if (!loop || !wraps.length) {
    const endBeat = secToBeat(p, at(startBeatRec) + Math.max(0, recSeconds - lead))
    if (endBeat > startBeatRec) pieces.push({ startBeat: startBeatRec, endBeat, offset: lead })
    return pieces
  }
  // first pass: from where the recording started to the loop end; then one pass per loop
  let fileAt = lead
  let from = startBeatRec
  for (let k = 0; k <= wraps.length; k++) {
    const passSec = k < wraps.length ? (k === 0 ? wraps[0] - lead : wraps[k] - wraps[k - 1]) : recSeconds - fileAt
    const endBeat = Math.min(loop.end, secToBeat(p, at(from) + Math.max(0, passSec)))
    if (endBeat - from > 0.05) pieces.push({ startBeat: from, endBeat, offset: fileAt })
    fileAt += Math.max(0, passSec)
    from = loop.start
  }
  return pieces
}

export async function stopRecording(): Promise<void> {
  const r = recorder
  if (!r) { useAudioStore.setState({ isRecording: false }); return }
  recorder = null
  const done = new Promise<void>((res) => { r.onstop = () => res() })
  r.stop()
  await done
  recStream?.getTracks().forEach((t) => t.stop())
  recStream = null
  stopLiveLevel()
  useAudioStore.setState({ isRecording: false })
  if (!recChunks.length || !recTrackId) return
  try {
    const raw = await new Blob(recChunks).arrayBuffer()
    decoder ??= new AudioContext()
    const decoded = await decoder.decodeAudioData(raw)
    // the track's input: both channels, or one of them as mono (In 1 / In 2)
    const input = useProjectStore.getState().project.tracks.find((t) => t.id === recTrackId)?.input
    const chans = pickInput(Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i)), input)
    let buf = decoded
    if (chans.length !== decoded.numberOfChannels) {
      buf = new AudioBuffer({ numberOfChannels: chans.length, length: decoded.length, sampleRate: decoded.sampleRate })
      chans.forEach((d, i) => buf.copyToChannel(d as Float32Array<ArrayBuffer>, i))
    }
    const wav = encodeWav(buf, 16)
    const path = await window.api.files.saveRecording(wav)
    putBuffer(path, buf)
    const project = useProjectStore.getState().project
    const loop = activeLoop(project)
    const wraps = loopWraps.map((t) => t - recCtxStart)
    // driver error compensation (Settings → Audio): the recording is moved this much earlier
    const lead = Math.max(0, (Number.isFinite(recPlayStart) ? recPlayStart - recCtxStart : 0) + audioSettings().compensationMs / 1000)
    let pieces = recordingPieces(project, recStartBeat, buf.duration, lead, wraps, loop)
    // punch in / out: only what lies inside the loop range is kept
    const range = project.loop
    if (range && (project.punchIn || project.punchOut) && !wraps.length) {
      pieces = pieces.map((pc) => {
        const s = project.punchIn ? Math.max(pc.startBeat, range.start) : pc.startBeat
        const e = project.punchOut ? Math.min(pc.endBeat, range.end) : pc.endBeat
        return { startBeat: s, endBeat: e, offset: pc.offset + beatToSec(project, s) - beatToSec(project, pc.startBeat) }
      }).filter((pc) => pc.endBeat - pc.startBeat > 0.05)
    }
    if (!pieces.length) return
    const toClip = (pc: Piece, name: string): Omit<Clip, 'id'> => ({
      startTime: pc.startBeat, duration: pc.endBeat - pc.startBeat, audioFile: path, offset: pc.offset, name
    })
    const st = useProjectStore.getState()
    if (pieces.length === 1) {
      st.addClip(recTrackId, toClip(pieces[0], 'Recording'))
      return
    }
    // loop recording: every pass in its own take lane; the last pass plays on the track (comp it from the lanes)
    const track = st.project.tracks.find((t) => t.id === recTrackId)
    const first = (track?.takes?.length ?? 0) + 1
    const lanes = pieces.map((pc, i) => ({ id: nanoid(), name: `Take ${first + i}`, clips: [{ ...toClip(pc, `Take ${first + i}`), id: nanoid() }] }))
    st.updateTrack(recTrackId, { takes: [...(track?.takes ?? []), ...lanes], showTakes: true })
    st.addClip(recTrackId, toClip(pieces[pieces.length - 1], `Take ${first + pieces.length - 1}`))
  } catch (e) {
    console.warn('[audio] recording failed', e)
  }
}

// ── offline rendering: export and consolidate ────────────────────────────────

export interface MixResult { wav: Uint8Array; seconds: number; peak: number }

function sliceBuffer(b: AudioBuffer, from: number, frames: number): AudioBuffer {
  const n = Math.max(1, Math.min(frames, b.length - from))
  const out = new AudioBuffer({ numberOfChannels: b.numberOfChannels, length: n, sampleRate: b.sampleRate })
  for (let c = 0; c < b.numberOfChannels; c++) out.copyToChannel(b.getChannelData(c).subarray(from, from + n), c)
  return out
}

export async function renderMix(opts: { bits: 16 | 24; normalize: boolean; tailSeconds?: number }): Promise<MixResult> {
  const project = useProjectStore.getState().project
  await loadAllFiles(project)
  const sr = exportSampleRate()                                  // Settings → Audio (44.1 kHz unless changed)
  const endBeat = projectEndBeat(project)
  if (endBeat <= 0) throw new Error('The project is empty: nothing to export.')
  const seconds = beatToSec(project, endBeat) + (opts.tailSeconds ?? 2)
  // with plugins the song starts a little later (their delay) and that time is cut off again
  const lead = projectHasVst(project) ? 0.25 : 0
  const off = new OfflineAudioContext(2, Math.ceil((seconds + lead) * sr), sr)
  await loadWorklets(off)
  const out = off.createGain()
  out.gain.value = useAudioStore.getState().masterVolume
  out.connect(off.destination)
  const vst = projectHasVst(project) && await prepareVstOffline(off, project)
  const start = lead ? Math.max(lead, pluginLead(off, project)) : 0
  scheduleProject(off, out, project, 0, start)
  if (vst) pumpOffline(off, seconds + start)
  let full: AudioBuffer
  try { full = await off.startRendering() } finally { if (vst) await releaseVstOffline(off) }
  const rendered = start > 0 ? sliceBuffer(full, Math.round(start * sr), Math.ceil(seconds * sr)) : full
  const peak = peakOf(rendered)
  const gain = opts.normalize && peak > 0 ? 0.891 / peak : 1                 // -1 dBFS
  return { wav: encodeWav(rendered, opts.bits, gain), seconds, peak: peak * gain }
}

// The selected audio clips of one track rendered into one new file (Ableton "Consolidate", Cubase
// "Bounce selection"): clip gain, fades, crossfades, sync and warp markers are included, the track's fader,
// pan, sends and automation are not.
export async function renderClips(project: Project, clips: Clip[], fromBeat: number, toBeat: number): Promise<AudioBuffer> {
  const solo: Track = { id: 'render', name: 'render', type: 'audio', color: '#000', volume: 1, pan: 0, muted: false, soloed: false, clips }
  const p: Project = { ...project, tracks: [solo], returns: [] }
  await loadAllFiles(p)
  const sr = 44100
  const seconds = beatToSec(p, toBeat) - beatToSec(p, fromBeat)
  const off = new OfflineAudioContext(2, Math.max(1, Math.ceil(seconds * sr)), sr)
  await loadWorklets(off)
  scheduleProject(off, off.destination, p, fromBeat, 0, { untilBeat: toBeat })
  return off.startRendering()
}

// The notes of one MIDI track played by the built-in sound into a file (a guide for the AI cover): no plugins,
// effects, sends or automation, at full volume. Returns the sound from `fromBeat` to `toBeat`.
export async function renderMidiGuide(project: Project, track: Track, fromBeat: number, toBeat: number): Promise<AudioBuffer> {
  const solo: Track = { ...track, instrument: undefined, fx: [], sends: {}, automation: {}, volume: 1, pan: 0, muted: false, soloed: false, parentId: undefined }
  const p: Project = { ...project, tracks: [solo], returns: [], masterFx: [] }
  // the sound-pack samples must be decoded before the offline render (else the notes stay silent: previews and the
  // AI render's guide were silent with the Band, MuseScore or orchestra packs)
  await prepareSounds([programOf(solo)])
  const sr = 44100
  const seconds = beatToSec(p, toBeat) - beatToSec(p, fromBeat) + 1
  const off = new OfflineAudioContext(2, Math.max(1, Math.ceil(seconds * sr)), sr)
  await loadWorklets(off)
  scheduleProject(off, off.destination, p, fromBeat, 0, { untilBeat: toBeat })
  return off.startRendering()
}
