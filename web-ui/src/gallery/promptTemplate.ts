import type { PromptTemplate } from './types'

export interface PromptTemplateValidationIssue {
  level: 'warning' | 'error'
  code: string
  message: string
}

type PromptTemplateInterpretation =
  | {
      mode: 'text'
      source: string
      prompt: string
      negativePrompt: string
      normalized: null
      issues: PromptTemplateValidationIssue[]
      error: string
    }
  | {
      mode: 'json'
      source: string
      prompt: string
      negativePrompt: string
      normalized: PromptTemplate
      issues: PromptTemplateValidationIssue[]
      error: string
    }

const uniq = (values: Array<string | undefined | null>) =>
  Array.from(new Set(values.map((value) => String(value || '').trim()).filter(Boolean)))

const joinList = (values: Array<string | undefined | null>, separator = ', ') =>
  values
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(separator)

const includesToken = (value: string, tokens: string[]) => {
  const haystack = String(value || '').trim().toLowerCase()
  return tokens.some((token) => haystack.includes(token))
}

export const normalizePromptTemplate = (input: Partial<PromptTemplate>): PromptTemplate => ({
  id: input.id || 'untitled_prompt',
  title: input.title || 'Untitled Prompt',
  mode: 'image_generation',
  version: input.version || '1.0',
  template: {
    meta: {
      aspect_ratio: input.template?.meta?.aspect_ratio || '9:16',
      quality: input.template?.meta?.quality || 'ultra_photorealistic',
      style: input.template?.meta?.style || 'raw realistic photography',
      resolution: input.template?.meta?.resolution || 'high detail',
    },
    reference: {
      use_reference_image: input.template?.reference?.use_reference_image ?? false,
      preserve_identity: input.template?.reference?.preserve_identity ?? false,
      identity_strength: input.template?.reference?.identity_strength || 'high',
      notes: input.template?.reference?.notes || '',
    },
    scene: {
      location: input.template?.scene?.location || 'indoor setting',
      time: input.template?.scene?.time || '',
      atmosphere: input.template?.scene?.atmosphere || '',
      environment_elements: input.template?.scene?.environment_elements || [],
    },
    subject: {
      count: input.template?.subject?.count || 1,
      description: input.template?.subject?.description || 'young woman',
      pose: {
        body: input.template?.subject?.pose?.body || '',
        hands: input.template?.subject?.pose?.hands || [],
        expression: input.template?.subject?.pose?.expression || '',
      },
      appearance: {
        hair: input.template?.subject?.appearance?.hair || '',
        skin: input.template?.subject?.appearance?.skin || '',
        makeup: input.template?.subject?.appearance?.makeup || '',
      },
      outfit: {
        top: input.template?.subject?.outfit?.top || '',
        bottom: input.template?.subject?.outfit?.bottom || '',
        full_body: input.template?.subject?.outfit?.full_body || '',
        accessories: input.template?.subject?.outfit?.accessories || [],
      },
    },
    camera: {
      device: input.template?.camera?.device || '',
      lens: input.template?.camera?.lens || '',
      angle: input.template?.camera?.angle || 'eye level',
      distance: input.template?.camera?.distance || '',
      framing: input.template?.camera?.framing || '',
      imperfections: input.template?.camera?.imperfections || [],
    },
    lighting: {
      type: input.template?.lighting?.type || '',
      temperature: input.template?.lighting?.temperature || '',
      effects: input.template?.lighting?.effects || [],
    },
    composition: {
      layout: input.template?.composition?.layout || 'single frame',
      subject_frame_coverage: input.template?.composition?.subject_frame_coverage || 0,
      focus: input.template?.composition?.focus || '',
      depth_of_field: input.template?.composition?.depth_of_field || '',
    },
    negative: uniq(input.template?.negative || []),
  },
  arguments: input.arguments || {},
  render: {
    prompt_style: input.render?.prompt_style || 'detailed_natural_language',
    include_negative: input.render?.include_negative ?? true,
  },
})

export const addSceneElement = (
  input: Partial<PromptTemplate>,
  element: { type: string; value: string }
): PromptTemplate => {
  const normalized = normalizePromptTemplate(input)
  return {
    ...normalized,
    template: {
      ...normalized.template,
      scene: {
        ...normalized.template.scene,
        environment_elements: [...(normalized.template.scene?.environment_elements || []), element],
      },
    },
  }
}

export const removeSceneElement = (input: Partial<PromptTemplate>, index: number): PromptTemplate => {
  const normalized = normalizePromptTemplate(input)
  return {
    ...normalized,
    template: {
      ...normalized.template,
      scene: {
        ...normalized.template.scene,
        environment_elements: (normalized.template.scene?.environment_elements || []).filter((_, idx) => idx !== index),
      },
    },
  }
}

