/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_OPERATOR_KEY?: string;
  readonly VITE_PACKAGE_ID?: string;
  readonly VITE_REGISTRY_ID?: string;
  readonly VITE_SUI_GRPC_URL?: string;
  readonly VITE_LIVE_BACKEND_URL?: string;
  readonly VITE_LOAN_BOND_COIN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
