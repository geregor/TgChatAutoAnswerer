import { useRef } from 'react'
import { sendTyping } from '../api'

export const useTypingHeartbeat = () => {
  const typingIntervalsRef = useRef<Record<string, number>>({})

  const startTyping = async (accountId: string, chatId: string) => {
    const key = `${accountId}:${chatId}`
    if (typingIntervalsRef.current[key]) return () => {}
    try {
      await sendTyping(accountId, chatId, true)
    } catch {
      // ignore typing failures
    }
    const interval = window.setInterval(() => {
      void sendTyping(accountId, chatId, true).catch(() => {})
    }, 4000)
    typingIntervalsRef.current[key] = interval
    return async () => {
      if (typingIntervalsRef.current[key]) {
        window.clearInterval(typingIntervalsRef.current[key])
        delete typingIntervalsRef.current[key]
      }
      try {
        await sendTyping(accountId, chatId, false)
      } catch {
        // ignore typing failures
      }
    }
  }

  const stopTyping = async (accountId: string, chatId: string) => {
    const key = `${accountId}:${chatId}`
    if (typingIntervalsRef.current[key]) {
      window.clearInterval(typingIntervalsRef.current[key])
      delete typingIntervalsRef.current[key]
    }
    try {
      await sendTyping(accountId, chatId, false)
    } catch {
      // ignore typing failures
    }
  }

  return { startTyping, stopTyping }
}
