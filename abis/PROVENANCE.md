# ABI provenance

`PositionManager.json`, `KittycornMigrator.json` and `Tokenize.json` come from `Crown-Labs/kittycorn-contracts` branch `refactor/names-bank` at `52bd611`, which carries the renames of the Bank, its libraries and its events and of the periphery contracts. `KittycornBank.json` comes from branch `fix/posm-transfer-lock` at `3b9f89f` (PRs #165 to #167), which has those renames; its section says how. `KittycornVault.json`, `KittycornStrategy.json` and `KittycornTrend.json` come from the revisions that carry the renames of the strategy area, `67c4d55` (branch `refactor/strategy-names`, PR #168) and `883979e`; their sections say how. Every chain is redeployed from that code and indexed from new start blocks, so the manifest and the mappings know only its names, apart from the legacy `LiquidatePosition` event described below.

The three files of `52bd611` are the `abi` arrays of its Foundry build output (solc `0.8.26+commit.8a97fa7a`, as the artifacts' metadata records). They were not built for this repository: they were taken from the build of the kittycorn-contracts checkout at `52bd611` and compared with its `out/` directory on 2026-12-31 (identical).

## KittycornBank.json

- Source: `Crown-Labs/kittycorn-contracts` branch `fix/posm-transfer-lock` at `3b9f89f` (PRs #165 to #167). The file is the `abi` array of `out/KittycornBank.sol/KittycornBank.json` in the kittycorn-contracts checkout on that branch, read on 2027-01-01 (solc `0.8.26+commit.8a97fa7a`, as the artifact's metadata records), plus the one event below. It was not built for this repository.
- `KittycornBank.json` is the implementation ABI (168 entries) plus the one event below (169 entries). The Bank runs behind a `TransparentUpgradeableProxy` and the proxy emits these events, so the manifest must use the **proxy** address.
- **One event is appended by hand.** The legacy `LiquidatePosition` event (copied unchanged from the previous `KittycornBank.json`) is in the file although `3b9f89f` does not have it. The old arbitrum-one Bank emitted it; `subgraph.yaml` still subscribes to it for `handleLiquidatePosition`, next to `Liquidate`, and `graph build` rejects a signature the ABI does not have. No Bank deployed from `3b9f89f` emits it. It can go together with that handler, its test and the arbitrum-one config in `src/utils/chains.ts`.
- Command, from the build output of kittycorn-contracts at `3b9f89f`:

  ```bash
  jq '.abi' out/KittycornBank.sol/KittycornBank.json > KittycornBank.new.json
  # legacy-liquidate-position.json: the single LiquidatePosition event object from the previous abis/KittycornBank.json, wrapped in an array
  jq -s '.[0] + .[1]' KittycornBank.new.json legacy-liquidate-position.json > abis/KittycornBank.json
  ```

- Against the previous file: the view `getSwapMinAmountOut(address,address,uint256,uint256)` and the error `InvalidSlippage()` are gone, and nothing else differs. No mapping and no script called the view, so the manifest and the mappings did not change.
- The previous file corresponded to `main` at `a67f0ff`. It was taken from branch `refactor/names-bank` at `52bd611` and not rebuilt: `a67f0ff` (PR #160) names the fifth field of the struct that `getKittycornPosition` returns `borrowShare` again, the name it had before the renames of `52bd611`, and that one name was changed in the file by hand. It was compared on 2026-12-31 with the ABI built from `a67f0ff`: identical apart from the hand-appended `LiquidatePosition`.
- Changes of `52bd611` against the file before it (from `83888e7`) that matter to the manifest and the mappings:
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

- That file was compared on 2026-12-08 with the ABI built from `db901d0` (the head of PR #72, which the vault and strategy files of that time came from): identical apart from the hand-appended `LiquidatePosition`, so it was left unchanged.

- It was compared on 2026-12-17 with the ABIs built from `cf6594c` (`main`), the revision of the base-sepolia deployment of that day. Every event and function in the Bank, vault, strategy and trend files was unchanged there, apart from the hand-appended `LiquidatePosition` and the return value `cancelRedeem` gained. The contract behind `KittycornTrend.json` has been named `KittycornTrendOracle` since then. The files were left unchanged.

## PositionManager.json

- This is the Kittycorn position manager (`KittycornPositionManager`), not Uniswap's: the file it replaces already carried `bank()` and the `InvalidKittycornBankAddress` error. The revision of that earlier file was not recorded here.
- Source: `Crown-Labs/kittycorn-contracts` branch `refactor/names-bank` at `52bd611`, the build output the previous `KittycornBank.json` was taken from. The file is the unmodified `KittycornPositionManager` ABI (85 entries):

  ```bash
  jq '.abi' out/KittycornPositionManager.sol/KittycornPositionManager.json > abis/PositionManager.json
  ```

- Events the manifest subscribes to, unchanged: `Subscription(uint256 indexed tokenId, address indexed subscriber)`, `Unsubscription(uint256 indexed tokenId, address indexed subscriber)` and `Transfer(address indexed from, address indexed to, uint256 indexed id)`. No mapping calls the contract.
- Against the previous file: the error `InvalidKittycornBankAddress` is gone; the errors `InvalidAddress`, `AmountOverflow`, `InvalidTokenizeFunding` and `SafeERC20FailedOperation`, the action constants `MINT_POSITION_UL`, `INCREASE_LIQUIDITY_UL`, `DECREASE_LIQUIDITY_UL`, `BURN_POSITION_UL` and `TAKE_IN_KIND`, and the event `ModifyPosition` (not subscribed) are new.

## KittycornMigrator.json

- Source: `Crown-Labs/kittycorn-contracts` branch `refactor/names-bank` at `52bd611`, the build output the previous `KittycornBank.json` was taken from. The file is the unmodified `KittycornMigrator` ABI (16 entries):

  ```bash
  jq '.abi' out/KittycornMigrator.sol/KittycornMigrator.json > abis/KittycornMigrator.json
  ```

- No data source lists this ABI, so `graph codegen` writes no binding for it and no mapping calls the contract: a migration is recognised by the transaction's `to` address (`kittycornMigratorAddress` in `src/utils/chains.ts`). The file is the reference of the deployed contract.
- Against the previous file: `kittycornPositionManager()`, `uniswapPositionManagerV3()` and `uniswapPositionManagerV4()` are now `positionManager()`, `sourcePositionManagerV3()` and `sourcePositionManagerV4()`, the three `migrate` functions take other structs, and five errors are new.

## KittycornVault.json and KittycornStrategy.json

- Source: `Crown-Labs/kittycorn-contracts`. `KittycornStrategy.json` comes from branch `refactor/strategy-names` at `67c4d55` (PR #168), which carries the renames of the strategy area, and `KittycornVault.json` from `883979e`. In these ABIs `883979e` differs from `67c4d55` only in the vaults' constructors (a vault takes the address of its strategy where it took the strategy's settings); the four strategy ABIs are byte for byte the same at both.
- The ABIs were handed over on 2026-12-31 (`67c4d55`) and 2027-01-01 (`883979e`) as one `abi` array per deployable contract of each revision's build: the vaults `DowntrendHedgeVault`, `TrendFollowingLongVault`, `HoldVault` and `SingleCollateralHedgeVault`, and their strategies `DowntrendHedgeStrategy`, `TrendFollowingLongStrategy`, `HoldStrategy` and `SingleCollateralHedgeStrategy`. They were not built for this repository, and no ABI of a base contract came with them.
- Each file holds the entries the four contracts have in common, identical in all four, in the order of the first. No constructor is among them, so the vault file is the same from either revision:

  ```bash
  jq -s '.[0] - (.[0] - .[1]) - (.[0] - .[2]) - (.[0] - .[3])' \
    DowntrendHedgeVault.json TrendFollowingLongVault.json HoldVault.json SingleCollateralHedgeVault.json \
    > abis/KittycornVault.json
  jq -s '.[0] - (.[0] - .[1]) - (.[0] - .[2]) - (.[0] - .[3])' \
    DowntrendHedgeStrategy.json TrendFollowingLongStrategy.json HoldStrategy.json SingleCollateralHedgeStrategy.json \
    > abis/KittycornStrategy.json
  ```

- `KittycornVault.json` (125 entries: 83 functions, 19 events, 23 errors) serves the four vaults, because every event of each is in it. What one vault has alone is left out: its constructor, HoldVault's four views (`accountReference`, `marketToken`, `pendingReference`, `referenceMarket`) and SingleCollateralHedgeVault's `minLiquidity()`.
- `KittycornStrategy.json` (46 entries: 29 functions, 7 events, 10 errors) serves the four strategies in the same way. Left out: the constructors, `trend()` (every strategy but Hold), `exposureBps()` (TrendFollowingLong), `PRICE_WINDOW()`, `releaseMargin(uint256)`, `twapSqrtPriceX96()` and the error `MarginRequired` (SingleCollateralHedge), and the error `OutstandingDebt` (Hold).
- Events the manifest subscribes to. Vault: `Transfer`, `Deposit`, `Withdraw`, `RedeemRequest`, `CancelRedeem`, `FundRedeem`, `FundStrategy`, `AccrueFees`, `RealizePerformanceFee`, `SetPaused`. Strategy: `AddLiquidity`, `RemoveLiquidity`, `Rebalance`, `ReturnCash`, `SwapCash`, `ChargeExecutionLoss`, `ResetExecutionLoss`.
- Not subscribed: `Approval`, `OperatorSet`, `RestrictRedeemRequests`, `SetFeeRecipient`, `SetKeeper`, `SetSwapper`, `SetFullSwapSlippageBps` and the ownership events.
- Changes against the previous files that matter to the manifest and the mappings. Those were the base contracts `KittycornVault` and `KittycornStrategy` built from branch `feat/ktc-bonds` at `db901d0` (99 and 43 entries), with `PerformanceFeeRealized` of PR #128 added to the vault file:
  - Renamed events the manifest subscribes to. Same types and order, new topics:
    - Vault: `RedeemCanceled` is now `CancelRedeem(address indexed controller, address indexed receiver, uint256 share)`, `RedeemFunded` is now `FundRedeem(address indexed controller, uint256 share, uint256 amount)` (param `asset` → `amount`), `StrategyFunded` is now `FundStrategy(uint256 amount)`, `PerformanceFeeRealized` is now `RealizePerformanceFee(address indexed controller, address indexed recipient, uint256 amount)` (param `assets` → `amount`) and `Paused` is now `SetPaused(bool paused)`.
    - Strategy: `Rebalanced` is now `Rebalance(bool isIncrease, uint256 amount, int256 previousExposure)` (param `increase` → `isIncrease`), `CashReturned` is now `ReturnCash(uint256 amount)`, `CashSwapped` is now `SwapCash(address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut)`, `ExecutionLossCharged` is now `ChargeExecutionLoss(uint256 amount, uint256 lossRatio)` and `ExecutionLossReset` is now `ResetExecutionLoss(uint256 previousLossRatio)`.
  - `FeeAccrued(uint256 managementShare, uint256 performanceShare, uint256 highWaterMark, uint256 totalAssets, uint256 totalSupply)` is now `AccrueFees(uint256 managementShare, uint256 totalAssets, uint256 totalSupply)`. `performanceShare` was always zero and `highWaterMark` never moved while the vault had shares. The contract dropped both, with the views `highWaterMark()`, `cumulativePerformanceFeeShare()` and `feeShareOf(address)`: `managementFeeShareOf(address)` replaces the last, and `pendingFee()` returns the management shares alone. `StrategyVault.highWaterMark` and `cumulativePerformanceFeeShare` left the schema with them. `cumulativeManagementFeeShare()` and `cumulativePerformanceFeeAssets()` stay.
  - `LiquidityChanged(uint256 indexed positionId, uint256 indexed tokenId, bool increase, uint256 liquidity)` is now two events without the flag, `AddLiquidity(uint256 indexed positionId, uint256 indexed tokenId, uint256 liquidity)` and `RemoveLiquidity` with the same params. Each has its own handler.
  - Unchanged: `Transfer`, `Deposit`, `Withdraw`, `RedeemRequest`, and the views the mappings call (the vault's `symbol`, `name`, `decimals`, `asset`, `strategy`, `totalAssets` and `totalSupply`; the strategy's `config`, `getBalance` and `getLpBalance`).
  - Renamed and not subscribed: `FeeRecipientSet` is now `SetFeeRecipient` and `RedeemRequestsRestricted` is now `RestrictRedeemRequests`. The strategy's `KeeperSet(address indexed keeper)` is gone; the vault has `SetKeeper(address indexed keeper, bool isAllowed)`, `SetSwapper(address indexed swapper)` and `SetFullSwapSlippageBps(uint16 fullSwapSlippageBps)`.
  - A vault or strategy deployed from an earlier revision emits the old names under other topics. Of its events this manifest matches only `Transfer`, `Deposit`, `Withdraw` and `RedeemRequest`.
- `RealizePerformanceFee.amount` and the net amount in `FundRedeem` together are the gross settlement of a redemption. The indexed `reservedAsset` field counts user redemption claims only.

## KittycornTrend.json

- Source: `Crown-Labs/kittycorn-contracts` branch `refactor/strategy-names` at `67c4d55` (PR #168), handed over with the vault and strategy ABIs above and byte for byte the same at `883979e`. The contract is `KittycornTrendOracle`; the file, the data source and the `networks.json` key keep the name `KittycornTrend`.
- The file is the unmodified ABI of that contract (29 entries): `jq '.' KittycornTrendOracle.json > abis/KittycornTrend.json`.
- Events the manifest subscribes to: `Seed(address indexed token, uint256 day, uint256 fast, uint256 slow)`, `Update(address indexed token, uint256 day, uint256 price, uint256 fast, uint256 slow)` and `Fill(address indexed token, uint256 day, uint256 fast, uint256 slow)`. The ownership events are not subscribed.
- Changes against the previous file, the contract `KittycornTrend` built from branch `feat/ktc-bonds` at `4f92c6c` (25 entries; the revision deployed to base-sepolia on 9 Dec 2026, whose seed transaction `tests/handlers/trendSeedInput.ts` holds):
  - `TrendSeeded` is now `Seed` and `TrendUpdated` is now `Update`. Same types and order, new topics.
  - New: the owner-only `fill(address,uint256[])` with its event `Fill(address indexed token, uint256 day, uint256 fast, uint256 slow)` (`TrendFilled` before the renames), `MAX_FILL_DAYS()` and the error `TrendStale`. The error `InvalidBank` is now `InvalidAddress`.
  - Unchanged: `seed(address,uint256[],uint256)` and every other function.
- `update` takes in the days that have ended since the stored one, each at the oracle price of the call, and emits one `Update` whose `day` is the last of them. `MAX_FILL_DAYS()` is 3, and `src/mappings/trend.ts` holds the same number: over more days `update` reverts with `TrendStale` until the owner's `fill` has moved the averages over the skipped days. `fill` takes one close per day after the stored one, oldest first, steps both averages once per close as `update` does per day, and emits one `Fill` whose `day` is the last of them.
- `Seed` and `Fill` do not carry the closes. `src/mappings/trend.ts` reads them from the input of the transaction, which works while `seed(address,uint256[],uint256)` (selector `0xe52b284b`) and `fill(address,uint256[])` (selector `0x567bad0f`) are called directly by an account, as the deploy script calls `seed`. A seed sent through another contract (a multisig or a timelock, say) leaves the token without a daily history before the seed day, and a fill sent that way leaves its days without rows. `Trend` follows the event in both cases.
- The rows of a fill are written only when its closes are as many as the days since the stored one, because a `TrendDayData` is written once. The last row has the event's own averages, and an error is logged when the closes do not end on them.

## Tokenize.json

- Source: `Crown-Labs/kittycorn-contracts` branch `refactor/names-bank` at `52bd611`, the build output the previous `KittycornBank.json` was taken from.
- The file is the unmodified `Tokenize` ABI (76 entries). The subgraph uses it only for the `convertToAssets` view, to price a tToken share at the underlying times the vault rate. The earlier `abis/Tokenize.json` was removed with the Earn indexing, and no Tokenize events are indexed.
- Command, from the build output of kittycorn-contracts at `52bd611`:

  ```bash
  jq '.abi' out/Tokenize.sol/Tokenize.json > abis/Tokenize.json
  ```

- Against the previous file (from `83888e7`) only errors changed: `InvalidDepositAmount` is gone; `RoundingLossTooHigh`, `InvalidAmount` and `InsufficientBalance` are new. `convertToAssets(uint256)` and every other function and event are unchanged.
- arbitrum-one runs an older Tokenize without `convertToAssets`; see the `tokenizeRateFromVault` comment in `src/utils/chains.ts`.

Refresh a file whenever its contract's source changes, then rerun `yarn codegen` so renamed params fail to compile instead of decoding silently.
