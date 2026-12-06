import { apiFetch, apiFetchForm } from '../api'
import type {
  Account,
  Chat,
  Message,
  ChatSettings,
  AiTimings,
  Suggestion,
  OpenRouterSettings,
  AiSettings,
} from './types'

export interface AccountsResponse {
  accounts: Account[]
}

export interface ChatsResponse {
  chats: Chat[]
}

export interface HistoryResponse {
  messages: Message[]
}

export interface ChatSettingsResponse {
  settings: ChatSettings
}

export interface ReplyResponse {
  variants?: Suggestion[]
  recommended_index?: number
  selector_model_used?: string
  timings?: AiTimings
}

export interface AutoDecideResponse {
  action?: 'reply' | 'skip'
}

export const fetchAccounts = () => apiFetch<AccountsResponse>('/api/accounts')

export const deleteAccount = (accountId: string) =>
  apiFetch(`/api/accounts/${encodeURIComponent(accountId)}`, { method: 'DELETE' })

export const fetchChats = (accountId: string) =>
  apiFetch<ChatsResponse>(`/api/chats?account_id=${encodeURIComponent(accountId)}`)

export const fetchHistory = (accountId: string, chatId: string, limit = 50, signal?: AbortSignal) =>
  apiFetch<HistoryResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/history?account_id=${encodeURIComponent(accountId)}&limit=${limit}`,
    signal ? { signal } : undefined
  )

export const fetchChatSettings = (accountId: string, chatId: string) =>
  apiFetch<ChatSettingsResponse>(
    `/api/accounts/${encodeURIComponent(accountId)}/chat_settings/${encodeURIComponent(chatId)}`
  )

export const updateChatSettings = (accountId: string, chatId: string, settings: ChatSettings) =>
  apiFetch<ChatSettingsResponse>(
    `/api/accounts/${encodeURIComponent(accountId)}/chat_settings/${encodeURIComponent(chatId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(settings),
    }
  )

export const sendTyping = (accountId: string, chatId: string, typing: boolean) =>
  apiFetch(`/api/chats/${encodeURIComponent(chatId)}/typing?account_id=${encodeURIComponent(accountId)}`, {
    method: 'POST',
    body: JSON.stringify({ typing }),
  })

export const sendRead = (accountId: string, chatId: string) =>
  apiFetch(`/api/chats/${encodeURIComponent(chatId)}/read?account_id=${encodeURIComponent(accountId)}`, {
    method: 'POST',
    body: JSON.stringify({}),
  })

export const sendReaction = (
  accountId: string,
  chatId: string,
  messageId: number | string,
  emoji: string | null,
  remove = false
) =>
  apiFetch(`/api/chats/${encodeURIComponent(chatId)}/react?account_id=${encodeURIComponent(accountId)}`, {
    method: 'POST',
    body: JSON.stringify({
      message_id: messageId,
      emoji,
      remove,
    }),
  })

export interface SendMessagePayload {
  text?: string
  files?: File[]
  media_mode?: 'document' | 'photo'
  reply_to_id?: number
}

export const sendMessage = (accountId: string, chatId: string, payload: SendMessagePayload) => {
  const formData = new FormData()
  if (payload.text) {
    formData.append('text', payload.text)
  }
  if (payload.media_mode) {
    formData.append('media_mode', payload.media_mode)
  }
  if (payload.reply_to_id) {
    formData.append('reply_to_id', String(payload.reply_to_id))
  }
  if (payload.files?.length) {
    payload.files.forEach((file) => {
      formData.append('files', file, file.name)
    })
  }
  return apiFetchForm<{ status: string; message_id?: number }>(
    `/api/chats/${encodeURIComponent(chatId)}/send?account_id=${encodeURIComponent(accountId)}`,
    {
      method: 'POST',
      body: formData,
    }
  )
}

export const autoDecide = (accountId: string, chatId: string, autoMode: string) =>
  apiFetch<AutoDecideResponse>('/api/ai/auto_decide', {
    method: 'POST',
    body: JSON.stringify({
      account_id: accountId,
      chat_id: chatId,
      auto_mode: autoMode,
    }),
  })

export const aiReply = (payload: {
  accountId: string
  chatId: string
  autoMode?: string
  selectBest?: boolean
}) =>
  apiFetch<ReplyResponse>('/api/ai/reply', {
    method: 'POST',
    body: JSON.stringify({
      account_id: payload.accountId,
      chat_id: payload.chatId,
      auto_mode: payload.autoMode,
      select_best: payload.selectBest,
    }),
  })

export const aiGenerate = (payload: {
  accountId: string
  chatId: string
  draft: string
  autoMode?: string
  selectBest?: boolean
}) =>
  apiFetch<ReplyResponse>('/api/ai/generate', {
    method: 'POST',
    body: JSON.stringify({
      account_id: payload.accountId,
      chat_id: payload.chatId,
      draft: payload.draft,
      auto_mode: payload.autoMode,
      select_best: payload.selectBest,
    }),
  })

export const fetchOpenRouterSettings = async () => {
  const data = await apiFetch<{ settings?: OpenRouterSettings } & OpenRouterSettings>('/api/openrouter/settings')
  return data.settings || (data as OpenRouterSettings)
}

export const saveOpenRouterSettings = async (settings: OpenRouterSettings) => {
  const data = await apiFetch<{ settings?: OpenRouterSettings } & OpenRouterSettings>('/api/openrouter/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  })
  return data.settings || (data as OpenRouterSettings)
}

export const fetchAiSettings = (accountId: string) =>
  apiFetch<{ ai_settings: AiSettings }>(`/api/accounts/${encodeURIComponent(accountId)}/ai_settings`)

export const saveAiSettings = (accountId: string, settings: AiSettings) =>
  apiFetch<{ status: string; ai_settings: AiSettings }>(`/api/accounts/${encodeURIComponent(accountId)}/ai_settings`, {
    method: 'PUT',
    body: JSON.stringify(settings),
  })

export const translateText = (payload: { text: string; source: string; target: string }) =>
  apiFetch<{ text: string }>('/api/translate', {
    method: 'POST',
    body: JSON.stringify({
      text: payload.text,
      source_lang: payload.source,
      target_lang: payload.target,
    }),
  })
