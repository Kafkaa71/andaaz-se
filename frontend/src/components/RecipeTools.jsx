import RecipeJournal from './RecipeJournal'
import {mergeEvidence} from '../services/evidence'
import KitchenTimer from './KitchenTimer'
import VoiceGuide from './VoiceGuide'
import { useState } from 'react'
import { requestJob } from '../services/jobs'

function Editor({ job, save, cancel }) {
  const [title, setTitle] = useState(job.recipe?.title || '')
  const [lines, setLines] = useState({
    ingredients: job.recipe?.ingredients || [],
    steps: job.recipe?.steps || [],
  })
  const [confirmations, setConfirmations] = useState(job.events?.map(e => e.confirmed || '') || [])
  function update(group, items) {
    setLines({ ...lines, [group]: items })
  }
  return <form className="space-y-4" onSubmit={e => {
    e.preventDefault()
    const amountUpdates=job.events?.flatMap((event,i)=>event.ingredient&&confirmations[i]&&event.confirmed!==confirmations[i]?
      [{...event,confirmed:confirmations[i]}]:[])||[]
    const ingredients=mergeEvidence(lines,amountUpdates).ingredients
    save({ revision: job.revision, title, ingredients, steps:lines.steps, confirmations })
  }}>
    <label className="block font-semibold">Recipe title
      <input className="cloud-field" required maxLength={100} value={title} onChange={e => setTitle(e.target.value)} />
    </label>
    {!!job.events?.length && <h5 className="font-semibold">Clarify the visible quantities</h5>}
    {job.events?.map((event, i) => <label key={i} className="block text-sm">
      <span className="block font-semibold">How much {event.ingredient || 'did you use'} at {event.time.toFixed(1)} seconds?</span>
      {event.action} · {event.ingredient || 'Ingredient'} · {event.estimate || 'Unknown quantity'}
      <input className="cloud-field" value={confirmations[i]} maxLength={100} placeholder="Confirmed quantity (optional)"
        onChange={e => setConfirmations(confirmations.map((v, n) => n === i ? e.target.value : v))} />
    </label>)}
    {['ingredients', 'steps'].map(group => <section key={group} className="space-y-2">
      <h5 className="font-semibold capitalize">{group}</h5>
      {lines[group].map((line, i) => {
        const change = patch => update(group, lines[group].map((item, n) => n === i ? { ...item, ...patch } : item))
        return <div key={i} className="flex gap-2 items-center">
          <input className="cloud-field min-w-0" aria-label={group + ' ' + (i + 1)} required maxLength={300}
            value={line.text} onChange={e => change({ text: e.target.value })} />
          <label className="text-xs">Seconds<input type="number" required min="0" max={job.duration} step="any"
            className="cloud-field" style={{ width: 80 }} value={line.time}
            onChange={e => change({ time: e.target.value === '' ? '' : Number(e.target.value) })} /></label>
          <button type="button" className="text-button" aria-label={'Remove ' + group + ' ' + (i + 1)}
            onClick={() => update(group, lines[group].filter((_, n) => n !== i))}>×</button>
        </div>
      })}
      <button type="button" className="text-button" onClick={() => update(group, [...lines[group], { text: '', time: 0 }])}>
        + Add {group === 'steps' ? 'step' : 'ingredient'}
      </button>
    </section>)}
    {!!job.events?.length && <button type="button" className="text-button" onClick={() => {
      setLines(mergeEvidence(lines,job.events.map((e,i)=>({...e,confirmed:confirmations[i]}))))
    }}>Merge gestures & confirmed amounts into method</button>}
    <div className="flex flex-wrap gap-4">
      <button className="primary" type="submit">Save family recipe</button>
      <button type="button" className="text-button" onClick={cancel}>Cancel</button>
    </div>
  </form>
}

function Cook({ recipe, seek, close, session }) {
  const [index, change] = useState(() => {
    try {
      const step = Number(sessionStorage.getItem(session))
      return Number.isInteger(step) && step >= 0 && step < recipe.steps.length ? step : 0
    } catch { return 0 }
  })
  function setIndex(next) {
    change(next)
    try { sessionStorage.setItem(session, String(next)) } catch { /* In-memory navigation still works. */ }
  }
  const step = recipe.steps[index]
  return <section className="space-y-4" aria-label="Cooking mode">
    <progress className="w-full" value={index + 1} max={recipe.steps.length} />
    <p className="text-sm">Step {index + 1} of {recipe.steps.length}</p>
    <p className="text-xl font-semibold" aria-live="polite">{step.text}</p>
    <div className="flex flex-wrap gap-4">
      {seek && <button className="text-button" onClick={() => seek(step.time)}>Replay step</button>}
      {index > 0 && <button className="text-button" onClick={() => setIndex(index - 1)}>Previous</button>}
      <button className="primary" onClick={() => index + 1 === recipe.steps.length ? (setIndex(0), close()) : setIndex(index + 1)}>
        {index + 1 === recipe.steps.length ? 'Finish cooking' : 'Next step'}
      </button>
      <button className="text-button" onClick={close}>Exit</button>
    </div>
    <KitchenTimer />
  </section>
}

