import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The Sui fullnode gRPC-web endpoint may not send permissive CORS headers for a
// browser origin. The dev proxy below forwards `/grpc/*` to the testnet fullnode
// so the SuiGrpcClient can be pointed at `VITE_SUI_GRPC_URL=/grpc` in dev.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/grpc': {
        target: 'https://fullnode.testnet.sui.io:443',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/grpc/, ''),
      },
    },
  },
});
