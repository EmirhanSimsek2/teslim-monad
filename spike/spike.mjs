// TESLİM technical spike — Monad Testnet (10143)
// Run: node --env-file=../.env spike.mjs
// Measures: eth_sendRawTransactionSync vs send+poll latency, blockhash(B) consistency inside real txs,
// block delta between RPC head and execution block, and how far back blockhash() is available.
import fs from 'node:fs';
import solc from 'solc';
import {
  createPublicClient, http, defineChain, encodeFunctionData, decodeEventLog, decodeFunctionResult,
  keccak256, encodePacked, formatEther, formatGwei, parseGwei,
} from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';

const RPC = process.env.MONAD_RPC_URL || 'https://testnet-rpc.monad.xyz';
const CHAIN_ID = 10143;
const N_RUNS = Number(process.env.SPIKE_RUNS || 5);
const CHECK_GAS = 90_000n; // Monad charges the gas LIMIT, keep it tight

if (!/^0x[0-9a-fA-F]{64}$/.test(process.env.PRIVATE_KEY || '')) throw new Error('PRIVATE_KEY missing/invalid in .env');

const chain = defineChain({
  id: CHAIN_ID, name: 'Monad Testnet',
  nativeCurrency: { name: 'MON', symbol: 'MON', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const client = createPublicClient({ chain, transport: http(RPC, { timeout: 30_000, retryCount: 0 }) });
const account = privateKeyToAccount(process.env.PRIVATE_KEY);
const session = privateKeyToAccount(generatePrivateKey()); // ephemeral buyer session key, like the real app

const now = () => performance.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let rateLimitHits = 0;
async function rpc(method, params = []) {
  for (let attempt = 0; ; attempt++) {
    try { return await client.request({ method, params }); }
    catch (e) {
      if (e.status === 429 && attempt < 10) { rateLimitHits++; await new Promise((r) => setTimeout(r, 150 * (attempt + 1))); continue; }
      throw e;
    }
  }
}
const r1 = (x) => Math.round(x * 10) / 10;
const stats = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  return { min: r1(s[0]), median: r1(med), max: r1(s[s.length - 1]), n: s.length };
};
const log = (...a) => console.log(...a);

// ---------- compile ----------
function compile() {
  const src = fs.readFileSync(new URL('./BlockhashSpike.sol', import.meta.url), 'utf8');
  const input = {
    language: 'Solidity',
    sources: { 'BlockhashSpike.sol': { content: src } },
    settings: {
      optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun',
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errs = (out.errors || []).filter((e) => e.severity === 'error');
  if (errs.length) throw new Error(errs.map((e) => e.formattedMessage).join('\n'));
  const c = out.contracts['BlockhashSpike.sol'].BlockhashSpike;
  return { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object };
}

// ---------- tx plumbing ----------
let nonce, maxFeePerGas, maxPriorityFeePerGas;
async function signTx({ to, data, gas, value = 0n }) {
  return account.signTransaction({
    type: 'eip1559', chainId: CHAIN_ID, nonce: nonce++, to, data, gas, value, maxFeePerGas, maxPriorityFeePerGas,
  });
}

let syncSupported = true;
async function sendSync(raw) {
  const t = now();
  const receipt = await rpc('eth_sendRawTransactionSync', [raw]);
  return { receipt, ms: now() - t };
}
async function sendPoll(raw, intervalMs = 60) {
  const t = now();
  const hash = await rpc('eth_sendRawTransaction', [raw]);
  const sendMs = now() - t;
  let receipt = null, polls = 0;
  while (!receipt) {
    receipt = await rpc('eth_getTransactionReceipt', [hash]);
    polls++;
    if (!receipt) {
      if (now() - t > 30_000) throw new Error('receipt timeout ' + hash);
      await sleep(intervalMs);
    }
  }
  return { receipt, ms: now() - t, sendMs, polls };
}

// ---------- main ----------
const results = { startedAt: new Date().toISOString(), rpc: RPC, chainId: CHAIN_ID, runs: [] };

log('== TESLİM spike on Monad Testnet ==');
const chainId = await rpc('eth_chainId');
if (Number(chainId) !== CHAIN_ID) throw new Error('wrong chain ' + chainId);
const bal = await client.getBalance({ address: account.address });
log('deployer', account.address, 'balance', formatEther(bal), 'MON');
log('session signer (ephemeral)', session.address);
results.deployer = account.address;
results.balanceBefore = formatEther(bal);
if (bal < 50_000_000_000_000_000n) log('WARNING: balance below 0.05 MON');

// RPC round-trip baseline
const rtt = [];
for (let i = 0; i < 5; i++) { const t = now(); await rpc('eth_blockNumber'); rtt.push(now() - t); }
results.rpcRoundTripMs = stats(rtt);
log('RPC round trip (eth_blockNumber) ms', results.rpcRoundTripMs);

// Block time: header timestamps over the last 200 blocks + live head sampling for ~5s
const head = await client.getBlock();
const old = await client.getBlock({ blockNumber: head.number - 200n });
results.blockTimeFromHeadersMs = r1((Number(head.timestamp - old.timestamp) * 1000) / 200);
{
  const t0 = now(); const n0 = BigInt(await rpc('eth_blockNumber'));
  let n1 = n0, t1 = t0;
  while (now() - t0 < 5000) { await sleep(300); n1 = BigInt(await rpc('eth_blockNumber')); t1 = now(); }
  results.blockTimeLiveMs = r1((t1 - t0) / Number(n1 - n0));
}
log('block time ms: headers', results.blockTimeFromHeadersMs, '| live sampling', results.blockTimeLiveMs);

// Head tags: how far behind are finalized / safe?
{
  const tags = {};
  const [latest, safe, finalized] = await Promise.all(
    ['latest', 'safe', 'finalized'].map((t) => rpc('eth_getBlockByNumber', [t, false]).catch((e) => ({ err: e.shortMessage || e.message }))),
  );
  tags.latest = latest.number ? Number(latest.number) : latest.err;
  tags.safe = safe.number ? Number(safe.number) : safe.err;
  tags.finalized = finalized.number ? Number(finalized.number) : finalized.err;
  results.headTags = tags;
  log('head tags', tags);
}

// Fees
const base = head.baseFeePerGas ?? parseGwei('50');
maxPriorityFeePerGas = await rpc('eth_maxPriorityFeePerGas').then(BigInt).catch(() => parseGwei('2'));
maxFeePerGas = base * 2n + maxPriorityFeePerGas;
results.fees = { baseFeeGwei: formatGwei(base), maxFeeGwei: formatGwei(maxFeePerGas), prioGwei: formatGwei(maxPriorityFeePerGas) };
log('fees', results.fees);

nonce = await client.getTransactionCount({ address: account.address, blockTag: 'pending' });

// Compile + deploy
const { abi, bytecode } = compile();
log('compiled BlockhashSpike, bytecode bytes', (bytecode.length - 2) / 2);
const deployGas = await client.estimateGas({ account: account.address, data: bytecode });
const deployRaw = await signTx({ data: bytecode, gas: (deployGas * 12n) / 10n });
let deployRes;
try {
  deployRes = await sendSync(deployRaw);
} catch (e) {
  log('eth_sendRawTransactionSync failed on deploy:', e.shortMessage || e.message, '-> falling back to polling');
  syncSupported = false;
  results.syncError = e.shortMessage || e.message;
  deployRes = await sendPoll(deployRaw);
}
const addr = deployRes.receipt.contractAddress;
if (deployRes.receipt.status !== '0x1' || !addr) throw new Error('deploy failed ' + JSON.stringify(deployRes.receipt));
results.contract = addr;
results.deployTx = deployRes.receipt.transactionHash;
results.deployMs = r1(deployRes.ms);
log('deployed at', addr, 'in', r1(deployRes.ms), 'ms (sync:', syncSupported + ')');

// Probe: how far back does blockhash() work inside the EVM, and does it match the RPC hash?
{
  const latestNum = BigInt(await rpc('eth_blockNumber'));
  const probes = [];
  for (const k of [0, 1, 2, 5, 10, 50, 100, 255, 256, 257, 300]) {
    const b = latestNum - BigInt(k);
    const data = await rpc('eth_call', [{ to: addr, data: encodeFunctionData({ abi, functionName: 'peek', args: [b] }) }, '0x' + latestNum.toString(16)]);
    const rpcBlk = await rpc('eth_getBlockByNumber', ['0x' + b.toString(16), false]);
    const [h, nowBlock] = decodeFunctionResult({ abi, functionName: 'peek', data });
    const zero = /^0x0+$/.test(h);
    probes.push({ k, block: Number(b), evmBlockNumber: Number(nowBlock), evmHashZero: zero, matchesRpc: !zero && h === rpcBlk.hash });
  }
  results.blockhashProbes = probes;
  log('blockhash probes (eth_call @ latest):');
  for (const p of probes) log(`  latest-${String(p.k).padEnd(3)} evm block.number=${p.evmBlockNumber} zero=${p.evmHashZero} matchesRpc=${p.matchesRpc}`);
}

// Real txs: sign the freshest block hash with the session key and verify on-chain
async function runCheck(mode, tag, id) {
  await sleep(400); // stay under the public RPC rate limit between runs
  const hits0 = rateLimitHits;
  const t0 = now();
  const blk = await rpc('eth_getBlockByNumber', [tag, false]);
  const tBlock = now();
  const b = BigInt(blk.number), h = blk.hash;
  const digest = keccak256(encodePacked(['uint256', 'uint256', 'bytes32'], [id, b, h]));
  const sig = await session.signMessage({ message: { raw: digest } });
  const data = encodeFunctionData({ abi, functionName: 'check', args: [id, b, h, session.address, sig] });
  const raw = await signTx({ to: addr, data, gas: CHECK_GAS });
  const tSigned = now();
  const res = mode === 'sync' ? await sendSync(raw) : await sendPoll(raw);
  const rc = res.receipt;
  const execBlock = BigInt(rc.blockNumber);
  const ok = rc.status === '0x1';
  let onchainDelta = null, peekAtExec = null;
  if (ok) {
    const ev = rc.logs.map((l) => { try { return decodeEventLog({ abi, data: l.data, topics: l.topics }); } catch { return null; } }).find(Boolean);
    onchainDelta = ev ? Number(ev.args.delta) : null;
  } else {
    // replay peek at the execution block to see what the EVM thought blockhash(b) was
    const d = await rpc('eth_call', [{ to: addr, data: encodeFunctionData({ abi, functionName: 'peek', args: [b] }) }, rc.blockNumber]).catch(() => null);
    if (d) peekAtExec = decodeFunctionResult({ abi, functionName: 'peek', data: d })[0];
  }
  const run = {
    mode, tag, id: Number(id), ok, signedBlock: Number(b), execBlock: Number(execBlock),
    blockDelta: Number(execBlock - b), onchainDelta,
    fetchBlockMs: r1(tBlock - t0), signMs: r1(tSigned - tBlock), sendToReceiptMs: r1(res.ms),
    totalMs: r1(now() - t0), polls: res.polls ?? null, gasUsed: Number(rc.gasUsed), tx: rc.transactionHash,
    peekAtExec, rateLimitRetries: rateLimitHits - hits0,
  };
  log(`  [${mode}/${tag}] ok=${ok} signedB=${run.signedBlock} execB=${run.execBlock} delta=${run.blockDelta} ` +
      `send→receipt=${run.sendToReceiptMs}ms total=${run.totalMs}ms sign=${run.signMs}ms${run.polls ? ' polls=' + run.polls : ''}${run.rateLimitRetries ? ' 429s=' + run.rateLimitRetries : ''}`);
  results.runs.push(run);
  return run;
}

let id = 1n;
if (syncSupported) {
  log(`-- ${N_RUNS}x eth_sendRawTransactionSync, signing 'latest' --`);
  for (let i = 0; i < N_RUNS; i++) await runCheck('sync', 'latest', id++);
}
log(`-- ${N_RUNS}x eth_sendRawTransaction + 60ms receipt polling, signing 'latest' --`);
for (let i = 0; i < N_RUNS; i++) await runCheck('poll', 'latest', id++);
if (typeof results.headTags.finalized === 'number') {
  log(`-- 3x ${syncSupported ? 'sync' : 'poll'}, signing 'finalized' (for comparison) --`);
  for (let i = 0; i < 3; i++) await runCheck(syncSupported ? 'sync' : 'poll', 'finalized', id++);
}

// Summary
const pick = (mode, tag) => results.runs.filter((r) => r.mode === mode && r.tag === tag);
const summarize = (rs) => rs.length ? ({
  okCount: rs.filter((r) => r.ok).length, n: rs.length,
  sendToReceiptMs: stats(rs.map((r) => r.sendToReceiptMs)),
  totalMs: stats(rs.map((r) => r.totalMs)),
  blockDelta: stats(rs.map((r) => r.blockDelta)),
}) : null;
results.summary = {
  syncSupported,
  sync_latest: summarize(pick('sync', 'latest')),
  poll_latest: summarize(pick('poll', 'latest')),
  finalized: summarize(results.runs.filter((r) => r.tag === 'finalized')),
};
results.balanceAfter = formatEther(await client.getBalance({ address: account.address }));
results.rateLimitHitsTotal = rateLimitHits;
results.finishedAt = new Date().toISOString();

fs.writeFileSync(new URL('./results.json', import.meta.url), JSON.stringify(results, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
log('\n== SUMMARY ==');
log(JSON.stringify(results.summary, null, 2));
log('balance after', results.balanceAfter, 'MON · results written to spike/results.json');
