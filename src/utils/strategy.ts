import { Address, BigDecimal, BigInt, ethereum, log } from '@graphprotocol/graph-ts'

import { KittycornBank } from '../types/KittycornBank/KittycornBank'
import {
  StrategyAccount,
  StrategyActivity,
  StrategyBankPosition,
  StrategyVault,
  StrategyVaultAccount,
  StrategyVaultHourData,
} from '../types/schema'
import { KittycornStrategy } from '../types/templates/KittycornStrategy/KittycornStrategy'
import { KittycornVault } from '../types/templates/KittycornVault/KittycornVault'
import { convertTokenToDecimal } from '.'
import { SubgraphConfig } from './chains'
import { AAVE_ORACLE_BASE_CURRENCY_UNIT, ONE_BD, ONE_BI, ZERO_BD, ZERO_BI } from './constants'
import { eventId } from './id'
import { getTokenizeUnderlyingAddress } from './pricing'
import { fetchTokenDecimals } from './token'

const HOUR_SECONDS = 3600

/**
 * The vault's row, created the first time its contract answers: by its first event, or by an hourly poll that comes
 * before one. Returns null while the address has no code, because the templates and the poll exist from the Bank's
 * start block, before a vault is deployed. Every field that is not read here starts at its value in a freshly
 * deployed vault, which is what the row describes: no vault event can precede it.
 */
export function loadOrCreateStrategyVault(vaultAddress: Address, subgraphConfig: SubgraphConfig): StrategyVault | null {
  const id = vaultAddress.toHexString()
  let vault = StrategyVault.load(id)
  if (vault !== null) return vault

  const contract = KittycornVault.bind(vaultAddress)
  const symbol = contract.try_symbol()
  if (symbol.reverted) return null

  const name = contract.try_name()
  const decimals = contract.try_decimals()
  const asset = contract.try_asset()
  const strategy = contract.try_strategy()
  if (name.reverted || decimals.reverted || asset.reverted || strategy.reverted) {
    log.warning('loadOrCreateStrategyVault: vault {} did not answer name, decimals, asset or strategy', [id])
    return null
  }
  const strategyConfig = KittycornStrategy.bind(strategy.value).try_config()
  if (strategyConfig.reverted) {
    log.warning('loadOrCreateStrategyVault: config() reverted for strategy {} of vault {}', [
      strategy.value.toHexString(),
      id,
    ])
    return null
  }
  const marketToken = strategyConfig.value.marketToken
  const assetDecimals = fetchTokenDecimals(
    asset.value,
    subgraphConfig.tokenOverrides,
    subgraphConfig.nativeTokenDetails,
  )
  const marketDecimals = fetchTokenDecimals(
    marketToken,
    subgraphConfig.tokenOverrides,
    subgraphConfig.nativeTokenDetails,
  )
  if (assetDecimals === null || marketDecimals === null) {
    log.warning('loadOrCreateStrategyVault: no decimals for the asset or market token of vault {}', [id])
    return null
  }

  vault = new StrategyVault(id)
  vault.strategy = strategy.value
  vault.symbol = symbol.value
  vault.name = name.value
  vault.decimals = BigInt.fromI32(decimals.value)
  vault.asset = asset.value
  vault.assetDecimals = assetDecimals
  vault.marketToken = marketToken
  vault.marketDecimals = marketDecimals
  vault.launchedAtTimestamp = ZERO_BI
  vault.launchedAtBlock = ZERO_BI
  vault.totalAssets = ZERO_BI
  vault.totalSupply = ZERO_BI
  vault.sharePrice = ONE_BD
  vault.highWaterMark = ZERO_BI
  vault.cumulativeManagementFeeShare = ZERO_BI
  vault.cumulativePerformanceFeeShare = ZERO_BI
  vault.cumulativePerformanceFeeAssets = ZERO_BI
  vault.pendingRedeemShare = ZERO_BI
  vault.pendingRequestCount = ZERO_BI
  vault.reservedAsset = ZERO_BI
  vault.paused = false
  vault.positionId = ZERO_BI
  vault.tokenId = ZERO_BI
  vault.executionLossRatio = ZERO_BI
  vault.holderCount = ZERO_BI
  vault.txCount = ZERO_BI
  vault.save()
  return vault
}

