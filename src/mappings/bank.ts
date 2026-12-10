import { Address, BigInt, Bytes, ethereum, log } from '@graphprotocol/graph-ts'

import {
  Borrow,
  CollectPositionFees,
  DelistCollateral,
  DepositMargin,
  EnableCollateral,
  IncreasePositionLiquidity,
  KittycornBank,
  Liquidate as LiquidateEvent,
  LiquidatePosition as LiquidatePositionEvent,
  Repay,
  SetConfigBorrowToken as SetConfigBorrowTokenEvent,
  SetConfigCollateral as SetConfigCollateralCallEvent,
  SettleBadDebt,
} from '../types/KittycornBank/KittycornBank'
import {
  BankPosition,
  BorrowAsset,
  Bundle,
  LiquidatePosition,
  LiquidatePositionDaily,
  LiquidityPosition,
  Pool,
  PoolAllowCollateral,
  Position,
  Token,
} from '../types/schema'
import { exponentToBigDecimal, loadKittycornPositionManager } from '../utils'
import { addBankHeldPosition, removeBankHeldPosition, revalueBankHeldPosition } from '../utils/bankHeldPositions'
import { getSubgraphConfig, SubgraphConfig } from '../utils/chains'
import { AAVE_ORACLE_BASE_CURRENCY_UNIT, ONE_BD, ONE_BI, ZERO_BD, ZERO_BI } from '../utils/constants'
import { updateKittycornDayData } from '../utils/intervalUpdates'
import { registerKittycornPool, sumKittycornTotals } from '../utils/kittycornTotals'
import {
  clearStrategyBankPosition,
  newStrategyBankActivity,
  recordStrategyFeeCollect,
  recordStrategyLiquidation,
} from '../utils/strategy'
import { fetchTokenDecimals, fetchTokenName, fetchTokenSymbol, fetchTokenTotalSupply } from '../utils/token'

export function handleConfigBorrowToken(event: SetConfigBorrowTokenEvent): void {
  handleConfigBorrowTokenHelper(event)
}

export function handleLiquidatePosition(event: LiquidatePositionEvent): void {
  handleLiquidatePositionHelper(LiquidationFields.fromLiquidatePosition(event))
}

export function handleLiquidate(event: LiquidateEvent): void {
  handleLiquidatePositionHelper(LiquidationFields.fromLiquidate(event))
}

export function handleSetConfigCollateral(event: SetConfigCollateralCallEvent): void {
  handleSetConfigCollateralHelper(event)
}

export function handleEnableCollateral(event: EnableCollateral): void {
  handleCollateralEnableDisable(event, true)
}

// actual type is DisableCollateral but graphnode cannot combine types
export function handleDisableCollateral(event: EnableCollateral): void {
  handleCollateralEnableDisable(event, false)
}

export function handleIncreasePositionLiquidity(event: IncreasePositionLiquidity): void {
  handlePositionLiquidityChange(event)
}

// actual type is DecreasePositionLiquidity, with the same (positionId, tokenId, liquidity) params
export function handleDecreasePositionLiquidity(event: IncreasePositionLiquidity): void {
  handlePositionLiquidityChange(event)
}

export function handleDepositMargin(event: DepositMargin): void {
  handleMarginChange(event, true)
}

// actual type is WithdrawMargin, with the same (positionId, ulToken, amount, share) params
export function handleWithdrawMargin(event: DepositMargin): void {
  handleMarginChange(event, false)
}

// The Bank holds a position's margin as Tokenize shares of one underlying. Only these two events and a liquidation
// (which releases all of it) change the share count. A liquidation that redeems the margin emits WithdrawMargin for
// the whole share before its Liquidate.
export function handleMarginChange(event: DepositMargin, isDeposit: boolean): void {
  const tokenId = bankPositionTokenId(event.params.positionId.toString())
  if (tokenId !== null) {
    const liquidityPosition = LiquidityPosition.load(tokenId)
    if (liquidityPosition !== null) {
      liquidityPosition.marginToken = event.params.ulToken.toHexString()
      liquidityPosition.marginShare = applyDelta(
        liquidityPosition.marginShare,
        isDeposit ? event.params.share : event.params.share.neg(),
      )
      liquidityPosition.save()
    }
  }

  const activity = newStrategyBankActivity(
    event.params.positionId,
    isDeposit ? 'MARGIN_DEPOSIT' : 'MARGIN_WITHDRAW',
    event,
    event.params.ulToken,
    event.params.amount,
  )
  if (activity !== null) {
    activity.shares = event.params.share
    activity.save()
  }
}

