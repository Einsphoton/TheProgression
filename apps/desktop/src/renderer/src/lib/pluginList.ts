// the result of a plugin search, checked (kept free of the host, so the tests can use it)
import type { FailedPlugin, PluginInfo } from '../audio/vst/host'

/** only real plugin descriptions: a plugin that prints its own text while it is checked could leave an empty entry
 *  (null), and one such entry made the whole list fail ("cannot read properties of null (reading 'name')") */
export function cleanPlugins(list: unknown): PluginInfo[] {
  if (!Array.isArray(list)) return []
  return list.filter((p): p is PluginInfo => !!p && typeof p === 'object' && typeof (p as PluginInfo).id === 'string' && typeof (p as PluginInfo).name === 'string' && !!(p as PluginInfo).name)
}
export function cleanFailed(list: unknown): FailedPlugin[] {
  return Array.isArray(list) ? list.filter((f): f is FailedPlugin => !!f && typeof f === 'object' && typeof (f as FailedPlugin).file === 'string') : []
}

export const isInsertPlugin = (p: PluginInfo): boolean => !p.category?.split('|').some((c) => c.trim().toLowerCase() === 'onlyara')

const effectTypes: Array<[RegExp, string]> = [
  [/^(eq|equalizer|equaliser)$/i, 'EQ'],
  [/^(dynamics(?: - multiband)?|compressor|limiter|gate|expander|de-esser|deesser)$/i, 'Dynamics'],
  [/^(delay|echo)$/i, 'Delay'],
  [/^(reverb|reverberation)$/i, 'Reverb'],
  [/^(distortion|saturation|overdrive)$/i, 'Distortion'],
  [/^(modulation|chorus|flanger|phaser|tremolo)$/i, 'Modulation'],
  [/^(filter)$/i, 'Filter'],
  [/^(mastering)$/i, 'Mastering'],
  [/^(spatial(?: \+ panner)?|stereo|surround|panner|ambisonics)$/i, 'Spatial'],
  [/^(analyzer|analyser|analysis|meter|metering)$/i, 'Metering'],
  [/^(pitch shift|pitchshift|pitch|tuner)$/i, 'Pitch'],
  [/^(restoration|noise reduction)$/i, 'Restoration'],
  [/^(tools|utility|utilities)$/i, 'Tools']
]

function effectType(p: PluginInfo): string {
  const tokens = (p.category ?? '').split('|').map((part) => part.trim())
  for (const [pattern, type] of effectTypes) {
    if (tokens.some((token) => pattern.test(token))) return type
  }
  const specific = tokens.find((part) => part && !/^(fx|effects?|audio effect|mono|stereo|only(ar(a)?|offline)|waves|other)$/i.test(part))
  if (specific) return specific
  const words = p.name.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[ -]/)
  return effectTypes.find(([pattern]) => words.some((word) => pattern.test(word)))?.[1] ?? 'Other effects'
}

export function pluginVendors(plugins: PluginInfo[], instruments = false): Map<string, Map<string, PluginInfo[]>> {
  const vendors = new Map<string, Map<string, PluginInfo[]>>()
  const typesByName = new Map<string, string>()
  // The Waves AU names use “(m)” and “(s)” where the VST3 names use “Mono” and “Stereo”.
  const nameKey = (p: PluginInfo): string => {
    const name = p.name.trim().toLowerCase().replace(/\s+(?:\((?:m|s|mono|stereo)\)|mono|stereo)$/, '')
    return `${p.vendor?.trim().toLowerCase() ?? ''}:${name}`
  }
  if (!instruments) {
    for (const p of plugins) {
      if (p.format !== 'VST3') continue
      const type = effectType(p)
      if (type !== 'Other effects') typesByName.set(nameKey(p), type)
    }
  }
  const vendorName = (p: PluginInfo): string => p.vendor?.trim() || 'Unknown vendor'
  const sorted = [...plugins].sort((a, b) => vendorName(a).localeCompare(vendorName(b)) || a.name.localeCompare(b.name) || (a.format ?? '').localeCompare(b.format ?? ''))
  for (const plugin of sorted) {
    const vendor = vendorName(plugin)
    const classification = instruments ? 'Instruments' : effectType(plugin)
    const type = classification === 'Other effects' ? typesByName.get(nameKey(plugin)) ?? classification : classification
    const types = vendors.get(vendor) ?? new Map<string, PluginInfo[]>()
    const entries = types.get(type) ?? []
    entries.push(plugin)
    types.set(type, entries)
    vendors.set(vendor, types)
  }
  return vendors
}

