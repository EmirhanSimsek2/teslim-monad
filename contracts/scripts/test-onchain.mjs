// End-to-end on-chain test of the deployed TeslimProof on Monad Testnet.
// node --env-file=../.env scripts/test-onchain.mjs
//  1. createDelivery (0.001 MON, default window)
//  2. "WhatsApp screenshot": sign block B, wait 5 s, submit -> must REVERT on-chain with ExpiredProof
//  3. "live scan": sign latest block, submit immediately -> must confirm and pay the courier
import fs from 'node:fs';
import { encodeFunctionData, decodeEventLog, decodeErrorResult, keccak256, encodePacked, parseEther, formatEther } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { client, rpc, sendRaw, feeParams, getAccount, readDeployment, sleep, now, CHAIN_ID, EXPLORER, ROOT } from './lib.mjs';

const dep = readDeployment();
const { abi, address } = dep;
const relayer = getAccount();
const session = privateKeyToAccount(generatePrivateKey());
const courier = privateKeyToAccount(generatePrivateKey()).address;
const fees = await feeParams();
let nonce = await client.getTransactionCount({ address: relayer.address, blockTag: 'pending' });
const report = { contract: address, startedAt: new Date().toISOString(), steps: [] };

async function send(data, gas, value = 0n) {
  const raw = await relayer.signTransaction({ type: 'eip1559', chainId: CHAIN_ID, nonce: nonce++, to: address, data, gas, value, ...fees });
  return sendRaw(raw);
}
const decodeLogs = (rc) => rc.logs.map((l) => { try { return decodeEventLog({ abi, data: l.data, topics: l.topics }); } catch { return null; } }).filter(Boolean);
async function signProof(deliveryId, blockNum, blockHash) {
  const inner = keccak256(encodePacked(['uint256', 'address', 'uint256', 'uint256', 'bytes32'], [BigInt(CHAIN_ID), address, deliveryId, blockNum, blockHash]));
  return session.signMessage({ message: { raw: inner } });
}
async function revertReason(data, blockNumberHex) {
  try {
    await rpc('eth_call', [{ from: relayer.address, to: address, data }, blockNumberHex]);
    return null;
  } catch (e) {
    let d = e.data ?? e.cause?.data ?? e.cause?.cause?.data;
    if (typeof d === 'object' && d?.data) d = d.data;
    if (typeof d !== 'string') { const m = String(e.details || e.message).match(/0x[0-9a-fA-F]{8,}/); d = m?.[0]; }
    try { const err = decodeErrorResult({ abi, data: d }); return { name: err.errorName, args: err.args.map(String) }; }
    catch { return { raw: d, message: e.shortMessage || e.message }; }
  }
}

// 1. createDelivery
const amount = parseEther('0.001');
const createData = encodeFunctionData({ abi, functionName: 'createDelivery', args: [courier, session.address, 0n] });
const createGas = await client.estimateGas({ account: relayer.address, to: address, data: createData, value: amount });
const c = await send(createData, (createGas * 12n) / 10n, amount);
if (c.receipt.status !== '0x1') throw new Error('createDelivery reverted');
const created = decodeLogs(c.receipt).find((e) => e.eventName === 'DeliveryCreated');
const deliveryId = created.args.deliveryId;
console.log(`1. createDelivery #${deliveryId} window=${created.args.maxBlockWindow} in ${Math.round(c.ms)}ms (${c.method}) ${EXPLORER}/tx/${c.receipt.transactionHash}`);
report.steps.push({ step: 'createDelivery', deliveryId: Number(deliveryId), gasLimit: Number(createGas * 12n / 10n), ms: Math.round(c.ms), tx: c.receipt.transactionHash });

// gas sizing for confirmDelivery (Monad charges the full gas limit)
{
  // Monad eth_estimateGas executes with block.number = latest, so sign latest-1; retry if a lagging backend answers
  let est = null;
  for (let i = 0; i < 4 && est === null; i++) {
    const blk = await rpc('eth_getBlockByNumber', ['latest', false]);
    const prev = await rpc('eth_getBlockByNumber', ['0x' + (BigInt(blk.number) - 1n).toString(16), false]);
    const sig = await signProof(deliveryId, BigInt(prev.number), prev.hash);
    const data = encodeFunctionData({ abi, functionName: 'confirmDelivery', args: [deliveryId, BigInt(prev.number), prev.hash, sig] });
    est = await client.estimateGas({ account: relayer.address, to: address, data }).catch((e) => { console.log('   estimate attempt failed:', (e.cause?.data || e.shortMessage).slice(0, 10)); return null; });
    if (est === null) await sleep(500);
  }
  if (est === null) est = 70_000n;
  report.confirmGasEstimate = Number(est);
  report.confirmGasLimit = Math.ceil((Number(est) * 1.15) / 1000) * 1000;
  console.log(`   confirmDelivery estimateGas=${est} -> gas limit ${report.confirmGasLimit}`);
}
const CONFIRM_GAS = BigInt(report.confirmGasLimit);