export function handleCollectPositionFees(event: CollectPositionFees): void {
  handleCollectPositionFeesHelper(event, getSubgraphConfig())
}

// Fees collected through the Bank while it holds the position, in underlying units: the Bank reports the change of
// its own balance of each pool currency's underlying, and the sum as amount0 when both currencies share one.
export function handleCollectPositionFeesHelper(event: CollectPositionFees, subgraphConfig: SubgraphConfig): void {
  const liquidityPosition = LiquidityPosition.load(event.params.tokenId.toString())
  if (liquidityPosition !== null) {
    liquidityPosition.collectedFees0 = liquidityPosition.collectedFees0.plus(event.params.amount0Collect)
    liquidityPosition.collectedFees1 = liquidityPosition.collectedFees1.plus(event.params.amount1Collect)
    liquidityPosition.save()
  }
  recordStrategyFeeCollect(
    event.params.positionId,
    event,
    event.params.amount0Collect,
    event.params.amount1Collect,
    subgraphConfig,
  )
}

// Liquidity added to or removed from a position the Bank holds changes its getPositionValue at once, not at the next
// daily snapshot poll.
export function handlePositionLiquidityChange(
  event: IncreasePositionLiquidity,
  subgraphConfig: SubgraphConfig = getSubgraphConfig(),
): void {
  revalueBankHeldPosition(event.params.tokenId, event.block, subgraphConfig)
}

// The pool keeps its terms and stays configured: totalCollateralETH sums every registered pool that has a
// PoolAllowCollateral (see sumKittycornTotals), so only the flag changes.
export function handleDelistCollateral(event: DelistCollateral): void {
  const poolId = event.params.poolId.toHexString()
  const poolCollateral = PoolAllowCollateral.load(poolId)
  if (poolCollateral === null) {
    log.warning('handleDelistCollateral: no PoolAllowCollateral for poolId {}', [poolId])
    return
  }
  poolCollateral.allowCollateral = false
  poolCollateral.save()
}

export function handleRepay(event: Repay): void {
  handleRepayHelper(event, getSubgraphConfig())
}

export function handleRepayHelper(event: Repay, subgraphConfig: SubgraphConfig): void {
  const kittycornPositionManagerAddress = subgraphConfig.kittycornPositionManagerAddress
  const assetId = event.params.ulToken.toHexString()
  const bundle = Bundle.load('1')
  const token = Token.load(assetId)
  if (token !== null && bundle !== null) {
    const kittycornDayData = updateKittycornDayData(event.block, kittycornPositionManagerAddress)
    const amountETH = event.params.repayFee
      .toBigDecimal()
      .div(exponentToBigDecimal(token.decimals))
      .times(token.derivedETH)
    const amountUSD = amountETH.times(bundle.ethPriceUSD)
    kittycornDayData.borrowFeesUSD = kittycornDayData.borrowFeesUSD.plus(amountUSD)
    kittycornDayData.save()
  }

  syncBankDebt(
    new BankDebtUpdate(
      event.address,
      event.params.ulToken,
      event.params.positionId,
      event.params.repayAmount.neg(),
      false,
      subgraphConfig,
    ),
  )

  const activity = newStrategyBankActivity(
    event.params.positionId,
    'REPAY',
    event,
    event.params.ulToken,
    event.params.repayAmount,
  )
  if (activity !== null) activity.save()
}

export function handleSettleBadDebt(event: SettleBadDebt): void {
  handleSettleBadDebtHelper(event, getSubgraphConfig())
}

export function handleSettleBadDebtHelper(event: SettleBadDebt, subgraphConfig: SubgraphConfig): void {
  syncBankDebt(
    new BankDebtUpdate(
      event.address,
      event.params.ulToken,
      event.params.positionId,
      event.params.principal.neg(),
      false,
      subgraphConfig,
    ),
  )
}

export function handleBorrow(event: Borrow): void {
  handleBorrowHelper(event, getSubgraphConfig())
}

export function handleBorrowHelper(event: Borrow, subgraphConfig: SubgraphConfig): void {
  syncBankDebt(
    new BankDebtUpdate(
      event.address,
      event.params.ulToken,
      event.params.positionId,
      event.params.borrowAmount,
      true,
      subgraphConfig,
    ),
  )

  const activity = newStrategyBankActivity(
    event.params.positionId,
    'BORROW',
    event,
    event.params.ulToken,
    event.params.borrowAmount,
  )
  if (activity !== null) activity.save()
}

