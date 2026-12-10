import { Address, BigInt, ethereum, store } from '@graphprotocol/graph-ts'
import {
  afterEach,
  assert,
  beforeEach,
  clearStore,
  createMockedFunction,
  dataSourceMock,
  describe,
  MockedFunction,
  newMockEvent,
  test,
} from 'matchstick-as'

import {
  handleCollateralEnableDisable,
  handleLiquidatePositionHelper,
  handlePositionLiquidityChange,
  handleRepayHelper,
  LiquidationFields,
} from '../../src/mappings/bank'
import { handleKittycornDailySnapshotHelper } from '../../src/mappings/dailySnapshot'
import { EnableCollateral, IncreasePositionLiquidity, Repay } from '../../src/types/KittycornBank/KittycornBank'
import {
  BorrowAsset,
  KittycornDayData,
  KittycornPositionManager,
  LiquidityPosition,
  Position,
} from '../../src/types/schema'
import { ZERO_BI } from '../../src/utils/constants'
import {
  invokePoolCreatedWithMockedEthCalls,
  KITTYCORN_POSITION_MANAGER_ADDRESS,
  MOCK_EVENT,
  TEST_CONFIG,
  TEST_NETWORK,
  testConfig,
  USDC_MAINNET_FIXTURE,
  USDC_WETH_05_MAINNET_POOL_FIXTURE,
  USDC_WETH_POOL_ID,
  WETH_MAINNET_FIXTURE,
} from './constants'

const BANK = Address.fromString(TEST_CONFIG.kittycornBankAddress)
const OWNER = Address.fromString('0xa11ce00000000000000000000000000000000001')
const LIQUIDATOR = Address.fromString('0xb0b0000000000000000000000000000000000002')

// getPositionValue returns Aave oracle base-currency units: USD with 8 decimals
const VALUE_4 = BigInt.fromString('6339352699') // $63.39352699
const VALUE_5 = BigInt.fromString('56819779218') // $568.19779218

function poolKey(): ethereum.Tuple {
  return changetype<ethereum.Tuple>([
    ethereum.Value.fromAddress(Address.fromString(USDC_MAINNET_FIXTURE.address)),
    ethereum.Value.fromAddress(Address.fromString(WETH_MAINNET_FIXTURE.address)),
    ethereum.Value.fromUnsignedBigInt(BigInt.fromString(USDC_WETH_05_MAINNET_POOL_FIXTURE.feeTier)),
    ethereum.Value.fromSignedBigInt(BigInt.fromString(USDC_WETH_05_MAINNET_POOL_FIXTURE.tickSpacing)),
    ethereum.Value.fromAddress(Address.zero()),
  ])
}

function positionValueCall(tokenId: i32): MockedFunction {
  return createMockedFunction(
    BANK,
    'getPositionValue',
    'getPositionValue((address,address,uint24,int24,address),uint256):(uint256)',
  ).withArgs([ethereum.Value.fromTuple(poolKey()), ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(tokenId))])
}

function mockValue(tokenId: i32, value: BigInt): void {
  positionValueCall(tokenId).returns([ethereum.Value.fromUnsignedBigInt(value)])
}

function mockValueReverts(tokenId: i32): void {
  positionValueCall(tokenId).reverts()
}

function liquidityPosition(tokenId: i32): void {
  const lp = new LiquidityPosition(tokenId.toString())
  lp.tokenId = BigInt.fromI32(tokenId)
  lp.pool = USDC_WETH_POOL_ID
  lp.tickLower = ZERO_BI
  lp.tickUpper = ZERO_BI
  lp.liquidity = BigInt.fromI32(1000)
  lp.borrowAmount = ZERO_BI
  lp.marginShare = ZERO_BI
  lp.collectedFees0 = ZERO_BI
  lp.collectedFees1 = ZERO_BI
  lp.save()
}

function collateral(tokenId: i32, positionId: i32, enabled: boolean): void {
  handleCollateralEnableDisable(
    new EnableCollateral(
      MOCK_EVENT.address,
      MOCK_EVENT.logIndex,
      MOCK_EVENT.transactionLogIndex,
      MOCK_EVENT.logType,
      MOCK_EVENT.block,
      MOCK_EVENT.transaction,
      [
        new ethereum.EventParam('positionId', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(positionId))),
        new ethereum.EventParam('tokenId', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(tokenId))),
        new ethereum.EventParam('owner', ethereum.Value.fromAddress(OWNER)),
      ],
      MOCK_EVENT.receipt,
    ),
    enabled,
    TEST_CONFIG,
  )
}

