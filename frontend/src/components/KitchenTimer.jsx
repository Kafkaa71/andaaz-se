import { useEffect, useState } from 'react'

export default function KitchenTimer() {
  const [until, setUntil] = useState(0)
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    if (!until) return
    const tick = () => {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000))
      setSeconds(left)
      if (!left) clearInterval(interval)
    }
    const interval = setInterval(tick, 500)
    tick()
    return () => clearInterval(interval)
  }, [until])
  return <section className="space-y-2 border-t border-line pt-3">
    <h5 className="font-semibold">Kitchen timer</h5>
    {until ? <>
      {seconds ? <p className="text-2xl tabular-nums">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</p>
        : <p role="alert">Time is up. Check this step.</p>}
      <button className="text-button" onClick={() => setUntil(0)}>Reset timer</button>
    </> : <form className="flex gap-3 items-end" onSubmit={event => {
      event.preventDefault()
      const duration = Math.round(Number(new FormData(event.currentTarget).get('minutes')) * 60)
      setSeconds(duration)
      setUntil(Date.now() + duration * 1000)
    }}>
      <label>Minutes<input type="number" className="cloud-field" min="0.1" max="720" step="0.1" name="minutes" defaultValue="5" required /></label>
      <button className="text-button">Start timer</button>
    </form>}
    <p className="text-sm text-muted">Keep cooking mode open to see the timer. Exiting cancels it.</p>
  </section>
}
