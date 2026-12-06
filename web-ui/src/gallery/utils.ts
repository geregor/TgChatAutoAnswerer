export const readFileAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

export const normalizeRefs = (refs: string[]) =>
  refs
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.startsWith('data:image/') || item.startsWith('http://') || item.startsWith('https://'))
