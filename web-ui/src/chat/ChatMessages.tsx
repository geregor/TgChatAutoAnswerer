import { useEffect, useMemo, useRef, useState } from 'react'
import type { Message } from './types'
import { formatTime } from './utils'

interface ChatMessagesProps {
  messages: Message[]
  loading: boolean
  typing: boolean
  onReply?: (message: Message) => void
  onTranslate?: (message: Message) => void
  onForward?: (message: Message) => void
  onReact?: (message: Message, emoji: string | null, remove?: boolean) => void
  translations?: Record<string, string>
  translateLoading?: Record<string, boolean>
  selectedChatId?: string
  accountId?: string
}

export default function ChatMessages({
  messages,
  loading,
  typing,
  onReply,
  onTranslate,
  onForward,
  onReact,
  translations,
  translateLoading,
  selectedChatId,
  accountId,
}: ChatMessagesProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const forceScrollRef = useRef(false)
  const [reactionTarget, setReactionTarget] = useState<string | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; messageId: string } | null>(null)
  const [mediaErrors, setMediaErrors] = useState<Record<string, boolean>>({})
  const menuRef = useRef<HTMLDivElement | null>(null)

  const replyLookup = useMemo(() => {
    const map = new Map<string, Message>()
    messages.forEach((msg) => {
      map.set(String(msg.id), msg)
    })
    return map
  }, [messages])

  const getPreviewFromMessage = (msg: Message) => {
    if (msg.text) return msg.text
    if (msg.emoji) return msg.emoji
    if (msg.media?.type === 'photo') return '📷 Фото'
    if (msg.media?.type === 'video') return '🎥 Видео'
    if (msg.media?.type === 'animation') return '🎞️ GIF'
    if (msg.media?.type === 'sticker') return '🙂 Стикер'
    if (msg.media?.type === 'document') return msg.media.file_name || '📎 Файл'
    return ''
  }

  const getReplyText = (msg: Message) => {
    if (msg.reply_to_text) return msg.reply_to_text
    const replyId = msg.reply_to_id
    if (replyId === undefined || replyId === null) return ''
    const replyMsg = replyLookup.get(String(replyId))
    if (!replyMsg) return ''
    return getPreviewFromMessage(replyMsg)
  }

  const reactionEmojis = ['👍', '❤️', '🔥', '😂', '😍', '😢', '👏', '🙏', '😮', '🤔']

  const getDayKey = (date?: string) => {
    if (!date) return ''
    const parsed = new Date(date)
    if (Number.isNaN(parsed.getTime())) return ''
    return `${parsed.getFullYear()}-${parsed.getMonth()}-${parsed.getDate()}`
  }

  const formatDayLabel = (date?: string) => {
    if (!date) return ''
    const parsed = new Date(date)
    if (Number.isNaN(parsed.getTime())) return ''
    const now = new Date()
    const sameYear = parsed.getFullYear() === now.getFullYear()
    return new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: sameYear ? undefined : 'numeric',
    }).format(parsed)
  }

  const buildMediaUrl = (fileId?: string, messageId?: number | string) => {
    if (!fileId || !accountId) return ''
    const query = [
      `account_id=${encodeURIComponent(accountId)}`,
      `file_id=${encodeURIComponent(fileId)}`,
    ]
    if (selectedChatId) {
      query.push(`chat_id=${encodeURIComponent(selectedChatId)}`)
    }
    if (messageId !== undefined && messageId !== null) {
      query.push(`message_id=${encodeURIComponent(String(messageId))}`)
    }
    return `/api/media?${query.join("&")}`
  }

  const markMediaError = (fileId: string) => {
    setMediaErrors((prev) => ({ ...prev, [fileId]: true }))
  }

  const clearMediaError = (fileId: string) => {
    setMediaErrors((prev) => {
      if (!prev[fileId]) return prev
      const next = { ...prev }
      delete next[fileId]
      return next
    })
  }

  const renderMedia = (msg: Message) => {
    if (!msg.media) return null
    const url = buildMediaUrl(msg.media.file_id, msg.id)
    if (!url) return null
    const fileId = msg.media.file_id
    if (fileId && mediaErrors[fileId]) {
      return (
        <div className="message-media-placeholder">
          <div className="chat-meta">медиа недоступно, ждём лимит</div>
          <button className="link-button" onClick={() => clearMediaError(fileId)}>
            Повторить
          </button>
        </div>
      )
    }
    const mediaType = msg.media.type
    if (mediaType === 'photo' || mediaType === 'sticker' || mediaType === 'animation') {
      return (
        <img
          className="message-photo"
          src={url}
          alt={msg.media.file_name || mediaType}
          loading="lazy"
          onError={() => fileId && markMediaError(fileId)}
        />
      )
    }
    if (mediaType === 'video') {
      return (
        <video
          className="message-video"
          src={url}
          controls
          preload="metadata"
          onError={() => fileId && markMediaError(fileId)}
        >
          Your browser does not support the video tag.
        </video>
      )
    }
    if (mediaType === 'document') {
      return (
        <a className="message-file" href={url} target="_blank" rel="noreferrer">
          {msg.media.file_name || 'Скачать файл'}
        </a>
      )
    }
    return null
  }

  const scrollToBottom = () => {
    if (bottomRef.current) {
      bottomRef.current.scrollIntoView({ block: 'end' })
      return
    }
    const container = containerRef.current
    if (!container) return
    container.scrollTop = container.scrollHeight
  }

  const shouldAutoScroll = () => {
    if (forceScrollRef.current) return true
    const container = containerRef.current
    if (!container) return false
    const distance = container.scrollHeight - container.scrollTop - container.clientHeight
    return distance < 140
  }

  useEffect(() => {
    if (selectedChatId) {
      forceScrollRef.current = true
    }
  }, [selectedChatId])

  useEffect(() => {
    if (loading) return
    if (!shouldAutoScroll()) return
    requestAnimationFrame(() => {
      scrollToBottom()
      forceScrollRef.current = false
    })
  }, [loading, messages.length])

  useEffect(() => {
    if (!contextMenu) return
    const handleClick = (event: MouseEvent) => {
      if (menuRef.current && menuRef.current.contains(event.target as Node)) return
      setContextMenu(null)
    }
    const handleScroll = () => setContextMenu(null)
    window.addEventListener('click', handleClick)
    window.addEventListener('scroll', handleScroll, true)
    return () => {
      window.removeEventListener('click', handleClick)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [contextMenu])

  useEffect(() => {
    setMediaErrors({})
  }, [selectedChatId])

  return (
    <div className="chat-body" ref={containerRef}>
      {loading && <div className="chat-meta">Загружаю историю...</div>}
      {!loading && messages.length === 0 && <div className="chat-meta">Нет сообщений</div>}
      {messages.map((msg, index) => {
        const currentKey = getDayKey(msg.date)
        const prevKey = index > 0 ? getDayKey(messages[index - 1]?.date) : ''
        const showDay = currentKey && currentKey !== prevKey
        const reactionKey = String(msg.id)
        const isReactionOpen = reactionTarget === reactionKey
        const isContextTarget = contextMenu?.messageId === reactionKey
        return (
          <div key={msg.id} className="message-group">
            {showDay && <div className="date-separator">{formatDayLabel(msg.date)}</div>}
            <div className={`message-row ${msg.outgoing ? 'outgoing' : 'incoming'}`}>
              <div
                className={`message ${msg.outgoing ? 'outgoing' : 'incoming'}`}
                onContextMenu={(event) => {
                  event.preventDefault()
                  setContextMenu({ x: event.clientX, y: event.clientY, messageId: reactionKey })
                }}
              >
                <div className="message-actions">
                  <button className="link-button" onClick={() => onTranslate?.(msg)}>
                    Перевести
                  </button>
                  <button className="link-button" onClick={() => onReply?.(msg)}>
                    Ответить
                  </button>
                  <button
                    className="link-button emoji-action"
                    onClick={() =>
                      setReactionTarget((prev) => (prev === reactionKey ? null : reactionKey))
                    }
                  >
                    😀
                  </button>
                  <button className="link-button" onClick={() => onForward?.(msg)}>
                    Переслать
                  </button>
                  {msg.outgoing && (
                    <>
                      <button className="link-button">Изменить</button>
                      <button className="link-button danger">Удалить</button>
                    </>
                  )}
                </div>
                {getReplyText(msg) && <div className="reply-preview">{getReplyText(msg)}</div>}
                {msg.emoji && (msg.media?.type === 'sticker' || (!msg.text && !msg.media)) && (
                  <div className="message-emoji">{msg.emoji}</div>
                )}
                {isReactionOpen && (
                  <div className="reaction-picker">
                    {reactionEmojis.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        className="reaction-item"
                        onClick={() => {
                          onReact?.(msg, emoji, false)
                          setReactionTarget(null)
                        }}
                      >
                        {emoji}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="reaction-item danger"
                      onClick={() => {
                        onReact?.(msg, null, true)
                        setReactionTarget(null)
                      }}
                    >
                      ✖
                    </button>
                  </div>
                )}
                {renderMedia(msg)}
                {msg.text && <div>{msg.text}</div>}
                {msg.reactions && msg.reactions.length > 0 && (
                  <div className="reaction-row">
                    {msg.reactions.map((reaction) => (
                      <span
                        key={`${reaction.emoji}-${reaction.count}`}
                        className={`reaction-chip ${reaction.chosen ? 'chosen' : ''}`}
                      >
                        {reaction.emoji} {reaction.count}
                      </span>
                    ))}
                  </div>
                )}
                {selectedChatId && translateLoading?.[`${selectedChatId}:${msg.id}`] && (
                  <div className="message-translate-loading">
                    <span className="spinner" />
                    Перевожу...
                  </div>
                )}
                {selectedChatId && translations?.[`${selectedChatId}:${msg.id}`] && (
                  <div className="message-translation">{translations[`${selectedChatId}:${msg.id}`]}</div>
                )}
                <div className="message-time">{formatTime(msg.date)}</div>
              </div>
              {isContextTarget && contextMenu && (
                <div
                  ref={menuRef}
                  className="message-context-menu"
                  style={{ left: contextMenu.x, top: contextMenu.y }}
                >
                  <button
                    type="button"
                    className="message-context-item"
                    onClick={() => {
                      setContextMenu(null)
                      setReactionTarget(reactionKey)
                    }}
                  >
                    Реагировать
                  </button>
                  <button
                    type="button"
                    className="message-context-item"
                    onClick={() => {
                      setContextMenu(null)
                      onReply?.(msg)
                    }}
                  >
                    Ответить
                  </button>
                  <button
                    type="button"
                    className="message-context-item"
                    onClick={() => {
                      setContextMenu(null)
                      onTranslate?.(msg)
                    }}
                  >
                    Перевести
                  </button>
                  <button
                    type="button"
                    className="message-context-item"
                    onClick={() => {
                      setContextMenu(null)
                      onForward?.(msg)
                    }}
                  >
                    Переслать
                  </button>
                </div>
              )}
            </div>
          </div>
        )
      })}
      {typing && <div className="chat-meta">печатает…</div>}
      <div ref={bottomRef} />
    </div>
  )
}
