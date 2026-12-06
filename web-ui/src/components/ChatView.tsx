import { useEffect, useMemo, useState } from 'react'
import { apiFetch } from '../api'
import type { Account, Chat, Message } from '../types'

interface AccountsResponse {
  accounts: Account[]
}

interface ChatsResponse {
  chats: Chat[]
}

interface HistoryResponse {
  messages: Message[]
}

const formatTime = (iso?: string) => {
  if (!iso) return ''
  const date = new Date(iso)
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export default function ChatView() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [selectedAccountId, setSelectedAccountId] = useState<string>('')
  const [chats, setChats] = useState<Chat[]>([])
  const [selectedChatId, setSelectedChatId] = useState<string>('')
  const [messages, setMessages] = useState<Message[]>([])
  const [loadingChats, setLoadingChats] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const run = async () => {
      try {
        const data = await apiFetch<AccountsResponse>('/api/accounts')
        setAccounts(data.accounts || [])
        if (!selectedAccountId && data.accounts?.length) {
          setSelectedAccountId(data.accounts[0].id)
        }
      } catch (err) {
        setError(String(err))
      }
    }
    run()
  }, [selectedAccountId])

  useEffect(() => {
    if (!selectedAccountId) {
      setChats([])
      setSelectedChatId('')
      setMessages([])
      return
    }
    const run = async () => {
      setLoadingChats(true)
      setError('')
      try {
        const data = await apiFetch<ChatsResponse>(`/api/chats?account_id=${encodeURIComponent(selectedAccountId)}`)
        setChats(data.chats || [])
      } catch (err) {
        setError(String(err))
      } finally {
        setLoadingChats(false)
      }
    }
    run()
  }, [selectedAccountId])

  useEffect(() => {
    if (!selectedAccountId || !selectedChatId) {
      setMessages([])
      return
    }
    const run = async () => {
      setLoadingHistory(true)
      setError('')
      try {
        const data = await apiFetch<HistoryResponse>(
          `/api/chats/${encodeURIComponent(selectedChatId)}/history?account_id=${encodeURIComponent(selectedAccountId)}&limit=50`
        )
        setMessages(data.messages || [])
      } catch (err) {
        setError(String(err))
      } finally {
        setLoadingHistory(false)
      }
    }
    run()
  }, [selectedAccountId, selectedChatId])

  const selectedAccount = useMemo(
    () => accounts.find((acc) => acc.id === selectedAccountId),
    [accounts, selectedAccountId]
  )

  const selectedChat = useMemo(
    () => chats.find((chat) => chat.id === selectedChatId),
    [chats, selectedChatId]
  )

  return (
    <>
      <div className="panel sidebar">
        <div className="accounts-bar">
          {accounts.map((acc) => (
            <button
              key={acc.id}
              className={`account-pill ${acc.id === selectedAccountId ? 'active' : ''}`}
              onClick={() => setSelectedAccountId(acc.id)}
            >
              {acc.name || acc.phone || acc.id}
            </button>
          ))}
        </div>
        <input className="search-box" placeholder="Поиск по чатам" />
        <div className="chat-list">
          {loadingChats && <div className="chat-meta">Загружаю диалоги...</div>}
          {!loadingChats && chats.length === 0 && <div className="chat-meta">Нет диалогов</div>}
          {chats.map((chat) => (
            <button
              key={chat.id}
              className={`chat-item ${chat.id === selectedChatId ? 'active' : ''}`}
              onClick={() => setSelectedChatId(chat.id)}
            >
              <div className="chat-title">{chat.title || chat.id}</div>
              {chat.type && <div className="chat-meta">{chat.type}</div>}
            </button>
          ))}
        </div>
      </div>

      <div className="panel chat-view">
        <div className="chat-header">
          <div>
            <strong>{selectedChat?.title || 'Чат'}</strong>
            {selectedAccount && (
              <div className="chat-meta">{selectedAccount.name || selectedAccount.phone || selectedAccount.id}</div>
            )}
          </div>
        </div>
        <div className="chat-body">
          {loadingHistory && <div className="chat-meta">Загружаю историю...</div>}
          {!loadingHistory && messages.length === 0 && <div className="chat-meta">Нет сообщений</div>}
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`message ${msg.outgoing ? 'outgoing' : 'incoming'}`}
            >
              {msg.reply_to_text && <div className="message-quote">{msg.reply_to_text}</div>}
              {msg.emoji && <div className="message-emoji">{msg.emoji}</div>}
              {msg.text && <div>{msg.text}</div>}
              <div className="message-time">{formatTime(msg.date)}</div>
            </div>
          ))}
        </div>
        {error && <div className="chat-meta">{error}</div>}
      </div>
    </>
  )
}
