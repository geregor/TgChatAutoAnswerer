import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { createEmptySections, defaultSalesSettings, defaultTrafficSettings, modelSections } from './constants'
import type { ModelData, ModelOutput, SavedPrompt } from './types'
import {
  createModel,
  deleteModel,
  deletePrompt,
  generateModelOutput,
  getModel,
  listModels,
  listPrompts,
  updateModel,
} from './api'
import ModelList from './ModelList'
import ModelOutputs from './ModelOutputs'
import GenerationPanel from './GenerationPanel'

const emptyModel = (): ModelData => ({
  id: undefined,
  name: '',
  handle: '',
  bio: '',
  voice: '',
  audience: '',
  themes: '',
  taboos: '',
  style_notes: '',
  prompt_model: '',
  sections: createEmptySections(),
  traffic_settings: JSON.parse(JSON.stringify(defaultTrafficSettings)),
  sales_settings: JSON.parse(JSON.stringify(defaultSalesSettings)),
  threads_presets: [],
  saved_prompts: [],
})

export default function ModelPage() {
  const [models, setModels] = useState<ModelData[]>([])
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null)
  const [modelForm, setModelForm] = useState<ModelData>(emptyModel())
  const [modelView, setModelView] = useState<'generation' | 'profile'>('profile')
  const [modelTab, setModelTab] = useState<'profile' | 'dna'>('profile')
  const [dnaTab, setDnaTab] = useState(modelSections[0]?.title || 'Идентичность')
  const [outputTab, setOutputTab] = useState<'bio' | 'prompts' | 'style' | 'calendar' | 'traffic' | 'sales'>('bio')
  const [savedPrompts, setSavedPrompts] = useState<SavedPrompt[]>([])
  const [modelOutput, setModelOutput] = useState<ModelOutput>({})
  const [modelBusy, setModelBusy] = useState(false)
  const [modelProgress, setModelProgress] = useState('')
  const [modelError, setModelError] = useState('')
  const [genPanelPos, setGenPanelPos] = useState({ x: 32, y: 120 })
  const [genDragging, setGenDragging] = useState(false)
  const [calendarDays, setCalendarDays] = useState(7)
  const [threadsPerDay, setThreadsPerDay] = useState(3)
  const [calendarPlatforms, setCalendarPlatforms] = useState({ instagram: true, threads: true })
  const [selectedDay, setSelectedDay] = useState<number | null>(null)
  const genPanelRef = useRef<HTMLDivElement>(null)
  const genDragOffsetRef = useRef({ x: 0, y: 0 })

  const promptModel = modelForm.prompt_model || ''

  const clamp = useCallback((value: number, min: number, max: number) => {
    return Math.min(max, Math.max(min, value))
  }, [])

  const clampGenPanel = useCallback((nextX: number, nextY: number) => {
    if (typeof window === 'undefined') {
      return { x: nextX, y: nextY }
    }
    const rect = genPanelRef.current?.getBoundingClientRect()
    const width = rect?.width || 360
    const height = rect?.height || 320
    const maxX = window.innerWidth - width - 12
    const maxY = window.innerHeight - height - 12
    return {
      x: clamp(nextX, 12, Math.max(12, maxX)),
      y: clamp(nextY, 12, Math.max(12, maxY)),
    }
  }, [clamp])

  const startGenDrag = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (!genPanelRef.current) return
    const rect = genPanelRef.current.getBoundingClientRect()
    genDragOffsetRef.current = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    }
    setGenDragging(true)
    event.preventDefault()
  }, [])

  useEffect(() => {
    const run = async () => {
      const data = await listModels()
      setModels(data)
      if (!selectedModelId && data.length > 0 && data[0].id) {
        setSelectedModelId(data[0].id)
      }
    }
    run()
  }, [selectedModelId])

  useEffect(() => {
    if (!selectedModelId) {
      setModelForm(emptyModel())
      setSavedPrompts([])
      return
    }
    const run = async () => {
      try {
        const model = await getModel(selectedModelId)
        setModelForm({
          ...emptyModel(),
          ...model,
          sections: model.sections || createEmptySections(),
          traffic_settings: model.traffic_settings || JSON.parse(JSON.stringify(defaultTrafficSettings)),
          sales_settings: model.sales_settings || JSON.parse(JSON.stringify(defaultSalesSettings)),
        })
        const prompts = await listPrompts(selectedModelId)
        setSavedPrompts(prompts)
      } catch (err: any) {
        setModelError(err?.message || 'Не удалось загрузить модель')
      }
    }
    run()
  }, [selectedModelId])

  useEffect(() => {
    if (!genDragging) return () => {}

    const onMove = (event: MouseEvent) => {
      const next = clampGenPanel(
        event.clientX - genDragOffsetRef.current.x,
        event.clientY - genDragOffsetRef.current.y,
      )
      setGenPanelPos(next)
    }

    const onUp = () => setGenDragging(false)

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)

    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [clampGenPanel, genDragging])

  useEffect(() => {
    const onResize = () => {
      setGenPanelPos((prev) => clampGenPanel(prev.x, prev.y))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [clampGenPanel])

  const onNew = () => {
    setSelectedModelId(null)
    setModelForm(emptyModel())
    setModelTab('profile')
    setModelView('profile')
    setModelError('')
  }

  const onSave = async () => {
    setModelError('')
    try {
      if (modelForm.id) {
        const updated = await updateModel(modelForm.id, modelForm)
        setModelForm({ ...modelForm, ...updated })
      } else {
        const created = await createModel(modelForm)
        setModelForm({ ...modelForm, ...created })
        setSelectedModelId(created.id || null)
      }
      const data = await listModels()
      setModels(data)
    } catch (err: any) {
      setModelError(err?.message || 'Не удалось сохранить модель')
    }
  }

  const onDelete = async () => {
    if (!modelForm.id) return
    if (!window.confirm('Удалить модель?')) return
    await deleteModel(modelForm.id)
    const data = await listModels()
    setModels(data)
    setSelectedModelId(data[0]?.id || null)
  }

  const onDeletePrompt = async (id: string) => {
    if (!modelForm.id) return
    const prompts = await deletePrompt(modelForm.id, id)
    setSavedPrompts(prompts)
  }

  const onGenerate = async (kind: 'image' | 'style' | 'calendar') => {
    if (!modelForm.id) {
      setModelError('Сначала выбери или создай модель.')
      return
    }
    setModelError('')
    setModelBusy(true)
    setModelProgress(`Генерация: ${kind}`)
    try {
      const output = await generateModelOutput(modelForm.id, {
        kind,
        days: calendarDays,
        threads_per_day: threadsPerDay,
        platforms: [
          calendarPlatforms.instagram ? 'instagram' : null,
          calendarPlatforms.threads ? 'threads' : null,
        ].filter(Boolean),
        model: modelForm.prompt_model || undefined,
      })
      setModelOutput((prev) => ({ ...prev, [kind]: output }))
      if (kind === 'calendar') {
        const calendarDaysList = Array.isArray(output?.data?.days)
          ? output.data.days
          : (Array.isArray(output?.days) ? output.days : [])
        const hasDays = calendarDaysList.length > 0
        setOutputTab('calendar')
        setSelectedDay(hasDays ? 0 : null)
        if (!hasDays) {
          setModelError('Контент-план не распознан. Попробуй снова или смени модель промптов.')
        }
      }
      if (kind === 'style') {
        setOutputTab('style')
      }
      if (kind === 'image') {
        setOutputTab('prompts')
        const prompts = await listPrompts(modelForm.id)
        setSavedPrompts(prompts)
      }
    } catch (err: any) {
      setModelError(err?.message || 'Не удалось сгенерировать')
    } finally {
      setModelBusy(false)
      setModelProgress('')
    }
  }

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      return
    }
  }

  const modelBusyLabel = useMemo(() => (modelBusy ? 'Генерирую...' : ''), [modelBusy])

  return (
    <div className={`model-grid view-${modelView}`}>
      <ModelList models={models} selectedId={selectedModelId} onSelect={setSelectedModelId} onNew={onNew} />
      <div className="panel model-main-panel">
        <div className="model-main-scroll">
          <ModelOutputs
            embedded
            outputTab={outputTab}
            setOutputTab={setOutputTab}
            savedPrompts={savedPrompts}
            onDeletePrompt={onDeletePrompt}
            output={modelOutput}
            copyText={copyText}
            selectedDay={selectedDay}
            setSelectedDay={setSelectedDay}
            modelView={modelView}
            modelTab={modelTab}
            setModelView={setModelView}
            setModelTab={setModelTab}
            dnaTab={dnaTab}
            setDnaTab={setDnaTab}
            modelForm={modelForm}
            setModelForm={setModelForm}
            onSaveModel={onSave}
            onDeleteModel={onDelete}
            onClearModel={onNew}
            error={modelError}
          />
        </div>
      </div>
      <GenerationPanel
        visible={true}
        setVisible={() => {}}
        allowHide={false}
        position={genPanelPos}
        dragging={genDragging}
        onDragStart={startGenDrag}
        panelRef={genPanelRef}
        modelBusy={modelBusy}
        modelProgress={modelProgress || modelBusyLabel}
        modelError={modelError}
        promptModel={promptModel}
        setPromptModel={(value) => setModelForm({ ...modelForm, prompt_model: value })}
        calendarDays={calendarDays}
        setCalendarDays={setCalendarDays}
        threadsPerDay={threadsPerDay}
        setThreadsPerDay={setThreadsPerDay}
        instagramEnabled={calendarPlatforms.instagram}
        threadsEnabled={calendarPlatforms.threads}
        setInstagramEnabled={(value) =>
          setCalendarPlatforms({ ...calendarPlatforms, instagram: value })
        }
        setThreadsEnabled={(value) => setCalendarPlatforms({ ...calendarPlatforms, threads: value })}
        onGenerate={onGenerate}
      />
    </div>
  )
}
