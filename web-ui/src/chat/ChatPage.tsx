import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { API_BASE } from '../api'
import ChatSidebar from './ChatSidebar'
import ChatMessages from './ChatMessages'
import ChatSuggestions from './ChatSuggestions'
import { createGuestState } from './mock'
import { useChatWebSocket } from './hooks/useChatWebSocket'
import { useTypingHeartbeat } from './hooks/useTypingHeartbeat'
import { deleteCachedMessagesForAccount, loadCachedMessages, saveCachedMessages } from './indexedDb'
import {
  aiReply,
  aiGenerate,
  autoDecide,
  deleteAccount,
  fetchAccounts,
  fetchAiSettings,
  fetchChatSettings,
  fetchChats,
  fetchHistory,
  fetchOpenRouterSettings,
  saveAiSettings,
  saveOpenRouterSettings,
  sendReaction,
  sendMessage,
  sendRead,
  translateText,
  updateChatSettings,
} from './api'
import type { Account, AiSettings, Chat, ChatSettings, Message, OpenRouterSettings, Presence, Suggestion } from './types'
import { defaultTypeFilter, emptyAiSettings } from './constants'
import {
  calcTypingDuration,
  coerceText,
  formatTimeInZone,
  getMessagePreview,
  normalizeInt,
  normalizeNumber,
  pickLocalRecommendation,
  sortChatsByDate,
  wait,
} from './utils'

