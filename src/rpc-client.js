// SPDX-License-Identifier: MIT
// Raw JSON-RPC client for EVM chains. Zero deps — uses fetch built into modern
// Node and browsers. Falls back through multiple public RPC endpoints on
// failure for resilience.

const DEFAULT_BSC_RPCS = [
  'https://bsc-dataseed.binance.org',
  'https://bsc-dataseed1.defibit.io',
  'https://bsc.publicnode.com',
  'https://1rpc.io/bnb',
];

const DEFAULT_ETH_RPCS = [
  'https://eth.llamarpc.com',
  'https://ethereum.publicnode.com',
  'https://1rpc.io/eth',
];

export const PRESETS = {
  bsc: { chainId: 56, rpcs: DEFAULT_BSC_RPCS, blockTime: 3, finalityConfs: 12 },
  ethereum: { chainId: 1, rpcs: DEFAULT_ETH_RPCS, blockTime: 12, finalityConfs: 12 },
};

export class RpcClient {
  constructor({ rpcs, chainId } = {}) {
    if (!rpcs || rpcs.length === 0) throw new Error('RpcClient: at least one RPC URL required');
    this._rpcs = [...rpcs];
    this.chainId = chainId;
    this._currentIndex = 0;
  }

  static forChain(name) {
    const preset = PRESETS[name];
    if (!preset) throw new Error(`RpcClient.forChain: unknown chain "${name}". Known: ${Object.keys(PRESETS).join(', ')}`);
    return new RpcClient(preset);
  }

  async call(method, params = []) {
    let lastErr = null;
    for (let attempt = 0; attempt < this._rpcs.length; attempt++) {
      const rpc = this._rpcs[(this._currentIndex + attempt) % this._rpcs.length];
      try {
        const res = await fetch(rpc, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.error) throw new Error(`RPC error: ${json.error.message}`);
        // Stick with this RPC for next call (it works)
        this._currentIndex = (this._currentIndex + attempt) % this._rpcs.length;
        return json.result;
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(`All ${this._rpcs.length} RPCs failed. Last error: ${lastErr?.message}`);
  }

  // Convenience methods for the operations the tracker needs

  async getBlockNumber() {
    const hex = await this.call('eth_blockNumber', []);
    return parseInt(hex, 16);
  }

  async getTransactionByHash(txHash) {
    return this.call('eth_getTransactionByHash', [txHash]);
  }

  async getTransactionReceipt(txHash) {
    return this.call('eth_getTransactionReceipt', [txHash]);
  }

  async getBalance(address, blockTag = 'latest') {
    const hex = await this.call('eth_getBalance', [address, blockTag]);
    return BigInt(hex);
  }
}
