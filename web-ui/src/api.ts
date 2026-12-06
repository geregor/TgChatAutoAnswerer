export const API_BASE = import.meta.env.VITE_API_BASE || ''

const buildUrl = (path: string) => {
  if (!API_BASE) return path
  try {
    return new URL(path, API_BASE).toString()
  } catch {
    return path
  }
}

const parseResponse = async <T>(res: Response): Promise<T> => {
  const text = await res.text()
  if (!text) {
    return {} as T
  }
  try {
    return JSON.parse(text) as T
  } catch {
    return text as unknown as T
  }
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers || {})
  const body = init?.body
  if (body && typeof body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(buildUrl(path), { credentials: 'include', ...init, headers })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `HTTP ${res.status}`)
  }
  return parseResponse<T>(res)
}

export async function apiFetchForm<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(buildUrl(path), { credentials: 'include', ...init })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `HTTP ${res.status}`)
  }
  return parseResponse<T>(res)
}
