import { modelSections } from './constants'
import type { ModelData } from './types'

interface Props {
  modelView: 'generation' | 'profile'
  modelTab: 'profile' | 'dna'
  setModelView: (value: 'generation' | 'profile') => void
  setModelTab: (value: 'profile' | 'dna') => void
  dnaTab: string
  setDnaTab: (value: string) => void
  modelForm: ModelData
  setModelForm: (value: ModelData) => void
  onSave: () => void
  onDelete: () => void
  onClear: () => void
  error?: string
  embedded?: boolean
}

export default function ModelEditor({
  modelView,
  modelTab,
  setModelView,
  setModelTab,
  dnaTab,
  setDnaTab,
  modelForm,
  setModelForm,
  onSave,
  onDelete,
  onClear,
  error,
  embedded = false,
}: Props) {
  const rootClassName = embedded ? 'model-editor-embedded' : 'panel model-editor'

  return (
    <div className={rootClassName}>
      <div className="model-topbar">
        <div />
        {modelForm.id && <div className="chat-meta">ID: {modelForm.id}</div>}
      </div>

      <div className="model-tabs">
        <button
          className={`tab-button ${modelView === 'profile' && modelTab === 'profile' ? 'active' : ''}`}
          onClick={() => {
            setModelView('profile')
            setModelTab('profile')
          }}
        >
          Профиль
        </button>
        <button
          className={`tab-button ${modelView === 'profile' && modelTab === 'dna' ? 'active' : ''}`}
          onClick={() => {
            setModelView('profile')
            setModelTab('dna')
          }}
        >
          DNA / Lore Map
        </button>
      </div>

      {modelView === 'profile' && modelTab === 'profile' && (
        <div className="section">
          <h3>Профиль личности</h3>
          <label>Имя</label>
          <input
            type="text"
            value={modelForm.name || ''}
            onChange={(event) => setModelForm({ ...modelForm, name: event.target.value })}
          />
          <label>Handle / ник</label>
          <input
            type="text"
            value={modelForm.handle || ''}
            onChange={(event) => setModelForm({ ...modelForm, handle: event.target.value })}
          />
          <label>Био</label>
          <textarea
            rows={2}
            value={modelForm.bio || ''}
            onChange={(event) => setModelForm({ ...modelForm, bio: event.target.value })}
          />
          <label>Голос / манера речи</label>
          <textarea
            rows={2}
            value={modelForm.voice || ''}
            onChange={(event) => setModelForm({ ...modelForm, voice: event.target.value })}
          />
          <label>Аудитория</label>
          <textarea
            rows={2}
            value={modelForm.audience || ''}
            onChange={(event) => setModelForm({ ...modelForm, audience: event.target.value })}
          />
          <label>Темы</label>
          <textarea
            rows={2}
            value={modelForm.themes || ''}
            onChange={(event) => setModelForm({ ...modelForm, themes: event.target.value })}
          />
          <label>Табу / запреты</label>
          <textarea
            rows={2}
            value={modelForm.taboos || ''}
            onChange={(event) => setModelForm({ ...modelForm, taboos: event.target.value })}
          />
          <label>Стиль / заметки</label>
          <textarea
            rows={2}
            value={modelForm.style_notes || ''}
            onChange={(event) => setModelForm({ ...modelForm, style_notes: event.target.value })}
          />
          {error && <div className="chat-meta">{error}</div>}
          <div className="composer-actions">
            <button className="button secondary" onClick={onClear}>
              Очистить
            </button>
            {modelForm.id && (
              <button className="button secondary" onClick={onDelete}>
                Удалить
              </button>
            )}
            <button className="button primary" onClick={onSave}>
              Сохранить
            </button>
          </div>
        </div>
      )}

      {modelView === 'profile' && modelTab === 'dna' && (
        <div className="section model-sections">
          <h3>DNA / Lore Map</h3>
          <div className="dna-layout">
            <div className="dna-tabs">
              {modelSections.map((section) => (
                <button
                  key={`dna-${section.title}`}
                  className={`dna-tab ${dnaTab === section.title ? 'active' : ''}`}
                  onClick={() => setDnaTab(section.title)}
                >
                  {section.title}
                </button>
              ))}
            </div>
            <div className="dna-content">
              {modelSections
                .filter((section) => section.title === dnaTab)
                .map((section) => (
                  <div key={section.title} className="model-section">
                    <h4>{section.title}</h4>
                    {section.fields.map((field) => (
                      <div key={`${section.title}-${field}`} className="model-field">
                        <label>{field}</label>
                        <input
                          type="text"
                          value={modelForm.sections?.[section.title]?.[field] || ''}
                          onChange={(event) =>
                            setModelForm({
                              ...modelForm,
                              sections: {
                                ...(modelForm.sections || {}),
                                [section.title]: {
                                  ...(modelForm.sections?.[section.title] || {}),
                                  [field]: event.target.value,
                                },
                              },
                            })
                          }
                        />
                      </div>
                    ))}
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
