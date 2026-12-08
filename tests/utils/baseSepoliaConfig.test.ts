import { BigDecimal } from '@graphprotocol/graph-ts'
import { afterEach, assert, beforeEach, clearStore, dataSourceMock, describe, test } from 'matchstick-as'

import { Bundle, Pool, PoolManager, Token } from '../../src/types/schema'
import { ONE_BD } from '../../src/utils/constants'
import { safeDiv } from '../../src/utils/index'
import { createAndStoreTestToken } from '../handlers/constants'
import {
  AAVE_USDC_ADDRESS,
  assertBetween,
  BASE_SEPOLIA_NETWORK,
  createUnderlyingUsdc,
  initializePool,
  initializeReferencePool,
  initializeTwethTusdcPool,
  mockBaseSepoliaTokens,
  modifyLiquidity,
  Q96,
  REFERENCE_POOL_ID,
  swapReferencePool,
  swapTwethTusdcPool,
  TOKENIZED_POOL_ID,
  TUSDC_ADDRESS,
  TWETH_ADDRESS,
  TWETH_TUSDC_POOL_ID,
  UNKNOWN_POOL_ID,
  UNKNOWN_TOKEN_A,
  UNKNOWN_TOKEN_B,
  USDC_ADDRESS,
  WETH_ADDRESS,
} from './baseSepoliaFixtures'

// Exercises the real base-sepolia config from src/utils/chains.ts (no injected TEST_CONFIG).

