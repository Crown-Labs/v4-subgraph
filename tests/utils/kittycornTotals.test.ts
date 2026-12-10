import { BigDecimal, BigInt, ethereum } from '@graphprotocol/graph-ts'
import { afterEach, assert, beforeEach, clearStore, dataSourceMock, describe, newMockEvent, test } from 'matchstick-as'

import { handleKittycornDailySnapshot } from '../../src/mappings/dailySnapshot'
import { Bundle, KittycornDayData, KittycornPositionManager, Pool, PoolManager, Token } from '../../src/types/schema'
import { getSubgraphConfig } from '../../src/utils/chains'
import {
  BASE_SEPOLIA_KITTYCORN_PM,
  BASE_SEPOLIA_NETWORK,
  BASE_SEPOLIA_POOL_MANAGER,
  initializePool,
  initializeReferencePool,
  initializeTwethTusdcPool,
  mockBaseSepoliaTokens,
  mockErc20,
  mockTokenizeRate,
  modifyLiquidity,
  Q96,
  setConfigCollateral,
  swapReferencePool,
  TUSDC_ADDRESS,
  TWETH_TUSDC_POOL_ID,
} from './baseSepoliaFixtures'

// The reviewer's repro on PR #41: ETH moved 1447.92 -> 1700 and the Kittycorn TVL went 59106 -> 69396 while the
// pools themselves still summed to 59106, because each pool's share was its ETH value from its own last event. ETH
// moves on a swap in the Circle USDC/WETH price pool, which is not a Kittycorn pool.

const TUSDT_ADDRESS = '0x2adeb1dc04a1e764a79dac93012156b4a5932d5d' // underlying Aave USDT, a stablecoin
// the base-sepolia tUSDT/tUSDC 0.01% pool: two stablecoin tTokens, so its USD value must not follow ethPriceUSD
const STABLE_POOL_ID = '0x00000000000000000000000000000000000000000000000000000000000000ee'

function kpm(): KittycornPositionManager {
  return KittycornPositionManager.load(BASE_SEPOLIA_KITTYCORN_PM)!
}

function poolUSD(id: string): BigDecimal {
  return Pool.load(id)!.totalValueLockedUSD
}

function dayRow(block: ethereum.Block): KittycornDayData {
  return KittycornDayData.load((block.timestamp.toI32() / 86400).toString())!
}

// relative tolerance: the values are tens of thousands and BigDecimal division leaves noise far below this
function assertNear(actual: BigDecimal, expected: BigDecimal, message: string): void {
  let diff = actual.minus(expected)
  if (diff.lt(BigDecimal.zero())) diff = diff.neg()
  assert.assertTrue(
    diff.le(expected.times(BigDecimal.fromString('0.000000001'))),
    message + ': expected ' + expected.toString() + ', got ' + actual.toString(),
  )
}

describe('Kittycorn totals follow ethPriceUSD', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(BASE_SEPOLIA_NETWORK)
    mockBaseSepoliaTokens()
    mockErc20(TUSDT_ADDRESS, 'tUSDT', 6)
    mockTokenizeRate(TUSDT_ADDRESS, 6, '1000000')

    initializeReferencePool()
    initializePool(STABLE_POOL_ID, TUSDT_ADDRESS, TUSDC_ADDRESS, Q96, 0, getSubgraphConfig(), 100, 1)
    setConfigCollateral(STABLE_POOL_ID)
    initializeTwethTusdcPool()
    modifyLiquidity(TWETH_TUSDC_POOL_ID, BASE_SEPOLIA_KITTYCORN_PM)
    modifyLiquidity(STABLE_POOL_ID, BASE_SEPOLIA_KITTYCORN_PM)
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('a reference-pool swap leaves the stablecoin pool and the totals at the current pool USD value', () => {
    const stableBefore = poolUSD(STABLE_POOL_ID)
    assert.assertTrue(stableBefore.gt(BigDecimal.fromString('50000')), 'setup: stable pool holds ~59k USD')

    swapReferencePool()

    const stableAfter = poolUSD(STABLE_POOL_ID)
    assertNear(stableAfter, stableBefore, 'stable pool USD does not move with ETH')
    const poolsUSD = stableAfter.plus(poolUSD(TWETH_TUSDC_POOL_ID))
    assertNear(kpm().totalValueLockedUSD, poolsUSD, 'Kittycorn TVL is the summed pool USD')
    assertNear(kpm().totalCollateralUSD, stableAfter, 'collateral is the collateral pool USD value')
    assertNear(
      PoolManager.load(BASE_SEPOLIA_POOL_MANAGER)!.totalValueLockedUSD,
      poolsUSD,
      'PoolManager TVL is the summed pool USD',
    )
  })

  test('the day row carries the repriced totals', () => {
    swapReferencePool()

    const row = dayRow(newMockEvent().block)
    assertNear(row.tvlUSD, poolUSD(STABLE_POOL_ID).plus(poolUSD(TWETH_TUSDC_POOL_ID)), 'day row TVL')
    assertNear(row.collateralUSD, poolUSD(STABLE_POOL_ID), 'day row collateral')
  })

  test('a reference-pool swap reprices the stablecoin tToken that is not in the reference pool', () => {
    const tusdt = Token.load(TUSDT_ADDRESS)!
    swapReferencePool()

    // 1 tUSDT = 1 USD, so its USD TVL is its token TVL
    const after = Token.load(TUSDT_ADDRESS)!
    assertNear(after.derivedETH.times(Bundle.load('1')!.ethPriceUSD), BigDecimal.fromString('1'), 'tUSDT USD price')
    assertNear(after.totalValueLockedUSD, tusdt.totalValueLocked, 'tUSDT totalValueLockedUSD')
  })

  test('the daily snapshot reprices the pools at the current tToken rate', () => {
    const stable = Pool.load(STABLE_POOL_ID)!
    // tUSDT's vault rate rose 10% with no event in its pool
    mockTokenizeRate(TUSDT_ADDRESS, 6, '1100000')

    const block = newMockEvent().block
    block.timestamp = block.timestamp.plus(BigInt.fromI32(86400))
    handleKittycornDailySnapshot(block)

    const expected = stable.totalValueLockedToken0
      .times(BigDecimal.fromString('1.1'))
      .plus(stable.totalValueLockedToken1)
    assertNear(poolUSD(STABLE_POOL_ID), expected, 'stable pool USD at the new rate')
    assertNear(kpm().totalCollateralUSD, expected, 'collateral at the new rate')
    assertNear(dayRow(block).collateralUSD, expected, 'day row collateral at the new rate')
    assertNear(dayRow(block).tvlUSD, expected.plus(poolUSD(TWETH_TUSDC_POOL_ID)), 'day row TVL is the summed pool USD')
  })
})
