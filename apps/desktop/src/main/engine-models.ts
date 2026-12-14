import { existsSync, readFileSync, statSync } from 'fs'
import { basename, join } from 'path'

export type WeightsStatus = { dir: string; status: 'missing' | 'partial' | 'complete' }

// The components checked by ACE-Step 1.5 before it downloads its default model.
const components = ['acestep-v15-turbo', 'vae', 'Qwen3-Embedding-0.6B', 'acestep-5Hz-lm-1.7B']
const weightNames = [
  'model.safetensors', 'pytorch_model.bin',
  'diffusion_pytorch_model.safetensors', 'diffusion_pytorch_model.bin'
]

function hasFile(path: string): boolean {
  try {
    const stat = statSync(path)
    return stat.isFile() && stat.size > 0
  } catch {
    return false
  }
}

function hasWeights(dir: string, name: string): boolean {
  if (hasFile(join(dir, name))) return true
  const index = join(dir, name + '.index.json')
  if (!existsSync(index)) return false
  try {
    const { weight_map } = JSON.parse(readFileSync(index, 'utf8')) as { weight_map: Record<string, string> }
    const shards = [...new Set(Object.values(weight_map))]
    return shards.length > 0 && shards.every((file) => file === basename(file) && hasFile(join(dir, file)))
  } catch {
    return false
  }
}

export function ace15ModelStatus(dir: string): WeightsStatus {
  const present = components.some((part) => existsSync(join(dir, part)))
  const complete = components.every((part) => weightNames.some((name) => hasWeights(join(dir, part), name)))
  return { dir, status: complete ? 'complete' : present ? 'partial' : 'missing' }
}

// Demucs caches the four checkpoints for the app's default htdemucs_ft model here.
const demucsWeights = ['f7e0c4bc-ba3fe64a.th', 'd12395a8-e57c48e6.th', '92cfc3b6-ef3bcb9c.th', '04573f0d-f3cf25b2.th']

export function demucsModelStatus(dir: string): WeightsStatus {
  const count = demucsWeights.filter((name) => hasFile(join(dir, name))).length
  return { dir, status: count === demucsWeights.length ? 'complete' : count > 0 ? 'partial' : 'missing' }
}

export function whisperModelStatus(hub: string, size: 'small' | 'medium'): WeightsStatus {
  const dir = join(hub, `models--Systran--faster-whisper-${size}`)
  if (!existsSync(dir)) return { dir, status: 'missing' }
  try {
    const rev = readFileSync(join(dir, 'refs', 'main'), 'utf8').trim()
    if (/^[a-f0-9]{40}$/.test(rev)) {
      const snapshot = join(dir, 'snapshots', rev)
      const complete = ['model.bin', 'config.json', 'tokenizer.json'].every((name) => hasFile(join(snapshot, name)))
        && ['vocabulary.txt', 'vocabulary.json'].some((name) => hasFile(join(snapshot, name)))
      if (complete) return { dir, status: 'complete' }
    }
  } catch { /* download has not registered its snapshot yet */ }
  return { dir, status: 'partial' }
}
