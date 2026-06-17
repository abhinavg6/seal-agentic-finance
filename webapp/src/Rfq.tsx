// Kept for compatibility — the app now routes surfaces through App.tsx +
// AuctionConsole. This renders the RFQ surface directly if imported standalone.
import AuctionConsole from './AuctionConsole';
import { RFQ } from './surfaces';

export default function Rfq() {
  return <AuctionConsole surface={RFQ} />;
}