// 2. expired proof (screenshot forwarded, used 5 s later)
{
  const blk = await rpc('eth_getBlockByNumber', ['latest', false]);
  const b = BigInt(blk.number);
  const sig = await signProof(deliveryId, b, blk.hash);
  console.log(`2. signed block #${b}, waiting 5.0 s (WhatsApp simulation)...`);
  await sleep(5000);
  const data = encodeFunctionData({ abi, functionName: 'confirmDelivery', args: [deliveryId, b, blk.hash, sig] });
  const r = await send(data, CONFIRM_GAS);
  const execBlock = BigInt(r.receipt.blockNumber);
  const reason = await revertReason(data, r.receipt.blockNumber);
  const ok = r.receipt.status === '0x1';
  console.log(`   status=${ok ? 'SUCCESS (unexpected!)' : 'REVERTED'} execBlock=${execBlock} delta=${execBlock - b} reason=${JSON.stringify(reason)} in ${Math.round(r.ms)}ms`);
  console.log(`   ${EXPLORER}/tx/${r.receipt.transactionHash}`);
  report.steps.push({ step: 'expiredProof', reverted: !ok, signedBlock: Number(b), execBlock: Number(execBlock), delta: Number(execBlock - b), reason, ms: Math.round(r.ms), tx: r.receipt.transactionHash });
  if (ok) throw new Error('expired proof was accepted');
}

// 3. live scan
{
  const t0 = now();
  const blk = await rpc('eth_getBlockByNumber', ['latest', false]);
  const b = BigInt(blk.number);
  const sig = await signProof(deliveryId, b, blk.hash);
  const data = encodeFunctionData({ abi, functionName: 'confirmDelivery', args: [deliveryId, b, blk.hash, sig] });
  const r = await send(data, CONFIRM_GAS);
  const total = now() - t0;
  if (r.receipt.status !== '0x1') {
    const reason = await revertReason(data, r.receipt.blockNumber);
    throw new Error('live confirm reverted: ' + JSON.stringify(reason) + ' ' + r.receipt.transactionHash);
  }
  const ev = decodeLogs(r.receipt).find((e) => e.eventName === 'DeliveryConfirmed');
  const courierBal = await client.getBalance({ address: courier });
  console.log(`3. CONFIRMED #${deliveryId}: signed #${b} exec #${ev.args.confirmedBlock} delta=${ev.args.blockDelta} send→receipt=${Math.round(r.ms)}ms total=${Math.round(total)}ms (${r.method})`);
  console.log(`   courier ${courier} received ${formatEther(courierBal)} MON`);
  console.log(`   ${EXPLORER}/tx/${r.receipt.transactionHash}`);
  report.steps.push({ step: 'liveConfirm', signedBlock: Number(b), execBlock: Number(ev.args.confirmedBlock), delta: Number(ev.args.blockDelta), sendToReceiptMs: Math.round(r.ms), totalMs: Math.round(total), courierPaid: formatEther(courierBal), tx: r.receipt.transactionHash });
  if (courierBal !== amount) throw new Error('courier not paid exactly');
}

const d = await client.readContract({ address, abi, functionName: 'getDelivery', args: [deliveryId] });
console.log('   getDelivery status =', ['None', 'Open', 'Confirmed', 'Cancelled'][d.status]);
report.finalStatus = ['None', 'Open', 'Confirmed', 'Cancelled'][d.status];
fs.writeFileSync(new URL('deployments/onchain-test.json', ROOT), JSON.stringify(report, null, 2));
// persist gas limit for the web app
const depPath = new URL('deployments/monad-testnet.json', ROOT);
fs.writeFileSync(depPath, JSON.stringify({ ...dep, confirmGasLimit: report.confirmGasLimit }, null, 2));
console.log('PASS — report in deployments/onchain-test.json');
