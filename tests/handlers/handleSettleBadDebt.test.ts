import { Address, BigInt, ethereum } from '@graphprotocol/graph-ts'
import { afterEach, assert, beforeEach, clearStore, describe, test } from 'matchstick-as'

import { handleSettleBadDebt } from '../../src/mappings/bank'
import { SettleBadDebt } from '../../src/types/KittycornBank/KittycornBank'
import { BorrowAsset } from '../../src/types/schema'
import { ZERO_BI } from '../../src/utils/constants'
import { MOCK_EVENT } from './constants'

const UL_TOKEN = '0x0a215d8ba66387dca84b284d18c3b4ec3de6e54a'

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
  })

  test('lowers BorrowAsset totalBorrowAmount by the settled principal', () => {
    handleSettleBadDebt(createSettleBadDebtEvent(BigInt.fromI32(400)))

    assert.fieldEquals('BorrowAsset', UL_TOKEN, 'totalBorrowAmount', '600')
  })
})
