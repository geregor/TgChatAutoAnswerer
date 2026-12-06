import type { ModelData } from './types'

interface Props {
  models: ModelData[]
  selectedId: string | null
  onSelect: (id: string) => void
  onNew: () => void
}

export default function ModelList({ models, selectedId, onSelect, onNew }: Props) {
  return (
    <div className="panel model-list">
      <div className="section-header">
        <h3>AI модели</h3>
        <button className="button secondary" onClick={onNew}>
          Новая
        </button>
      </div>
      <div className="model-list-body">
        {models.length === 0 && <div className="chat-meta">Нет моделей</div>}
        {models.map((model) => (
          <button
            key={model.id}
            className={`model-item ${selectedId === model.id ? 'active' : ''}`}
            onClick={() => model.id && onSelect(model.id)}
          >
            <div className="chat-title">{model.name || 'Без имени'}</div>
            <div className="chat-meta">{model.handle || model.id}</div>
          </button>
        ))}
      </div>
    </div>
  )
}
