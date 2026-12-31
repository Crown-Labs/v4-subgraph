import { Address, BigInt, ethereum } from '@graphprotocol/graph-ts'
import {
  afterEach,
  assert,
  beforeEach,
  clearStore,
  createMockedFunction,
  dataSourceMock,
  describe,
  newMockEvent,
  test,
} from 'matchstick-as'

import {
  handleBorrowHelper,
  handleCollateralEnableDisable,
  handleCollectPositionFeesHelper,
  handleLiquidatePositionHelper,
  handleMarginChange,
  handleRepayHelper,
  LiquidationFields,
} from '../../src/mappings/bank'
import {
  handleStrategyAddLiquidityHelper,
  handleStrategyChargeExecutionLossHelper,
  handleStrategyRebalanceHelper,
  handleStrategyRemoveLiquidityHelper,
  handleStrategyResetExecutionLossHelper,
  handleStrategyReturnCashHelper,
  handleStrategySwapCashHelper,
  handleStrategyVaultAccrueFeesHelper,
  handleStrategyVaultCancelRedeemHelper,
  handleStrategyVaultDepositHelper,
  handleStrategyVaultFundRedeemHelper,
  handleStrategyVaultFundStrategyHelper,
  handleStrategyVaultHourlySnapshotHelper,
  handleStrategyVaultInit,
  handleStrategyVaultInitHelper,
  handleStrategyVaultRealizePerformanceFeeHelper,
  handleStrategyVaultRedeemRequestHelper,
  handleStrategyVaultSetPausedHelper,
  handleStrategyVaultTransferHelper,
  handleStrategyVaultWithdrawHelper,
} from '../../src/mappings/strategy'
import {
  Borrow,
  CollectPositionFees,
  DepositMargin,
  EnableCollateral,
  Liquidate,
  Repay,
} from '../../src/types/KittycornBank/KittycornBank'
import {
  BankPosition,
  LiquidityPosition,
  Position,
  StrategyAccount,
  StrategyActivity,
  StrategyVault,
  StrategyVaultHourData,
} from '../../src/types/schema'
import {
  AddLiquidity,
  ChargeExecutionLoss,
  Rebalance,
  RemoveLiquidity,
  ResetExecutionLoss,
  ReturnCash,
  SwapCash,
} from '../../src/types/templates/KittycornStrategy/KittycornStrategy'
import {
  AccrueFees,
  CancelRedeem,
  Deposit,
  FundRedeem,
  FundStrategy,
  RealizePerformanceFee,
  RedeemRequest,
  SetPaused,
  Transfer,
  Withdraw,
} from '../../src/types/templates/KittycornVault/KittycornVault'
import { SubgraphConfig } from '../../src/utils/chains'
import { ZERO_BI } from '../../src/utils/constants'
import {
  createAndStoreTestPool,
  createAndStoreTestToken,
  testConfig,
  USDC_MAINNET_FIXTURE,
  USDC_WETH_05_MAINNET_POOL_FIXTURE,
  USDC_WETH_POOL_ID,
  WETH_MAINNET_FIXTURE,
} from './constants'

// The kcETHHEDGE shape: USDC deposits (6 decimals), 12-decimal shares, WETH exposure, a tWETH/tUSDC collateral pool.
const VAULT = '0x107dae3378d08f71e98309f70dd382641cd22220'
const STRATEGY = '0xd4a54f787ec2688c47082d4c81354d665bd5d07a'
const USDC = '0xba50cd2a20f6da35d788639e581bca8d0b5d4d5f'
const WETH = '0x4200000000000000000000000000000000000006'
const TUSDC = '0x1dd864b33cbcf1020f2e72cd1da9aad44959ff3e'
const TWETH = '0x2bbe1dd2301f89680d12ea26087c298c093e739c'
const ALICE = '0xa11ce00000000000000000000000000000000001'
const BOB = '0xb0b0000000000000000000000000000000000002'
const ZERO = '0x0000000000000000000000000000000000000000'

// the debt token of the liquidation test: the WETH of the fixture pool the test positions sit in
const DEBT_TOKEN = WETH_MAINNET_FIXTURE.address

const VAULT_ADDRESS = Address.fromString(VAULT)
const STRATEGY_ADDRESS = Address.fromString(STRATEGY)
// an hour boundary, so the rows of one test fall in known hours
const HOUR_START = 1765000800
const HOUR_INDEX = HOUR_START / 3600
const HOUR_ID = VAULT + '-' + HOUR_INDEX.toString()
const NEXT_HOUR_ID = VAULT + '-' + (HOUR_INDEX + 1).toString()

function strategyConfig(): SubgraphConfig {
  const config = testConfig()
  config.strategyVaults = [[VAULT, STRATEGY]]
  config.tokenizes = [
    [TWETH, WETH],
    [TUSDC, USDC],
  ]
  return config
}

const CONFIG = strategyConfig()
const BANK = Address.fromString(CONFIG.kittycornBankAddress)

let logIndex = 0
let now = HOUR_START

// Every event gets its own log index (one StrategyActivity each) at the current test time.
function meta(address: Address): ethereum.Event {
  const event = newMockEvent()
  event.address = address
  event.logIndex = BigInt.fromI32(logIndex++)
  event.block.timestamp = BigInt.fromI32(now)
  event.block.number = BigInt.fromI32(now / 2)
  return event
}

function activityId(event: ethereum.Event): string {
  return event.transaction.hash.toHexString() + '-' + event.logIndex.toString()
}

function address(value: string): ethereum.Value {
  return ethereum.Value.fromAddress(Address.fromString(value))
}

function uint(value: string): ethereum.Value {
  return ethereum.Value.fromUnsignedBigInt(BigInt.fromString(value))
}

function mockVaultStatics(): void {
  createMockedFunction(VAULT_ADDRESS, 'symbol', 'symbol():(string)').returns([ethereum.Value.fromString('kcETHHEDGE')])
  createMockedFunction(VAULT_ADDRESS, 'name', 'name():(string)').returns([
    ethereum.Value.fromString('Kittycorn ETH Downtrend Hedge'),
  ])
  createMockedFunction(VAULT_ADDRESS, 'decimals', 'decimals():(uint8)').returns([uint('12')])
  createMockedFunction(VAULT_ADDRESS, 'asset', 'asset():(address)').returns([address(USDC)])
  createMockedFunction(VAULT_ADDRESS, 'strategy', 'strategy():(address)').returns([address(STRATEGY)])
  const pool = changetype<ethereum.Tuple>([
    address(TWETH),
    address(TUSDC),
    uint('500'),
    ethereum.Value.fromI32(10),
    address(ZERO),
  ])
  const config = changetype<ethereum.Tuple>([
    ethereum.Value.fromAddress(BANK),
    address(USDC),
    address(WETH),
    ethereum.Value.fromTuple(pool),
    ethereum.Value.fromI32(-887270),
    ethereum.Value.fromI32(887270),
    uint('8000'),
    uint('200'),
    uint('500'),
    uint('500'),
  ])
  createMockedFunction(
    STRATEGY_ADDRESS,
    'config',
    'config():((address,address,address,(address,address,uint24,int24,address),int24,int24,uint16,uint16,uint16,uint16))',
  ).returns([ethereum.Value.fromTuple(config)])
  createMockedFunction(Address.fromString(USDC), 'decimals', 'decimals():(uint32)').returns([uint('6')])
  createMockedFunction(Address.fromString(WETH), 'decimals', 'decimals():(uint32)').returns([uint('18')])
}