export const addAccessory = (input: Partial<PromptTemplate>, value: string): PromptTemplate => {
  const normalized = normalizePromptTemplate(input)
  return {
    ...normalized,
    template: {
      ...normalized.template,
      subject: {
        ...normalized.template.subject,
        outfit: {
          ...normalized.template.subject?.outfit,
          accessories: [...(normalized.template.subject?.outfit?.accessories || []), value],
        },
      },
    },
  }
}

export const addLightingEffect = (input: Partial<PromptTemplate>, value: string): PromptTemplate => {
  const normalized = normalizePromptTemplate(input)
  return {
    ...normalized,
    template: {
      ...normalized.template,
      lighting: {
        ...normalized.template.lighting,
        effects: [...(normalized.template.lighting?.effects || []), value],
      },
    },
  }
}

export const updateOutfit = (
  input: Partial<PromptTemplate>,
  outfit: Partial<NonNullable<PromptTemplate['template']['subject']>['outfit']>
): PromptTemplate => {
  const normalized = normalizePromptTemplate(input)
  return {
    ...normalized,
    template: {
      ...normalized.template,
      subject: {
        ...normalized.template.subject,
        outfit: {
          ...normalized.template.subject?.outfit,
          ...outfit,
          accessories: outfit.accessories || normalized.template.subject?.outfit?.accessories || [],
        },
      },
    },
  }
}

export const validatePromptTemplate = (input: Partial<PromptTemplate>): PromptTemplateValidationIssue[] => {
  const normalized = normalizePromptTemplate(input)
  const issues: PromptTemplateValidationIssue[] = []
  const sceneText = [
    normalized.template.scene?.location,
    normalized.template.scene?.time,
    normalized.template.scene?.atmosphere,
    ...(normalized.template.scene?.environment_elements || []).map((item) => item.value),
  ]
    .join(' ')
    .toLowerCase()
  const lightingText = [
    normalized.template.lighting?.type,
    normalized.template.lighting?.temperature,
    ...(normalized.template.lighting?.effects || []),
  ]
    .join(' ')
    .toLowerCase()
  const outfitText = [
    normalized.template.subject?.outfit?.top,
    normalized.template.subject?.outfit?.bottom,
    normalized.template.subject?.outfit?.full_body,
    ...(normalized.template.subject?.outfit?.accessories || []),
  ]
    .join(' ')
    .toLowerCase()

  if (
    includesToken(sceneText, ['elevator', 'hotel elevator', '2:21 am', 'night', 'post-party']) &&
    includesToken(lightingText, ['natural daylight', 'sunlight', 'window daylight', 'bright noon'])
  ) {
    issues.push({
      level: 'warning',
      code: 'lighting_scene_conflict',
      message: 'Сцена выглядит ночной/внутренней, но свет описан как дневной.',
    })
  }

  if (
    includesToken(sceneText, ['library', 'study area', 'university', 'bookshelves']) &&
    includesToken(lightingText, ['club flash', 'nightlife', 'rgb party', 'strobe'])
  ) {
    issues.push({
      level: 'warning',
      code: 'mood_scene_conflict',
      message: 'Учебная/library сцена конфликтует с nightclub/party lighting.',
    })
  }

  if (
    includesToken(sceneText, ['gym', 'workout', 'fitness']) &&
    includesToken(outfitText, ['evening gown', 'gown', 'luxury dress', 'ball dress'])
  ) {
    issues.push({
      level: 'warning',
      code: 'outfit_scene_conflict',
      message: 'Спортивная сцена конфликтует с формальным вечерним образом.',
    })
  }

  if (
    normalized.template.reference?.preserve_identity &&
    includesToken(
      [
        normalized.template.reference?.notes,
        normalized.template.subject?.appearance?.hair,
      ].join(' '),
      ['change hair color radically', 'different hair color', 'new face', 'change identity']
    )
  ) {
    issues.push({
      level: 'error',
      code: 'identity_conflict',
      message: 'Включено preserve identity, но описание просит радикально изменить внешность.',
    })
  }

  if (!normalized.template.scene?.location) {
    issues.push({
      level: 'error',
      code: 'missing_location',
      message: 'Не задана location для сцены.',
    })
  }

  if (!normalized.template.subject?.description) {
    issues.push({
      level: 'error',
      code: 'missing_subject',
      message: 'Не задано описание subject.',
    })
  }

  return issues
}

