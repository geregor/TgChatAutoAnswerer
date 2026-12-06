export interface Account {
  id: string
  name?: string
  phone?: string
}

export interface Chat {
  id: string
  title?: string
  type?: string
  unread_count?: number
  last_message_text?: string
  last_message_date?: string
  last_message_outgoing?: boolean
  avatar_file_id?: string
  photo_id?: string
  is_online?: boolean
  status?: string | null
  last_online?: string | null
}

export interface Message {
  id: number | string
  text?: string
  date?: string
  outgoing?: boolean
  reply_to_text?: string
  reply_to_id?: number | string | null
  emoji?: string
  sender_name?: string
  media?: {
    type: string
    file_id: string
    file_name?: string
  }
  reactions?: Array<{
    emoji: string
    count: number
    chosen?: boolean
  }>
}

export interface Suggestion {
  text?: string
  type?: string
  title?: string
}

export interface Presence {
  is_online?: boolean
  status?: string | null
  last_online?: string | null
}

export interface ChatSettings {
  auto_mode: 'off' | 'suggest' | 'send'
}

export interface AiTimings {
  total_ms?: number
  history_ms?: number
  openrouter_ms?: number
  selector_ms?: number
  image_ms?: number
  image_count?: number
}

export interface OpenRouterSettings {
  api_key: string
  base_url: string
  app_url: string
  app_name: string
  default_model: string
  image_model?: string
}

export interface AiSettings {
  system_prompt: string
  tone: string
  style_notes: string
  history_limit: number
  variants: number
  model: string
  selector_model: string
  temperature: number
  include_images: boolean
  max_images: number
  persona_timezone: string
  persona_location: string
  viewer_timezone: string
  use_time_context: boolean
}