class BankDebtUpdate {
  constructor(
    public bank: Address,
    public ulToken: Address,
    public positionId: BigInt,
    // Borrow adds, Repay and SettleBadDebt subtract. Used when a Bank call reverts, and for the position where
    // bankPositionDebtFromChain is off.
    public fallbackDelta: BigInt,
    public setBorrowToken: boolean,
    public subgraphConfig: SubgraphConfig,
  ) {}
}

// Summing events drifts: Repay.repayAmount includes the interest accrued since the borrow, which
// Borrow.borrowAmount never carried, so repays subtract more than borrows added. The Bank holds the real debt.
function syncBankDebt(update: BankDebtUpdate): void {
  const assetId = update.ulToken.toHexString()

  const borrowAsset = BorrowAsset.load(assetId)
  if (borrowAsset !== null) {
    borrowAsset.totalBorrowAmount = bankTotalDebt(update, borrowAsset.totalBorrowAmount)
    borrowAsset.save()
  }

  const tokenId = bankPositionTokenId(update.positionId.toString())
  if (tokenId === null) return

  const liquidityPosition = LiquidityPosition.load(tokenId)
  if (liquidityPosition !== null) {
    if (update.setBorrowToken) liquidityPosition.borrowToken = assetId
    liquidityPosition.borrowAmount = bankPositionDebt(update, liquidityPosition.borrowAmount)
    liquidityPosition.save()
  }
}

function bankTotalDebt(update: BankDebtUpdate, current: BigInt): BigInt {
  const result = KittycornBank.bind(update.bank).try_getTotalDebtBalance(update.ulToken)
  if (!result.reverted) return result.value

  log.warning('bankTotalDebt: getTotalDebtBalance reverted for ulToken {}', [update.ulToken.toHexString()])
  return applyDelta(current, update.fallbackDelta)
}

function bankPositionDebt(update: BankDebtUpdate, current: BigInt): BigInt {
  if (!update.subgraphConfig.bankPositionDebtFromChain) return applyDelta(current, update.fallbackDelta)

  const bank = KittycornBank.bind(update.bank)
  const position = bank.try_getKittycornPosition(update.positionId)
  if (position.reverted) {
    log.warning('bankPositionDebt: getKittycornPosition reverted for positionId {}', [update.positionId.toString()])
    return applyDelta(current, update.fallbackDelta)
  }

  const borrowShare = position.value.borrowShare
  if (borrowShare.isZero()) return ZERO_BI

  // the position's token, not the event's: an earlier event in the same block may have used another token
  const debt = bank.try_convertToDebtAmount(position.value.borrowToken, borrowShare)
  if (debt.reverted) {
    log.warning('bankPositionDebt: convertToDebtAmount reverted for positionId {}', [update.positionId.toString()])
    return applyDelta(current, update.fallbackDelta)
  }
  return debt.value
}

function applyDelta(current: BigInt, delta: BigInt): BigInt {
  const next = current.plus(delta)
  return next.gt(ZERO_BI) ? next : ZERO_BI
}

// Borrow, Repay and SettleBadDebt carry only the Bank positionId, which is not the NFT tokenId.
function bankPositionTokenId(positionId: string): string | null {
  const bankPosition = BankPosition.load(positionId)
  if (bankPosition === null) {
    log.warning('bankPositionTokenId: no BankPosition for positionId {}', [positionId])
    return null
  }
  return bankPosition.tokenId.toString()
}

export function handleCollateralEnableDisable(
  event: EnableCollateral,
  isCollateral: boolean,
  subgraphConfig: SubgraphConfig = getSubgraphConfig(),
): void {
  if (isCollateral) {
    addBankHeldPosition(event.params.tokenId, event.params.positionId, event.block, subgraphConfig)
  } else {
    removeBankHeldPosition(event.params.tokenId, event.block, subgraphConfig)
    clearStrategyBankPosition(event.params.positionId)
  }

  const tokenId = event.params.tokenId.toString()
  const position = Position.load(tokenId)

  if (isCollateral) {
    const bankPosition = new BankPosition(event.params.positionId.toString())
    bankPosition.positionId = event.params.positionId
    bankPosition.tokenId = event.params.tokenId
    bankPosition.owner = event.params.owner.toHexString()
    if (position !== null) {
      bankPosition.position = position.id
    }
    bankPosition.save()
  }

  if (position === null) {
    log.error('handleCollateralEnableDisable: position not found for tokenId {}', [tokenId])
    return
  }
  position.isCollateral = isCollateral
  position.save()
}

