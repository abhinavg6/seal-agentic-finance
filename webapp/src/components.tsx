import type { AgentBidState, RunPhase, RunResult } from '@sealed-bid/sdk';
import { bpsToPct, mistToSui, short, explorerTx } from './format';

const PHASES: { key: RunPhase[]; label: string }[] = [
  { key: ['created', 'bidding'], label: 'Open' },
  { key: ['sealed'], label: 'Sealed' },
  { key: ['closed'], label: 'Closed' },
  { key: ['revealing'], label: 'Reveal' },
  { key: ['awarded'], label: 'Award' },
  { key: ['settled', 'slashed'], label: 'Settle' },
];

export function PhaseRail({ phase }: { phase: RunPhase | 'idle' }) {
  const activeIdx = PHASES.findIndex((p) => (p.key as string[]).includes(phase));
  return (
    <div className="rail">
      {PHASES.map((p, i) => (
        <span key={p.label} style={{ display: 'contents' }}>
          <span className={`step ${i <= activeIdx ? 'on' : ''}`}>
            <span className="dot" />
            {p.label}
          </span>
          {i < PHASES.length - 1 && <span className="sep" />}
        </span>
      ))}
    </div>
  );
}

export function StatTicker({
  notional,
  notionalLabel = 'Notional',
  bond,
  countdownMs,
  bidsIn,
  total,
}: {
  notional: bigint;
  notionalLabel?: string;
  bond: bigint;
  countdownMs: number;
  bidsIn: number;
  total: number;
}) {
  const secs = Math.max(0, Math.ceil(countdownMs / 1000));
  return (
    <div className="stats">
      <div className="stat">
        <div className="k">{notionalLabel}</div>
        <div className="v num">{mistToSui(notional)}</div>
      </div>
      <div className="stat">
        <div className="k">Bond / bid</div>
        <div className="v num">{mistToSui(bond)}</div>
      </div>
      <div className="stat">
        <div className="k">Bids sealed</div>
        <div className="v num">{bidsIn}/{total}</div>
      </div>
      <div className="stat">
        <div className="k">Deadline</div>
        <div className="v num" style={{ color: secs <= 5 && secs > 0 ? 'var(--warn)' : undefined }}>
          {secs > 0 ? `${secs}s` : '—'}
        </div>
      </div>
    </div>
  );
}

export function AgentCard({
  agent,
  bond,
  outcome,
}: {
  agent: AgentBidState;
  bond: bigint;
  outcome?: 'settled' | 'slashed';
}) {
  const slashed = agent.won && outcome === 'slashed';
  const cls = agent.won ? (slashed ? 'slashedState' : 'won') : 'sealedState';
  return (
    <div className={`agent ${cls}`}>
      <div className="top">
        <span className="name">{agent.label}</span>
        <span className={`badge ${agent.kind}`}>
          {agent.kind === 'live' ? `live${agent.source ? `·${agent.source}` : ''}` : 'scripted'}
        </span>
      </div>

      <div className="lockbox">
        {agent.revealed ? (
          <span className={`flip ${agent.won ? 'win' : ''}`}>{bpsToPct(agent.valueBps)}</span>
        ) : (
          <span className="glyph">{agent.sealedDigest ? '▦ ▦ ▦' : '· · ·'}</span>
        )}
      </div>

      <div className="meta">
        {agent.revealed
          ? agent.won
            ? slashed
              ? 'won · reneged · bond slashed'
              : 'winner · bonded to honor'
            : 'valid bid · bond refunded'
          : agent.kind === 'live'
            ? agent.rationale || 'thinking…'
            : agent.sealedDigest
              ? 'sealed · committed'
              : 'preparing bid…'}
      </div>

      <div className="bond">
        <span className="idline">
          id{' '}
          <span className={`idchip ${slashed ? 'slashed' : ''}`}>{agent.identity}</span>
        </span>
        <span className="num">⛓ {mistToSui(bond)}</span>
      </div>
    </div>
  );
}

export function OutcomePanel({ result }: { result?: RunResult }) {
  return (
    <div className="panel">
      <h3>Settlement</h3>
      {!result ? (
        <div className="muted">Awaiting reveal &amp; award…</div>
      ) : (
        <>
          <div className="kv">
            <span>Outcome</span>
            <span className={`pill ${result.outcome}`}>{result.outcome}</span>
          </div>
          <div className="kv">
            <span>Winner</span>
            <span className="num">{result.winnerIdentity}</span>
          </div>
          <div className="kv">
            <span>Winning bid</span>
            <span className="num">{bpsToPct(result.winnerValueBps)}</span>
          </div>
          <div className="kv">
            <span>{result.outcome === 'slashed' ? 'Slash tx' : 'Settle tx'}</span>
            <span className="num">
              {(() => {
                const d = result.digests.slash ?? result.digests.settle;
                return d ? <a href={explorerTx(d)} target="_blank" rel="noreferrer">{short(d)}</a> : '—';
              })()}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

export function DisputePanel() {
  return (
    <div className="panel disabled">
      <h3>Delivery &amp; dispute</h3>
      <div className="roadmap">
        Objective terms (rate/yield) are enforced on-chain today — hash-pinned and
        capability-bound. Subjective <em>delivery</em> disputes route to adjudication
        (Nautilus attestation / staked jury). <strong>Roadmap.</strong>
      </div>
      <button className="btn ghost" disabled style={{ marginTop: 12 }}>
        Open dispute (disabled)
      </button>
    </div>
  );
}

export function LogPanel({ logs }: { logs: { msg: string; digest?: string }[] }) {
  if (logs.length === 0) return null;
  return (
    <div className="log">
      {logs.map((l, i) => (
        <div key={i}>
          {l.digest ? (
            <>
              {l.msg}:{' '}
              <a className="digest" href={explorerTx(l.digest)} target="_blank" rel="noreferrer">
                {short(l.digest)}
              </a>
            </>
          ) : (
            l.msg
          )}
        </div>
      ))}
    </div>
  );
}