// What the strategy and the Bank answer before the strategy has invested: read once by the event that opens an hour
// row.
function mockIdlePosition(): void {
  mockBalance('0', '0', '0')
  mockLpBalance('0', '0')
  mockOraclePrice(USDC, '100000000')
  mockOraclePrice(WETH, '145400000000')
}

function mockNotDeployed(): void {
  createMockedFunction(VAULT_ADDRESS, 'symbol', 'symbol():(string)').reverts()
}

function mockTotals(totalAssets: string, totalSupply: string): void {
  createMockedFunction(VAULT_ADDRESS, 'totalAssets', 'totalAssets():(uint256)').returns([uint(totalAssets)])
  createMockedFunction(VAULT_ADDRESS, 'totalSupply', 'totalSupply():(uint256)').returns([uint(totalSupply)])
}

function mockBalance(grossAsset: string, debtAsset: string, exposure: string): void {
  createMockedFunction(STRATEGY_ADDRESS, 'getBalance', 'getBalance():(uint256,uint256,int256)').returns([
    uint(grossAsset),
    uint(debtAsset),
    ethereum.Value.fromSignedBigInt(BigInt.fromString(exposure)),
  ])
}

function mockLpBalance(amount0: string, amount1: string): void {
  createMockedFunction(STRATEGY_ADDRESS, 'getLpBalance', 'getLpBalance():(uint256,uint256)').returns([
    uint(amount0),
    uint(amount1),
  ])
}

function mockOraclePrice(token: string, price: string): void {
  createMockedFunction(BANK, 'getOraclePrice', 'getOraclePrice(address):(uint256)')
    .withArgs([address(token)])
    .returns([uint(price)])
}

// A stale price: the Bank rejects it, so the vault cannot value itself and the strategy cannot value its position.
function mockStaleOracle(): void {
  createMockedFunction(VAULT_ADDRESS, 'totalAssets', 'totalAssets():(uint256)').reverts()
  createMockedFunction(STRATEGY_ADDRESS, 'getBalance', 'getBalance():(uint256,uint256,int256)').reverts()
  createMockedFunction(STRATEGY_ADDRESS, 'getLpBalance', 'getLpBalance():(uint256,uint256)').reverts()
  createMockedFunction(BANK, 'getOraclePrice', 'getOraclePrice(address):(uint256)')
    .withArgs([address(USDC)])
    .reverts()
  createMockedFunction(BANK, 'getOraclePrice', 'getOraclePrice(address):(uint256)')
    .withArgs([address(WETH)])
    .reverts()
}

function init(): void {
  handleStrategyVaultInitHelper(CONFIG)
}

function poll(): void {
  const block = newMockEvent().block
  block.timestamp = BigInt.fromI32(now)
  block.number = BigInt.fromI32(now / 2)
  handleStrategyVaultHourlySnapshotHelper(block, CONFIG)
}

function transfer(from: string, to: string, value: string): void {
  const e = meta(VAULT_ADDRESS)
  handleStrategyVaultTransferHelper(
    new Transfer(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('from', address(from)),
        new ethereum.EventParam('to', address(to)),
        new ethereum.EventParam('value', uint(value)),
      ],
      e.receipt,
    ),
    CONFIG,
  )
}

function accrueFees(managementShare: string, totalAssets: string, totalSupply: string): void {
  const e = meta(VAULT_ADDRESS)
  handleStrategyVaultAccrueFeesHelper(
    new AccrueFees(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('managementShare', uint(managementShare)),
        new ethereum.EventParam('totalAssets', uint(totalAssets)),
        new ethereum.EventParam('totalSupply', uint(totalSupply)),
      ],
      e.receipt,
    ),
    CONFIG,
  )
}

