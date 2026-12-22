import { Address, BigInt, ethereum, log } from '@graphprotocol/graph-ts'

import { StrategyAccount, StrategyBankPosition, StrategyVault } from '../types/schema'
import {
  KittycornStrategy as KittycornStrategyTemplate,
  KittycornVault as KittycornVaultTemplate,
} from '../types/templates'
import {
  CashReturned,
  CashSwapped,
  ExecutionLossCharged,
  ExecutionLossReset,
  LiquidityChanged,
  Rebalanced,
} from '../types/templates/KittycornStrategy/KittycornStrategy'
import {
  Deposit,
  FeeAccrued,
  Paused,
  PerformanceFeeRealized,
  RedeemCanceled,
  RedeemFunded,
  RedeemRequest,
  StrategyFunded,
  Transfer as ShareTransfer,
  Withdraw,
} from '../types/templates/KittycornVault/KittycornVault'
import { getSubgraphConfig, SubgraphConfig } from '../utils/chains'
import { ONE_BI, ZERO_BI } from '../utils/constants'
import {
  isStrategyVaultHolder,
  loadOrCreateStrategyVault,
  loadStrategyVaultAccount,
  newStrategyActivity,
  refreshStrategyVaultHourData,
  saveStrategyVaultAccount,
  snapshotStrategyVault,
  strategyExposure,
  strategySharePrice,
  strategyVaultOfStrategy,
  subtractToZero,
} from '../utils/strategy'

export function handleStrategyVaultInit(_block: ethereum.Block): void {
  handleStrategyVaultInitHelper(getSubgraphConfig())
}

// Runs once, at the Bank's start block. Nothing on chain announces a strategy vault, so its two contracts are watched
// from here, before either is deployed: a template created later would silently miss every event before it.
export function handleStrategyVaultInitHelper(subgraphConfig: SubgraphConfig): void {
  const vaults = subgraphConfig.strategyVaults
  for (let i = 0; i < vaults.length; i++) {
    const vault = vaults[i][0]
    const strategy = vaults[i][1]
    const account = new StrategyAccount(strategy)
    account.vault = vault
    account.save()
    KittycornVaultTemplate.create(Address.fromString(vault))
    KittycornStrategyTemplate.create(Address.fromString(strategy))
  }
}

export function handleStrategyVaultHourlySnapshot(block: ethereum.Block): void {
  handleStrategyVaultHourlySnapshotHelper(block, getSubgraphConfig())
}

// Every poll writes the hour's StrategyVaultHourData of each vault that has shares (six eth_calls per vault). A vault
// that is not deployed yet answers nothing and gets no row at all; a deployed vault without shares gets its
// StrategyVault row and no hour rows, because an empty vault has no share price.
export function handleStrategyVaultHourlySnapshotHelper(block: ethereum.Block, subgraphConfig: SubgraphConfig): void {
  const vaults = subgraphConfig.strategyVaults
  for (let i = 0; i < vaults.length; i++) {
    const vault = loadOrCreateStrategyVault(Address.fromString(vaults[i][0]), subgraphConfig)
    if (vault === null || vault.totalSupply.isZero()) continue
    snapshotStrategyVault(vault, block, subgraphConfig)
  }
}

function vaultOfEvent(event: ethereum.Event, subgraphConfig: SubgraphConfig): StrategyVault | null {
  const vault = loadOrCreateStrategyVault(event.address, subgraphConfig)
  if (vault === null)
    log.warning('strategy vault {} emitted an event but did not answer', [event.address.toHexString()])
  return vault
}

function vaultOfStrategyEvent(event: ethereum.Event, subgraphConfig: SubgraphConfig): StrategyVault | null {
  const vault = strategyVaultOfStrategy(event.address, subgraphConfig)
  if (vault === null) log.warning('no strategy vault for strategy account {}', [event.address.toHexString()])
  return vault
}

// ───── vault share token ─────

