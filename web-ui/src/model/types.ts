export interface SavedPrompt {
  id: string
  title?: string
  prompt?: string
  negative_prompt?: string
  aspect_ratio?: string
  notes?: string
}

export interface ModelData {
  id?: string
  name?: string
  handle?: string
  bio?: string
  voice?: string
  audience?: string
  themes?: string
  taboos?: string
  style_notes?: string
  prompt_model?: string
  sections?: Record<string, Record<string, string>>
  traffic_settings?: any
  sales_settings?: any
  saved_prompts?: SavedPrompt[]
  threads_presets?: any[]
}

export interface ModelOutput {
  image?: any
  style?: any
  calendar?: any
}
