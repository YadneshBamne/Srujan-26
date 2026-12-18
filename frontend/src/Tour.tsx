import { useState } from 'react'
import { Icon } from './Icon'
import { post } from './live'

/**
 * The strip a first-time visitor sees on the dashboard: three moves, one of which breaks
 * something on purpose. Proof beats description, so the first thing offered is a failure.
 */
export default function Tour({ onOpenChaos, onCampus, onClose }: { onOpenChaos: () => void; onCampus: () => void; onClose: () => void }) {
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const breakIt = async () => {
    setBusy(true)
    // the hidden pipe leak: only the water balance can find it, which is the point
    const r = await post('/api/inject', { type: 'leak', target: 'S3', magnitude: 20 })
    setBusy(false)
    setDone(!r.detail)
    onOpenChaos()
  }
  return (
    <div className={`tour ${done ? 'tour-done' : ''}`}>
      <div className="tour-lead">
        <b>{done ? 'Leak injected. Watch the alerts rail.' : "A judge's 60-second path"}</b>
        <span>{done ? 'It takes about twenty minutes of simulated time to surface, with the pipe named and the evidence attached.' : 'Break something on purpose, watch the system find it, then open the building it came from.'}</span>
      </div>
      <div className="tour-steps">
        <button className="tour-step" onClick={breakIt} disabled={busy || done}>
          <i>1</i>{busy ? 'Injecting…' : done ? 'Leak injected' : 'Simulate a leak'}
        </button>
        <button className="tour-step" onClick={onCampus}>
          <i>2</i>Walk the campus
        </button>
        <button className="tour-close" onClick={onClose} aria-label="Dismiss"><Icon name="x" size={14} /></button>
      </div>
    </div>
  )
}