/** The vault a strategy account trades for, through the StrategyAccount written with the templates. */
export function strategyVaultOfStrategy(
  strategyAddress: Address,
  subgraphConfig: SubgraphConfig,
): StrategyVault | null {
  const account = StrategyAccount.load(strategyAddress.toHexString())
  if (account === null) return null
  return loadOrCreateStrategyVault(Address.fromString(account.vault), subgraphConfig)
}

/** The vault whose strategy opened this Bank position, or null for every other position. */
export function strategyVaultOfBankPosition(positionId: BigInt): StrategyVault | null {
  const position = StrategyBankPosition.load(positionId.toString())
  if (position === null) return null
  return StrategyVault.load(position.vault)
}

/** Asset per share, decimal adjusted. 1 while the vault has no shares: an empty pair is not a price. */
export function strategySharePrice(vault: StrategyVault): BigDecimal {
  if (vault.totalSupply.isZero()) return ONE_BD
  return convertTokenToDecimal(vault.totalAssets, vault.assetDecimals).div(
    convertTokenToDecimal(vault.totalSupply, vault.decimals),
  )
}

/** One activity row for the event; the caller sets the fields of its type and saves both the row and the vault. */
export function newStrategyActivity(vault: StrategyVault, type: string, event: ethereum.Event): StrategyActivity {
  const activity = new StrategyActivity(eventId(event.transaction.hash, event.logIndex))
  activity.vault = vault.id
  activity.type = type
  activity.timestamp = event.block.timestamp
  activity.blockNumber = event.block.number
  activity.txHash = event.transaction.hash
  activity.logIndex = event.logIndex
  vault.txCount = vault.txCount.plus(ONE_BI)
  return activity
}

export function loadStrategyVaultAccount(vault: StrategyVault, address: Address): StrategyVaultAccount {
  const id = vault.id + '-' + address.toHexString()
  let account = StrategyVaultAccount.load(id)
  if (account === null) {
    account = new StrategyVaultAccount(id)
    account.vault = vault.id
    account.account = address
    account.shares = ZERO_BI
    account.pendingShare = ZERO_BI
    account.claimableShare = ZERO_BI
    account.claimableAsset = ZERO_BI
    account.depositedAsset = ZERO_BI
    account.claimedAsset = ZERO_BI
    account.firstDepositTimestamp = ZERO_BI
    account.lastRequestTimestamp = ZERO_BI
  }
  return account
}

/** Holds shares, has a pending request or has an amount to claim: what StrategyVault.holderCount counts. */
export function isStrategyVaultHolder(account: StrategyVaultAccount): boolean {
  return (
    account.shares.gt(ZERO_BI) ||
    account.pendingShare.gt(ZERO_BI) ||
    account.claimableShare.gt(ZERO_BI) ||
    account.claimableAsset.gt(ZERO_BI)
  )
}

/** Saves the account and moves the vault's holderCount when it started or stopped being a holder. */
export function saveStrategyVaultAccount(
  vault: StrategyVault,
  account: StrategyVaultAccount,
  wasHolder: boolean,
): void {
  const isHolder = isStrategyVaultHolder(account)
  if (isHolder && !wasHolder) vault.holderCount = vault.holderCount.plus(ONE_BI)
  if (!isHolder && wasHolder) vault.holderCount = vault.holderCount.minus(ONE_BI)
  account.save()
}

export function subtractToZero(value: BigInt, amount: BigInt): BigInt {
  return value.gt(amount) ? value.minus(amount) : ZERO_BI
}

function hourDataId(vault: StrategyVault, block: ethereum.Block): string {
  return vault.id + '-' + (block.timestamp.toI32() / HOUR_SECONDS).toString()
}

