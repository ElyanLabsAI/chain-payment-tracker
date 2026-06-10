// SPDX-License-Identifier: MIT
// Example: track Scott's actual May 9 2026 ChainGPT BNB payment in real time.
//
// This is a real failed-UX case. The user paid ~$14 BNB across 3 TXs to
// ChainGPT's deposit contract. Their dashboard said "executed" but their
// indexer never propagated credits to the API key — leaving the user staring
// at silence for 5+ days.
//
// This example shows what GOOD UX would have looked like in real time:
// confirmation count, destination verification, expected propagation time,
// and clear status updates instead of silence.
//
// Run: node examples/track-bsc-payment.js [tx_hash]
// Default: Scott's actual May 9 TX

import { PaymentTracker, RpcClient } from '../src/index.js';

const KNOWN_TXS = {
  scott_may9_tx2: '0x059d76593fdd4ceca866ee1f14efc159b0d5bcc3644c17337a623dd7f0e17d7e',
  scott_may9_tx3: '0x70c92fe006ef1c55edc7596ff684ed345eb5a9b3dce462fc2c15bd9513d51104',
};

const CHAINGPT_DEPOSIT_CONTRACT = '0xB8c49C78c4D3bAE228C1BDc2df829275303FfE95';

const txHash = process.argv[2] || KNOWN_TXS.scott_may9_tx2;

console.log('═══════════════════════════════════════════════════════════════════');
console.log('Chain Payment Tracker — live BSC TX status');
console.log('═══════════════════════════════════════════════════════════════════');
console.log(`TX: ${txHash}`);
console.log(`Expected destination: ${CHAINGPT_DEPOSIT_CONTRACT}`);
console.log('');

const rpc = RpcClient.forChain('bsc');
const tracker = new PaymentTracker({
  rpcClient: rpc,
  txHash,
  expectedDestination: CHAINGPT_DEPOSIT_CONTRACT,
  finalityConfs: 12,
  pollIntervalMs: 2000,
  maxWaitSeconds: 60,
});

const startMs = Date.now();

tracker.on('submitted', (e) => {
  console.log(`[${elapsed()}] SUBMITTED — TX hash known, polling network...`);
});

tracker.on('in_mempool', (e) => {
  console.log(`[${elapsed()}] IN MEMPOOL — TX visible, not yet mined. Destination: ${e.actualDestination}`);
});

tracker.on('mined', (e) => {
  console.log(`[${elapsed()}] MINED — block #${e.blockNumber}, 1 confirmation`);
  console.log(`             Actual destination: ${e.actualDestination}`);
  if (e.destinationMismatch) {
    console.log(`             ⚠️  DESTINATION MISMATCH — TX went to ${e.actualDestination}, expected ${tracker.expectedDestination}`);
  }
});

tracker.on('confirming', (e) => {
  const bar = '█'.repeat(e.confirmations) + '░'.repeat(Math.max(0, 12 - e.confirmations));
  console.log(`[${elapsed()}] CONFIRMING — [${bar}] ${e.confirmations}/12 confs (~${e.expectedRemainingSeconds}s remaining)`);
});

tracker.on('confirmed', (e) => {
  console.log(`[${elapsed()}] ✓ CONFIRMED — block #${e.blockNumber}, ${e.confirmations} confirmations, finality reached`);
  console.log(`             Destination: ${e.actualDestination}`);
  console.log('');
  console.log('In a real ChainGPT-style payment flow, THIS is where the dashboard');
  console.log('would tell the user: "Payment received, credits will appear in your');
  console.log('account in 30-60 seconds." Instead they got silence and burned $14.');
});

tracker.on('reverted', (e) => {
  console.log(`[${elapsed()}] ✗ REVERTED — TX failed on-chain at block #${e.blockNumber}`);
});

tracker.on('timeout', (e) => {
  console.log(`[${elapsed()}] ⊘ TIMEOUT — ${e.error}`);
});

tracker.on('warning', (e) => {
  console.log(`[${elapsed()}] ⚠ ${e.error}`);
});

await tracker.start();

console.log('');
console.log('═══════════════════════════════════════════════════════════════════');

function elapsed() {
  const sec = ((Date.now() - startMs) / 1000).toFixed(1);
  return `${sec.padStart(5)}s`;
}
