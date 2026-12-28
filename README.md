# Sellerp giwa — GIWA Sepolia token launchpad

A preview-first token launchpad for **GIWA Sepolia (chain ID 91342)** built with the
**Ammora TypeScript SDK 0.4.4** (exact pin) and viem.

Project preferences: `{"name":"Sellerp giwa","preferredOwnerFeePercent":1.5}`

Docs followed: <https://docs.ammora.org/#launchpad-builder>
(launchpad guide: <https://docs.ammora.org/guides/launchpad>).

> Note: the live docs currently describe SDK 0.4.3; this project installs the
> operator-pinned `@ammora-protocol/sdk@0.4.4` exactly and reads every address
> from that package's pinned deployment catalog
> (`giwaSepoliaAutoRouteDeployment`). No Registry/Factory address is hand-typed.

## Features

- **Wallet connection** — injected EIP-1193 wallet, auto switch/add GIWA Sepolia (91342).
- **Supported fee presets only** — the app reads every enabled launch Config from the
  pinned on-chain Registry at one block and groups them by `cliffFeeBps`. The preferred
  **1.5% (150 bps)** preset is supported by registered Configs on GIWA Sepolia; if it ever
  stops being supported, the UI says so and the operator picks another supported preset.
  The app never invents a fee.
- **Token creation** — pick a registered Config, enter name/symbol/metadata URI, preview the
  exact transaction (target, value/pool-creation fee, protocol/partner fee split, predicted
  token + curve), then explicitly confirm before the wallet is asked to sign.
- **Bonding-curve buys & sells** — quote the configured market first
  (`AmmoraV4LaunchCurveClient.quoteExactInput`), classify the fill (full /
  graduation-boundary / terminal-dust), then preview the full plan: expected out, minimum
  out after slippage, unused/refundable input, expected fee and its
  protocol/creator/partner split, approval transactions, deadline. Approvals and the swap
  are sent only after explicit confirmation, in that order.
- **Graduation view** — migration progress (quote reserve vs target), curve status,
  canonical pool, and a previewed migration transaction when the curve is ready.
  Final buy and migration are separate transactions, as the protocol requires.
- **Preview-only by default** — nothing is signed or sent until the operator ticks the
  review checkbox and clicks the confirm button for that specific plan.

### Important: who earns the partner fee?

A launch Config is an on-chain policy registered by its owner. Its `partnerRecipient`
receives the partner share of fees for every token launched under it. Launching under a
Config from the preset list therefore pays that Config's owner/partner — the UI shows the
owner and partner recipient for exactly this reason.

To run **your own** launchpad policy (your wallet as partner recipient, your chosen
1.5% fee), register your own Config once with the Config-owner wallet, following the
Ammora launchpad guide ("Write your own launch Config": supply/curve, graduation target,
fees and recipients, preview with a review hash, then register). Your new Config then
appears in this app's preset list automatically, and creators can launch under it.

## Local setup

Requirements: Node 24 (per Ammora docs) and an injected wallet (e.g. MetaMask).

```bash
npm install --save-exact @ammora-protocol/sdk@0.4.4   # already pinned in package.json
npm install
npm run dev        # http://localhost:5173
```

Production build / checks:

```bash
npm run build      # tsc --noEmit && vite build
npm run preview
```

No private keys, `.env` secrets, or backend are needed: reads go to the public GIWA
Sepolia RPC from the SDK catalog (`https://sepolia-rpc.giwa.io`) and signing happens in
the connected wallet.

## Testnet walkthrough (GIWA Sepolia, 91342)

1. **Fund the wallet** with test ETH for gas from the GIWA faucet:
   <https://faucet.giwa.io>. Keep the tokens you trade on the same network.
2. **Connect wallet** in the app; approve adding/switching to GIWA Sepolia (91342).
3. **Pick a fee preset** (1.5% is preselected when supported) and a Config. Review the
   Config owner, partner recipient, curve fee, creator share, pool-creation fee, and
   graduation target shown in the panel.
4. **Create a token**: enter name, symbol, and a metadata URI (e.g. an `ipfs://…` JSON),
   click *Preview transaction plan*, review target/value/fee split/predicted addresses,
   tick the confirmation, then *Confirm & sign in wallet*. The curve address from the
   confirmed receipt is filled in automatically.
5. **Buy**: the quote asset is WETH. If your wallet holds native test ETH only, wrap some
   to WETH first (the curve pulls the quote ERC-20; approvals are previewed in the plan).
   Enter an amount, click *Quote & preview plan*, review expected/minimum out and the fee
   split, confirm, and sign the approval(s) then the swap.
6. **Sell**: switch side to *Sell*, quote again, review, confirm, sign.
   A `terminal-dust` quote returns zero — stop and choose a different amount; do not retry
   with higher slippage.
7. **Graduation**: when buys reach the Config's quote-reserve target, the curve becomes
   *Ready to migrate*. Open the graduation view, review progress and the migration plan,
   confirm, and sign the separate migration transaction. The canonical pool address is
   shown after the receipt confirms; trading then continues on that pool.
8. **Verify** every step on the explorer: <https://sepolia-explorer.giwa.io>.
   Save transaction hashes and reconcile receipts before retrying anything uncertain.

## Safety boundaries

- Testnet only. This app refuses to sign on any chain other than 91342.
- Every transaction is previewed with its plan and expected fees before a signature is
  requested; confirmation is per-plan and resets after each preview.
- Fees shown come from the selected on-chain Config and SDK fee-distribution previews —
  never from a hard-coded percentage.
- Approvals are limited to the amounts in the previewed plan.

## License

MIT
