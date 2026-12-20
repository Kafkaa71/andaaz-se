import DynamicSprite from './DynamicSprite'
import { Link } from 'react-router-dom'
import {spokenDraft} from '../services/evidence'
import Sensors from './Sensors'
import RecipeTools from './RecipeTools'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, LockKeyhole, Trash2 } from 'lucide-react'
import { jobMessage, requestJob, submitVideo } from '../services/jobs'

function timestamp(seconds) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

const states = {
  UPLOADING: 'Waiting for upload or media checks',
  UPLOADED: 'Video verified',
  TRANSCRIBING: 'Transcribing speech',
  EXTRACTING: 'Reading on-screen recipe text',
  COMPLETED: 'Ready',
  FAILED: 'Processing stopped',
  DELETING: 'Deletion incomplete',
}

export default function Transcription({ config, clip, player, setBusy, inline, access, initialId, loadOriginal }) {
  const [token, setToken] = useState(access || (config.accounts && inline ? 'session' : ''))
  useEffect(() => {
    if (inline || !config.accounts) return
    const controller = new AbortController()
    fetch('/api/account', { signal: controller.signal }).then(r => r.json())
      .then(data => setToken(data.family ? 'session' : ''))
      .catch(() => { if (!controller.signal.aborted) setError('Could not check sign-in.') })
    return () => controller.abort()
  }, [config.accounts])
  const [language, setLanguage] = useState(config.language)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const [job, setJob] = useState(null)
  const storedRecipe = job?.recipe?.ingredients?.length || job?.recipe?.steps?.length ? job.recipe : null
  const [english,setEnglish]=useState(null)
  const [original,showOriginal]=useState(false)
  const [retry,tryAgain]=useState(0)
  const hindi=job?.status==='COMPLETED' && job.language==='hi-IN' && !!job.transcript?.words?.length
  const id=job?.id
  useEffect(()=>{
    showOriginal(false)
    setEnglish(null)
    if(!hindi || !token)return
    const c=new AbortController()
    requestJob(token,'/'+id+'/english','POST',undefined,c.signal)
      .then(({segments})=>{
        if(!c.signal.aborted)setEnglish({id,words:segments,text:segments.map(s=>s.text).join(' ')})
      }).catch(()=>{if(!c.signal.aborted)setEnglish({id,failed:true})})
    return ()=>c.abort()
  },[hindi,id,token,retry])
  const translated=hindi&&!original&&english?.id===id&&english?.words
  const transcript=translated?english:job?.transcript
  const recipe=useMemo(()=>{
    if(storedRecipe)return storedRecipe
    const draft=spokenDraft(transcript)
    if(!translated||!draft)return draft
    return {...draft,source:'English translation · original sentence times',
      steps:translated.map(({start,end,text})=>({time:start,end,text}))}
  },[storedRecipe,transcript,translated])
  const displayJob = job && {...job,recipe,transcript}
  const [history, setHistory] = useState(null)
  const [linkedId, setLinkedId] = useState(null)
  const current = useRef(null)
  const feedback = useRef(null)
  const file = clip?.file
  const allowed = file?.type === 'video/mp4' && file.size <= config.maxBytes

  useEffect(() => () => current.current?.abort(), [])
  useEffect(() => {
    if (error || progress || job || history) feedback.current?.scrollIntoView?.({ block: 'nearest' })
  }, [error, !!progress, job?.status, history])
  useEffect(() => {
    if (!clip || clip.file) setLinkedId(null)
    setError('')
  }, [clip?.file])

  useEffect(() => {
    if (!job || !['UPLOADING', 'UPLOADED', 'TRANSCRIBING', 'EXTRACTING'].includes(job.status)) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const next = await requestJob(token, '/' + job.id, 'GET', undefined, controller.signal)
        if (!controller.signal.aborted) setJob(next)
      } catch (err) {
        if (!controller.signal.aborted) setError(jobMessage(err))
      }
    }, 4000)
    return () => { clearTimeout(timer); controller.abort() }
  }, [job, token])

  async function run(action) {
    const controller = new AbortController()
    current.current = controller
    setError('')
    setProgress('Please wait…')
    setBusy(true)
    try {
      await action(controller.signal)
    } catch (err) {
      if (!controller.signal.aborted) setError(jobMessage(err))
    } finally {
      if (!controller.signal.aborted) {
        setProgress('')
        setBusy(false)
      }
    }
  }

  useEffect(() => {
    if (initialId && token && /^[a-f0-9]{32}$/.test(initialId)) openJob(initialId)
  }, [initialId])

  function upload() {
    run(async signal => {
      setJob(null)
      setHistory(null)
      const next = await submitVideo(token, file, language, setProgress, signal)
      setJob(next)
      setLinkedId(next.id)
    })
  }

  function loadJobs() {
    run(async signal => {
      const data = await requestJob(token, '', 'GET', undefined, signal)
      setJob(null)
      setHistory(data.jobs)
    })
  }

  function openJob(id, action) {
    const suffix = action ? '/' + action : ''
    run(async signal => {
      if(action==='combined')setProgress('Matching transcript evidence to gestures and drafting your recipe...')
      if(action==='visual')setProgress('Checking visible actions in sampled frames...')
      if(action==='recipe')setProgress('Matching ingredients and steps to your recording...')
      const data = await requestJob(token, '/' + id + suffix,
        suffix ? 'POST' : 'GET', undefined, signal)
      setHistory(null)
      setJob(data)
    })
  }

  function seekTo(seconds) {
    player.current.currentTime = seconds
    player.current.scrollIntoView({ block: 'center' })
    player.current.play().catch(() => setError('Press play on the selected clip.'))
  }

  function remove() {
    if (!window.confirm('Delete this video, its transcript and the job?')) return
    run(async signal => {
      await requestJob(token, '/' + job.id, 'DELETE', undefined, signal)
      setJob(null)
      setHistory(null)
    })
  }

  return (
    <section aria-label="Sydney transcription" className="mt-5 border-t border-line pt-5">
      <fieldset disabled={!!progress} className="space-y-4">
        <label className="block font-semibold text-sm">Spoken language
          <select className="cloud-field" value={language} onChange={event => setLanguage(event.target.value)}>
            <option value="hi-IN">Hindi · हिन्दी</option>
            <option value="en-IN">Indian English</option>
          </select>
        </label>
        {inline ? null : config.accounts ? (token ?
          <form method="post" action="/auth/logout"><button className="text-button">Sign out</button></form> :
          <a className="primary" href="/auth/login">Sign in to your family</a>) :
        <label className="block font-semibold text-sm">
          <LockKeyhole className="inline mr-1" size={15} /> Development access code
          <input type="password" className="cloud-field" value={token} autoComplete="off"
            placeholder="Paste this session’s code" onChange={event => {
              setToken(event.target.value.trim())
              setError('')
              setJob(null)
              setHistory(null)
            }} />
        </label>}
        <p className="text-sm text-muted">
          Uploading sends this MP4 to private S3 in Sydney to transcribe speech or read on-screen recipe text.
          Transcribing speech can incur AWS charges. Only use clips you have permission to share. Limit {config.maxBytes / 1048576} MB and {config.maxSeconds} seconds.
        </p>
        {file && !allowed && <p className="text-clay">This file is for preview only. Select an MP4 within the limit.</p>}
        <div className="flex gap-3 flex-wrap">
          <button className="primary" disabled={!token || !allowed} onClick={upload}>
            Upload &amp; transcribe <ArrowRight size={17} />
          </button>
          <button className="text-button" disabled={!token} onClick={loadJobs}>Recent jobs</button>
        </div>
        {history && (history.length ? history.map(item => (
          <button key={item.id} className="block w-full text-left border-t border-line pt-3" onClick={() => openJob(item.id)}>
            {item.recipeTitle || states[item.status]} · {item.language}
            <span className="block text-muted text-sm">{new Date(item.createdAt).toLocaleString()}</span>
          </button>
        )) : <p>No transcription jobs yet.</p>)}
        {job && <div className="example">
          <h3 aria-live="polite">{states[job.status]} · {job.language}</h3>
          {inline && ['UPLOADING','UPLOADED','TRANSCRIBING','EXTRACTING'].includes(job.status) && <div className="processing-banner" role="status"><DynamicSprite category="ui" name="pot-loader" size={44} />
            {['UPLOADING','UPLOADED',job.status === 'EXTRACTING' ? 'EXTRACTING' : 'TRANSCRIBING'].map(s =>
              <span key={s} className={s===job.status?'current':''}>{states[s]}</span>)}
          </div>}
          {inline && job.status === 'COMPLETED' && storedRecipe?.title &&
            <Link className="primary mt-4" to={'/create?job=' + job.id}>Review sharing options</Link>}
          {hindi&&<div className="stack">
            <div className="tabs">
              <button aria-pressed={!original} onClick={()=>showOriginal(false)}>English</button>
              <button aria-pressed={original} onClick={()=>showOriginal(true)}>हिन्दी · Original</button>
            </div>
            {!original&&(translated?<p className="subtle">English translation · Check amounts against the original Hindi audio.</p>:
              english?.failed?<p role="alert">Showing Hindi. Translation unavailable. <button className="text-button" onClick={()=>tryAgain(v=>v+1)}>Retry English</button></p>:
              <p role="status">Translating Hindi into English on the local worker…</p>)}
          </div>}
          {job.error && <p className="text-sm">{jobMessage(job.error)}</p>}
          {loadOriginal && job.status === 'COMPLETED' && linkedId !== job.id &&
            <button className="text-button" onClick={()=>run(async signal=>{
              setProgress('Opening the original recording...')
              await loadOriginal(job.id,signal)
              if(!signal.aborted)setLinkedId(job.id)
            })}>Load original video</button>}
          {job.status === 'COMPLETED' && <RecipeTools key={job.id+(translated?'en':'original')} job={displayJob} token={token} run={run}
            setJob={setJob} seek={linkedId === job.id ? seekTo : null} visual={() => openJob(job.id, 'visual')} combined={job.hasVideo!==false&&!storedRecipe&&!job.events?.length&&job.transcript?.words?.length?()=>openJob(job.id,'combined'):null} />}
          {transcript && (transcript.text || !recipe) && <details><summary>{translated?'English transcript & sentence timestamps':'Original transcript & word timestamps'}</summary>
            <p className="my-3" lang={translated?'en':job.language}>{transcript.text || 'No speech detected.'}</p>
            {transcript.words?.length > 0 && <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto">
              {transcript.words.map((word, index) => (
                <button key={index} disabled={linkedId !== job.id} className="word"
                  onClick={() => seekTo(word.start)}>
                  {timestamp(word.start)} · {word.text}
                </button>
              ))}
            </div>}
          </details>}
          {(job.transcript?.words?.length > 0 || job.recipe?.ingredients?.length > 0 || job.recipe?.steps?.length > 0) &&
            linkedId !== job.id && <p className="text-sm mt-3">Select the original file and submit with the same language to link playback.</p>}
          {job.status === 'COMPLETED' && !storedRecipe && job.transcript?.words?.length > 0 && (
            <div className="mt-4 space-y-2">
              <p className="text-sm text-muted">Send the transcript to Amazon Bedrock in Sydney to select ingredients and steps. AWS charges may apply.</p>
              <button className="primary" onClick={() => openJob(job.id, 'recipe')}>Draft recipe with Nova Lite</button>
            </div>
          )}
          {job.status === 'COMPLETED' && <Sensors key={'sensor' + job.id} job={job} token={token}
            run={run} setJob={setJob} seek={linkedId === job.id ? seekTo : null} />}
          <div className="flex flex-wrap gap-4 mt-2">
            {job.canRetry && <button className="text-button" onClick={() => openJob(job.id, 'retry')}>Retry</button>}
            {job.status === 'COMPLETED' && !job.recipe &&
              <button className="text-button" onClick={() => openJob(job.id, 'captions')}>Read on-screen recipe</button>}
            <button className="text-button" onClick={() => openJob(job.id)}>Refresh</button>
            {!['TRANSCRIBING', 'EXTRACTING', 'UPLOADED'].includes(job.status) &&
              <button className="text-button" onClick={remove}><Trash2 size={16} /> Delete</button>}
          </div>
        </div>}
      </fieldset>
      <div ref={feedback} className="scroll-mb-5">
        {progress && <p role="status" className="mt-3 text-leaf">{progress}</p>}
        {error && <p role="alert" className="mt-3 text-clay">{error}</p>}
      </div>
    </section>
  )
}
