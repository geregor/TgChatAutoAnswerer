import type { MouseEvent as ReactMouseEvent, RefObject } from 'react'

interface Props {
  visible: boolean
  setVisible: (value: boolean) => void
  allowHide?: boolean
  position: { x: number; y: number }
  dragging: boolean
  onDragStart: (event: ReactMouseEvent<HTMLDivElement>) => void
  panelRef: RefObject<HTMLDivElement | null>
  modelBusy: boolean
  modelProgress: string
  modelError?: string
  promptModel: string
  setPromptModel: (value: string) => void
  calendarDays: number
  setCalendarDays: (value: number) => void
  threadsPerDay: number
  setThreadsPerDay: (value: number) => void
  instagramEnabled: boolean
  threadsEnabled: boolean
  setInstagramEnabled: (value: boolean) => void
  setThreadsEnabled: (value: boolean) => void
  onGenerate: (kind: 'image' | 'style' | 'calendar') => void
}

export default function GenerationPanel({
  visible,
  setVisible,
  allowHide = true,
  position,
  dragging,
  onDragStart,
  panelRef,
  modelBusy,
  modelProgress,
  modelError,
  promptModel,
  setPromptModel,
  calendarDays,
  setCalendarDays,
  threadsPerDay,
  setThreadsPerDay,
  instagramEnabled,
  threadsEnabled,
  setInstagramEnabled,
  setThreadsEnabled,
  onGenerate,
}: Props) {
  if (!visible) {
    if (!allowHide) return null
    return <button className="button secondary gen-toggle" onClick={() => setVisible(true)}>Показать генерацию</button>
  }

  return (
    <div
      className={`floating-panel ${dragging ? 'dragging' : ''}`}
      ref={panelRef}
      style={{ left: position.x, top: position.y }}
    >
      <div className="floating-header" onMouseDown={onDragStart}>
        <strong>Генерация</strong>
        <div className="floating-actions">
          {allowHide && <button className="link-button" onClick={() => setVisible(false)}>Скрыть</button>}
        </div>
      </div>
      <div className="floating-body">
        <div className="field-help">Использует OpenRouter и профиль модели.</div>
        <div className="model-actions">
          <button className="button secondary" onClick={() => onGenerate('image')} disabled={modelBusy}>
            Промпты
          </button>
          <button className="button secondary" onClick={() => onGenerate('style')} disabled={modelBusy}>
            Style guide
          </button>
          <button className="button secondary" onClick={() => onGenerate('calendar')} disabled={modelBusy}>
            Контент-план
          </button>
        </div>
        {modelProgress && (
          <div className="chat-meta loading-row">
            <span className="spinner"></span>
            {modelProgress}
          </div>
        )}
        {modelError && <div className="error-text">{modelError}</div>}
        <div className="calendar-controls compact">
          <label>Модель промптов</label>
          <input
            type="text"
            placeholder="openrouter/model"
            value={promptModel}
            onChange={(event) => setPromptModel(event.target.value)}
          />
        </div>
        <div className="calendar-controls compact">
          <label>Дней</label>
          <input
            type="number"
            min={1}
            value={calendarDays}
            onChange={(event) => setCalendarDays(Number(event.target.value))}
          />
          <label>Threads</label>
          <input
            type="number"
            min={3}
            max={4}
            value={threadsPerDay}
            onChange={(event) => setThreadsPerDay(Number(event.target.value))}
            disabled={!threadsEnabled}
          />
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={instagramEnabled}
              onChange={(event) => setInstagramEnabled(event.target.checked)}
            />
            IG 1
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={threadsEnabled}
              onChange={(event) => setThreadsEnabled(event.target.checked)}
            />
            TH
          </label>
        </div>
        {modelBusy && <div className="chat-meta">Генерирую...</div>}
      </div>
    </div>
  )
}