function depositEvent(owner: string, assets: string, shares: string): string {
  const e = meta(VAULT_ADDRESS)
  handleStrategyVaultDepositHelper(
    new Deposit(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('sender', address(owner)),
        new ethereum.EventParam('owner', address(owner)),
        new ethereum.EventParam('assets', uint(assets)),
        new ethereum.EventParam('shares', uint(shares)),
      ],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

// A deposit as the vault emits it: AccrueFees with the totals before the mint, the mint, then Deposit.
function deposit(owner: string, assets: string, shares: string, assetsBefore: string, supplyBefore: string): string {
  accrueFees('0', assetsBefore, supplyBefore)
  transfer(ZERO, owner, shares)
  return depositEvent(owner, assets, shares)
}

function redeemRequestEvent(controller: string, owner: string, shares: string): string {
  const e = meta(VAULT_ADDRESS)
  handleStrategyVaultRedeemRequestHelper(
    new RedeemRequest(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('controller', address(controller)),
        new ethereum.EventParam('owner', address(owner)),
        new ethereum.EventParam('requestId', uint('0')),
        new ethereum.EventParam('sender', address(owner)),
        new ethereum.EventParam('shares', uint(shares)),
      ],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

// A request as the vault emits it: the shares go into the vault's own address, then RedeemRequest.
function requestRedeem(controller: string, owner: string, shares: string): string {
  transfer(owner, VAULT, shares)
  return redeemRequestEvent(controller, owner, shares)
}

// A cancellation: the escrowed shares go to the receiver, then CancelRedeem.
function cancelRedeem(controller: string, receiver: string, share: string): string {
  transfer(VAULT, receiver, share)
  const e = meta(VAULT_ADDRESS)
  handleStrategyVaultCancelRedeemHelper(
    new CancelRedeem(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('controller', address(controller)),
        new ethereum.EventParam('receiver', address(receiver)),
        new ethereum.EventParam('share', uint(share)),
      ],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

function fundRedeemEvent(controller: string, share: string, amount: string): string {
  const e = meta(VAULT_ADDRESS)
  handleStrategyVaultFundRedeemHelper(
    new FundRedeem(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('controller', address(controller)),
        new ethereum.EventParam('share', uint(share)),
        new ethereum.EventParam('amount', uint(amount)),
      ],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

// A funding as the vault emits it: AccrueFees with the totals before the burn, the burn from escrow, FundRedeem.
function fundRedeem(
  controller: string,
  share: string,
  amount: string,
  assetsBefore: string,
  supplyBefore: string,
): string {
  accrueFees('0', assetsBefore, supplyBefore)
  transfer(VAULT, ZERO, share)
  return fundRedeemEvent(controller, share, amount)
}

function claim(controller: string, receiver: string, assets: string, shares: string): string {
  const e = meta(VAULT_ADDRESS)
  handleStrategyVaultWithdrawHelper(
    new Withdraw(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('sender', address(controller)),
        new ethereum.EventParam('receiver', address(receiver)),
        new ethereum.EventParam('owner', address(controller)),
        new ethereum.EventParam('assets', uint(assets)),
        new ethereum.EventParam('shares', uint(shares)),
      ],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

function fundStrategy(amount: string): string {
  const e = meta(VAULT_ADDRESS)
  handleStrategyVaultFundStrategyHelper(
    new FundStrategy(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [new ethereum.EventParam('amount', uint(amount))],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

function setPaused(value: boolean): string {
  const e = meta(VAULT_ADDRESS)
  handleStrategyVaultSetPausedHelper(
    new SetPaused(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [new ethereum.EventParam('paused', ethereum.Value.fromBoolean(value))],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

// AddLiquidity and RemoveLiquidity carry the same params.
function liquidityParams(positionId: string, tokenId: string, liquidity: string): ethereum.EventParam[] {
  return [
    new ethereum.EventParam('positionId', uint(positionId)),
    new ethereum.EventParam('tokenId', uint(tokenId)),
    new ethereum.EventParam('liquidity', uint(liquidity)),
  ]
}

function addLiquidity(strategy: string, positionId: string, tokenId: string, liquidity: string): string {
  const e = meta(Address.fromString(strategy))
  handleStrategyAddLiquidityHelper(
    new AddLiquidity(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      liquidityParams(positionId, tokenId, liquidity),
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

function removeLiquidity(strategy: string, positionId: string, tokenId: string, liquidity: string): string {
  const e = meta(Address.fromString(strategy))
  handleStrategyRemoveLiquidityHelper(
    new RemoveLiquidity(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      liquidityParams(positionId, tokenId, liquidity),
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

function rebalance(isIncrease: boolean, amount: string, previousExposure: string): string {
  const e = meta(STRATEGY_ADDRESS)
  handleStrategyRebalanceHelper(
    new Rebalance(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('isIncrease', ethereum.Value.fromBoolean(isIncrease)),
        new ethereum.EventParam('amount', uint(amount)),
        new ethereum.EventParam(
          'previousExposure',
          ethereum.Value.fromSignedBigInt(BigInt.fromString(previousExposure)),
        ),
      ],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

function returnCash(amount: string): string {
  const e = meta(STRATEGY_ADDRESS)
  handleStrategyReturnCashHelper(
    new ReturnCash(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [new ethereum.EventParam('amount', uint(amount))],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

function swapCash(tokenIn: string, tokenOut: string, amountIn: string, amountOut: string): string {
  const e = meta(STRATEGY_ADDRESS)
  handleStrategySwapCashHelper(
    new SwapCash(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('tokenIn', address(tokenIn)),
        new ethereum.EventParam('tokenOut', address(tokenOut)),
        new ethereum.EventParam('amountIn', uint(amountIn)),
        new ethereum.EventParam('amountOut', uint(amountOut)),
      ],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

function chargeExecutionLoss(amount: string, lossRatio: string): string {
  const e = meta(STRATEGY_ADDRESS)
  handleStrategyChargeExecutionLossHelper(
    new ChargeExecutionLoss(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [new ethereum.EventParam('amount', uint(amount)), new ethereum.EventParam('lossRatio', uint(lossRatio))],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

function resetExecutionLoss(previousLossRatio: string): string {
  const e = meta(STRATEGY_ADDRESS)
  handleStrategyResetExecutionLossHelper(
    new ResetExecutionLoss(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [new ethereum.EventParam('previousLossRatio', uint(previousLossRatio))],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

// ───── Bank events ─────

function borrow(positionId: string, ulToken: string, amount: string): string {
  const e = meta(BANK)
  handleBorrowHelper(
    new Borrow(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('positionId', uint(positionId)),
        new ethereum.EventParam('ulToken', address(ulToken)),
        new ethereum.EventParam('amount', uint(amount)),
      ],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

function repay(positionId: string, ulToken: string, amount: string): string {
  const e = meta(BANK)
  handleRepayHelper(
    new Repay(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('positionId', uint(positionId)),
        new ethereum.EventParam('ulToken', address(ulToken)),
        new ethereum.EventParam('amount', uint(amount)),
        new ethereum.EventParam('fee', uint('0')),
      ],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

// DepositMargin and WithdrawMargin carry the same params and share one handler.
function margin(positionId: string, ulToken: string, amount: string, share: string, isDeposit: boolean): string {
  const e = meta(BANK)
  handleMarginChange(
    new DepositMargin(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('positionId', uint(positionId)),
        new ethereum.EventParam('ulToken', address(ulToken)),
        new ethereum.EventParam('amount', uint(amount)),
        new ethereum.EventParam('share', uint(share)),
      ],
      e.receipt,
    ),
    isDeposit,
  )
  return activityId(e)
}

function collectFees(positionId: string, tokenId: string, amount0: string, amount1: string): string {
  const e = meta(BANK)
  handleCollectPositionFeesHelper(
    new CollectPositionFees(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('positionId', uint(positionId)),
        new ethereum.EventParam('tokenId', uint(tokenId)),
        new ethereum.EventParam('amount0', uint(amount0)),
        new ethereum.EventParam('amount1', uint(amount1)),
      ],
      e.receipt,
    ),
    CONFIG,
  )
  return activityId(e)
}

function collateral(positionId: string, tokenId: string, owner: string, enabled: boolean): void {
  const e = meta(BANK)
  handleCollateralEnableDisable(
    new EnableCollateral(
      e.address,
      e.logIndex,
      e.transactionLogIndex,
      e.logType,
      e.block,
      e.transaction,
      [
        new ethereum.EventParam('positionId', uint(positionId)),
        new ethereum.EventParam('tokenId', uint(tokenId)),
        new ethereum.EventParam('owner', address(owner)),
      ],
      e.receipt,
    ),
    enabled,
    CONFIG,
  )
}

function liquidate(positionId: string, tokenId: string, owner: string, repayAmount: string, surplus: string): string {
  const e = meta(BANK)
  handleLiquidatePositionHelper(
    LiquidationFields.fromLiquidate(
      new Liquidate(
        e.address,
        e.logIndex,
        e.transactionLogIndex,
        e.logType,
        e.block,
        e.transaction,
        [
          new ethereum.EventParam('positionId', uint(positionId)),
          new ethereum.EventParam('tokenId', uint(tokenId)),
          new ethereum.EventParam('owner', address(owner)),
          new ethereum.EventParam('ulToken', address(DEBT_TOKEN)),
          new ethereum.EventParam('liquidatePrice', uint('300000000000')),
          new ethereum.EventParam('positionValue', uint('5000000000')),
          new ethereum.EventParam('liquidateRepayAmount', uint(repayAmount)),
          new ethereum.EventParam('discountValue', uint('500000000')),
          new ethereum.EventParam('surplusAmount', uint(surplus)),
        ],
        e.receipt,
      ),
    ),
    CONFIG,
  )
  return activityId(e)
}

// What the NFT's mint, EnableCollateral and the pool's ModifyLiquidity leave behind for a position: the Position, the
// positionId lookup, and the LiquidityPosition the margin and collected fees are kept on.
function bankPosition(positionId: string, tokenId: string, owner: string): void {
  const nft = new Position(tokenId)
  nft.tokenId = BigInt.fromString(tokenId)
  nft.owner = owner
  nft.origin = owner
  nft.createdAtTimestamp = ZERO_BI
  nft.isLiquidated = false
  nft.isCollateral = true
  nft.isMigrated = false
  nft.save()

  const position = new BankPosition(positionId)
  position.positionId = BigInt.fromString(positionId)
  position.tokenId = BigInt.fromString(tokenId)
  position.owner = owner
  position.save()

  const liquidityPosition = new LiquidityPosition(tokenId)
  liquidityPosition.tokenId = BigInt.fromString(tokenId)
  liquidityPosition.pool = USDC_WETH_POOL_ID
  liquidityPosition.tickLower = ZERO_BI
  liquidityPosition.tickUpper = ZERO_BI
  liquidityPosition.liquidity = BigInt.fromI32(1000)
  liquidityPosition.borrowAmount = ZERO_BI
  liquidityPosition.marginShare = ZERO_BI
  liquidityPosition.collectedFees0 = ZERO_BI
  liquidityPosition.collectedFees1 = ZERO_BI
  liquidityPosition.save()
}

function vault(): StrategyVault {
  return StrategyVault.load(VAULT)!
}

function activity(id: string): StrategyActivity {
  return StrategyActivity.load(id)!
}

function accountId(account: string): string {
  return VAULT + '-' + account
}

// The strategy's first addLiquidity: it opens Bank position 1 on NFT 4.
function openVaultPosition(): void {
  bankPosition('1', '4', STRATEGY)
  addLiquidity(STRATEGY, '1', '4', '443491333938')
}

describe('strategy vault templates', () => {
  afterEach(() => {
    clearStore()
  })

  test('the init handler watches every configured vault and strategy account', () => {
    init()

    assert.dataSourceCount('KittycornVault', 1)
    assert.dataSourceExists('KittycornVault', VAULT)
    assert.dataSourceCount('KittycornStrategy', 1)
    assert.dataSourceExists('KittycornStrategy', STRATEGY)
    assert.fieldEquals('StrategyAccount', STRATEGY, 'vault', VAULT)
    assert.assertNull(StrategyAccount.load(STRATEGY)!.lastHourData)
    // nothing was read: the vaults are not deployed at the Bank's start block
    assert.entityCount('StrategyVault', 0)
  })

  test('a network without strategy vaults writes nothing', () => {
    handleStrategyVaultInitHelper(testConfig())
    handleStrategyVaultHourlySnapshotHelper(newMockEvent().block, testConfig())

    assert.entityCount('StrategyAccount', 0)
    assert.entityCount('StrategyVault', 0)
  })
})

describe('strategy vault hourly poll', () => {
  beforeEach(() => {
    logIndex = 0
    now = HOUR_START
    init()
  })

  afterEach(() => {
    clearStore()
  })

  test('a vault that is not deployed yet gets no row of any kind', () => {
    mockNotDeployed()

    poll()

    assert.entityCount('StrategyVault', 0)
    assert.entityCount('StrategyVaultHourData', 0)
  })

  test('a deployed vault without shares gets its StrategyVault row and no hour row', () => {
    mockVaultStatics()

    poll()

    assert.fieldEquals('StrategyVault', VAULT, 'strategy', STRATEGY)
    assert.fieldEquals('StrategyVault', VAULT, 'symbol', 'kcETHHEDGE')
    assert.fieldEquals('StrategyVault', VAULT, 'name', 'Kittycorn ETH Downtrend Hedge')
    assert.fieldEquals('StrategyVault', VAULT, 'decimals', '12')
    assert.fieldEquals('StrategyVault', VAULT, 'asset', USDC)
    assert.fieldEquals('StrategyVault', VAULT, 'assetDecimals', '6')
    assert.fieldEquals('StrategyVault', VAULT, 'marketToken', WETH)
    assert.fieldEquals('StrategyVault', VAULT, 'marketDecimals', '18')
    assert.fieldEquals('StrategyVault', VAULT, 'launchedAtTimestamp', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'totalSupply', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'sharePrice', '1')
    assert.fieldEquals('StrategyVault', VAULT, 'positionId', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'holderCount', '0')
    assert.entityCount('StrategyVaultHourData', 0)
  })

  test('a vault with shares gets the hour row from the chain', () => {
    mockVaultStatics()
    mockIdlePosition()
    deposit(ALICE, '42785327', '42785327000000', '0', '0')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'grossAsset', '0')
    mockTotals('42694061', '42785327189939')
    mockBalance('51242100', '17250326', '-11766237169413390')
    mockLpBalance('11767054535584069', '17114130')
    mockOraclePrice(USDC, '100000000')
    mockOraclePrice(WETH, '145400000000')

    poll()

    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '42694061')
    assert.fieldEquals('StrategyVault', VAULT, 'totalSupply', '42785327189939')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'vault', VAULT)
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'periodStartUnix', HOUR_START.toString())
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'timestamp', now.toString())
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'totalAssets', '42694061')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'totalSupply', '42785327189939')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'grossAsset', '51242100')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'debtAsset', '17250326')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'exposure', '-11766237169413390')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'lpAmount0', '11767054535584069')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'lpAmount1', '17114130')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'assetPriceUSD', '1')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'marketPriceUSD', '1454')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'navAvailable', 'true')
    // 42.694061 USDC over 42.785327189939 shares
    const row = StrategyVaultHourData.load(HOUR_ID)!
    assert.stringEquals(row.sharePrice.toString().slice(0, 9), '0.9978668')
    assert.stringEquals(vault().sharePrice.toString(), row.sharePrice.toString())
    assert.stringEquals(StrategyAccount.load(STRATEGY)!.lastHourData!, HOUR_ID)
  })

  test('a stale price marks the next row and keeps the last good values', () => {
    mockVaultStatics()
    mockIdlePosition()
    deposit(ALICE, '42785327', '42785327000000', '0', '0')
    mockTotals('42694061', '42785327189939')
    mockBalance('51242100', '17250326', '-11766237169413390')
    mockLpBalance('11767054535584069', '17114130')
    mockOraclePrice(USDC, '100000000')
    mockOraclePrice(WETH, '145400000000')
    poll()

    now += 3600
    mockStaleOracle()
    poll()

    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'navAvailable', 'false')
    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'totalAssets', '42694061')
    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'totalSupply', '42785327189939')
    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'grossAsset', '51242100')
    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'debtAsset', '17250326')
    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'exposure', '-11766237169413390')
    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'lpAmount0', '11767054535584069')
    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'assetPriceUSD', '0')
    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'marketPriceUSD', '0')
    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'timestamp', now.toString())
    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '42694061')
    // the first hour's row is untouched
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'navAvailable', 'true')
    assert.stringEquals(StrategyAccount.load(STRATEGY)!.lastHourData!, NEXT_HOUR_ID)
  })
})

describe('strategy vault events', () => {
  beforeEach(() => {
    logIndex = 0
    now = HOUR_START
    init()
    mockVaultStatics()
    mockIdlePosition()
  })

  afterEach(() => {
    clearStore()
  })

  test('the first deposit: AccrueFees reports an empty vault, then the mint and Deposit set the totals', () => {
    accrueFees('0', '0', '0')

    // an empty pair is not a share price: no hour row, price stays 1
    assert.fieldEquals('StrategyVault', VAULT, 'sharePrice', '1')
    assert.entityCount('StrategyVaultHourData', 0)

    transfer(ZERO, ALICE, '42785327000000')
    const id = depositEvent(ALICE, '42785327', '42785327000000')

    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '42785327')
    assert.fieldEquals('StrategyVault', VAULT, 'totalSupply', '42785327000000')
    assert.fieldEquals('StrategyVault', VAULT, 'sharePrice', '1')
    assert.fieldEquals('StrategyVault', VAULT, 'launchedAtTimestamp', HOUR_START.toString())
    assert.fieldEquals('StrategyVault', VAULT, 'launchedAtBlock', (HOUR_START / 2).toString())
    assert.fieldEquals('StrategyVault', VAULT, 'holderCount', '1')
    assert.fieldEquals('StrategyVault', VAULT, 'txCount', '1')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'account', ALICE)
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'shares', '42785327000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'depositedAsset', '42785327')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'firstDepositTimestamp', HOUR_START.toString())
    assert.fieldEquals('StrategyActivity', id, 'type', 'DEPOSIT')
    assert.fieldEquals('StrategyActivity', id, 'vault', VAULT)
    assert.fieldEquals('StrategyActivity', id, 'account', ALICE)
    assert.fieldEquals('StrategyActivity', id, 'token', USDC)
    assert.fieldEquals('StrategyActivity', id, 'amount', '42785327')
    assert.fieldEquals('StrategyActivity', id, 'shares', '42785327000000')
    assert.fieldEquals('StrategyActivity', id, 'timestamp', HOUR_START.toString())
    assert.assertTrue(activity(id).tokenOut === null)
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'totalAssets', '42785327')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'totalSupply', '42785327000000')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'sharePrice', '1')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'navAvailable', 'true')
    // the event that opens the hour's row reads the position and the prices once
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'grossAsset', '0')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'assetPriceUSD', '1')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'marketPriceUSD', '1454')
  })

  test('realized fees and net user proceeds leave backing once in their own asset units', () => {
    deposit(ALICE, '100', '100000000', '0', '0')
    requestRedeem(ALICE, ALICE, '50000000')
    const e = meta(VAULT_ADDRESS)
    handleStrategyVaultRealizePerformanceFeeHelper(
      new RealizePerformanceFee(
        e.address,
        e.logIndex,
        e.transactionLogIndex,
        e.logType,
        e.block,
        e.transaction,
        [
          new ethereum.EventParam('controller', address(ALICE)),
          new ethereum.EventParam('recipient', address(BOB)),
          new ethereum.EventParam('amount', uint('3')),
        ],
        e.receipt,
      ),
      CONFIG,
    )
    transfer(VAULT, ZERO, '50000000')
    fundRedeemEvent(ALICE, '50000000', '47')
    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '50')
    assert.fieldEquals('StrategyVault', VAULT, 'reservedAsset', '47')
    assert.fieldEquals('StrategyVault', VAULT, 'cumulativePerformanceFeeAssets', '3')
  })

  test('a later deposit: AccrueFees reports the totals before the mint, and the fee shares it minted', () => {
    deposit(ALICE, '100000000', '100000000000000', '0', '0')
    now += 600
    // the strategy has invested since; later events of the hour refresh the totals and read nothing
    mockBalance('51242100', '17250326', '900000000000000')

    // fee shares are minted to the recipient before AccrueFees, which counts them in its totalSupply
    transfer(ZERO, BOB, '2000000000')
    accrueFees('2000000000', '102000000', '100002000000000')

    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '102000000')
    assert.fieldEquals('StrategyVault', VAULT, 'totalSupply', '100002000000000')
    assert.fieldEquals('StrategyVault', VAULT, 'cumulativeManagementFeeShare', '2000000000')
    const priceBefore = vault().sharePrice.toString()
    assert.stringEquals(priceBefore.slice(0, 10), '1.01997960')
    assert.stringEquals(StrategyVaultHourData.load(HOUR_ID)!.sharePrice.toString(), priceBefore)

    transfer(ZERO, ALICE, '49020588000000')
    depositEvent(ALICE, '50000000', '49020588000000')

    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '152000000')
    assert.fieldEquals('StrategyVault', VAULT, 'totalSupply', '149022588000000')
    // the deposit bought in at the share price: the price does not jump
    assert.stringEquals(vault().sharePrice.toString().slice(0, 8), '1.019979')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'totalAssets', '152000000')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'totalSupply', '149022588000000')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'timestamp', now.toString())
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'grossAsset', '0')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'depositedAsset', '150000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'firstDepositTimestamp', HOUR_START.toString())
    assert.fieldEquals('StrategyVaultAccount', accountId(BOB), 'shares', '2000000000')
    assert.fieldEquals('StrategyVault', VAULT, 'launchedAtTimestamp', HOUR_START.toString())
    assert.fieldEquals('StrategyVault', VAULT, 'holderCount', '2')
  })

  test('funding a request: AccrueFees reports the totals before the burn (kcETHLONG seed values)', () => {
    deposit(ALICE, '42785330', '42785330000000', '0', '0')
    requestRedeem(ALICE, ALICE, '8557066000000')
    now += 60

    transfer(ZERO, BOB, '162805')
    accrueFees('162805', '42487122', '42785330162805')
    transfer(VAULT, ZERO, '4278533000000')
    const id = fundRedeemEvent(ALICE, '4278533000000', '4248712')

    // the chain after the transaction: totalSupply 38506797162805, and the funded cash has left the vault's value
    assert.fieldEquals('StrategyVault', VAULT, 'totalSupply', '38506797162805')
    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '38238410')
    assert.fieldEquals('StrategyVault', VAULT, 'reservedAsset', '4248712')
    assert.fieldEquals('StrategyVault', VAULT, 'pendingRedeemShare', '4278533000000')
    assert.fieldEquals('StrategyVault', VAULT, 'pendingRequestCount', '1')
    assert.fieldEquals('StrategyVault', VAULT, 'cumulativeManagementFeeShare', '162805')
    // 0.99303 before the burn and after it
    assert.stringEquals(vault().sharePrice.toString().slice(0, 7), '0.99303')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'totalSupply', '38506797162805')
    assert.fieldEquals('StrategyVaultHourData', HOUR_ID, 'totalAssets', '38238410')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'shares', '34228264000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'pendingShare', '4278533000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'claimableShare', '4278533000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'claimableAsset', '4248712')
    assert.fieldEquals('StrategyActivity', id, 'type', 'REDEEM_FUND')
    assert.fieldEquals('StrategyActivity', id, 'account', ALICE)
    assert.fieldEquals('StrategyActivity', id, 'token', USDC)
    assert.fieldEquals('StrategyActivity', id, 'amount', '4248712')
    assert.fieldEquals('StrategyActivity', id, 'shares', '4278533000000')
  })

  test('an account through its life: deposit, request, partial funding, cancel of the rest, claim, transfer', () => {
    deposit(ALICE, '100000000', '100000000000000', '0', '0')

    now += 100
    const requestId = requestRedeem(ALICE, ALICE, '40000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'shares', '60000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'pendingShare', '40000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'lastRequestTimestamp', now.toString())
    assert.fieldEquals('StrategyVault', VAULT, 'pendingRedeemShare', '40000000000000')
    assert.fieldEquals('StrategyVault', VAULT, 'pendingRequestCount', '1')
    // the request moved shares into escrow, not out of the vault
    assert.fieldEquals('StrategyVault', VAULT, 'totalSupply', '100000000000000')
    assert.fieldEquals('StrategyActivity', requestId, 'type', 'REDEEM_REQUEST')
    assert.fieldEquals('StrategyActivity', requestId, 'account', ALICE)
    assert.fieldEquals('StrategyActivity', requestId, 'shares', '40000000000000')
    assert.assertTrue(activity(requestId).token === null)

    now += 100
    fundRedeem(ALICE, '15000000000000', '15000000', '100000000', '100000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'pendingShare', '25000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'claimableShare', '15000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'claimableAsset', '15000000')
    assert.fieldEquals('StrategyVault', VAULT, 'totalSupply', '85000000000000')
    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '85000000')
    assert.fieldEquals('StrategyVault', VAULT, 'reservedAsset', '15000000')
    assert.fieldEquals('StrategyVault', VAULT, 'pendingRedeemShare', '25000000000000')
    assert.fieldEquals('StrategyVault', VAULT, 'pendingRequestCount', '1')

    now += 100
    const cancelId = cancelRedeem(ALICE, ALICE, '25000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'shares', '85000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'pendingShare', '0')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'lastRequestTimestamp', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'pendingRedeemShare', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'pendingRequestCount', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'totalSupply', '85000000000000')
    assert.fieldEquals('StrategyActivity', cancelId, 'type', 'REDEEM_CANCEL')
    assert.fieldEquals('StrategyActivity', cancelId, 'shares', '25000000000000')

    now += 100
    const claimId = claim(ALICE, ALICE, '15000000', '15000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'claimableShare', '0')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'claimableAsset', '0')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'claimedAsset', '15000000')
    assert.fieldEquals('StrategyVault', VAULT, 'reservedAsset', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '85000000')
    assert.fieldEquals('StrategyActivity', claimId, 'type', 'CLAIM')
    assert.fieldEquals('StrategyActivity', claimId, 'account', ALICE)
    assert.fieldEquals('StrategyActivity', claimId, 'token', USDC)
    assert.fieldEquals('StrategyActivity', claimId, 'amount', '15000000')
    assert.fieldEquals('StrategyActivity', claimId, 'shares', '15000000000000')

    transfer(ALICE, BOB, '85000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'shares', '0')
    assert.fieldEquals('StrategyVaultAccount', accountId(BOB), 'shares', '85000000000000')
    // a share transfer moves no cost basis
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'depositedAsset', '100000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(BOB), 'depositedAsset', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'totalSupply', '85000000000000')
    // Alice holds nothing now; Bob does
    assert.fieldEquals('StrategyVault', VAULT, 'holderCount', '1')
    // the escrow and the zero address are never accounts
    assert.notInStore('StrategyVaultAccount', accountId(VAULT))
    assert.notInStore('StrategyVaultAccount', accountId(ZERO))
    assert.entityCount('StrategyVaultAccount', 2)
    // DEPOSIT, REDEEM_REQUEST, REDEEM_FUND, REDEEM_CANCEL, CLAIM
    assert.fieldEquals('StrategyVault', VAULT, 'txCount', '5')
    assert.entityCount('StrategyActivity', 5)
  })

  test('a request belongs to its controller, who is counted as a holder until the claim', () => {
    deposit(ALICE, '100000000', '100000000000000', '0', '0')

    requestRedeem(BOB, ALICE, '10000000000000')

    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'shares', '90000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'pendingShare', '0')
    assert.fieldEquals('StrategyVaultAccount', accountId(BOB), 'shares', '0')
    assert.fieldEquals('StrategyVaultAccount', accountId(BOB), 'pendingShare', '10000000000000')
    assert.fieldEquals('StrategyVault', VAULT, 'holderCount', '2')

    fundRedeem(BOB, '10000000000000', '10000000', '100000000', '100000000000000')
    assert.fieldEquals('StrategyVault', VAULT, 'holderCount', '2')
    assert.fieldEquals('StrategyVault', VAULT, 'pendingRequestCount', '0')

    claim(BOB, BOB, '10000000', '10000000000000')
    assert.fieldEquals('StrategyVaultAccount', accountId(BOB), 'claimedAsset', '10000000')
    assert.fieldEquals('StrategyVault', VAULT, 'holderCount', '1')
  })

  test('the last claim share drops what rounding left, back into the vault value', () => {
    deposit(ALICE, '100000000', '100000000000000', '0', '0')
    requestRedeem(ALICE, ALICE, '30000000000000')
    fundRedeem(ALICE, '30000000000000', '30000001', '100000000', '100000000000000')
    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '69999999')

    claim(ALICE, ALICE, '30000000', '30000000000000')

    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'claimableShare', '0')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'claimableAsset', '0')
    assert.fieldEquals('StrategyVaultAccount', accountId(ALICE), 'claimedAsset', '30000000')
    assert.fieldEquals('StrategyVault', VAULT, 'reservedAsset', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '70000000')
  })

  test('a full exit empties the vault: the price is 1 again and no empty point is written', () => {
    deposit(ALICE, '100000000', '100000000000000', '0', '0')
    requestRedeem(ALICE, ALICE, '100000000000000')
    now += 3600

    fundRedeem(ALICE, '100000000000000', '99999999', '100000000', '100000000000000')

    assert.fieldEquals('StrategyVault', VAULT, 'totalSupply', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'totalAssets', '1')
    assert.fieldEquals('StrategyVault', VAULT, 'sharePrice', '1')
    // the hour's row is the AccrueFees point from before the burn
    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'totalSupply', '100000000000000')
    assert.fieldEquals('StrategyVaultHourData', NEXT_HOUR_ID, 'sharePrice', '1')
  })

  test('pause, unpause and funding the strategy', () => {
    const pauseId = setPaused(true)
    assert.fieldEquals('StrategyVault', VAULT, 'paused', 'true')
    assert.fieldEquals('StrategyActivity', pauseId, 'type', 'PAUSE')
    assert.assertTrue(activity(pauseId).account === null)

    const unpauseId = setPaused(false)
    assert.fieldEquals('StrategyVault', VAULT, 'paused', 'false')
    assert.fieldEquals('StrategyActivity', unpauseId, 'type', 'UNPAUSE')

    const fundId = fundStrategy('34228261')
    assert.fieldEquals('StrategyActivity', fundId, 'type', 'STRATEGY_FUND')
    assert.fieldEquals('StrategyActivity', fundId, 'token', USDC)
    assert.fieldEquals('StrategyActivity', fundId, 'amount', '34228261')
    assert.fieldEquals('StrategyVault', VAULT, 'txCount', '3')
  })
})

