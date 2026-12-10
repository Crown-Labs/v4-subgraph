import { ethereum } from '@graphprotocol/graph-ts'

import { sumBankValues } from '../utils/bankHeldPositions'
import { getSubgraphConfig, SubgraphConfig } from '../utils/chains'
import { revalueKittycornPools } from '../utils/kittycornTotals'

export function handleKittycornDailySnapshot(block: ethereum.Block): void {
  handleKittycornDailySnapshotHelper(block, getSubgraphConfig())
}

// Every poll reprices the Kittycorn pools (one convertToAssets call per tToken in them), revalues the NFTs the Bank
// holds (one getPositionValue call each) and writes the day's KittycornDayData, which also fills the days without any
// Kittycorn event.
export function handleKittycornDailySnapshotHelper(block: ethereum.Block, subgraphConfig: SubgraphConfig): void {
  revalueKittycornPools(subgraphConfig, [])
  sumBankValues(block, subgraphConfig, true)
}
