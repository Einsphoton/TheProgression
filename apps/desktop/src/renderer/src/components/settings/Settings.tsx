import { AudioTab } from './AudioTab'
import { PluginsTab } from './PluginsTab'
import logo from '../../brand/logo.png'
import { exportSampleRate, setExportSampleRate } from '../../lib/sampleRate'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../../i18n'
import { useUIStore, type Theme } from '../../stores/ui.store'
import { useAIStore } from '../../stores/ai.store'
import type { AIProvider } from '../../types'
import { EnginesTab } from './EnginesTab'
import { CustomProviderSettings } from './CustomProviderSettings'
import { ShortcutsTab } from './ShortcutsTab'
import { MidiTab } from './MidiTab'
import { McpTab } from './McpTab'
import { ModelsTab } from './ModelsTab'
import { HardwareTab } from './HardwareTab'
import { tr, trf } from '../../i18n/tr'
import { installDesktopUpdate, updateStatusText, useDesktopUpdate } from '../updater/useDesktopUpdate'

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'de', label: 'Deutsch' },
  { code: 'fr', label: 'Français' },
  { code: 'es', label: 'Español' },
  { code: 'it', label: 'Italiano' },
  { code: 'pt', label: 'Português' },
  { code: 'zh', label: '中文' },
  { code: 'ru', label: 'Русский' },
]

const CLAUDE_MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-fable-5-1', label: 'Fable 5.1' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
  { id: 'claude-sonnet-4-6', label: 'Sonnet 4.6' },
  { id: 'claude-opus-4-5', label: 'Opus 4.5' },
  { id: 'claude-sonnet-4-5', label: 'Sonnet 4.5' },
  { id: 'claude-haiku-4-5', label: 'Haiku 4.5' },
]
const OPENAI_MODELS = [
  { id: 'gpt-4o', label: 'GPT-4o' },
  { id: 'gpt-4o-mini', label: 'GPT-4o mini' },
  { id: 'gpt-4-turbo', label: 'GPT-4 Turbo' },
  { id: 'o1', label: 'o1' },
  { id: 'o1-mini', label: 'o1-mini' },
]
// xAI's model names change often: "Other model ID" takes any current one from console.x.ai
const GEMINI_MODELS = [
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash (fast, free tier)' },
  { id: 'gemini-3.5-pro', label: 'Gemini 3.5 Pro' },
]
const GROK_MODELS = [
  { id: 'grok-4.1-fast', label: 'Grok 4.1 Fast' },
  { id: 'grok-4.3', label: 'Grok 4.3' },
]
// any model pulled with "ollama pull <name>"
const OLLAMA_MODELS = [
  { id: 'llama3.2', label: 'Llama 3.2 (3B, small and quick)' },
  { id: 'qwen2.5', label: 'Qwen 2.5 (7B)' },
  { id: 'gemma3', label: 'Gemma 3' },
  { id: 'mistral', label: 'Mistral (7B)' },
]
const CUSTOM = '__custom__'

function ModelPicker({ models, value, onChange }: {
  models: Array<{ id: string; label: string }>
  value: string
  onChange: (id: string) => void
}): React.ReactElement {
  const known = models.some(m => m.id === value)
  const [custom, setCustom] = useState(!known)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <select
        value={custom ? CUSTOM : value}
        onChange={e => {
          if (e.target.value === CUSTOM) setCustom(true)
          else { setCustom(false); onChange(e.target.value) }
        }}
        style={inputStyle}
      >
        {models.map(m => <option key={m.id} value={m.id}>{m.label} ({m.id})</option>)}
        <option value={CUSTOM}>{tr('Other model ID…')}</option>
      </select>
      {custom && (
        <input
          value={value}
          onChange={e => onChange(e.target.value.trim())}
          placeholder={tr('exact model ID')}
          style={inputStyle}
        />
      )}
    </div>
  )
}

// tab names translated through the tables (the older locale files lack the newer tabs)
const TAB_EN: Partial<Record<string, string>> = { midi: 'MIDI', mcp: 'MCP', plugins: 'Plugins', engines: 'AI Engines', hardware: 'Hardware', models: 'Models', shortcuts: 'Shortcuts', audio: 'Audio', updates: 'Updates', help: 'Help', about: 'About' }

