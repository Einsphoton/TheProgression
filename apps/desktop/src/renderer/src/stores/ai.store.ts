import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { AIProvider, AIMessage } from '../types'

export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-5'
export const DEFAULT_OPENAI_MODEL = 'gpt-4o'
export const DEFAULT_GROK_MODEL = 'grok-4.1-fast'
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash'
// models Google has switched off: a stored one is replaced by the default
const OLD_GEMINI = /^gemini-(1(\.\d)?|2(\.\d)?|3(\.0)?)(-|$)/
export const DEFAULT_OLLAMA_MODEL = 'llama3.2'
export const DEFAULT_LOCAL_URL = 'http://127.0.0.1:1234/v1'    // LM Studio's server; KoboldCpp 5001, llama.cpp 8080
export const DEFAULT_LOCAL_MODEL = 'local-model'

interface AIState {
  provider: AIProvider
  claudeApiKey: string
  openaiApiKey: string
  grokApiKey: string
  geminiApiKey: string
  model: string
  claudeModel: string
  openaiModel: string
  grokModel: string
  geminiModel: string
  ollamaModel: string
  localModel: string
  customModel: string
  localUrl: string               // an OpenAI-compatible server on this PC (LM Studio, KoboldCpp, llama.cpp)
  messages: AIMessage[]
  isThinking: boolean

  setProvider: (p: AIProvider) => void
  setClaudeApiKey: (key: string) => void
  setOpenaiApiKey: (key: string) => void
  setGrokApiKey: (key: string) => void
  setGeminiApiKey: (key: string) => void
  setLocalUrl: (url: string) => void
  setModel: (m: string) => void
  setCustomModel: (m: string) => void
  addMessage: (msg: Omit<AIMessage, 'timestamp'>) => void
  clearMessages: () => void
  setThinking: (v: boolean) => void
}

const MODEL_FIELD = {
  claude: 'claudeModel', openai: 'openaiModel', grok: 'grokModel', gemini: 'geminiModel', ollama: 'ollamaModel', local: 'localModel', custom: 'customModel'
} as const satisfies Record<AIProvider, keyof AIState>

/** The key for the chosen provider. Ollama runs on this PC and needs none. */
export function apiKeyFor(s: Pick<AIState, 'provider' | 'claudeApiKey' | 'openaiApiKey' | 'grokApiKey' | 'geminiApiKey'>): string {
  return s.provider === 'claude' ? s.claudeApiKey : s.provider === 'openai' ? s.openaiApiKey : s.provider === 'grok' ? s.grokApiKey
    : s.provider === 'gemini' ? s.geminiApiKey : s.provider === 'custom' ? '' : 'local'
}

export const PROVIDER_LABEL: Record<AIProvider, string> = {
  claude: 'Claude', openai: 'GPT', grok: 'Grok', gemini: 'Gemini', ollama: 'Ollama (local)', local: 'Local server', custom: 'Custom provider'
}

export const useAIStore = create<AIState>()(
  persist(
    (set) => ({
      provider: 'claude',
      claudeApiKey: '',
      openaiApiKey: '',
      grokApiKey: '',
      geminiApiKey: '',
      model: DEFAULT_CLAUDE_MODEL,
      claudeModel: DEFAULT_CLAUDE_MODEL,
      openaiModel: DEFAULT_OPENAI_MODEL,
      grokModel: DEFAULT_GROK_MODEL,
      geminiModel: DEFAULT_GEMINI_MODEL,
      ollamaModel: DEFAULT_OLLAMA_MODEL,
      localModel: DEFAULT_LOCAL_MODEL,
      customModel: '',
      localUrl: DEFAULT_LOCAL_URL,
      messages: [],
      isThinking: false,

      // `model` is the active model; each provider remembers its own choice
      setProvider: (provider) => set((s) => ({ provider, model: s[MODEL_FIELD[provider]] })),
      setClaudeApiKey: (claudeApiKey) => set({ claudeApiKey }),
      setOpenaiApiKey: (openaiApiKey) => set({ openaiApiKey }),
      setGrokApiKey: (grokApiKey) => set({ grokApiKey }),
      setGeminiApiKey: (geminiApiKey) => set({ geminiApiKey }),
      setLocalUrl: (localUrl) => set({ localUrl }),
      setModel: (model) => set((s) => ({ model, [MODEL_FIELD[s.provider]]: model })),
      setCustomModel: (customModel) => set((s) => s.provider === 'custom' ? { model: customModel, customModel } : { customModel }),
      addMessage: (msg) =>
        set((s) => ({
          messages: [...s.messages, { ...msg, timestamp: Date.now() }]
        })),
      clearMessages: () => set({ messages: [] }),
      setThinking: (isThinking) => set({ isThinking })
    }),
    {
      name: 'ams-ai',
      version: 4,
      migrate: (persisted: unknown, version: number) => {
        const p = (persisted ?? {}) as Partial<AIState>
        if (version < 2) {
          // v1 stored a single shared model: keep the user's choice for the active provider
          p.claudeModel = p.provider === 'openai' ? DEFAULT_CLAUDE_MODEL : (p.model ?? DEFAULT_CLAUDE_MODEL)
          p.openaiModel = p.provider === 'openai' ? (p.model ?? DEFAULT_OPENAI_MODEL) : DEFAULT_OPENAI_MODEL
        }
        const out = { grokApiKey: '', grokModel: DEFAULT_GROK_MODEL, ollamaModel: DEFAULT_OLLAMA_MODEL, ...p } as AIState
        if (!out.geminiModel || OLD_GEMINI.test(out.geminiModel)) out.geminiModel = DEFAULT_GEMINI_MODEL
        if (out.provider === 'gemini' && OLD_GEMINI.test(out.model ?? '')) out.model = DEFAULT_GEMINI_MODEL
        return out
      },
      partialize: (s) => ({
        provider: s.provider,
        claudeApiKey: s.claudeApiKey,
        openaiApiKey: s.openaiApiKey,
        grokApiKey: s.grokApiKey,
        model: s.model,
        claudeModel: s.claudeModel,
        openaiModel: s.openaiModel,
        grokModel: s.grokModel,
        ollamaModel: s.ollamaModel,
        geminiApiKey: s.geminiApiKey,           // these were not saved before 0.20.1: lost on restart
        geminiModel: s.geminiModel,
        localUrl: s.localUrl,
        localModel: s.localModel,
        customModel: s.customModel
      })
    }
  )
)
