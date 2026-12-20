// The free review path only segments evidence. Recipe interpretation is a separate request.
export function spokenDraft(transcript) {
  const words = transcript?.words
  if (!words?.length) return null
  const text = transcript.text || ''
  let cursor = 0,
    current = []
  const steps = []
  function flush() {
    if (!current.length) return
    steps.push({
      time: current[0].start,
      end: current.at(-1).end,
      text: current.map((w) => w.text).join(' '),
    })
    current = []
  }
  for (const word of words) {
    const at = text.indexOf(word.text, cursor)
    const boundary = at >= cursor && /[\p{Sentence_Terminal}]/u.test(text.slice(cursor, at))
    if (at >= 0) cursor = at + word.text.length
    if (
      current.length &&
      (boundary ||
        word.start - current.at(-1).end > 1.5 ||
        current.map((w) => w.text).join(' ').length + word.text.length + 1 > 300)
    )
      flush()
    current.push(word)
    if (/\p{Sentence_Terminal}$/u.test(word.text)) flush()
  }
  flush()
  return {
    title: 'Recording timeline',
    source: 'Original speech · awaiting recipe extraction',
    local: true,
    ingredients: [],
    steps,
  }
}

export function align(steps, items) {
  const matches = steps.map(() => []),
    unmatched = []
  for (const item of items) {
    if (Number.isInteger(item.stepIndex)) {
      const step = steps[item.stepIndex]
      if (step && item.time >= step.time - 5 && item.time <= (step.end ?? step.time) + 5) {
        matches[item.stepIndex].push(item)
      } else unmatched.push(item)
      continue
    }
    let nearest = -1,
      best = 5
    steps.forEach((s, i) => {
      const distance = Math.max(0, s.time - item.time, item.time - (s.end ?? s.time))
      if (
        distance < best ||
        (distance === best &&
          Math.abs(item.time - s.time) < Math.abs(item.time - (steps[nearest]?.time ?? Infinity)))
      ) {
        nearest = i
        best = distance
      }
    })
    if (nearest < 0) unmatched.push(item)
    else matches[nearest].push(item)
  }
  return { matches, unmatched }
}

export function mergeEvidence(recipe, events = []) {
  const steps = [...(recipe?.steps || [])]
  const ingredients = (recipe?.ingredients || []).map((row) => ({
    ...row,
    text: row.optional ? '[Optional] ' + row.text : row.text,
  }))
  const { matches, unmatched } = align(steps, events)
  const rows = steps.map((step, i) => {
    const cues = matches[i].map((e) => e.action).filter((action) => !step.text.includes(action))
    const text = [step.text, ...new Set(cues)].join(' · ')
    if (text.length > 300) {
      unmatched.push(...matches[i])
      return step
    }
    return { ...step, text }
  })
  for (const e of unmatched) rows.push({ time: e.time, text: e.action })
  for (const e of events) {
    if (!e.ingredient) continue
    const found = ingredients.find(
      (x) => Math.abs(e.time - x.time) <= 5 && x.text.toLowerCase().includes(e.ingredient.toLowerCase()),
    )
    if (!found)
      ingredients.push({ time: e.time, text: [e.confirmed, e.ingredient].filter(Boolean).join(' ') })
    else if (e.confirmed)
      ingredients[ingredients.indexOf(found)] = { time: e.time, text: e.confirmed + ' ' + e.ingredient }
  }
  const byTime = (a, b) => a.time - b.time
  return { ...recipe, ingredients: ingredients.sort(byTime), steps: rows.sort(byTime) }
}