// IncreasePositionLiquidity and DecreasePositionLiquidity carry the same params and share one handler
function liquidityChange(tokenId: i32, positionId: i32): void {
  handlePositionLiquidityChange(
    new IncreasePositionLiquidity(
      MOCK_EVENT.address,
      MOCK_EVENT.logIndex,
      MOCK_EVENT.transactionLogIndex,
      MOCK_EVENT.logType,
      MOCK_EVENT.block,
      MOCK_EVENT.transaction,
      [
        new ethereum.EventParam('positionId', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(positionId))),
        new ethereum.EventParam('tokenId', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(tokenId))),
        new ethereum.EventParam('liquidity', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(500))),
      ],
      MOCK_EVENT.receipt,
    ),
    TEST_CONFIG,
  )
}

function liquidate(tokenId: i32, positionId: i32): void {
  handleLiquidatePositionHelper(
    new LiquidationFields(
      BigInt.fromI32(positionId),
      BigInt.fromI32(tokenId),
      OWNER,
      Address.fromString(USDC_MAINNET_FIXTURE.address),
      ZERO_BI,
      ZERO_BI,
      ZERO_BI,
      ZERO_BI,
      ZERO_BI,
      MOCK_EVENT.block,
      LIQUIDATOR,
      MOCK_EVENT.transaction.hash,
      MOCK_EVENT,
    ),
    TEST_CONFIG,
  )
}

function snapshot(blocksLater: i32, daysLater: i32): ethereum.Block {
  const block = newMockEvent().block
  block.number = block.number.plus(BigInt.fromI32(blocksLater))
  block.timestamp = block.timestamp.plus(BigInt.fromI32(daysLater * 86400))
  handleKittycornDailySnapshotHelper(block, TEST_CONFIG)
  return block
}

function kpm(): KittycornPositionManager {
  return KittycornPositionManager.load(KITTYCORN_POSITION_MANAGER_ADDRESS)!
}

function dayRow(block: ethereum.Block): KittycornDayData {
  return KittycornDayData.load((block.timestamp.toI32() / 86400).toString())!
}

function assertHeld(ids: string[], collateralUSD: string): void {
  const held = kpm().bankHeldPositions
  assert.i32Equals(held.length, ids.length)
  for (let i = 0; i < ids.length; i++) {
    assert.assertTrue(held.includes(ids[i]), 'registry holds ' + ids[i])
    assert.fieldEquals('BankHeldPosition', ids[i], 'tokenId', ids[i])
  }
  assert.stringEquals(kpm().bankCollateralUSD.toString(), collateralUSD)
}

