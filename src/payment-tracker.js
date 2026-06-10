// SPDX-License-Identifier: MIT
// PaymentTracker — watches an EVM transaction by hash and emits status events
// the UI can subscribe to. Solves the "I paid the dashboard, no idea what's
// happening" UX gap.
//
// Lifecycle states (emitted in order):
//   submitted        — TX hash known, not yet seen by the network
//   in_mempool       — TX visible in mempool, not yet mined
//   mined            — TX included in a block (1+ confirmations)
//   confirming       — TX has 1 < N < finalityConfs confirmations (emits with each new block)
//   confirmed        — TX has reached finalityConfs (default 12 for BSC/ETH)
//   reverted         — TX failed on-chain (status = 0x0)
//   timeout          — TX never appeared after maxWaitSeconds
//
// Event payloads always include: { state, txHash, confirmations, blockNumber, expectedDestination, actualDestination, timestamp }

import { EventEmitter } from 'node:events';

export class PaymentTracker extends EventEmitter {
  constructor({ rpcClient, txHash, expectedDestination, finalityConfs = 12, pollIntervalMs = 3000, maxWaitSeconds = 300 }) {
    super();
    if (!rpcClient) throw new Error('PaymentTracker: rpcClient required');
    if (!txHash) throw new Error('PaymentTracker: txHash required');

    this._rpc = rpcClient;
    this.txHash = txHash;
    this.expectedDestination = expectedDestination?.toLowerCase() || null;
    this.finalityConfs = finalityConfs;
    this.pollIntervalMs = pollIntervalMs;
    this.maxWaitSeconds = maxWaitSeconds;
    this._stopped = false;
    this._startTime = null;
    this._lastConfirmations = -1;
  }

  // Start watching. Returns a promise that resolves when the TX reaches a
  // terminal state (confirmed, reverted, or timeout) — but you should
  // typically subscribe to .on(...) events for live updates instead.
  async start() {
    this._startTime = Date.now();
    this._emit({ state: 'submitted', confirmations: 0 });

    while (!this._stopped) {
      const elapsedSec = (Date.now() - this._startTime) / 1000;
      if (elapsedSec > this.maxWaitSeconds) {
        this._emit({ state: 'timeout', confirmations: 0, error: `no confirmation in ${this.maxWaitSeconds}s` });
        return { state: 'timeout' };
      }

      try {
        // Try receipt first (cheaper than tx + receipt + block#)
        const receipt = await this._rpc.getTransactionReceipt(this.txHash);

        if (!receipt) {
          // TX not yet mined — check mempool
          const tx = await this._rpc.getTransactionByHash(this.txHash);
          if (tx) {
            this._emitOnce('in_mempool', { confirmations: 0, actualDestination: tx.to?.toLowerCase() });
          }
          await this._sleep(this.pollIntervalMs);
          continue;
        }

        // We have a receipt — TX is mined
        const status = receipt.status; // '0x1' = success, '0x0' = revert
        const blockNumber = parseInt(receipt.blockNumber, 16);
        const actualDestination = receipt.to?.toLowerCase();

        if (status === '0x0') {
          this._emit({
            state: 'reverted',
            confirmations: 0,
            blockNumber,
            actualDestination,
            error: 'transaction reverted on-chain',
          });
          return { state: 'reverted', receipt };
        }

        // Verify destination if expected
        const destinationMismatch = this.expectedDestination && actualDestination !== this.expectedDestination;

        // Check confirmations
        const currentBlock = await this._rpc.getBlockNumber();
        const confirmations = currentBlock - blockNumber + 1;

        if (confirmations !== this._lastConfirmations) {
          this._lastConfirmations = confirmations;

          if (confirmations >= this.finalityConfs) {
            this._emit({
              state: 'confirmed',
              confirmations,
              blockNumber,
              actualDestination,
              destinationMismatch: destinationMismatch || undefined,
            });
            return { state: 'confirmed', receipt };
          }

          if (confirmations === 1) {
            this._emitOnce('mined', { confirmations, blockNumber, actualDestination, destinationMismatch: destinationMismatch || undefined });
          } else {
            this._emit({
              state: 'confirming',
              confirmations,
              blockNumber,
              actualDestination,
              expectedRemainingSeconds: (this.finalityConfs - confirmations) * 3, // BSC ~3s blocks
              destinationMismatch: destinationMismatch || undefined,
            });
          }
        }
      } catch (err) {
        // Don't crash the watcher on transient RPC errors; emit an info event and retry
        this.emit('warning', { txHash: this.txHash, error: err.message, timestamp: Date.now() });
      }

      await this._sleep(this.pollIntervalMs);
    }
  }

  stop() {
    this._stopped = true;
  }

  _emit(partial) {
    const evt = {
      txHash: this.txHash,
      expectedDestination: this.expectedDestination,
      timestamp: Date.now(),
      ...partial,
    };
    this.emit(evt.state, evt);
    this.emit('update', evt);
  }

  _emittedOnce = new Set();
  _emitOnce(state, partial) {
    if (this._emittedOnce.has(state)) return;
    this._emittedOnce.add(state);
    this._emit({ state, ...partial });
  }

  _sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }
}