export function handleSetConfigCollateralHelper(
  event: SetConfigCollateralCallEvent,
  subgraphConfig: SubgraphConfig = getSubgraphConfig(),
): void {
  const kittycornPositionManagerAddress = subgraphConfig.kittycornPositionManagerAddress
  const poolId = event.params.poolId.toHexString()
  let poolCollateral = PoolAllowCollateral.load(poolId)
  const kittycornPositionManager = loadKittycornPositionManager(kittycornPositionManagerAddress)
  const pool = Pool.load(poolId)
  if (poolCollateral === null) {
    kittycornPositionManager.poolCount = kittycornPositionManager.poolCount.plus(ONE_BI)
    poolCollateral = new PoolAllowCollateral(poolId)
  }
  if (pool !== null) {
    poolCollateral.pool = pool.id
  }
  poolCollateral.allowCollateral = event.params.allowCollateral
  poolCollateral.maxLTV = event.params.maxLTV
  poolCollateral.liquidationThreshold = event.params.liquidationThreshold
  poolCollateral.liquidationFee = event.params.liquidationDiscount
  poolCollateral.save()

  // after poolCollateral.save(): the totals are summed from the stored PoolAllowCollateral, so a pool that already
  // holds liquidity counts at once
  const bundle = Bundle.load('1')
  registerKittycornPool(kittycornPositionManager, poolId)
  sumKittycornTotals(kittycornPositionManager, bundle !== null ? bundle.ethPriceUSD : ZERO_BD)
  kittycornPositionManager.save()
  updateKittycornDayData(event.block, kittycornPositionManagerAddress)
}

export function handleConfigBorrowTokenHelper(
  event: SetConfigBorrowTokenEvent,
  subgraphConfig: SubgraphConfig = getSubgraphConfig(),
): void {
  const assetId = event.params.ulToken.toHexString()
  const allowBorrow = event.params.allowBorrow
  const borrowFee = event.params.borrowFee

  const tokenOverrides = subgraphConfig.tokenOverrides
  const nativeTokenDetails = subgraphConfig.nativeTokenDetails

  let token = Token.load(assetId)

  // fetch info if null
  if (token === null) {
    token = new Token(assetId)
    token.symbol = fetchTokenSymbol(event.params.ulToken, tokenOverrides, nativeTokenDetails)
    token.name = fetchTokenName(event.params.ulToken, tokenOverrides, nativeTokenDetails)
    token.address = assetId
    token.totalSupply = fetchTokenTotalSupply(event.params.ulToken)
    const decimals = fetchTokenDecimals(event.params.ulToken, tokenOverrides, nativeTokenDetails)

    // bail if we couldn't figure out the decimals
    if (decimals === null) {
      log.debug('mybug the decimal on token was null', [])
      return
    }

    token.decimals = decimals
    // handleRepay prices repayFee with derivedETH, and a WETH borrow token may have no indexed pool to set it
    token.derivedETH = assetId == subgraphConfig.wrappedNativeAddress ? ONE_BD : ZERO_BD
    token.volume = ZERO_BD
    token.volumeUSD = ZERO_BD
    token.feesUSD = ZERO_BD
    token.untrackedVolumeUSD = ZERO_BD
    token.totalValueLocked = ZERO_BD
    token.totalValueLockedUSD = ZERO_BD
    token.totalValueLockedUSDUntracked = ZERO_BD
    token.txCount = ZERO_BI
    token.poolCount = ZERO_BI
    token.whitelistPools = []
    token.isKittycornLiquidity = false
  }

  let borrowAsset = BorrowAsset.load(assetId)
  if (borrowAsset === null) {
    borrowAsset = new BorrowAsset(assetId)
    borrowAsset.token = token.id
    borrowAsset.totalSupply = ZERO_BI
    borrowAsset.supplyAPY = ZERO_BI
    borrowAsset.borrowAPY = ZERO_BI
    borrowAsset.borrowFee = ZERO_BI
    borrowAsset.totalBorrowAmount = ZERO_BI
  }
  borrowAsset.allowBorrow = allowBorrow
  borrowAsset.borrowFee = borrowFee

  token.save()
  borrowAsset.save()
}