// The row of the block's hour. A new row starts from the last one written for the vault, so a position value that
// cannot be read (the strategy's views revert on a stale price) keeps the last good one.
function loadOrCarryHourData(vault: StrategyVault, block: ethereum.Block): StrategyVaultHourData {
  const hourIndex = block.timestamp.toI32() / HOUR_SECONDS
  const id = hourDataId(vault, block)
  let row = StrategyVaultHourData.load(id)
  if (row !== null) return row

  row = new StrategyVaultHourData(id)
  row.vault = vault.id
  row.periodStartUnix = hourIndex * HOUR_SECONDS
  row.grossAsset = ZERO_BI
  row.debtAsset = ZERO_BI
  row.exposure = ZERO_BI
  row.lpAmount0 = ZERO_BI
  row.lpAmount1 = ZERO_BI
  row.assetPriceUSD = ZERO_BD
  row.marketPriceUSD = ZERO_BD
  row.navAvailable = true

  const account = StrategyAccount.load(vault.strategy.toHexString())
  if (account !== null) {
    const lastId = account.lastHourData
    if (lastId !== null) {
      const last = StrategyVaultHourData.load(lastId)
      if (last !== null) {
        row.grossAsset = last.grossAsset
        row.debtAsset = last.debtAsset
        row.exposure = last.exposure
        row.lpAmount0 = last.lpAmount0
        row.lpAmount1 = last.lpAmount1
        row.assetPriceUSD = last.assetPriceUSD
        row.marketPriceUSD = last.marketPriceUSD
      }
    }
    account.lastHourData = id
    account.save()
  }
  return row
}

function writeHourDataTotals(row: StrategyVaultHourData, vault: StrategyVault, block: ethereum.Block): void {
  row.timestamp = block.timestamp
  row.blockNumber = block.number
  row.totalAssets = vault.totalAssets
  row.totalSupply = vault.totalSupply
  row.sharePrice = vault.sharePrice
}

/**
 * A share-price point from the vault's own events (FeeAccrued, Deposit, RedeemFunded): refreshes the totals of the
 * hour's row with no eth_call and leaves its position and price values as the poll wrote them. Only the event that
 * opens the hour's row, before the poll reached that hour, reads those four values once, so no row starts without
 * them. An empty vault has no price, so it writes nothing.
 */
export function refreshStrategyVaultHourData(
  vault: StrategyVault,
  block: ethereum.Block,
  subgraphConfig: SubgraphConfig,
): void {
  if (vault.totalSupply.isZero()) return
  const isNew = StrategyVaultHourData.load(hourDataId(vault, block)) === null
  const row = loadOrCarryHourData(vault, block)
  if (isNew) readPositionValues(row, vault, subgraphConfig)
  writeHourDataTotals(row, vault, block)
  row.navAvailable = true
  row.save()
}

/**
 * The hourly poll for one vault that has shares: six eth_calls. totalAssets() reverts when a price is older than the
 * Bank accepts; the row then says so and the totals keep their last good values. Saves the vault.
 */
export function snapshotStrategyVault(
  vault: StrategyVault,
  block: ethereum.Block,
  subgraphConfig: SubgraphConfig,
): void {
  const contract = KittycornVault.bind(Address.fromString(vault.id))
  const assets = contract.try_totalAssets()
  const supply = contract.try_totalSupply()
  if (assets.reverted || supply.reverted) {
    log.warning('snapshotStrategyVault: totalAssets or totalSupply reverted for vault {}, totals not updated', [
      vault.id,
    ])
  } else {
    vault.totalAssets = assets.value
    vault.totalSupply = supply.value
    vault.sharePrice = strategySharePrice(vault)
  }
  vault.save()

  const row = loadOrCarryHourData(vault, block)
  writeHourDataTotals(row, vault, block)
  row.navAvailable = !assets.reverted && !supply.reverted
  readPositionValues(row, vault, subgraphConfig)
  row.save()
}

// Four eth_calls: the strategy's balance and LP amounts, and the Bank's oracle price of the asset and market token.
// A reverted balance or LP read leaves the row's value as it is; a rejected price is written as 0.
function readPositionValues(row: StrategyVaultHourData, vault: StrategyVault, subgraphConfig: SubgraphConfig): void {
  const strategy = KittycornStrategy.bind(Address.fromBytes(vault.strategy))
  const bank = KittycornBank.bind(Address.fromString(subgraphConfig.kittycornBankAddress))
  const balance = strategy.try_getBalance()
  if (balance.reverted) {
    log.warning('readPositionValues: getBalance reverted for vault {}, position values not updated', [vault.id])
  } else {
    row.grossAsset = balance.value.getGrossAsset()
    row.debtAsset = balance.value.getDebtAsset()
    row.exposure = balance.value.getExposure()
  }
  const lp = strategy.try_getLpBalance()
  if (lp.reverted) {
    log.warning('readPositionValues: getLpBalance reverted for vault {}, LP amounts not updated', [vault.id])
  } else {
    row.lpAmount0 = lp.value.getAmount0()
    row.lpAmount1 = lp.value.getAmount1()
  }
  row.assetPriceUSD = oraclePriceUSD(bank, Address.fromBytes(vault.asset))
  row.marketPriceUSD = oraclePriceUSD(bank, Address.fromBytes(vault.marketToken))
}

