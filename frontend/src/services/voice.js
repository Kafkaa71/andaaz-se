export const DADI_VOICE_CONFIG = {
  voiceProfile: 'dadi-elder-female',
  pollyVoiceId: 'Kajal',
  pollyEngine: 'neural',
  lang: 'en-IN',
}

export function reply(text, attrs = {}, end = false) {
  return { version: '1.0', sessionAttributes: attrs, response: {
    outputSpeech: { type: 'PlainText', text: text.slice(0, 6000) }, shouldEndSession: end,
  } }
}

export function guide(recipe, intent, index) {
  if (!recipe?.steps?.length) return reply('No saved recipe with steps was found. Save a recipe in Andaaz Se first.', {}, true)
  const { id, title, ingredients, steps } = recipe
  let step = Math.min(steps.length - 1, Math.max(0, Number.isInteger(index) ? index : 0))
  if (intent === 'AMAZON.NextIntent') {
    if (step === steps.length - 1) return reply('That was the final step. Enjoy your meal!', {}, true)
    step++
  }
  if (intent === 'AMAZON.PreviousIntent') step = Math.max(0, step - 1)
  if (intent === 'AMAZON.StartOverIntent') step = 0
  const attrs = { id, step }
  if (intent === 'IngredientsIntent') return reply(ingredients.join('. ') || 'No ingredients saved.', attrs)
  return reply(title + '. Step ' + (step + 1) + ' of ' + steps.length + '. ' + steps[step], attrs)
}

