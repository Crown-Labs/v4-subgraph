import { BigDecimal } from '@graphprotocol/graph-ts'
import { afterEach, assert, beforeEach, clearStore, dataSourceMock, describe, test } from 'matchstick-as'

import { Bundle, Pool, Token } from '../../src/types/schema'
import { getSubgraphConfig, SubgraphConfig } from '../../src/utils/chains'
import { ONE_BD } from '../../src/utils/constants'
import { safeDiv } from '../../src/utils/index'
import {
  AAVE_USDC_ADDRESS,
  assertClose,
  BASE_SEPOLIA_NETWORK,
  initializePool,
  initializeReferencePool,
  mockBaseSepoliaTokens,
  mockErc20,
  mockTokenizeRate,
  mockTokenizeRateProbe,
  mockTokenizeRateReverts,
  modifyLiquidity,
  Q96,
  REFERENCE_POOL_ID,
  swap,
  swapReferencePool,
  TOKENIZED_POOL_ID,
  TUSDC_ADDRESS,
  TWETH_ADDRESS,
  WETH_ADDRESS,
} from './baseSepoliaFixtures'

const TUSDC_ASSETS_PER_SHARE = '1020000'
const TWETH_ASSETS_PER_SHARE = '1010000000000000000'

function assertBetween(value: BigDecimal, low: string, high: string, label: string): void {
  assert.assertTrue(
    value.gt(BigDecimal.fromString(low)) && value.lt(BigDecimal.fromString(high)),
    label + ' should be in (' + low + ', ' + high + '), got ' + value.toString(),
  )
}

function mockYieldingVaults(): void {
  mockTokenizeRate(TUSDC_ADDRESS, 6, TUSDC_ASSETS_PER_SHARE)
  mockTokenizeRate(TWETH_ADDRESS, 18, TWETH_ASSETS_PER_SHARE)
}

// Uniswap orders currency0 < currency1, so these addresses put the tWETH-like token at token0 and the stablecoin at token1
const SYNTH_TWETH = '0x1000000000000000000000000000000000000001'
const SYNTH_TUSDC = '0x2000000000000000000000000000000000000002'
const SYNTH_POOL_ID = '0x00000000000000000000000000000000000000000000000000000000000000dd'
const SYNTH_POOL_SQRT_PRICE_X96 = '3068600000000000000000000'
const SYNTH_POOL_TICK = -200200

function stablecoinIsToken1Config(): SubgraphConfig {
  const config = getSubgraphConfig()
  config.stablecoinWrappedNativePoolId = SYNTH_POOL_ID
  config.stablecoinIsToken0 = false
  config.tokenizes = [
    [SYNTH_TWETH, WETH_ADDRESS],
    [SYNTH_TUSDC, AAVE_USDC_ADDRESS],
  ]
  return config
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

  test('ethPriceUSD is the pool price times rateStable over rateWrapped', () => {
    mockYieldingVaults()

    initializeReferencePool()

    assertBetween(Pool.load(REFERENCE_POOL_ID)!.token0Price, '1570.75', '1570.76', 'pool token0Price')
    assertBetween(Bundle.load('1')!.ethPriceUSD, '1586.30', '1586.32', 'ethPriceUSD')
  })

  test('one tUSDC is worth 1.02 USD and one tWETH 1.01 times the ETH price', () => {
    mockYieldingVaults()
    initializeReferencePool()

    modifyLiquidity(REFERENCE_POOL_ID)

    const ethPriceUSD = Bundle.load('1')!.ethPriceUSD
    assertBetween(Token.load(TUSDC_ADDRESS)!.derivedETH.times(ethPriceUSD), '1.0199999', '1.0200001', 'tUSDC USD')
    assertBetween(
      Token.load(TWETH_ADDRESS)!.derivedETH.times(ethPriceUSD),
      '1602.16',
      '1602.18',
      'tWETH USD (1.01 * 1586.31)',
    )

    const pool = Pool.load(REFERENCE_POOL_ID)!
    assertClose(
      pool.totalValueLockedUSD,
      pool.totalValueLockedToken0
        .times(Token.load(TUSDC_ADDRESS)!.derivedETH)
        .times(ethPriceUSD)
        .plus(pool.totalValueLockedToken1.times(Token.load(TWETH_ADDRESS)!.derivedETH).times(ethPriceUSD)),
      'pool TVL USD',
    )
  })

  test('a swap in the reference pool keeps applying both rates to the new price', () => {
    mockYieldingVaults()
    initializeReferencePool()
    modifyLiquidity(REFERENCE_POOL_ID)

    swapReferencePool()

    assertBetween(Bundle.load('1')!.ethPriceUSD, '1716.82', '1716.85', 'ethPriceUSD')
    assertBetween(
      Token.load(TUSDC_ADDRESS)!.derivedETH.times(Bundle.load('1')!.ethPriceUSD),
      '1.0199999',
      '1.0200001',
      'tUSDC USD',
    )
  })

  test('a reverting vault leaves ethPriceUSD at the pool price', () => {
    mockTokenizeRateReverts(TUSDC_ADDRESS, 6)
    mockTokenizeRateReverts(TWETH_ADDRESS, 18)

    initializeReferencePool()

    assert.fieldEquals('Bundle', '1', 'ethPriceUSD', Pool.load(REFERENCE_POOL_ID)!.token0Price.toString())
  })

  test('ethPriceUSD takes the token1 price and both rates when the stablecoin is token1', () => {
    mockErc20(SYNTH_TWETH, 'tWETH', 18)
    mockErc20(SYNTH_TUSDC, 'tUSDC', 6)
    mockTokenizeRate(SYNTH_TWETH, 18, TWETH_ASSETS_PER_SHARE)
    mockTokenizeRate(SYNTH_TUSDC, 6, TUSDC_ASSETS_PER_SHARE)
    const config = stablecoinIsToken1Config()

    initializePool(SYNTH_POOL_ID, SYNTH_TWETH, SYNTH_TUSDC, SYNTH_POOL_SQRT_PRICE_X96, SYNTH_POOL_TICK, config)

    const token1Price = Pool.load(SYNTH_POOL_ID)!.token1Price
    assertBetween(token1Price, '1500', '1501', 'pool token1Price')
    assertClose(
      Bundle.load('1')!.ethPriceUSD,
      token1Price.times(BigDecimal.fromString('1.02')).div(BigDecimal.fromString('1.01')),
      'ethPriceUSD',
    )
  })
})
