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
}

export interface Message {
  id: number
  date?: string
  text?: string
  emoji?: string | null
  media?: { type: string; file_id: string; file_name?: string } | null
  reply_to_id?: number | null
  reply_to_text?: string | null
  outgoing?: boolean
  from?: { id?: number | null; name?: string; username?: string }
}
