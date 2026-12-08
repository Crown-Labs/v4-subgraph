import { ethereum } from '@graphprotocol/graph-ts'

import { sumBankValues } from '../utils/bankHeldPositions'
import { getSubgraphConfig, SubgraphConfig } from '../utils/chains'

export function handleKittycornDailySnapshot(block: ethereum.Block): void {
  handleKittycornDailySnapshotHelper(block, getSubgraphConfig())
}

// Every poll revalues the NFTs the Bank holds (one getPositionValue call each) and writes the day's KittycornDayData,
// which also fills the days without any Kittycorn event.
export function handleKittycornDailySnapshotHelper(block: ethereum.Block, subgraphConfig: SubgraphConfig): void {
  sumBankValues(block, subgraphConfig, true)
}