describe('base-sepolia config', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(BASE_SEPOLIA_NETWORK)
    mockBaseSepoliaTokens()
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('reference pool Circle USDC/WETH 1% sets bundle.ethPriceUSD to USDC per WETH', () => {
    initializeReferencePool()

    assertBetween(Bundle.load('1')!.ethPriceUSD, '1447.91', '1447.92', 'ethPriceUSD')

    initializeTwethTusdcPool()
    modifyLiquidity(TWETH_TUSDC_POOL_ID)
    const tWETH = Token.load(TWETH_ADDRESS)!
    assertBetween(tWETH.derivedETH.times(Bundle.load('1')!.ethPriceUSD), '1447.91', '1447.92', 'tWETH USD price')
  })

  test('a swap in the Kittycorn tWETH/tUSDC pool does not move ethPriceUSD', () => {
    initializeReferencePool()
    initializeTwethTusdcPool()
    modifyLiquidity(TWETH_TUSDC_POOL_ID)

    swapTwethTusdcPool()

    assertBetween(Bundle.load('1')!.ethPriceUSD, '1447.91', '1447.92', 'ethPriceUSD')
  })

  test('initializing the reference pool reprices stablecoins seen while ethPriceUSD was 0', () => {
    // Aave USDC was priced at safeDiv(1, 0) = 0 before the reference pool existed
    createUnderlyingUsdc(BigDecimal.zero())
    assert.fieldEquals('Token', AAVE_USDC_ADDRESS, 'derivedETH', '0')

    initializeReferencePool()

    const ethPriceUSD = Bundle.load('1')!.ethPriceUSD
    assert.fieldEquals('Token', AAVE_USDC_ADDRESS, 'derivedETH', safeDiv(ONE_BD, ethPriceUSD).toString())
  })

  test('a swap in the reference pool moves ethPriceUSD and reprices USDC, WETH and the tTokens in the same event', () => {
    initializeReferencePool()
    initializeTwethTusdcPool()
    modifyLiquidity(REFERENCE_POOL_ID)
    modifyLiquidity(TWETH_TUSDC_POOL_ID)

    swapReferencePool()

    const ethPriceUSD = Bundle.load('1')!.ethPriceUSD
    assertBetween(ethPriceUSD, '1699.99', '1700.01', 'ethPriceUSD')
    assert.fieldEquals('Token', WETH_ADDRESS, 'derivedETH', '1')
    assert.fieldEquals('Token', USDC_ADDRESS, 'derivedETH', safeDiv(ONE_BD, ethPriceUSD).toString())
    assert.fieldEquals('Token', TWETH_ADDRESS, 'derivedETH', '1')
    assert.fieldEquals('Token', TUSDC_ADDRESS, 'derivedETH', safeDiv(ONE_BD, ethPriceUSD).toString())

    const pool = Pool.load(REFERENCE_POOL_ID)!
    const expectedTvlETH = pool.totalValueLockedToken0
      .times(Token.load(USDC_ADDRESS)!.derivedETH)
      .plus(pool.totalValueLockedToken1)
    assert.fieldEquals('Pool', REFERENCE_POOL_ID, 'totalValueLockedETH', expectedTvlETH.toString())
  })

  test('tWETH derivedETH follows WETH after ModifyLiquidity on a tWETH pool', () => {
    initializeReferencePool()
    initializePool(TOKENIZED_POOL_ID, TUSDC_ADDRESS, TWETH_ADDRESS, Q96, 0)

    // tokenized tokens skip findNativePerToken on Initialize
    assert.fieldEquals('Token', TWETH_ADDRESS, 'derivedETH', '0')

    modifyLiquidity(TOKENIZED_POOL_ID)

    // WETH is the underlying, so tWETH is 1 ETH without needing a WETH Token entity
    assert.fieldEquals('Token', TWETH_ADDRESS, 'derivedETH', '1')
  })

  test('tUSDC derivedETH is recomputed from the current ETH price instead of copied from a stale underlying', () => {
    initializeReferencePool()
    const ethPriceUSD = Bundle.load('1')!.ethPriceUSD

    // The underlying is only refreshed when one of its own pools is swapped. Give it a derivedETH that
    // belonged to an earlier ETH price (1/903 ETH, i.e. ~$2 per tUSDC at the current price).
    const stale = BigDecimal.fromString('0.001107')
    const underlying = createAndStoreTestToken({
      address: AAVE_USDC_ADDRESS,
      symbol: 'USDC',
      name: 'USD Coin',
      totalSupply: '1000000',
      decimals: '6',
      balanceOf: '0',
    })
    underlying.derivedETH = stale
    underlying.save()

    initializePool(TOKENIZED_POOL_ID, TUSDC_ADDRESS, TWETH_ADDRESS, Q96, 0)
    modifyLiquidity(TOKENIZED_POOL_ID)

    const expected = safeDiv(ONE_BD, ethPriceUSD).toString()
    assert.fieldEquals('Token', TUSDC_ADDRESS, 'derivedETH', expected)
    assert.assertTrue(Token.load(TUSDC_ADDRESS)!.derivedETH.notEqual(stale), 'tUSDC must not inherit the stale value')
  })

  test('skips a pool between unknown tokens without creating entities or calling the tokens', () => {
    initializePool(UNKNOWN_POOL_ID, UNKNOWN_TOKEN_A, UNKNOWN_TOKEN_B, Q96, 0)

    assert.notInStore('Pool', UNKNOWN_POOL_ID)
    assert.notInStore('Token', UNKNOWN_TOKEN_A)
    assert.notInStore('Token', UNKNOWN_TOKEN_B)
    assert.entityCount('PoolDayData', 0)
  })

  test('keeps the PoolManager and Bundle singletons when the first pool seen is skipped', () => {
    initializePool(UNKNOWN_POOL_ID, UNKNOWN_TOKEN_A, UNKNOWN_TOKEN_B, Q96, 0)

    assert.fieldEquals(
      'PoolManager',
      PoolManager.load('0x05e73354cfdd6745c338b50bcfdfa3aa6fa03408')!.id,
      'poolCount',
      '0',
    )
    assert.fieldEquals('Bundle', '1', 'ethPriceUSD', '0')

    // later handlers on the skipped pool must return quietly instead of hitting a null assert
    modifyLiquidity(UNKNOWN_POOL_ID)
    assert.entityCount('ModifyLiquidity', 0)
    assert.entityCount('Transaction', 0)
  })

  test('still indexes the reference pool and tokenize pools with the allowlist on', () => {
    initializeReferencePool()
    initializePool(TOKENIZED_POOL_ID, TUSDC_ADDRESS, TWETH_ADDRESS, Q96, 0)

    assert.fieldEquals('Pool', REFERENCE_POOL_ID, 'id', REFERENCE_POOL_ID)
    assert.fieldEquals('Pool', TOKENIZED_POOL_ID, 'id', TOKENIZED_POOL_ID)
    assert.fieldEquals('PoolManager', '0x05e73354cfdd6745c338b50bcfdfa3aa6fa03408', 'poolCount', '2')
  })
})
