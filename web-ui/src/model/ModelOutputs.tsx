import type { ModelData, ModelOutput, SavedPrompt } from './types'
import { buildWeeks, formatOutput, getInstagramEntry, getThreadsList, normalizeDayValue, normalizeHashtags } from './utils'
import ModelEditor from './ModelEditor'

interface Props {
  outputTab: 'bio' | 'prompts' | 'style' | 'calendar' | 'traffic' | 'sales'
  setOutputTab: (value: 'bio' | 'prompts' | 'style' | 'calendar' | 'traffic' | 'sales') => void
  savedPrompts: SavedPrompt[]
  onDeletePrompt: (id: string) => void
  output: ModelOutput
  copyText: (text: string) => void
  selectedDay: number | null
  setSelectedDay: (value: number | null) => void
  modelView: 'generation' | 'profile'
  modelTab: 'profile' | 'dna'
  setModelView: (value: 'generation' | 'profile') => void
  setModelTab: (value: 'profile' | 'dna') => void
  dnaTab: string
  setDnaTab: (value: string) => void
  modelForm: ModelData
  setModelForm: (value: ModelData) => void
  onSaveModel: () => void
  onDeleteModel: () => void
  onClearModel: () => void
  error?: string
  embedded?: boolean
}

export default function ModelOutputs({
  outputTab,
  setOutputTab,
  savedPrompts,
  onDeletePrompt,
  output,
  copyText,
  selectedDay,
  setSelectedDay,
  modelView,
  modelTab,
  setModelView,
  setModelTab,
  dnaTab,
  setDnaTab,
  modelForm,
  setModelForm,
  onSaveModel,
  onDeleteModel,
  onClearModel,
  error,
  embedded = false,
}: Props) {
  const calendarDaysList = Array.isArray(output.calendar?.data?.days)
    ? output.calendar.data.days
    : (Array.isArray(output.calendar?.days) ? output.calendar.days : [])
  const trafficSettings = modelForm.traffic_settings || {}
  const salesSettings = modelForm.sales_settings || {}
  const salesTargets = Array.isArray(salesSettings.donation_targets) ? salesSettings.donation_targets : []
  const salesObjections = Array.isArray(salesSettings.objections) ? salesSettings.objections : []

  const updateTraffic = (next: any) => {
    setModelForm({ ...modelForm, traffic_settings: next })
  }

  const updateTrafficSettings = (patch: Record<string, any>) => {
    updateTraffic({ ...trafficSettings, ...patch })
  }

  const updateTrafficRule = (key: string, value: boolean) => {
    updateTraffic({
      ...trafficSettings,
      rules: { ...(trafficSettings.rules || {}), [key]: value },
    })
  }

  const updateTrafficAllowed = (key: string, value: boolean) => {
    updateTraffic({
      ...trafficSettings,
      allowed: { ...(trafficSettings.allowed || {}), [key]: value },
    })
  }

  const updateTrafficEscalation = (index: number, posts: number) => {
    const source = Array.isArray(trafficSettings.escalation) ? trafficSettings.escalation : []
    const escalation = source.map((step: any, idx: number) => (idx === index ? { ...step, posts } : step))
    updateTraffic({ ...trafficSettings, escalation })
  }

  const updateSales = (next: any) => {
    setModelForm({ ...modelForm, sales_settings: next })
  }

  const updateSalesSettings = (patch: Record<string, any> | ((current: any) => any)) => {
    const next = typeof patch === 'function' ? patch(salesSettings) : { ...salesSettings, ...patch }
    updateSales(next)
  }

  const updateSalesList = (key: string, rawText: string) => {
    const lines = rawText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    updateSalesSettings({ [key]: lines })
  }

  const addSalesTarget = () => {
    const nextTarget = { id: `target_${Date.now()}`, title: '', price: '', pitch: '' }
    updateSalesSettings({ donation_targets: [...salesTargets, nextTarget] })
  }

  const updateSalesTarget = (id: string, key: 'title' | 'price' | 'pitch', value: string) => {
    updateSalesSettings({
      donation_targets: salesTargets.map((item: any) => (item.id === id ? { ...item, [key]: value } : item)),
    })
  }

  const removeSalesTarget = (id: string) => {
    updateSalesSettings({ donation_targets: salesTargets.filter((item: any) => item.id !== id) })
  }

  const addSalesObjection = () => {
    const nextItem = { id: `objection_${Date.now()}`, objection: '', reply: '' }
    updateSalesSettings({ objections: [...salesObjections, nextItem] })
  }

  const updateSalesObjection = (id: string, key: 'objection' | 'reply', value: string) => {
    updateSalesSettings({
      objections: salesObjections.map((item: any) => (item.id === id ? { ...item, [key]: value } : item)),
    })
  }

  const removeSalesObjection = (id: string) => {
    updateSalesSettings({ objections: salesObjections.filter((item: any) => item.id !== id) })
  }

  const content = (
    <div className="section">
        <div className="output-tabs">
          <button className={`tab-button ${outputTab === 'bio' ? 'active' : ''}`} onClick={() => setOutputTab('bio')}>
            Биография
          </button>
          <button className={`tab-button ${outputTab === 'prompts' ? 'active' : ''}`} onClick={() => setOutputTab('prompts')}>
            Промпты
          </button>
          <button className={`tab-button ${outputTab === 'style' ? 'active' : ''}`} onClick={() => setOutputTab('style')}>
            Style guide
          </button>
          <button className={`tab-button ${outputTab === 'calendar' ? 'active' : ''}`} onClick={() => setOutputTab('calendar')}>
            Контент-план
          </button>
          <button className={`tab-button ${outputTab === 'traffic' ? 'active' : ''}`} onClick={() => setOutputTab('traffic')}>
            Контент/Трафик
          </button>
          <button className={`tab-button ${outputTab === 'sales' ? 'active' : ''}`} onClick={() => setOutputTab('sales')}>
            Продажи
          </button>
        </div>

        {outputTab === 'bio' && (
          <ModelEditor
            embedded
            modelView={modelView}
            modelTab={modelTab}
            setModelView={setModelView}
            setModelTab={setModelTab}
            dnaTab={dnaTab}
            setDnaTab={setDnaTab}
            modelForm={modelForm}
            setModelForm={setModelForm}
            onSave={onSaveModel}
            onDelete={onDeleteModel}
            onClear={onClearModel}
            error={error}
          />
        )}

        {outputTab === 'prompts' && (
          <>
            <div className="section-header">
              <h3>Промпты для изображений</h3>
              <button className="link-button" onClick={() => copyText(JSON.stringify(savedPrompts, null, 2))}>
                Копировать все
              </button>
            </div>
            <div className="prompt-list">
              {savedPrompts.length === 0 && <div className="chat-meta">Пока нет данных</div>}
              {savedPrompts.map((item) => (
                <div key={item.id} className="prompt-card">
                  <div className="prompt-header">
                    <strong>{item.title || 'Без названия'}</strong>
                    <div className="prompt-actions">
                      <button className="link-button" onClick={() => copyText(item.prompt || '')}>Prompt</button>
                      {item.negative_prompt && (
                        <button className="link-button" onClick={() => copyText(item.negative_prompt || '')}>Negative</button>
                      )}
                      {item.aspect_ratio && (
                        <button className="link-button" onClick={() => copyText(item.aspect_ratio || '')}>Ratio</button>
                      )}
                      <button className="link-button danger" onClick={() => onDeletePrompt(item.id)}>
                        Удалить
                      </button>
                    </div>
                  </div>
                  <div className="prompt-body">
                    <div className="chat-meta">Prompt</div>
                    <div className="output-box">{item.prompt || '—'}</div>
                    {item.negative_prompt && (
                      <>
                        <div className="chat-meta">Negative</div>
                        <div className="output-box">{item.negative_prompt}</div>
                      </>
                    )}
                    {(item.aspect_ratio || item.notes) && (
                      <div className="prompt-notes">
                        {item.aspect_ratio && <span>Ratio: {item.aspect_ratio}</span>}
                        {item.notes && <span>{item.notes}</span>}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {outputTab === 'style' && (
          <>
            <div className="section-header">
              <h3>Style guide</h3>
              <button className="link-button" onClick={() => copyText(formatOutput(output.style))}>
                Копировать
              </button>
            </div>
            <pre className="output-box">{formatOutput(output.style) || 'Пока нет данных'}</pre>
          </>
        )}

        {outputTab === 'calendar' && (
          <>
            <div className="section-header">
              <h3>Контент-план</h3>
              <button className="link-button" onClick={() => copyText(formatOutput(output.calendar))}>
                Копировать
              </button>
            </div>
            {calendarDaysList.length ? (
              <div className="calendar-wrap">
                <div className="calendar-layout">
                  <div className="calendar-grid">
                    <div className="calendar-week header">
                      {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((label) => (
                        <div key={label} className="calendar-cell header">{label}</div>
                      ))}
                    </div>
                    {buildWeeks(calendarDaysList as any[]).map((week: any[], wIdx: number) => (
                      <div key={`week-${wIdx}`} className="calendar-week">
                        {Array.from({ length: 7 }).map((_, dIdx) => {
                          const day = week[dIdx] as any
                          const index = wIdx * 7 + dIdx
                          if (!day) return <div key={`empty-${wIdx}-${dIdx}`} className="calendar-cell empty"></div>
                          const instagram = getInstagramEntry(day)
                          const threads = getThreadsList(day)
                          return (
                            <button
                              key={`day-${index}`}
                              className={`calendar-cell ${selectedDay === index ? 'active' : ''}`}
                              onClick={() => setSelectedDay(index)}
                            >
                              <div className="calendar-date">{day.date || `День ${index + 1}`}</div>
                              <div className="calendar-theme">{day.theme || instagram?.caption || 'Без темы'}</div>
                              <div className="calendar-badges">
                                {instagram && <span className="badge">IG 1</span>}
                                {threads.length > 0 && <span className="badge">TH {threads.length}</span>}
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    ))}
                  </div>
                  <div className="calendar-detail">
                    {selectedDay === null && <div className="chat-meta">Выберите день</div>}
                    {selectedDay !== null && normalizeDayValue(calendarDaysList[selectedDay]) && (() => {
                      const day = normalizeDayValue(calendarDaysList[selectedDay])
                      if (!day) return <div className="chat-meta">Данные дня недоступны</div>
                      const instagram = getInstagramEntry(day)
                      const threads = getThreadsList(day)
                      return (
                        <div className="calendar-card">
                          <div className="chat-meta">Instagram (1 фото)</div>
                          {instagram ? (
                            <>
                              <div className="section-header">
                                <span className="chat-meta">Caption</span>
                                <button className="link-button" onClick={() => copyText(instagram.caption || '')}>Копировать</button>
                              </div>
                              <div className="output-box">{instagram.caption || '—'}</div>
                              <div className="section-header">
                                <span className="chat-meta">Hashtags</span>
                                <button className="link-button" onClick={() => copyText(normalizeHashtags(instagram.hashtags).join(' '))}>
                                  Копировать
                                </button>
                              </div>
                              <div className="output-box">{normalizeHashtags(instagram.hashtags).join(' ') || '—'}</div>
                              <div className="section-header">
                                <span className="chat-meta">Media prompt</span>
                                <button className="link-button" onClick={() => copyText(instagram.media_prompt || '')}>Копировать</button>
                              </div>
                              <div className="output-box">{instagram.media_prompt || '—'}</div>
                            </>
                          ) : (
                            <div className="chat-meta">Нет Instagram данных</div>
                          )}
                          <div className="chat-meta">Threads</div>
                          {threads.length === 0 && <div className="chat-meta">Нет постов Threads</div>}
                          {threads.map((item: any, idx: number) => (
                            <div key={`th-${idx}`} className="output-box">
                              {item.caption || '—'}
                            </div>
                          ))}
                        </div>
                      )
                    })()}
                  </div>
                </div>
              </div>
            ) : (
              <div className="chat-meta">Пока нет данных</div>
            )}
          </>
        )}

        {outputTab === 'traffic' && (
          <div className="traffic-panel">
            <div className="traffic-section">
              <div className="section-header">
                <h3>Регламент и анти-бан</h3>
                <button className="link-button" onClick={onSaveModel}>Сохранить</button>
              </div>
              <div className="traffic-grid">
                <div className="traffic-card">
                  <h4>Разогрев</h4>
                  <label>Дней разогрева</label>
                  <input
                    type="number"
                    min={0}
                    value={trafficSettings.warmup_days ?? 0}
                    onChange={(event) => updateTrafficSettings({ warmup_days: Number(event.target.value) })}
                  />
                  <label>Мягкий флирт после (дней)</label>
                  <input
                    type="number"
                    min={0}
                    value={trafficSettings.soft_flirt_after_days ?? 0}
                    onChange={(event) => updateTrafficSettings({ soft_flirt_after_days: Number(event.target.value) })}
                  />
                  <label>Стадия</label>
                  <select
                    value={trafficSettings.stage || 'warmup'}
                    onChange={(event) => updateTrafficSettings({ stage: event.target.value })}
                  >
                    <option value="warmup">Разогрев</option>
                    <option value="normal">Обычный</option>
                    <option value="after">Поздний (флирт)</option>
                  </select>
                  <div className="chat-meta">Первые дни — мягкие вопросы и повседневные темы.</div>
                </div>

                <div className="traffic-card">
                  <h4>Запрещено на старте</h4>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={Boolean(trafficSettings.rules?.no_lingerie)}
                      onChange={(event) => updateTrafficRule('no_lingerie', event.target.checked)}
                    />
                    Белье / нижнее белье
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={Boolean(trafficSettings.rules?.no_bed)}
                      onChange={(event) => updateTrafficRule('no_bed', event.target.checked)}
                    />
                    Фото на кровати
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={Boolean(trafficSettings.rules?.no_explicit)}
                      onChange={(event) => updateTrafficRule('no_explicit', event.target.checked)}
                    />
                    Сексуальные позы
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={Boolean(trafficSettings.rules?.no_spam)}
                      onChange={(event) => updateTrafficRule('no_spam', event.target.checked)}
                    />
                    Спам / жесткие CTA
                  </label>
                </div>

                <div className="traffic-card">
                  <h4>Что работает</h4>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={Boolean(trafficSettings.allowed?.selfies)}
                      onChange={(event) => updateTrafficAllowed('selfies', event.target.checked)}
                    />
                    Селфи + естественный свет
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={Boolean(trafficSettings.allowed?.casual)}
                      onChange={(event) => updateTrafficAllowed('casual', event.target.checked)}
                    />
                    Повседневная одежда
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={Boolean(trafficSettings.allowed?.natural_bg)}
                      onChange={(event) => updateTrafficAllowed('natural_bg', event.target.checked)}
                    />
                    Естественный фон (улица, дом)
                  </label>
                </div>

                <div className="traffic-card">
                  <h4>Ссылки</h4>
                  <label>Без ссылок (дней)</label>
                  <input
                    type="number"
                    min={0}
                    value={trafficSettings.no_link_days ?? 0}
                    onChange={(event) => updateTrafficSettings({ no_link_days: Number(event.target.value) })}
                  />
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={Boolean(trafficSettings.rules?.no_links)}
                      onChange={(event) => updateTrafficRule('no_links', event.target.checked)}
                    />
                    Запрет ссылок в разогрев
                  </label>
                </div>
              </div>
            </div>

            <div className="traffic-section">
              <h3>Планер эскалации частоты</h3>
              <div className="traffic-escalation">
                {(Array.isArray(trafficSettings.escalation) ? trafficSettings.escalation : []).map((step: any, idx: number) => (
                  <div key={`esc-${idx}`} className="traffic-row">
                    <div className="traffic-label">{step.label || `Шаг ${idx + 1}`}</div>
                    <input
                      type="number"
                      min={0}
                      value={step.posts ?? 0}
                      onChange={(event) => updateTrafficEscalation(idx, Number(event.target.value))}
                    />
                    <div className="chat-meta">постов/день</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {outputTab === 'sales' && (
          <div className="sales-panel">
            <div className="section-header">
              <h3>Психология продаж</h3>
              <button className="link-button" onClick={onSaveModel}>Сохранить</button>
            </div>

            <div className="sales-grid">
              <div className="sales-card">
                <h4>Золотые правила</h4>
                <textarea
                  rows={4}
                  value={(Array.isArray(salesSettings.golden_rules) ? salesSettings.golden_rules : []).join('\n')}
                  onChange={(event) => updateSalesList('golden_rules', event.target.value)}
                />
              </div>
              <div className="sales-card">
                <h4>Мышление доноров</h4>
                <textarea
                  rows={4}
                  value={(Array.isArray(salesSettings.donor_mindset) ? salesSettings.donor_mindset : []).join('\n')}
                  onChange={(event) => updateSalesList('donor_mindset', event.target.value)}
                />
              </div>
              <div className="sales-card">
                <h4>Тактики вовлечения</h4>
                <textarea
                  rows={4}
                  value={(Array.isArray(salesSettings.tactics) ? salesSettings.tactics : []).join('\n')}
                  onChange={(event) => updateSalesList('tactics', event.target.value)}
                />
              </div>
              <div className="sales-card">
                <h4>Удержание и прогрев</h4>
                <textarea
                  rows={4}
                  value={(Array.isArray(salesSettings.retention) ? salesSettings.retention : []).join('\n')}
                  onChange={(event) => updateSalesList('retention', event.target.value)}
                />
              </div>
            </div>

            <div className="sales-section">
              <div className="section-header">
                <h4>Цели доната</h4>
                <button className="link-button" onClick={addSalesTarget}>Добавить цель</button>
              </div>
              <div className="sales-list">
                {salesTargets.length === 0 && <div className="chat-meta">Целей пока нет</div>}
                {salesTargets.map((goal: any) => (
                  <div key={goal.id} className="sales-row">
                    <input
                      type="text"
                      placeholder="Цель"
                      value={goal.title || ''}
                      onChange={(event) => updateSalesTarget(goal.id, 'title', event.target.value)}
                    />
                    <input
                      type="text"
                      placeholder="Цена"
                      value={goal.price || ''}
                      onChange={(event) => updateSalesTarget(goal.id, 'price', event.target.value)}
                    />
                    <input
                      type="text"
                      placeholder="Pitch"
                      value={goal.pitch || ''}
                      onChange={(event) => updateSalesTarget(goal.id, 'pitch', event.target.value)}
                    />
                    <button className="link-button danger" onClick={() => removeSalesTarget(goal.id)}>
                      Удалить
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="sales-section">
              <h4>Возражения и ответы</h4>
              <div className="section-header">
                <div />
                <button className="link-button" onClick={addSalesObjection}>Добавить</button>
              </div>
              <div className="sales-list">
                {salesObjections.length === 0 && <div className="chat-meta">Возражений пока нет</div>}
                {salesObjections.map((item: any) => (
                  <div key={item.id} className="sales-row">
                    <input
                      type="text"
                      placeholder="Возражение"
                      value={item.objection || ''}
                      onChange={(event) => updateSalesObjection(item.id, 'objection', event.target.value)}
                    />
                    <input
                      type="text"
                      placeholder="Ответ"
                      value={item.reply || ''}
                      onChange={(event) => updateSalesObjection(item.id, 'reply', event.target.value)}
                    />
                    <div />
                    <button className="link-button danger" onClick={() => removeSalesObjection(item.id)}>
                      Удалить
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="sales-section">
              <h4>Заметки</h4>
              <textarea
                rows={3}
                value={salesSettings.notes || ''}
                onChange={(event) => updateSalesSettings({ notes: event.target.value })}
              />
            </div>
          </div>
        )}
      </div>
  )

  if (embedded) {
    return <div className="model-output-embedded">{content}</div>
  }

  return (
    <div className="panel model-output">
      {content}
    </div>
  )
}