describe('Bank-held positions', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(TEST_NETWORK)
    invokePoolCreatedWithMockedEthCalls(MOCK_EVENT, TEST_CONFIG)
    liquidityPosition(4)
    liquidityPosition(5)
    mockValue(4, VALUE_4)
    mockValue(5, VALUE_5)
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('EnableCollateral adds the position, values it and updates the day row', () => {
    collateral(4, 1, true)

    assertHeld(['4'], '63.39352699')
    assert.fieldEquals('BankHeldPosition', '4', 'positionId', '1')
    assert.fieldEquals('BankHeldPosition', '4', 'valueUSD', '63.39352699')
    assert.stringEquals(dayRow(MOCK_EVENT.block).bankCollateralUSD.toString(), '63.39352699')
  })

  test('DisableCollateral (also a full decreasePositionLiquidity) removes the position', () => {
    collateral(4, 1, true)
    collateral(5, 2, true)
    collateral(4, 1, false)

    assert.notInStore('BankHeldPosition', '4')
    assertHeld(['5'], '568.19779218')
    assert.stringEquals(dayRow(MOCK_EVENT.block).bankCollateralUSD.toString(), '568.19779218')
  })

  test('a position enabled again after a disable gets the new Bank positionId', () => {
    collateral(4, 1, true)
    collateral(4, 1, false)
    collateral(4, 3, true)

    assertHeld(['4'], '63.39352699')
    assert.fieldEquals('BankHeldPosition', '4', 'positionId', '3')
  })

  test('a liquidation removes the position', () => {
    collateral(4, 1, true)
    collateral(5, 2, true)
    liquidate(5, 2)

    assert.notInStore('BankHeldPosition', '5')
    assertHeld(['4'], '63.39352699')
  })

  test('a DisableCollateral for a position not held changes nothing', () => {
    collateral(4, 1, true)
    collateral(5, 2, false)

    assertHeld(['4'], '63.39352699')
  })

  test('the daily snapshot revalues every held position and writes the day row', () => {
    collateral(4, 1, true)
    collateral(5, 2, true)

    mockValue(4, BigInt.fromString('7000000000'))
    mockValue(5, BigInt.fromString('50000000000'))
    const block = snapshot(3600, 1)

    assertHeld(['4', '5'], '570')
    assert.fieldEquals('BankHeldPosition', '4', 'valuedAtBlock', block.number.toString())
    assert.stringEquals(dayRow(block).bankCollateralUSD.toString(), '570')
  })

  test('a reverting getPositionValue keeps the previous value and the others are still revalued', () => {
    collateral(4, 1, true)
    collateral(5, 2, true)

    mockValueReverts(4)
    mockValue(5, BigInt.fromString('50000000000'))
    snapshot(3600, 0)

    assert.fieldEquals('BankHeldPosition', '4', 'valueUSD', '63.39352699')
    assert.fieldEquals('BankHeldPosition', '4', 'valuedAtBlock', MOCK_EVENT.block.number.toString())
    assertHeld(['4', '5'], '563.39352699')
  })

  test('a position that reverts on enable is held at zero until a call succeeds', () => {
    mockValueReverts(4)
    collateral(4, 1, true)
    assertHeld(['4'], '0')

    mockValue(4, VALUE_4)
    snapshot(3600, 0)
    assertHeld(['4'], '63.39352699')
  })

  test('a held position whose LiquidityPosition or Pool is missing keeps its value and the others still sum', () => {
    collateral(4, 1, true)
    collateral(5, 2, true)
    store.remove('LiquidityPosition', '4')
    const lp5 = LiquidityPosition.load('5')!
    lp5.pool = '0x00000000000000000000000000000000000000000000000000000000000000dd'
    lp5.save()

    // the Bank would answer, but without a pool key there is nothing to ask with
    mockValue(4, BigInt.fromString('7000000000'))
    mockValue(5, BigInt.fromString('50000000000'))
    const block = snapshot(3600, 1)

    assert.fieldEquals('BankHeldPosition', '4', 'valueUSD', '63.39352699')
    assert.fieldEquals('BankHeldPosition', '5', 'valueUSD', '568.19779218')
    assert.fieldEquals('BankHeldPosition', '4', 'valuedAtBlock', MOCK_EVENT.block.number.toString())
    assertHeld(['4', '5'], '631.59131917')
    assert.stringEquals(dayRow(block).bankCollateralUSD.toString(), '631.59131917')
  })
})

describe('Bank-held positions after a liquidity change', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(TEST_NETWORK)
    invokePoolCreatedWithMockedEthCalls(MOCK_EVENT, TEST_CONFIG)
    liquidityPosition(4)
    liquidityPosition(5)
    mockValue(4, VALUE_4)
    mockValue(5, VALUE_5)
    collateral(4, 1, true)
    collateral(5, 2, true)
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('IncreasePositionLiquidity revalues the position and the totals at once', () => {
    mockValue(4, BigInt.fromString('10000000000'))
    liquidityChange(4, 1)

    assert.fieldEquals('BankHeldPosition', '4', 'valueUSD', '100')
    assertHeld(['4', '5'], '668.19779218')
    assert.stringEquals(dayRow(MOCK_EVENT.block).bankCollateralUSD.toString(), '668.19779218')
  })

  test('a partial DecreasePositionLiquidity revalues the position and the totals at once', () => {
    mockValue(4, BigInt.fromString('3000000000'))
    liquidityChange(4, 1)

    assert.fieldEquals('BankHeldPosition', '4', 'valueUSD', '30')
    assertHeld(['4', '5'], '598.19779218')
    assert.stringEquals(dayRow(MOCK_EVENT.block).bankCollateralUSD.toString(), '598.19779218')
  })

  test('a full decrease (DisableCollateral, then DecreasePositionLiquidity) does not bring the position back', () => {
    // the Bank emits DisableCollateral first; the position is empty by the end of the block
    collateral(4, 1, false)
    mockValue(4, ZERO_BI)
    liquidityChange(4, 1)

    assert.notInStore('BankHeldPosition', '4')
    assertHeld(['5'], '568.19779218')
    assert.stringEquals(dayRow(MOCK_EVENT.block).bankCollateralUSD.toString(), '568.19779218')
  })

  test('the full-decrease events in the other order give the same result', () => {
    mockValue(4, ZERO_BI)
    liquidityChange(4, 1)
    collateral(4, 1, false)

    assert.notInStore('BankHeldPosition', '4')
    assertHeld(['5'], '568.19779218')
  })

  test('a reverting getPositionValue on a liquidity change keeps the previous value', () => {
    mockValueReverts(4)
    liquidityChange(4, 1)

    assert.fieldEquals('BankHeldPosition', '4', 'valueUSD', '63.39352699')
    assertHeld(['4', '5'], '631.59131917')
  })

  test('a liquidity change on a position the Bank does not hold makes no call and adds nothing', () => {
    // no getPositionValue mock for tokenId 6: matchstick fails the test if it is called
    liquidityChange(6, 3)

    assert.notInStore('BankHeldPosition', '6')
    assertHeld(['4', '5'], '631.59131917')
  })
})

