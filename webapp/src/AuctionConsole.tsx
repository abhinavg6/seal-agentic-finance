import { useMemo, useState } from 'react';
import { bondRequired } from '@sealed-bid/sdk';
import { readEnv, makeClient } from './operator';
import { useAuctionRun } from './useAuctionRun';
import type { SurfaceConfig } from './surfaces';
import { PhaseRail, StatTicker, AgentCard, OutcomePanel, DisputePanel, LogPanel } from './components';
import { mistToSui, short } from './format';

const SUI = '0x2::sui::SUI';

export default function AuctionConsole({ surface }: { surface: SurfaceConfig }) {
  const env = useMemo(() => readEnv(), []);
  const conn = useMemo(() => {
    try {
      if (!env.operatorKey) return { error: 'Set VITE_OPERATOR_KEY (.env.local)' };
      return makeClient(env);
    } catch (e) {
      return { error: String(e) };
    }
  }, [env]);
  const client = 'client' in conn ? conn.client : null;
  const address = 'address' in conn ? conn.address : undefined;

  const { state, start } = useAuctionRun(client, env.liveBackendUrl);

  // form: surface fields + shared controls
  const [fields, setFields] = useState<Record<string, number>>(
    () => Object.fromEntries(surface.fields.map((f) => [f.key, f.default])),
  );
  const [riskBps, setRiskBps] = useState(surface.defaults.riskBps);
  const [deadlineSecs, setDeadlineSecs] = useState(surface.defaults.deadlineSecs);
  const [breach, setBreach] = useState(false);

  const { ask, notional } = surface.build(fields);
  const bond = bondRequired(notional, riskBps);
  const coinType = surface.id === 'loan' ? env.loanBondCoin : SUI;
  const bidsIn = state.agents.filter((a) => a.sealedDigest).length;
  const configured = env.packageId !== '0x0' && env.registryId !== '0x0' && !!client;

  return (
    <>
      <div className="grid">
        {/* request setup */}
        <div className="card" style={{ alignSelf: 'start' }}>
          <div className="hd"><h2>{surface.title}</h2></div>
          <div className="bd">
            <div className="hint" style={{ marginTop: 0, marginBottom: 12 }}>
              {surface.subtitle(fields)}
            </div>

            {surface.fields.map((f) => (
              <div className="field" key={f.key}>
                <label>{f.label}</label>
                <input
                  className="num"
                  type="number"
                  step={f.step ?? 1}
                  value={fields[f.key]}
                  onChange={(e) => setFields({ ...fields, [f.key]: Number(e.target.value) })}
                />
              </div>
            ))}

            <div className="row2">
              <div className="field">
                <label>Risk (bps)</label>
                <input
                  className="num"
                  type="number"
                  value={riskBps}
                  onChange={(e) => setRiskBps(Number(e.target.value))}
                />
              </div>
              <div className="field">
                <label>Deadline (s)</label>
                <input
                  className="num"
                  type="number"
                  value={deadlineSecs}
                  onChange={(e) => setDeadlineSecs(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="field">
              <label>Bond / bid (notional × risk)</label>
              <input className="num" value={mistToSui(bond)} readOnly />
            </div>

            <div className="field">
              <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Breach beat</span>
                <input type="checkbox" checked={breach} onChange={(e) => setBreach(e.target.checked)} />
              </label>
              <div className="hint">Winner reneges → bond slashes to principal, identity marked.</div>
            </div>

            <button
              className="btn"
              disabled={!configured || state.running}
              onClick={() =>
                start({
                  scoringId: surface.scoringId,
                  coinType,
                  ask,
                  notional,
                  riskBps,
                  deadlineSecs,
                  referenceBps: surface.defaults.referenceBps,
                  breach,
                })
              }
            >
              {state.running ? 'Running…' : 'Post request & run auction'}
            </button>

            <div className="hint" style={{ marginTop: 12 }}>
              {'error' in conn ? (
                <span style={{ color: 'var(--slashed)' }}>{conn.error}</span>
              ) : (
                <>
                  operator <span className="num">{address ? short(address) : '—'}</span>
                  <br />
                  identity: <span className="idchip">stub</span> · zkLogin / KYC-ready
                  <br />
                  bond coin: <span className="num">{short(coinType, 4)}</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* live board */}
        <div>
          <PhaseRail phase={state.phase} />
          <StatTicker
            notional={notional}
            notionalLabel={surface.notionalLabel}
            bond={bond}
            countdownMs={state.countdownMs}
            bidsIn={bidsIn}
            total={4}
          />

          <div className="agents">
            {(state.agents.length ? state.agents : placeholderAgents()).map((a) => (
              <AgentCard key={a.identity} agent={a} bond={bond} outcome={state.result?.outcome} />
            ))}
          </div>

          <div className="outcome">
            <OutcomePanel result={state.result} />
            <DisputePanel />
          </div>

          {state.error && (
            <div className="log" style={{ borderColor: 'var(--slashed)' }}>
              <div style={{ color: 'var(--slashed)' }}>{state.error}</div>
            </div>
          )}
          <LogPanel logs={state.logs} />
        </div>
      </div>
    </>
  );
}

function placeholderAgents() {
  const mk = (identity: string, label: string, kind: 'scripted' | 'live') => ({
    identity, label, kind, valueBps: 0n, revealed: false, won: false,
  });
  return [
    mk('agent-alpha', 'Alpha', 'scripted'),
    mk('agent-bravo', 'Bravo', 'scripted'),
    mk('agent-charlie', 'Charlie', 'scripted'),
    mk('agent-delta', 'Delta', 'live'),
  ];
}
