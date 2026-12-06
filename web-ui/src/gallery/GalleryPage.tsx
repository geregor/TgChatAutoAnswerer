import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  addTag,
  analyzeAsset,
  analyzeAssetToPreset,
  buildPrompt,
  deletePreset,
  deleteTag,
  generateImageFromBuild,
  listAssets,
  listBuilds,
  listPresets,
  setPortrait,
  updatePreset,
  updateTag,
  uploadAsset,
} from './api'
import PromptJsonEditor from './PromptJsonEditor'
import { buildPromptTemplateFromPresetContext, interpretPromptInput } from './promptTemplate'
import type { AssetTag, GalleryAsset, PromptBuild, PromptBuildReference, PromptPreset, TagType } from './types'

type Tab = 'builder' | 'storage' | 'plan' | 'history'
type BuildMode = 'refs' | 'text'
type SelectionMap = Record<string, { asset_id: string; tag_id?: string }[]>
const AUTO_VISION_MODEL = 'openrouter/auto'
const PORTRAIT_DESCRIPTION_TAG = 'portrait_desc'
type BuilderOption = { value: string; label: string; assetId: string; assetUrl: string; fileName: string }
type PresetDraft = {
  name: string
  description?: string
  schema?: {
    version?: number
    default_prompt?: string
    sections?: Array<{ key?: string; label?: string; type?: string; tag_type?: string; required?: boolean; max?: number }>
  }
  analysis?: Record<string, any>
}

type PresetSectionDraft = {
  key: string
  label: string
  type: 'portrait' | 'tag'
  tag_types: TagType[]
  required: boolean
  max: number
}

const toLocalDateInput = (date = new Date()) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const normalizeToken = (value: string) => String(value || '').trim().toLowerCase()

const hasWordToken = (value: string, token: string) =>
  normalizeToken(value)
    .split(/[^a-zа-я0-9]+/i)
    .filter(Boolean)
    .includes(normalizeToken(token))

const resolveKnownType = (raw: string): 'portrait' | 'outfit' | 'location' | 'environment' | 'phone' | '' => {
  const value = normalizeToken(raw)
  if (!value) return ''
  if (
    value === 'portrait' ||
    value.includes('appearance') ||
    value.includes('identity') ||
    value.includes('face') ||
    value.includes('внешност') ||
    value.includes('персонаж')
  ) {
    return 'portrait'
  }
  if (
    value === 'outfit' ||
    value.includes('clothing') ||
    value.includes('clothes') ||
    value.includes('accessor') ||
    value.includes('одежд') ||
    value.includes('аксессуар')
  ) {
    return 'outfit'
  }
  if (
    value === 'phone' ||
    value.includes('smartphone') ||
    value.includes('mobile') ||
    value.includes('device') ||
    value.includes('iphone') ||
    value.includes('android') ||
    value.includes('телефон')
  ) {
    return 'phone'
  }
  if (
    value === 'location' ||
    value.includes('background') ||
    value.includes('scene') ||
    value.includes('place') ||
    value.includes('локац') ||
    hasWordToken(value, 'фон')
  ) {
    return 'location'
  }
  if (value === 'environment' || value.includes('surround') || value.includes('окружен')) {
    return 'environment'
  }
  return ''
}

const tagTypes: { value: TagType; label: string }[] = [
  { value: 'outfit', label: 'Одежда' },
  { value: 'location', label: 'Локация' },
  { value: 'environment', label: 'Окружение' },
  { value: 'phone', label: 'Телефон' },
]

const presetSectionTemplates: { id: string; label: string; type: 'portrait' | 'tag'; tagTypes: TagType[] }[] = [
  { id: 'portrait', label: 'Портрет', type: 'portrait', tagTypes: [] },
  { id: 'location', label: 'Локация', type: 'tag', tagTypes: ['location'] },
  { id: 'environment', label: 'Окружение', type: 'tag', tagTypes: ['environment'] },
  { id: 'outfit', label: 'Одежда', type: 'tag', tagTypes: ['outfit'] },
  { id: 'phone', label: 'Телефон', type: 'tag', tagTypes: ['phone'] },
]

const presetSectionDefaultOrder = ['portrait', 'location', 'environment', 'outfit', 'phone']

function AssetCard({
  asset,
  presetSourceNames,
  onTogglePortrait,
  onAnalyze,
  onAnalyzeToPreset,
  onSavePortraitDescription,
  onAddManualTag,
  onDeleteTag,
  onUpdateTag,
  savingPortraitDescription,
  analyzingOutfit,
  analyzingLocation,
  analyzingEnvironment,
  analyzingPreset,
}: {
  asset: GalleryAsset
  presetSourceNames: string[]
  onTogglePortrait: (assetId: string, next: boolean) => void
  onAnalyze: (assetId: string, kind: TagType) => void
  onAnalyzeToPreset: (assetId: string) => void
  onSavePortraitDescription: (assetId: string, description: string) => Promise<void> | void
  onAddManualTag: (assetId: string, type: TagType, label: string) => void
  onDeleteTag: (assetId: string, tagId: string) => void
  onUpdateTag: (assetId: string, tagId: string, type: TagType, label: string) => void
  savingPortraitDescription: boolean
  analyzingOutfit: boolean
  analyzingLocation: boolean
  analyzingEnvironment: boolean
  analyzingPreset: boolean
}) {
  const [manualType, setManualType] = useState<TagType>('outfit')
  const [manualLabel, setManualLabel] = useState('')
  const [editingTagId, setEditingTagId] = useState('')
  const [editingType, setEditingType] = useState<TagType>('outfit')
  const [editingLabel, setEditingLabel] = useState('')
  const portraitDescriptionTag =
    (asset.tags || []).find((tag) => normalizeToken(String(tag.type || '')) === PORTRAIT_DESCRIPTION_TAG) || null
  const [portraitDescription, setPortraitDescription] = useState(String(portraitDescriptionTag?.label || ''))
  const visibleTags = (asset.tags || []).filter((tag) => normalizeToken(String(tag.type || '')) !== PORTRAIT_DESCRIPTION_TAG)
  const isPortrait = !!asset.is_portrait
  const analyzingAny = analyzingOutfit || analyzingLocation || analyzingEnvironment || analyzingPreset

  useEffect(() => {
    setPortraitDescription(String(portraitDescriptionTag?.label || ''))
  }, [asset.id, portraitDescriptionTag?.id, portraitDescriptionTag?.label])

  return (
    <div className="ref-card">
      {asset.url && <img src={asset.url} alt={asset.original_name || asset.id} />}
      {presetSourceNames.length > 0 && (
        <div className="preset-source-badges">
          <span className="chat-meta">Пресеты из этого фото:</span>
          <div className="tag-list">
            {presetSourceNames.map((presetName) => (
              <span className="tag" key={`${asset.id}-preset-source-${presetName}`}>
                {presetName}
              </span>
            ))}
          </div>
        </div>
      )}
      <div className="tag-list">
        {visibleTags.map((tag) => (
          <div className={`asset-tag-item ${editingTagId === tag.id ? 'editing' : ''}`} key={tag.id}>
            {editingTagId === tag.id ? (
              <>
                <select value={editingType} onChange={(event) => setEditingType(event.target.value as TagType)}>
                  {tagTypes.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
                <textarea
                  className="asset-tag-edit-textarea"
                  value={editingLabel}
                  rows={3}
                  onChange={(event) => setEditingLabel(event.target.value)}
                />
                <div className="asset-tag-edit-actions">
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                      if (!editingLabel.trim()) return
                      onUpdateTag(asset.id, tag.id, editingType, editingLabel.trim())
                      setEditingTagId('')
                    }}
                  >
                    Сохранить
                  </button>
                  <button type="button" className="link-button" onClick={() => setEditingTagId('')}>
                    Отмена
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="asset-tag-text">{tag.type}: {tag.label}</span>
                <div className="asset-tag-actions">
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                      setEditingTagId(tag.id)
                      setEditingType(tag.type as TagType)
                      setEditingLabel(tag.label)
                    }}
                  >
                    Ред.
                  </button>
                  <button type="button" className="link-button" onClick={() => onDeleteTag(asset.id, tag.id)}>
                    ×
                  </button>
                </div>
              </>
            )}
          </div>
        ))}
        {visibleTags.length === 0 && <span className="tag">Без тегов</span>}
      </div>
      {isPortrait && (
        <div className="portrait-description-editor">
          <label>Описание портрета</label>
          <textarea
            rows={3}
            value={portraitDescription}
            onChange={(event) => setPortraitDescription(event.target.value)}
            placeholder="Добавьте короткое описание внешности для портретного референса"
          />
          <button
            type="button"
            className="button secondary"
            disabled={savingPortraitDescription}
            onClick={() => void onSavePortraitDescription(asset.id, portraitDescription)}
          >
            {savingPortraitDescription ? 'Сохранение...' : 'Сохранить описание'}
          </button>
        </div>
      )}
      <div className="input-row">
        <select value={manualType} onChange={(event) => setManualType(event.target.value as TagType)}>
          {tagTypes.map((tag) => (
            <option key={tag.value} value={tag.value}>
              {tag.label}
            </option>
          ))}
        </select>
        <input
          value={manualLabel}
          onChange={(event) => setManualLabel(event.target.value)}
          placeholder="Ручной тег"
        />
        <button
          className="button secondary"
          onClick={() => {
            if (!manualLabel.trim()) return
            onAddManualTag(asset.id, manualType, manualLabel.trim())
            setManualLabel('')
          }}
        >
          Добавить
        </button>
      </div>
      <div className="prompt-actions">
        <button className={`button ${isPortrait ? 'primary' : 'secondary'}`} onClick={() => onTogglePortrait(asset.id, !isPortrait)}>
          {isPortrait ? 'Портрет: да' : 'Портрет: нет'}
        </button>
        <button className="button secondary" onClick={() => onAnalyze(asset.id, 'outfit')} disabled={analyzingAny}>
          {analyzingOutfit ? 'Анализ одежды...' : 'Анализ: одежда'}
        </button>
        <button className="button secondary" onClick={() => onAnalyze(asset.id, 'location')} disabled={analyzingAny}>
          {analyzingLocation ? 'Анализ локации...' : 'Анализ: локация'}
        </button>
        <button className="button secondary" onClick={() => onAnalyze(asset.id, 'environment')} disabled={analyzingAny}>
          {analyzingEnvironment ? 'Анализ окружения...' : 'Анализ: окружение'}
        </button>
        <button className="button secondary" onClick={() => onAnalyzeToPreset(asset.id)} disabled={analyzingAny}>
          {analyzingPreset ? 'Создаю пресет...' : 'Анализ в пресет'}
        </button>
      </div>
      {analyzingAny && (
        <div className="chat-meta loading-row asset-analyze-status">
          <span className="spinner"></span>
          {analyzingPreset
            ? 'LLM формирует пресет...'
            : (analyzingOutfit
              ? 'LLM анализирует одежду...'
              : (analyzingLocation
                ? 'LLM анализирует локацию...'
                : 'LLM анализирует окружение...'))}
        </div>
      )}
      <div className="prompt-notes">
        <span>{asset.original_name || asset.file_name}</span>
        <span>{asset.created_at ? new Date(asset.created_at).toLocaleString() : ''}</span>
      </div>
    </div>
  )
}