export default function ChatPage({ isGuest = false }: { isGuest?: boolean }) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [selectedAccountId, setSelectedAccountId] = useState('')
  const [chats, setChats] = useState<Chat[]>([])
  const [selectedChatId, setSelectedChatId] = useState('')
  const [messagesByChat, setMessagesByChat] = useState<Record<string, Record<string, Message[]>>>({})
  const [messages, setMessages] = useState<Message[]>([])
  const [typingByChat, setTypingByChat] = useState<Record<string, boolean>>({})
  const [presenceByChat, setPresenceByChat] = useState<Record<string, Presence>>({})
  const [suggestionsByChat, setSuggestionsByChat] = useState<Record<string, Suggestion[]>>({})
  const [recommendedByChat, setRecommendedByChat] = useState<Record<string, number>>({})
  const [selectorModelByChat, setSelectorModelByChat] = useState<Record<string, string>>({})
  const [chatSettingsByChat, setChatSettingsByChat] = useState<Record<string, ChatSettings>>({})
  const [showFilterMenu, setShowFilterMenu] = useState(false)
  const [typeFilter, setTypeFilter] = useState(() => {
    try {
      const savedFilter = window.localStorage.getItem('tgchat.chatTypeFilter')
      if (savedFilter) {
        const parsed = JSON.parse(savedFilter)
        if (parsed && typeof parsed === 'object') {
          return { ...defaultTypeFilter, ...parsed }
        }
      }
    } catch {
      // ignore invalid storage
    }
    return { ...defaultTypeFilter }
  })
  const [orSettings, setOrSettings] = useState<OpenRouterSettings>({
    api_key: '',
    base_url: 'https://openrouter.ai/api/v1',
    app_url: '',
    app_name: 'TgChatAutoAnswerer',
    default_model: '',
    image_model: '',
  })
  const [orBusy, setOrBusy] = useState(false)
  const [orSaved, setOrSaved] = useState(false)
  const [showOrSettings, setShowOrSettings] = useState(true)
  const [aiSettings, setAiSettings] = useState<AiSettings>({ ...emptyAiSettings })
  const [aiBusy, setAiBusy] = useState(false)
  const [aiSaved, setAiSaved] = useState(false)
  const [aiSaveError, setAiSaveError] = useState('')
  const [overrideModel, setOverrideModel] = useState(false)
  const [draft, setDraft] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [sendError, setSendError] = useState('')
  const [aiPhaseByChat, setAiPhaseByChat] = useState<Record<string, string>>({})
  const [aiProgressByChat, setAiProgressByChat] = useState<Record<string, { history: boolean; generation: boolean }>>({})
  const [aiTimingsByChat, setAiTimingsByChat] = useState<Record<string, { history_ms?: number; openrouter_ms?: number; selector_ms?: number; total_ms?: number }>>({})
  const [loadingChats, setLoadingChats] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [suggestionsCollapsed, setSuggestionsCollapsed] = useState(false)
  const [mediaMode, setMediaMode] = useState<'document' | 'photo'>('document')
  const [attachments, setAttachments] = useState<File[]>([])
  const [translateError, setTranslateError] = useState('')
  const [messageTranslations, setMessageTranslations] = useState<Record<string, string>>({})
  const [suggestionTranslations, setSuggestionTranslations] = useState<Record<string, string>>({})
  const [messageTranslateLoading, setMessageTranslateLoading] = useState<Record<string, boolean>>({})
  const [suggestionTranslateLoading, setSuggestionTranslateLoading] = useState<Record<string, boolean>>({})
  const [timeTick, setTimeTick] = useState(Date.now())
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [authToast, setAuthToast] = useState('')

  const guestMode = !!isGuest

  const selectedChatRef = useRef(selectedChatId)
  const selectedAccountRef = useRef(selectedAccountId)
  const messagesByChatRef = useRef(messagesByChat)
  const chatSettingsRef = useRef(chatSettingsByChat)
  const autoReplyInFlightRef = useRef<Record<string, boolean>>({})
  const typingTimeoutsRef = useRef<Record<string, number>>({})
  const draftTypingStopRef = useRef<null | (() => Promise<void>)>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const draftInputRef = useRef<HTMLTextAreaElement | null>(null)
  const lastReadRef = useRef<Record<string, number>>({})
  const suggestionsCountRef = useRef<Record<string, number>>({})
  const emojiPanelRef = useRef<HTMLDivElement | null>(null)
  const emojiButtonRef = useRef<HTMLButtonElement | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const historyRequestRef = useRef(0)
  const historyAbortRef = useRef<Record<string, AbortController>>({})

  const guestState = useMemo(() => createGuestState(), [])

  const { startTyping } = useTypingHeartbeat()

  const debugUrl = useMemo(() => {
    if (API_BASE) {
      try {
        return new URL('/debug', API_BASE).toString()
      } catch {
        return '/debug'
      }
    }
    if (typeof window !== 'undefined') {
      const { protocol, hostname, port, origin } = window.location
      if (port && port !== '8000') {
        return `${protocol}//${hostname}:8000/debug`
      }
      return `${origin}/debug`
    }
    return '/debug'
  }, [])

  useEffect(() => {
    selectedChatRef.current = selectedChatId
  }, [selectedChatId])

  useEffect(() => {
    selectedAccountRef.current = selectedAccountId
  }, [selectedAccountId])

  useEffect(() => {
    const id = window.setInterval(() => setTimeTick(Date.now()), 60000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    if (!emojiOpen) return
    const handleClick = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (emojiPanelRef.current?.contains(target)) return
      if (emojiButtonRef.current?.contains(target)) return
      setEmojiOpen(false)
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setEmojiOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKey)
    }
  }, [emojiOpen])

  const showAuthToast = useCallback((message = 'Авторизуйтесь для полного доступа.') => {
    setAuthToast(message)
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current)
    }
    toastTimerRef.current = window.setTimeout(() => {
      setAuthToast('')
      toastTimerRef.current = null
    }, 2400)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem('tgchat.chatTypeFilter', JSON.stringify(typeFilter))
  }, [typeFilter])

  useEffect(() => {
    messagesByChatRef.current = messagesByChat
  }, [messagesByChat])

  useEffect(() => {
    chatSettingsRef.current = chatSettingsByChat
  }, [chatSettingsByChat])

  useEffect(() => {
    if (!guestMode) return
    const accountId = guestState.accounts[0]?.id || 'guest'
    const firstChatId = guestState.chats[0]?.id || ''
    setAccounts(guestState.accounts)
    setSelectedAccountId(accountId)
    setChats(guestState.chats)
    setSelectedChatId((prev) => prev || firstChatId)
    setMessagesByChat(guestState.messagesByChat)
    setPresenceByChat(guestState.presenceByChat)
    setChatSettingsByChat(guestState.chatSettingsByChat)
    setSuggestionsByChat(guestState.suggestionsByChat)
    setAiSettings(guestState.aiSettings)
    setOrSettings(guestState.orSettings)
    setShowOrSettings(false)
    setLoadingChats(false)
    setMessages(guestState.messagesByChat[accountId]?.[firstChatId] || [])
  }, [guestMode, guestState])

  useEffect(() => {
    if (guestMode) return
    if (selectedAccountId !== guestState.accounts[0]?.id) return
    setAccounts([])
    setChats([])
    setSelectedAccountId('')
    setSelectedChatId('')
    setMessages([])
    setMessagesByChat({})
    setPresenceByChat({})
    setChatSettingsByChat({})
    setSuggestionsByChat({})
    setRecommendedByChat({})
    setSelectorModelByChat({})
    setAiTimingsByChat({})
    setAiProgressByChat({})
    setAiPhaseByChat({})
  }, [guestMode, selectedAccountId, guestState])

  useEffect(() => {
    if (guestMode) return
    if (!selectedAccountId || !selectedChatId) return
    const hasText = draft.trim().length > 0
    if (hasText && !draftTypingStopRef.current) {
      void startTyping(selectedAccountId, selectedChatId).then((stop) => {
        draftTypingStopRef.current = stop
      })
    }
    if (!hasText && draftTypingStopRef.current) {
      void draftTypingStopRef.current().then(() => {
        draftTypingStopRef.current = null
      })
    }
  }, [draft, selectedAccountId, selectedChatId, startTyping, guestMode])

  const appendCachedMessage = useCallback((accountId: string, chatId: string, msg: Message) => {
    setMessagesByChat((prev) => {
      const accountCache = prev[accountId] ? { ...prev[accountId] } : {}
      const list = accountCache[chatId] ? [...accountCache[chatId]] : []
      if (!list.some((item) => item.id === msg.id)) {
        list.push(msg)
      }
      accountCache[chatId] = list
      if (!guestMode) {
        void saveCachedMessages(accountId, chatId, list)
      }
      return { ...prev, [accountId]: accountCache }
    })
  }, [guestMode])

  const setCachedMessages = useCallback((accountId: string, chatId: string, list: Message[]) => {
    setMessagesByChat((prev) => {
      const accountCache = prev[accountId] ? { ...prev[accountId] } : {}
      accountCache[chatId] = list
      return { ...prev, [accountId]: accountCache }
    })
    if (!guestMode) {
      void saveCachedMessages(accountId, chatId, list)
    }
  }, [guestMode])

  const loadAccounts = useCallback(async () => {
    const data = await fetchAccounts()
    setAccounts(data.accounts || [])
    if (!selectedAccountId && data.accounts?.length) {
      setSelectedAccountId(data.accounts[0].id)
    }
  }, [selectedAccountId])

  const runGeneration = async (request: () => Promise<any>) => {
    if (!selectedChatId) return
    setAiLoading(true)
    setAiError('')
    setAiPhaseByChat((prev) => ({ ...prev, [selectedChatId]: 'Получаю историю...' }))
    setAiProgressByChat((prev) => ({ ...prev, [selectedChatId]: { history: true, generation: false } }))
    let phaseTimer: number | null = null
    phaseTimer = window.setTimeout(() => {
      setAiPhaseByChat((prev) => ({ ...prev, [selectedChatId]: 'Генерирую варианты...' }))
      setAiProgressByChat((prev) => ({ ...prev, [selectedChatId]: { history: false, generation: true } }))
    }, 700)
    try {
      const data = await request()
      const variants = data.variants || []
      if (data.timings) {
        setAiTimingsByChat((prev) => ({ ...prev, [selectedChatId]: data.timings || {} }))
      }
      setSuggestionTranslations((prev) => {
        const next = { ...prev }
        const prefix = `${selectedChatId}:`
        Object.keys(next).forEach((key) => {
          if (key.startsWith(prefix)) {
            delete next[key]
          }
        })
        return next
      })
      setSuggestionsByChat((prev) => ({ ...prev, [selectedChatId]: variants }))
      const useSelector = currentSettings.auto_mode !== 'off'
      if (variants.length > 0) {
        const fallbackIndex =
          typeof data.recommended_index === 'number'
            ? data.recommended_index
            : useSelector
              ? 0
              : pickLocalRecommendation(variants)
        setRecommendedByChat((prev) => ({ ...prev, [selectedChatId]: fallbackIndex }))
      }
      if (data.selector_model_used) {
        setSelectorModelByChat((prev) => ({ ...prev, [selectedChatId]: data.selector_model_used }))
      } else if (!useSelector) {
        setSelectorModelByChat((prev) => ({ ...prev, [selectedChatId]: 'Локальный рейтинг' }))
      }
    } catch (err: any) {
      setAiError(err?.message || 'Ошибка генерации')
    } finally {
      if (phaseTimer) window.clearTimeout(phaseTimer)
      setAiPhaseByChat((prev) => ({ ...prev, [selectedChatId]: '' }))
      setAiProgressByChat((prev) => ({ ...prev, [selectedChatId]: { history: false, generation: false } }))
      setAiLoading(false)
    }
  }

  const runGuestGeneration = async (mode: 'reply' | 'draft') => {
    if (!selectedChatId) return
    setAiLoading(true)
    setAiError('')
    setAiPhaseByChat((prev) => ({ ...prev, [selectedChatId]: 'Получаю историю...' }))
    setAiProgressByChat((prev) => ({ ...prev, [selectedChatId]: { history: true, generation: false } }))
    const phaseTimer = window.setTimeout(() => {
      setAiPhaseByChat((prev) => ({ ...prev, [selectedChatId]: 'Генерирую варианты...' }))
      setAiProgressByChat((prev) => ({ ...prev, [selectedChatId]: { history: false, generation: true } }))
    }, 600)
    try {
      await wait(900 + Math.random() * 600)
      let variants: Suggestion[] = []
      if (mode === 'draft') {
        const base = draft.trim()
        if (!base) return
        const endings = [
          '— let me know what you think.',
          'If that works, I can send the details.',
          'Happy to adjust anything if needed.',
          'Thoughts?',
        ]
        variants = endings.map((ending) => ({
          type: 'completion',
          text: `${base} ${ending}`.trim(),
        }))
      } else {
        variants =
          guestState.suggestionsByChat[selectedChatId] ||
          [
            { type: 'continue', text: 'Sounds good. Want me to draft the next message?' },
            { type: 'continue_alt', text: 'Nice. Should I keep it short or add more detail?' },
            { type: 'continue_question', text: 'What do you want to emphasize most?' },
            { type: 'soft_wrap', text: 'Cool, we can pick this up a bit later.' },
          ]
      }
      setSuggestionTranslations((prev) => {
        const next = { ...prev }
        const prefix = `${selectedChatId}:`
        Object.keys(next).forEach((key) => {
          if (key.startsWith(prefix)) {
            delete next[key]
          }
        })
        return next
      })
      setSuggestionsByChat((prev) => ({ ...prev, [selectedChatId]: variants }))
      setRecommendedByChat((prev) => ({ ...prev, [selectedChatId]: 0 }))
      setSelectorModelByChat((prev) => ({ ...prev, [selectedChatId]: 'Локальный рейтинг' }))
      setAiTimingsByChat((prev) => ({
        ...prev,
        [selectedChatId]: {
          history_ms: 420,
          openrouter_ms: 0,
          selector_ms: 0,
          total_ms: 420,
        },
      }))
    } finally {
      window.clearTimeout(phaseTimer)
      setAiPhaseByChat((prev) => ({ ...prev, [selectedChatId]: '' }))
      setAiProgressByChat((prev) => ({ ...prev, [selectedChatId]: { history: false, generation: false } }))
      setAiLoading(false)
    }
  }

  const handleDeleteAccount = async (accountId: string) => {
    if (guestMode) {
      showAuthToast('Авторизуйтесь, чтобы управлять аккаунтами.')
      return
    }
    await deleteAccount(accountId)
    void deleteCachedMessagesForAccount(accountId)
    await loadAccounts()
    if (selectedAccountId === accountId) {
      setSelectedAccountId('')
      setChats([])
      setMessages([])
    }
  }

  const handleAddAccount = () => {
    if (guestMode) {
      showAuthToast('Авторизуйтесь, чтобы подключить аккаунт.')
      return
    }
    window.open('http://127.0.0.1:8000', '_blank')
  }

  const loadChats = useCallback(async (accountId: string) => {
    setLoadingChats(true)
    try {
      const data = await fetchChats(accountId)
      const nextChats = sortChatsByDate(data.chats || [])
      setChats(nextChats)
      setPresenceByChat((prev) => {
        const next = { ...prev }
        nextChats.forEach((chat) => {
          if (chat.is_online !== undefined || chat.status || chat.last_online) {
            next[chat.id] = {
              is_online: !!chat.is_online,
              status: chat.status || null,
              last_online: chat.last_online || null,
            }
          }
        })
        return next
      })
    } finally {
      setLoadingChats(false)
    }
  }, [])

  const loadHistory = useCallback(async (accountId: string, chatId: string) => {
    const requestId = ++historyRequestRef.current
    let hadCached = false
    const abortKey = `${accountId}:${chatId}`
    if (historyAbortRef.current[abortKey]) {
      historyAbortRef.current[abortKey].abort()
    }
    const controller = new AbortController()
    historyAbortRef.current[abortKey] = controller
    const isCurrent = () =>
      selectedChatRef.current === chatId && selectedAccountRef.current === accountId
    try {
      if (!guestMode) {
        const cached = await loadCachedMessages(accountId, chatId)
        if (cached && cached.length && isCurrent()) {
          hadCached = true
          setMessages(cached)
          setCachedMessages(accountId, chatId, cached)
        }
      }
      if (isCurrent() && !hadCached) {
        setLoadingHistory(true)
      }
      const data = await fetchHistory(accountId, chatId, 50, controller.signal)
      if (!isCurrent() || requestId !== historyRequestRef.current) {
        return
      }
      const next = data.messages || []
      if (next.length || !hadCached) {
        setMessages(next)
        setCachedMessages(accountId, chatId, next)
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return
      }
      if (!hadCached) {
        throw err
      }
    } finally {
      if (historyAbortRef.current[abortKey] === controller) {
        delete historyAbortRef.current[abortKey]
      }
      if (requestId === historyRequestRef.current && isCurrent()) {
        setLoadingHistory(false)
      }
    }
  }, [setCachedMessages, guestMode])

  const loadChatSettings = useCallback(async (accountId: string, chatId: string) => {
    try {
      const data = await fetchChatSettings(accountId, chatId)
      setChatSettingsByChat((prev) => ({
        ...prev,
        [chatId]: data.settings || { auto_mode: 'off' },
      }))
    } catch {
      setChatSettingsByChat((prev) => ({ ...prev, [chatId]: { auto_mode: 'off' } }))
    }
  }, [])

  const loadOpenRouter = useCallback(async () => {
    setOrBusy(true)
    try {
      const data = await fetchOpenRouterSettings()
      setOrSettings({
        api_key: data.api_key || '',
        base_url: data.base_url || 'https://openrouter.ai/api/v1',
        app_url: data.app_url || '',
        app_name: data.app_name || 'TgChatAutoAnswerer',
        default_model: data.default_model || '',
        image_model: data.image_model || '',
      })
      const hasFilled = Boolean(
        (data.api_key && data.api_key.trim()) ||
          (data.default_model && data.default_model.trim()) ||
          (data.base_url && data.base_url.trim())
      )
      setShowOrSettings(!hasFilled)
    } finally {
      setOrBusy(false)
    }
  }, [])

  const loadAi = useCallback(async (accountId: string) => {
    try {
      const data = await fetchAiSettings(accountId)
      setAiSettings({ ...emptyAiSettings, ...(data.ai_settings || {}) })
      if (data.ai_settings?.model) {
        setOverrideModel(true)
      }
    } catch {
      setAiSettings({ ...emptyAiSettings })
    }
  }, [])

  const translate = async (text: string, source: string, target: string) => {
    const payload = coerceText(text).trim()
    if (!payload) return ''
    setTranslateError('')
    try {
      const data = await translateText({ text: payload, source, target })
      return data.text || ''
    } catch (err: any) {
      setTranslateError(err?.message || 'Ошибка перевода')
      return ''
    }
  }

  const saveOpenRouter = async () => {
    if (guestMode) {
      showAuthToast('Авторизуйтесь, чтобы сохранять настройки.')
      return
    }
    setOrBusy(true)
    setOrSaved(false)
    try {
      const saved = await saveOpenRouterSettings(orSettings)
      if (saved) {
        setOrSettings({
          api_key: saved.api_key || '',
          base_url: saved.base_url || 'https://openrouter.ai/api/v1',
          app_url: saved.app_url || '',
          app_name: saved.app_name || 'TgChatAutoAnswerer',
          default_model: saved.default_model || '',
          image_model: saved.image_model || '',
        })
      }
      setOrSaved(true)
    } finally {
      setOrBusy(false)
      setTimeout(() => setOrSaved(false), 1500)
    }
  }

  const saveAi = async () => {
    if (!selectedAccountId) {
      setAiSaveError('Выбери аккаунт слева, затем сохрани настройки.')
      return
    }
    if (guestMode) {
      showAuthToast('Авторизуйтесь, чтобы сохранять настройки.')
      return
    }
    setAiBusy(true)
    setAiSaveError('')
    setAiSaved(false)
    try {
      const payload: AiSettings = {
        ...aiSettings,
        temperature: normalizeNumber(aiSettings.temperature, 0.7),
        history_limit: normalizeInt(aiSettings.history_limit, 20, 1, 500),
        max_images: normalizeInt(aiSettings.max_images, 3, 0, 10),
        variants: normalizeInt(aiSettings.variants, 4, 1, 6),
      }
      const data = await saveAiSettings(selectedAccountId, payload)
      const nextSettings = data?.ai_settings || payload
      setAiSettings({ ...emptyAiSettings, ...nextSettings })
      setAiSaved(true)
      setTimeout(() => setAiSaved(false), 1500)
    } catch (err: any) {
      let message = err?.message || 'Ошибка сохранения'
      if (typeof message === 'string' && message.startsWith('{')) {
        try {
          const parsed = JSON.parse(message)
          if (parsed?.detail) {
            message = String(parsed.detail)
          }
        } catch {
          // keep original error text
        }
      }
      setAiSaveError(message)
    } finally {
      setAiBusy(false)
    }
  }

  useEffect(() => {
    if (guestMode) return
    void loadAccounts()
  }, [loadAccounts, guestMode])

  useEffect(() => {
    if (guestMode) return
    void loadOpenRouter()
  }, [loadOpenRouter, guestMode])

  useEffect(() => {
    if (guestMode) return
    if (!selectedAccountId) {
      setChats([])
      setSelectedChatId('')
      setMessages([])
      return
    }
    void loadChats(selectedAccountId)
    void loadAi(selectedAccountId)
  }, [selectedAccountId, loadChats, guestMode])

  useEffect(() => {
    if (!selectedAccountId || !selectedChatId) {
      setMessages([])
      return
    }
    if (guestMode) {
      const cached = guestState.messagesByChat[selectedAccountId]?.[selectedChatId] || []
      setMessages(cached)
      return
    }
    void loadHistory(selectedAccountId, selectedChatId)
    void loadChatSettings(selectedAccountId, selectedChatId)
  }, [selectedAccountId, selectedChatId, loadHistory, loadChatSettings, guestMode, guestState])

  useEffect(() => {
    if (guestMode) return
    if (!selectedAccountId || !selectedChatId) return
    const chat = chats.find((item) => item.id === selectedChatId)
    if (!chat || !chat.unread_count) return
    const lastReadKey = `${selectedAccountId}:${selectedChatId}`
    const lastSent = lastReadRef.current[lastReadKey] || 0
    if (Date.now() - lastSent < 1500) return
    lastReadRef.current[lastReadKey] = Date.now()
    const delay = 1200 + Math.floor(Math.random() * 1800)
    const timer = window.setTimeout(() => {
      void sendRead(selectedAccountId, selectedChatId)
      setChats((prev) =>
        prev.map((item) => (item.id === selectedChatId ? { ...item, unread_count: 0 } : item))
      )
    }, delay)
    return () => window.clearTimeout(timer)
  }, [selectedAccountId, selectedChatId, chats, guestMode])

  useEffect(() => {
    if (!selectedChatId) return
    const currentCount = suggestionsByChat[selectedChatId]?.length || 0
    const prevCount = suggestionsCountRef.current[selectedChatId] ?? 0
    if (currentCount > prevCount && currentCount > 0 && suggestionsCollapsed) {
      setSuggestionsCollapsed(false)
    }
    suggestionsCountRef.current[selectedChatId] = currentCount
  }, [selectedChatId, suggestionsByChat, suggestionsCollapsed])

  const selectedAccount = useMemo(
    () => accounts.find((acc) => acc.id === selectedAccountId),
    [accounts, selectedAccountId]
  )

  const selectedChat = useMemo(
    () => chats.find((chat) => chat.id === selectedChatId),
    [chats, selectedChatId]
  )

  const currentSettings = selectedChatId
    ? chatSettingsByChat[selectedChatId] || { auto_mode: 'off' }
    : { auto_mode: 'off' }

  const setAutoMode = async (autoMode: ChatSettings['auto_mode']) => {
    if (!selectedAccountId || !selectedChatId) return
    const settings = { auto_mode: autoMode }
    if (!guestMode) {
      await updateChatSettings(selectedAccountId, selectedChatId, settings)
    }
    setChatSettingsByChat((prev) => ({ ...prev, [selectedChatId]: settings }))
  }

  const onWsMessage = useCallback(
    (payload: any) => {
      if (payload.type === 'message') {
        const chatId = payload.chat_id
        const msg = payload.message as Message
        appendCachedMessage(selectedAccountId, chatId, msg)
        const isActive = selectedChatRef.current === chatId
        const mode = chatSettingsRef.current[chatId]?.auto_mode || 'off'
        if (isActive) {
          const cached = messagesByChatRef.current[selectedAccountId]?.[chatId] || []
          const nextMessages = cached.some((item) => item.id === msg.id) ? cached : [...cached, msg]
          setMessages(nextMessages)
          void sendRead(selectedAccountId, chatId)
          if (!msg.outgoing && mode === 'send') {
            void triggerAutoReply(chatId, mode, true)
          }
        } else if (!msg.outgoing) {
          if (mode === 'send') {
            void triggerAutoReply(chatId, mode, false)
          }
        }
        setChats((prev) => {
          const exists = prev.some((chat) => chat.id === chatId)
          const updated = exists
            ? prev.map((chat) => {
                if (chat.id !== chatId) return chat
                const next = {
                  ...chat,
                  last_message_date: msg.date || new Date().toISOString(),
                  last_message_text: getMessagePreview(msg) || chat.last_message_text,
                  last_message_outgoing: !!msg.outgoing,
                }
                if (!msg.outgoing && !isActive) {
                  next.unread_count = (chat.unread_count || 0) + 1
                } else {
                  next.unread_count = 0
                }
                return next
              })
            : [
                ...prev,
                {
                  id: String(chatId),
                  title: payload.chat?.title || String(chatId),
                  type: payload.chat?.type,
                  unread_count: !msg.outgoing && !isActive ? 1 : 0,
                  last_message_date: msg.date || new Date().toISOString(),
                  last_message_text: getMessagePreview(msg),
                  last_message_outgoing: !!msg.outgoing,
                },
              ]
          return sortChatsByDate(updated)
        })
      } else if (payload.type === 'status') {
        const chatId = payload.chat_id
        setPresenceByChat((prev) => ({
          ...prev,
          [chatId]: {
            is_online: !!payload.is_online,
            status: payload.status || null,
            last_online: payload.last_online || null,
          },
        }))
      } else if (payload.type === 'action') {
        const chatId = payload.chat_id
        if (payload.action === 'typing') {
          setTypingByChat((prev) => ({ ...prev, [chatId]: true }))
          if (typingTimeoutsRef.current[chatId]) {
            window.clearTimeout(typingTimeoutsRef.current[chatId])
          }
          typingTimeoutsRef.current[chatId] = window.setTimeout(() => {
            setTypingByChat((prev) => ({ ...prev, [chatId]: false }))
          }, 3000)
        } else {
          setTypingByChat((prev) => ({ ...prev, [chatId]: false }))
        }
      } else if (payload.type === 'read') {
        const chatId = payload.chat_id
        setChats((prev) => prev.map((chat) => (chat.id === chatId ? { ...chat, unread_count: 0 } : chat)))
      }
    },
    [appendCachedMessage, selectedAccountId]
  )

  const wsAccountId = guestMode ? '' : selectedAccountId
  useChatWebSocket(wsAccountId, onWsMessage)

  const generateReplies = async () => {
    if (!selectedAccountId || !selectedChatId) return
    if (guestMode) {
      await runGuestGeneration('reply')
      return
    }
    const useSelector = currentSettings.auto_mode !== 'off'
    await runGeneration(() =>
      aiReply({
        accountId: selectedAccountId,
        chatId: selectedChatId,
        selectBest: useSelector,
      })
    )
  }

  const generateDraft = async () => {
    if (!selectedAccountId || !selectedChatId) return
    const text = draft.trim()
    if (!text) return
    if (guestMode) {
      await runGuestGeneration('draft')
      return
    }
    const useSelector = currentSettings.auto_mode !== 'off'
    await runGeneration(() =>
      aiGenerate({
        accountId: selectedAccountId,
        chatId: selectedChatId,
        draft: text,
        selectBest: useSelector,
      })
    )
  }

  const triggerAutoReply = async (chatId: string, mode: ChatSettings['auto_mode'], isActive = false) => {
    if (guestMode) return
    if (!selectedAccountId || !chatId || mode !== 'send') return
    if (autoReplyInFlightRef.current[chatId]) return
    autoReplyInFlightRef.current[chatId] = true
    let stopTyping: (() => Promise<void>) | null = null
    const showProgress = isActive
    let phaseTimer: number | null = null
    try {
      if (showProgress) {
        setAiPhaseByChat((prev) => ({ ...prev, [chatId]: 'Получаю историю...' }))
        setAiProgressByChat((prev) => ({ ...prev, [chatId]: { history: true, generation: false } }))
        phaseTimer = window.setTimeout(() => {
          setAiPhaseByChat((prev) => ({ ...prev, [chatId]: 'Генерирую варианты...' }))
          setAiProgressByChat((prev) => ({ ...prev, [chatId]: { history: false, generation: true } }))
        }, 700)
      }
      if (isActive) {
        await sendRead(selectedAccountId, chatId)
      }
      const decision = await autoDecide(selectedAccountId, chatId, mode)
      if (decision?.action === 'skip') {
        return
      }
      let typingStart = Date.now()
      if (isActive) {
        const typingDelay = 1200 + Math.floor(Math.random() * 1800)
        await wait(typingDelay)
        stopTyping = await startTyping(selectedAccountId, chatId)
        typingStart = Date.now()
      }
      const data = await aiReply({
        accountId: selectedAccountId,
        chatId,
        autoMode: mode,
        selectBest: true,
      })
      if (showProgress && data.timings) {
        setAiTimingsByChat((prev) => ({ ...prev, [chatId]: data.timings || {} }))
      }
      const variants = data.variants || []
      const recommendedIndex =
        typeof data.recommended_index === 'number' ? data.recommended_index : 0
      if (data.selector_model_used) {
        setSelectorModelByChat((prev) => ({ ...prev, [chatId]: String(data.selector_model_used) }))
      }
      const pick = variants[recommendedIndex] || variants[0] || {}
      const pickText = pick.text || ''
      if (isActive) {
        setSuggestionsByChat((prev) => ({ ...prev, [chatId]: variants }))
        setRecommendedByChat((prev) => ({ ...prev, [chatId]: recommendedIndex }))
      }
      if (isActive) {
        const desiredTyping = calcTypingDuration(pickText)
        const elapsed = Date.now() - typingStart
        if (desiredTyping > elapsed) {
          await wait(desiredTyping - elapsed)
        }
      }
      if (mode === 'send' && pickText) {
        await sendMessage(selectedAccountId, chatId, { text: pickText })
      }
    } finally {
      if (phaseTimer) {
        window.clearTimeout(phaseTimer)
      }
      if (showProgress) {
        setAiPhaseByChat((prev) => ({ ...prev, [chatId]: '' }))
        setAiProgressByChat((prev) => ({ ...prev, [chatId]: { history: false, generation: false } }))
      }
      if (stopTyping) {
        await stopTyping()
      }
      autoReplyInFlightRef.current[chatId] = false
    }
  }

  const suggestions = selectedChatId ? suggestionsByChat[selectedChatId] || [] : []
  const recommendedIndex = selectedChatId ? recommendedByChat[selectedChatId] : undefined
  const selectorModel = selectedChatId ? selectorModelByChat[selectedChatId] : ''
  const typing = selectedChatId ? typingByChat[selectedChatId] : false
  const aiPhase = selectedChatId ? aiPhaseByChat[selectedChatId] : ''
  const aiProgress = selectedChatId ? aiProgressByChat[selectedChatId] : undefined
  const aiTimings = selectedChatId ? aiTimingsByChat[selectedChatId] : undefined
  const showAutoProgress = currentSettings.auto_mode === 'suggest'

  const filteredChats = useMemo(
    () => chats.filter((chat) => (chat.type ? typeFilter[chat.type as keyof typeof typeFilter] : true)),
    [chats, typeFilter]
  )

  const insertSuggestion = (text: string) => {
    const next = coerceText(text).trim()
    if (!next) return
    setDraft(next)
  }

  const handleTranslateDraft = async () => {
    if (!draft.trim()) return
    if (guestMode) {
      showAuthToast('Авторизуйтесь, чтобы переводить сообщения.')
      return
    }
    const translated = await translate(draft, 'ru', 'en')
    if (translated) {
      setDraft(translated)
    }
  }

  const handleTranslateMessage = async (msg: Message) => {
    if (guestMode) {
      showAuthToast('Авторизуйтесь, чтобы переводить сообщения.')
      return
    }
    const key = `${selectedChatId}:${msg.id}`
    setMessageTranslateLoading((prev) => ({ ...prev, [key]: true }))
    const translated = await translate(msg.text || '', 'en', 'ru')
    if (translated) {
      setMessageTranslations((prev) => ({ ...prev, [key]: translated }))
    }
    setMessageTranslateLoading((prev) => ({ ...prev, [key]: false }))
  }

  const handleTranslateSuggestion = async (index: number, text: string) => {
    if (!selectedChatId) return
    if (guestMode) {
      showAuthToast('Авторизуйтесь, чтобы переводить сообщения.')
      return
    }
    const key = `${selectedChatId}:${index}`
    setSuggestionTranslateLoading((prev) => ({ ...prev, [key]: true }))
    const translated = await translate(text, 'en', 'ru')
    if (translated) {
      setSuggestionTranslations((prev) => ({ ...prev, [key]: translated }))
    }
    setSuggestionTranslateLoading((prev) => ({ ...prev, [key]: false }))
  }

  const applyReaction = (
    list: Message[],
    messageId: number | string,
    emoji: string | null,
    remove?: boolean
  ) => {
    const targetKey = String(messageId)
    return list.map((item) => {
      if (String(item.id) !== targetKey) return item
      const current = item.reactions ? [...item.reactions] : []
      let next = current.map((reaction) => ({ ...reaction }))
      if (remove) {
        next = next
          .map((reaction) => {
            if (!reaction.chosen) return reaction
            const newCount = Math.max(0, reaction.count - 1)
            return { ...reaction, count: newCount, chosen: false }
          })
          .filter((reaction) => reaction.count > 0)
      } else if (emoji) {
        let found = false
        next = next.map((reaction) => {
          if (reaction.emoji === emoji) {
            found = true
            return { ...reaction, count: reaction.count + 1, chosen: true }
          }
          return { ...reaction, chosen: false }
        })
        if (!found) {
          next.push({ emoji, count: 1, chosen: true })
        }
      }
      return { ...item, reactions: next }
    })
  }

  const handleReact = async (message: Message, emoji: string | null, remove?: boolean) => {
    if (!selectedAccountId || !selectedChatId) return
    const messageId = message.id
    setMessages((prev) => applyReaction(prev, messageId, emoji, remove))
    setMessagesByChat((prev) => {
      const accountCache = prev[selectedAccountId] ? { ...prev[selectedAccountId] } : {}
      const list = accountCache[selectedChatId] ? [...accountCache[selectedChatId]] : []
      accountCache[selectedChatId] = applyReaction(list, messageId, emoji, remove)
      return { ...prev, [selectedAccountId]: accountCache }
    })
    if (guestMode) {
      return
    }
    try {
      await sendReaction(selectedAccountId, selectedChatId, messageId, emoji, !!remove)
    } catch (err) {
      console.error('reaction failed', err)
    }
  }

  const emojiList = [
    '😀',
    '😁',
    '😂',
    '🤣',
    '😊',
    '😍',
    '😘',
    '😜',
    '🤔',
    '😎',
    '😇',
    '😅',
    '😭',
    '😤',
    '😴',
    '🙃',
    '😏',
    '👍',
    '👏',
    '🙏',
    '🤝',
    '💪',
    '👀',
    '❤️',
    '💔',
    '🔥',
    '✨',
    '🌟',
    '🎉',
    '🎯',
    '✅',
    '❌',
    '⚡',
    '☀️',
    '🌙',
  ]

  const insertEmoji = (emoji: string) => {
    const input = draftInputRef.current
    if (!input) {
      setDraft((prev) => `${prev}${emoji}`)
      return
    }
    const value = input.value ?? ''
    const start = input.selectionStart ?? value.length
    const end = input.selectionEnd ?? value.length
    const next = `${value.slice(0, start)}${emoji}${value.slice(end)}`
    setDraft(next)
    requestAnimationFrame(() => {
      input.focus()
      const cursor = start + emoji.length
      input.setSelectionRange(cursor, cursor)
    })
  }

  const sendManual = async (overrideText?: string) => {
    if (!selectedAccountId || !selectedChatId) return
    if (guestMode) {
      showAuthToast('Авторизуйтесь, чтобы отправлять сообщения.')
      return
    }
    const rawValue = overrideText ?? draft
    const text = coerceText(rawValue).trim()
    if (!text && attachments.length === 0) return
    setSendError('')
    try {
      const replyId = replyTo ? Number(replyTo.id) : undefined
      const replyPreview = replyTo ? replyTo.text || replyTo.reply_to_text || replyTo.emoji || '' : ''
      await sendMessage(selectedAccountId, selectedChatId, {
        text: text || undefined,
        files: overrideText ? undefined : attachments,
        media_mode: mediaMode,
        reply_to_id: replyId && Number.isFinite(replyId) ? replyId : undefined,
      })
      const outgoingMessage: Message = {
        id: Date.now(),
        date: new Date().toISOString(),
        text: text || '',
        outgoing: true,
        reply_to_id: replyId && Number.isFinite(replyId) ? replyId : undefined,
        reply_to_text: replyPreview || undefined,
      }
      const previewText =
        text ||
        (attachments.length > 0
          ? mediaMode === 'photo'
            ? `📷 Фото (${attachments.length})`
            : `📎 Файл (${attachments.length})`
          : '')
      setChats((prev) =>
        sortChatsByDate(
          prev.map((chat) =>
            chat.id === selectedChatId
              ? {
                  ...chat,
                  last_message_date: outgoingMessage.date,
                  last_message_text: previewText || chat.last_message_text,
                  last_message_outgoing: true,
                  unread_count: 0,
                }
              : chat
          )
        )
      )
      if (text) {
        appendCachedMessage(selectedAccountId, selectedChatId, outgoingMessage)
        const cached = messagesByChatRef.current[selectedAccountId]?.[selectedChatId] || []
        setMessages(cached.some((item) => item.id === outgoingMessage.id) ? cached : [...cached, outgoingMessage])
      }
      if (!overrideText) {
        setDraft('')
      }
      if (!overrideText) {
        setAttachments([])
        setMediaMode('document')
        if (fileInputRef.current) {
          fileInputRef.current.value = ''
        }
      }
      setReplyTo(null)
      await loadHistory(selectedAccountId, selectedChatId)
    } catch (err: any) {
      setSendError(err?.message || 'Ошибка отправки')
    }
  }

  return (
    <>
      {authToast && <div className="auth-toast">{authToast}</div>}
      <ChatSidebar
        accounts={accounts}
        selectedAccountId={selectedAccountId}
        onSelectAccount={setSelectedAccountId}
        onAddAccount={handleAddAccount}
        onDeleteAccount={handleDeleteAccount}
        typeFilter={typeFilter}
        setTypeFilter={setTypeFilter}
        showFilterMenu={showFilterMenu}
        setShowFilterMenu={setShowFilterMenu}
        chats={filteredChats}
        selectedChatId={selectedChatId}
        onSelectChat={setSelectedChatId}
        presenceByChat={presenceByChat}
        typingByChat={typingByChat}
        loadingChats={loadingChats}
      />
      <div className="panel main">
        <div className="chat-header">
          <div>
            <strong>{selectedChat?.title || 'Чат'}</strong>
            {selectedAccount && (
              <div className="chat-meta">{selectedAccount.name || selectedAccount.phone || selectedAccount.id}</div>
            )}
          </div>
          <div className="chat-actions">
            <div className="chat-meta">История: {messages.length}</div>
          </div>
        </div>
        <ChatMessages
          messages={messages}
          loading={loadingHistory}
          typing={!!typing}
          onReply={setReplyTo}
          onTranslate={handleTranslateMessage}
          onReact={handleReact}
          translations={messageTranslations}
          translateLoading={messageTranslateLoading}
          selectedChatId={selectedChatId}
          accountId={selectedAccountId}
        />
        {aiError && <div className="chat-meta">{aiError}</div>}
        {translateError && <div className="chat-meta">{translateError}</div>}
        {sendError && <div className="chat-meta">{sendError}</div>}
        <ChatSuggestions
          suggestions={suggestions}
          recommendedIndex={recommendedIndex}
          onInsert={insertSuggestion}
          onSend={(text) => void sendManual(text)}
          loading={aiLoading}
          selectorModel={selectorModel}
          phase={aiLoading && showAutoProgress ? aiPhase : ''}
          progress={aiLoading && showAutoProgress ? aiProgress : undefined}
          timings={aiTimings}
          onTranslate={handleTranslateSuggestion}
          translations={suggestionTranslations}
          translateLoading={suggestionTranslateLoading}
          selectedChatId={selectedChatId}
          collapsed={suggestionsCollapsed}
          onToggle={() => setSuggestionsCollapsed((prev) => !prev)}
        />
        {selectedChatId && (
          <div className="composer">
            {replyTo && (
              <div className="reply-bar">
                <div className="reply-text">
                  Ответ на: {replyTo.text || replyTo.reply_to_text || 'сообщение'}
                </div>
                <button className="reply-cancel" onClick={() => setReplyTo(null)}>
                  ×
                </button>
              </div>
            )}
            <div className="translate-controls">
              <span>Перевод:</span>
              <span className="translate-hint">черновик RU → EN</span>
              <button className="button secondary" disabled={!draft.trim()} onClick={handleTranslateDraft}>
                Перевести черновик
              </button>
            </div>
            {attachments.length > 0 && (
              <div className="attachments">
                {attachments.map((file, index) => (
                  <span key={`${file.name}-${file.size}-${index}`} className="attachment-chip">
                    {file.name}
                    <button
                      className="attachment-remove"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((_, itemIndex) => itemIndex !== index))
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            {emojiOpen && (
              <div className="emoji-picker" ref={emojiPanelRef}>
                <div className="emoji-grid">
                  {emojiList.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className="emoji-item"
                      onClick={() => insertEmoji(emoji)}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <textarea
              ref={draftInputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Введите сообщение или набросок..."
            />
            <div className="composer-actions">
              <button
                ref={emojiButtonRef}
                className={`button secondary emoji-button ${emojiOpen ? 'active' : ''}`}
                type="button"
                onClick={() => setEmojiOpen((prev) => !prev)}
              >
                😊
              </button>
              <label className="button secondary file-button">
                Прикрепить
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  onChange={(event) => setAttachments(Array.from(event.target.files || []))}
                />
              </label>
              <div className="media-toggle">
                <button
                  className={`button secondary ${mediaMode === 'document' ? 'active' : ''}`}
                  onClick={() => setMediaMode('document')}
                  aria-pressed={mediaMode === 'document'}
                >
                  Как файл
                </button>
                <button
                  className={`button secondary ${mediaMode === 'photo' ? 'active' : ''}`}
                  onClick={() => setMediaMode('photo')}
                  aria-pressed={mediaMode === 'photo'}
                >
                  Как фото
                </button>
                <span className="media-label">
                  Режим: {mediaMode === 'photo' ? 'Фото (сжатие)' : 'Файл (без сжатия)'}
                </span>
              </div>
              <button className="button secondary" onClick={generateDraft} disabled={aiLoading || !draft.trim()}>
                Сгенерировать до конца
              </button>
              <button className="button secondary" onClick={generateReplies} disabled={aiLoading}>
                Сгенерировать ответ
              </button>
              <button
                className="button primary"
                onClick={() => void sendManual()}
                disabled={!draft.trim() && attachments.length === 0}
              >
                Отправить вручную
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="panel right-panel">
        <div className="debug-bar">
          <span className="chat-meta">Отладка</span>
          <button
            className="button secondary"
            onClick={() => {
              window.open(debugUrl, '_blank')
            }}
          >
            Открыть /debug
          </button>
        </div>
        <div className="section">
          <h3>OpenRouter</h3>
          <div className="section-header">
            <span className="chat-meta">API настройки</span>
            <button className="link-button" onClick={() => setShowOrSettings(!showOrSettings)}>
              {showOrSettings ? 'Свернуть' : 'Показать'}
            </button>
          </div>
          {orBusy && (
            <div className="chat-meta loading-row">
              <span className="spinner" />
              Запрос к OpenRouter...
            </div>
          )}
          {showOrSettings && (
            <>
              <label>API ключ</label>
              <input
                type="password"
                placeholder="sk-or-..."
                value={orSettings.api_key}
                onChange={(event) => setOrSettings({ ...orSettings, api_key: event.target.value })}
              />
              <label>Base URL</label>
              <input
                type="text"
                value={orSettings.base_url}
                onChange={(event) => setOrSettings({ ...orSettings, base_url: event.target.value })}
              />
              <label>App URL (HTTP-Referer)</label>
              <input
                type="text"
                value={orSettings.app_url}
                onChange={(event) => setOrSettings({ ...orSettings, app_url: event.target.value })}
              />
              <label>App Name (X-Title)</label>
              <input
                type="text"
                value={orSettings.app_name}
                onChange={(event) => setOrSettings({ ...orSettings, app_name: event.target.value })}
              />
              <label>Default model</label>
              <input
                type="text"
                placeholder="openai/gpt-4o-mini"
                value={orSettings.default_model}
                onChange={(event) => setOrSettings({ ...orSettings, default_model: event.target.value })}
              />
              <label>Image model (OpenRouter / Seedream 4.5)</label>
              <input
                type="text"
                placeholder="OpenRouter model id for Seedream 4.5"
                value={orSettings.image_model || ''}
                onChange={(event) => setOrSettings({ ...orSettings, image_model: event.target.value })}
              />
              <button className="button primary" onClick={saveOpenRouter}>
                {orSaved ? 'Сохранено' : 'Сохранить'}
              </button>
            </>
          )}
        </div>
        <div className="section">
          <h3>ИИ-настройки</h3>
          <label>Системный промпт</label>
          <textarea
            rows={4}
            value={aiSettings.system_prompt}
            onChange={(event) => setAiSettings({ ...aiSettings, system_prompt: event.target.value })}
          />
          <label>Тон</label>
          <select
            value={aiSettings.tone}
            onChange={(event) => setAiSettings({ ...aiSettings, tone: event.target.value })}
          >
            <option value="нейтральный">Нейтральный</option>
            <option value="дружелюбный">Дружелюбный</option>
            <option value="деловой">Деловой</option>
            <option value="лаконичный">Лаконичный</option>
          </select>
          <label>Стиль / заметки</label>
          <textarea
            rows={3}
            value={aiSettings.style_notes}
            onChange={(event) => setAiSettings({ ...aiSettings, style_notes: event.target.value })}
          />
          {orSettings.default_model && !overrideModel ? (
            <div className="field-info">
              <div>Модель по умолчанию: {orSettings.default_model}</div>
              <button className="link-button" onClick={() => setOverrideModel(true)}>
                Переопределить
              </button>
            </div>
          ) : (
            <>
              <label>Модель (OpenRouter)</label>
              <input
                type="text"
                placeholder="оставь пустым, чтобы взять Default model сверху"
                value={aiSettings.model || ''}
                onChange={(event) => setAiSettings({ ...aiSettings, model: event.target.value })}
              />
              <label>Модель-оценщик (опционально)</label>
              <input
                type="text"
                placeholder="модель для выбора лучшего ответа"
                value={aiSettings.selector_model || ''}
                onChange={(event) => setAiSettings({ ...aiSettings, selector_model: event.target.value })}
              />
              {orSettings.default_model && (
                <button
                  className="link-button"
                  onClick={() => {
                    setAiSettings({ ...aiSettings, model: '' })
                    setOverrideModel(false)
                  }}
                >
                  Использовать Default model
                </button>
              )}
            </>
          )}
          <label>Город персонажа (опционально)</label>
          <input
            type="text"
            placeholder="например: Los Angeles"
            value={aiSettings.persona_location || ''}
            onChange={(event) => setAiSettings({ ...aiSettings, persona_location: event.target.value })}
          />
          <label>Часовой пояс персонажа (IANA)</label>
          <input
            type="text"
            placeholder="например: America/Los_Angeles"
            value={aiSettings.persona_timezone || ''}
            onChange={(event) => setAiSettings({ ...aiSettings, persona_timezone: event.target.value })}
          />
          <label>Часовой пояс оператора (IANA)</label>
          <input
            type="text"
            placeholder="Europe/Moscow"
            value={aiSettings.viewer_timezone || ''}
            onChange={(event) => setAiSettings({ ...aiSettings, viewer_timezone: event.target.value })}
          />
          {(aiSettings.viewer_timezone || aiSettings.persona_timezone) && (
            <div className="field-help">
              {aiSettings.viewer_timezone && (
                <div>Сейчас у оператора: {formatTimeInZone(aiSettings.viewer_timezone, new Date(timeTick)) || '—'}</div>
              )}
              {aiSettings.persona_timezone && (
                <div>Сейчас у персонажа: {formatTimeInZone(aiSettings.persona_timezone, new Date(timeTick)) || '—'}</div>
              )}
            </div>
          )}
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={aiSettings.use_time_context !== false}
              onChange={(event) => setAiSettings({ ...aiSettings, use_time_context: event.target.checked })}
            />
            Учитывать время персонажа в ответах
          </label>
          <label>Температура (0-1)</label>
          <input
            type="text"
            value={aiSettings.temperature}
            onChange={(event) => setAiSettings({ ...aiSettings, temperature: event.target.value as any })}
          />
          <label>История (сообщений)</label>
          <input
            type="text"
            value={aiSettings.history_limit}
            onChange={(event) => setAiSettings({ ...aiSettings, history_limit: event.target.value as any })}
          />
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={!!aiSettings.include_images}
              onChange={(event) => setAiSettings({ ...aiSettings, include_images: event.target.checked })}
            />
            Включать фото в контекст
          </label>
          {aiSettings.include_images && (
            <>
              <label>Лимит фото</label>
              <input
                type="text"
                value={aiSettings.max_images}
                onChange={(event) => setAiSettings({ ...aiSettings, max_images: event.target.value as any })}
              />
            </>
          )}
          <label>Количество вариантов</label>
          <input
            type="text"
            value={aiSettings.variants}
            onChange={(event) => setAiSettings({ ...aiSettings, variants: event.target.value as any })}
          />
          <button className="button primary" onClick={saveAi} disabled={aiBusy}>
            {aiBusy ? 'Сохраняю...' : aiSaved ? 'Сохранено' : 'Сохранить'}
          </button>
          {aiSaveError && <div className="error-text">{aiSaveError}</div>}
        </div>
        <div className="section">
          <div className="section-header">
            <strong>Автоответ</strong>
          </div>
          <div className="auto-dialog-row">
            <button
              className={`button secondary ${currentSettings.auto_mode === 'off' ? 'active' : ''}`}
              onClick={() => setAutoMode('off')}
            >
              Выкл
            </button>
            <button
              className={`button secondary ${currentSettings.auto_mode === 'suggest' ? 'active' : ''}`}
              onClick={() => setAutoMode('suggest')}
            >
              Подсветка
            </button>
            <button
              className={`button secondary ${currentSettings.auto_mode === 'send' ? 'active' : ''}`}
              onClick={() => setAutoMode('send')}
            >
              Авто
            </button>
          </div>
          {selectorModel && <div className="chat-meta">Оценщик: {selectorModel}</div>}
        </div>
      </div>
    </>
  )
}
