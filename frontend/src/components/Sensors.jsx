import { requestJob } from '../services/jobs'

export default function Sensors({ job, token, run, setJob, seek }) {
  function simulate(e) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const body = { offset: Number(data.get('offset')), capturedAt: Date.now(),
      [data.get('unit')]: Number(data.get('value')) }
    run(async signal => setJob(await requestJob(token, '/' + job.id + '/simulate', 'POST', body, signal)))
  }
  return <details className="my-4 border-t border-line pt-3 text-sm">
    <summary className="cursor-pointer font-semibold">Kitchen sensors · {job.readings?.length || 0} readings</summary>
    <p className="my-2">Use this clip ID on the paired scale and enter the video time in seconds. Refresh to load readings.</p>
    <code className="break-all select-all">{job.id}</code>
    <ul className="max-h-48 overflow-auto my-2">
      {job.readings?.map(r => <li key={r.device + ':' + r.capturedAt} className="my-2">
        <button className="word" disabled={!seek} onClick={() => seek(r.offset)}>{r.offset}s</button>
        {' '}{r.grams != null && r.grams + ' g '}{r.celsius != null && r.celsius + ' °C '}
        <span className="text-muted">{r.simulated ? 'Simulated' : r.device}</span>
      </li>)}
    </ul>
    <form className="space-y-2" onSubmit={simulate}>
      <h5 className="font-semibold">Simulate a reading</h5>
      <label className="block">Video seconds<input className="cloud-field" name="offset" type="number"
        step="any" min="0" max={job.duration} defaultValue="0" required /></label>
      <label className="block">Measurement<input className="cloud-field" name="value" type="number" step="any" required /></label>
      <select className="cloud-field" name="unit" aria-label="Measurement unit">
        <option value="grams">Grams</option><option value="celsius">Degrees Celsius</option>
      </select>
      <button className="text-button">Save simulated reading</button>
    </form>
  </details>
}