export default function GalleryPage() {
  const [tab, setTab] = useState<Tab>('builder')
  const [assets, setAssets] = useState<GalleryAsset[]>([])
  const [presets, setPresets] = useState<PromptPreset[]>([])
  const [builds, setBuilds] = useState<PromptBuild[]>([])
  const [activePresetId, setActivePresetId] = useState('')
  const [userPrompt, setUserPrompt] = useState('')
  const [buildTitle, setBuildTitle] = useState('')
  const [buildMode, setBuildMode] = useState<BuildMode>('refs')
  const [buildResult, setBuildResult] = useState('')
  const [buildBusy, setBuildBusy] = useState(false)
  const [planBusy, setPlanBusy] = useState(false)
  const [planDate, setPlanDate] = useState(toLocalDateInput())
  const [planCount, setPlanCount] = useState('8')
  const [planProgress, setPlanProgress] = useState('')
  const [copyStatusByBuild, setCopyStatusByBuild] = useState<Record<string, string>>({})
  const [generateStatusByBuild, setGenerateStatusByBuild] = useState<Record<string, string>>({})
  const [generatingByBuild, setGeneratingByBuild] = useState<Record<string, boolean>>({})
  const [generateSizeByBuild, setGenerateSizeByBuild] = useState<Record<string, string>>({})
  const [assetsBusy, setAssetsBusy] = useState(false)
  const [error, setError] = useState('')
  const [selections, setSelections] = useState<SelectionMap>({})
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([])
  const [assetFilterTypes, setAssetFilterTypes] = useState<string[]>([])
  const [openOptionsBySection, setOpenOptionsBySection] = useState<Record<string, boolean>>({})
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [uploadDragActive, setUploadDragActive] = useState(false)
  const [uploadLabel, setUploadLabel] = useState('Перетащите фото сюда или выберите файлы')
  const [analyzingByAssetKind, setAnalyzingByAssetKind] = useState<Record<string, boolean>>({})
  const [analyzingPresetByAsset, setAnalyzingPresetByAsset] = useState<Record<string, boolean>>({})
  const [savingPortraitDescByAsset, setSavingPortraitDescByAsset] = useState<Record<string, boolean>>({})
  const [presetDraft, setPresetDraft] = useState<PresetDraft | null>(null)
  const [presetDraftAssetId, setPresetDraftAssetId] = useState('')
  const [presetDraftBusy, setPresetDraftBusy] = useState(false)
  const [presetDeleteBusy, setPresetDeleteBusy] = useState(false)
  const [presetSchemaBusy, setPresetSchemaBusy] = useState(false)
  const [presetSectionDrafts, setPresetSectionDrafts] = useState<PresetSectionDraft[]>([])
  const [newSectionTemplateId, setNewSectionTemplateId] = useState('portrait')
  const [presetPickerOpen, setPresetPickerOpen] = useState(false)
  const [hoveredPresetId, setHoveredPresetId] = useState('')
  const [presetMenuPos, setPresetMenuPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const [lastBuild, setLastBuild] = useState<PromptBuild | null>(null)
  const buildResultRef = useRef<HTMLDivElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const presetPickerRef = useRef<HTMLDivElement | null>(null)
  const presetPickerTriggerRef = useRef<HTMLButtonElement | null>(null)

  const activePreset = useMemo(
    () => presets.find((preset) => preset.id === activePresetId) || presets[0],
    [presets, activePresetId]
  )
  const promptInputState = useMemo(() => interpretPromptInput(userPrompt), [userPrompt])
  const promptEditorFallback = useMemo(
    () =>
      activePreset
        ? buildPromptTemplateFromPresetContext({
            preset: activePreset,
            assets,
            selections,
            title: buildTitle || activePreset.name || 'Auto JSON prompt',
            userPrompt: userPrompt.trim() && !userPrompt.trim().startsWith('{') ? userPrompt.trim() : '',
          })
        : null,
    [activePreset, assets, selections, buildTitle, userPrompt]
  )
  const selectedAssets = useMemo(
    () => assets.filter((asset) => selectedAssetIds.includes(asset.id)),
    [assets, selectedAssetIds]
  )
  const presetNamesBySourceAsset = useMemo(() => {
    const map: Record<string, string[]> = {}
    presets.forEach((preset) => {
      const schema = (preset.schema || {}) as Record<string, any>
      const sourceAssetId = String(
        schema.pose_ref_asset_id || schema.source_asset_id || schema.preset_source_asset_id || ''
      ).trim()
      const presetName = String(preset.name || preset.id || '').trim()
      if (!sourceAssetId || !presetName) return
      const current = map[sourceAssetId] || []
      if (!current.includes(presetName)) {
        current.push(presetName)
      }
      map[sourceAssetId] = current
    })
    Object.keys(map).forEach((assetId) => {
      map[assetId].sort((a, b) => a.localeCompare(b, 'ru'))
    })
    return map
  }, [presets])
  const presetPreviewById = useMemo(() => {
    const byId: Record<string, { url: string; name: string }> = {}
    presets.forEach((preset) => {
      const schema = (preset.schema || {}) as Record<string, any>
      const sourceAssetId = String(
        schema.pose_ref_asset_id || schema.source_asset_id || schema.preset_source_asset_id || ''
      ).trim()
      if (!sourceAssetId) return
      const sourceAsset = assets.find((asset) => asset.id === sourceAssetId)
      if (!sourceAsset?.url) return
      byId[preset.id] = {
        url: sourceAsset.url,
        name: sourceAsset.original_name || sourceAsset.file_name || sourceAsset.id,
      }
    })
    return byId
  }, [presets, assets])
  const hoveredPreset = useMemo(() => {
    if (!presetPickerOpen) return null
    const targetId = hoveredPresetId || activePreset?.id || ''
    return presets.find((preset) => preset.id === targetId) || null
  }, [presetPickerOpen, hoveredPresetId, activePreset?.id, presets])
  const availableAssetFilterTypes = useMemo(() => {
    const bucket = new Set<string>()
    assets.forEach((asset) => {
      if (asset.is_portrait) bucket.add('portrait')
      ;(asset.tags || []).forEach((tag) => {
        const normalized = String(tag.type || '').trim().toLowerCase()
        if (normalized) bucket.add(normalized)
      })
    })
    return Array.from(bucket).sort((a, b) => a.localeCompare(b))
  }, [assets])
  const filteredAssets = useMemo(() => {
    if (!assetFilterTypes.length) return assets
    return assets.filter((asset) => {
      if (assetFilterTypes.includes('portrait') && asset.is_portrait) return true
      return (asset.tags || []).some((tag) => assetFilterTypes.includes(String(tag.type || '').trim().toLowerCase()))
    })
  }, [assets, assetFilterTypes])
  const activeAnalyzeCount = useMemo(
    () => Object.keys(analyzingByAssetKind).length + Object.keys(analyzingPresetByAsset).length,
    [analyzingByAssetKind, analyzingPresetByAsset]
  )
  const planBuilds = useMemo(() => {
    return builds.filter((build) => {
      const payload = build.payload || {}
      const meta = (payload.meta || {}) as Record<string, any>
      const isPlan = meta.is_plan === true || meta.is_plan === 'true' || Boolean(meta.plan_date)
      const dateValue = String(meta.plan_date || '')
      return isPlan && dateValue === planDate
    })
  }, [builds, planDate])

  useEffect(() => {
    const init = async () => {
      const [presetList, assetList, buildList] = await Promise.all([listPresets(), listAssets(), listBuilds()])
      setPresets(presetList)
      setAssets(assetList)
      setBuilds(buildList)
      setActivePresetId((prev) => prev || presetList[0]?.id || '')
    }
    init().catch((err: any) => setError(err?.message || 'Ошибка загрузки'))
  }, [])

  useEffect(() => {
    const presetPrompt = String(activePreset?.schema?.default_prompt || '').trim()
    setUserPrompt(presetPrompt)
  }, [activePreset?.id, activePreset?.schema?.default_prompt])

  useEffect(() => {
    const sectionsRaw = Array.isArray(activePreset?.schema?.sections) ? activePreset?.schema?.sections : []
    const nextDrafts = sectionsRaw
      .map((section: any): PresetSectionDraft | null => {
        const key = String(section?.key || '').trim()
        if (!key) return null
        const type = section?.type === 'portrait' ? 'portrait' : 'tag'
        const rawTagTypes = Array.isArray(section?.tag_types) ? section.tag_types : []
        const singleTagType = String(section?.tag_type || '').trim()
        const mergedTypes = [
          ...rawTagTypes.map((value: any) => String(value || '').trim()).filter(Boolean),
          ...(singleTagType ? [singleTagType] : []),
        ]
        return {
          key,
          label: String(section?.label || key),
          type,
          tag_types: Array.from(new Set(mergedTypes)) as TagType[],
          required: Boolean(section?.required),
          max: Math.max(1, Number(section?.max || 1)),
        }
      })
      .filter((item): item is PresetSectionDraft => !!item)
    setPresetSectionDrafts(nextDrafts)
  }, [activePreset?.id, activePreset?.schema?.sections])

  useEffect(() => {
    setSelectedAssetIds((prev) => prev.filter((id) => assets.some((asset) => asset.id === id)))
  }, [assets])

  useEffect(() => {
    if (!presetPickerOpen) return
    const updateMenuPos = () => {
      const rect = presetPickerTriggerRef.current?.getBoundingClientRect()
      if (!rect) return
      setPresetMenuPos({
        top: rect.bottom + 6,
        left: rect.left,
        width: Math.min(420, rect.width),
      })
    }
    updateMenuPos()
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (presetPickerRef.current?.contains(target)) return
      setPresetPickerOpen(false)
      setHoveredPresetId('')
    }
    const onWindowChange = () => updateMenuPos()
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('resize', onWindowChange)
    window.addEventListener('scroll', onWindowChange, true)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('resize', onWindowChange)
      window.removeEventListener('scroll', onWindowChange, true)
    }
  }, [presetPickerOpen])

  const reloadAssets = async () => {
    setAssetsBusy(true)
    try {
      const list = await listAssets()
      setAssets(list)
    } catch (err: any) {
      setError(err?.message || 'Ошибка загрузки')
    } finally {
      setAssetsBusy(false)
    }
  }

  const reloadBuilds = async () => {
    const list = await listBuilds()
    setBuilds(list)
  }

  const handleUpload = async (files: FileList | null) => {
    if (!files || !files.length) return
    if (files.length === 1) {
      setUploadLabel(files[0].name || 'Файл выбран')
    } else {
      setUploadLabel(`${files.length} файлов`)
    }
    setAssetsBusy(true)
    try {
      for (const file of Array.from(files)) {
        await uploadAsset(file)
      }
      await reloadAssets()
    } catch (err: any) {
      setError(err?.message || 'Не удалось загрузить')
    } finally {
      setAssetsBusy(false)
    }
  }

  const handleUploadDrop = async (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (assetsBusy) return
    setUploadDragActive(false)
    await handleUpload(event.dataTransfer.files)
  }

  const handleUploadDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (assetsBusy) return
    if (!uploadDragActive) setUploadDragActive(true)
  }

  const handleUploadDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (assetsBusy) return
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setUploadDragActive(false)
  }

  const openFileDialog = () => {
    if (assetsBusy) return
    fileInputRef.current?.click()
  }

  const handleDropzoneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    openFileDialog()
  }

  const handlePortraitToggle = async (assetId: string, next: boolean) => {
    try {
      await setPortrait(assetId, next)
      await reloadAssets()
      setError('')
    } catch (err: any) {
      setError(err?.message || 'Не удалось обновить')
    }
  }

  const handleAnalyze = async (assetId: string, kind: TagType) => {
    const key = `${assetId}:${kind}`
    setAnalyzingByAssetKind((prev) => ({ ...prev, [key]: true }))
    try {
      await analyzeAsset(assetId, { kind, model: AUTO_VISION_MODEL, save: true })
      await reloadAssets()
      setError('')
    } catch (err: any) {
      const raw = String(err?.message || 'Ошибка анализа')
      if (raw.includes('No endpoints found that support image input')) {
        setError('Для этого запроса OpenRouter не нашел vision endpoint. Проверь доступность модели и баланс аккаунта.')
        return
      }
      setError(raw)
    } finally {
      setAnalyzingByAssetKind((prev) => {
        if (!prev[key]) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
    }
  }

  const parseApiError = (err: any, fallback: string) => {
    const raw = String(err?.message || fallback)
    if (raw.includes('"detail":"Not Found"') || raw.includes('{"detail":"Not Found"}')) {
      return 'Endpoint не найден (404). Скорее всего backend не перезапущен после обновления API. Перезапусти сервер.'
    }
    if (raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw)
        if (parsed?.detail) {
          return String(parsed.detail)
        }
      } catch {
        // keep raw
      }
    }
    return raw
  }

  const requestPresetDraft = async (assetId: string) => {
    setAnalyzingPresetByAsset((prev) => ({ ...prev, [assetId]: true }))
    setPresetDraftBusy(true)
    try {
      const data = await analyzeAssetToPreset(assetId, { action: 'preview' })
      const nextDraft = (data?.draft || null) as PresetDraft | null
      if (!nextDraft) {
        throw new Error('Не удалось получить черновик пресета.')
      }
      setPresetDraft(nextDraft)
      setPresetDraftAssetId(assetId)
      setError('')
    } catch (err: any) {
      setError(parseApiError(err, 'Ошибка анализа в пресет'))
    } finally {
      setPresetDraftBusy(false)
      setAnalyzingPresetByAsset((prev) => {
        if (!prev[assetId]) return prev
        const next = { ...prev }
        delete next[assetId]
        return next
      })
    }
  }

  const handleAnalyzeToPreset = async (assetId: string) => {
    await requestPresetDraft(assetId)
  }

  const handleRegeneratePresetDraft = async () => {
    if (!presetDraftAssetId) return
    await requestPresetDraft(presetDraftAssetId)
  }

  const handleAcceptPresetDraft = async () => {
    if (!presetDraftAssetId || !presetDraft) return
    setPresetDraftBusy(true)
    try {
      const data = await analyzeAssetToPreset(presetDraftAssetId, {
        action: 'accept',
        confirm: true,
        draft: presetDraft as unknown as Record<string, any>,
      })
      const presetList = await listPresets()
      await reloadAssets()
      setPresets(presetList)
      if (data?.preset?.id) {
        setActivePresetId(data.preset.id)
        const autoTemplate = buildPromptTemplateFromPresetContext({
          preset: data.preset,
          assets,
          selections: {},
          title: data.preset.name || 'Auto JSON prompt',
        })
        setUserPrompt(JSON.stringify(autoTemplate, null, 2))
      }
      setPresetDraft(null)
      setPresetDraftAssetId('')
      setTab('builder')
      setError('')
    } catch (err: any) {
      setError(parseApiError(err, 'Ошибка сохранения пресета'))
    } finally {
      setPresetDraftBusy(false)
    }
  }

  const handleCancelPresetDraft = () => {
    setPresetDraft(null)
    setPresetDraftAssetId('')
  }

  const handleDeletePreset = async () => {
    if (!activePreset?.id) return
    const presetName = String(activePreset.name || activePreset.id)
    const confirmed = window.confirm(`Удалить пресет "${presetName}"?`)
    if (!confirmed) return
    setPresetDeleteBusy(true)
    try {
      await deletePreset(activePreset.id)
      const nextPresets = await listPresets()
      setPresets(nextPresets)
      setSelections({})
      setOpenOptionsBySection({})
      setUserPrompt('')
      setActivePresetId((prev) => {
        if (nextPresets.some((preset) => preset.id === prev)) return prev
        return nextPresets[0]?.id || ''
      })
      setError('')
    } catch (err: any) {
      setError(parseApiError(err, 'Не удалось удалить пресет'))
    } finally {
      setPresetDeleteBusy(false)
    }
  }

  const handleAddManualTag = async (assetId: string, type: TagType, label: string) => {
    try {
      await addTag(assetId, { type, label, source: 'manual' })
      await reloadAssets()
      setError('')
    } catch (err: any) {
      setError(err?.message || 'Не удалось добавить тег')
    }
  }

  const handleDeleteTag = async (assetId: string, tagId: string) => {
    try {
      await deleteTag(assetId, tagId)
      await reloadAssets()
      setError('')
    } catch (err: any) {
      setError(err?.message || 'Не удалось удалить тег')
    }
  }

  const handleUpdateTag = async (assetId: string, tagId: string, type: TagType, label: string) => {
    try {
      await updateTag(assetId, tagId, { type, label })
      await reloadAssets()
      setError('')
    } catch (err: any) {
      setError(err?.message || 'Не удалось обновить тег')
    }
  }

  const handleSavePortraitDescription = async (assetId: string, description: string) => {
    const asset = assets.find((item) => item.id === assetId)
    if (!asset) return
    const existingTag = (asset.tags || []).find((tag) => normalizeToken(String(tag.type || '')) === PORTRAIT_DESCRIPTION_TAG)
    const nextLabel = String(description || '').trim()
    setSavingPortraitDescByAsset((prev) => ({ ...prev, [assetId]: true }))
    try {
      if (existingTag) {
        const currentLabel = String(existingTag.label || '').trim()
        if (!nextLabel) {
          await deleteTag(assetId, existingTag.id)
        } else if (currentLabel !== nextLabel) {
          await updateTag(assetId, existingTag.id, { type: PORTRAIT_DESCRIPTION_TAG, label: nextLabel })
        }
      } else if (nextLabel) {
        await addTag(assetId, { type: PORTRAIT_DESCRIPTION_TAG, label: nextLabel, source: 'manual' })
      }
      await reloadAssets()
      setError('')
    } catch (err: any) {
      setError(err?.message || 'Не удалось сохранить описание портрета')
    } finally {
      setSavingPortraitDescByAsset((prev) => {
        if (!prev[assetId]) return prev
        const next = { ...prev }
        delete next[assetId]
        return next
      })
    }
  }

  const handleSelection = (sectionKey: string, value: string, maxItems = 1) => {
    if (!value) return
    const [assetId, tagId] = value.split(':')
    const nextItem = { asset_id: assetId, tag_id: tagId || undefined }
    setSelections((prev) => {
      const current = prev[sectionKey] || []
      const exists = current.some((item) => item.asset_id === nextItem.asset_id && item.tag_id === nextItem.tag_id)
      if (exists) {
        return { ...prev, [sectionKey]: current.filter((item) => !(item.asset_id === nextItem.asset_id && item.tag_id === nextItem.tag_id)) }
      }
      const merged = [...current, nextItem]
      const limited = maxItems > 0 ? merged.slice(-maxItems) : merged
      return { ...prev, [sectionKey]: limited }
    })
    if (maxItems === 1) {
      setOpenOptionsBySection((prev) => ({ ...prev, [sectionKey]: false }))
    }
  }

  const removeSelectionItem = (sectionKey: string, index: number) => {
    setSelections((prev) => {
      const current = prev[sectionKey] || []
      const next = current.filter((_, idx) => idx !== index)
      return { ...prev, [sectionKey]: next }
    })
  }

  const buildOptions = (
    sectionType: string,
    tagType?: TagType,
    tagTypes?: TagType[],
    hints?: string[],
    sourceAssetsArg?: GalleryAsset[]
  ): BuilderOption[] => {
    const defaultPool = assets
    const pool = sourceAssetsArg || defaultPool
    const candidates: string[] = [sectionType, ...(tagTypes || []), ...(tagType ? [tagType] : []), ...(hints || [])]
    const mapped = candidates
      .map((value) => resolveKnownType(String(value || '')))
      .filter((value) => value !== '')
    const portraitMode = mapped.includes('portrait')
    if (portraitMode) {
      return pool
        .filter((asset) => asset.is_portrait)
        .map((asset) => ({
          value: `${asset.id}:`,
          label: `portrait (${asset.original_name || asset.file_name || asset.id})`,
          assetId: asset.id,
          assetUrl: asset.url || '',
          fileName: asset.original_name || asset.file_name || asset.id,
        }))
    }
    const mappedTags = mapped.filter((value) => value !== 'portrait')
    const rawTagTypes = tagTypes?.length ? tagTypes : (tagType ? [tagType] : [])
    const fallbackRaw = rawTagTypes.map((value) => normalizeToken(String(value || ''))).filter(Boolean)
    const effectiveTagTypes = (mappedTags.length ? mappedTags : fallbackRaw) as TagType[]
    if (!effectiveTagTypes.length && normalizeToken(sectionType) === 'tag') {
      return []
    }
    return pool.flatMap((asset) =>
      (asset.tags || [])
        .filter((tag) => {
          if (!effectiveTagTypes.length) return true
          const normalizedTag = normalizeToken(String(tag.type || ''))
          return effectiveTagTypes.includes(normalizedTag as TagType)
        })
        .map((tag) => ({
          value: `${asset.id}:${tag.id}`,
          label: `${tag.label} (${asset.original_name || asset.file_name || asset.id})`,
          assetId: asset.id,
          assetUrl: asset.url || '',
          fileName: asset.original_name || asset.file_name || asset.id,
        }))
    )
  }

  const buildSectionOptions = (section: any, sourceAssets: GalleryAsset[]): BuilderOption[] => {
    return buildOptions(
      String(section?.type || 'tag'),
      section?.tag_type,
      section?.tag_types,
      [String(section?.key || ''), String(section?.label || '')],
      sourceAssets
    )
  }

  const randomize = <T,>(list: T[]): T[] => {
    const next = [...list]
    for (let i = next.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1))
      const tmp = next[i]
      next[i] = next[j]
      next[j] = tmp
    }
    return next
  }

  const buildRandomSelectionsForPreset = (preset: PromptPreset): SelectionMap | null => {
    const schemaSections = Array.isArray(preset.schema?.sections) ? preset.schema?.sections : []
    if (!schemaSections?.length) return null
    const next: SelectionMap = {}
    for (const section of schemaSections) {
      const options = buildSectionOptions(section, assets)
      const required = Boolean(section.required)
      if (required && options.length === 0) {
        return null
      }
      if (options.length === 0) {
        next[section.key] = []
        continue
      }
      // Optional sections can be skipped to keep daily plans varied.
      if (!required && Math.random() < 0.2) {
        next[section.key] = []
        continue
      }
      const maxItems = Math.max(1, Number(section.max || 1))
      const pickCount = Math.min(maxItems, 1)
      const chosen = randomize(options).slice(0, pickCount)
      next[section.key] = chosen.map((opt) => {
        const [assetId, tagId] = opt.value.split(':')
        return { asset_id: assetId, tag_id: tagId || undefined }
      })
    }
    return next
  }

  const buildComboKey = (presetId: string, map: SelectionMap): string => {
    const sections = Object.keys(map).sort()
    const payload = sections
      .map((sectionKey) => {
        const items = map[sectionKey] || []
        const normalized = items
          .map((item) => `${item.asset_id}:${item.tag_id || ''}`)
          .sort()
          .join('|')
        return `${sectionKey}=${normalized}`
      })
      .join(';')
    return `${presetId}::${payload}`
  }

  const parsePlanCount = () => {
    const parsed = Number(String(planCount || '').trim())
    if (!Number.isFinite(parsed)) return 8
    return Math.max(1, Math.min(30, Math.round(parsed)))
  }

  const resolveBuildImageSize = (build: PromptBuild) => {
    const manual = String(generateSizeByBuild[build.id] || '').trim()
    if (manual) return manual
    const note = String(build.payload?.preset_format_note || '').trim()
    if (note.includes('9:16')) return '1536*2736'
    if (note.includes('4:5')) return '1536*1920'
    if (note.includes('3:4')) return '1536*2048'
    return '1664*2432'
  }

  const handleGenerateFromBuild = async (build: PromptBuild) => {
    if (!build?.id) return
    const size = resolveBuildImageSize(build)
    setGeneratingByBuild((prev) => ({ ...prev, [build.id]: true }))
    setGenerateStatusByBuild((prev) => ({ ...prev, [build.id]: 'Генерирую изображение...' }))
    try {
      const result = await generateImageFromBuild(build.id, { size })
      await reloadAssets()
      const imageModelUsed = String(result?.image_model_used || '').trim()
      setGenerateStatusByBuild((prev) => ({
        ...prev,
        [build.id]: imageModelUsed
          ? `Готово. Фото добавлено в Assets с тегом "generated". Модель: ${imageModelUsed}.`
          : 'Готово. Фото добавлено в Assets с тегом "generated".',
      }))
      setError('')
    } catch (err: any) {
      setGenerateStatusByBuild((prev) => ({ ...prev, [build.id]: '' }))
      setError(err?.message || 'Не удалось сгенерировать изображение')
    } finally {
      setGeneratingByBuild((prev) => {
        if (!prev[build.id]) return prev
        const next = { ...prev }
        delete next[build.id]
        return next
      })
    }
  }

  const extractBuildRefs = (build: PromptBuild): PromptBuildReference[] => {
    const refs = (build.payload?.references || []) as PromptBuildReference[]
    return [...refs]
      .filter((ref) => ref && ref.asset_id)
      .sort((a, b) => Number(a.ref_index || 0) - Number(b.ref_index || 0))
  }

  const writeBlobToClipboard = async (blob: Blob, mime: string) => {
    const ClipboardItemClass = (window as any).ClipboardItem
    const item = new ClipboardItemClass({ [mime]: blob })
    await navigator.clipboard.write([item])
  }

  const convertBlobToPng = async (blob: Blob): Promise<Blob> => {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob)
      try {
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('Canvas is not available')
        ctx.drawImage(bitmap, 0, 0)
        const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
        if (!pngBlob) throw new Error('PNG conversion failed')
        return pngBlob
      } finally {
        bitmap.close()
      }
    }

    const objectUrl = URL.createObjectURL(blob)
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image()
        img.onload = () => resolve(img)
        img.onerror = () => reject(new Error('Image decode failed'))
        img.src = objectUrl
      })
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth || image.width
      canvas.height = image.naturalHeight || image.height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas is not available')
      ctx.drawImage(image, 0, 0)
      const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!pngBlob) throw new Error('PNG conversion failed')
      return pngBlob
    } finally {
      URL.revokeObjectURL(objectUrl)
    }
  }

  const copyAssetImage = async (asset: GalleryAsset) => {
    if (!asset.url) {
      throw new Error('У референса нет URL файла.')
    }
    const ClipboardItemClass = (window as any).ClipboardItem
    if (!navigator.clipboard || !ClipboardItemClass) {
      throw new Error('Буфер обмена для изображений недоступен в этом браузере.')
    }
    const response = await fetch(asset.url, { credentials: 'include' })
    if (!response.ok) {
      throw new Error('Не удалось получить файл изображения.')
    }
    const blob = await response.blob()
    const sourceMime = (blob.type || '').toLowerCase() || 'image/png'

    try {
      await writeBlobToClipboard(blob, sourceMime)
      return
    } catch (err: any) {
      const message = String(err?.message || '').toLowerCase()
      const isMimeUnsupported = message.includes('not supported') || message.includes('image/jpeg')
      if (!isMimeUnsupported) {
        throw err
      }
    }

    const pngBlob = await convertBlobToPng(blob)
    await writeBlobToClipboard(pngBlob, 'image/png')
  }

  const getRefMarker = (ref: PromptBuildReference, index: number) => Number(ref.ref_index || 0) || (index + 1)

  const getRefPhotoLabel = (ref: PromptBuildReference, index: number) => {
    const marker = getRefMarker(ref, index)
    const sectionLabel = String(ref.label || '').trim()
    if (sectionLabel) return `Фото ${sectionLabel}`
    const rawType = normalizeToken(String(ref.tag_type || ref.type || ''))
    if (rawType === 'portrait' || ref.is_portrait) return 'Фото Портрет'
    const known = tagTypes.find((row) => normalizeToken(String(row.value)) === rawType)
    if (known) return `Фото ${known.label}`
    return `Фото REF ${marker}`
  }

  const buildCopyMenuItems = (build: PromptBuild) => {
    return extractBuildRefs(build).map((ref, index) => ({
      ref,
      marker: getRefMarker(ref, index),
      label: getRefPhotoLabel(ref, index),
    }))
  }

  const handleCopyBuildPhoto = async (build: PromptBuild, ref: PromptBuildReference, index: number) => {
    const asset = assets.find((row) => row.id === ref.asset_id)
    if (!asset) {
      setError('Не удалось найти фото для выбранного REF.')
      return
    }
    try {
      await copyAssetImage(asset)
      const marker = getRefMarker(ref, index)
      const label = getRefPhotoLabel(ref, index)
      setCopyStatusByBuild((prev) => ({ ...prev, [build.id]: `Скопировано: ${label} [REF ${marker}]` }))
      setError('')
    } catch (err: any) {
      setCopyStatusByBuild((prev) => ({ ...prev, [build.id]: '' }))
      setError(err?.message || 'Не удалось скопировать фото в буфер обмена.')
    }
  }

  const handleCopyPlanPrompt = async (build: PromptBuild) => {
    try {
      await navigator.clipboard.writeText(String(build.prompt_text || '').trim())
      setCopyStatusByBuild((prev) => ({ ...prev, [build.id]: 'Промпт скопирован' }))
    } catch {
      setCopyStatusByBuild((prev) => ({ ...prev, [build.id]: '' }))
      setError('Не удалось скопировать текст промпта.')
    }
  }

  const handleGenerateDayPlan = async () => {
    if (!presets.length) {
      setError('Нет доступных пресетов.')
      return
    }
    if (!assets.length) {
      setError('Нет загруженных фотографий в хранилище.')
      return
    }
    const desiredCount = parsePlanCount()
    const presetPool = randomize(presets.filter((preset) => (preset.schema?.sections || []).length > 0))
    if (!presetPool.length) {
      setError('У пресетов отсутствуют секции подбора референсов.')
      return
    }

    setPlanBusy(true)
    setPlanProgress('Подготовка...')
    setError('')
    const usedCombinations = new Set<string>()
    let created = 0
    let attempts = 0
    const maxAttempts = desiredCount * 12

    try {
      while (created < desiredCount && attempts < maxAttempts) {
        attempts += 1
        const preset = presetPool[(attempts - 1) % presetPool.length]
        const selectionsForPreset = buildRandomSelectionsForPreset(preset)
        if (!selectionsForPreset) continue
        const comboKey = buildComboKey(preset.id, selectionsForPreset)
        if (usedCombinations.has(comboKey)) continue
        usedCombinations.add(comboKey)

        const promptText =
          String(preset.schema?.default_prompt || '').trim() ||
          'Сформируй детальный промпт для генерации фото на основе выбранных референсов.'

        const planIndex = created + 1
        setPlanProgress(`Генерирую ${planIndex}/${desiredCount}...`)
        await buildPrompt({
          preset_id: preset.id,
          title: `План ${planDate} · ${preset.name} · ${planIndex}`,
          prompt: promptText,
          selections: selectionsForPreset,
          meta: {
            is_plan: true,
            plan_date: planDate,
            plan_index: planIndex,
            preset_name: preset.name,
          },
        })
        created += 1
      }
      await reloadBuilds()
      if (created === 0) {
        setPlanProgress('')
        setError('Не удалось собрать план: не хватает подходящих комбинаций фото/тегов.')
        return
      }
      setPlanProgress(`Готово: ${created} пунктов.`)
      setTab('plan')
    } catch (err: any) {
      setPlanProgress('')
      setError(err?.message || 'Ошибка генерации плана на день.')
    } finally {
      setPlanBusy(false)
    }
  }

  const handleBuild = async () => {
    if (!activePreset?.id) {
      setError('Не выбран пресет')
      return
    }
    let nextPromptInput = userPrompt.trim()
    if (!nextPromptInput) {
      const autoTemplate = buildPromptTemplateFromPresetContext({
        preset: activePreset,
        assets,
        selections,
        title: buildTitle || activePreset.name || 'Auto JSON prompt',
      })
      nextPromptInput = JSON.stringify(autoTemplate, null, 2)
      setUserPrompt(nextPromptInput)
    }
    const nextPromptState = interpretPromptInput(nextPromptInput)
    if (nextPromptInput.startsWith('{') && nextPromptState.error) {
      setError(`JSON промпт не разобран: ${promptInputState.error}`)
      return
    }
    setBuildBusy(true)
    setError('')
    try {
      const finalPrompt = nextPromptState.prompt || nextPromptInput
      const result = await buildPrompt({
        preset_id: activePreset.id,
        title: buildTitle,
        prompt: finalPrompt,
        build_mode: buildMode,
        selections,
        meta: nextPromptState.mode === 'json'
          ? {
              prompt_template: nextPromptState.normalized,
              negative_prompt: nextPromptState.negativePrompt || undefined,
            }
          : undefined,
      })
      const promptText = String(result.prompt || '').trim()
      setBuildResult(promptText)
      setLastBuild(result.build || null)
      await reloadBuilds()
      window.setTimeout(() => buildResultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
    } catch (err: any) {
      setError(err?.message || 'Ошибка генерации')
    } finally {
      setBuildBusy(false)
    }
  }

  const handleAutoBuildJson = () => {
    if (!activePreset) return
    const autoTemplate = buildPromptTemplateFromPresetContext({
      preset: activePreset,
      assets,
      selections,
      title: buildTitle || activePreset.name || 'Auto JSON prompt',
      userPrompt: userPrompt.trim() && !userPrompt.trim().startsWith('{') ? userPrompt.trim() : '',
    })
    setUserPrompt(JSON.stringify(autoTemplate, null, 2))
    setError('')
  }

  const toggleAssetSelection = (assetId: string) => {
    setSelectedAssetIds((prev) => {
      if (prev.includes(assetId)) {
        return []
      }
      return [assetId]
    })
  }

  const formatAssetFilterLabel = (type: string) => {
    if (type === 'portrait') return 'Портрет'
    if (type === PORTRAIT_DESCRIPTION_TAG) return 'Описание портрета'
    if (type === 'used') return 'Использовано'
    const known = tagTypes.find((tag) => tag.value === type)
    if (known) return known.label
    return type
  }

  const toggleSectionTagType = (sectionKey: string, tagType: TagType) => {
    setPresetSectionDrafts((prev) =>
      prev.map((section) => {
        if (section.key !== sectionKey) return section
        const hasType = section.tag_types.includes(tagType)
        const nextTypes = hasType
          ? section.tag_types.filter((item) => item !== tagType)
          : [...section.tag_types, tagType]
        return { ...section, tag_types: nextTypes }
      })
    )
  }

  const addPresetSection = () => {
    const template = presetSectionTemplates.find((item) => item.id === newSectionTemplateId)
    if (!template) return
    setPresetSectionDrafts((prev) => {
      const existingKeys = new Set(prev.map((section) => section.key))
      let nextKey = template.id
      let suffix = 2
      while (existingKeys.has(nextKey)) {
        nextKey = `${template.id}_${suffix}`
        suffix += 1
      }
      return [
        ...prev,
        {
          key: nextKey,
          label: template.label,
          type: template.type,
          tag_types: [...template.tagTypes],
          required: false,
          max: 1,
        },
      ]
    })
  }

  const removePresetSection = (sectionKey: string) => {
    setPresetSectionDrafts((prev) => prev.filter((section) => section.key !== sectionKey))
    setSelections((prev) => {
      if (!(sectionKey in prev)) return prev
      const next = { ...prev }
      delete next[sectionKey]
      return next
    })
    setOpenOptionsBySection((prev) => {
      if (!(sectionKey in prev)) return prev
      const next = { ...prev }
      delete next[sectionKey]
      return next
    })
  }

  const movePresetSection = (sectionKey: string, direction: -1 | 1) => {
    setPresetSectionDrafts((prev) => {
      const index = prev.findIndex((section) => section.key === sectionKey)
      if (index < 0) return prev
      const nextIndex = index + direction
      if (nextIndex < 0 || nextIndex >= prev.length) return prev
      const next = [...prev]
      const [item] = next.splice(index, 1)
      next.splice(nextIndex, 0, item)
      return next
    })
  }

  const normalizePresetSectionOrder = () => {
    setPresetSectionDrafts((prev) => {
      const ranked = [...prev].sort((a, b) => {
        const aBase = String(a.key || '').trim().toLowerCase().split('_')[0]
        const bBase = String(b.key || '').trim().toLowerCase().split('_')[0]
        const aRank = presetSectionDefaultOrder.indexOf(aBase)
        const bRank = presetSectionDefaultOrder.indexOf(bBase)
        const safeARank = aRank === -1 ? 999 : aRank
        const safeBRank = bRank === -1 ? 999 : bRank
        if (safeARank !== safeBRank) return safeARank - safeBRank
        return a.label.localeCompare(b.label, 'ru')
      })
      return ranked
    })
  }

  const savePresetSectionDrafts = async () => {
    if (!activePreset?.id) return
    setPresetSchemaBusy(true)
    setError('')
    try {
      const currentSchema = (activePreset.schema || {}) as Record<string, any>
      const nextSections = presetSectionDrafts.map((section) => {
        const tagTypes = Array.from(new Set((section.tag_types || []).map((value) => String(value || '').trim()).filter(Boolean)))
        const nextSection: Record<string, any> = {
          key: section.key,
          label: section.label,
          type: section.type,
          required: section.required,
          max: Math.max(1, Number(section.max || 1)),
        }
        if (section.type === 'tag') {
          nextSection.tag_types = tagTypes
          nextSection.tag_type = tagTypes[0] || 'outfit'
        }
        return nextSection
      })
      const updated = await updatePreset(activePreset.id, {
        schema: {
          ...currentSchema,
          sections: nextSections,
        },
      })
      setPresets((prev) => prev.map((preset) => (preset.id === updated.id ? updated : preset)))
    } catch (err: any) {
      setError(err?.message || 'Не удалось сохранить настройки пресета')
    } finally {
      setPresetSchemaBusy(false)
    }
  }

  return (
    <div className="gallery-page">
      <div className="panel gallery-controls">
        <div className="section gallery-header">
          <div className="section-header">
            <h3>Конструктор промптов</h3>
          </div>
          <div className="gallery-tabs">
            <button className={`tab-button ${tab === 'builder' ? 'active' : ''}`} onClick={() => setTab('builder')}>
              Конструктор
            </button>
            <button className={`tab-button ${tab === 'storage' ? 'active' : ''}`} onClick={() => setTab('storage')}>
              Хранилище
            </button>
            <button className={`tab-button ${tab === 'plan' ? 'active' : ''}`} onClick={() => setTab('plan')}>
              План на день
            </button>
            <button className={`tab-button ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>
              История
            </button>
          </div>
        </div>

        {tab === 'builder' && (
          <div className="section">
            <div className="style-block">
              <div>
                <label>Пресет</label>
                <div className="input-row">
                  <div className="preset-picker" ref={presetPickerRef}>
                    <button
                      ref={presetPickerTriggerRef}
                      type="button"
                      className={`button secondary preset-picker-trigger ${presetPickerOpen ? 'active' : ''}`}
                      onClick={() => {
                        setPresetPickerOpen((prev) => {
                          const next = !prev
                          if (!next) setHoveredPresetId('')
                          return next
                        })
                      }}
                    >
                      {activePreset ? activePreset.name : 'Выберите пресет'}
                    </button>
                    {presetPickerOpen && (
                      <div
                        className="preset-picker-menu"
                        style={
                          presetMenuPos
                            ? { top: `${presetMenuPos.top}px`, left: `${presetMenuPos.left}px`, width: `${presetMenuPos.width}px` }
                            : undefined
                        }
                      >
                        <div className="preset-picker-options">
                          {presets.map((preset) => {
                            const isActive = preset.id === activePreset?.id
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                className={`preset-picker-option ${isActive ? 'active' : ''}`}
                                onMouseEnter={() => setHoveredPresetId(preset.id)}
                                onFocus={() => setHoveredPresetId(preset.id)}
                                onClick={() => {
                                  setActivePresetId(preset.id)
                                  setPresetPickerOpen(false)
                                  setHoveredPresetId('')
                                }}
                              >
                                <span className="preset-picker-name">{preset.name}</span>
                              </button>
                            )
                          })}
                        </div>
                        {hoveredPreset && (
                          <div className="preset-picker-preview">
                            <div className="chat-meta">{hoveredPreset.name}</div>
                            {presetPreviewById[hoveredPreset.id]?.url ? (
                              <>
                                <img
                                  src={presetPreviewById[hoveredPreset.id].url}
                                  alt={presetPreviewById[hoveredPreset.id].name}
                                />
                                <div className="chat-meta">{presetPreviewById[hoveredPreset.id].name}</div>
                              </>
                            ) : (
                              <div className="chat-meta">У пресета нет фото-источника</div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    className="button secondary"
                    type="button"
                    onClick={() => void handleDeletePreset()}
                    disabled={!activePreset?.id || presetDeleteBusy}
                  >
                    {presetDeleteBusy ? 'Удаление...' : 'Удалить пресет'}
                  </button>
                </div>
                <div className="chat-meta">
                  Формат кадра: {String(activePreset?.schema?.format_note || '2:3 vertical')}
                </div>
                <div className="preset-schema-editor">
                  <div className="chat-meta">Допустимые фото-теги по секциям пресета</div>
                  <div className="preset-schema-toolbar">
                    <select value={newSectionTemplateId} onChange={(event) => setNewSectionTemplateId(event.target.value)}>
                      {presetSectionTemplates.map((template) => (
                        <option key={template.id} value={template.id}>
                          {template.label}
                        </option>
                      ))}
                    </select>
                    <button className="button secondary" type="button" onClick={addPresetSection}>
                      Добавить элемент
                    </button>
                    <button className="button secondary" type="button" onClick={normalizePresetSectionOrder}>
                      Стандартная очередь
                    </button>
                  </div>
                  {presetSectionDrafts.map((section) => (
                    <div className="preset-schema-row" key={`preset-section-${section.key}`}>
                      <div className="preset-schema-row-head">
                        <span>{section.label}</span>
                        <div className="preset-schema-row-actions">
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => movePresetSection(section.key, -1)}
                            title="Поднять"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => movePresetSection(section.key, 1)}
                            title="Опустить"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => removePresetSection(section.key)}
                            title="Удалить элемент"
                          >
                            ×
                          </button>
                          <span className="chat-meta">{section.key}</span>
                        </div>
                      </div>
                      <div className="input-row">
                        <select
                          value={section.type}
                          onChange={(event) => {
                            const nextType = event.target.value === 'portrait' ? 'portrait' : 'tag'
                            setPresetSectionDrafts((prev) =>
                              prev.map((item) => {
                                if (item.key !== section.key) return item
                                return {
                                  ...item,
                                  type: nextType,
                                  tag_types: nextType === 'portrait' ? [] : (item.tag_types.length ? item.tag_types : ['outfit']),
                                }
                              })
                            )
                          }}
                        >
                          <option value="portrait">Портретный источник</option>
                          <option value="tag">По тегам фото</option>
                        </select>
                        <input
                          type="number"
                          min={1}
                          value={String(section.max || 1)}
                          onChange={(event) => {
                            const value = Math.max(1, Number(event.target.value || 1))
                            setPresetSectionDrafts((prev) =>
                              prev.map((item) => (item.key === section.key ? { ...item, max: value } : item))
                            )
                          }}
                          title="Максимум фото"
                        />
                      </div>
                      {section.type === 'tag' && (
                        <div className="preset-schema-tags">
                          {tagTypes.map((tag) => (
                            <label key={`${section.key}-tag-${tag.value}`} className="asset-filter-item">
                              <input
                                type="checkbox"
                                checked={section.tag_types.includes(tag.value)}
                                onChange={() => toggleSectionTagType(section.key, tag.value)}
                              />
                              <span>{tag.label}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  <button
                    className="button secondary"
                    type="button"
                    onClick={() => void savePresetSectionDrafts()}
                    disabled={!activePreset?.id || presetSchemaBusy}
                  >
                    {presetSchemaBusy ? 'Сохранение...' : 'Сохранить теги пресета'}
                  </button>
                </div>
              </div>
              <div>
                <label>Название сборки</label>
                <input value={buildTitle} onChange={(event) => setBuildTitle(event.target.value)} />
              </div>
              <div>
                <label>Базовый промпт</label>
                {promptEditorFallback && (
                  <PromptJsonEditor
                    value={userPrompt}
                    fallbackTemplate={promptEditorFallback}
                    onChange={setUserPrompt}
                  />
                )}
                <textarea value={userPrompt} onChange={(event) => setUserPrompt(event.target.value)} rows={6} />
                <div className="prompt-actions" style={{ marginTop: 8 }}>
                  <button className="button secondary" type="button" onClick={handleAutoBuildJson} disabled={!activePreset}>
                    Собрать JSON
                  </button>
                </div>
                <div className="chat-meta">
                  {promptInputState.error
                    ? `JSON невалиден: ${promptInputState.error}`
                    : promptInputState.mode === 'json'
                      ? 'JSON-шаблон распознан. При сборке будет локально собран финальный prompt.'
                      : 'Можно оставить текст, но для полного шаблона нажмите "Собрать JSON".'}
                </div>
                {promptInputState.mode === 'json' && !promptInputState.error && (
                  <div className="chat-meta">
                    {promptInputState.negativePrompt
                      ? `Negative prompt: ${promptInputState.negativePrompt}`
                      : 'Negative prompt не задан.'}
                  </div>
                )}
                {promptInputState.mode === 'json' && promptInputState.issues.length > 0 && (
                  <div className="prompt-notes">
                    {promptInputState.issues.map((issue) => (
                      <span key={`${issue.code}-${issue.message}`} className={issue.level === 'error' ? 'error-text' : 'chat-meta'}>
                        {issue.level === 'error' ? 'Ошибка' : 'Предупреждение'}: {issue.message}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label>Режим сборки промпта</label>
                <select value={buildMode} onChange={(event) => setBuildMode(event.target.value as BuildMode)}>
                  <option value="refs">С референсами [REF N]</option>
                  <option value="text">Полностью текстовый</option>
                </select>
                <div className="chat-meta">
                  {buildMode === 'refs'
                    ? 'Сохраняет ссылки [REF N] и порядок референсов.'
                    : 'Объединяет все описания в один текст без [REF N].'}
                </div>
              </div>
              <div>
                <label className="prompt-ref-label">Подбор референсов</label>
                <div className="style-block">
                {(activePreset?.schema?.sections || []).map((section) => {
                    const sectionType = section.type || 'tag'
                    const options = buildOptions(
                      sectionType,
                      section.tag_type,
                      section.tag_types,
                      [String(section.key || ''), String(section.label || '')]
                    )
                    const selectedItems = selections[section.key] || []
                    const maxItems = Math.max(1, Number(section.max || 1))
                    const selectedValues = new Set(selectedItems.map((item) => `${item.asset_id}:${item.tag_id || ''}`))
                    const availableOptions = options.filter((opt) => !selectedValues.has(opt.value))
                    const isOptionsOpen = !!openOptionsBySection[section.key]
                    return (
                      <div className="prompt-param-card" key={section.key}>
                        <div className="prompt-param-header">
                          <span className="prompt-param-title">{section.label} ({selectedItems.length}/{maxItems})</span>
                          <div className="prompt-param-actions">
                            <button
                              className="button secondary prompt-param-btn"
                              onClick={() =>
                                setOpenOptionsBySection((prev) => ({ ...prev, [section.key]: !isOptionsOpen }))
                              }
                            >
                              {isOptionsOpen ? 'Скрыть варианты' : 'Добавить фото'}
                            </button>
                            <button
                              className="button secondary prompt-param-btn"
                              onClick={() => setSelections((prev) => ({ ...prev, [section.key]: [] }))}
                            >
                              Очистить
                            </button>
                          </div>
                        </div>
                        <div className="prompt-param-selected-grid">
                          {selectedItems.map((item, index) => {
                            const value = `${item.asset_id}:${item.tag_id || ''}`
                            const option = options.find((opt) => opt.value === value)
                            const asset = assets.find((row) => row.id === item.asset_id)
                            const label = option?.fileName || asset?.original_name || asset?.file_name || item.asset_id
                            const preview = option?.assetUrl || asset?.url || ''
                            return (
                              <div className="prompt-option-card active" key={`${section.key}-selected-${value}-${index}`}>
                                <div className="prompt-option-media">
                                  {preview ? (
                                    <img src={preview} alt={label} />
                                  ) : (
                                    <div className="prompt-option-empty">No image</div>
                                  )}
                                </div>
                                <div className="chat-meta">{label}</div>
                                <button className="link-button" onClick={() => removeSelectionItem(section.key, index)}>
                                  Убрать
                                </button>
                              </div>
                            )
                          })}
                          {selectedItems.length === 0 && <div className="chat-meta">Не выбрано</div>}
                        </div>
                        {isOptionsOpen && (
                          <div className="prompt-param-grid">
                            {availableOptions.map((opt) => (
                              <button
                                type="button"
                                key={opt.value}
                                className="prompt-option-card"
                                title={opt.label}
                                onClick={() => handleSelection(section.key, opt.value, maxItems)}
                              >
                                <div className="prompt-option-media">
                                  {opt.assetUrl ? (
                                    <img src={opt.assetUrl} alt={opt.fileName} />
                                  ) : (
                                    <div className="prompt-option-empty">No image</div>
                                  )}
                                </div>
                                <div className="chat-meta">{opt.fileName}</div>
                              </button>
                            ))}
                            {availableOptions.length === 0 && <div className="chat-meta">Нет доступных фото</div>}
                          </div>
                        )}
                        {selectedItems.length > 0 && (
                          <div className="tag-list prompt-selected-list">
                            {selectedItems.map((item, index) => {
                              const value = `${item.asset_id}:${item.tag_id || ''}`
                              const option = options.find((opt) => opt.value === value)
                              const asset = assets.find((row) => row.id === item.asset_id)
                              const label = option?.fileName || asset?.original_name || asset?.file_name || item.asset_id
                              return (
                                <span className="tag" key={`${section.key}-${value}-${index}`}>
                                  {label}
                                  <button className="link-button" onClick={() => removeSelectionItem(section.key, index)}>
                                    ×
                                  </button>
                                </span>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
            {error && <div className="error-text">{error}</div>}
            <div className="gallery-actions">
              <button className="button primary" onClick={handleBuild} disabled={buildBusy}>
                {buildBusy ? 'Генерация...' : 'Сформировать промпт'}
              </button>
            </div>
            <div className="prompt-result-wrap" ref={buildResultRef}>
              <div className="prompt-header">
                <label>Готовый промпт</label>
                <div className="prompt-actions">
                  <button
                    className={`button secondary prompt-copy-btn ${copiedPrompt ? 'active' : ''}`}
                    disabled={!buildResult}
                    onClick={async () => {
                      if (!buildResult) return
                      try {
                        await navigator.clipboard.writeText(buildResult)
                        setCopiedPrompt(true)
                        window.setTimeout(() => setCopiedPrompt(false), 1200)
                      } catch {
                        setCopiedPrompt(false)
                      }
                    }}
                  >
                    {copiedPrompt ? 'Скопировано' : 'Копировать'}
                  </button>
                  {lastBuild && buildCopyMenuItems(lastBuild).length > 0 && (
                    <select
                      className="copy-photo-select"
                      defaultValue=""
                      onChange={(event) => {
                        const menuItems = buildCopyMenuItems(lastBuild)
                        const idx = Number(event.target.value)
                        if (!Number.isFinite(idx) || idx < 0 || idx >= menuItems.length) return
                        const item = menuItems[idx]
                        void handleCopyBuildPhoto(lastBuild, item.ref, idx)
                        event.currentTarget.value = ''
                      }}
                    >
                      <option value="">Копировать фото...</option>
                      {buildCopyMenuItems(lastBuild).map((item, idx) => (
                        <option value={String(idx)} key={`${lastBuild.id}-copy-ref-${item.marker}-${idx}`}>
                          {item.label} [REF {item.marker}]
                        </option>
                      ))}
                    </select>
                  )}
                  {(!lastBuild || buildCopyMenuItems(lastBuild).length === 0) && (
                    <button className="button secondary prompt-copy-btn" disabled>
                      Нет фото
                    </button>
                  )}
                </div>
              </div>
              <pre className="output-box prompt-result-box">
                {buildResult || 'Промпт появится здесь после нажатия "Сформировать промпт".'}
              </pre>
              {promptInputState.mode === 'json' && !promptInputState.error && !buildResult && (
                <div className="chat-meta">
                  Локальный preview: {promptInputState.prompt || 'Пустой результат'}
                </div>
              )}
              {promptInputState.mode === 'json' && !promptInputState.error && promptInputState.issues.length > 0 && (
                <div className="prompt-notes">
                  {promptInputState.issues.map((issue) => (
                    <span key={`preview-${issue.code}-${issue.message}`} className={issue.level === 'error' ? 'error-text' : 'chat-meta'}>
                      {issue.level === 'error' ? 'Ошибка' : 'Предупреждение'}: {issue.message}
                    </span>
                  ))}
                </div>
              )}
              {lastBuild && extractBuildRefs(lastBuild).length > 0 && (
                <div className="chat-meta">
                  Порядок референсов: {extractBuildRefs(lastBuild).map((ref, idx) => `[REF ${getRefMarker(ref, idx)}]`).join(' -> ')}
                </div>
              )}
              {lastBuild && copyStatusByBuild[lastBuild.id] && <div className="chat-meta">{copyStatusByBuild[lastBuild.id]}</div>}
            </div>
          </div>
        )}

        {tab === 'storage' && (
          <div className="section">
            <div className="style-block">
              <div>
                <label>Загрузить изображения</label>
                <div
                  className={`upload-dropzone ${uploadDragActive ? 'drag-active' : ''} ${assetsBusy ? 'disabled' : ''}`}
                  onClick={openFileDialog}
                  onKeyDown={handleDropzoneKeyDown}
                  onDragEnter={handleUploadDragOver}
                  onDragOver={handleUploadDragOver}
                  onDragLeave={handleUploadDragLeave}
                  onDrop={(event) => void handleUploadDrop(event)}
                  role="button"
                  tabIndex={0}
                  aria-label="Загрузить изображения"
                >
                  <input
                    ref={fileInputRef}
                    className="upload-input-native"
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(event) => {
                      void handleUpload(event.target.files)
                      event.currentTarget.value = ''
                    }}
                  />
                  <button
                    type="button"
                    className="button secondary upload-dropzone-btn"
                    onClick={(event) => {
                      event.stopPropagation()
                      openFileDialog()
                    }}
                    disabled={assetsBusy}
                  >
                    Выбрать файлы
                  </button>
                  <span className="upload-dropzone-text">
                    {assetsBusy ? 'Загрузка...' : uploadLabel}
                  </span>
                </div>
              </div>
              <div>
                <label>Vision модель</label>
                <input value={AUTO_VISION_MODEL} readOnly />
              </div>
              <div className="prompt-header">
                <span className="chat-meta">Выбрано: {selectedAssets.length}</span>
                <button className="link-button" onClick={() => setSelectedAssetIds([])}>
                  Снять выбор
                </button>
              </div>
            </div>
            {error && <div className="error-text">{error}</div>}
            {assetsBusy && <div className="chat-meta">Обновление...</div>}
            {activeAnalyzeCount > 0 && (
              <div className="chat-meta loading-row">
                <span className="spinner"></span>
                LLM анализирует фото: {activeAnalyzeCount}
              </div>
            )}
            {presetDraft && (
              <div className="preset-draft-card">
                <div className="section-header">
                  <h3>Черновик пресета</h3>
                  <span className="chat-meta">{presetDraftBusy ? 'Обработка...' : 'Проверь параметры'}</span>
                </div>
                <div className="field-help">Проверь содержимое и выбери действие: перегенерировать, принять или отменить.</div>
                <div className="style-block">
                  <div>
                    <label>Название</label>
                    <input value={String(presetDraft.name || '')} readOnly />
                  </div>
                  <div>
                    <label>Описание</label>
                    <textarea value={String(presetDraft.description || '')} rows={2} readOnly />
                  </div>
                  <div>
                    <label>Базовый промпт</label>
                    <textarea value={String(presetDraft.schema?.default_prompt || '')} rows={6} readOnly />
                  </div>
                  <div>
                    <label>Секции пресета</label>
                    <div className="preset-draft-sections">
                      {(presetDraft.schema?.sections || []).map((section, idx) => (
                        <div className="thread-card" key={`${section.key || 'section'}-${idx}`}>
                          <div className="chat-meta">
                            {section.label || section.key} · {section.type}{section.tag_type ? `:${section.tag_type}` : ''} ·
                            {' '}max {Number(section.max || 1)} · {section.required ? 'required' : 'optional'}
                          </div>
                        </div>
                      ))}
                      {(!presetDraft.schema?.sections || presetDraft.schema.sections.length === 0) && (
                        <div className="chat-meta">Секции не определены</div>
                      )}
                    </div>
                  </div>
                  {presetDraft.analysis && (
                    <div>
                      <label>Данные анализа</label>
                      <pre className="output-box">{JSON.stringify(presetDraft.analysis, null, 2)}</pre>
                    </div>
                  )}
                  <div className="prompt-actions">
                    <button className="button secondary" onClick={() => void handleRegeneratePresetDraft()} disabled={presetDraftBusy}>
                      Перегенерировать
                    </button>
                    <button className="button primary" onClick={() => void handleAcceptPresetDraft()} disabled={presetDraftBusy}>
                      Принять
                    </button>
                    <button className="button secondary" onClick={handleCancelPresetDraft} disabled={presetDraftBusy}>
                      Отменить
                    </button>
                  </div>
                </div>
              </div>
            )}
            <div className="ref-grid">
              {selectedAssets.map((asset) => (
                <AssetCard
                  key={asset.id}
                  asset={asset}
                  presetSourceNames={presetNamesBySourceAsset[asset.id] || []}
                  onTogglePortrait={handlePortraitToggle}
                  onAnalyze={handleAnalyze}
                  onAnalyzeToPreset={handleAnalyzeToPreset}
                  onSavePortraitDescription={handleSavePortraitDescription}
                  onAddManualTag={handleAddManualTag}
                  onDeleteTag={handleDeleteTag}
                  onUpdateTag={handleUpdateTag}
                  savingPortraitDescription={Boolean(savingPortraitDescByAsset[asset.id])}
                  analyzingOutfit={Boolean(analyzingByAssetKind[`${asset.id}:outfit`])}
                  analyzingLocation={Boolean(analyzingByAssetKind[`${asset.id}:location`])}
                  analyzingEnvironment={Boolean(analyzingByAssetKind[`${asset.id}:environment`])}
                  analyzingPreset={Boolean(analyzingPresetByAsset[asset.id])}
                />
              ))}
              {assets.length === 0 && <div className="empty-state">Пока нет загруженных изображений</div>}
              {assets.length > 0 && selectedAssets.length === 0 && (
                <div className="empty-state">Выбери фото справа, затем редактируй теги здесь</div>
              )}
            </div>
          </div>
        )}

        {tab === 'history' && (
          <div className="section">
            {builds.length === 0 && <div className="empty-state">Пока нет сохраненных промптов</div>}
            {builds.map((build, index) => {
              const refs = extractBuildRefs(build)
              const menuItems = buildCopyMenuItems(build)
              return (
                <div className="thread-card" key={build.id}>
                  <div className="prompt-header">
                    <strong>{build.title || `Промпт ${index + 1}`}</strong>
                    <span>{build.created_at ? new Date(build.created_at).toLocaleString() : ''}</span>
                  </div>
                  <pre className="output-box">{build.prompt_text}</pre>
                  <div className="prompt-actions">
                    <button className="button secondary" onClick={() => void handleCopyPlanPrompt(build)}>
                      Копировать промпт
                    </button>
                    <select
                      className="copy-photo-select"
                      value={generateSizeByBuild[build.id] || ''}
                      onChange={(event) =>
                        setGenerateSizeByBuild((prev) => ({ ...prev, [build.id]: event.target.value }))
                      }
                    >
                      <option value="">Размер авто</option>
                      <option value="1536*2736">1536*2736 (9:16)</option>
                      <option value="1664*2432">1664*2432 (2:3)</option>
                      <option value="1536*2048">1536*2048 (3:4)</option>
                      <option value="1536*1920">1536*1920 (4:5)</option>
                    </select>
                    <button
                      className="button primary"
                      onClick={() => void handleGenerateFromBuild(build)}
                      disabled={Boolean(generatingByBuild[build.id])}
                    >
                      {generatingByBuild[build.id] ? 'Генерация...' : 'Сгенерировать фото'}
                    </button>
                    {menuItems.length > 0 ? (
                      <select
                        className="copy-photo-select"
                        defaultValue=""
                        onChange={(event) => {
                          const idx = Number(event.target.value)
                          if (!Number.isFinite(idx) || idx < 0 || idx >= menuItems.length) return
                          const item = menuItems[idx]
                          void handleCopyBuildPhoto(build, item.ref, idx)
                          event.currentTarget.value = ''
                        }}
                      >
                        <option value="">Копировать фото...</option>
                        {menuItems.map((item, idx) => (
                          <option value={String(idx)} key={`${build.id}-history-copy-${item.marker}-${idx}`}>
                            {item.label} [REF {item.marker}]
                          </option>
                        ))}
                      </select>
                    ) : (
                      <button className="button secondary" disabled>
                        Нет фото
                      </button>
                    )}
                  </div>
                  {refs.length > 0 && (
                    <div className="chat-meta">
                      Порядок референсов: {refs.map((ref, idx) => `[REF ${getRefMarker(ref, idx)}]`).join(' -> ')}
                    </div>
                  )}
                  {generateStatusByBuild[build.id] && <div className="chat-meta">{generateStatusByBuild[build.id]}</div>}
                  {copyStatusByBuild[build.id] && <div className="chat-meta">{copyStatusByBuild[build.id]}</div>}
                </div>
              )
            })}
          </div>
        )}

        {tab === 'plan' && (
          <div className="section">
            <div className="style-block">
              <div>
                <label>Дата плана</label>
                <input type="date" value={planDate} onChange={(event) => setPlanDate(event.target.value)} />
              </div>
              <div>
                <label>Промптов на день (1-30)</label>
                <input value={planCount} onChange={(event) => setPlanCount(event.target.value)} />
              </div>
              <button className="button primary" onClick={handleGenerateDayPlan} disabled={planBusy}>
                {planBusy ? 'Генерация плана...' : 'Сформировать план'}
              </button>
              {planProgress && <div className="chat-meta">{planProgress}</div>}
              <div className="field-help">
                План использует все пресеты и теги из хранилища, затем сохраняет промпты в БД по дате.
              </div>
            </div>
            {error && <div className="error-text">{error}</div>}
          </div>
        )}
      </div>

      {tab !== 'plan' && (
        <div className="panel gallery-results">
          <div className="section">
            <div className="section-header">
              <h3>Assets</h3>
              <button className="link-button" onClick={reloadAssets}>
                Обновить
              </button>
            </div>
            <div className="asset-filter-row">
              <label className="asset-filter-item">
                <input
                  type="checkbox"
                  checked={assetFilterTypes.length === 0}
                  onChange={(event) => {
                    if (event.target.checked) {
                      setAssetFilterTypes([])
                    }
                  }}
                />
                Все
              </label>
              {availableAssetFilterTypes.map((type) => (
                <label className="asset-filter-item" key={type}>
                  <input
                    type="checkbox"
                    checked={assetFilterTypes.includes(type)}
                    onChange={(event) => {
                      const checked = event.target.checked
                      setAssetFilterTypes((prev) => {
                        if (checked) {
                          return prev.includes(type) ? prev : [...prev, type]
                        }
                        return prev.filter((item) => item !== type)
                      })
                    }}
                  />
                  {formatAssetFilterLabel(type)}
                </label>
              ))}
            </div>
            <div className="gallery-grid">
              {filteredAssets.map((asset) => (
                <button
                  type="button"
                  className={`gallery-card selectable ${selectedAssetIds.includes(asset.id) ? 'selected' : ''}`}
                  key={asset.id}
                  onClick={() => toggleAssetSelection(asset.id)}
                >
                  {asset.url && <img src={asset.url} alt={asset.original_name || asset.id} />}
                  <div className="chat-meta">{asset.original_name || asset.file_name || asset.id}</div>
                  {(presetNamesBySourceAsset[asset.id] || []).length > 0 && (
                    <div className="gallery-preset-source-list">
                      <div className="chat-meta">Пресеты из фото:</div>
                      <div className="tag-list">
                        {(presetNamesBySourceAsset[asset.id] || []).map((presetName) => (
                          <span className="tag" key={`${asset.id}-grid-preset-source-${presetName}`}>
                            {presetName}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="tag-list">
                    {(asset.tags || [])
                      .filter((tag) => normalizeToken(String(tag.type || '')) !== PORTRAIT_DESCRIPTION_TAG)
                      .slice(0, 3)
                      .map((tag: AssetTag) => (
                        <span className="tag" key={tag.id}>
                          {tag.type}
                        </span>
                      ))}
                    {asset.is_portrait && <span className="tag">portrait</span>}
                  </div>
                </button>
              ))}
              {assets.length === 0 && <div className="empty-state">Нет файлов</div>}
              {assets.length > 0 && filteredAssets.length === 0 && <div className="empty-state">По фильтру ничего не найдено</div>}
            </div>
          </div>
        </div>
      )}

      {tab === 'plan' && (
        <div className="panel gallery-results">
          <div className="section">
            <div className="section-header">
              <h3>План на {planDate}</h3>
              <span className="chat-meta">Пунктов: {planBuilds.length}</span>
            </div>
            <div className="plan-list">
              {planBuilds.map((build, index) => {
                const refs = extractBuildRefs(build)
                const menuItems = buildCopyMenuItems(build)
                return (
                  <div className="thread-card plan-card" key={build.id}>
                    <div className="prompt-header">
                      <strong>{build.title || `Пункт ${index + 1}`}</strong>
                      <span>{build.created_at ? new Date(build.created_at).toLocaleString() : ''}</span>
                    </div>
                    <pre className="output-box">{build.prompt_text}</pre>
                    <div className="prompt-actions">
                      <button className="button secondary" onClick={() => void handleCopyPlanPrompt(build)}>
                        Копировать промпт
                      </button>
                      {menuItems.length > 0 ? (
                        <select
                          className="copy-photo-select"
                          defaultValue=""
                          onChange={(event) => {
                            const idx = Number(event.target.value)
                            if (!Number.isFinite(idx) || idx < 0 || idx >= menuItems.length) return
                            const item = menuItems[idx]
                            void handleCopyBuildPhoto(build, item.ref, idx)
                            event.currentTarget.value = ''
                          }}
                        >
                          <option value="">Копировать фото...</option>
                          {menuItems.map((item, idx) => (
                            <option value={String(idx)} key={`${build.id}-plan-copy-${item.marker}-${idx}`}>
                              {item.label} [REF {item.marker}]
                            </option>
                          ))}
                        </select>
                      ) : (
                        <button className="button secondary" disabled>
                          Нет фото
                        </button>
                      )}
                    </div>
                    {refs.length > 0 && (
                      <div className="chat-meta">
                        Порядок референсов: {refs.map((ref, idx) => `[REF ${getRefMarker(ref, idx)}]`).join(' -> ')}
                      </div>
                    )}
                    {copyStatusByBuild[build.id] && <div className="chat-meta">{copyStatusByBuild[build.id]}</div>}
                  </div>
                )
              })}
              {planBuilds.length === 0 && <div className="empty-state">На эту дату план пока не создан</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
