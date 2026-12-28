import { useEffect, useMemo, useState } from 'react';
import {
  PROJECT,
  deployment,
  explorer,
  factory,
  feePolicy,
  feePresets,
  formatUnits,
  isAddress,
  loadConfigs,
  connectWallet,
  parseAmmoraV4LaunchCreatedReceipt,
  parseAmmoraV4MigratedReceipt,
  parseAmmoraV4SwapReceipt,
  previewCreateLaunch,
  previewGraduation,
  previewTrade,
  registry,
  sendPlan,
  waitReceipt,
  wrappedNative,
  type Address,
  type ConfigSnapshot,
} from './lib';

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const STATUS = ['Not started / unknown', 'Active (bonding curve)', 'Ready to migrate', 'Migrated (graduated)'];

type CreatePreview = Awaited<ReturnType<typeof previewCreateLaunch>>;
type TradePreview = Awaited<ReturnType<typeof previewTrade>>;
type GradPreview = Awaited<ReturnType<typeof previewGraduation>>;

export default function App() {
  const [account, setAccount] = useState<Address | null>(null);
  const [configs, setConfigs] = useState<ConfigSnapshot[]>([]);
  const [loadNote, setLoadNote] = useState('Loading launch Configs from the pinned Registry…');
  const [feeBps, setFeeBps] = useState<number | null>(null);
  const [configId, setConfigId] = useState<string>('');
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [metadataURI, setMetadataURI] = useState('');
  const [createPreview, setCreatePreview] = useState<CreatePreview | null>(null);
  const [curve, setCurve] = useState('');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('0.01');
  const [slippage, setSlippage] = useState(100);
  const [tradePreview, setTradePreview] = useState<TradePreview | null>(null);
  const [gradPreview, setGradPreview] = useState<GradPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState('');
  const [log, setLog] = useState<string[]>([]);

  const say = (m: string) => setLog((l) => [m, ...l].slice(0, 12));
  const fail = (e: unknown) => say(`Error: ${e instanceof Error ? e.message : String(e)}`);

  useEffect(() => {
    loadConfigs((done, total) => setLoadNote(`Loading launch Configs… ${done}/${total}`))
      .then(({ block, configs: list }) => {
        setConfigs(list);
        setLoadNote(`${list.length} enabled Configs read at block ${block}.`);
        const preferred = Math.round(PROJECT.preferredOwnerFeePercent * 100);
        const presets = feePresets(list);
        const chosen = presets.find((p) => p.cliffFeeBps === preferred) ?? presets[0];
        if (chosen) {
          setFeeBps(chosen.cliffFeeBps);
          setConfigId(String(chosen.configs[chosen.configs.length - 1].configId));
        }
      })
      .catch(fail);
  }, []);

  const presets = useMemo(() => feePresets(configs), [configs]);
  const preferredBps = Math.round(PROJECT.preferredOwnerFeePercent * 100);
  const preferredSupported = presets.some((p) => p.cliffFeeBps === preferredBps);
  const presetConfigs = useMemo(
    () => configs.filter((c) => c.config.cliffFeeBps === feeBps),
    [configs, feeBps],
  );
  const config = configs.find((c) => String(c.configId) === configId) ?? null;

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  }

  const needWallet = () => {
    if (!account) throw new Error('Connect a wallet first.');
    return account;
  };

  return (
    <main>
      <header>
        <h1>{PROJECT.name}</h1>
        <p>Token launchpad on GIWA Sepolia (chain ID 91342) · Ammora SDK 0.4.4 · testnet only</p>
        <button disabled={!!busy} onClick={() => run('connect', async () => {
          const a = await connectWallet();
          setAccount(a);
          say(`Wallet connected: ${a} (GIWA Sepolia)`);
        })}>
          {account ? `Connected ${short(account)}` : 'Connect wallet'}
        </button>
      </header>

      <section>
        <h2>Deployment (pinned SDK catalog)</h2>
        <dl>
          <dt>Slot</dt><dd>{deployment.slot}</dd>
          <dt>Config Registry</dt><dd>{registry}</dd>
          <dt>Launch Factory</dt><dd>{factory}</dd>
          <dt>Fee policy</dt><dd>{feePolicy}</dd>
          <dt>Quote token (WETH)</dt><dd>{wrappedNative}</dd>
        </dl>
        <p>{loadNote}</p>
      </section>

      <section>
        <h2>1 · Choose a supported fee preset</h2>
        <p>
          Preferred owner fee: <b>{PROJECT.preferredOwnerFeePercent}%</b> ({preferredBps} bps) —{' '}
          {preferredSupported
            ? 'supported by registered on-chain Configs below.'
            : 'NOT supported by any enabled Config; pick a supported preset instead.'}
        </p>
        <p className="warn">
          Fees come only from an approved, registered launch Config. Each Config pays its own
          partnerRecipient — review the owner/recipient before launching under someone else's
          Config. To earn the partner fee yourself, register your own Config with your wallet as
          partnerRecipient (see README walkthrough).
        </p>
        <div className="chips">
          {presets.map((p) => (
            <button key={p.cliffFeeBps} className={p.cliffFeeBps === feeBps ? 'on' : ''}
              onClick={() => {
                setFeeBps(p.cliffFeeBps);
                setConfigId(String(p.configs[p.configs.length - 1].configId));
                setCreatePreview(null);
              }}>
              {p.percent}% · {p.configs.length} Configs
            </button>
          ))}
        </div>
        <label>
          Launch Config
          <select value={configId} onChange={(e) => { setConfigId(e.target.value); setCreatePreview(null); }}>
            {presetConfigs.map((c) => (
              <option key={String(c.configId)} value={String(c.configId)}>
                #{String(c.configId)} · owner {short(c.identity.owner)} · partner {short(c.config.partnerRecipient)}
              </option>
            ))}
          </select>
        </label>
        {config && (
          <dl>
            <dt>Config hash</dt><dd>{config.configHash}</dd>
            <dt>Owner / fee claimer</dt><dd>{config.identity.owner}</dd>
            <dt>Partner recipient</dt><dd>{config.config.partnerRecipient}</dd>
            <dt>Curve fee (cliff)</dt><dd>{config.config.cliffFeeBps} bps ({config.config.cliffFeeBps / 100}%)</dd>
            <dt>Creator share of non-protocol fee</dt><dd>{config.config.creatorShareOfNonProtocolBps / 100}%</dd>
            <dt>Pool creation fee</dt><dd>{formatUnits(config.config.poolCreationFee, 18)} ETH</dd>
            <dt>Graduation target</dt><dd>{formatUnits(config.config.migrationQuoteThreshold, 18)} WETH quote reserve</dd>
            <dt>Post-migration fee</dt><dd>{config.config.postMigrationFeeBps} bps</dd>
          </dl>
        )}
      </section>

      <section>
        <h2>2 · Create token (preview first)</h2>
        <div className="grid">
          <label>Token name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="My Token" /></label>
          <label>Symbol<input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="MTK" /></label>
          <label>Metadata URI<input value={metadataURI} onChange={(e) => setMetadataURI(e.target.value)} placeholder="ipfs://…/metadata.json" /></label>
        </div>
        <button disabled={!!busy || !config} onClick={() => run('preview-create', async () => {
          if (!config) return;
          setConfirmed(false);
          setCreatePreview(await previewCreateLaunch({
            config, creator: needWallet(), name, symbol, metadataURI,
          }));
          say('Create-token plan previewed. Nothing signed yet.');
        })}>Preview transaction plan</button>
        {createPreview && config && (
          <div className="plan">
            <h3>Transaction plan — review before signing</h3>
            <dl>
              <dt>To (Launch Factory)</dt><dd>{createPreview.transaction.to}</dd>
              <dt>Value (pool creation fee)</dt><dd>{formatUnits(createPreview.transaction.value ?? 0n, 18)} ETH</dd>
              <dt>Fee split</dt>
              <dd>protocol {formatUnits(createPreview.poolCreationFeeSplit.protocolFee, 18)} ETH ·
                partner {formatUnits(createPreview.poolCreationFeeSplit.partnerFee, 18)} ETH</dd>
              <dt>Predicted token</dt><dd>{createPreview.predicted?.token ?? 'unavailable'}</dd>
              <dt>Predicted curve</dt><dd>{createPreview.predicted?.curve ?? 'unavailable'}</dd>
              <dt>Calldata</dt><dd className="mono">{createPreview.transaction.data.slice(0, 66)}…</dd>
            </dl>
            <label className="confirm">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              I reviewed the Config, fee, and recipients. Send this transaction.
            </label>
            <button disabled={!confirmed || !!busy} onClick={() => run('create', async () => {
              const hash = await sendPlan(needWallet(), createPreview.transaction);
              say(`Create tx sent: ${explorer}/tx/${hash}`);
              const receipt = await waitReceipt(hash);
              const launched = parseAmmoraV4LaunchCreatedReceipt(receipt, factory);
              setCurve(launched.curve);
              say(`Token ${launched.token} · curve ${launched.curve} · Config #${launched.configId}`);
              setCreatePreview(null); setConfirmed(false);
            })}>Confirm &amp; sign in wallet</button>
          </div>
        )}
      </section>

      <section>
        <h2>3 · Bonding-curve buy / sell (quote first)</h2>
        <div className="grid">
          <label>Curve address<input value={curve} onChange={(e) => setCurve(e.target.value)} placeholder="0x…" /></label>
          <label>Side
            <select value={side} onChange={(e) => setSide(e.target.value as 'buy' | 'sell')}>
              <option value="buy">Buy (WETH → token)</option>
              <option value="sell">Sell (token → WETH)</option>
            </select>
          </label>
          <label>Amount in<input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label>Slippage (bps)<input type="number" value={slippage} onChange={(e) => setSlippage(Number(e.target.value))} /></label>
        </div>
        <button disabled={!!busy} onClick={() => run('quote', async () => {
          if (!isAddress(curve)) throw new Error('Enter a valid curve address.');
          setConfirmed(false);
          setTradePreview(await previewTrade({
            curve, account: needWallet(), side, amount, slippageBps: slippage,
          }));
          say('Quote + trade plan previewed. Nothing signed yet.');
        })}>Quote &amp; preview plan</button>
        {tradePreview && (
          <div className="plan">
            <h3>Quote &amp; transaction plan — review before signing</h3>
            <dl>
              <dt>Curve status</dt><dd>{STATUS[tradePreview.state.status] ?? tradePreview.state.status}</dd>
              <dt>Current fee</dt><dd>{tradePreview.state.currentFeeBps} bps (+ dynamic {tradePreview.state.currentDynamicFeeBps} bps)</dd>
              <dt>You pay</dt><dd>{formatUnits(tradePreview.quote.amountIn, tradePreview.inDecimals)}</dd>
              <dt>Expected out</dt><dd>{formatUnits(tradePreview.quote.amountOut, tradePreview.outDecimals)}</dd>
              <dt>Minimum out (slippage)</dt><dd>{formatUnits(tradePreview.plan.quote.minimumAmountOut, tradePreview.outDecimals)}</dd>
              <dt>Unused / refundable in</dt><dd>{formatUnits(tradePreview.quote.amountLeft, tradePreview.inDecimals)}</dd>
              <dt>Fill kind</dt><dd>{tradePreview.fill.kind}</dd>
              <dt>Expected fee</dt><dd>{formatUnits(tradePreview.quote.fee, tradePreview.inDecimals)}</dd>
              <dt>Fee split</dt>
              <dd>protocol {formatUnits(tradePreview.feeSplit.protocolFeeNet, tradePreview.inDecimals)} ·
                creator {formatUnits(tradePreview.feeSplit.creatorFee, tradePreview.inDecimals)} ·
                partner {formatUnits(tradePreview.feeSplit.partnerFee, tradePreview.inDecimals)}</dd>
              <dt>Approvals needed</dt>
              <dd>{tradePreview.approvals.flatMap((a) => a.transactions).length} approval tx(s) before the swap</dd>
              <dt>Swap to</dt><dd>{tradePreview.plan.transaction.to}</dd>
              <dt>Deadline</dt><dd>{new Date(Number(tradePreview.deadline) * 1000).toLocaleString()}</dd>
            </dl>
            <label className="confirm">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              I reviewed the quote, fees, approvals, and minimum output. Send approvals, then the swap.
            </label>
            <button disabled={!confirmed || !!busy} onClick={() => run('trade', async () => {
              const account = needWallet();
              for (const approval of tradePreview.approvals) {
                for (const tx of approval.transactions) {
                  const h = await sendPlan(account, tx);
                  say(`Approval sent: ${explorer}/tx/${h}`);
                  await waitReceipt(h);
                }
              }
              const hash = await sendPlan(account, tradePreview.plan.transaction);
              say(`Swap sent: ${explorer}/tx/${hash}`);
              const receipt = await waitReceipt(hash);
              const swap = parseAmmoraV4SwapReceipt(receipt, curve as Address);
              say(`Swap done: out ${formatUnits(swap.amountOut, tradePreview.outDecimals)}, fee ${formatUnits(swap.fee, tradePreview.inDecimals)}, left ${formatUnits(swap.amountLeft, tradePreview.inDecimals)}`);
              setTradePreview(null); setConfirmed(false);
            })}>Confirm &amp; sign in wallet</button>
          </div>
        )}
      </section>

      <section>
        <h2>4 · Graduation</h2>
        <p>Final buy and migration are separate transactions. This view reads progress and previews migration only when the curve is ready.</p>
        <button disabled={!!busy} onClick={() => run('graduation', async () => {
          if (!isAddress(curve)) throw new Error('Enter a valid curve address.');
          setConfirmed(false);
          setGradPreview(await previewGraduation(curve));
          say('Graduation state previewed. Nothing signed yet.');
        })}>Load graduation view</button>
        {gradPreview && (
          <div className="plan">
            <dl>
              <dt>Status</dt><dd>{STATUS[gradPreview.state.status] ?? gradPreview.state.status}</dd>
              <dt>Quote reserve</dt><dd>{formatUnits(gradPreview.progress.current, 18)} / {formatUnits(gradPreview.progress.target, 18)} WETH</dd>
              <dt>Progress</dt><dd>{(gradPreview.progress.progressBps / 100).toFixed(2)}%</dd>
              <dt>Ready to migrate</dt><dd>{String(gradPreview.progress.ready)}</dd>
              <dt>Migrated</dt><dd>{String(gradPreview.progress.migrated)}</dd>
              <dt>Canonical pool</dt><dd>{gradPreview.progress.canonicalPool}</dd>
              {gradPreview.migrationError && <><dt>Migration preview</dt><dd>{gradPreview.migrationError}</dd></>}
            </dl>
            {gradPreview.migrationTx && (
              <>
                <label className="confirm">
                  <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                  I reviewed the migration plan to {gradPreview.migrationTx.to}. Send it.
                </label>
                <button disabled={!confirmed || !!busy} onClick={() => run('migrate', async () => {
                  const hash = await sendPlan(needWallet(), gradPreview.migrationTx!);
                  say(`Migration sent: ${explorer}/tx/${hash}`);
                  const receipt = await waitReceipt(hash);
                  const migrated = parseAmmoraV4MigratedReceipt(receipt, curve as Address);
                  say(`Graduated. Canonical pool ${migrated.canonicalPool}`);
                  setConfirmed(false);
                })}>Confirm migration &amp; sign</button>
              </>
            )}
          </div>
        )}
      </section>

      <section>
        <h2>Activity</h2>
        {busy && <p>Working: {busy}…</p>}
        <ul>{log.map((m, i) => <li key={i}>{m}</li>)}</ul>
      </section>
    </main>
  );
}
