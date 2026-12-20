import { useState } from 'react'
import { align } from '../services/evidence'
import { requestJob } from '../services/jobs'
import './journal.css'

function Clock({ time, seek }) {
  return (
    <button type="button" className="jr-time" disabled={!seek} onClick={() => seek(time)}>
      {Math.floor(time / 60)}:{String(Math.floor(time % 60)).padStart(2, '0')}
    </button>
  )
}
function Pair({ item, seek }) {
  const { index, preview, time } = item
  const columns = preview.times.length > 4 ? 2 : 1,
    rows = Math.ceil(preview.times.length / columns)
  return (
    <figure className="jr-pair">
      <div style={{ overflow: 'hidden' }}>
        <img
          alt="Before and after this moment"
          src={'data:image/jpeg;base64,' + preview.jpeg}
          style={{
            width: columns * 100 + '%',
            maxWidth: 'none',
            height: 'auto',
            display: 'block',
            marginBottom: 0,
            clipPath: 'inset(0)',
            transform:
              'translate(-' +
              ((index % columns) * 100) / columns +
              '%,-' +
              (Math.floor(index / columns) * 100) / rows +
              '%)',
          }}
          onLoad={(e) => {
            e.target.parentElement.style.aspectRatio =
              e.target.naturalWidth / columns / (e.target.naturalHeight / rows)
          }}
        />
      </div>
      <figcaption>
        <Clock time={time} seek={seek} /> Before → After ·{' '}
        {item.direction ? 'Local motion: ' + item.direction : 'Direction unclear'}
      </figcaption>
      <label>
        What did the cook show?{' '}
        <input
          className="cloud-field"
          value={item.note}
          maxLength={140}
          placeholder="Describe the gesture, texture or amount you can verify"
          onChange={(e) => item.update(e.target.value)}
        />
      </label>
    </figure>
  )
}
function Evidence({ item, seek }) {
  if (item.preview) return <Pair item={item} seek={seek} />
  return (
    <div className="jr-observation">
      <Clock time={item.time} seek={seek} /> {item.action} {item.ingredient}
      <small>
        {item.confirmed
          ? 'Confirmed · ' + item.confirmed
          : item.estimate
            ? 'Visual estimate · ' + item.estimate
            : 'Amount unconfirmed'}
      </small>
    </div>
  )
}
export default function RecipeJournal({
  job,
  token,
  run,
  seek,
  visual,
  combined,
  edit,
  picks,
  setPicks,
  notes,
  setNotes,
  preview,
  setPreview,
}) {
  const [checked, setChecked] = useState([])
  const { ingredients = [], steps = [], title, source, local } = job.recipe || {}
  const items = [
    ...(job.events || []),
    ...(preview?.times || []).map((time, index) => ({
      time,
      index,
      preview,
      direction: preview.motion?.[index],
      note: notes[time] || '',
      update: (value) => setNotes((old) => ({ ...old, [time]: value })),
    })),
  ]
  const { matches, unmatched } = align(steps, items)
  const questions = ingredients.filter((item) => item.review)
  return (
    <article className="journal">
      <header>
        <small>ANDAAZ SE　 /　 FAMILY RECIPE</small>
        <h2>{title || 'Your cooking recording'}</h2>
        <p>{source || 'No usable text yet. Review the video to add instructions.'}</p>
        <div>
          {local
            ? steps.length + ' speech segments'
            : ingredients.length + ' ingredients · ' + steps.length + ' steps'}{' '}
          · {items.length} video cues
        </div>
      </header>
      <section className="jr-actions">
        {combined && (
          <>
            <button className="primary" onClick={combined}>
              Create recipe from speech + video
            </button>
            <p>
              One paid Nova Lite request sends the timestamped transcript and up to eight frame pairs to
              Sydney. Verify the draft before sharing.
            </p>
          </>
        )}
        <button className={combined ? 'text-button' : 'primary'} onClick={edit}>
          {local ? 'Write from evidence' : 'Review & save recipe'}
        </button>
        {job.hasVideo!==false&&<><button
          className="text-button"
          onClick={() =>
            run(async (signal) =>
              setPreview(await requestJob(token, '/' + job.id + '/motion', 'POST', undefined, signal)),
            )
          }
        >
          Match motion to speech
        </button>
        <p>
          Compare before and after frames with nearby speech, without a model call. Movement may come
          from the camera. Confirm what the cook did before saving.
        </p>
        {!combined && !job.events?.length && (
          <>
            <button className="text-button" onClick={visual}>
              Identify gestures with Nova Lite
            </button>
            <p>
              Send up to eight frame pairs and nearby speech to Bedrock in Sydney. AWS charges may apply.
            </p>
          </>
        )}
      </>}</section>
      {questions.length > 0 && (
        <details className="jr-review">
          <summary>Confirm missing or uncertain amounts ({questions.length})</summary>
          <p>Replay the gesture and verify the amount. Unclear numbers may be transcription errors.</p>
          {questions.map((q, i) => (
            <p key={i}>
              <Clock time={q.time} seek={seek} /> {q.text}
            </p>
          ))}
        </details>
      )}
      {!!ingredients.length && (
        <section>
          <h3>Ingredients</h3>
          <p>
            {checked.length} of {ingredients.length} checked
          </p>
          {ingredients.map((item, i) => (
            <div className="jr-row" key={i}>
              <label>
                <input
                  type="checkbox"
                  checked={checked.includes(i)}
                  onChange={() =>
                    setChecked(checked.includes(i) ? checked.filter((x) => x !== i) : [...checked, i])
                  }
                />
                {item.review ? (
                  <>
                    <strong>Verify amount</strong> · {item.text}
                  </>
                ) : (
                  item.text
                )}
                {item.optional && <small>Optional or alternative</small>}
              </label>
              <Clock time={item.time} seek={seek} />
            </div>
          ))}
        </section>
      )}
      {!!steps.length && (
        <section>
          <h3>{local ? 'Speech & motion' : 'Cooking method'}</h3>
          {local && (
            <p>
              These are timed speech segments. Choose excerpts for the ingredient list or method, then
              edit them alongside your gesture notes.
            </p>
          )}
          {steps.map((step, i) => (
            <div className="jr-step" key={i}>
              <span>{String(i + 1).padStart(2, '0')}</span>
              <div>
                <Clock time={step.time} seek={seek} /> <b>{step.text}</b>
                {local && (
                  <label style={{ display: 'block', fontSize: 13 }}>
                    Use this excerpt
                    <select
                      aria-label={'Use segment ' + (i + 1)}
                      value={picks[i] || ''}
                      onChange={(e) => setPicks({ ...picks, [i]: e.target.value })}
                    >
                      <option value="">Leave out</option>
                      <option value="ingredients">Ingredient</option>
                      <option value="steps">Method</option>
                    </select>
                  </label>
                )}
                {step.quote && step.quote !== step.text && (
                  <details>
                    <summary>Original wording</summary>
                    <p>{step.quote}</p>
                    {seek && (
                      <button className="text-button" onClick={() => seek(step.time)}>
                        Play recording
                      </button>
                    )}
                  </details>
                )}
                {matches[i].map((item, k) => (
                  <Evidence item={item} seek={seek} key={k} />
                ))}
              </div>
            </div>
          ))}
        </section>
      )}
      {!!unmatched.length && (
        <section>
          <h3>Other video moments</h3>
          <p>No matching instruction within five seconds.</p>
          {unmatched.map((item, k) => (
            <Evidence item={item} seek={seek} key={k} />
          ))}
        </section>
      )}
      {job.recipe?.note && <p>{job.recipe.note}</p>}
    </article>
  )
}
