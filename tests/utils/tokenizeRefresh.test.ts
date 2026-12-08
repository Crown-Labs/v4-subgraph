import { BigDecimal } from '@graphprotocol/graph-ts'
import { afterEach, assert, beforeEach, clearStore, dataSourceMock, describe, test } from 'matchstick-as'

import { Bundle, Token } from '../../src/types/schema'
import { getSubgraphConfig } from '../../src/utils/chains'
import {
  BASE_SEPOLIA_NETWORK,
  initializePool,
  initializeReferencePool,
  mockBaseSepoliaTokens,
  mockErc20,
  mockTokenizeRate,
  modifyLiquidity,
  Q96,
  REFERENCE_POOL_ID,
  swapReferencePool,
  TUSDC_ADDRESS,
} from './baseSepoliaFixtures'

// tUSDT is not in the tWETH/tUSDC pricing pool, so only its own pools' events used to reprice it: after ETH moved
// with no tUSDT event its USD price was rate * ethNow / ethAtItsLastEvent.

const TUSDT_ADDRESS = '0x2adeb1dc04a1e764a79dac93012156b4a5932d5d' // underlying Aave USDT, a stablecoin
// a tUSDT/tUSDC pool that is neither a Kittycorn nor a collateral pool
const OTHER_POOL_ID = '0x00000000000000000000000000000000000000000000000000000000000000ef'

function tusdtUSD(): BigDecimal {
  return Token.load(TUSDT_ADDRESS)!.derivedETH.times(Bundle.load('1')!.ethPriceUSD)
}

function assertNear(actual: BigDecimal, expected: BigDecimal, message: string): void {
  let diff = actual.minus(expected)
  if (diff.lt(BigDecimal.zero())) diff = diff.neg()
  assert.assertTrue(
    diff.le(expected.times(BigDecimal.fromString('0.000000001'))),
    message + ': expected ' + expected.toString() + ', got ' + actual.toString(),
  )
}

describe('tokenize tokens outside the pricing pool follow ethPriceUSD', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(BASE_SEPOLIA_NETWORK)
    mockBaseSepoliaTokens()
    mockErc20(TUSDT_ADDRESS, 'tUSDT', 6)
    // 1 tUSDT = 1.02 USDT
    mockTokenizeRate(TUSDT_ADDRESS, 6, '1020000')
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('a reference-pool swap with no tUSDT event keeps tUSDT at rate * $1', () => {
    initializeReferencePool()
    initializePool(OTHER_POOL_ID, TUSDT_ADDRESS, TUSDC_ADDRESS, Q96, 0, getSubgraphConfig(), 100, 1)
    modifyLiquidity(REFERENCE_POOL_ID)
    modifyLiquidity(OTHER_POOL_ID)
    assertNear(tusdtUSD(), BigDecimal.fromString('1.02'), 'setup: tUSDT at rate * $1')

    swapReferencePool()

    assertNear(tusdtUSD(), BigDecimal.fromString('1.02'), 'tUSDT after ETH 1447.92 -> 1700')
    const tusdt = Token.load(TUSDT_ADDRESS)!
    assertNear(
      tusdt.totalValueLockedUSD,
      tusdt.totalValueLocked.times(BigDecimal.fromString('1.02')),
      'tUSDT totalValueLockedUSD',
    )
  })

  test('initializing the reference pool reprices a tUSDT created while ethPriceUSD was 0', () => {
    initializePool(OTHER_POOL_ID, TUSDT_ADDRESS, TUSDC_ADDRESS, Q96, 0, getSubgraphConfig(), 100, 1)
    assert.stringEquals(Token.load(TUSDT_ADDRESS)!.derivedETH.toString(), '0')

    initializeReferencePool()

    assertNear(tusdtUSD(), BigDecimal.fromString('1.02'), 'tUSDT once ethPriceUSD is set')
  })
})