// getOraclePrice is in Aave oracle base-currency units (USD, 8 decimals). 0 when the Bank rejects the price.
function oraclePriceUSD(bank: KittycornBank, token: Address): BigDecimal {
  const price = bank.try_getOraclePrice(token)
  if (price.reverted) {
    log.warning('oraclePriceUSD: getOraclePrice reverted for token {}', [token.toHexString()])
    return ZERO_BD
  }
  return price.value.toBigDecimal().div(AAVE_ORACLE_BASE_CURRENCY_UNIT)
}

/** The strategy's net market-token exposure now, or null when the strategy cannot value its position. */
export function strategyExposure(vault: StrategyVault): BigInt | null {
  const balance = KittycornStrategy.bind(Address.fromBytes(vault.strategy)).try_getBalance()
  if (balance.reverted) {
    log.warning('strategyExposure: getBalance reverted for vault {}', [vault.id])
    return null
  }
  return balance.value.getExposure()
}

// ───── Bank events of a strategy vault's position ─────

/**
 * A row for a Bank event on a strategy vault's position, with its token and amount set; null for every other
 * position. The caller adds what its type needs and saves the row.
 */
export function newStrategyBankActivity(
  positionId: BigInt,
  type: string,
  event: ethereum.Event,
  token: Address,
  amount: BigInt,
): StrategyActivity | null {
  const vault = strategyVaultOfBankPosition(positionId)
  if (vault === null) return null
  const activity = newStrategyActivity(vault, type, event)
  activity.token = token
  activity.amount = amount
  vault.save()
  return activity
}

/** CollectPositionFees on a vault position: amounts in the underlyings of the pool's currency0 and currency1. */
export function recordStrategyFeeCollect(
  positionId: BigInt,
  event: ethereum.Event,
  amount0: BigInt,
  amount1: BigInt,
  subgraphConfig: SubgraphConfig,
): void {
  const vault = strategyVaultOfBankPosition(positionId)
  if (vault === null) return
  const activity = newStrategyActivity(vault, 'FEE_COLLECT', event)
  activity.amount = amount0
  activity.amountOut = amount1
  const strategyConfig = KittycornStrategy.bind(Address.fromBytes(vault.strategy)).try_config()
  if (strategyConfig.reverted) {
    log.warning('recordStrategyFeeCollect: config() reverted for vault {}, the row has no tokens', [vault.id])
  } else {
    const pool = strategyConfig.value.collateralPool
    activity.token = underlyingOf(pool.currency0, subgraphConfig)
    activity.tokenOut = underlyingOf(pool.currency1, subgraphConfig)
  }
  activity.save()
  vault.save()
}

// A pool currency's underlying: a Tokenize currency resolves through the configured pairs, any other is itself.
function underlyingOf(currency: Address, subgraphConfig: SubgraphConfig): Address {
  const underlying = getTokenizeUnderlyingAddress(currency.toHexString(), subgraphConfig.tokenizes)
  return underlying === null ? currency : Address.fromString(underlying)
}

/** Liquidate on a vault position: the debt repaid and the surplus returned, and the vault has no Bank position. */
export function recordStrategyLiquidation(
  positionId: BigInt,
  event: ethereum.Event,
  ulToken: Address,
  repayAmount: BigInt,
  surplusAmount: BigInt,
): void {
  const vault = strategyVaultOfBankPosition(positionId)
  if (vault === null) return
  const activity = newStrategyActivity(vault, 'LIQUIDATE', event)
  activity.token = ulToken
  activity.amount = repayAmount
  activity.tokenOut = ulToken
  activity.amountOut = surplusAmount
  activity.save()
  if (vault.positionId.equals(positionId)) {
    vault.positionId = ZERO_BI
    vault.tokenId = ZERO_BI
  }
  vault.save()
}

/** DisableCollateral: the Bank released the position, so the vault has none until its strategy opens the next. */
export function clearStrategyBankPosition(positionId: BigInt): void {
  const vault = strategyVaultOfBankPosition(positionId)
  if (vault === null || !vault.positionId.equals(positionId)) return
  vault.positionId = ZERO_BI
  vault.tokenId = ZERO_BI
  vault.save()
}
