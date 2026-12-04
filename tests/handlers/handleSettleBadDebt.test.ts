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

import { handleEnableCollateral, handleSettleBadDebt } from '../../src/mappings/bank'
import { EnableCollateral, SettleBadDebt } from '../../src/types/KittycornBank/KittycornBank'
import { BorrowAsset, LiquidityPosition } from '../../src/types/schema'
import { ZERO_BI } from '../../src/utils/constants'
import { MOCK_EVENT, TEST_NETWORK } from './constants'

const POOL_ID = '0x0000000000000000000000000000000000000000000000000000000000000001'
const OWNER = '0xa11ce00000000000000000000000000000000001'
const UL_TOKEN = '0x0a215d8ba66387dca84b284d18c3b4ec3de6e54a'

function mockTotalDebt(total: i32): void {
  createMockedFunction(MOCK_EVENT.address, 'getTotalDebtBalance', 'getTotalDebtBalance(address):(uint256)')
    .withArgs([ethereum.Value.fromAddress(Address.fromString(UL_TOKEN))])
    .returns([ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(total))])
}

function createEnableCollateralEvent(positionId: i32, tokenId: i32): EnableCollateral {
  return new EnableCollateral(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    [
      new ethereum.EventParam('positionId', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(positionId))),
      new ethereum.EventParam('tokenId', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(tokenId))),
      new ethereum.EventParam('owner', ethereum.Value.fromAddress(Address.fromString(OWNER))),
    ],
    MOCK_EVENT.receipt,
  )
}

function createSettleBadDebtEvent(principal: BigInt): SettleBadDebt {
  return new SettleBadDebt(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    [
      new ethereum.EventParam('positionId', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(3))),
      new ethereum.EventParam('ulToken', ethereum.Value.fromAddress(Address.fromString(UL_TOKEN))),
      new ethereum.EventParam('principal', ethereum.Value.fromUnsignedBigInt(principal)),
      new ethereum.EventParam('reserveUsed', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(100))),
      new ethereum.EventParam('holderLoss', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(300))),
      new ethereum.EventParam('feeWaived', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(7))),
    ],
    MOCK_EVENT.receipt,
  )
}

describe('handleSettleBadDebt', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(TEST_NETWORK)
    const borrowAsset = new BorrowAsset(UL_TOKEN)
    borrowAsset.token = UL_TOKEN
    borrowAsset.totalSupply = ZERO_BI
    borrowAsset.supplyAPY = ZERO_BI
    borrowAsset.borrowAPY = ZERO_BI
    borrowAsset.allowBorrow = true
    borrowAsset.borrowFee = ZERO_BI
    borrowAsset.totalBorrowAmount = BigInt.fromI32(1000)
    borrowAsset.save()
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('sets BorrowAsset totalBorrowAmount to the Bank value after the settlement', () => {
    mockTotalDebt(600)
    handleSettleBadDebt(createSettleBadDebtEvent(BigInt.fromI32(400)))

    assert.fieldEquals('BorrowAsset', UL_TOKEN, 'totalBorrowAmount', '600')
  })

  test('takes the Bank value even when it differs from stored minus principal', () => {
    mockTotalDebt(650)
    handleSettleBadDebt(createSettleBadDebtEvent(BigInt.fromI32(400)))

    assert.fieldEquals('BorrowAsset', UL_TOKEN, 'totalBorrowAmount', '650')
  })

  test('lowers the borrowAmount of the NFT the Bank positionId maps to', () => {
    handleEnableCollateral(createEnableCollateralEvent(3, 75))
    const liquidityPosition = new LiquidityPosition('75')
    liquidityPosition.tokenId = BigInt.fromI32(75)
    liquidityPosition.pool = POOL_ID
    liquidityPosition.tickLower = BigInt.fromI32(-600)
    liquidityPosition.tickUpper = BigInt.fromI32(600)
    liquidityPosition.liquidity = BigInt.fromI32(1)
    liquidityPosition.borrowAmount = BigInt.fromI32(1000)
    liquidityPosition.save()

    mockTotalDebt(600)
    handleSettleBadDebt(createSettleBadDebtEvent(BigInt.fromI32(400)))

    assert.fieldEquals('LiquidityPosition', '75', 'borrowAmount', '600')
  })
})