export default function RecipeTools({ job, token, run, setJob, seek, visual, combined }) {
  const [mode, setMode] = useState('')
  const [choices, setChoices] = useState([])

  const [picks,setPicks]=useState({})
  const [notes,setNotes]=useState({})
  const [preview,setPreview]=useState(null)
  const observations=Object.entries(notes).filter(([,action])=>action.trim()).map(([time,action])=>({time:Number(time),action:action.trim()}))
  const [memory, setMemory] = useState(null)
  const [other, setOther] = useState(null)
  const close = () => setMode('')
  const save = data => run(async signal => {
    setJob(await requestJob(token, '/' + job.id + '/review', 'PUT', data, signal))
    setNotes({})
    setPicks({})
    close()
  })
  const selected=Object.entries(picks).reduce((draft,[index,group])=>{
    const line=job.recipe?.steps?.[index]
    if(line&&group)draft[group].push(line)
    return draft
  },{steps:[],ingredients:[]})
  if (mode === 'edit') return <>{job.recipe?.local&&<details><summary>Original speech</summary><p>{job.transcript.text}</p></details>}<Editor job={{...job,recipe:mergeEvidence(job.recipe?.local?selected:job.recipe,[...(job.recipe?.source==='Family recipe'?[]:job.events||[]),...observations])}} save={save} cancel={close} /></>
  if (mode === 'cook' && job.recipe?.steps?.length) return <Cook session={job.id + "-" + job.revision} recipe={job.recipe} seek={seek} close={close} />
  return <section className="mt-4 space-y-3 border-t border-line pt-4">
    <RecipeJournal {...{job,token,run,seek,visual,combined,picks,setPicks,notes,setNotes,preview,setPreview}} edit={()=>setMode('edit')}/>
    {!!job.events?.length && <>
      <h4 className="font-semibold">Visible actions</h4>
      <button className="text-button" onClick={() => run(async signal => {
        setMemory(await requestJob(token, '/' + job.id + '/memory', 'GET', undefined, signal))
      })}>Check earlier family quantities</button>
      {memory && <div className="space-y-2 text-sm">
        <p>{memory.length ? 'Reference only. Check the amount for this clip.' : 'No earlier confirmed amounts for these ingredients.'}</p>
        {memory.map((m, i) => <p key={i}>{m.title} ? {m.ingredient} ? {m.confirmed} ? {m.action}</p>)}
      </div>}
      <p className="text-sm text-muted">Estimates describe one short video segment. Check the clip for repeated actions and confirm amounts in the editor.</p>
      {job.events.map((e, i) => <article key={i} className="space-y-1 text-sm">
        <button className="word" disabled={!seek} onClick={() => seek(e.time)}>{e.time.toFixed(1)}s</button> {e.action}
        <p>{e.ingredient} · {e.confirmed ? 'Confirmed ' + e.confirmed : e.estimate ? 'Estimate ' + e.estimate : 'Quantity unknown'}</p>
        {e.speech && <p className="text-muted">Nearby speech <button className="word" disabled={!seek}
          onClick={() => seek(e.speechTime)}>{e.speechTime.toFixed(1)}s</button> “{e.speech}”</p>}
      </article>)}
    </>}
    <div className="flex flex-wrap gap-4">
      <button className="text-button" onClick={() => setMode('edit')}>{job.recipe ? 'Edit recipe' : 'Write recipe'}</button>
      {!job.recipe?.local&&!!job.recipe?.steps?.length && <button className="primary" onClick={() => setMode('cook')}>Start cooking</button>}
      {job.recipe&&!job.recipe.local && <button className="text-button" onClick={() => run(async signal => {
        const data = await requestJob(token, '', 'GET', undefined, signal)
        setChoices(data.jobs.filter(j => j.recipeTitle && j.id !== job.id && j.status === 'COMPLETED'))
        setOther(null)
        setMode('compare')
      })}>Compare recipes</button>}
    </div>
    {!job.recipe?.local && !!job.recipe?.steps?.length && <VoiceGuide token={token} id={job.id} run={run} />}
    {mode === 'compare' && <>
      {choices.length ? <select className="cloud-field" aria-label="Compare with" value={other?.id || ''}
        onChange={e => {
          const id = e.target.value
          if (!id) return setOther(null)
          run(async signal => setOther(await requestJob(token, '/' + id, 'GET', undefined, signal)))
        }}>
        <option value="">Select another recent recipe</option>
        {choices.map(j => <option key={j.id} value={j.id}>{j.recipeTitle} · {new Date(j.createdAt).toLocaleDateString()}</option>)}
      </select> : <p>Save a second recipe to compare ingredients and steps.</p>}
      {other?.recipe && <div className="grid grid-cols-2 gap-3 text-sm">
        {[job, other].map(item => <article key={item.id} className="min-w-0 space-y-2 wrap-anywhere">
          <h5 className="font-semibold">{item.recipe.title}</h5>
          {item.recipe.ingredients.map((line, i) => <p key={i}>• {line.text}</p>)}
          <hr />
          {item.recipe.steps.map((line, i) => <p key={i}>{i + 1}. {line.text}</p>)}
        </article>)}
      </div>}
      <button className="text-button" onClick={close}>Close comparison</button>
    </>}
  </section>
}
