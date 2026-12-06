import { useEffect, useRef } from 'react'

export const useChatWebSocket = (
  accountId: string,
  onMessage: (payload: any) => void,
  onClose?: () => void
) => {
  const wsRef = useRef<WebSocket | null>(null)
  const onMessageRef = useRef(onMessage)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onMessageRef.current = onMessage
  }, [onMessage])

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!accountId) return () => {}
    if (wsRef.current) {
      wsRef.current.close()
      wsRef.current = null
    }
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${protocol}://${window.location.host}/ws?account_id=${encodeURIComponent(accountId)}`)
    wsRef.current = ws
    ws.onmessage = (event) => {
      try {
        onMessageRef.current(JSON.parse(event.data))
      } catch (err) {
        console.error(err)
      }
    }
    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null
      }
      onCloseRef.current?.()
    }
    return () => {
      ws.close()
    }
  }, [accountId])

  return wsRef
}
