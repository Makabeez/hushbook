/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** Optional read RPC; defaults to https://bsc-testnet-rpc.publicnode.com */
  readonly VITE_BSC_TESTNET_RPC?: string;
  /** Optional SaleDirectory address override */
  readonly VITE_DIRECTORY?: string;
}
