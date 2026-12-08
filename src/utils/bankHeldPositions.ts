import { Address, BigInt, ethereum, log, store } from '@graphprotocol/graph-ts'

import { KittycornBank, KittycornBank__getPositionValueInput_poolKeyStruct } from '../types/KittycornBank/KittycornBank'
import { BankHeldPosition, LiquidityPosition, Pool, Position } from '../types/schema'
import { loadKittycornPositionManager } from '.'
import { SubgraphConfig } from './chains'
import { AAVE_ORACLE_BASE_CURRENCY_UNIT, ZERO_BD } from './constants'
import { updateKittycornDayData } from './intervalUpdates'

// EnableCollateral: one getPositionValue call for the new position.
export function addBankHeldPosition(
  tokenId: BigInt,
  positionId: BigInt,
  block: ethereum.Block,
  subgraphConfig: SubgraphConfig,
): void {
  const id = tokenId.toString()
  let held = BankHeldPosition.load(id)
  if (held === null) {
    held = new BankHeldPosition(id)
    held.tokenId = tokenId
    held.valueUSD = ZERO_BD
    held.valuedAtBlock = block.number
    const manager = loadKittycornPositionManager(subgraphConfig.kittycornPositionManagerAddress)
    const ids = manager.bankHeldPositions
    ids.push(id)
    manager.bankHeldPositions = ids
    manager.save()
  }
  held.positionId = positionId
  if (Position.load(id) !== null) held.position = id
  revalue(held, block, bank(subgraphConfig))
  held.save()
  sumBankValues(block, subgraphConfig, false)
}

// IncreasePositionLiquidity and DecreasePositionLiquidity: one getPositionValue call when the Bank holds the position.
// A full decrease emits DisableCollateral before DecreasePositionLiquidity, so the entry is already gone and is
// neither revalued nor re-added.
export function revalueBankHeldPosition(tokenId: BigInt, block: ethereum.Block, subgraphConfig: SubgraphConfig): void {
  const held = BankHeldPosition.load(tokenId.toString())
  if (held === null) return
  revalue(held, block, bank(subgraphConfig))
  held.save()
  sumBankValues(block, subgraphConfig, false)
}

// DisableCollateral and liquidations: no call.
export function removeBankHeldPosition(tokenId: BigInt, block: ethereum.Block, subgraphConfig: SubgraphConfig): void {
  const id = tokenId.toString()
  if (BankHeldPosition.load(id) === null) return
  store.remove('BankHeldPosition', id)

  const manager = loadKittycornPositionManager(subgraphConfig.kittycornPositionManagerAddress)
  const ids = manager.bankHeldPositions
  const index = ids.indexOf(id)
  if (index >= 0) ids.splice(index, 1)
  manager.bankHeldPositions = ids
  manager.save()
  sumBankValues(block, subgraphConfig, false)
}

// Sums the stored values into KittycornPositionManager.bankCollateralUSD and the day's KittycornDayData: the LP
// principal value of the held positions per getPositionValue, excluding margin and uncollected fees. With revalueAll,
// first calls getPositionValue once per held position.
export function sumBankValues(block: ethereum.Block, subgraphConfig: SubgraphConfig, revalueAll: boolean): void {
  const manager = loadKittycornPositionManager(subgraphConfig.kittycornPositionManagerAddress)
  const contract = bank(subgraphConfig)
  let total = ZERO_BD
  const ids = manager.bankHeldPositions
  for (let i = 0; i < ids.length; i++) {
    const held = BankHeldPosition.load(ids[i])
    if (held === null) continue
    if (revalueAll) {
      revalue(held, block, contract)
      held.save()
    }
    total = total.plus(held.valueUSD)
  }
  manager.bankCollateralUSD = total
  manager.save()
  updateKittycornDayData(block, subgraphConfig.kittycornPositionManagerAddress)
}

function bank(subgraphConfig: SubgraphConfig): KittycornBank {
  return KittycornBank.bind(Address.fromString(subgraphConfig.kittycornBankAddress))
}

// getPositionValue is in Aave oracle base-currency units (USD, 8 decimals). On a revert, or when the position's pool
// is not indexed, the previous value stays.
function revalue(held: BankHeldPosition, block: ethereum.Block, contract: KittycornBank): void {
  const liquidityPosition = LiquidityPosition.load(held.id)
  const pool = liquidityPosition !== null ? Pool.load(liquidityPosition.pool) : null
  if (pool === null) {
    log.warning('bankHeldPositions: no pool for tokenId {}, value not updated', [held.id])
    return
  }
  const poolKey = changetype<KittycornBank__getPositionValueInput_poolKeyStruct>([
    ethereum.Value.fromAddress(Address.fromString(pool.token0)),
    ethereum.Value.fromAddress(Address.fromString(pool.token1)),
    ethereum.Value.fromUnsignedBigInt(pool.feeTier),
    ethereum.Value.fromSignedBigInt(pool.tickSpacing),
    ethereum.Value.fromAddress(Address.fromString(pool.hooks)),
  ])
  const result = contract.try_getPositionValue(poolKey, held.tokenId)
  if (result.reverted) {
    log.warning('bankHeldPositions: getPositionValue reverted for tokenId {}, value not updated', [held.id])
    return
  }
  held.valueUSD = result.value.toBigDecimal().div(AAVE_ORACLE_BASE_CURRENCY_UNIT)
  held.valuedAtBlock = block.number
}
