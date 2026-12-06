export const formatOutput = (payload: any) => {
  if (!payload) return ''
  if (payload.data) return JSON.stringify(payload.data, null, 2)
  return payload.raw || ''
}

export const normalizeHashtags = (value: string[] | string | undefined) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean)
  }
  if (typeof value === 'string') {
    return value
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

export const buildWeeks = <T>(days: T[]) => {
  const weeks: T[][] = []
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7))
  }
  return weeks
}

export const getInstagramEntry = (day: any) => {
  if (!day) return null
  if (typeof day.instagram === 'string') {
    return { caption: day.instagram, hashtags: [], media_prompt: '' }
  }
  if (Array.isArray(day.instagram)) {
    const first = day.instagram[0]
    if (typeof first === 'string') {
      return { caption: first, hashtags: [], media_prompt: '' }
    }
    if (first && typeof first === 'object') return first
  }
  if (day.instagram) return day.instagram
  if (day.caption || day.media_prompt) {
    return { caption: day.caption, hashtags: day.hashtags || [], media_prompt: day.media_prompt }
  }
  return null
}

export const getThreadsList = (day: any) => {
  if (!day) return []
  if (Array.isArray(day.threads)) return day.threads
  if (typeof day.threads === 'string') return [{ caption: day.threads }]
  return []
}

export const normalizeDayValue = (day: any) => {
  if (!day || typeof day !== 'object') return null
  return day
}
