// Windows: the host with a real VST2 DLL (test/TestVst2.cpp, gain 0.5): load, clean audio, parameters, editor open/close (#332).
//   node test/e2e-vst2.mjs <ams-plugin-host.exe> <folder with AMS Test VST2.dll>
// It prints every step so a crash shows where it happened, and exits non-zero on the first failure.
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'

const [exe, folderArg] = process.argv.slice(2)
const folder = resolve(folderArg)
const token = 'test-' + Math.random().toString(36).slice(2)
const host = spawn(exe, [], { env: { ...process.env, AMS_HOST_TOKEN: token }, stdio: ['pipe', 'pipe', 'inherit'] })
let exited = null
host.on('exit', (c) => { exited = c; console.log('HOST EXITED with code', c) })
const port = await new Promise((res, rej) => {
  let buf = ''
  host.stdout.on('data', (d) => { buf += d; const m = buf.match(/AMS_PLUGIN_HOST_PORT (\d+)/); if (m) res(Number(m[1])) })
  setTimeout(() => rej(new Error('no port')), 20000)
})
const ws = new WebSocket(`ws://127.0.0.1:${port}`)
ws.binaryType = 'arraybuffer'
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
let next = 1
const pending = new Map(), audio = []
ws.onmessage = (e) => {
  if (typeof e.data !== 'string') { audio.shift()?.(e.data); return }
  const m = JSON.parse(e.data)
  if (m.event) return
  pending.get(m.id)?.(m); pending.delete(m.id)
}
const call = (cmd, args = {}, ms = 30000) => new Promise((res, rej) => {
  const id = next++; pending.set(id, res); ws.send(JSON.stringify({ id, cmd, ...args }))
  setTimeout(() => rej(new Error(`timeout ${cmd} (host exit: ${exited})`)), ms)
})
const block = (instance, chans) => new Promise((res) => {
  const frames = chans[0].length, buf = new ArrayBuffer(24 + chans.length * frames * 4), v = new DataView(buf)
  v.setUint32(0, 0x41534D41, true); v.setUint32(4, instance, true); v.setUint32(8, 1, true)
  v.setUint16(12, chans.length, true); v.setUint32(16, frames, true)
  chans.forEach((c, i) => new Float32Array(buf, 24 + i * frames * 4, frames).set(c))
  audio.push(res); ws.send(buf)
})
const step = (s) => console.log('STEP', s)

step('hello'); assert.equal((await call('hello', { token })).ok, true)
step('scan'); const sc = await call('scan', { paths: [folder] })
console.log('scan', JSON.stringify(sc.plugins.map((p) => `${p.name} (${p.format})`)), 'failed', JSON.stringify(sc.failed))
const p = sc.plugins.find((q) => q.name.includes('AMS Test VST2'))
assert.ok(p, 'the VST2 test plugin is found')
step('load'); const ld = await call('load', { xml: p.xml, sampleRate: 48000, blockSize: 512 })
console.log('load', JSON.stringify(ld)); assert.equal(ld.ok, true)

step('audio: 2000 blocks must be exactly the input * 0.5')
const n = 512, L = new Float32Array(n), R = new Float32Array(n)
let dirty = 0
for (let b = 0; b < 2000; b++) {
  for (let i = 0; i < n; i++) { L[i] = Math.sin((b * n + i) * 0.05) * 0.9; R[i] = ((i * 7 + b) % 64 - 32) / 64 }
  const out = await block(ld.instance, [L, R])
  const oL = new Float32Array(out, 24, n), oR = new Float32Array(out, 24 + n * 4, n)
  for (let i = 0; i < n; i++) if (Math.abs(oL[i] - L[i] * 0.5) > 1e-6 || Math.abs(oR[i] - R[i] * 0.5) > 1e-6) dirty++
}
console.log('wrong samples:', dirty)
assert.equal(dirty, 0, 'audio through the VST2 plugin is not clean')

step('params'); const pl = await call('params', { instance: ld.instance }); console.log(JSON.stringify(pl))
step('setParam'); assert.equal((await call('setParam', { instance: ld.instance, index: 0, value: 0.25 })).ok, true)

for (let k = 1; k <= 3; k++) {
  step(`editor open ${k}`); const ed = await call('editor', { instance: ld.instance, show: true, title: 'test' }); console.log('editor', JSON.stringify(ed)); assert.equal(ed.ok, true)
  await new Promise((r) => setTimeout(r, 500))
  step(`editor close ${k}`); await call('editor', { instance: ld.instance, show: false })
}
step('unload'); assert.equal((await call('unload', { instance: ld.instance })).ok, true)
host.stdin.end()
console.log('E2E VST2 OK')
process.exit(0)