export class LiquidationFields {
  constructor(
    public positionId: BigInt,
    public tokenId: BigInt,
    public owner: Address,
    public ulToken: Address,
    public liquidatePrice: BigInt,
    public positionValue: BigInt,
    public liquidateRepayAmount: BigInt,
    public discountValue: BigInt,
    public surplusAmount: BigInt,
    public block: ethereum.Block,
    public txFrom: Address,
    public txHash: Bytes,
    public event: ethereum.Event,
  ) {}

  static fromLiquidatePosition(event: LiquidatePositionEvent): LiquidationFields {
    return new LiquidationFields(
      event.params.positionId,
      event.params.tokenId,
      event.params.owner,
      event.params.repayToken,
      event.params.liquidatePrice,
      event.params.positionValue,
      event.params.liquidateRepayAmount,
      event.params.liquidateFeeValue,
      event.params.surplusAmount,
      event.block,
      event.transaction.from,
      event.transaction.hash,
      event,
    )
  }

  static fromLiquidate(event: LiquidateEvent): LiquidationFields {
    return new LiquidationFields(
      event.params.positionId,
      event.params.tokenId,
      event.params.owner,
      event.params.ulToken,
      event.params.liquidatePrice,
      event.params.positionValue,
      event.params.liquidateRepayAmount,
      event.params.discountValue,
      event.params.surplusAmount,
      event.block,
      event.transaction.from,
      event.transaction.hash,
      event,
    )
  }
}

