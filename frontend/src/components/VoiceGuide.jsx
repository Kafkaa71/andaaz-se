import { useEffect, useState } from 'react'
import { guide } from '../services/voice'
import { requestJob } from '../services/jobs'
import { speakAsDadi, stopDadiVoice } from '../utils/dadiVoice'

export default function VoiceGuide({ token, id, run, sample, index, onStep }) {
  const [speaking,indicate]=useState(false)
  const [reply, setReply] = useState(null)
  useEffect(() => () => stopDadiVoice(), [])
  function send(intent) {
    const query = new URLSearchParams({ id, intent, step: String(reply?.sessionAttributes?.step ?? 0) })
    if (sample) {
      window.speechSynthesis?.cancel()
      const next = guide({ ...sample, ingredients: [sample.ingredients] }, intent, index ?? reply?.sessionAttributes?.step)
      setReply(next)
      if (next.sessionAttributes.step != null) onStep?.(next.sessionAttributes.step)
      return
    }
    run(async signal => {
      window.speechSynthesis?.cancel()
      setReply(await requestJob(token, '/voice?' + query, 'GET', undefined, signal))
    })
  }
  const text = reply?.response.outputSpeech.text
  function speak() {
    indicate(true)
    speakAsDadi(text, {
      voiceProfile: 'dadi-elder-female',
      onEnd: () => indicate(false),
      onError: () => indicate(false),
    })
  }
  return <details className="text-sm space-y-3 mt-5 border-t border-line pt-4" onToggle={e => { if (!e.currentTarget.open) stopDadiVoice() }}>
    <summary className="cursor-pointer font-semibold">Alexa preview</summary>
    <p className="text-muted">Try the skill commands on this recipe. The preview uses your browser without connecting to an Echo.</p>
    <p aria-live="polite" className={speaking?'speaking':''}>{text}</p>
    <div className="flex gap-3 flex-wrap">
      {['StartOver', 'Ingredients', 'Previous', 'Repeat', 'Next'].map(name =>
        <button key={name} className="text-button" onClick={() => send((name === 'Ingredients' ? '' : 'AMAZON.') + name + 'Intent')}>
          {name === 'StartOver' ? 'Start over' : name}
        </button>)}
      {text && window.speechSynthesis && <button className="text-button" onClick={speak}>Read aloud</button>}
    </div>
  </details>
}