// The ERC-20 Transfer of the share token. Mints and burns move StrategyVault.totalSupply. The vault's own address is
// its redemption escrow: requested shares move there and are burned from there, so it is never an account or a holder.
export function handleStrategyVaultTransfer(event: ShareTransfer): void {
  handleStrategyVaultTransferHelper(event, getSubgraphConfig())
}

export function handleStrategyVaultTransferHelper(event: ShareTransfer, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfEvent(event, subgraphConfig)
  if (vault === null) return
  const from = event.params.from
  const to = event.params.to
  const value = event.params.value

  if (from.equals(Address.zero())) {
    vault.totalSupply = vault.totalSupply.plus(value)
  } else if (!from.equals(event.address)) {
    const sender = loadStrategyVaultAccount(vault, from)
    const wasHolder = isStrategyVaultHolder(sender)
    sender.shares = subtractToZero(sender.shares, value)
    saveStrategyVaultAccount(vault, sender, wasHolder)
  }

  if (to.equals(Address.zero())) {
    vault.totalSupply = subtractToZero(vault.totalSupply, value)
  } else if (!to.equals(event.address)) {
    const receiver = loadStrategyVaultAccount(vault, to)
    const wasHolder = isStrategyVaultHolder(receiver)
    receiver.shares = receiver.shares.plus(value)
    saveStrategyVaultAccount(vault, receiver, wasHolder)
  }
  vault.save()
}

// ───── vault events ─────

// FeeAccrued is emitted before the supply change of its own transaction: before the mint of a deposit, before the
// burn of a funded redemption. Its totalAssets and totalSupply are the vault right after the fee shares were minted,
// which is one exact share-price point unless the vault is empty. The Deposit or RedeemFunded that follows moves the
// totals on.
export function handleStrategyVaultFeeAccrued(event: FeeAccrued): void {
  handleStrategyVaultFeeAccruedHelper(event, getSubgraphConfig())
}

export function handleStrategyVaultFeeAccruedHelper(event: FeeAccrued, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfEvent(event, subgraphConfig)
  if (vault === null) return
  vault.totalAssets = event.params.totalAssets
  vault.totalSupply = event.params.totalSupply
  vault.sharePrice = strategySharePrice(vault)
  vault.highWaterMark = event.params.highWaterMark
  vault.cumulativeManagementFeeShare = vault.cumulativeManagementFeeShare.plus(event.params.managementShare)
  vault.cumulativePerformanceFeeShare = vault.cumulativePerformanceFeeShare.plus(event.params.performanceShare)
  vault.save()
  refreshStrategyVaultHourData(vault, event.block, subgraphConfig)
}

// RedeemFunded reports the net amount. The fee leaves share backing in the same transaction.
export function handleStrategyVaultPerformanceFeeRealized(event: PerformanceFeeRealized): void {
  handleStrategyVaultPerformanceFeeRealizedHelper(event, getSubgraphConfig())
}

export function handleStrategyVaultPerformanceFeeRealizedHelper(
  event: PerformanceFeeRealized,
  config: SubgraphConfig,
): void {
  const vault = vaultOfEvent(event, config)
  if (vault === null) return
  vault.cumulativePerformanceFeeAssets = vault.cumulativePerformanceFeeAssets.plus(event.params.assets)
  vault.totalAssets = subtractToZero(vault.totalAssets, event.params.assets)
  vault.sharePrice = strategySharePrice(vault)
  vault.save()
}

export function handleStrategyVaultDeposit(event: Deposit): void {
  handleStrategyVaultDepositHelper(event, getSubgraphConfig())
}

