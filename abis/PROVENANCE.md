# ABI provenance

`KittycornBank.json`, `PositionManager.json`, `KittycornMigrator.json` and `Tokenize.json` come from `Crown-Labs/kittycorn-contracts` branch `refactor/names-bank` at `52bd611`, which carries the renames of the Bank, its libraries and its events and of the periphery contracts. `KittycornBank.json` has since followed `main` at `a67f0ff` in one name and corresponds to that revision; its section says how. Every chain is redeployed from that code and indexed from new start blocks, so the manifest and the mappings know only its names, apart from the legacy `LiquidatePosition` event described below.

The four files are the `abi` arrays of the Foundry build output of `52bd611` (solc `0.8.26+commit.8a97fa7a`, as the artifacts' metadata records), `KittycornBank.json` apart from that one name. They were not built for this repository: they were taken from the build of the kittycorn-contracts checkout at `52bd611` and compared with its `out/` directory on 2026-12-31 (identical, before that name changed). The vault, strategy and trend files were not refreshed; their sections say how they compare with `52bd611`.

## KittycornBank.json

- Source: `Crown-Labs/kittycorn-contracts` `main` at `a67f0ff`. The file was taken from branch `refactor/names-bank` at `52bd611` and was not rebuilt: `a67f0ff` (PR #160) names the fifth field of the struct that `getKittycornPosition` returns `borrowShare` again, the name it had before the renames of `52bd611`, and that one name was changed in the file by hand. The file was then compared on 2026-12-31 with the ABI built from `a67f0ff`: identical apart from the hand-appended `LiquidatePosition`.
- `KittycornBank.json` is the implementation ABI (170 entries) plus the one event below (171 entries). The Bank runs behind a `TransparentUpgradeableProxy` and the proxy emits these events, so the manifest must use the **proxy** address.
- **One event is appended by hand.** The legacy `LiquidatePosition` event (copied unchanged from the previous `KittycornBank.json`) is in the file although `a67f0ff` does not have it. The old arbitrum-one Bank emitted it; `subgraph.yaml` still subscribes to it for `handleLiquidatePosition`, next to `Liquidate`, and `graph build` rejects a signature the ABI does not have. No Bank deployed from `a67f0ff` emits it. It can go together with that handler, its test and the arbitrum-one config in `src/utils/chains.ts`.
- Command, from the build output of kittycorn-contracts at `a67f0ff`. The file was first written this way at `52bd611`; on 2026-12-31 the last line, run on the ABI built from `a67f0ff`, gave the present file byte for byte:

  ```bash
  jq '.abi' out/KittycornBank.sol/KittycornBank.json > KittycornBank.new.json
  # legacy-liquidate-position.json: the single LiquidatePosition event object from the previous abis/KittycornBank.json, wrapped in an array
  jq -s '.[0] + .[1]' KittycornBank.new.json legacy-liquidate-position.json > abis/KittycornBank.json
  ```

- Changes against the previous `KittycornBank.json` (from `83888e7`) that matter to the manifest and the mappings:
  - Renamed events the manifest subscribes to. Same types and order, new topics:
    - `SetConfigBorrowToken` is now `SetBorrowToken(address indexed ulToken, bool allowed, uint256 debtFeeBps)`, params `allowBorrow` → `allowed` and `borrowFee` → `debtFeeBps`.
    - `SetConfigCollateral` is now `SetCollateralPool(bytes32 indexed poolId, bool allowed, uint256 maxLTV, uint256 liquidationThreshold, uint256 liquidationDiscount)`, param `allowCollateral` → `allowed`.
    - `DelistCollateral` is now `DelistCollateralPool(bytes32 indexed poolId)`.
  - Same topic, renamed params: `Borrow` (`borrowAmount` → `amount`), `Repay` (`repayAmount` → `amount`, `repayFee` → `fee`), `CollectPositionFees` (`amount0Collect` → `amount0`, `amount1Collect` → `amount1`).
  - Unchanged: `Liquidate`, `EnableCollateral`, `DisableCollateral`, `SettleBadDebt`, `IncreasePositionLiquidity`, `DecreasePositionLiquidity`, `DepositMargin`, `WithdrawMargin`, and the views the mappings call (`getKittycornPosition`, `getTotalDebtBalance`, `convertToDebtAmount`, `getPositionValue`, `getOraclePrice`).
  - `SetConfigTokenize` and `RemoveConfigTokenize` are now `AddTokenize` and `RemoveTokenize(address indexed tokenize, address indexed ulToken, address indexed ibToken)`: new topics, and `ulToken` moved from the third indexed value to the second. The manifest does not subscribe to them; `scripts/verify-base-sepolia-config.mjs` reads them.
  - Not subscribed and not handled: `RemoveBorrowToken` (was `RemoveConfigBorrowToken`) and the events added since `83888e7` (`SettleUnpricedToken`, `SetMinHealthFactor`, `SetOracleHook`, `SetSingleCollateralBorrower`).
  - The entity fields that share a name with an old param (`PoolAllowCollateral.allowCollateral`, `BorrowAsset.allowBorrow` and `borrowFee`, `LiquidityPosition.borrowAmount`) are this subgraph's schema and keep their names.

- Earlier refresh. The file was rebuilt on 2026-12-03 from branch `feat/ktc-bonds` at `83888e7` (head of PR #72), the revision deployed to base-sepolia that day. These notes of that refresh, against the file before it (from `a253264`), still explain the manifest and the mappings:
  - `LiquidatePosition` is now `Liquidate(uint256 indexed positionId, uint256 indexed tokenId, address indexed owner, address ulToken, uint256 liquidatePrice, uint256 positionValue, uint256 liquidateRepayAmount, uint256 discountValue, uint256 surplusAmount)`. Same types and order, new topic, params `repayToken` → `ulToken` and `liquidateFeeValue` → `discountValue`.
  - `SetConfigCollateral` (now `SetCollateralPool`): last param `liquidationFee` → `liquidationDiscount`. The entity field is still `PoolAllowCollateral.liquidationFee`.
  - `SettleBadDebt(uint256 indexed positionId, address indexed ulToken, uint256 principal, uint256 reserveUsed, uint256 holderLoss, uint256 feeWaived)` is subscribed. The owner-only `settleBadDebt` path retires the position's debt without a `Repay`, so `BorrowAsset.totalBorrowAmount` would otherwise never go down.
  - Once `SetLiquidationProtocolFee` is set on a pool, `Liquidate.liquidateRepayAmount` includes the protocol fee and `surplusAmount` is net of it. The fee itself (`PayLiquidationProtocolFee`) and credited surpluses (`CreditSurplus`) are not indexed. No `SetLiquidationProtocolFee` had been emitted on the 2026-12-03 Bank.

- That file was compared on 2026-12-08 with the ABI built from `db901d0` (the head of PR #72 that the strategy vaults below come from): identical apart from the hand-appended `LiquidatePosition`, so it was left unchanged.

- It was compared on 2026-12-17 with the ABIs built from `cf6594c` (`main`), the revision of the base-sepolia deployment of that day. Every event and function in the Bank, vault, strategy and trend files was unchanged there, apart from the hand-appended `LiquidatePosition` and the return value `cancelRedeem` gained. The contract behind `KittycornTrend.json` has been named `KittycornTrendOracle` since then. The files were left unchanged.

## PositionManager.json

- This is the Kittycorn position manager (`KittycornPositionManager`), not Uniswap's: the file it replaces already carried `bank()` and the `InvalidKittycornBankAddress` error. The revision of that earlier file was not recorded here.
- Source: `Crown-Labs/kittycorn-contracts` branch `refactor/names-bank` at `52bd611`, the build output `KittycornBank.json` above was taken from. The file is the unmodified `KittycornPositionManager` ABI (85 entries):

  ```bash
  jq '.abi' out/KittycornPositionManager.sol/KittycornPositionManager.json > abis/PositionManager.json
  ```

- Events the manifest subscribes to, unchanged: `Subscription(uint256 indexed tokenId, address indexed subscriber)`, `Unsubscription(uint256 indexed tokenId, address indexed subscriber)` and `Transfer(address indexed from, address indexed to, uint256 indexed id)`. No mapping calls the contract.
- Against the previous file: the error `InvalidKittycornBankAddress` is gone; the errors `InvalidAddress`, `AmountOverflow`, `InvalidTokenizeFunding` and `SafeERC20FailedOperation`, the action constants `MINT_POSITION_UL`, `INCREASE_LIQUIDITY_UL`, `DECREASE_LIQUIDITY_UL`, `BURN_POSITION_UL` and `TAKE_IN_KIND`, and the event `ModifyPosition` (not subscribed) are new.

## KittycornMigrator.json

- Source: `Crown-Labs/kittycorn-contracts` branch `refactor/names-bank` at `52bd611`, the build output `KittycornBank.json` above was taken from. The file is the unmodified `KittycornMigrator` ABI (16 entries):

  ```bash
  jq '.abi' out/KittycornMigrator.sol/KittycornMigrator.json > abis/KittycornMigrator.json
  ```

- No data source lists this ABI, so `graph codegen` writes no binding for it and no mapping calls the contract: a migration is recognised by the transaction's `to` address (`kittycornMigratorAddress` in `src/utils/chains.ts`). The file is the reference of the deployed contract.
- Against the previous file: `kittycornPositionManager()`, `uniswapPositionManagerV3()` and `uniswapPositionManagerV4()` are now `positionManager()`, `sourcePositionManagerV3()` and `sourcePositionManagerV4()`, the three `migrate` functions take other structs, and five errors are new.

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
- Not refreshed with the Bank file. Compared on 2026-12-31 with the ABIs of the four vaults and the four strategies at kittycorn-contracts `52bd611` (`HoldVault`, `DowntrendHedgeVault`, `SingleCollateralHedgeVault`, `TrendFollowingLongVault` and their strategies): every event the manifest subscribes to, and every view the mappings call, has the same signature there. The strategies no longer have `KeeperSet(address indexed)`; the vaults have `KeeperSet(address indexed keeper, bool allowed)` and `SwapperSet(address indexed swapper)`. None of the three is subscribed.

## KittycornTrend.json

- Source: `Crown-Labs/kittycorn-contracts` branch `feat/ktc-bonds` at `4f92c6c` (head of PR #72; the contract is `src/strategy/KittycornTrend.sol` from PR #69 at `6aa0632`). Deployed to base-sepolia on 9 Dec 2026 at `0xA7E719435045da864666390526E035b26FC71a89` (created in block 69509120, WETH seeded in block 69509125), with the three strategy vaults that read it.
- The file is the unmodified ABI of that build (25 entries): `jq '.abi' out/KittycornTrend.sol/KittycornTrend.json > abis/KittycornTrend.json`.
- Events the manifest subscribes to: `TrendSeeded(address indexed token, uint256 day, uint256 fast, uint256 slow)` and `TrendUpdated(address indexed token, uint256 day, uint256 price, uint256 fast, uint256 slow)`. The ownership events are not subscribed.
- `TrendSeeded` does not carry the closes. `src/mappings/trend.ts` reads them from the input of the transaction, which works while `seed(address,uint256[],uint256)` (selector `0xe52b284b`) is called directly by an account, as the deploy script does. A seed sent through another contract leaves the token without a daily history before the seed day.
- Not refreshed with the Bank file. Compared on 2026-12-31 with `KittycornTrendOracle` at kittycorn-contracts `52bd611`: `TrendSeeded`, `TrendUpdated` and `seed` are unchanged. That revision adds the owner-only `fill(address,uint256[])`, which moves the averages over missed days and emits only `TrendFilled(address indexed token, uint256 day, uint256 fast, uint256 slow)`, together with `MAX_FILL_DAYS()` and the error `TrendStale`. This file does not have that event and no handler reads it, so days written by `fill` are not indexed.

## Tokenize.json

- Source: `Crown-Labs/kittycorn-contracts` branch `refactor/names-bank` at `52bd611`, the build output `KittycornBank.json` above was taken from.
- The file is the unmodified `Tokenize` ABI (76 entries). The subgraph uses it only for the `convertToAssets` view, to price a tToken share at the underlying times the vault rate. The earlier `abis/Tokenize.json` was removed with the Earn indexing, and no Tokenize events are indexed.
- Command, from the build output of kittycorn-contracts at `52bd611`:

  ```bash
  jq '.abi' out/Tokenize.sol/Tokenize.json > abis/Tokenize.json
  ```

- Against the previous file (from `83888e7`) only errors changed: `InvalidDepositAmount` is gone; `RoundingLossTooHigh`, `InvalidAmount` and `InsufficientBalance` are new. `convertToAssets(uint256)` and every other function and event are unchanged.
- arbitrum-one runs an older Tokenize without `convertToAssets`; see the `tokenizeRateFromVault` comment in `src/utils/chains.ts`.

Refresh a file whenever its contract's source changes, then rerun `yarn codegen` so renamed params fail to compile instead of decoding silently.

The vault ABI also includes `PerformanceFeeRealized(address,address,uint256)` from kittycorn-contracts PR #128. Its assets and the net assets in `RedeemFunded` together represent the gross settlement. The indexed `reservedAsset` field counts user redemption claims only.