type SettingsTab = 'general' | 'midi' | 'plugins' | 'ai' | 'engines' | 'hardware' | 'models' | 'shortcuts' | 'audio' | 'mcp' | 'appearance' | 'updates' | 'help' | 'about'

function UpdatesTab(): React.ReactElement {
  const state = useDesktopUpdate()
  const updater = window.api.updater
  const release = 'release' in state ? state.release : undefined
  const canDownload = release && (state.phase === 'available' || state.phase === 'error')
  const checking = state.phase === 'checking'
  const canCheck = state.phase !== 'unsupported' && state.phase !== 'ready' &&
    state.phase !== 'downloading' && state.phase !== 'installing'
  const statusColor = state.phase === 'error' ? 'var(--red)' : release ? 'var(--accent-light)' : 'var(--text-muted)'

  return (
    <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}>
          {tr('Updates')}
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          {tr('Automatically checks the official The Progression releases on GitHub.')}
        </div>
      </div>

      <div style={{
        background: 'var(--bg-elevated)', border: '1px solid var(--border-mid)',
        borderRadius: 8, padding: '14px 16px',
        display: 'flex', alignItems: 'center', gap: 12
      }}>
        <div style={{ width: 10, height: 10, borderRadius: '50%', background: statusColor, flexShrink: 0 }} />
        <div style={{ flex: 1 }}>
          <div role="status" style={{ fontSize: 12, color: 'var(--text-primary)', fontWeight: 600 }}>{updateStatusText(state)}</div>
          {state.phase === 'downloading' && <progress value={state.percent} max={100} style={{ width: '100%' }} />}
        </div>
      </div>

      <div style={{
        background: 'var(--bg-elevated)', border: '1px solid var(--border-mid)',
        borderRadius: 8, padding: '12px 16px', display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', fontSize: 12
      }}>
        <span style={{ color: 'var(--text-muted)' }}>{tr('Installed version')}</span>
        <strong>v{__APP_VERSION__}</strong>
        {release && <>
          <span style={{ color: 'var(--text-muted)' }}>{tr('Available update')}</span>
          <strong style={{ color: 'var(--accent-light)' }}>v{release.version}</strong>
        </>}
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {canCheck && (
          <button className="btn btn-ghost" disabled={checking} onClick={() => void updater.check()}>{tr('Check now')}</button>
        )}
        {canDownload && release.inApp && (
          <button className="btn btn-primary" onClick={() => void updater.download()}>{tr('Download update')}</button>
        )}
        {canDownload && (
          <button className={release.inApp ? 'btn btn-ghost' : 'btn btn-primary'} onClick={() => void updater.openDownload()}>
            {tr('Download installer')}
          </button>
        )}
        {state.phase === 'ready' && (
          <button className="btn btn-primary" onClick={() => void installDesktopUpdate()}>{tr('Restart and install')}</button>
        )}
      </div>
    </div>
  )
}

// [theme, name, [background, panel, accent, line]]
const THEME_LIST: Array<[Theme, string, string[]]> = [
  ['dark', 'Dark', ['#111214', '#1a1c20', '#7c3aed', '#333']],
  ['light', 'Light', ['#f0f1f3', '#ffffff', '#7c3aed', '#ccc']],
  ['rack', 'Hardware rack', ['#17181b', '#3b3e44', '#f5a623', '#9db48a']],
]

