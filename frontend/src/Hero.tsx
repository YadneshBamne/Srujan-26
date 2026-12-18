import { Icon } from './Icon'

/**
 * The first screen: one claim, one visual, one way in.
 * Deliberately not WebGL - the tank is SVG + CSS so the opening frame cannot fail on stage.
 */
export default function Hero({ onEnter, onCampus }: { onEnter: () => void; onCampus: () => void }) {
  return (
    <section className="hero">
      <div className="hero-wash" aria-hidden="true" />
      <div className="hero-inner">
        <div className="hero-copy">
          <span className="hero-eyebrow"><i />Srujan 2026 · Problem Statement 03</span>
          <h1>A digital twin for <em>campus water</em>.</h1>
          <p className="hero-lede">
            Every tank, meter and pipe on one screen. A leak is caught in about twenty minutes,
            with the evidence attached, instead of surfacing on next month's bill.
          </p>
          <div className="hero-cta">
            <button className="hero-primary" onClick={onEnter}>Enter dashboard <Icon name="arrow" size={15} /></button>
            <button className="hero-ghost" onClick={onCampus}>Walk the campus <Icon name="waves" size={15} /></button>
          </div>
          <dl className="hero-stats">
            <div><dt>1.03M</dt><dd>sensor readings</dd></div>
            <div><dt>120</dt><dd>days simulated</dd></div>
            <div><dt>0.995</dt><dd>detection precision</dd></div>
            <div><dt>20 min</dt><dd>to catch a leak</dd></div>
          </dl>
        </div>

        <div className="hero-art" aria-hidden="true">
          <svg viewBox="0 0 360 400" role="presentation">
            <defs>
              <linearGradient id="h-water" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#6FD0DC" />
                <stop offset="100%" stopColor="#12626F" />
              </linearGradient>
              <linearGradient id="h-glass" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="rgba(255,255,255,.30)" />
                <stop offset="40%" stopColor="rgba(255,255,255,.02)" />
                <stop offset="100%" stopColor="rgba(255,255,255,.16)" />
              </linearGradient>
              <clipPath id="h-clip"><rect x="46" y="104" width="232" height="222" rx="12" /></clipPath>
            </defs>

            {/* incoming main */}
            <path className="h-pipe" d="M0 168 H46" />
            <path className="h-pipe-flow" d="M0 168 H46" />

            {/* tank shell and rim */}
            <rect x="46" y="104" width="232" height="222" rx="12" fill="#FFFDF8" stroke="#14707F" strokeOpacity=".45" strokeWidth="2" />
            <rect x="40" y="92" width="244" height="16" rx="8" fill="#14707F" fillOpacity=".16" stroke="#14707F" strokeOpacity=".4" strokeWidth="1.5" />

            {/* water: two wave layers scrolling at different speeds, so the surface reads as
                moving water rather than a static fill */}
            <g clipPath="url(#h-clip)">
              <g className="h-flow">
                <path d="M-186 136 q29 -15 58 0 t58 0 t58 0 t58 0 t58 0 t58 0 t58 0 t58 0 V326 H-186 Z" fill="url(#h-water)" opacity=".95" />
              </g>
              <g className="h-flow h-flow-b">
                <path d="M-186 136 q29 -11 58 0 t58 0 t58 0 t58 0 t58 0 t58 0 t58 0 t58 0 V158 H-186 Z" fill="#B7EBF1" opacity=".55" />
              </g>
              <rect x="46" y="104" width="232" height="222" fill="url(#h-glass)" />
            </g>

            {/* graduations */}
            {[0, 1, 2, 3, 4].map((i) => (
              <g key={i}>
                <line x1="284" y1={104 + i * 55.5} x2="296" y2={104 + i * 55.5} stroke="#14707F" strokeOpacity=".35" strokeWidth="1.5" />
                <text x="303" y={108 + i * 55.5} className="h-tick">{100 - i * 20}%</text>
              </g>
            ))}

            {/* outlet */}
            <path className="h-pipe" d="M278 262 H360" />
            <path className="h-pipe-flow h-pipe-flow-2" d="M278 262 H360" />

            {/* the leak sits on the wall, where the water actually leaves */}
            <g className="h-leak">
              <circle className="h-ring" cx="52" cy="300" r="9" />
              <circle className="h-ring h-ring-2" cx="52" cy="300" r="9" />
              <circle cx="52" cy="300" r="4.5" fill="#D2453C" />
            </g>
          </svg>
          <div className="hero-chip hero-chip-a">
            <span className="hero-chip-k">Tank B3</span>
            <span className="hero-chip-v">86%</span>
          </div>
          <div className="hero-chip hero-chip-b">
            <span className="hero-chip-k">Night flow</span>
            <span className="hero-chip-v">7.8 L/min</span>
          </div>
          <div className="hero-art-tag">
            <span className="hero-art-dot" />
            Leak simulated · detected in 19 min
          </div>
        </div>
      </div>
    </section>
  )
}