// The shares were added to totalSupply by the mint Transfer just before this event.
export function handleStrategyVaultDepositHelper(event: Deposit, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfEvent(event, subgraphConfig)
  if (vault === null) return
  vault.totalAssets = vault.totalAssets.plus(event.params.assets)
  vault.sharePrice = strategySharePrice(vault)
  if (vault.launchedAtTimestamp.isZero()) {
    vault.launchedAtTimestamp = event.block.timestamp
    vault.launchedAtBlock = event.block.number
  }

  const account = loadStrategyVaultAccount(vault, event.params.owner)
  const wasHolder = isStrategyVaultHolder(account)
  account.depositedAsset = account.depositedAsset.plus(event.params.assets)
  if (account.firstDepositTimestamp.isZero()) account.firstDepositTimestamp = event.block.timestamp
  saveStrategyVaultAccount(vault, account, wasHolder)

  const activity = newStrategyActivity(vault, 'DEPOSIT', event)
  activity.account = event.params.owner
  activity.token = vault.asset
  activity.amount = event.params.assets
  activity.shares = event.params.shares
  activity.save()
  vault.save()
  refreshStrategyVaultHourData(vault, event.block, subgraphConfig)
}

export function handleStrategyVaultRedeemRequest(event: RedeemRequest): void {
  handleStrategyVaultRedeemRequestHelper(event, getSubgraphConfig())
}

// The request belongs to the controller, who claims the cash later; the shares left the owner's wallet by Transfer.
export function handleStrategyVaultRedeemRequestHelper(event: RedeemRequest, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfEvent(event, subgraphConfig)
  if (vault === null) return
  const account = loadStrategyVaultAccount(vault, event.params.controller)
  const wasHolder = isStrategyVaultHolder(account)
  if (account.pendingShare.isZero()) vault.pendingRequestCount = vault.pendingRequestCount.plus(ONE_BI)
  account.pendingShare = account.pendingShare.plus(event.params.shares)
  account.lastRequestTimestamp = event.block.timestamp
  saveStrategyVaultAccount(vault, account, wasHolder)
  vault.pendingRedeemShare = vault.pendingRedeemShare.plus(event.params.shares)

  const activity = newStrategyActivity(vault, 'REDEEM_REQUEST', event)
  activity.account = event.params.controller
  activity.shares = event.params.shares
  activity.save()
  vault.save()
}

export function handleStrategyVaultRedeemCanceled(event: RedeemCanceled): void {
  handleStrategyVaultRedeemCanceledHelper(event, getSubgraphConfig())
}

export function handleStrategyVaultRedeemCanceledHelper(event: RedeemCanceled, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfEvent(event, subgraphConfig)
  if (vault === null) return
  leavePending(vault, event.params.controller, event.params.share, false, ZERO_BI)

  const activity = newStrategyActivity(vault, 'REDEEM_CANCEL', event)
  activity.account = event.params.controller
  activity.shares = event.params.share
  activity.save()
  vault.save()
}

export function handleStrategyVaultRedeemFunded(event: RedeemFunded): void {
  handleStrategyVaultRedeemFundedHelper(event, getSubgraphConfig())
}

// The funded shares were burned from the escrow by the Transfer just before this event; their fixed cash leaves the
// vault's value and waits in reservedAsset for the controller's claim.
export function handleStrategyVaultRedeemFundedHelper(event: RedeemFunded, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfEvent(event, subgraphConfig)
  if (vault === null) return
  vault.totalAssets = subtractToZero(vault.totalAssets, event.params.asset)
  vault.sharePrice = strategySharePrice(vault)
  vault.reservedAsset = vault.reservedAsset.plus(event.params.asset)
  leavePending(vault, event.params.controller, event.params.share, true, event.params.asset)

  const activity = newStrategyActivity(vault, 'REDEEM_FUND', event)
  activity.account = event.params.controller
  activity.token = vault.asset
  activity.amount = event.params.asset
  activity.shares = event.params.share
  activity.save()
  vault.save()
  refreshStrategyVaultHourData(vault, event.block, subgraphConfig)
}

