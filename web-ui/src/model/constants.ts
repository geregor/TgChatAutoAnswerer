export const modelSections = [
  {
    title: 'Идентичность',
    fields: [
      'Пол',
      'Возраст (реальный/воспринимаемый)',
      'Дата рождения',
      'Знак зодиака',
      'Этническая принадлежность',
      'Национальность',
      'Город / страна',
      'Языки / акцент',
      'Убеждения / мировоззрение',
    ],
  },
  {
    title: 'Внешность',
    fields: [
      'Рост',
      'Тип телосложения',
      'Тон кожи',
      'Детали кожи (шрамы, веснушки и т. д.)',
      'Цвет волос',
      'Стиль волос',
      'Цвет глаз',
      'Выражение глаз',
      'Макияж (когда / зачем)',
      'Фирменная деталь',
    ],
  },
  {
    title: 'Стиль',
    fields: [
      'Стиль одежды (повседневный)',
      'Стиль одежды (особый)',
      'Цветовая палитра',
      'Любимые бренды',
      'Никогда не носит',
      'Аксессуары',
      'Домашний образ',
      'Публичный образ',
      'Связь настроения и наряда',
    ],
  },
  {
    title: 'Психология',
    fields: [
      'Тип личности',
      'Базовое эмоциональное состояние',
      'Главное желание',
      'Главный страх',
      'Внутренний конфликт',
      'Уязвимости',
      'Триггеры',
    ],
  },
  {
    title: 'Прошлое (0–18 лет)',
    fields: [
      'Структура семьи',
      'Отношения с матерью',
      'Отношения с отцом',
      'Детская травма',
      'Счастливое воспоминание',
      'Подростковый кризис',
      'Детская мечта',
    ],
  },
  {
    title: 'Настоящее',
    fields: [
      'Работа / занятие',
      'Дневной распорядок',
      'Образ жизни',
      'Хобби',
      'Музыкальный вкус',
      'Еда / напитки',
      'Социальное поведение',
      'Что она постит',
      'Что она скрывает',
    ],
  },
  {
    title: 'Отношения',
    fields: [
      'Взгляд на любовь',
      'Прошлая сердечная боль',
      'Стиль привязанности',
      'Что она ценит в мужчинах',
      'Что её отталкивает',
      'Стиль флирта',
      'Границы',
      'Эмоциональный темп',
    ],
  },
]

export const createEmptySections = () => {
  const sections: Record<string, Record<string, string>> = {}
  modelSections.forEach((section) => {
    sections[section.title] = {}
    section.fields.forEach((field) => {
      sections[section.title][field] = ''
    })
  })
  return sections
}

export const defaultTrafficSettings = {
  warmup_days: 10,
  no_link_days: 14,
  soft_flirt_after_days: 7,
  threads_daily: 3,
  instagram_daily: 1,
  language: 'en',
  topic_pool: 'coffee, sunsets, music, art, travel, gym',
  stage: 'warmup',
  escalation: [
    { label: 'Day 1', posts: 1 },
    { label: 'Day 2', posts: 2 },
    { label: 'Day 3', posts: 3 },
    { label: 'Week', posts: 3 },
    { label: 'Growth', posts: 5 },
    { label: 'Max', posts: 7 },
  ],
  rules: {
    no_lingerie: true,
    no_bed: true,
    no_explicit: true,
    no_spam: true,
    no_links: true,
  },
  allowed: {
    selfies: true,
    casual: true,
    natural_bg: true,
  },
}

export const defaultSalesSettings = {
  golden_rules: [
    'Be interesting and warm, without pressure.',
    'Remember the role: fantasy, not real-life commitments.',
    'Every interaction should gently increase desire to support.',
  ],
  donor_mindset: [
    'Exclusivity: make the supporter feel chosen.',
    'Emotion -> value: feelings are the main product.',
    'Personal touch: remember details from past chats.',
  ],
  tactics: [
    'Soft gifts (surprise content) to build gratitude.',
    'Flirt without pressure.',
    'Gradual escalation: tease → exclusive → custom.',
    'Engaging questions to increase involvement.',
  ],
  retention: [
    'Strategic freebies (rare).',
    'Savior technique: share a vulnerable moment without asking directly.',
    'Instant reaction to tips/donations.',
  ],
  donation_targets: [],
  objections: [],
  ppv_formula: { hook: '', story: '', inside: '', cta: '', urgency: '' },
  broadcast: { max_per_day: 2, variety: true, future_selling: true },
  notes: '',
}
