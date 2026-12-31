import { Bytes, ethereum } from '@graphprotocol/graph-ts'
import { afterEach, assert, beforeEach, clearStore, dataSourceMock, describe, test } from 'matchstick-as'

import { handleDelistCollateral } from '../../src/mappings/bank'
import { DelistCollateralPool } from '../../src/types/KittycornBank/KittycornBank'
import {
  BASE_SEPOLIA_NETWORK,
  setCollateralPool,
  TOKENIZED_POOL_ID,
  UNKNOWN_POOL_ID,
} from '../utils/baseSepoliaFixtures'
import { MOCK_EVENT } from './constants'

function delistCollateralPool(poolId: string): void {
  const event = new DelistCollateralPool(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    [new ethereum.EventParam('poolId', ethereum.Value.fromFixedBytes(Bytes.fromHexString(poolId) as Bytes))],
    MOCK_EVENT.receipt,
  )
  handleDelistCollateral(event)
}

describe('handleDelistCollateral', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(BASE_SEPOLIA_NETWORK)
    setCollateralPool(TOKENIZED_POOL_ID)
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('clears allowCollateral and keeps the pool configured with its terms', () => {
    assert.fieldEquals('PoolAllowCollateral', TOKENIZED_POOL_ID, 'allowCollateral', 'true')

    delistCollateralPool(TOKENIZED_POOL_ID)

    assert.entityCount('PoolAllowCollateral', 1)
    assert.fieldEquals('PoolAllowCollateral', TOKENIZED_POOL_ID, 'allowCollateral', 'false')
    assert.fieldEquals('PoolAllowCollateral', TOKENIZED_POOL_ID, 'maxLTV', '7000')
    assert.fieldEquals('PoolAllowCollateral', TOKENIZED_POOL_ID, 'liquidationThreshold', '8000')
    assert.fieldEquals('PoolAllowCollateral', TOKENIZED_POOL_ID, 'liquidationFee', '1500')
  })

  test('a delist for a pool that was never configured creates nothing', () => {
    delistCollateralPool(UNKNOWN_POOL_ID)

    assert.entityCount('PoolAllowCollateral', 1)
    assert.notInStore('PoolAllowCollateral', UNKNOWN_POOL_ID)
    assert.fieldEquals('PoolAllowCollateral', TOKENIZED_POOL_ID, 'allowCollateral', 'true')
  })
})
