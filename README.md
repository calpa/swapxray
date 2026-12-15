<div align="center">

# 🔦 SwapXray

**See the true cost before you swap any long-tail Solana token.**

Paste a token address, say how much you want to buy, and get a red, yellow, or green light in about a second:
whether the token owner can still print or freeze, how much liquidity is really there, who holds the supply,
and how far above the market price your specific trade would land.

[![Live demo](https://img.shields.io/badge/live-swapxray.calpa.me-0ea5a4?style=flat-square)](https://swapxray.calpa.me)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](LICENSE)
[![Tests](https://img.shields.io/badge/tests-vitest-7c3aed?style=flat-square&logo=vitest)](tests)
[![CoinGecko API](https://img.shields.io/badge/CoinGecko-onchain%20%2B%20Analyst-8dc63f?style=flat-square)](https://www.coingecko.com/en/api)
[![Solana](https://img.shields.io/badge/Solana-RPC%20%C2%B7%20Jupiter%20%C2%B7%20Actions-9945ff?style=flat-square&logo=solana)](https://solana.com)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f38020?style=flat-square&logo=cloudflareworkers)](https://workers.cloudflare.com)
[![Vue 3](https://img.shields.io/badge/Vue-3-42b883?style=flat-square&logo=vuedotjs)](https://vuejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-end%20to%20end-3178c6?style=flat-square&logo=typescript)](https://www.typescriptlang.org)

Built for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail/) (CoinGecko API × Superteam Solana), Consumer Apps track.

</div>

**Try it without a wallet:** [a brand-new token](https://swapxray.calpa.me/?mint=8bhYJBhqYjZnSLApc5ApkQAZq8S3gxzCA9hQc3qVpump&usd=500) · [an established token](https://swapxray.calpa.me/?mint=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263&usd=1000)

## ✨ What it does

- 🚦 **One answer, not a dashboard.** A red, yellow, or green light with the two or three lines that produced it, in plain words.
- 💸 **What your trade costs.** Not a spreadsheet estimate: a live Jupiter quote for the amount you typed, in USDC.
- 🔒 **Permissions read from the chain.** Mint and freeze authorities of the mint account itself, for SPL Token and Token-2022.
- 🧮 **Deterministic.** Fixed thresholds, no language model in the loop: the same numbers always produce the same card.
- 🙅 **No false green.** A source that does not answer never turns the light green; the card says "NOT SURE" and lists what is missing.
- ⛓️ **Every X-ray is a Solana Action (Blink).** The verdict can be stored on-chain as one memo instruction that the user signs. No tokens move.

## 📸 Screenshots

| A brand-new token, $500 | An established token, $1,000 |
| --- | --- |
| ![A red-light X-ray on a phone: $2,112 of liquidity, 82% held by the top 10 wallets, and 26% over the market price for a $500 buy](docs/red-mobile.png) | ![A green-light X-ray on a phone](docs/green-mobile.png) |

<details>
<summary>The full report on a desktop</summary>

![The full X-ray report for a red-light token on a desktop](docs/red-desktop.png)

</details>

## 🧠 How it works

```mermaid
flowchart LR
  U[Paste a token address] --> W[Worker]
  W --> CG[CoinGecko onchain API]
  W --> RPC[Solana RPC]
  W --> J[Jupiter quote]
  CG --> R[Fixed rules]
  RPC --> R
  J --> R
  R --> L[Red / yellow / green light]
```

Every verdict is arithmetic with fixed thresholds. There is no language model in the loop, so the same numbers always produce the same card, and every line on the card names the source it came from.

| What is checked | Where the number comes from | What fails it |
| --- | --- | --- |
| Mint authority, freeze authority | Solana RPC: the mint account itself (SPL Token and Token-2022). If the RPC does not answer: the two authority fields in CoinGecko's token info, and the line says so | Mint authority still held → red. Freeze authority still held → yellow |
| Liquidity, 24h volume, buys vs sells, pool age | CoinGecko API (onchain endpoints): its largest pool that lists the token. If CoinGecko does not answer with usable numbers: GeckoTerminal, then DexScreener, and the card says so | Under $10k liquidity → red; under $50k, thin volume, at least 20 sells and 5× more sells than buys, pool under 24h old, low GeckoTerminal score → yellow |
| What your trade really costs | A Jupiter quote for your size. The cost is Jupiter's price impact for that size: how far your own trade pushes the pool price. If Jupiter gives no price impact, the quote is compared with the listed market price instead, and the line says so | 10% or more over the market price → red; 3% or more → yellow. A route 3%+ above the listed price while your size barely moves the pool gets its own yellow or red line |
| Top-10 holder concentration | CoinGecko Analyst endpoint `/top_holders` (needs an Analyst key) | 80%+ held by 10 wallets → red; 50%+ → yellow |

A source that does not answer never turns the light green. Green requires both authorities, liquidity, the cost of this trade, and (with an Analyst key) holder concentration to be present and clean; if any of them is missing, the card says "NOT SURE" and lists what is missing. A red or yellow finding still shows when other sources are missing.

Two numbers, two meanings: the card's cost line is the **estimated price impact** of your own trade, and it is labelled as such when Jupiter reports no price impact and the quote is compared with the listed price instead. The separate **route** line is the quote against the listed market price, for the case where the route itself is expensive while your size barely moves the pool.

## 🪙 How the CoinGecko API is used

The CoinGecko onchain API is the primary source for market data: `/onchain/networks/solana/tokens/{address}/info` (name, symbol, decimals, GeckoTerminal score, the two authority fields) and `/pools` (price, liquidity, volume, buys vs sells, pool age), plus the Analyst-only `/top_holders`. The token price comes from the largest pool that lists the token, taken from whichever side of the pool the token is on. Calls go out from the server side only, the key never reaches the browser, and a redirect is never followed.

| Endpoint | Plan | What SwapXray takes from it |
| --- | --- | --- |
| `/onchain/networks/solana/tokens/{address}/info` | free | Name, symbol, decimals, GeckoTerminal score, the two authority fields (used only when the RPC does not answer) |
| `/onchain/networks/solana/tokens/{address}/pools` | free | Price, liquidity, 24h volume, buys vs sells, pool age, from the largest pool that lists the token |
| `/onchain/networks/solana/tokens/{address}/top_holders` | Analyst | The share held by the top 10 wallets |

With an Analyst key the Worker switches to `pro-api.coingecko.com` automatically and the holder concentration check switches on. Without one it runs on the free public endpoints and falls back to GeckoTerminal and DexScreener when they do not answer. In that case the card labels the market numbers with the source that actually answered. CoinGecko does not track liquidity events for Solana pools, so there is no drain check.

Cache times: token info and on-chain permissions 10 minutes, pool prices 2 minutes, holder concentration 10 minutes, a quote 30 seconds, a wallet's token list 30 seconds. A lookup that failed is not retried for 20 seconds. The report itself is never cached: every request asks again.

Data powered by [CoinGecko API](https://www.coingecko.com/en/api/), as its attribution guide asks: the card shows the text beside CoinGecko's own lockup, unaltered, from its brand kit.

## ◎ How Solana is used

- **On-chain permissions, read directly.** The Worker calls `getAccountInfo` on the mint and reads `mintAuthority` and `freezeAuthority` itself, for both SPL Token and Token-2022 mints (most new pump.fun tokens are Token-2022). A field that is missing or malformed counts as unknown, never as revoked.
- **A real swap quote.** The cost line is a Jupiter quote for your size in USDC, not a spreadsheet estimate.
- **Wallet connection, read-only.** Connect a wallet and SwapXray lists the SPL tokens that address holds (via `getTokenAccountsByOwner`) so you can X-ray one in a click. It never asks for a signature and never sends anything. This query is blocked on the free public RPCs when it comes from a Cloudflare Worker, so the live site needs an RPC that allows it (`RPC_URL`); without one the card says so and you can paste a token address instead.
- **Solana Action (Blink).** Every X-ray has a Blink endpoint: `https://swapxray.calpa.me/api/actions/xray?mint=<address>&usd=<amount>`. It returns an Action that stores the verdict on-chain as a single memo instruction (no tokens move). The transaction is assembled by hand in the Worker: two accounts, one instruction, 64 zero bytes for the signature your wallet adds. The memo holds the verdict, an alphanumeric-only token symbol, the mint and the amount.

## 🚀 Run it locally

```bash
npm install
npm run dev          # Vite + the Worker on http://localhost:5173
npm run check        # vue-tsc
npm test             # vitest
npm run build
```

Copy `.env.example` to `.dev.vars` if you have keys. The X-ray itself works without them; the holder concentration line needs an Analyst key, and listing a wallet's tokens needs an RPC that allows `getTokenAccountsByOwner`.

```bash
# .env.example
CG_API_KEY=       # CoinGecko Analyst key (pro-api). Optional.
CG_DEMO_KEY=      # CoinGecko Demo key (100 RPM). Optional.
RPC_URL=          # Your own Solana RPC. Optional; falls back to public endpoints.
```

Deploy with `npm run deploy` (Cloudflare Worker with static assets). The deploy config reads the account id from `CLOUDFLARE_ACCOUNT_ID` when the CLI needs one.

## 🔌 API

| Route | What it does |
| --- | --- |
| `GET /api/xray?mint=<address>&usd=<amount>` | The full report as JSON |
| `GET /api/holdings?owner=<address>` | SPL tokens an address holds, or a 502 when the RPCs did not answer |
| `GET /api/actions/xray?mint=…&usd=…` | Action metadata for the link |
| `POST /api/actions/xray?mint=…&usd=…` | An unsigned memo transaction (`{"account": "<wallet>"}` in the body), for the wallet to sign |
| `GET /api/health` | The configured CoinGecko plan, and whether each source answers |

## ⚠️ What this is not

- Scores and verdicts are computed by SwapXray. They are not CoinGecko fields.
- A green light means every critical check ran and found nothing alarming. It is not a recommendation, and it is not financial advice.
- USDC and other issuer-controlled tokens legitimately keep their mint and freeze authorities, so they show up red or yellow here. SwapXray is built for long-tail tokens, where a retained authority is a warning.
- Market data can lag. The cost shown is Jupiter's price impact, computed when the quote was made. When the quote lands far below the listed price, the card says the listing may be stale.

## 🧱 Stack

Vue 3, Tailwind 4, Vite, Hono on a Cloudflare Worker, TypeScript end to end. Tests cover every threshold in the rules, each critical source missing on its own, the parsing of RPC and CoinGecko responses (including malformed ones), and the byte layout of the memo transaction.

## 📄 License

[MIT](LICENSE). Data powered by [CoinGecko API](https://www.coingecko.com/en/api/).
