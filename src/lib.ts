import {
  AmmoraV4LaunchCurveClient,
  buildCreateAmmoraV4Launch,
  classifyAmmoraV4ExactInputFill,
  getAmmoraV4ConfigAtBlock,
  getAmmoraV4NextConfigId,
  getAmmoraV4PredictedLaunchAtBlock,
  giwaSepoliaAutoRouteDeployment,
  parseAmmoraV4LaunchCreatedReceipt,
  parseAmmoraV4MigratedReceipt,
  parseAmmoraV4SwapReceipt,
  planERC20Approvals,
  previewAmmoraLaunchFeeDistribution,
  previewAmmoraPoolCreationFeeDistribution,
} from '@ammora-protocol/sdk';
import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  formatUnits,
  http,
  isAddress,
  parseUnits,
  type Address,
  type EIP1193Provider,
  type Hash,
} from 'viem';

/** Project preferences supplied by the operator. */
export const PROJECT = {
  name: 'Sellerp giwa',
  preferredOwnerFeePercent: 1.5,
} as const;

/**
 * Pinned deployment catalog from @ammora-protocol/sdk@0.4.4.
 * Never hand-type Registry/Factory addresses — always read them from here.
 */
export const deployment = giwaSepoliaAutoRouteDeployment;

if (deployment.chain.id !== 91342) throw new Error('GIWA Sepolia (91342) required');
if (deployment.contracts.launch.protocolVersion !== 4) {
  throw new Error('This app requires the V4 Launch deployment');
}

export const giwaSepolia = defineChain({
  id: deployment.chain.id,
  name: deployment.chain.name,
  nativeCurrency: deployment.chain.nativeCurrency,
  rpcUrls: { default: { http: [...deployment.chain.rpcUrls] } },
  blockExplorers: {
    default: { name: 'GIWA Sepolia Explorer', url: deployment.chain.blockExplorerUrl },
  },
  testnet: true,
});

export const publicClient = createPublicClient({
  chain: giwaSepolia,
  transport: http(deployment.chain.rpcUrls[0]),
});

export const registry = deployment.contracts.launch.configRegistry;
export const factory = deployment.contracts.launch.factory;
export const feePolicy = deployment.contracts.launch.feePolicy;
export const wrappedNative = deployment.contracts.tokens.wrappedNative;
export const explorer = deployment.chain.blockExplorerUrl;

export type ConfigSnapshot = Awaited<ReturnType<typeof getAmmoraV4ConfigAtBlock>>;
export type CurveState = Awaited<ReturnType<AmmoraV4LaunchCurveClient['getState']>>;
export type TxPlan = { to: Address; data: `0x${string}`; value?: bigint };

export function curveClient(curve: Address) {
  return new AmmoraV4LaunchCurveClient(publicClient, curve, {
    launchFactory: factory,
    feePolicy,
  });
}

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

export async function connectWallet(): Promise<Address> {
  if (!window.ethereum) throw new Error('No injected wallet found. Install MetaMask or another EIP-1193 wallet.');
  const wallet = createWalletClient({ chain: giwaSepolia, transport: custom(window.ethereum) });
  const [account] = await wallet.requestAddresses();
  const chainId = await wallet.getChainId();
  if (chainId !== giwaSepolia.id) {
    try {
      await wallet.switchChain({ id: giwaSepolia.id });
    } catch {
      await wallet.addChain({ chain: giwaSepolia });
      await wallet.switchChain({ id: giwaSepolia.id });
    }
  }
  return account;
}

export function walletClient() {
  if (!window.ethereum) throw new Error('No injected wallet found.');
  return createWalletClient({ chain: giwaSepolia, transport: custom(window.ethereum) });
}

/** Send one previewed transaction. Only call after explicit user confirmation. */
export async function sendPlan(account: Address, tx: TxPlan): Promise<Hash> {
  const wallet = walletClient();
  if ((await wallet.getChainId()) !== giwaSepolia.id) {
    throw new Error('Wallet is not on GIWA Sepolia (91342). Switch network and re-preview.');
  }
  return wallet.sendTransaction({
    account,
    chain: giwaSepolia,
    to: tx.to,
    data: tx.data,
    value: tx.value ?? 0n,
  });
}

export async function waitReceipt(hash: Hash) {
  return publicClient.waitForTransactionReceipt({ hash });
}

/**
 * Load every enabled launch Config from the pinned Registry at one block.
 * Fee presets shown in the UI are derived ONLY from these on-chain Configs —
 * the app never invents a fee. A Config's partnerRecipient is whoever
 * registered that Config, so the operator must review recipients before use.
 */
