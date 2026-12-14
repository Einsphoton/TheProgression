import { app, ipcMain, safeStorage } from 'electron'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatInput, ChatReply, CustomAiResult } from '../shared/custom-ai'
import type { ServerManager } from './server-manager'

type Settings = { baseUrl: string; encryptedKey: string }
const file = (): string => join(app.getPath('userData'), 'custom-ai.json')
const missing = 'Configure the custom provider in Settings → AI.'
const secureStorage = 'Secure storage is unavailable. Unlock your system keychain and try again.'

function normalizeApiBase(value: string): string {
  const invalid = 'Enter an HTTP or HTTPS API base URL without credentials, a query, or a fragment.'
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim()) || /[?#\\\s]/.test(value.trim())) throw new Error(invalid)
  let url: URL
  try { url = new URL(value.trim()) } catch { throw new Error(invalid) }
  if (url.username || url.password) throw new Error(invalid)
  return url.href.replace(/\/+$/, '')
}

function readSettings(): Settings | null {
  try {
    const current = JSON.parse(readFileSync(file(), 'utf8')) as Settings
    return { baseUrl: normalizeApiBase(current.baseUrl), encryptedKey: current.encryptedKey }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new Error('Could not read the saved custom provider settings.')
  }
}

function canEncryptKey(): boolean {
  return safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
}

function getCredentials(): { baseUrl: string; apiKey: string } {
  const current = readSettings()
  if (!current) throw new Error(missing)
  if (!canEncryptKey()) throw new Error(secureStorage)
  try { return { baseUrl: current.baseUrl, apiKey: safeStorage.decryptString(Buffer.from(current.encryptedKey, 'base64')) } }
  catch { throw new Error('Could not read the saved API key. Enter it again in Settings → AI.') }
}

function saveSettings(address: string, key: string): string {
  const baseUrl = normalizeApiBase(address)
  const apiKey = key.trim()
  if (!apiKey) {
    if (readSettings()?.baseUrl === baseUrl) return baseUrl
    throw new Error('Enter an API key for this address.')
  }
  if (/[^\x21-\x7e]/.test(apiKey)) throw new Error('Enter a valid API key without spaces.')
  if (!canEncryptKey()) throw new Error(secureStorage)
  const target = file()
  const pending = target + '.tmp'
  try {
    const encryptedKey = safeStorage.encryptString(apiKey).toString('base64')
    writeFileSync(pending, JSON.stringify({ baseUrl, encryptedKey }), { mode: 0o600 })
    renameSync(pending, target)
  } catch { throw new Error('Could not save the custom provider settings.') }
  finally { try { rmSync(pending, { force: true }) } catch { /* already renamed or unavailable */ } }
  return baseUrl
}

function modelIds(payload: unknown): string[] {
  const rows = (payload as { data?: unknown } | null)?.data
  if (!Array.isArray(rows)) throw new Error('The provider did not return an OpenAI-compatible model list.')
  return [...new Set(rows.flatMap((row: unknown) => {
    const id = (row as { id?: unknown } | null)?.id
    return typeof id === 'string' && id.trim() ? [id] : []
  }))].sort((a, b) => a.localeCompare(b))
}

async function listModels(): Promise<string[]> {
  const { baseUrl, apiKey } = getCredentials()
  let response: Response
  try {
    response = await fetch(baseUrl + '/models', {
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + apiKey },
      redirect: 'error',
      signal: AbortSignal.timeout(15000)
    })
  } catch {
    throw new Error('Could not connect to the custom provider. Check the API base URL.')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    if (response.status === 401 || response.status === 403) throw new Error('The provider rejected this API key.')
    if (response.status === 404 || response.status === 405) throw new Error('Model discovery is unavailable at this address. Check the API base URL or enter a model ID.')
    throw new Error(`Could not read models (HTTP ${response.status}).`)
  }
  const payload: unknown = await response.json().catch(() => {
    throw new Error('The provider did not return an OpenAI-compatible model list.')
  })
  return modelIds(payload)
}

async function result<T>(action: () => T | Promise<T>): Promise<CustomAiResult<T>> {
  try { return { ok: true, value: await action() } }
  catch (error) { return { ok: false, error: (error as Error).message } }
}

export function registerCustomAi(server: ServerManager): void {
  ipcMain.handle('custom-ai:settings', () => result(() => readSettings()?.baseUrl ?? ''))
  ipcMain.handle('custom-ai:save', (_, address: string, key: string) => result(() => saveSettings(address, key)))
  ipcMain.handle('custom-ai:remove', () => result(() => {
    try { rmSync(file(), { force: true }) } catch { throw new Error('Could not remove the custom provider settings.') }
    return null
  }))
  ipcMain.handle('custom-ai:models', () => result(listModels))
  ipcMain.handle('custom-ai:chat', (_, input: ChatInput) => result(async (): Promise<ChatReply> => {
    const credentials = getCredentials()
    if (!input.model.trim()) throw new Error('Choose a model in Settings → AI.')
    if (!server.isReady()) throw new Error('Start the core backend in Settings → AI Engines.')
    let response: Response
    try {
      response = await fetch(server.serverUrl + '/ai/chat', {
        method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-AMS-Custom-AI': server.customAiToken },
        body: JSON.stringify({ ...input, ...credentials, provider: 'custom' }),
        signal: AbortSignal.timeout(600000)
      })
    } catch { throw new Error('The local AI backend did not respond.') }
    const data = await response.json().catch(() => null)
    if (!response.ok || !data) throw new Error(typeof data?.detail === 'string' ? data.detail : 'The local AI backend could not complete the request.')
    return data
  }))
}
