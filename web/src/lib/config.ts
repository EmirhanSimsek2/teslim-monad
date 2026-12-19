import deployment from "./teslim-deployment.json";
import type { Abi, Address } from "viem";

export const CHAIN_ID = 10143;
export const CONTRACT = deployment.address as Address;
export const ABI = deployment.abi as Abi;
export const DEPLOY_TX = deployment.deployTx;
export const EXPLORER = "https://testnet.monadscan.com";
export const MONADVISION = "https://testnet.monadvision.com";
export const DEFAULT_WINDOW = 12;
export const DEMO_AMOUNT_MON = "0.01";
export const BLOCK_POLL_MS = 300;

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (a: string) => `${EXPLORER}/address/${a}`;
export const verifiedCodeUrl = `${MONADVISION}/address/${CONTRACT}?tab=Contract`;
