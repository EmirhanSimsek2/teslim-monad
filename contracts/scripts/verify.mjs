// Verify TeslimProof on Sourcify (MonadVision / BlockVision) — no API key needed.
// node scripts/verify.mjs [sourcifyBase]
import fs from 'node:fs';
import { readDeployment, ROOT, CHAIN_ID } from './lib.mjs';

const BASE = (process.argv[2] || 'https://sourcify-api-monad.blockvision.org').replace(/\/$/, '');
const dep = readDeployment();
const stdJsonInput = JSON.parse(fs.readFileSync(new URL('deployments/TeslimProof.std-input.json', ROOT), 'utf8'));
const metadata = fs.readFileSync(new URL('deployments/TeslimProof.metadata.json', ROOT), 'utf8');
const source = fs.readFileSync(new URL(dep.sourcePath, ROOT), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 500) }; }
  return { status: r.status, json };
}

console.log('Sourcify base:', BASE, '| address', dep.address);

// Already verified?
const check = await req('GET', `/v2/contract/${CHAIN_ID}/${dep.address}`);
if (check.status === 200 && check.json.match) { console.log('already verified:', check.json.match); process.exit(0); }

// Sourcify v2 API (standard JSON input)
const v2 = await req('POST', `/v2/verify/${CHAIN_ID}/${dep.address}`, {
  stdJsonInput, compilerVersion: dep.compilerVersion, contractIdentifier: `${dep.sourcePath}:TeslimProof`, creationTransactionHash: dep.deployTx,
});
console.log('v2 verify ->', v2.status, JSON.stringify(v2.json).slice(0, 300));
if (v2.status === 202 && v2.json.verificationId) {
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    const job = await req('GET', `/v2/verify/${v2.json.verificationId}`);
    if (job.json.isJobCompleted) { console.log('job ->', JSON.stringify(job.json).slice(0, 600)); break; }
  }
} else {
  // legacy API: metadata + sources
  const legacy = await req('POST', '/verify', {
    address: dep.address, chain: String(CHAIN_ID),
    files: { 'metadata.json': metadata, [dep.sourcePath]: source },
  });
  console.log('legacy verify ->', legacy.status, JSON.stringify(legacy.json).slice(0, 600));
}
const after = await req('GET', `/v2/contract/${CHAIN_ID}/${dep.address}`);
console.log('final status ->', after.status, JSON.stringify(after.json).slice(0, 300));