export function handleLiquidatePositionHelper(
  liquidation: LiquidationFields,
  subgraphConfig: SubgraphConfig = getSubgraphConfig(),
): void {
  removeBankHeldPosition(liquidation.tokenId, liquidation.block, subgraphConfig)
  recordStrategyLiquidation(
    liquidation.positionId,
    liquidation.event,
    liquidation.ulToken,
    liquidation.liquidateRepayAmount,
    liquidation.surplusAmount,
  )

  // concat tokenId and positionId
  const tokenId = liquidation.tokenId.toString()
  const positionId = liquidation.positionId.toString()

  const liquidityPosition = LiquidityPosition.load(tokenId)
  // a liquidation releases the whole margin, redeemed (WithdrawMargin) or in kind (LiquidateMarginShare)
  if (liquidityPosition !== null && !liquidityPosition.marginShare.isZero()) {
    liquidityPosition.marginShare = ZERO_BI
    liquidityPosition.save()
  }
  const position = Position.load(tokenId)

  if (position === null) {
    log.error('handleLiquidatePositionHelper: position not found for tokenId {}', [tokenId])
    return
  }

  if (liquidityPosition === null) {
    log.error('handleLiquidatePositionHelper: liquidityPosition not found for tokenId {}', [tokenId])
    return
  }

  const pool = Pool.load(liquidityPosition.pool)
  if (pool === null) {
    log.error('handleLiquidatePositionHelper: pool not found for poolId {}', [liquidityPosition.pool])
    return
  }

  const kittycornPositionManagerAddress = subgraphConfig.kittycornPositionManagerAddress
  const kittycornDayData = updateKittycornDayData(liquidation.block, kittycornPositionManagerAddress)

  let repayToken = Token.load(liquidation.ulToken.toHexString())
  if (repayToken === null) {
    repayToken = new Token(liquidation.ulToken.toHexString())
    repayToken.symbol = fetchTokenSymbol(
      liquidation.ulToken,
      subgraphConfig.tokenOverrides,
      subgraphConfig.nativeTokenDetails,
    )
    repayToken.name = fetchTokenName(
      liquidation.ulToken,
      subgraphConfig.tokenOverrides,
      subgraphConfig.nativeTokenDetails,
    )
    repayToken.totalSupply = fetchTokenTotalSupply(liquidation.ulToken)
    const decimals = fetchTokenDecimals(
      liquidation.ulToken,
      subgraphConfig.tokenOverrides,
      subgraphConfig.nativeTokenDetails,
    )

    // bail if we couldn't figure out the decimals
    if (decimals === null) {
      log.debug('mybug the decimal on repay token was null', [])
      return
    }

    repayToken.decimals = decimals
    repayToken.address = liquidation.ulToken.toHexString()
    repayToken.derivedETH = ZERO_BD
    repayToken.volume = ZERO_BD
    repayToken.volumeUSD = ZERO_BD
    repayToken.feesUSD = ZERO_BD
    repayToken.untrackedVolumeUSD = ZERO_BD
    repayToken.totalValueLocked = ZERO_BD
    repayToken.totalValueLockedUSD = ZERO_BD
    repayToken.totalValueLockedUSDUntracked = ZERO_BD
    repayToken.txCount = ZERO_BI
    repayToken.poolCount = ZERO_BI
    repayToken.whitelistPools = []
    repayToken.isKittycornLiquidity = false
  }

  // load token0 and token1
  const token0 = Token.load(pool.token0)
  const token1 = Token.load(pool.token1)

  if (token0 === null || token1 === null || repayToken === null) {
    log.error('handleLiquidatePositionHelper: token0 or token1 not found for poolId {}', [liquidityPosition.pool])
    return
  }

  const id = tokenId + '-' + positionId

  const decimalsToken = fetchTokenDecimals(
    liquidation.ulToken,
    subgraphConfig.tokenOverrides,
    subgraphConfig.nativeTokenDetails,
  )
  // bail if we couldn't figure out the decimals
  if (decimalsToken === null) {
    log.debug('mybug the decimal on token was null', [])
    return
  }

  // calculating repayValue with bigdecimal
  const repayValue = liquidation.liquidateRepayAmount
    .toBigDecimal()
    .times(liquidation.liquidatePrice.toBigDecimal())
    .div(exponentToBigDecimal(decimalsToken))

  const liqPosition = new LiquidatePosition(id)
  liqPosition.tokenId = liquidation.tokenId
  liqPosition.positionId = liquidation.positionId
  liqPosition.owner = liquidation.owner.toHexString()
  liqPosition.liquidator = liquidation.txFrom.toHexString()
  liqPosition.repayToken = repayToken.id
  liqPosition.liquidatePrice = liquidation.liquidatePrice
  liqPosition.positionValue = liquidation.positionValue
  liqPosition.repayValue = repayValue
  liqPosition.liquidateFeeValue = liquidation.discountValue
  // underlying surplus returned to the owner, not a protocol fee (see schema.graphql LiquidatePosition.surplusAmount)
  liqPosition.surplusAmount = liquidation.surplusAmount
  liqPosition.txHash = liquidation.txHash.toHexString()
  liqPosition.timestamp = liquidation.block.timestamp
  liqPosition.token0 = token0.id
  liqPosition.token1 = token1.id
  liqPosition.feeTier = pool.feeTier
  liqPosition.tickSpacing = pool.tickSpacing
  liqPosition.hooks = pool.hooks
  liqPosition.tickLower = liquidityPosition.tickLower
  liqPosition.tickUpper = liquidityPosition.tickUpper
  liqPosition.sqrtPrice = pool.sqrtPrice
  liqPosition.tick = ZERO_BI
  liqPosition.poolId = pool.id
  liqPosition.position = position.id

  position.isLiquidated = true
  position.isCollateral = false
  position.liquidatedOwner = liquidation.owner.toHexString()

  kittycornDayData.liquidateFeesUSD = kittycornDayData.liquidateFeesUSD.plus(
    liquidation.discountValue.toBigDecimal().div(AAVE_ORACLE_BASE_CURRENCY_UNIT),
  )

  const timestamp = liquidation.block.timestamp.toI32()

  const dayID = timestamp / 86400 // rounded
  const dayStartTimestamp = dayID * 86400

  let positionDaily = LiquidatePositionDaily.load(dayStartTimestamp.toString())
  if (positionDaily === null) {
    positionDaily = new LiquidatePositionDaily(dayStartTimestamp.toString())
    positionDaily.totalCount = ZERO_BI
    positionDaily.liquidateValueAccumulate = ZERO_BI
    positionDaily.liquidateFeeValueAccumulate = ZERO_BI
    positionDaily.surplusAmountAccumulate = ZERO_BI
  }
  positionDaily.totalCount = positionDaily.totalCount.plus(ONE_BI)
  positionDaily.liquidateValueAccumulate = positionDaily.liquidateValueAccumulate.plus(liqPosition.positionValue)
  positionDaily.liquidateFeeValueAccumulate = positionDaily.liquidateFeeValueAccumulate.plus(
    liqPosition.liquidateFeeValue,
  )
  positionDaily.surplusAmountAccumulate = positionDaily.surplusAmountAccumulate.plus(liqPosition.surplusAmount)

  position.save()
  kittycornDayData.save()
  liqPosition.save()
  positionDaily.save()
  repayToken.save()
}
