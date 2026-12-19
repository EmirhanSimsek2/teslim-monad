// Verify TeslimProof on Monadscan via Etherscan API v2 (chainid 10143). Needs ETHERSCAN_API_KEY in ../.env
// node --env-file=../.env scripts/verify-etherscan.mjs
import fs from 'node:fs';
import { readDeployment, ROOT, CHAIN_ID } from './lib.mjs';

const KEY = process.env.ETHERSCAN_API_KEY;
if (!KEY) throw new Error('ETHERSCAN_API_KEY missing in .env (free key: https://etherscan.io/myapikey)');
const API = `https://api.etherscan.io/v2/api?chainid=${CHAIN_ID}`;
const dep = readDeployment();
const stdInput = fs.readFileSync(new URL('deployments/TeslimProof.std-input.json', ROOT), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const form = new URLSearchParams({
  apikey: KEY, module: 'contract', action: 'verifysourcecode',
  contractaddress: dep.address, sourceCode: stdInput, codeformat: 'solidity-standard-json-input',
  contractname: `${dep.sourcePath}:TeslimProof`, compilerversion: 'v' + dep.compilerVersion,
});
const sub = await (await fetch(API, { method: 'POST', body: form })).json();
console.log('submit ->', sub);
if (sub.status !== '1') process.exit(sub.result?.includes?.('already verified') ? 0 : 1);
for (let i = 0; i < 20; i++) {
  await sleep(3000);
  const q = new URLSearchParams({ apikey: KEY, module: 'contract', action: 'checkverifystatus', guid: sub.result });
  const st = await (await fetch(`${API}&${q}`)).json();
  console.log('status ->', st.result);
  if (!/pending/i.test(st.result)) break;
}