describe('strategy account events', () => {
  beforeEach(() => {
    logIndex = 0
    now = HOUR_START
    init()
    mockVaultStatics()
  })

  afterEach(() => {
    clearStore()
  })

  test('the first AddLiquidity names the Bank position; a RemoveLiquidity does not', () => {
    bankPosition('1', '4', STRATEGY)
    const addId = addLiquidity(STRATEGY, '1', '4', '443491333938')

    assert.fieldEquals('StrategyVault', VAULT, 'positionId', '1')
    assert.fieldEquals('StrategyVault', VAULT, 'tokenId', '4')
    assert.fieldEquals('StrategyBankPosition', '1', 'vault', VAULT)
    assert.fieldEquals('StrategyBankPosition', '1', 'strategy', STRATEGY)
    assert.fieldEquals('StrategyActivity', addId, 'type', 'LIQUIDITY_ADD')
    assert.fieldEquals('StrategyActivity', addId, 'liquidity', '443491333938')

    // a full removal: the Bank's DisableCollateral comes first and clears the position
    collateral('1', '4', STRATEGY, false)
    assert.fieldEquals('StrategyVault', VAULT, 'positionId', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'tokenId', '0')
    const removeId = removeLiquidity(STRATEGY, '1', '4', '443491333938')
    assert.fieldEquals('StrategyVault', VAULT, 'positionId', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'tokenId', '0')
    assert.fieldEquals('StrategyActivity', removeId, 'type', 'LIQUIDITY_REMOVE')
    assert.fieldEquals('StrategyActivity', removeId, 'liquidity', '443491333938')

    // the next position gets its own link
    addLiquidity(STRATEGY, '7', '9', '443491333938')
    assert.fieldEquals('StrategyVault', VAULT, 'positionId', '7')
    assert.fieldEquals('StrategyVault', VAULT, 'tokenId', '9')
    assert.fieldEquals('StrategyBankPosition', '7', 'vault', VAULT)
    assert.entityCount('StrategyBankPosition', 2)
  })

  test('a later AddLiquidity on the same position adds its row and keeps the one link', () => {
    addLiquidity(STRATEGY, '1', '4', '443491333938')

    const id = addLiquidity(STRATEGY, '1', '4', '21000000000')

    assert.fieldEquals('StrategyVault', VAULT, 'positionId', '1')
    assert.fieldEquals('StrategyVault', VAULT, 'tokenId', '4')
    assert.entityCount('StrategyBankPosition', 1)
    assert.fieldEquals('StrategyActivity', id, 'type', 'LIQUIDITY_ADD')
    assert.fieldEquals('StrategyActivity', id, 'vault', VAULT)
    assert.fieldEquals('StrategyActivity', id, 'liquidity', '21000000000')
    assert.assertTrue(activity(id).account === null)
    assert.assertTrue(activity(id).token === null)
    assert.assertTrue(activity(id).amount === null)
    assert.entityCount('StrategyActivity', 2)
    assert.fieldEquals('StrategyVault', VAULT, 'txCount', '2')
  })

  test('a partial RemoveLiquidity records its liquidity and leaves the vault position in place', () => {
    addLiquidity(STRATEGY, '1', '4', '443491333938')

    // no DisableCollateral before it: the Bank still holds the position
    const id = removeLiquidity(STRATEGY, '1', '4', '143491333938')

    assert.fieldEquals('StrategyVault', VAULT, 'positionId', '1')
    assert.fieldEquals('StrategyVault', VAULT, 'tokenId', '4')
    assert.entityCount('StrategyBankPosition', 1)
    assert.fieldEquals('StrategyActivity', id, 'type', 'LIQUIDITY_REMOVE')
    assert.fieldEquals('StrategyActivity', id, 'vault', VAULT)
    assert.fieldEquals('StrategyActivity', id, 'liquidity', '143491333938')
    assert.assertTrue(activity(id).account === null)
    assert.assertTrue(activity(id).token === null)
    assert.assertTrue(activity(id).amount === null)
    assert.entityCount('StrategyActivity', 2)
    assert.fieldEquals('StrategyVault', VAULT, 'txCount', '2')
  })

  test('a rebalance records the exposure before and after', () => {
    mockBalance('51242100', '17250326', '900000000000000')
    const increaseId = rebalance(true, '11766237169413390', '12666237169413390')

    assert.fieldEquals('StrategyActivity', increaseId, 'type', 'REBALANCE_INCREASE')
    assert.fieldEquals('StrategyActivity', increaseId, 'amount', '11766237169413390')
    assert.assertTrue(activity(increaseId).token === null)
    assert.fieldEquals('StrategyActivity', increaseId, 'exposureBefore', '12666237169413390')
    assert.fieldEquals('StrategyActivity', increaseId, 'exposureAfter', '900000000000000')

    mockBalance('51242100', '0', '-250000000000000')
    const reduceId = rebalance(false, '17000000', '-12000000000000000')
    assert.fieldEquals('StrategyActivity', reduceId, 'type', 'REBALANCE_REDUCE')
    assert.fieldEquals('StrategyActivity', reduceId, 'exposureBefore', '-12000000000000000')
    assert.fieldEquals('StrategyActivity', reduceId, 'exposureAfter', '-250000000000000')
  })

  test('a rebalance still records when the strategy cannot value its position', () => {
    createMockedFunction(STRATEGY_ADDRESS, 'getBalance', 'getBalance():(uint256,uint256,int256)').reverts()

    const id = rebalance(true, '1000', '5000')

    assert.fieldEquals('StrategyActivity', id, 'exposureBefore', '5000')
    assert.assertTrue(activity(id).exposureAfter === null)
  })

  test('idle-cash swaps and cash returned to the vault', () => {
    const swapId = swapCash(USDC, WETH, '17114130', '11767054535584069')
    assert.fieldEquals('StrategyActivity', swapId, 'type', 'CASH_SWAP')
    assert.fieldEquals('StrategyActivity', swapId, 'token', USDC)
    assert.fieldEquals('StrategyActivity', swapId, 'amount', '17114130')
    assert.fieldEquals('StrategyActivity', swapId, 'tokenOut', WETH)
    assert.fieldEquals('StrategyActivity', swapId, 'amountOut', '11767054535584069')

    const returnId = returnCash('5000000')
    assert.fieldEquals('StrategyActivity', returnId, 'type', 'CASH_RETURN')
    assert.fieldEquals('StrategyActivity', returnId, 'token', USDC)
    assert.fieldEquals('StrategyActivity', returnId, 'amount', '5000000')
  })

  test('the execution-loss budget follows the charges and the owner reset', () => {
    const chargeId = chargeExecutionLoss('90936', '2125401542449354190982344')
    assert.fieldEquals('StrategyVault', VAULT, 'executionLossRatio', '2125401542449354190982344')
    assert.fieldEquals('StrategyActivity', chargeId, 'type', 'EXECUTION_LOSS')
    assert.fieldEquals('StrategyActivity', chargeId, 'token', USDC)
    assert.fieldEquals('StrategyActivity', chargeId, 'amount', '90936')
    assert.fieldEquals('StrategyActivity', chargeId, 'lossRatio', '2125401542449354190982344')

    chargeExecutionLoss('330', '2133130895000606180968570')
    assert.fieldEquals('StrategyVault', VAULT, 'executionLossRatio', '2133130895000606180968570')

    const resetId = resetExecutionLoss('2133130895000606180968570')
    assert.fieldEquals('StrategyVault', VAULT, 'executionLossRatio', '0')
    assert.fieldEquals('StrategyActivity', resetId, 'type', 'EXECUTION_LOSS_RESET')
    assert.fieldEquals('StrategyActivity', resetId, 'lossRatio', '2133130895000606180968570')
  })

  test('an event from an account that is not a configured strategy writes nothing', () => {
    addLiquidity(ALICE, '1', '4', '443491333938')
    removeLiquidity(ALICE, '1', '4', '443491333938')

    assert.entityCount('StrategyActivity', 0)
    assert.entityCount('StrategyBankPosition', 0)
    assert.entityCount('StrategyVault', 0)
  })
})