export async function loadConfigs(onProgress?: (done: number, total: number) => void) {
  const block = await publicClient.getBlockNumber();
  const next = Number(await getAmmoraV4NextConfigId(publicClient, registry, block));
  const out: ConfigSnapshot[] = [];
  for (let start = 1; start < next; start += 20) {
    const ids = Array.from({ length: Math.min(20, next - start) }, (_, i) => BigInt(start + i));
    const batch = await Promise.allSettled(
      ids.map((id) => getAmmoraV4ConfigAtBlock(publicClient, registry, id, block)),
    );
    for (const r of batch) if (r.status === 'fulfilled' && r.value.enabled) out.push(r.value);
    onProgress?.(Math.min(start + 19, next - 1), next - 1);
  }
  return { block, configs: out };
}

export type FeePreset = { cliffFeeBps: number; percent: number; configs: ConfigSnapshot[] };

export function feePresets(configs: ConfigSnapshot[]): FeePreset[] {
  const byBps = new Map<number, ConfigSnapshot[]>();
  for (const c of configs) {
    const list = byBps.get(c.config.cliffFeeBps) ?? [];
    list.push(c);
    byBps.set(c.config.cliffFeeBps, list);
  }
  return [...byBps.entries()]
    .map(([cliffFeeBps, list]) => ({ cliffFeeBps, percent: cliffFeeBps / 100, configs: list }))
    .sort((a, b) => a.cliffFeeBps - b.cliffFeeBps);
}

export async function previewCreateLaunch(args: {
  config: ConfigSnapshot;
  creator: Address;
  name: string;
  symbol: string;
  metadataURI: string;
}) {
  const { config } = args;
  const built = buildCreateAmmoraV4Launch(
    {
      name: args.name,
      symbol: args.symbol,
      metadataURI: args.metadataURI,
      creatorMetadataURI: args.metadataURI,
      tokenDecimals: config.config.tokenDecimals,
    },
    config.configId,
    config.config.poolCreationFee,
  );
  const block = await publicClient.getBlockNumber();
  const predicted = await getAmmoraV4PredictedLaunchAtBlock(
    publicClient,
    factory,
    args.creator,
    config.configId,
    args.metadataURI,
    block,
  ).catch(() => null);
  return {
    transaction: { to: factory, data: built.data, value: built.value } as TxPlan,
    poolCreationFee: config.config.poolCreationFee,
    poolCreationFeeSplit: previewAmmoraPoolCreationFeeDistribution(config.config.poolCreationFee),
    predicted,
    asOfBlock: block,
  };
}

export async function previewTrade(args: {
  curve: Address;
  account: Address;
  side: 'buy' | 'sell';
  amount: string;
  slippageBps: number;
}) {
  const client = curveClient(args.curve);
  const state = await client.getState();
  const config = await getAmmoraV4ConfigAtBlock(
    publicClient,
    registry,
    state.configId,
    state.asOfBlock,
  );
  const baseForQuote = args.side === 'sell';
  // Quote token on this deployment is WETH (18 decimals); base decimals come from the Config.
  const inDecimals = baseForQuote ? config.config.tokenDecimals : 18;
  const outDecimals = baseForQuote ? 18 : config.config.tokenDecimals;
  const amountIn = parseUnits(args.amount, inDecimals);
  if (amountIn <= 0n) throw new Error('Amount must be positive.');
  const quote = await client.quoteExactInput(amountIn, baseForQuote);
  const fill = classifyAmmoraV4ExactInputFill(quote, baseForQuote);
  if (fill.kind === 'terminal-dust') {
    throw new Error('Terminal-dust quote: this amount returns zero. Stop and choose a different amount.');
  }
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
  const plan = await client.planSwapExactInput({
    includedAmountIn: amountIn,
    baseForQuote,
    allowPartialFill: fill.allowPartialFill,
    slippageBps: args.slippageBps,
    recipient: args.account,
    deadline,
  });
  const approvals = await planERC20Approvals(publicClient, args.account, plan.approvalRequirements);
  const feeSplit = previewAmmoraLaunchFeeDistribution(
    quote.fee,
    config.config.creatorShareOfNonProtocolBps,
    false,
  );
  return { state, config, quote, fill, plan, approvals, feeSplit, inDecimals, outDecimals, deadline };
}

export async function previewGraduation(curve: Address) {
  const client = curveClient(curve);
  const block = await publicClient.getBlockNumber();
  const [state, progress] = await Promise.all([
    client.getStateAtBlock(block),
    client.getMigrationProgressAtBlock(block),
  ]);
  let migrationTx: TxPlan | null = null;
  let migrationError: string | null = null;
  if (progress.ready && !progress.migrated) {
    try {
      migrationTx = (await client.planMigrateAtBlock(block)).transaction;
    } catch (e) {
      migrationError = e instanceof Error ? e.message : String(e);
    }
  }
  return { state, progress, migrationTx, migrationError, asOfBlock: block };
}

export { formatUnits, isAddress, parseAmmoraV4LaunchCreatedReceipt, parseAmmoraV4MigratedReceipt, parseAmmoraV4SwapReceipt };
export type { Address, Hash };