export const renderPromptTemplate = (input: Partial<PromptTemplate>) => {
  const normalized = normalizePromptTemplate(input)
  const issues = validatePromptTemplate(normalized)
  const template = normalized.template

  const sceneElements = (template.scene?.environment_elements || []).map((item) => item.value)
  const poseHands = template.subject?.pose?.hands || []
  const accessories = template.subject?.outfit?.accessories || []
  const lightingEffects = template.lighting?.effects || []
  const imperfections = template.camera?.imperfections || []

  const sections = uniq([
    joinList([template.meta?.quality, template.meta?.style, template.meta?.resolution]),
    joinList([
      template.camera?.device,
      template.camera?.lens,
      template.meta?.aspect_ratio ? `aspect ratio ${template.meta.aspect_ratio}` : '',
    ]),
    template.reference?.use_reference_image ? 'Use uploaded reference image as visual guide.' : '',
    template.reference?.preserve_identity ? 'Preserve identity exactly and avoid face drift.' : '',
    template.reference?.notes || '',
    joinList(
      [
        template.scene?.location ? `Location: ${template.scene.location}` : '',
        template.scene?.time ? `Time: ${template.scene.time}` : '',
        template.scene?.atmosphere ? `Atmosphere: ${template.scene.atmosphere}` : '',
      ],
      '. '
    ),
    sceneElements.length ? `Environment details: ${joinList(sceneElements)}.` : '',
    joinList(
      [
        template.subject?.description || '',
        template.subject?.appearance?.hair ? `Hair: ${template.subject.appearance.hair}` : '',
        template.subject?.appearance?.skin ? `Skin: ${template.subject.appearance.skin}` : '',
        template.subject?.appearance?.makeup ? `Makeup: ${template.subject.appearance.makeup}` : '',
      ],
      '. '
    ),
    joinList(
      [
        template.subject?.pose?.body ? `Pose: ${template.subject.pose.body}` : '',
        poseHands.length ? `Hands: ${joinList(poseHands)}` : '',
        template.subject?.pose?.expression ? `Expression: ${template.subject.pose.expression}` : '',
      ],
      '. '
    ),
    joinList(
      [
        template.subject?.outfit?.full_body ? `Outfit: ${template.subject.outfit.full_body}` : '',
        template.subject?.outfit?.top ? `Top: ${template.subject.outfit.top}` : '',
        template.subject?.outfit?.bottom ? `Bottom: ${template.subject.outfit.bottom}` : '',
      ],
      '. '
    ),
    accessories.length ? `Accessories: ${joinList(accessories)}.` : '',
    joinList(
      [
        template.camera?.angle ? `Camera angle: ${template.camera.angle}` : '',
        template.camera?.distance ? `Distance: ${template.camera.distance}` : '',
        template.camera?.framing ? `Framing: ${template.camera.framing}` : '',
      ],
      '. '
    ),
    imperfections.length ? `Camera imperfections: ${joinList(imperfections)}.` : '',
    joinList(
      [
        template.lighting?.type ? `Lighting: ${template.lighting.type}` : '',
        template.lighting?.temperature ? `Temperature: ${template.lighting.temperature}` : '',
      ],
      '. '
    ),
    lightingEffects.length ? `Lighting effects: ${joinList(lightingEffects)}.` : '',
    joinList(
      [
        template.composition?.layout ? `Layout: ${template.composition.layout}` : '',
        template.composition?.focus ? `Focus: ${template.composition.focus}` : '',
        template.composition?.depth_of_field ? `Depth of field: ${template.composition.depth_of_field}` : '',
      ],
      '. '
    ),
  ])

  return {
    normalized,
    issues,
    prompt: sections.join(' '),
    negativePrompt:
      normalized.render?.include_negative && template.negative?.length ? joinList(template.negative) : '',
  }
}

export const interpretPromptInput = (source: string): PromptTemplateInterpretation => {
  const trimmed = String(source || '').trim()
  if (!trimmed) {
    return {
      mode: 'text',
      source,
      prompt: '',
      negativePrompt: '',
      normalized: null,
      issues: [],
      error: '',
    }
  }

  if (!trimmed.startsWith('{')) {
    return {
      mode: 'text',
      source,
      prompt: trimmed,
      negativePrompt: '',
      normalized: null,
      issues: [],
      error: '',
    }
  }

  try {
    const parsed = JSON.parse(trimmed) as Partial<PromptTemplate>
    const rendered = renderPromptTemplate(parsed)
    return {
      mode: 'json',
      source,
      prompt: rendered.prompt,
      negativePrompt: rendered.negativePrompt,
      normalized: rendered.normalized,
      issues: rendered.issues,
      error: '',
    }
  } catch (error: any) {
    return {
      mode: 'text',
      source,
      prompt: trimmed,
      negativePrompt: '',
      normalized: null,
      issues: [],
      error: error?.message || 'Invalid JSON prompt template',
    }
  }
}