// Shares leave a controller's pending request: back to a wallet when canceled, or into its claim when funded.
function leavePending(
  vault: StrategyVault,
  controller: Address,
  share: BigInt,
  funded: boolean,
  fundedAsset: BigInt,
): void {
  const account = loadStrategyVaultAccount(vault, controller)
  const wasHolder = isStrategyVaultHolder(account)
  const hadPending = account.pendingShare.gt(ZERO_BI)
  account.pendingShare = subtractToZero(account.pendingShare, share)
  if (account.pendingShare.isZero()) {
    account.lastRequestTimestamp = ZERO_BI
    if (hadPending) vault.pendingRequestCount = subtractToZero(vault.pendingRequestCount, ONE_BI)
  }
  if (funded) {
    account.claimableShare = account.claimableShare.plus(share)
    account.claimableAsset = account.claimableAsset.plus(fundedAsset)
  }
  saveStrategyVaultAccount(vault, account, wasHolder)
  vault.pendingRedeemShare = subtractToZero(vault.pendingRedeemShare, share)
}

// Withdraw is the claim of a funded redemption (redeem or withdraw): owner is the controller.
export function handleStrategyVaultWithdraw(event: Withdraw): void {
  handleStrategyVaultWithdrawHelper(event, getSubgraphConfig())
}

export function handleStrategyVaultWithdrawHelper(event: Withdraw, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfEvent(event, subgraphConfig)
  if (vault === null) return
  const account = loadStrategyVaultAccount(vault, event.params.owner)
  const wasHolder = isStrategyVaultHolder(account)
  account.claimableShare = subtractToZero(account.claimableShare, event.params.shares)
  account.claimableAsset = subtractToZero(account.claimableAsset, event.params.assets)
  account.claimedAsset = account.claimedAsset.plus(event.params.assets)
  vault.reservedAsset = subtractToZero(vault.reservedAsset, event.params.assets)
  // The vault drops what rounding left after the last claim share and returns it to its value.
  if (account.claimableShare.isZero() && account.claimableAsset.gt(ZERO_BI)) {
    vault.reservedAsset = subtractToZero(vault.reservedAsset, account.claimableAsset)
    vault.totalAssets = vault.totalAssets.plus(account.claimableAsset)
    vault.sharePrice = strategySharePrice(vault)
    account.claimableAsset = ZERO_BI
  }
  saveStrategyVaultAccount(vault, account, wasHolder)

  const activity = newStrategyActivity(vault, 'CLAIM', event)
  activity.account = event.params.owner
  activity.token = vault.asset
  activity.amount = event.params.assets
  activity.shares = event.params.shares
  activity.save()
  vault.save()
}

export function handleStrategyVaultStrategyFunded(event: StrategyFunded): void {
  handleStrategyVaultStrategyFundedHelper(event, getSubgraphConfig())
}

export function handleStrategyVaultStrategyFundedHelper(event: StrategyFunded, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfEvent(event, subgraphConfig)
  if (vault === null) return
  const activity = newStrategyActivity(vault, 'STRATEGY_FUND', event)
  activity.token = vault.asset
  activity.amount = event.params.amount
  activity.save()
  vault.save()
}

export function handleStrategyVaultPaused(event: Paused): void {
  handleStrategyVaultPausedHelper(event, getSubgraphConfig())
}

export function handleStrategyVaultPausedHelper(event: Paused, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfEvent(event, subgraphConfig)
  if (vault === null) return
  vault.paused = event.params.paused
  newStrategyActivity(vault, event.params.paused ? 'PAUSE' : 'UNPAUSE', event).save()
  vault.save()
}

// ───── strategy account events ─────

export function handleStrategyLiquidityChanged(event: LiquidityChanged): void {
  handleStrategyLiquidityChangedHelper(event, getSubgraphConfig())
}

