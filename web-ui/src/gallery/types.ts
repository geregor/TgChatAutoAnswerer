export type TagType = 'outfit' | 'location' | 'environment' | string

export interface AssetTag {
  id: string
  asset_id: string
  type: TagType
  label: string
  source?: string
  created_at?: string
}

export interface GalleryAsset {
  id: string
  url?: string
  file_name?: string
  original_name?: string
  mime?: string
  size?: number
  is_portrait?: boolean
  created_at?: string
  updated_at?: string
  tags?: AssetTag[]
}

export interface PresetSection {
  key: string
  label: string
  type: 'portrait' | 'tag'
  tag_type?: TagType
  tag_types?: TagType[]
  required?: boolean
  max?: number
}

export interface PresetSchema {
  version?: number
  default_prompt?: string
  format_note?: string
  sections?: PresetSection[]
}

export interface PromptPreset {
  id: string
  name: string
  description?: string
  schema?: PresetSchema
}

export interface PromptBuild {
  id: string
  preset_id: string
  title?: string
  prompt_text?: string
  payload?: Record<string, any>
  created_at?: string
  updated_at?: string
}

export interface PromptBuildReference {
  ref_index?: number
  section?: string
  label?: string
  type?: string
  tag_type?: string
  asset_id?: string
  tag_label?: string
  is_portrait?: boolean
}

export interface PromptTemplateArgument {
  type: string
  default: string
}

export interface PromptTemplateEnvironmentElement {
  type: string
  value: string
}

export interface PromptTemplate {
  id: string
  title: string
  mode: 'image_generation'
  version: string
  template: {
    meta?: {
      aspect_ratio?: string
      quality?: string
      style?: string
      resolution?: string
    }
    reference?: {
      use_reference_image?: boolean
      preserve_identity?: boolean
      identity_strength?: 'low' | 'medium' | 'high'
      notes?: string
    }
    scene?: {
      location?: string
      time?: string
      atmosphere?: string
      environment_elements?: PromptTemplateEnvironmentElement[]
    }
    subject?: {
      count?: number
      description?: string
      pose?: {
        body?: string
        hands?: string[]
        expression?: string
      }
      appearance?: {
        hair?: string
        skin?: string
        makeup?: string
      }
      outfit?: {
        top?: string
        bottom?: string
        full_body?: string
        accessories?: string[]
      }
    }
    camera?: {
      device?: string
      lens?: string
      angle?: string
      distance?: string
      framing?: string
      imperfections?: string[]
    }
    lighting?: {
      type?: string
      temperature?: string
      effects?: string[]
    }
    composition?: {
      layout?: string
      subject_frame_coverage?: number
      focus?: string
      depth_of_field?: string
    }
    negative?: string[]
  }
  arguments?: Record<string, PromptTemplateArgument>
  render?: {
    prompt_style?: 'compact' | 'detailed_natural_language'
    include_negative?: boolean
  }
}

