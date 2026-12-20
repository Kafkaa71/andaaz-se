'use strict'
// Lambda receives events only from the configured Alexa skill. Never log an envelope.
const { guide, reply } = require('../frontend/src/services/voice.js')

async function handler(event) {
  const system = event.context?.System
  if (!process.env.SKILL_ID || system?.application?.applicationId !== process.env.SKILL_ID) throw Error('Wrong skill')
  if (event.request.type === 'SessionEndedRequest') return { version: '1.0', response: {} }
  const intent = event.request.intent?.name
  const attrs = event.session?.attributes || {}
  if (['AMAZON.CancelIntent', 'AMAZON.StopIntent'].includes(intent)) return reply('Goodbye!', {}, true)
  if (['AMAZON.HelpIntent', 'AMAZON.FallbackIntent'].includes(intent)) {
    return reply('Say ingredients, next, previous, repeat, start over or stop.', attrs)
  }
  const link = reply('Please link your family account in the Alexa app.', {}, true)
  link.response.card = { type: 'LinkAccount' }
  const token = system.user?.accessToken
  if (!token) return link
  try {
    const url = new URL('/api/voice', process.env.API_ORIGIN)
    if (url.protocol !== 'https:') throw Error('HTTPS required')
    url.searchParams.set('intent',intent||'Launch')
    url.searchParams.set('request',event.request.requestId||'')
    if(intent==='JumpStepIntent')url.searchParams.set('step',event.request.intent.slots?.step?.value||'')
    if (attrs.id) url.searchParams.set('id', attrs.id)
    const result = await fetch(url, { headers: { Authorization: 'Bearer ' + token },
      redirect: 'error', signal: AbortSignal.timeout(4500) })
    if (result.status === 401) return link
    if (!result.ok) throw Error('Unavailable')
    const data=await result.json()
    return data.story ? reply(data.story,{},false) : guide(data, intent, attrs.step)
  } catch { return reply('I could not reach the cookbook. Please try again later.', {}, true) }
}
module.exports = { handler, guide }
