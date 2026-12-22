# ABI provenance

## KittycornBank.json

- Source: `Crown-Labs/kittycorn-contracts` branch `feat/ktc-bonds` at `83888e7` (head of PR #72, stacked on #71 and #69, synced with `main`). This is the revision deployed to base-sepolia on 2026-12-03.
- Built with Foundry `forge 1.6.0-nightly` (commit `1962f8b`), solc `0.8.26+commit.8a97fa7a`, submodules at the commits pinned by that revision (`lib/openzeppelin-contracts` `cab19933`, `lib/aave-v3` `cff15de6`). `test/` and `script/` were removed before building because they import files that are not committed.
- `KittycornBank.json` is the implementation ABI (164 entries). The Bank runs behind a `TransparentUpgradeableProxy` and the proxy emits these events, so the manifest must use the **proxy** address.
- **One event is appended by hand.** The legacy `LiquidatePosition` event (copied unchanged from the previous `KittycornBank.json`) is in the file although `83888e7` no longer has it. arbitrum-one still runs the old Bank, which emits `LiquidatePosition`, and `subgraph.yaml` is shared by both networks, so the manifest subscribes to `LiquidatePosition` (arbitrum-one) and `Liquidate` (base-sepolia). Each network emits only one of them.
- Command, in a throwaway clone of kittycorn-contracts at `83888e7`:

  ```bash
  forge build src/core/KittycornBank.sol
  jq '.abi' out/KittycornBank.sol/KittycornBank.json > KittycornBank.new.json
  # legacy-liquidate-position.json: the single LiquidatePosition event object from the previous abis/KittycornBank.json, wrapped in an array
  jq -s '.[0] + .[1]' KittycornBank.new.json legacy-liquidate-position.json > abis/KittycornBank.json
  ```

- Event changes against the previous `KittycornBank.json` (from `a253264`) that matter to the manifest:
  - `LiquidatePosition` is now `Liquidate(uint256 indexed positionId, uint256 indexed tokenId, address indexed owner, address ulToken, uint256 liquidatePrice, uint256 positionValue, uint256 liquidateRepayAmount, uint256 discountValue, uint256 surplusAmount)`. Same types and order, new topic, params `repayToken` → `ulToken` and `liquidateFeeValue` → `discountValue`.
  - `SetConfigCollateral`: same topic, last param `liquidationFee` → `liquidationDiscount`.
  - unchanged: `SetConfigBorrowToken`, `EnableCollateral`, `DisableCollateral`, `Repay`, `Borrow`.
  - `SettleBadDebt(uint256 indexed positionId, address indexed ulToken, uint256 principal, uint256 reserveUsed, uint256 holderLoss, uint256 feeWaived)` is subscribed. The owner-only `settleBadDebt` path retires the position's debt without a `Repay`, so `BorrowAsset.totalBorrowAmount` would otherwise never go down.
  - Once `SetLiquidationProtocolFee` is set on a pool, `Liquidate.liquidateRepayAmount` includes the protocol fee and `surplusAmount` is net of it. The fee itself (`PayLiquidationProtocolFee`) and credited surpluses (`CreditSurplus`) are not indexed. No `SetLiquidationProtocolFee` has been emitted on the 2026-12-03 Bank, so the fee is 0 today.
  - other renamed or added events the manifest does not subscribe to are not handled.

- Compared on 2026-12-08 with the ABI built from `db901d0` (the head of PR #72 that the strategy vaults below come from): identical apart from the hand-appended `LiquidatePosition`, so the file is unchanged.

- Compared on 2026-12-17 with the ABIs built from `cf6594c` (`main`), the revision of the base-sepolia deployment of that day. Every event and function in the Bank, vault, strategy and trend files is unchanged there, apart from the hand-appended `LiquidatePosition` and the return value `cancelRedeem` gained. The contract behind `KittycornTrend.json` is now named `KittycornTrendOracle`. The files are unchanged.

## KittycornVault.json and KittycornStrategy.json

- Source: `Crown-Labs/kittycorn-contracts` branch `feat/ktc-bonds` at `db901d0` (head of PR #72, stacked on #71 and #69). The three base-sepolia strategy vaults deployed on 2026-12-08 (`strategyVaults` in `src/utils/chains.ts`) were deployed from this revision.
- Built with Foundry `forge 1.4.4-stable`, solc `0.8.26` (the repository's `via_ir` profile). The files are the `abi` arrays of that build's own output, unmodified:

  ```bash
  jq '.abi' out/KittycornVault.sol/KittycornVault.json > abis/KittycornVault.json
  jq '.abi' out/KittycornStrategy.sol/KittycornStrategy.json > abis/KittycornStrategy.json
  ```

- `KittycornVault.json` (99 entries) is the base vault. The Hold vault (`HoldVault`) adds four views (`accountReference`, `marketToken`, `pendingReference`, `referenceMarket`) and no event, so the one ABI serves the three vaults.
- `KittycornStrategy.json` (43 entries) is the base strategy account. The three policy contracts add their `rebalance` function (and `exposureBps`) and no event, so the one ABI serves the three strategies.
- Events the manifest subscribes to. Vault: `Transfer`, `Deposit`, `Withdraw`, `RedeemRequest`, `RedeemCanceled`, `RedeemFunded`, `StrategyFunded`, `FeeAccrued`, `Paused`. Strategy: `LiquidityChanged`, `Rebalanced`, `CashReturned`, `CashSwapped`, `ExecutionLossCharged`, `ExecutionLossReset`.
- `FeeAccrued(uint256 managementShare, uint256 performanceShare, uint256 highWaterMark, uint256 totalAssets, uint256 totalSupply)` has five values and `CashSwapped` exists only from `3b35e48` on. A vault built from an earlier revision emits a three-value `FeeAccrued` under another topic, which this manifest does not match.
- Not subscribed: `Approval`, `OperatorSet`, `RedeemRequestsRestricted`, `FeeRecipientSet`, the ownership events and the strategy's `KeeperSet`.

## KittycornTrend.json

- Source: `Crown-Labs/kittycorn-contracts` branch `feat/ktc-bonds` at `4f92c6c` (head of PR #72; the contract is `src/strategy/KittycornTrend.sol` from PR #69 at `6aa0632`). Deployed to base-sepolia on 9 Dec 2026 at `0xA7E719435045da864666390526E035b26FC71a89` (created in block 69509120, WETH seeded in block 69509125), with the three strategy vaults that read it.
- The file is the unmodified ABI of that build (25 entries): `jq '.abi' out/KittycornTrend.sol/KittycornTrend.json > abis/KittycornTrend.json`.
- Events the manifest subscribes to: `TrendSeeded(address indexed token, uint256 day, uint256 fast, uint256 slow)` and `TrendUpdated(address indexed token, uint256 day, uint256 price, uint256 fast, uint256 slow)`. The ownership events are not subscribed.
- `TrendSeeded` does not carry the closes. `src/mappings/trend.ts` reads them from the input of the transaction, which works while `seed(address,uint256[],uint256)` (selector `0xe52b284b`) is called directly by an account, as the deploy script does. A seed sent through another contract leaves the token without a daily history before the seed day.

## Tokenize.json

- Source: `Crown-Labs/kittycorn-contracts` at `83888e7`, the same revision and build as `KittycornBank.json` above (Foundry `forge 1.6.0-nightly` `1962f8b`, solc `0.8.26+commit.8a97fa7a`, `test/` and `script/` removed).
- The file is the unmodified `Tokenize` ABI (74 entries). The subgraph uses it only for the `convertToAssets` view, to price a tToken share at the underlying times the vault rate. The earlier `abis/Tokenize.json` was removed with the Earn indexing, and no Tokenize events are indexed.
- Command, in a throwaway clone of kittycorn-contracts at `83888e7`:

  ```bash
  forge build src/tokenize/Tokenize.sol
  jq '.abi' out/Tokenize.sol/Tokenize.json > abis/Tokenize.json
  ```

- arbitrum-one runs an older Tokenize without `convertToAssets`; see the `tokenizeRateFromVault` comment in `src/utils/chains.ts`.

Rebuild the file whenever the Bank source changes, then rerun `yarn codegen` so renamed params fail to compile instead of decoding silently.

The vault ABI also includes `PerformanceFeeRealized(address,address,uint256)` from kittycorn-contracts PR #128. Its assets and the net assets in `RedeemFunded` together represent the gross settlement. The indexed `reservedAsset` field counts user redemption claims only.
