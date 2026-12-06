import type { Message, Presence, Suggestion } from './types'
import { avatarPalette } from './constants'

export const formatTime = (iso?: string) => {
  if (!iso) return ''
  const date = new Date(iso)
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export const formatMessageTime = (value?: string) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
}

export const getInitials = (title?: string) => {
  if (!title) return '?'
  const parts = title.trim().split(/\s+/)
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase()
  return (parts[0].slice(0, 1) + parts[1].slice(0, 1)).toUpperCase()
}

export const pickColor = (text?: string) => {
  if (!text) return avatarPalette[0]
  let hash = 0
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0
  }
  return avatarPalette[hash % avatarPalette.length]
}

export const statusLabel = (presence?: Presence, isTyping?: boolean, fallback = '') => {
  if (isTyping) return 'печатает...'
  if (!presence) return fallback
  if (presence.is_online) return 'онлайн'
  if (presence.status === 'RECENTLY') return 'недавно'
  if (presence.status === 'LAST_WEEK') return 'на этой неделе'
  if (presence.status === 'LAST_MONTH') return 'в этом месяце'
  if (presence.status === 'OFFLINE' && presence.last_online) return 'был(а) недавно'
  return fallback || 'офлайн'
}

export const getMessagePreview = (msg?: Message) => {
  if (!msg) return ''
  if (msg.text) return msg.text
  if (msg.emoji) return msg.emoji
  return ''
}

export const truncateText = (text: string, limit = 90) => {
  if (!text) return ''
  if (text.length <= limit) return text
  return `${text.slice(0, limit - 1)}…`
}

export const normalizeNumber = (value: unknown, fallback: number) => {
  const raw = String(value ?? '').replace(',', '.').trim()
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : fallback
}

export const normalizeInt = (value: unknown, fallback: number, min: number | null = null, max: number | null = null) => {
  const raw = String(value ?? '').replace(',', '.').trim()
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) return fallback
  let next = Math.round(parsed)
  if (min !== null) next = Math.max(min, next)
  if (max !== null) next = Math.min(max, next)
  return next
}

export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export const calcTypingDuration = (text: string) => {
  const length = (text || '').length
  if (!length) return 1200
  const speed = 8 + Math.floor(Math.random() * 5)
  return Math.min(15000, Math.max(1200, Math.floor((length / speed) * 1000)))
}

export const pickLocalRecommendation = (items: Suggestion[]) => {
  if (!Array.isArray(items) || items.length === 0) return 0
  const closingHints = ['спокойной', 'пока', 'до завтра', 'мне пора', 'спать', 'good night', 'bye', 'later']
  const softQuestions = ['как', 'что', 'why', 'what', 'where', 'когда', 'чем', 'какой']
  const scores = items.map((item) => {
    const text = (item?.text || '').trim()
    if (!text) return -1
    const len = text.length
    let score = 0
    if (len >= 40 && len <= 220) score += 2
    if (len >= 15 && len < 40) score += 1
    if (len > 260) score -= 1
    if (text.includes('?')) score += 2
    if (softQuestions.some((q) => text.toLowerCase().includes(q))) score += 1
    if (closingHints.some((c) => text.toLowerCase().includes(c))) score -= 2
    const emojiCount = (text.match(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu) || []).length
    if (emojiCount > 2) score -= 1
    return score
  })
  let bestIndex = 0
  let bestScore = scores[0]
  scores.forEach((score, idx) => {
    if (score > bestScore) {
      bestScore = score
      bestIndex = idx
    }
  })
  return bestIndex
}

export const coerceText = (value: unknown) => {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === 'string' ? item : String(item ?? ''))).join('\n').trim()
  }
  if (value && typeof value === 'object') {
    const asRecord = value as { text?: unknown }
    if (typeof asRecord.text === 'string') return asRecord.text
  }
  return String(value ?? '')
}

export const formatTimeInZone = (tz?: string, date: Date = new Date()) => {
  if (!tz) return ''
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: tz,
    }).format(date)
  } catch {
    return ''
  }
}

export const getChatTimestamp = (value?: string | number) => {
  if (value === null || value === undefined) return 0
  if (typeof value === 'number') {
    return value < 1_000_000_000_000 ? value * 1000 : value
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (!Number.isNaN(parsed)) return parsed
    const numeric = Number(value)
    if (Number.isFinite(numeric)) {
      return numeric < 1_000_000_000_000 ? numeric * 1000 : numeric
    }
  }
  return 0
}

export const sortChatsByDate = <T extends { last_message_date?: string | number }>(list: T[]) =>
  [...list].sort((a, b) => getChatTimestamp(b.last_message_date) - getChatTimestamp(a.last_message_date))
