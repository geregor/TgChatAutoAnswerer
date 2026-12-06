import type { Suggestion } from './types'
import { coerceText } from './utils'

interface ChatSuggestionsProps {
  suggestions: Suggestion[]
  recommendedIndex?: number
  onInsert: (text: string) => void
  onSend?: (text: string) => void
  loading: boolean
  selectorModel?: string
  phase?: string
  timings?: { history_ms?: number; openrouter_ms?: number; selector_ms?: number; total_ms?: number }
  progress?: { history: boolean; generation: boolean }
  onTranslate?: (index: number, text: string) => void
  translations?: Record<string, string>
  translateLoading?: Record<string, boolean>
  selectedChatId?: string
  collapsed?: boolean
  onToggle?: () => void
}

export default function ChatSuggestions({
  suggestions,
  recommendedIndex,
  onInsert,
  onSend,
  loading,
  selectorModel,
  phase,
  timings,
  progress,
  onTranslate,
  translations,
  translateLoading,
  selectedChatId,
  collapsed,
  onToggle,
}: ChatSuggestionsProps) {
  return (
    <div className="suggestions-panel">
      <div className="suggestions-header">
        <div className="suggestions-title">
          <div>Варианты ответа</div>
          {selectorModel && <small>Модель-оценщик: {selectorModel}</small>}
          {progress?.history && (
            <div className="suggestions-phase">
              <span className="spinner" />
              Получаю историю...
            </div>
          )}
          {progress?.generation && (
            <div className="suggestions-phase">
              <span className="spinner" />
              Генерирую варианты...
            </div>
          )}
          {!progress && phase && (
            <div className="suggestions-phase">
              <span className="spinner" />
              {phase}
            </div>
          )}
          {timings?.history_ms !== undefined && (
            <div className="suggestions-timings">
              История: {timings.history_ms} ms · OpenRouter: {timings.openrouter_ms ?? 0} ms
              {timings.image_count
                ? ` · Фото: ${timings.image_count} (${timings.image_ms ?? 0} ms)`
                : ''}
              {timings.selector_ms !== undefined ? ` · Оценщик: ${timings.selector_ms} ms` : ''}
              {timings.total_ms !== undefined ? ` · Итого: ${timings.total_ms} ms` : ''}
            </div>
          )}
        </div>
        {onToggle && (
          <button className="link-button" onClick={onToggle}>
            {collapsed ? 'Развернуть' : 'Свернуть'}
          </button>
        )}
      </div>
      {!collapsed && (
        <div className="suggestions">
          {loading && !progress && <div className="chat-meta">Генерирую...</div>}
          {!loading && suggestions.length === 0 && (
            <div className="chat-meta">Нажмите “Сгенерировать до конца”</div>
          )}
          {suggestions.map((item, index) => {
            const text = coerceText(item.text || '').trim()
            const translationKey = selectedChatId ? `${selectedChatId}:${index}` : `${index}`
            return (
              <div
                key={`${index}-${text.slice(0, 12)}`}
                className={`suggestion-card ${index === recommendedIndex ? 'recommended' : ''}`}
              >
                <div className="suggestion-meta">
                  Вариант {index + 1}
                  {item.type ? ` · ${item.type}` : ''}
                  {index === recommendedIndex ? ' · рекомендовано' : ''}
                </div>
                <div className="suggestion-main">
                  <div className="suggestion-text">{text}</div>
                  <div className="suggestion-actions">
                    <button className="button secondary" onClick={() => onInsert(text)}>
                      Вставить
                    </button>
                    {onSend && (
                      <button className="button primary" onClick={() => onSend(text)}>
                        Отправить
                      </button>
                    )}
                    <button className="button secondary" onClick={() => onTranslate?.(index, text)}>
                      Перевести
                    </button>
                  </div>
                </div>
                {translateLoading?.[translationKey] && (
                  <div className="suggestion-translate-loading">
                    <span className="spinner" />
                    Перевожу...
                  </div>
                )}
                {translations?.[translationKey] && (
                  <div className="suggestion-translation">{translations[translationKey]}</div>
                )}
              </div>
            )
          })}
        </div>
      )}
      {collapsed && <div className="chat-meta">Варианты скрыты</div>}
    </div>
  )
}
