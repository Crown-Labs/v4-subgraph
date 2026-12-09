# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

### Build & Development

- `yarn build` - Generate TypeScript types from GraphQL schema and build the subgraph
- `yarn buildonly` - Build the subgraph without regenerating types
- `yarn codegen` - Generate TypeScript types from GraphQL schema (outputs to `src/types/`)
- `yarn lint` - Run ESLint on TypeScript files
- `yarn lint:fix` - Run ESLint with auto-fix
- `yarn test` - Run unit tests with Docker (requires Docker and postgres installed)

### Deployment

All deployments (except `deploy:local`) require a `.env` file with `DEPLOY_KEY` (0xnode) or `ORMI_DEPLOY_KEY` (Ormi):

- `yarn deploy:arbitrum-one` - Deploy `kittycorn-arbitrum-one/v4-subgraph` to 0xnode (network `arbitrum-one`); needs `DEPLOY_KEY`
- `yarn deploy:ormi:arbitrum-one` - Deploy `kittycorn-arbitrum-one` to Ormi 0xGraph (network `arbitrum-one`); needs `ORMI_DEPLOY_KEY` in `.env`, optional `VERSION_LABEL` (default `v0.0.1`)
- `yarn deploy:ormi:base-sepolia` - Deploy `kittycorn-base-sepolia` to Ormi 0xGraph (network `base-sepolia`, chainId 84532); same `ORMI_DEPLOY_KEY` / `VERSION_LABEL`
- `yarn deploy:ormi:base-sepolia:graft` - The same deploy grafted onto an existing deployment; needs `GRAFT_BASE` (its deployment id, `Qm...`) and `GRAFT_BLOCK` (see "Deploying to base-sepolia")
- `yarn deploy:local` - Deploy to local graph node (http://localhost:8020)

For new deployments, first run the corresponding `create:*` command.

### Run locally on base-sepolia

1. Put `BASE_SEPOLIA_RPC_URL=<your RPC URL>` in `.env` (see `example.env`). It must be an **archive** RPC: PoolManager starts at block 19088197, and the public `sepolia.base.org` node prunes old state. `docker compose` reads `.env` and refuses to start if the variable is missing.
2. `docker compose up -d` (postgres is pinned to 16; postgres 18+ moved its data dir and breaks the `./data/postgres` mount)
3. `yarn codegen`
4. `yarn create:local:base-sepolia && yarn deploy:local:base-sepolia`. `graph deploy --network` rewrites `subgraph.yaml` with base-sepolia addresses, so check `git diff subgraph.yaml` before committing.
5. Query at http://localhost:8000/subgraphs/name/v4-subgraph-base-sepolia. Follow indexing with `docker compose logs -f graph-node`.
6. Reset: `docker compose down && rm -rf ./data` (on Linux the files are root-owned, so use `sudo rm -rf ./data`)

On Apple Silicon, graph-node only ships `linux/amd64` images, so the compose file sets `platform: linux/amd64` and Docker runs it under emulation. It is slower but works. The compose file only configures the `base-sepolia` provider; to run arbitrum-one locally, add an `arbitrum-one:<url>` entry to the `ethereum` env var, separated by a space.

## Architecture Overview

This is a Uniswap V4 subgraph modified for Kittycorn, tracking DEX activity and lending functionality. The subgraph indexes three main contracts and the Kittycorn strategy vaults:

### Core Data Sources

1. **PoolManager** (Uniswap V4 core)

   - Handles pool initialization, liquidity modifications, and swaps
   - Tracks tokens, pools, ticks, and transaction data

2. **PositionManager** (NFT positions)

   - Manages liquidity positions as NFTs
   - Tracks subscriptions, unsubscriptions, and transfers

3. **KittycornBank** (Lending protocol)

   - Manages borrowing/lending functionality
   - Handles collateral configuration and liquidations
   - The Bank positionId is not the NFT tokenId. `BankPosition` (written on `EnableCollateral`) maps it, and `handleBorrow` / `handleRepay` / `handleSettleBadDebt` go through it
   - `KittycornDayData.borrowFeesUSD` and `liquidateFeesUSD` are USD (`repayFee` scaled by the token decimals, the liquidation discount by the Aave oracle unit 1e8), while `LiquidatePosition` amounts stay raw
   - `BorrowAsset.totalBorrowAmount` (`getTotalDebtBalance`) and `LiquidityPosition.borrowAmount` (`getKittycornPosition` + `convertToDebtAmount` where `bankPositionDebtFromChain`) are read from the Bank at every Borrow, Repay and SettleBadDebt, because interest accrues with no event and `Repay.repayAmount` includes it. Between events they are stale by the accrued interest. arbitrum-one keeps the event arithmetic for positions until its Bank is upgraded
   - `BankHeldPosition` is the registry of positions the Bank holds now (added on `EnableCollateral`, removed on `DisableCollateral` and liquidations), listed in `KittycornPositionManager.bankHeldPositions`. `bankCollateralUSD` on `KittycornPositionManager` and `KittycornDayData` is the sum of their `getPositionValue` (USD, 1e8 divided out): the LP principal value of the positions the Bank holds, excluding their margin and uncollected fees. It costs one `eth_call` per held position at every `handleKittycornDailySnapshot` poll, and one on each `EnableCollateral` and on each `IncreasePositionLiquidity` / `DecreasePositionLiquidity` of a held position. A full `decreasePositionLiquidity` emits `DisableCollateral` before `DecreasePositionLiquidity`, so the decrease finds no entry and makes no call. A reverted call keeps the previous value. It is not `totalCollateralUSD`, which is the summed TVL of collateral-enabled pools

4. **Strategy vaults** (`KittycornVault` and `KittycornStrategy`, two templates)

   - Nothing on chain announces a strategy vault, so the list is config: `strategyVaults` in `src/utils/chains.ts`, as `[vault, strategy account]` pairs (empty on arbitrum-one). `handleStrategyVaultInit`, the `once` block handler of the `KittycornStrategyInit` data source (the Bank's address with its own `startBlock` in `networks.json`), creates one `KittycornVault` and one `KittycornStrategy` template per pair at that start block. It must be before the first vault's creation block, so no event is missed; `verify-base-sepolia-config.mjs` checks that. A changed list needs a deployment that indexes that block again: a full re-index, or a graft from a block before it. Templates keep the manifest valid for `--network arbitrum-one`, which has no vaults
   - `StrategyVault` is created the first time the vault contract answers (`symbol()` reverts on an address without code), by its first event or by the hourly poll. Its fields then start at the values of a freshly deployed vault
   - `StrategyVault.totalAssets` / `totalSupply` / `sharePrice` follow the vault's own events. `FeeAccrued` reports the vault before the supply change of its own transaction (before a deposit's mint, before a funded redemption's burn), so the `Deposit` or `RedeemFunded` that follows adds or removes its assets, and the share token's mint and burn `Transfer`s move the supply. An empty vault has no share price: `sharePrice` is 1 and no hour row is written
   - `StrategyVaultAccount` is per vault and wallet. Requested shares move by `Transfer` into the vault's own address (its redemption escrow), which is never an account or a holder; a request and its claim belong to the controller, not to the share owner
   - `handleStrategyVaultHourlySnapshot` (polling block handler on the KittycornBank data source, every 18000 blocks, one hour at Base Sepolia's 0.2-second blocks) writes `StrategyVaultHourData` for each vault with shares: six `eth_call`s (`totalAssets`, `totalSupply`, the strategy's `getBalance` and `getLpBalance`, the Bank's `getOraclePrice` for the asset and the market token). `totalAssets()` reverts when a price is older than the Bank accepts; the row then has `navAvailable` false and keeps the last good values. `FeeAccrued`, `Deposit` and `RedeemFunded` refresh the totals of the hour's row without any call
   - `StrategyActivity` is one immutable row per event. The Bank's `Borrow`, `Repay`, `DepositMargin`, `WithdrawMargin`, `CollectPositionFees` and `Liquidate` become rows when their positionId belongs to a strategy account, through `StrategyBankPosition` (written on the strategy's `LiquidityChanged` increase). A keeper rebalance is therefore several rows sharing `txHash`
   - `StrategyAccount` and `StrategyBankPosition` are internal lookups, not meant for API queries
   - `DepositMargin`, `WithdrawMargin` and `CollectPositionFees` are handled for every Bank position: `LiquidityPosition.marginToken` / `marginShare` (Tokenize shares, exact) and `collectedFees0` / `collectedFees1` (underlying units, summed)
   - Every data source and template that can read a vault lists the same ABIs (`KittycornVault`, `KittycornStrategy`, `KittycornBank`, `ERC20`): graph-node resolves an `eth_call` against the ABIs of the data source whose handler runs

### Changing the base-sepolia Bank (new proxy)

The Bank address lives in two files because the manifest and the mappings are built separately:

- `networks.json` → `base-sepolia.KittycornBank` (`address` = the **proxy**, `startBlock` = proxy creation block)
- `src/utils/chains.ts` → `BASE_SEPOLIA_KITTYCORN_BANK_ADDRESS`

Both hold the Bank proxy `0x9624C5BEfd2F649805E279b152e21985590c1A47` (startBlock 68942889); history of the previous Banks is intentionally not indexed.

When the Bank is redeployed, update each of these. `node scripts/verify-base-sepolia-config.mjs` checks the ones marked (checked); The script is read-only. `--config-only` skips the Blockscout lookup, which the ones marked (live) need.

- `networks.json` `KittycornBank` and `src/utils/chains.ts` `BASE_SEPOLIA_KITTYCORN_BANK_ADDRESS` agree (checked), and the `KittycornBank` `startBlock` is the proxy creation block (checked, live).
- `networks.json` `PositionManager` matches `kittycornPositionManagerAddress` in `chains.ts` (checked), and its `startBlock` is the creation block (checked, live).
- The base-sepolia Migrator in `chains.ts` (not checked).
- The pool id in `stablecoinWrappedNativePoolId` and the token order in `stablecoinIsToken0` in `chains.ts` (checked, live: the pool must have an `Initialize` on the PoolManager with a configured stablecoin and the wrapped native as currencies, in the order `stablecoinIsToken0` says). base-sepolia uses the Uniswap v4 Circle USDC/WETH 1% pool `0x025d03…9814`, whose testnet price is skewed (~$39.5k per ETH); that is the reference price on purpose.
- `tokenizes` in `chains.ts` (checked against the `SetConfigTokenize` events, live).
- `whitelistTokens` in `chains.ts` (checked only that every tToken in `tokenizes` is listed).
- `abis/KittycornBank.json`, refreshed as described in `abis/PROVENANCE.md` (not checked).
- `strategyVaults` in `chains.ts` (checked that the addresses are distinct; live: each vault's `strategy()` and `bank()` and each strategy account's `vault()` agree with the config). The vaults can be replaced without a new Bank; a new pair needs `KittycornStrategyInit`'s start block before its creation block, and a full re-index or a graft from a block before that start block. `abis/KittycornVault.json` and `abis/KittycornStrategy.json` must match the deployed revision (not checked): a vault built before kittycorn-contracts `3b35e48` emits a three-value `FeeAccrued` with another topic and is indexed without totals.
- `subgraph.yaml` is shared by both networks and subscribes to both `LiquidatePosition` (arbitrum-one's Bank) and `Liquidate` (base-sepolia's Bank); keep both until arbitrum-one is redeployed. It also subscribes to `SettleBadDebt`, which only the new Bank emits (not checked).

### Deploying to base-sepolia and checking the result

1. Before: `node scripts/verify-base-sepolia-config.mjs` (the config against the chain), `yarn build`, `yarn lint`, `yarn test:no-tty`.
2. Deploy: `VERSION_LABEL=<label> yarn deploy:ormi:base-sepolia`. `graph deploy --network` rewrites `subgraph.yaml` for base-sepolia; restore it with `git checkout -- subgraph.yaml`. Every new version indexes again from the PoolManager's start block, so wait until it has synced.
   - Grafted instead: `VERSION_LABEL=<label> GRAFT_BASE=<deployment id of the base> GRAFT_BLOCK=<block> yarn deploy:ormi:base-sepolia:graft`. `scripts/graft-manifest.mjs` writes `subgraph.graft.yaml` (ignored; `subgraph.yaml` stays graft-free because arbitrum-one shares it), and the new version copies the base's data up to `GRAFT_BLOCK` and indexes from the next block, which skips the 50 million PoolManager blocks before the Bank.
     - Only what happens after `GRAFT_BLOCK` is indexed by the new code; the base's data before it is taken as it is. So the base has to be a build whose handlers for that data are the ones wanted (v0.0.6, `QmQqw4XBNoJgSUQHGBpvq58KBqVNaMPRNDpoy93KXvjWgu`, is the build of `552f367`, before any strategy code), and a change that must recompute earlier data needs the full re-index.
     - `GRAFT_BLOCK` must be before `KittycornStrategyInit`'s start block, or the vault templates are never created; the script refuses otherwise. 69073000 is before the three vaults of 8 Dec 2026 (created at 69073504 to 69073519).
     - The schema may differ from the base's only by added entity types, added nullable fields, fields made nullable, removed fields and added enum values.
     - The base has to stay deployed on Ormi for as long as new versions are grafted onto it.
3. After, once the new version has synced: `node scripts/verify-strategy-index.mjs <graphql url of the deployment>`. It is read-only. For every vault in `strategyVaults` it reads the index as of its own head block and compares it with the chain at that block:
   - the vault's static fields, and its event-tracked values against `totalSupply()`, `pendingRedeemShare()`, `reservedAsset()`, `highWaterMark()`, the cumulative fee shares, and the strategy's `positionId()`, `tokenId()` and `executionLossRatio()`
   - every account row against `balanceOf` and `redemption()`
   - every activity row against the vault's, the strategy account's and the Bank's logs (type, account, tokens, amounts), and each rebalance row's `exposureAfter` against `getBalance()` at its block
   - the margin of the vault's Bank position (`LiquidityPosition.marginShare` / `marginToken`) against `getKittycornPosition()`
   - the newest hour row against `totalAssets()`, `totalSupply()`, `getBalance()`, `getLpBalance()` and the Bank's oracle prices at the block that wrote it (older hour rows are not compared)
   - If the deployment's query endpoint needs Ormi's query key, pass it in the environment: `ORMI_SUBGRAPH_API_KEY=<key> node scripts/verify-strategy-index.mjs <graphql url>` (the same variable kittycorn-api reads; it is sent only to an `ormilabs.com` host).
   - It prints `ok` / `FAIL` lines and a summary, and exits 1 on a mismatch. It refuses (exit 2) when the subgraph reports indexing errors or is more than 3000 blocks (10 minutes) behind the chain head; `--max-lag=<blocks>` changes that (a local graph-node on the public endpoint trails the chain by several minutes). A request that fails for good also ends it with exit 2.
   - The logs come from Blockscout's v2 API, 50 per request: the Bank's, each vault's and each strategy account's. When Blockscout answers 429 the script waits for the reset time it names; `--skip-logs` leaves the log comparison out and checks the rest in about a minute.

### Key Mappings

- **Event Handlers**: Located in `src/mappings/`, each file handles specific contract events
- **Utilities**: `src/utils/` contains pricing logic, token helpers, and chain-specific configurations
- **Chain Configuration**: `src/utils/chains.ts` defines network-specific settings (addresses, tokens, etc.)

### Data Flow

1. Events from contracts trigger mapping handlers
2. Handlers create/update entities defined in `schema.graphql`
3. Price calculations use wrapped native token pools (e.g., WETH/USDC)
4. Tokenized assets (tTokens) are priced at their underlying times the vault share rate, read by `eth_call` as `convertToAssets(10^(decimals + 12))` divided by the same probe, because `convertToAssets` rounds down and one share of a 6-decimal vault resolves the rate only to 1e-6 (`getTokenizeRate` in `src/utils/pricing.ts`). When the ETH price pool holds tTokens, its price is corrected by both rates before it becomes `ethPriceUSD`; base-sepolia's Circle USDC/WETH price pool has none. `tokenizeRateFromVault` is false on arbitrum-one, whose older tTokens are not ERC-4626, so they stay 1:1 with no call
5. `KittycornPositionManager.totalValueLockedETH/USD` and `totalCollateralETH/USD` are summed over `kittycornPools` (every pool flagged `isKittycornLiquidity` or configured with `SetConfigCollateral`), not kept as running sums. A pool's stored TVL is priced at its own last event, so on every swap in `stablecoinWrappedNativePoolId` (ethPriceUSD moves) and at every `handleKittycornDailySnapshot` poll, `revalueKittycornPools` (`src/utils/kittycornTotals.ts`) reprices every token of those pools, rewrites each pool's TVL and the token's `totalValueLockedUSD`, keeps `PoolManager.totalValueLockedETH` in step, and re-sums the totals. Before that, on the same swaps and on the reference pool's `Initialize`, `refreshTokenizeDerivedETH` reprices every configured tToken, in a Kittycorn pool or not, next to `refreshStablecoinDerivedETH`. That costs one `convertToAssets` `eth_call` per tToken outside the price pool (base-sepolia: all three tTokens on a price-pool swap, its Initialize, and each poll); none on arbitrum-one. Pools outside `kittycornPools` still keep their TVL from their own last event, so their share of `PoolManager.totalValueLockedUSD` moves with ethPriceUSD

### Supported Networks

Only `arbitrum-one` and `base-sepolia` are configured (`src/utils/chains.ts` throws `Unsupported Network` for anything else).

### Adding New Chains

1. Add network configuration in `src/utils/chains.ts`
2. Create entry in `networks.json` with factory address
3. Update deployment scripts in `package.json`
4. Deploy using yarn commands above

### Testing

Tests use matchstick-as framework and require Docker. Test files are in `tests/` directory mirroring the source structure.

## Commit Message Guidelines

When creating git commits, use concise, descriptive messages without the following signatures:

```
🤖 Generated with [Claude Code](https://claude.ai/code)

Co-Authored-By: Claude <noreply@anthropic.com>
```

Use standard conventional commit format instead:

```
feat: add new feature
fix: resolve bug issue
chore: update dependencies
refactor: improve code structure
```

# Summary instructions

When you are using compact, please focus on test output and code changes
