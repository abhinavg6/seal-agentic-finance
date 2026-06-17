import { useState } from 'react';
import AuctionConsole from './AuctionConsole';
import { SURFACES, type SurfaceConfig } from './surfaces';

// One engine, two surfaces. Tabs swap the surface config; AuctionConsole is
// keyed by surface id so it remounts with fresh form defaults.
export default function App() {
  const [active, setActive] = useState<SurfaceConfig>(SURFACES[0]);
  return (
    <div className="app">
      <div className="topbar">
        <div className="brand">
          <h1>Sealed-Bid Commitments</h1>
          <span className="tag">Sui · Seal MPC · testnet</span>
        </div>
        <div className="tabs">
          {SURFACES.map((s) => (
            <span
              key={s.id}
              className={`tab ${s.id === active.id ? 'active' : ''}`}
              onClick={() => setActive(s)}
              style={{ cursor: 'pointer' }}
            >
              /{s.id}
            </span>
          ))}
        </div>
      </div>
      <AuctionConsole key={active.id} surface={active} />
    </div>
  );
}
