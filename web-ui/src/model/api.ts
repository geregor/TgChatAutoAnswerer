import { apiFetch } from '../api'
import type { ModelData, SavedPrompt } from './types'

export const listModels = async (): Promise<ModelData[]> => {
  const data = await apiFetch<{ models: ModelData[] }>('/api/models')
  return data.models || []
}

export const createModel = async (payload: Partial<ModelData>) => {
  const data = await apiFetch<{ model: ModelData }>('/api/models', {
    method: 'POST',
    body: JSON.stringify(payload || {}),
    headers: { 'Content-Type': 'application/json' },
  })
  return data.model
}

export const getModel = async (id: string) => {
  const data = await apiFetch<{ model: ModelData }>(`/api/models/${encodeURIComponent(id)}`)
  return data.model
}

export const updateModel = async (id: string, payload: Partial<ModelData>) => {
  const data = await apiFetch<{ model: ModelData }>(`/api/models/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload || {}),
    headers: { 'Content-Type': 'application/json' },
  })
  return data.model
}

export const deleteModel = async (id: string) => {
  await apiFetch(`/api/models/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export const listPrompts = async (id: string): Promise<SavedPrompt[]> => {
  const data = await apiFetch<{ prompts: SavedPrompt[] }>(
    `/api/models/${encodeURIComponent(id)}/prompts`
  )
  return data.prompts || []
}

export const deletePrompt = async (id: string, promptId: string): Promise<SavedPrompt[]> => {
  const data = await apiFetch<{ prompts: SavedPrompt[] }>(
    `/api/models/${encodeURIComponent(id)}/prompts/${encodeURIComponent(promptId)}`,
    { method: 'DELETE' }
  )
  return data.prompts || []
}

export const generateModelOutput = async (
  id: string,
  payload: Record<string, any>
) => {
  const data = await apiFetch<any>(`/api/models/${encodeURIComponent(id)}/generate`, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
    headers: { 'Content-Type': 'application/json' },
  })
  if (data && typeof data === 'object' && 'output' in data) {
    return data.output
  }
  return data
}
