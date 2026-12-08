import { BigDecimal } from '@graphprotocol/graph-ts'

import { Bundle, KittycornPositionManager, Pool, PoolAllowCollateral, PoolManager, Token } from '../types/schema'
import { loadKittycornPositionManager } from '.'
import { SubgraphConfig } from './chains'
import { ZERO_BD } from './constants'
import { applyTokenizeDerivedETH, findNativePerToken } from './pricing'
import { getIsTokenize } from './token'

// Adds a pool flagged isKittycornLiquidity or configured as collateral to manager.kittycornPools. The caller saves.
export function registerKittycornPool(manager: KittycornPositionManager, poolId: string): void {
  const ids = manager.kittycornPools
  if (ids.includes(poolId)) return
  ids.push(poolId)
  manager.kittycornPools = ids
}

// Sets the Kittycorn TVL and collateral totals from each registered pool's stored totalValueLockedETH. Delisted pools
// keep their PoolAllowCollateral and stay in the collateral total. The caller saves.
export function sumKittycornTotals(manager: KittycornPositionManager, ethPriceUSD: BigDecimal): void {
  let tvlETH = ZERO_BD
  let collateralETH = ZERO_BD
  const ids = manager.kittycornPools
  for (let i = 0; i < ids.length; i++) {
    const pool = Pool.load(ids[i])
    if (pool === null) continue
    if (pool.isKittycornLiquidity) tvlETH = tvlETH.plus(pool.totalValueLockedETH)
    if (PoolAllowCollateral.load(ids[i]) !== null) collateralETH = collateralETH.plus(pool.totalValueLockedETH)
  }
  manager.totalValueLockedETH = tvlETH
  manager.totalValueLockedUSD = tvlETH.times(ethPriceUSD)
  manager.totalCollateralETH = collateralETH
  manager.totalCollateralUSD = collateralETH.times(ethPriceUSD)
}

// A pool's stored totalValueLockedETH is priced when the pool itself last had an event, so a stablecoin pool's share
// of the totals drifts with every ethPriceUSD move. Call this when ethPriceUSD changes and at each daily snapshot poll:
// it reprices every token of the registered pools (one convertToAssets call per tToken where tokenizeRateFromVault),
// rewrites each pool's TVL and the token's totalValueLockedUSD, keeps PoolManager's sum in step, and re-sums the
// Kittycorn totals. Tokens in `current` were just priced and saved by the caller and are not repriced. The caller
// writes the day row afterwards.
export function revalueKittycornPools(config: SubgraphConfig, current: string[]): void {
  const bundle = Bundle.load('1')
  if (bundle === null) return
  const ethPriceUSD = bundle.ethPriceUSD
  const manager = loadKittycornPositionManager(config.kittycornPositionManagerAddress)
  const poolManager = PoolManager.load(config.poolManagerAddress)
  const priced = current.slice(0)

  const ids = manager.kittycornPools
  for (let i = 0; i < ids.length; i++) {
    const pool = Pool.load(ids[i])
    if (pool === null) continue
    const token0 = repricedToken(pool.token0, config, ethPriceUSD, priced)
    const token1 = repricedToken(pool.token1, config, ethPriceUSD, priced)
    if (token0 === null || token1 === null) continue

    const tvlETH = pool.totalValueLockedToken0
      .times(token0.derivedETH)
      .plus(pool.totalValueLockedToken1.times(token1.derivedETH))
    if (poolManager !== null) {
      poolManager.totalValueLockedETH = poolManager.totalValueLockedETH.minus(pool.totalValueLockedETH).plus(tvlETH)
    }
    pool.totalValueLockedETH = tvlETH
    pool.totalValueLockedUSD = tvlETH.times(ethPriceUSD)
    pool.save()
  }

  if (poolManager !== null) {
    poolManager.totalValueLockedUSD = poolManager.totalValueLockedETH.times(ethPriceUSD)
    poolManager.save()
  }
  sumKittycornTotals(manager, ethPriceUSD)
  manager.save()
}

function repricedToken(id: string, config: SubgraphConfig, ethPriceUSD: BigDecimal, priced: string[]): Token | null {
  const token = Token.load(id)
  if (token === null || priced.includes(id)) return token
  priced.push(id)
  if (getIsTokenize(id, config.tokenizes)) {
    applyTokenizeDerivedETH(token, config)
  } else {
    token.derivedETH = findNativePerToken(
      token,
      config.wrappedNativeAddress,
      config.stablecoinAddresses,
      config.minimumNativeLocked,
    )
  }
  token.totalValueLockedUSD = token.totalValueLocked.times(token.derivedETH).times(ethPriceUSD)
  token.save()
  return token
}
