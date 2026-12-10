import { Address, BigInt, ethereum } from '@graphprotocol/graph-ts'
import {
  afterEach,
  assert,
  beforeEach,
  clearStore,
  createMockedFunction,
  dataSourceMock,
  describe,
  test,
} from 'matchstick-as'

import { handleLiquidatePositionHelper, LiquidationFields } from '../../src/mappings/bank'
import {
  Liquidate as LiquidateEvent,
  LiquidatePosition as LiquidatePositionEvent,
} from '../../src/types/KittycornBank/KittycornBank'
import { LiquidityPosition, Position } from '../../src/types/schema'
import {
  createAndStoreTestPool,
  createAndStoreTestToken,
  MOCK_EVENT,
  TEST_CONFIG,
  TEST_NETWORK,
  USDC_MAINNET_FIXTURE,
  USDC_WETH_05_MAINNET_POOL_FIXTURE,
  USDC_WETH_POOL_ID,
  WETH_MAINNET_FIXTURE,
} from './constants'

const TOKEN_ID = 7
const POSITION_ID = 3
const OWNER = '0xa11ce00000000000000000000000000000000001'
const USDC_DECIMALS = 6
const LIQUIDATE_PRICE = 1000000
const POSITION_VALUE = 1000
const LIQUIDATE_REPAY_AMOUNT = 900
// 1.5 USD in Aave oracle base-currency units (1e8)
const DISCOUNT_VALUE = 150000000
const EXPECTED_REPAY_VALUE = BigInt.fromI32(LIQUIDATE_REPAY_AMOUNT)
  .times(BigInt.fromI32(LIQUIDATE_PRICE))
  .div(BigInt.fromI32(10).pow(USDC_DECIMALS as u8))

function liquidateParams(tokenName: string, feeName: string, surplusAmount: string): ethereum.EventParam[] {
  return [
    new ethereum.EventParam('positionId', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(POSITION_ID))),
    new ethereum.EventParam('tokenId', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(TOKEN_ID))),
    new ethereum.EventParam('owner', ethereum.Value.fromAddress(Address.fromString(OWNER))),
    new ethereum.EventParam(tokenName, ethereum.Value.fromAddress(Address.fromString(USDC_MAINNET_FIXTURE.address))),
    new ethereum.EventParam('liquidatePrice', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(LIQUIDATE_PRICE))),
    new ethereum.EventParam('positionValue', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(POSITION_VALUE))),
    new ethereum.EventParam(
      'liquidateRepayAmount',
      ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(LIQUIDATE_REPAY_AMOUNT)),
    ),
    new ethereum.EventParam(feeName, ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(DISCOUNT_VALUE))),
    new ethereum.EventParam('surplusAmount', ethereum.Value.fromUnsignedBigInt(BigInt.fromString(surplusAmount))),
  ]
}

function liquidatePositionEvent(surplusAmount: string): LiquidatePositionEvent {
  return new LiquidatePositionEvent(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    liquidateParams('repayToken', 'liquidateFeeValue', surplusAmount),
    MOCK_EVENT.receipt,
  )
}

function liquidateEvent(surplusAmount: string): LiquidateEvent {
  return new LiquidateEvent(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    liquidateParams('ulToken', 'discountValue', surplusAmount),
    MOCK_EVENT.receipt,
  )
}

function assertLiquidationStored(): void {
  const id = TOKEN_ID.toString() + '-' + POSITION_ID.toString()
  assert.fieldEquals('LiquidatePosition', id, 'surplusAmount', '95')
  assert.fieldEquals('LiquidatePosition', id, 'liquidateFeeValue', DISCOUNT_VALUE.toString())
  assert.fieldEquals('LiquidatePosition', id, 'repayToken', USDC_MAINNET_FIXTURE.address)
  assert.fieldEquals('LiquidatePosition', id, 'owner', OWNER)
  assert.fieldEquals('LiquidatePosition', id, 'liquidatePrice', LIQUIDATE_PRICE.toString())
  assert.fieldEquals('LiquidatePosition', id, 'positionValue', POSITION_VALUE.toString())
  assert.fieldEquals('LiquidatePosition', id, 'repayValue', EXPECTED_REPAY_VALUE.toString())
  assert.fieldEquals('LiquidatePosition', id, 'liquidator', MOCK_EVENT.transaction.from.toHexString())
  assert.fieldEquals('LiquidatePosition', id, 'timestamp', MOCK_EVENT.block.timestamp.toString())
  assert.fieldEquals('Position', TOKEN_ID.toString(), 'isLiquidated', 'true')
  assert.fieldEquals('Position', TOKEN_ID.toString(), 'isCollateral', 'false')

  const dayStart = (MOCK_EVENT.block.timestamp.toI32() / 86400) * 86400
  assert.fieldEquals('LiquidatePositionDaily', dayStart.toString(), 'surplusAmountAccumulate', '95')
  assert.fieldEquals('LiquidatePositionDaily', dayStart.toString(), 'totalCount', '1')
  assert.fieldEquals('KittycornDayData', (dayStart / 86400).toString(), 'liquidateFeesUSD', '1.5')
}

describe('handleLiquidatePosition', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(TEST_NETWORK)
    createAndStoreTestToken(USDC_MAINNET_FIXTURE)
    createAndStoreTestToken(WETH_MAINNET_FIXTURE)
    createAndStoreTestPool(USDC_WETH_05_MAINNET_POOL_FIXTURE)
    createMockedFunction(Address.fromString(USDC_MAINNET_FIXTURE.address), 'decimals', 'decimals():(uint32)').returns([
      ethereum.Value.fromI32(USDC_DECIMALS),
    ])

    const position = new Position(TOKEN_ID.toString())
    position.tokenId = BigInt.fromI32(TOKEN_ID)
    position.owner = OWNER
    position.origin = OWNER
    position.createdAtTimestamp = BigInt.fromI32(0)
    position.isLiquidated = false
    position.liquidatedOwner = ''
    position.isCollateral = true
    position.isMigrated = false
    position.save()

    const liquidityPosition = new LiquidityPosition(TOKEN_ID.toString())
    liquidityPosition.tokenId = BigInt.fromI32(TOKEN_ID)
    liquidityPosition.position = position.id
    liquidityPosition.pool = USDC_WETH_POOL_ID
    liquidityPosition.tickLower = BigInt.fromI32(-600)
    liquidityPosition.tickUpper = BigInt.fromI32(600)
    liquidityPosition.liquidity = BigInt.fromI32(1)
    liquidityPosition.borrowAmount = BigInt.fromI32(0)
    liquidityPosition.marginShare = BigInt.fromI32(0)
    liquidityPosition.collectedFees0 = BigInt.fromI32(0)
    liquidityPosition.collectedFees1 = BigInt.fromI32(0)
    liquidityPosition.save()
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('legacy LiquidatePosition stores the last event param as surplusAmount (owner refund), summed per day', () => {
    handleLiquidatePositionHelper(LiquidationFields.fromLiquidatePosition(liquidatePositionEvent('95')), TEST_CONFIG)
    assertLiquidationStored()
  })

  test('Liquidate stores the same entity fields, mapping ulToken and discountValue', () => {
    handleLiquidatePositionHelper(LiquidationFields.fromLiquidate(liquidateEvent('95')), TEST_CONFIG)
    assertLiquidationStored()
  })
})
