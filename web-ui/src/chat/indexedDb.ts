import type { Message } from './types'

const DB_NAME = 'tgchat_cache'
const DB_VERSION = 1
const STORE_NAME = 'messages'
const MAX_MESSAGES = 200

type CachedEntry = {
  key: string
  accountId: string
  chatId: string
  messages: Message[]
  updatedAt: number
}

let dbPromise: Promise<IDBDatabase> | null = null

const openDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('indexedDB_not_supported'))
      return
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION)
    request.onerror = () => reject(request.error || new Error('indexedDB_open_failed'))
    request.onupgradeneeded = () => {
      const db = request.result
      let store: IDBObjectStore
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        store = db.createObjectStore(STORE_NAME, { keyPath: 'key' })
      } else {
        store = request.transaction?.objectStore(STORE_NAME) as IDBObjectStore
      }
      if (store && !store.indexNames.contains('accountId')) {
        store.createIndex('accountId', 'accountId', { unique: false })
      }
    }
    request.onsuccess = () => resolve(request.result)
  })

const getDb = () => {
  if (!dbPromise) {
    dbPromise = openDb().catch((err) => {
      dbPromise = null
      throw err
    })
  }
  return dbPromise
}

const requestToPromise = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

const txDone = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error || new Error('transaction_aborted'))
  })

export const loadCachedMessages = async (accountId: string, chatId: string) => {
  try {
    const db = await getDb()
    const tx = db.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)
    const key = `${accountId}:${chatId}`
    const entry = await requestToPromise<CachedEntry | undefined>(store.get(key))
    await txDone(tx)
    return entry?.messages || null
  } catch {
    return null
  }
}

export const saveCachedMessages = async (accountId: string, chatId: string, messages: Message[]) => {
  try {
    const db = await getDb()
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const key = `${accountId}:${chatId}`
    const trimmed = messages.length > MAX_MESSAGES ? messages.slice(-MAX_MESSAGES) : messages
    const entry: CachedEntry = {
      key,
      accountId,
      chatId,
      messages: trimmed,
      updatedAt: Date.now(),
    }
    store.put(entry)
    await txDone(tx)
    return true
  } catch {
    return false
  }
}

export const deleteCachedMessagesForAccount = async (accountId: string) => {
  try {
    const db = await getDb()
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const index = store.index('accountId')
    const range = IDBKeyRange.only(accountId)
    const cursorRequest = index.openCursor(range)
    await new Promise<void>((resolve, reject) => {
      cursorRequest.onerror = () => reject(cursorRequest.error)
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result
        if (cursor) {
          store.delete(cursor.primaryKey)
          cursor.continue()
        } else {
          resolve()
        }
      }
    })
    await txDone(tx)
    return true
  } catch {
    return false
  }
}
