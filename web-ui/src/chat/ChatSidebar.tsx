import { useEffect, useState } from 'react'
import type { Account, Chat, Presence } from './types'
import { getInitials, pickColor, statusLabel, truncateText } from './utils'
import { defaultTypeFilter, typeLabels } from './constants'

interface ChatSidebarProps {
  accounts: Account[]
  selectedAccountId: string
  onSelectAccount: (id: string) => void
  onAddAccount?: () => void
  onDeleteAccount?: (id: string) => void
  typeFilter: typeof defaultTypeFilter
  setTypeFilter: (value: typeof defaultTypeFilter) => void
  showFilterMenu: boolean
  setShowFilterMenu: (value: boolean) => void
  chats: Chat[]
  selectedChatId: string
  onSelectChat: (id: string) => void
  presenceByChat: Record<string, Presence>
  typingByChat: Record<string, boolean>
  loadingChats: boolean
}

export default function ChatSidebar({
  accounts,
  selectedAccountId,
  onSelectAccount,
  onAddAccount,
  onDeleteAccount,
  typeFilter,
  setTypeFilter,
  showFilterMenu,
  setShowFilterMenu,
  chats,
  selectedChatId,
  onSelectChat,
  presenceByChat,
  typingByChat,
  loadingChats,
}: ChatSidebarProps) {
  const [brokenAvatars, setBrokenAvatars] = useState<Record<string, boolean>>({})

  useEffect(() => {
    setBrokenAvatars({})
  }, [selectedAccountId, chats.length])
  const selectedTypes = Object.values(typeFilter).filter(Boolean).length

  return (
    <div className="panel sidebar">
      <div className="accounts-bar">
        {accounts.map((acc) => (
          <div key={acc.id} className="account-item">
            <button
              className={`account-pill ${acc.id === selectedAccountId ? 'active' : ''}`}
              onClick={() => onSelectAccount(acc.id)}
            >
              {acc.name || acc.phone || acc.id}
            </button>
            {onDeleteAccount && (
              <button
                className="account-remove"
                title="Удалить аккаунт"
                onClick={(event) => {
                  event.stopPropagation()
                  onDeleteAccount(acc.id)
                }}
              >
                ×
              </button>
            )}
          </div>
        ))}
        <button className="account-add" onClick={onAddAccount}>
          + Аккаунт
        </button>
      </div>
      <input className="search-box" placeholder="Поиск по чатам" />
      <div className="filter-dropdown">
        <button className="filter-button" onClick={() => setShowFilterMenu(!showFilterMenu)}>
          Типы чатов
          <span className="filter-count">{selectedTypes}</span>
        </button>
        {showFilterMenu && (
          <div className="filter-menu">
            <div className="filter-actions">
              <button className="link-button" onClick={() => setTypeFilter({ ...defaultTypeFilter })}>
                Выбрать все
              </button>
              <button
                className="link-button"
                onClick={() =>
                  setTypeFilter({
                    private: false,
                    bot: false,
                    group: false,
                    supergroup: false,
                    channel: false,
                  })
                }
              >
                Снять все
              </button>
            </div>
            {Object.keys(typeFilter).map((key) => (
              <label key={key} className="filter-row">
                <input
                  type="checkbox"
                  checked={typeFilter[key as keyof typeof typeFilter]}
                  onChange={(event) =>
                    setTypeFilter({ ...typeFilter, [key]: event.target.checked })
                  }
                />
                {typeLabels[key]}
              </label>
            ))}
          </div>
        )}
      </div>
      <div className="chat-list">
        {loadingChats && <div className="chat-meta">Загружаю диалоги...</div>}
        {!loadingChats && chats.length === 0 && <div className="chat-meta">Нет диалогов</div>}
        {chats.map((chat) => {
          const presence = presenceByChat[chat.id] || { is_online: false }
          const isTyping = typingByChat[chat.id]
          const unread = chat.unread_count || 0
          const avatarUrl = chat.photo_id
            ? `/api/media?account_id=${encodeURIComponent(selectedAccountId)}&file_id=${encodeURIComponent(chat.photo_id)}`
            : null
          const avatarBroken = !!brokenAvatars[chat.id]
          const statusText = statusLabel(presence, isTyping, chat.type || '')
          const previewText = truncateText(chat.last_message_text || '', 64)
          const metaText = isTyping ? 'печатает...' : previewText || statusText || chat.type
          const needsReply =
            (chat.type === 'private' || chat.type === 'bot') &&
            chat.last_message_outgoing === false
          return (
            <div
              key={chat.id}
              className={`chat-item ${chat.id === selectedChatId ? 'active' : ''} ${
                presence.is_online ? 'is-online' : ''
              } ${isTyping ? 'is-typing' : ''} ${unread > 0 ? 'has-unread' : ''} ${
                needsReply ? 'needs-reply' : ''
              }`}
              onClick={() => onSelectChat(chat.id)}
            >
              <div className="chat-left">
                <div className="avatar-wrap">
                  {avatarUrl && !avatarBroken ? (
                    <img
                      className="chat-avatar"
                      src={avatarUrl}
                      alt={chat.title || chat.id}
                      onError={() =>
                        setBrokenAvatars((prev) => ({
                          ...prev,
                          [chat.id]: true,
                        }))
                      }
                    />
                  ) : (
                    <div className="chat-avatar" style={{ background: pickColor(chat.title || chat.id) }}>
                      {getInitials(chat.title || chat.id)}
                    </div>
                  )}
                  <span className={`presence-dot ${presence.is_online ? 'online' : 'offline'}`} />
                </div>
                <div className="chat-text">
                  <div className="chat-title">{chat.title || chat.id}</div>
                  <div className="chat-meta preview">{metaText}</div>
                </div>
              </div>
              {unread > 0 && <span className="badge">{unread}</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