// An increase names the strategy's Bank position: the first one after the strategy opened it links the positionId to
// the vault, so the Bank's own events (which carry only the positionId) reach it. A removal names the position it
// came from, which the Bank's DisableCollateral has already cleared when the removal was full.
export function handleStrategyLiquidityChangedHelper(event: LiquidityChanged, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfStrategyEvent(event, subgraphConfig)
  if (vault === null) return
  if (event.params.increase) {
    vault.positionId = event.params.positionId
    vault.tokenId = event.params.tokenId
    const id = event.params.positionId.toString()
    if (StrategyBankPosition.load(id) === null) {
      const position = new StrategyBankPosition(id)
      position.vault = vault.id
      position.strategy = event.address.toHexString()
      position.save()
    }
  }
  const activity = newStrategyActivity(vault, event.params.increase ? 'LIQUIDITY_ADD' : 'LIQUIDITY_REMOVE', event)
  activity.liquidity = event.params.liquidity
  activity.save()
  vault.save()
}

export function handleStrategyRebalanced(event: Rebalanced): void {
  handleStrategyRebalancedHelper(event, getSubgraphConfig())
}

// Rebalanced.amount is in the borrowed token when margin was added and in the margin token when it was reduced; the
// BORROW or MARGIN_WITHDRAW row of the same transaction names that token.
export function handleStrategyRebalancedHelper(event: Rebalanced, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfStrategyEvent(event, subgraphConfig)
  if (vault === null) return
  const activity = newStrategyActivity(vault, event.params.increase ? 'REBALANCE_INCREASE' : 'REBALANCE_REDUCE', event)
  activity.amount = event.params.amount
  activity.exposureBefore = event.params.previousExposure
  activity.exposureAfter = strategyExposure(vault)
  activity.save()
  vault.save()
}

export function handleStrategyCashReturned(event: CashReturned): void {
  handleStrategyCashReturnedHelper(event, getSubgraphConfig())
}

export function handleStrategyCashReturnedHelper(event: CashReturned, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfStrategyEvent(event, subgraphConfig)
  if (vault === null) return
  const activity = newStrategyActivity(vault, 'CASH_RETURN', event)
  activity.token = vault.asset
  activity.amount = event.params.amount
  activity.save()
  vault.save()
}

export function handleStrategyCashSwapped(event: CashSwapped): void {
  handleStrategyCashSwappedHelper(event, getSubgraphConfig())
}

export function handleStrategyCashSwappedHelper(event: CashSwapped, subgraphConfig: SubgraphConfig): void {
  const vault = vaultOfStrategyEvent(event, subgraphConfig)
  if (vault === null) return
  const activity = newStrategyActivity(vault, 'CASH_SWAP', event)
  activity.token = event.params.tokenIn
  activity.amount = event.params.amountIn
  activity.tokenOut = event.params.tokenOut
  activity.amountOut = event.params.amountOut
  activity.save()
  vault.save()
}

export function handleStrategyExecutionLossCharged(event: ExecutionLossCharged): void {
  handleStrategyExecutionLossChargedHelper(event, getSubgraphConfig())
}

export function handleStrategyExecutionLossChargedHelper(
  event: ExecutionLossCharged,
  subgraphConfig: SubgraphConfig,
): void {
  const vault = vaultOfStrategyEvent(event, subgraphConfig)
  if (vault === null) return
  vault.executionLossRatio = event.params.lossRatio
  const activity = newStrategyActivity(vault, 'EXECUTION_LOSS', event)
  activity.token = vault.asset
  activity.amount = event.params.amount
  activity.lossRatio = event.params.lossRatio
  activity.save()
  vault.save()
}

export function handleStrategyExecutionLossReset(event: ExecutionLossReset): void {
  handleStrategyExecutionLossResetHelper(event, getSubgraphConfig())
}

export function handleStrategyExecutionLossResetHelper(
  event: ExecutionLossReset,
  subgraphConfig: SubgraphConfig,
): void {
  const vault = vaultOfStrategyEvent(event, subgraphConfig)
  if (vault === null) return
  vault.executionLossRatio = ZERO_BI
  const activity = newStrategyActivity(vault, 'EXECUTION_LOSS_RESET', event)
  activity.lossRatio = event.params.previousLossRatio
  activity.save()
  vault.save()
}
