// node --env-file=../.env scripts/deploy.mjs
import fs from 'node:fs';
import { formatEther } from 'viem';
import { client, rpc, sendRaw, compile, feeParams, getAccount, CHAIN_ID, EXPLORER, ROOT, COMPILER_VERSION, SOURCE_PATH } from './lib.mjs';

const account = getAccount();
const { input, abi, bytecode, metadata } = compile();
console.log('compiled TeslimProof:', (bytecode.length - 2) / 2, 'bytes');
console.log('deployer', account.address, 'balance', formatEther(await client.getBalance({ address: account.address })), 'MON');

const gas = await client.estimateGas({ account: account.address, data: bytecode });
const fees = await feeParams();
const nonce = await client.getTransactionCount({ address: account.address, blockTag: 'pending' });
const raw = await account.signTransaction({
  type: 'eip1559', chainId: CHAIN_ID, nonce, data: bytecode, gas: (gas * 12n) / 10n, ...fees,
});
const { receipt, ms, method } = await sendRaw(raw);
if (receipt.status !== '0x1' || !receipt.contractAddress) throw new Error('deploy failed: ' + JSON.stringify(receipt));

const address = receipt.contractAddress;
console.log(`deployed TeslimProof at ${address} in ${Math.round(ms)} ms (${method})`);
console.log(`${EXPLORER}/address/${address}`);

const deployment = {
  contract: 'TeslimProof',
  chainId: CHAIN_ID,
  address,
  deployTx: receipt.transactionHash,
  deployBlock: Number(receipt.blockNumber),
  deployer: account.address,
  compilerVersion: COMPILER_VERSION,
  sourcePath: SOURCE_PATH,
  explorer: EXPLORER,
  deployedAt: new Date().toISOString(),
  abi,
};
fs.writeFileSync(new URL('deployments/monad-testnet.json', ROOT), JSON.stringify(deployment, null, 2));
fs.writeFileSync(new URL('deployments/TeslimProof.std-input.json', ROOT), JSON.stringify(input, null, 2));
fs.writeFileSync(new URL('deployments/TeslimProof.metadata.json', ROOT), metadata);

// Shared config for the web app
const webLib = new URL('../web/src/lib/', ROOT);
fs.mkdirSync(webLib, { recursive: true });
fs.writeFileSync(new URL('teslim-deployment.json', webLib), JSON.stringify({ address, chainId: CHAIN_ID, deployBlock: deployment.deployBlock, deployTx: deployment.deployTx, abi }, null, 2));
console.log('wrote deployments/monad-testnet.json and web/src/lib/teslim-deployment.json');
