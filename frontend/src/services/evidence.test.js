import { it, expect } from 'vitest'
import { align, mergeEvidence, spokenDraft } from './evidence'
const transcript = (text) => ({
  text,
  words: text
    .replaceAll('।', '')
    .split(/\s+/)
    .filter(Boolean)
    .map((text, i) => ({ text, start: i, end: i + 0.8 })),
})
it('preserves names and measurements without interpreting or replacing them', () => {
  const draft = spokenDraft(transcript('दो चम्मच सूजी । 14 चम्मच मसाला ।'))
  expect(draft.ingredients).toEqual([])
  expect(draft.steps.map((s) => s.text)).toEqual(['दो चम्मच सूजी', '14 चम्मच मसाला'])
  expect(draft.local).toBe(true)
})
it('aligns each gesture once and preserves unmatched cues without guessing totals', () => {
  const draft = {
    steps: [
      { text: 'Stir', time: 3, end: 9 },
      { text: 'Serve', time: 17 },
    ],
    ingredients: [],
  }
  const events = [
    { time: 8, action: 'Thick ribbons', ingredient: 'milk', estimate: '2 cups' },
    { time: 30, action: 'Sprinkle' },
  ]
  expect(align(draft.steps, events).unmatched).toEqual([events[1]])
  const merged = mergeEvidence(draft, events)
  expect(merged.steps.map((s) => s.text)).toEqual(['Stir · Thick ribbons', 'Serve', 'Sprinkle'])
  expect(merged.ingredients[0].text).toBe('milk')
  expect(mergeEvidence(merged, events)).toEqual(merged)
})
it('never assigns unknown speech to cooking actions', () => {
  const draft = spokenDraft(transcript('Welcome back'))
  expect(draft.local).toBe(true)
  expect(draft.steps[0].text).toBe('Welcome back')
  expect(spokenDraft({ words: [] })).toBeNull()
})
it('respects explicit links even when two instructions overlap', () => {
  const steps = [
    { time: 2, end: 4 },
    { time: 3, end: 5 },
  ]
  const item = { stepIndex: 0, time: 3 }
  expect(align(steps, [item]).matches).toEqual([[item], []])
})
