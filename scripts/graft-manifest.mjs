// Writes subgraph.graft.yaml: subgraph.yaml with the grafting feature and a graft block, for a base-sepolia deploy
// that copies an existing deployment's data up to GRAFT_BLOCK instead of indexing from the PoolManager's start block.
//
//   GRAFT_BASE=<deployment id (Qm...) of the base> GRAFT_BLOCK=<block> node scripts/graft-manifest.mjs
//
// subgraph.yaml itself stays graft-free: it is shared with arbitrum-one, and a full re-index must not graft.
import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const { GRAFT_BASE: base, GRAFT_BLOCK } = process.env
const block = Number(GRAFT_BLOCK)
const fail = message => {
  console.error(`graft-manifest: ${message}`)
  process.exit(1)
}

if (!/^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(base ?? '')) fail('set GRAFT_BASE to the deployment id (Qm...) of the base')
if (!Number.isInteger(block) || block <= 0) fail('set GRAFT_BLOCK to the block the base is copied up to')

const networks = JSON.parse(readFileSync(new URL('networks.json', root), 'utf8'))['base-sepolia']
// The base has no strategy data: the vault templates are created by KittycornStrategyInit, which has to start in a
// block the grafted deployment still indexes.
if (block >= networks.KittycornStrategyInit.startBlock)
  fail(
    `GRAFT_BLOCK ${block} must be before KittycornStrategyInit's start block ${networks.KittycornStrategyInit.startBlock} in networks.json`,
  )
if (block < networks.KittycornBank.startBlock) fail(`GRAFT_BLOCK ${block} is before the Bank's start block`)

const manifest = readFileSync(new URL('subgraph.yaml', root), 'utf8')
const features = 'features:\n  - nonFatalErrors\n'
if (manifest.split(features).length !== 2 || /^graft:/m.test(manifest))
  fail('subgraph.yaml must list the nonFatalErrors feature once and have no graft of its own')

writeFileSync(
  new URL('subgraph.graft.yaml', root),
  manifest.replace(features, `${features}  - grafting\ngraft:\n  base: ${base}\n  block: ${block}\n`),
)
console.log(`graft-manifest: wrote subgraph.graft.yaml (base ${base}, block ${block})`)
