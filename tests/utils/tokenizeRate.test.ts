import { BigDecimal } from '@graphprotocol/graph-ts'
import { afterEach, assert, beforeEach, clearStore, dataSourceMock, describe, test } from 'matchstick-as'

import { Bundle, Token } from '../../src/types/schema'
import { ONE_BD } from '../../src/utils/constants'
import { safeDiv } from '../../src/utils/index'
import {
  assertClose,
  BASE_SEPOLIA_NETWORK,
  initializePool,
  initializeReferencePool,
  mockBaseSepoliaTokens,
  mockTokenizeRate,
  mockTokenizeRateProbe,
  mockTokenizeRateReverts,
  modifyLiquidity,
  Q96,
  REFERENCE_POOL_ID,
  swap,
  TOKENIZED_POOL_ID,
  TUSDC_ADDRESS,
  TWETH_ADDRESS,
} from './baseSepoliaFixtures'

// tUSDC (6 decimals) is worth 1.02 USDC and tWETH (18 decimals) 1.01 WETH
const TUSDC_ASSETS_PER_SHARE = '1020000'
const TWETH_ASSETS_PER_SHARE = '1010000000000000000'

function mockYieldingVaults(): void {
  mockTokenizeRate(TUSDC_ADDRESS, 6, TUSDC_ASSETS_PER_SHARE)
  mockTokenizeRate(TWETH_ADDRESS, 18, TWETH_ASSETS_PER_SHARE)
}

describe('tToken pricing by vault share rate', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(BASE_SEPOLIA_NETWORK)
    mockBaseSepoliaTokens()
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('tWETH derivedETH is the WETH rate and tUSDC is the USDC price times its rate', () => {
    mockYieldingVaults()
    initializeReferencePool()

    modifyLiquidity(REFERENCE_POOL_ID)

    const ethPriceUSD = Bundle.load('1')!.ethPriceUSD
    assert.fieldEquals('Token', TWETH_ADDRESS, 'derivedETH', '1.01')
    assertClose(
      Token.load(TUSDC_ADDRESS)!.derivedETH,
      safeDiv(ONE_BD, ethPriceUSD).times(BigDecimal.fromString('1.02')),
      'tUSDC derivedETH',
    )
  })

  test('a tUSDC rate of 1.00000016193 is read at full precision, not rounded to 1', () => {
    // convertToAssets(10^18 shares) of the 6-decimal tUSDC vault; convertToAssets(10^6) would return exactly 1000000
    mockTokenizeRateProbe(TUSDC_ADDRESS, 6, '1000000161930000000')
    initializeReferencePool()

    modifyLiquidity(REFERENCE_POOL_ID)

    const tUsdcUSD = Token.load(TUSDC_ADDRESS)!.derivedETH.times(Bundle.load('1')!.ethPriceUSD)
    assert.assertTrue(
      tUsdcUSD.gt(BigDecimal.fromString('1.00000016')) && tUsdcUSD.lt(BigDecimal.fromString('1.00000017')),
      'one tUSDC should be worth 1.00000016193 USD, got ' + tUsdcUSD.toString(),
    )
  })

  test('a swap on a non-reference tToken pool prices both sides at underlying times rate', () => {
    mockYieldingVaults()
    initializeReferencePool()
    initializePool(TOKENIZED_POOL_ID, TUSDC_ADDRESS, TWETH_ADDRESS, Q96, 0)

    swap(TOKENIZED_POOL_ID, Q96, 0)

    const ethPriceUSD = Bundle.load('1')!.ethPriceUSD
    assert.fieldEquals('Token', TWETH_ADDRESS, 'derivedETH', '1.01')
    assertClose(
      Token.load(TUSDC_ADDRESS)!.derivedETH,
      safeDiv(ONE_BD, ethPriceUSD).times(BigDecimal.fromString('1.02')),
      'tUSDC derivedETH',
    )
  })

  test('a reverting vault prices the tTokens at the underlying, so an outage does not zero them', () => {
    mockTokenizeRateReverts(TUSDC_ADDRESS, 6)
    mockTokenizeRateReverts(TWETH_ADDRESS, 18)
    initializeReferencePool()

    modifyLiquidity(REFERENCE_POOL_ID)

    const ethPriceUSD = Bundle.load('1')!.ethPriceUSD
    assert.fieldEquals('Token', TWETH_ADDRESS, 'derivedETH', '1')
    assert.fieldEquals('Token', TUSDC_ADDRESS, 'derivedETH', safeDiv(ONE_BD, ethPriceUSD).toString())
  })
})