const USDC = USDC_MAINNET_FIXTURE.address

describe('Bank-held positions through a liquidation transaction', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(TEST_NETWORK)
    invokePoolCreatedWithMockedEthCalls(MOCK_EVENT, TEST_CONFIG)
    liquidityPosition(4)
    liquidityPosition(5)
    mockValue(4, VALUE_4)
    mockValue(5, VALUE_5)
    collateral(4, 1, true)
    collateral(5, 2, true)

    const position = new Position('5')
    position.tokenId = BigInt.fromI32(5)
    position.owner = OWNER.toHexString()
    position.origin = OWNER.toHexString()
    position.createdAtTimestamp = ZERO_BI
    position.isLiquidated = false
    position.isCollateral = true
    position.isMigrated = false
    position.save()

    // positions 1 and 2 owe 400 and 600 USDC
    const asset = new BorrowAsset(USDC)
    asset.token = USDC
    asset.totalSupply = ZERO_BI
    asset.supplyAPY = ZERO_BI
    asset.borrowAPY = ZERO_BI
    asset.allowBorrow = true
    asset.borrowFee = ZERO_BI
    asset.totalBorrowAmount = BigInt.fromI32(1000)
    asset.save()
    const lp5 = LiquidityPosition.load('5')!
    lp5.borrowToken = USDC
    lp5.borrowAmount = BigInt.fromI32(600)
    lp5.save()
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('Repay then Liquidate in one block leaves the Bank debt and removes the position once', () => {
    // a liquidation repays through _repay (Repay) and then emits Liquidate; the calls see the end-of-block state, where
    // position 2 is deleted and only position 1's 400 is owed
    createMockedFunction(MOCK_EVENT.address, 'getTotalDebtBalance', 'getTotalDebtBalance(address):(uint256)')
      .withArgs([ethereum.Value.fromAddress(Address.fromString(USDC))])
      .returns([ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(400))])
    const deleted = changetype<ethereum.Tuple>([
      ethereum.Value.fromUnsignedBigInt(ZERO_BI),
      ethereum.Value.fromI32(0),
      ethereum.Value.fromAddress(Address.zero()),
      ethereum.Value.fromAddress(Address.zero()),
      ethereum.Value.fromUnsignedBigInt(ZERO_BI),
      ethereum.Value.fromAddress(Address.zero()),
      ethereum.Value.fromUnsignedBigInt(ZERO_BI),
    ])
    createMockedFunction(
      MOCK_EVENT.address,
      'getKittycornPosition',
      'getKittycornPosition(uint256):((uint256,uint8,address,address,uint256,address,uint256))',
    )
      .withArgs([ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(2))])
      .returns([ethereum.Value.fromTuple(deleted)])

    const config = testConfig()
    config.bankPositionDebtFromChain = true
    handleRepayHelper(
      new Repay(
        MOCK_EVENT.address,
        MOCK_EVENT.logIndex,
        MOCK_EVENT.transactionLogIndex,
        MOCK_EVENT.logType,
        MOCK_EVENT.block,
        MOCK_EVENT.transaction,
        [
          new ethereum.EventParam('positionId', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(2))),
          new ethereum.EventParam('ulToken', ethereum.Value.fromAddress(Address.fromString(USDC))),
          new ethereum.EventParam('repayAmount', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(612))),
          new ethereum.EventParam('repayFee', ethereum.Value.fromUnsignedBigInt(ZERO_BI)),
        ],
        MOCK_EVENT.receipt,
      ),
      config,
    )
    liquidate(5, 2)

    assert.fieldEquals('BorrowAsset', USDC, 'totalBorrowAmount', '400')
    assert.fieldEquals('LiquidityPosition', '5', 'borrowAmount', '0')
    assert.fieldEquals('Position', '5', 'isLiquidated', 'true')
    assert.entityCount('LiquidatePosition', 1)
    assert.notInStore('BankHeldPosition', '5')
    assertHeld(['4'], '63.39352699')
    assert.stringEquals(dayRow(MOCK_EVENT.block).bankCollateralUSD.toString(), '63.39352699')

    // a second removal of the same NFT in the block changes nothing
    collateral(5, 2, false)
    assertHeld(['4'], '63.39352699')
  })
})
