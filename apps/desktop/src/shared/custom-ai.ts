export interface ChatInput {
  model: string
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
  systemContext: string
  musicEngine?: string
  tools?: boolean
}

export interface ChatReply {
  reply: string
  jobs: string[]
}

export type CustomAiResult<T> = { ok: true; value: T } | { ok: false; error: string }

export interface CustomAiBridge {
  settings: () => Promise<CustomAiResult<string>>
  save: (baseUrl: string, apiKey: string) => Promise<CustomAiResult<string>>
  remove: () => Promise<CustomAiResult<null>>
  models: () => Promise<CustomAiResult<string[]>>
  chat: (input: ChatInput) => Promise<CustomAiResult<ChatReply>>
}
