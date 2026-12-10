import { afterEach, assert, beforeEach, clearStore, dataSourceMock, describe, test } from 'matchstick-as'

import { Bundle } from '../../src/types/schema'
import { getSubgraphConfig } from '../../src/utils/chains'
import { ONE_BD } from '../../src/utils/constants'
import { safeDiv } from '../../src/utils/index'
import {
  BASE_SEPOLIA_NETWORK,
  initializeReferencePool,
  initializeTwethTusdcPool,
  mockBaseSepoliaErc20s,
  modifyLiquidity,
  SOME_SENDER,
  TUSDC_ADDRESS,
  TWETH_ADDRESS,
  TWETH_TUSDC_POOL_ID,
} from './baseSepoliaFixtures'

// Matchstick keeps createMockedFunction mocks for the whole file, so this suite is separate and never
// mocks convertToAssets: a vault call from any test here aborts it.
describe('tokenizeRateFromVault false', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(BASE_SEPOLIA_NETWORK)
    mockBaseSepoliaErc20s()
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('never calls the vault and prices tTokens 1:1 with the underlying', () => {
    const config = getSubgraphConfig()
    config.tokenizeRateFromVault = false

    initializeReferencePool(config)
    initializeTwethTusdcPool(config)
    modifyLiquidity(TWETH_TUSDC_POOL_ID, SOME_SENDER, config)

    const ethPriceUSD = Bundle.load('1')!.ethPriceUSD
    assert.fieldEquals('Token', TWETH_ADDRESS, 'derivedETH', '1')
    assert.fieldEquals('Token', TUSDC_ADDRESS, 'derivedETH', safeDiv(ONE_BD, ethPriceUSD).toString())
  })
})