describe('Bank events of a strategy vault position', () => {
  beforeEach(() => {
    logIndex = 0
    now = HOUR_START
    init()
    mockVaultStatics()
    openVaultPosition()
    // an ordinary user's position: Bank position 2 on NFT 5
    bankPosition('2', '5', ALICE)
    // the pool both positions sit in, so a liquidation runs the Bank handler's whole path
    createAndStoreTestToken(USDC_MAINNET_FIXTURE)
    createAndStoreTestToken(WETH_MAINNET_FIXTURE)
    createAndStoreTestPool(USDC_WETH_05_MAINNET_POOL_FIXTURE)
    createMockedFunction(Address.fromString(DEBT_TOKEN), 'decimals', 'decimals():(uint32)').returns([uint('18')])
  })

  afterEach(() => {
    clearStore()
  })

  test('borrow and repay rows for the vault position only', () => {
    const borrowId = borrow('1', WETH, '11766237169413390')
    assert.fieldEquals('StrategyActivity', borrowId, 'type', 'BORROW')
    assert.fieldEquals('StrategyActivity', borrowId, 'vault', VAULT)
    assert.fieldEquals('StrategyActivity', borrowId, 'token', WETH)
    assert.fieldEquals('StrategyActivity', borrowId, 'amount', '11766237169413390')
    assert.assertTrue(activity(borrowId).account === null)

    const repayId = repay('1', WETH, '5000000000000000')
    assert.fieldEquals('StrategyActivity', repayId, 'type', 'REPAY')
    assert.fieldEquals('StrategyActivity', repayId, 'token', WETH)
    assert.fieldEquals('StrategyActivity', repayId, 'amount', '5000000000000000')

    borrow('2', WETH, '1000')
    repay('2', WETH, '1000')
    // LIQUIDITY_ADD, BORROW, REPAY
    assert.entityCount('StrategyActivity', 3)
    assert.fieldEquals('StrategyVault', VAULT, 'txCount', '3')
  })

  test('margin moves are kept on every position and recorded for the vault', () => {
    const depositId = margin('1', USDC, '17250326', '17240000', true)
    assert.fieldEquals('LiquidityPosition', '4', 'marginToken', USDC)
    assert.fieldEquals('LiquidityPosition', '4', 'marginShare', '17240000')
    assert.fieldEquals('StrategyActivity', depositId, 'type', 'MARGIN_DEPOSIT')
    assert.fieldEquals('StrategyActivity', depositId, 'token', USDC)
    assert.fieldEquals('StrategyActivity', depositId, 'amount', '17250326')
    assert.fieldEquals('StrategyActivity', depositId, 'shares', '17240000')

    const withdrawId = margin('1', USDC, '7003000', '7000000', false)
    assert.fieldEquals('LiquidityPosition', '4', 'marginShare', '10240000')
    assert.fieldEquals('StrategyActivity', withdrawId, 'type', 'MARGIN_WITHDRAW')
    assert.fieldEquals('StrategyActivity', withdrawId, 'amount', '7003000')
    assert.fieldEquals('StrategyActivity', withdrawId, 'shares', '7000000')

    // an ordinary position: the margin is kept, no vault row
    margin('2', WETH, '500000000000000000', '499000000000000000', true)
    margin('2', WETH, '100000000000000000', '99000000000000000', false)
    assert.fieldEquals('LiquidityPosition', '5', 'marginToken', WETH)
    assert.fieldEquals('LiquidityPosition', '5', 'marginShare', '400000000000000000')
    // LIQUIDITY_ADD, MARGIN_DEPOSIT, MARGIN_WITHDRAW
    assert.entityCount('StrategyActivity', 3)

    // a position the subgraph does not know writes nothing
    margin('99', WETH, '1', '1', true)
    assert.entityCount('StrategyActivity', 3)
  })

  test('collected fees are summed on every position and recorded for the vault in pool-currency order', () => {
    const id = collectFees('1', '4', '610000000000000', '1912000')
    assert.fieldEquals('LiquidityPosition', '4', 'collectedFees0', '610000000000000')
    assert.fieldEquals('LiquidityPosition', '4', 'collectedFees1', '1912000')
    assert.fieldEquals('StrategyActivity', id, 'type', 'FEE_COLLECT')
    // the pool is tWETH/tUSDC: the amounts are in WETH and USDC
    assert.fieldEquals('StrategyActivity', id, 'token', WETH)
    assert.fieldEquals('StrategyActivity', id, 'amount', '610000000000000')
    assert.fieldEquals('StrategyActivity', id, 'tokenOut', USDC)
    assert.fieldEquals('StrategyActivity', id, 'amountOut', '1912000')

    collectFees('1', '4', '10', '20')
    assert.fieldEquals('LiquidityPosition', '4', 'collectedFees0', '610000000000010')
    assert.fieldEquals('LiquidityPosition', '4', 'collectedFees1', '1912020')

    collectFees('2', '5', '7', '8')
    assert.fieldEquals('LiquidityPosition', '5', 'collectedFees0', '7')
    assert.fieldEquals('LiquidityPosition', '5', 'collectedFees1', '8')
    // LIQUIDITY_ADD and the vault's two FEE_COLLECT rows
    assert.entityCount('StrategyActivity', 3)
  })

  test('a liquidation is recorded, clears the vault position and releases the margin', () => {
    margin('1', USDC, '17250326', '17240000', true)
    margin('2', WETH, '500000000000000000', '499000000000000000', true)

    const id = liquidate('1', '4', STRATEGY, '11800000000000000', '250000000000000')

    assert.fieldEquals('StrategyActivity', id, 'type', 'LIQUIDATE')
    assert.fieldEquals('StrategyActivity', id, 'token', DEBT_TOKEN)
    assert.fieldEquals('StrategyActivity', id, 'amount', '11800000000000000')
    assert.fieldEquals('StrategyActivity', id, 'tokenOut', DEBT_TOKEN)
    assert.fieldEquals('StrategyActivity', id, 'amountOut', '250000000000000')
    // the Bank's own liquidation record is written as before
    assert.fieldEquals('LiquidatePosition', '4-1', 'surplusAmount', '250000000000000')
    assert.fieldEquals('Position', '4', 'isLiquidated', 'true')
    assert.fieldEquals('StrategyVault', VAULT, 'positionId', '0')
    assert.fieldEquals('StrategyVault', VAULT, 'tokenId', '0')
    assert.fieldEquals('LiquidityPosition', '4', 'marginShare', '0')
    assert.fieldEquals('LiquidityPosition', '4', 'marginToken', USDC)

    // an ordinary position: margin released, no vault row
    liquidate('2', '5', ALICE, '1', '0')
    assert.fieldEquals('LiquidityPosition', '5', 'marginShare', '0')
    // LIQUIDITY_ADD, MARGIN_DEPOSIT, LIQUIDATE
    assert.entityCount('StrategyActivity', 3)
  })

  test('disabling an ordinary position leaves the vault position alone', () => {
    collateral('2', '5', ALICE, false)

    assert.fieldEquals('StrategyVault', VAULT, 'positionId', '1')
    assert.fieldEquals('StrategyVault', VAULT, 'tokenId', '4')
  })
})