export function Settings(): React.ReactElement {
  const { t } = useTranslation()
  const { theme, setTheme, language, setLanguage } = useUIStore()
  const THEMES = THEME_LIST.map(([th, label, sw]) => [th, tr(label), sw] as [Theme, string, string[]])
  const { provider, setProvider, claudeApiKey, setClaudeApiKey, openaiApiKey, setOpenaiApiKey, grokApiKey, setGrokApiKey, geminiApiKey, setGeminiApiKey, model, setModel, localUrl, setLocalUrl } = useAIStore()
  const [tab, setTab] = useState<SettingsTab>(() => {
    const wanted = sessionStorage.getItem('ams-settings-tab') as SettingsTab | null
    sessionStorage.removeItem('ams-settings-tab')
    return wanted ?? 'general'
  })
  const [showKey, setShowKey] = useState(false)
  const closeSettings = useUIStore((s) => s.closeSettings)

  const handleLanguageChange = (code: string) => {
    setLanguage(code)
    i18n.changeLanguage(code)
    localStorage.setItem('ams-language', code)
  }

  return (
    <div style={{ display: 'flex', height: '100%', background: 'var(--bg-primary)', position: 'relative' }}>
      {/* Close button (Esc and a second click on the Settings icon also close it) */}
      <button
        onClick={closeSettings}
        title={tr('Close settings (Esc)')}
        aria-label={tr('Close settings')}
        style={{
          position: 'absolute', top: 10, right: 14, zIndex: 5, width: 30, height: 30, borderRadius: 8,
          border: '1px solid var(--border-mid)', background: 'var(--bg-secondary)', color: 'var(--text-secondary)',
          cursor: 'pointer', fontSize: 16, lineHeight: 1,
        }}
      >✕</button>

      {/* Tab nav */}
      <div style={{ width: 160, background: 'var(--bg-secondary)', borderRight: '1px solid var(--border)', padding: 10 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 10, padding: '0 6px' }}>{t('settings.title')}</div>
        {(['general', 'plugins', 'ai', 'engines', 'hardware', 'models', 'shortcuts', 'audio', 'midi', 'mcp', 'appearance', 'updates', 'help', 'about'] as SettingsTab[]).map(tab2 => (
          <button
            key={tab2}
            onClick={() => setTab(tab2)}
            style={{
              width: '100%',
              padding: '7px 10px',
              borderRadius: 6,
              border: 'none',
              background: tab === tab2 ? 'var(--bg-hover)' : 'transparent',
              color: tab === tab2 ? 'var(--text-primary)' : 'var(--text-secondary)',
              cursor: 'pointer',
              textAlign: 'left',
              fontSize: 13,
              fontWeight: tab === tab2 ? 600 : 400
            }}
          >
            {TAB_EN[tab2] ? tr(TAB_EN[tab2]) : t(`settings.${tab2}`)}
          </button>
        ))}
      </div>

      {/* Content */}
      <div style={{ flex: 1, padding: 24, overflow: 'auto' }}>
        {tab === 'general' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={sectionStyle}>{t('settings.general')}</div>
            <div>
              <label style={labelStyle}>{t('settings.language')}</label>
              <select
                value={language}
                onChange={e => handleLanguageChange(e.target.value)}
                style={inputStyle}
              >
                {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.label}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>{t('settings.vstPaths')}</label>
              <button style={smallBtnStyle} onClick={() => setTab('plugins')}>{tr('VST plugins: folders and search →')}</button>
            </div>
          </div>
        )}

        {tab === 'ai' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={sectionStyle}>{t('settings.ai')}</div>
            <div>
              <label style={labelStyle}>{t('settings.aiProvider')}</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {(['claude', 'openai', 'gemini', 'grok', 'ollama', 'local', 'custom'] as AIProvider[]).map(p => (
                  <button
                    key={p}
                    onClick={() => setProvider(p)}
                    style={{
                      padding: '8px 16px',
                      borderRadius: 6,
                      border: `1px solid ${provider === p ? 'var(--accent)' : 'var(--border)'}`,
                      background: provider === p ? 'color-mix(in srgb, var(--accent) 15%, transparent)' : 'var(--bg-secondary)',
                      color: provider === p ? 'var(--accent-light)' : 'var(--text-secondary)',
                      cursor: 'pointer',
                      fontSize: 13,
                      fontWeight: provider === p ? 600 : 400
                    }}
                  >
                    {p === 'claude' ? tr('Claude (Anthropic)') : p === 'openai' ? tr('ChatGPT (OpenAI)') : p === 'grok' ? tr('Grok (xAI)') : p === 'gemini' ? tr('Gemini (Google)') : p === 'ollama' ? tr('Ollama (free, on this PC)') : p === 'local' ? tr('Local server (LM Studio, KoboldCpp, llama.cpp)') : tr('Custom provider')}
                  </button>
                ))}
              </div>
            </div>

            {provider === 'custom' && <CustomProviderSettings labelStyle={labelStyle} inputStyle={inputStyle} />}

            {provider === 'claude' && (
              <>
                <div>
                  <label style={labelStyle}>{t('settings.claudeKey')}</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={claudeApiKey}
                      onChange={e => setClaudeApiKey(e.target.value)}
                      placeholder={tr('sk-ant-...')}
                      style={{ ...inputStyle, flex: 1 }}
                    />
                    <button onClick={() => setShowKey(s => !s)} style={smallBtnStyle}>{showKey ? tr('Hide') : tr('Show')}</button>
                  </div>
                </div>
                <div>
                  <label style={labelStyle}>{t('settings.model')}</label>
                  <ModelPicker models={CLAUDE_MODELS} value={model} onChange={setModel} />
                </div>
              </>
            )}

            {provider === 'openai' && (
              <>
                <div>
                  <label style={labelStyle}>{t('settings.openaiKey')}</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={openaiApiKey}
                      onChange={e => setOpenaiApiKey(e.target.value)}
                      placeholder={tr('sk-...')}
                      style={{ ...inputStyle, flex: 1 }}
                    />
                    <button onClick={() => setShowKey(s => !s)} style={smallBtnStyle}>{showKey ? tr('Hide') : tr('Show')}</button>
                  </div>
                </div>
                <div>
                  <label style={labelStyle}>{t('settings.model')}</label>
                  <ModelPicker models={OPENAI_MODELS} value={model} onChange={setModel} />
                </div>
              </>
            )}

            {provider === 'gemini' && (
              <>
                <div>
                  <label style={labelStyle}>{tr('Gemini API key (Google)')}</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input type={showKey ? 'text' : 'password'} value={geminiApiKey} onChange={e => setGeminiApiKey(e.target.value)}
                      placeholder={tr('AIza...')} style={{ ...inputStyle, flex: 1 }} />
                    <button onClick={() => setShowKey(s => !s)} style={smallBtnStyle}>{showKey ? tr('Hide') : tr('Show')}</button>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6, lineHeight: 1.5 }}>
                    {tr('Create a key at aistudio.google.com (Get API key). Google offers a free tier with limits per minute and\n                    per day. If a model name no longer exists, choose "Other model ID" and enter a current one.')}
                  </div>
                </div>
                <div>
                  <label style={labelStyle}>{t('settings.model')}</label>
                  <ModelPicker models={GEMINI_MODELS} value={model} onChange={setModel} />
                </div>
              </>
            )}

            {provider === 'grok' && (
              <>
                <div>
                  <label style={labelStyle}>{tr('Grok API key (xAI)')}</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input type={showKey ? 'text' : 'password'} value={grokApiKey} onChange={e => setGrokApiKey(e.target.value)}
                      placeholder={tr('xai-...')} style={{ ...inputStyle, flex: 1 }} />
                    <button onClick={() => setShowKey(s => !s)} style={smallBtnStyle}>{showKey ? tr('Hide') : tr('Show')}</button>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6, lineHeight: 1.5 }}>
                    {tr('Create a key at console.x.ai. New xAI accounts have often received free starter credits; check your\n                    credit balance there. If a model name no longer exists, choose "Other model ID" and enter a current one.')}
                  </div>
                </div>
                <div>
                  <label style={labelStyle}>{t('settings.model')}</label>
                  <ModelPicker models={GROK_MODELS} value={model} onChange={setModel} />
                </div>
              </>
            )}

            {provider === 'ollama' && (
              <>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  <b>{tr('Completely free, no account, no key:')}</b> {tr('Ollama runs an AI model on your own PC.')}
                  <ol style={{ margin: '6px 0 0 18px', padding: 0 }}>
                    <li>{tr('Install Ollama from ollama.com (Windows installer).')}</li>
                    <li>{tr('Open a command prompt once and type')} <code>{tr('ollama pull llama3.2')}</code> {tr('(about 2 GB).')}</li>
                    <li>{tr('Keep Ollama running; choose the same model below.')}</li>
                  </ol>
                  {tr('Answers come slower than from the cloud on a PC without a strong graphics card, and small models know less.')}
                </div>
                <div>
                  <label style={labelStyle}>{t('settings.model')}</label>
                  <ModelPicker models={OLLAMA_MODELS} value={model} onChange={setModel} />
                </div>
              </>
            )}

            {provider === 'local' && (
              <>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  <b>{tr('Free, on this PC, also on older AMD graphics cards:')}</b> {tr('any program that offers an OpenAI-compatible\n                  server works. LM Studio and KoboldCpp run models on the graphics card through')} <b>{tr('Vulkan')}</b>{tr(', which also works on\n                  cards that ROCm and CUDA do not support (for example an AMD Radeon R9 290 with 4 GB: small models of 1 to 3\n                  billion parameters, 4-bit GGUF files of up to about 2.5 GB).')}
                  <ol style={{ margin: '6px 0 0 18px', padding: 0 }}>
                    <li>{tr('Install LM Studio (lmstudio.ai) or KoboldCpp (github.com/LostRuins/koboldcpp, file koboldcpp.exe).')}</li>
                    <li>{tr('Choose')} <b>{tr('Vulkan')}</b> {tr('as backend (LM Studio: runtime "Vulkan llama.cpp"; KoboldCpp: preset "Use Vulkan") and load a small GGUF model.')}</li>
                    <li>{tr('Start the server (LM Studio: Developer → Start Server; KoboldCpp starts it by itself), then choose the address below.')}</li>
                  </ol>
                </div>
                <div>
                  <label style={labelStyle}>{tr('Server address')}</label>
                  <input value={localUrl} onChange={e => setLocalUrl(e.target.value.trim())} placeholder={tr('http://127.0.0.1:1234/v1')} style={inputStyle} />
                  <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                    {[['LM Studio', 'http://127.0.0.1:1234/v1'], ['KoboldCpp', 'http://127.0.0.1:5001/v1'], ['llama.cpp server', 'http://127.0.0.1:8080/v1']].map(([n, u]) => (
                      <button key={n} onClick={() => setLocalUrl(u)} style={{ ...smallBtnStyle, fontWeight: localUrl === u ? 700 : 400 }}>{n}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <label style={labelStyle}>{t('settings.model')}</label>
                  <input value={model} onChange={e => setModel(e.target.value)} placeholder={tr('local-model')} style={inputStyle} />
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{tr('The model loaded in the server; most servers answer with the loaded model whatever name is given here.')}</div>
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'audio' && <AudioTab />}

        {tab === 'appearance' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={sectionStyle}>{t('settings.appearance')}</div>
            <div>
              <label style={labelStyle}>{t('settings.theme')}</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10, maxWidth: 820 }}>
                {THEMES.map(([th, label, sw]) => (
                  <button key={th} onClick={() => setTheme(th)}
                    style={{
                      padding: 0, borderRadius: 8, overflow: 'hidden', cursor: 'pointer', textAlign: 'left',
                      border: `2px solid ${theme === th ? 'var(--accent)' : 'var(--border-mid)'}`, background: 'var(--bg-secondary)'
                    }}>
                    {/* a small picture of the look: background, panel, accent */}
                    <div style={{ height: 54, background: sw[0], display: 'flex', alignItems: 'flex-end', gap: 4, padding: 6 }}>
                      <div style={{ flex: 1, height: 26, background: sw[1], border: `1px solid ${sw[3]}` }} />
                      <div style={{ width: 22, height: 22, borderRadius: 11, background: sw[2] }} />
                    </div>
                    <div style={{ padding: '6px 10px', fontSize: 12, color: theme === th ? 'var(--accent-light)' : 'var(--text-secondary)', fontWeight: theme === th ? 700 : 500 }}>{label}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'updates' && <UpdatesTab />}

        {tab === 'help' && <HelpTab />}
        {tab === 'plugins' && <PluginsTab />}
        {tab === 'about' && <AboutTab />}
        {tab === 'engines' && <EnginesTab />}
        {tab === 'hardware' && <HardwareTab />}
        {tab === 'models' && <ModelsTab />}
        {tab === 'shortcuts' && <ShortcutsTab />}
        {tab === 'midi' && <MidiTab />}
        {tab === 'mcp' && <McpTab />}
      </div>
    </div>
  )
}

const sectionStyle: React.CSSProperties = { fontSize: 16, fontWeight: 700, color: 'var(--text-primary)', borderBottom: '1px solid var(--border)', paddingBottom: 10 }
const labelStyle: React.CSSProperties = { display: 'block', fontSize: 11, color: 'var(--text-muted)', marginBottom: 6, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }
const inputStyle: React.CSSProperties = { width: '100%', maxWidth: 400, background: 'var(--bg-secondary)', border: '1px solid var(--border)', color: 'var(--text-primary)', borderRadius: 6, padding: '8px 10px', fontSize: 13 }
const smallBtnStyle: React.CSSProperties = { padding: '6px 12px', background: 'var(--bg-secondary)', border: '1px solid var(--border)', color: 'var(--text-secondary)', borderRadius: 5, cursor: 'pointer', fontSize: 11 }

// About: what the project is, where it lives, and a friendly ask for a GitHub star
const HELP_PAGES: Array<[string, string, string]> = [
  ['Studio', 'Studio', 'Tracks, clips, automation, effects, recording'],
  ['Piano-Roll', 'Piano Roll', 'Drawing, moving and quantizing notes, MIDI recording'],
  ['Create-Music', 'Create Music', 'Songs, loops and remixes with AI, all parameters'],
  ['Settings', 'Settings', 'Every tab explained'],
  ['Installation-and-Setup', 'Installation and Setup', 'Install, AI engines, uninstall, where files are stored'],
  ['Keyboard-Shortcuts', 'Keyboard Shortcuts', 'Ableton and Cubase layout'],
  ['Feedback-and-Troubleshooting', 'Feedback and Troubleshooting', 'Report a problem, common questions']
]

function HelpTab(): React.ReactElement {
  const open = (page: 'wiki' | `wiki/${string}`): void => { void window.api.shell.openProject(page) }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 640 }}>
      <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--text-primary)' }}>{tr('Help')}</div>
      <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
        {tr('The manual is the project wiki on GitHub: every menu of the app with all its options, each described in detail. It opens in your web browser.')}
      </div>
      <div><button className="btn btn-primary" onClick={() => open('wiki')}>{tr('Open the Help (wiki)')}</button></div>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)' }}>{tr('Go straight to a page')}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {HELP_PAGES.map(([page, name, what]) => (
          <button key={page} className="btn btn-ghost" style={{ textAlign: 'left', display: 'flex', gap: 10 }} onClick={() => open(`wiki/${page}`)}>
            <b>{tr(name)}</b><span style={{ color: 'var(--text-muted)' }}>{tr(what)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function AboutTab(): React.ReactElement {
  const link = (page: 'home' | 'releases' | 'issues', text: string): React.ReactElement => (
    <button className="btn btn-ghost" onClick={() => void window.api.shell.openProject(page)}>{text}</button>
  )

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 560 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <img src={logo} alt="" width={72} height={72} />
        <div>
          <div style={{ fontSize: 22, fontWeight: 750 }}>The Progression</div>
          <div style={{ color: 'var(--text-secondary)' }}>{tr('Version')} {__APP_VERSION__} · GPL-3.0</div>
        </div>
      </div>
      <p>{tr('Based on AI Music Studio by pierrecinema.')}</p>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
        {tr('Optional song model:')} <a href="https://acemusic.ai" target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>ACE Music</a> (ACE Music v1 Flash, Community License).
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
        {tr('Before publishing a track, check the model licence and the rights to any lyrics, voices or samples you used.')} <a href="https://github.com/pierrecinema/ai-music-studio/wiki/Rights-on-Your-Tracks" target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>{tr('Model licences and track rights')}</a>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {link('home', tr('Project page'))}
        {link('releases', tr('All versions'))}
        {link('issues', tr('Known issues'))}
      </div>
    </div>
  )
}
