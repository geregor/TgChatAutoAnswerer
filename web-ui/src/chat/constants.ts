export const avatarPalette = [
  '#4dd0e1',
  '#81c784',
  '#ffb74d',
  '#ba68c8',
  '#ff8a65',
  '#aed581',
  '#64b5f6',
  '#f06292',
]

export const defaultTypeFilter = {
  private: true,
  bot: true,
  group: true,
  supergroup: true,
  channel: true,
}

export const typeLabels: Record<string, string> = {
  private: 'Личные',
  bot: 'Боты',
  group: 'Группы',
  supergroup: 'Супергруппы',
  channel: 'Каналы',
}

export const emptyAiSettings = {
  system_prompt: '',
  tone: 'нейтральный',
  style_notes: '',
  history_limit: 20,
  variants: 4,
  model: '',
  selector_model: '',
  temperature: 0.7,
  include_images: true,
  max_images: 3,
  persona_timezone: '',
  persona_location: '',
  viewer_timezone: 'Europe/Moscow',
  use_time_context: true,
}
