export function change(s, action, count, target) {
  const result = { index: s.index, paused: s.paused, linked: s.linked, replay: s.replay }
  switch (action) {
    case 'jump':
      if (s.paused || !Number.isInteger(target) || target < 0 || target >= count) return null
      result.index = target
      break
    case 'next':
      if (!s.paused) result.index = Math.min(count - 1, s.index + 1)
      break
    case 'previous':
      if (!s.paused) result.index = Math.max(0, s.index - 1)
      break
    case 'pause':
      result.paused = true
      break
    case 'resume':
      result.paused = false
      break
    case 'repeat':
      result.replay++
      break
    case 'link':
      result.linked = true
      break
    case 'unlink':
      result.linked = false
      break
    case 'start':
      result.index = 0
      result.paused = false
      break
    default:
      return null
  }
  return result
}

// Chapter art generation is unused in the stripped 2-tab app; keep minimal exports for route compatibility.
export async function voiceStory() {
  return null
}

export async function queue() {
  return false
}

export async function discardArt() {}

export function runArt() {
  return () => {}
}

export function storyRoutes(router) {
  router.post('/art-provider', (_req, res) => res.json({ enabled: false }))
}
