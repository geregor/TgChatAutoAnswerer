import { apiFetch, apiFetchForm } from '../api'
import type { GalleryAsset, PromptBuild, PromptPreset } from './types'

export const listAssets = async (): Promise<GalleryAsset[]> => {
  const data = await apiFetch<{ items: GalleryAsset[] }>('/api/gallery')
  return data.items || []
}

export const uploadAsset = async (file: File): Promise<GalleryAsset> => {
  const formData = new FormData()
  formData.append('file', file, file.name)
  const data = await apiFetchForm<{ item: GalleryAsset }>('/api/gallery/assets', {
    method: 'POST',
    body: formData,
  })
  return data.item
}

export const setPortrait = async (assetId: string, isPortrait: boolean): Promise<GalleryAsset> => {
  const data = await apiFetch<{ item: GalleryAsset }>(`/api/gallery/assets/${encodeURIComponent(assetId)}/portrait`, {
    method: 'PUT',
    body: JSON.stringify({ is_portrait: isPortrait }),
  })
  return data.item
}

export const addTag = async (assetId: string, payload: { type: string; label: string; source?: string }) => {
  const data = await apiFetch<{ item: GalleryAsset }>(`/api/gallery/assets/${encodeURIComponent(assetId)}/tags`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.item
}

export const deleteTag = async (assetId: string, tagId: string) => {
  const data = await apiFetch<{ item: GalleryAsset }>(
    `/api/gallery/assets/${encodeURIComponent(assetId)}/tags/${encodeURIComponent(tagId)}`,
    { method: 'DELETE' }
  )
  return data.item
}

export const updateTag = async (assetId: string, tagId: string, payload: { type: string; label: string }) => {
  const data = await apiFetch<{ item: GalleryAsset }>(
    `/api/gallery/assets/${encodeURIComponent(assetId)}/tags/${encodeURIComponent(tagId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  )
  return data.item
}

export const analyzeAsset = async (assetId: string, payload: { kind: string; model?: string; save?: boolean }) => {
  const data = await apiFetch<{ result: any; item?: GalleryAsset }>(
    `/api/gallery/assets/${encodeURIComponent(assetId)}/analyze`,
    {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }
  )
  return data
}

export const analyzeAssetToPreset = async (
  assetId: string,
  payload: {
    action?: 'preview' | 'accept'
    confirm?: boolean
    draft?: Record<string, any>
    model_id?: string
  }
) => {
  const data = await apiFetch<{
    stage: 'preview' | 'accepted'
    draft?: Record<string, any>
    preset?: PromptPreset
    analysis?: any
    models?: any
  }>(
    `/api/gallery/assets/${encodeURIComponent(assetId)}/analyze_to_preset`,
    {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }
  )
  return data
}

export const listPresets = async (): Promise<PromptPreset[]> => {
  const data = await apiFetch<{ presets: PromptPreset[] }>('/api/prompt/presets')
  return data.presets || []
}

export const deletePreset = async (presetId: string): Promise<void> => {
  await apiFetch<{ ok: boolean }>(`/api/prompt/presets/${encodeURIComponent(presetId)}`, {
    method: 'DELETE',
  })
}

export const updatePreset = async (
  presetId: string,
  payload: { name?: string; description?: string; schema?: Record<string, any> }
): Promise<PromptPreset> => {
  const data = await apiFetch<{ preset: PromptPreset }>(`/api/prompt/presets/${encodeURIComponent(presetId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload || {}),
  })
  return data.preset
}

export const buildPrompt = async (payload: Record<string, any>): Promise<{ prompt: string; build: PromptBuild }> => {
  const data = await apiFetch<{ prompt: string; build: PromptBuild }>('/api/prompt/build', {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  })
  return data
}

export const listBuilds = async (): Promise<PromptBuild[]> => {
  const data = await apiFetch<{ builds: PromptBuild[] }>('/api/prompt/builds')
  return data.builds || []
}

export const generateImageFromBuild = async (buildId: string, payload?: { size?: string; prompt?: string }) => {
  return apiFetch<{
    ok: boolean
    build_id: string
    size: string
    image_model_used?: string
    output_url?: string
    asset?: GalleryAsset
  }>(`/api/prompt/builds/${encodeURIComponent(buildId)}/generate`, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  })
}
