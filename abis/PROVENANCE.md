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

## Tokenize.json

- Source: `Crown-Labs/kittycorn-contracts` at `83888e7`, the same revision and build as `KittycornBank.json` above (Foundry `forge 1.6.0-nightly` `1962f8b`, solc `0.8.26+commit.8a97fa7a`, `test/` and `script/` removed).
- The file is the unmodified `Tokenize` ABI (74 entries). The subgraph uses it only for the `convertToAssets` view, to price a tToken share at the underlying times the vault rate. The earlier `abis/Tokenize.json` was removed with the Earn indexing, and no Tokenize events are indexed.
- Command, in a throwaway clone of kittycorn-contracts at `83888e7`:

  ```bash
  forge build src/tokenize/Tokenize.sol
  jq '.abi' out/Tokenize.sol/Tokenize.json > abis/Tokenize.json
  ```

- arbitrum-one runs an older Tokenize that has no `convertToAssets` (the call reverts), so `SubgraphConfig.tokenizeRateFromVault` is false there and the subgraph never calls it.

Rebuild the file whenever the Bank source changes, then rerun `yarn codegen` so renamed params fail to compile instead of decoding silently.