// Last in the file: these read the real configs of src/utils/chains.ts and add to the data sources created above.
describe('strategy vault templates on the real configs', () => {
  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('base-sepolia watches its three vaults and their strategy accounts', () => {
    dataSourceMock.setNetwork('base-sepolia')

    handleStrategyVaultInit(newMockEvent().block)

    // kcETHHEDGE, kcETHLONG, kcETHHOLD
    assert.dataSourceExists('KittycornVault', VAULT)
    assert.dataSourceExists('KittycornStrategy', STRATEGY)
    assert.dataSourceExists('KittycornVault', '0xa9beb384b17666a62a9a2a5d4da69e0a6ec0217f')
    assert.dataSourceExists('KittycornStrategy', '0xd5f363cd6d96afe71573a0241db3ccfaa3ac161d')
    assert.dataSourceExists('KittycornVault', '0x595f9a814a75cffadecf4926b9fa60f2df445f43')
    assert.dataSourceExists('KittycornStrategy', '0xf9d8c02822f59362ddd40561a580477e6f154862')
    assert.entityCount('StrategyAccount', 3)
    assert.fieldEquals('StrategyAccount', STRATEGY, 'vault', VAULT)
    assert.fieldEquals(
      'StrategyAccount',
      '0xd5f363cd6d96afe71573a0241db3ccfaa3ac161d',
      'vault',
      '0xa9beb384b17666a62a9a2a5d4da69e0a6ec0217f',
    )
    assert.fieldEquals(
      'StrategyAccount',
      '0xf9d8c02822f59362ddd40561a580477e6f154862',
      'vault',
      '0x595f9a814a75cffadecf4926b9fa60f2df445f43',
    )
  })

  test('arbitrum-one has no strategy vaults', () => {
    dataSourceMock.setNetwork('arbitrum-one')

    handleStrategyVaultInit(newMockEvent().block)

    assert.entityCount('StrategyAccount', 0)
  })
})
