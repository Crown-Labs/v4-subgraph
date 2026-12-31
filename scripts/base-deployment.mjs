// Point the subgraph at one Kittycorn deployment on Base (or a fork of it), from the deployment manifest that
// kittycorn-contracts writes: script/deploy/base/KittycornDeploy.s.sol.
//
//   node scripts/base-deployment.mjs <manifest.json> [daily-snapshot-blocks] [hourly-snapshot-blocks]
//
// Writes src/utils/baseDeployment.ts (the addresses the mappings read) and subgraph.base.yaml (subgraph.yaml with
// network base, this deployment's addresses and start block, and the two snapshot intervals). The intervals count
// blocks, so they depend on how fast the chain makes blocks: the defaults suit a fork with a block about every 12
// seconds (12 minutes and 1 hour). Base itself makes a block every 2 seconds, like Base Sepolia: pass 3600 and
// 18000 there, the intervals of subgraph.yaml.
//
// A deployment without a trend oracle (one without strategy vaults, for example) carries no "trend" address in
// its manifest, and the KittycornTrend data source is left out of subgraph.base.yaml.
import { readFileSync, writeFileSync } from 'node:fs'

const [manifestPath, dailyBlocks = '60', hourlyBlocks = '300'] = process.argv.slice(2)
if (!manifestPath) throw new Error('usage: node scripts/base-deployment.mjs <manifest.json> [daily] [hourly]')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
if (manifest.chainId !== 8453) throw new Error(`The manifest is for chain ${manifest.chainId}, not Base (8453)`)
if (manifest.confirmed !== true) throw new Error('The deployment in the manifest is not confirmed')

const lower = (address) => {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address ?? '')) throw new Error(`Not an address: ${address}`)
  return address.toLowerCase()
}
const POOL_MANAGER = '0x498581ff718922c3f8e6a244956af099b2652b2b'
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const WETH = '0x4200000000000000000000000000000000000006'

const underlying = manifest.underlying.map(lower)
const tokenize = manifest.tokenize.map(lower)
const tokenOf = (asset) => {
  const index = underlying.indexOf(asset)
  if (index < 0) throw new Error(`The manifest has no Tokenize vault for ${asset}`)
  return tokenize[index]
}
const tUSDC = tokenOf(USDC)
const tWETH = tokenOf(WETH)
// The native price is read from the first collateral pool, tWETH / tUSDC.
const referencePool = manifest.poolIds[0].toLowerCase()
const stablecoinIsToken0 = BigInt(tUSDC) < BigInt(tWETH)
const vaults = manifest.vaults.map((vault, i) => [lower(vault), lower(manifest.strategies[i])])

const list = (rows) => rows.map((row) => `    [${row.map((value) => `'${value}'`).join(', ')}],`).join('\n')
writeFileSync(
  'src/utils/baseDeployment.ts',
  `// Written by scripts/base-deployment.mjs from a deployment manifest. Do not edit by hand.
// Deployment by ${lower(manifest.account)} at block ${manifest.sourceBlock}.

export const BASE_BANK_ADDRESS = '${lower(manifest.bank)}'
export const BASE_POSITION_MANAGER_ADDRESS = '${lower(manifest.positionManager)}'
export const BASE_MIGRATOR_ADDRESS = '${lower(manifest.migrator)}'
// tWETH / tUSDC: the pool the native price is read from.
export const BASE_REFERENCE_POOL_ID = '${referencePool}'
export const BASE_STABLECOIN_IS_TOKEN0 = ${stablecoinIsToken0}

// [Tokenize vault, underlying] pairs.
export function baseTokenizes(): Array<string[]> {
  return [
${list(tokenize.map((token, i) => [token, underlying[i]]))}
  ]
}

// The deployment's collateral pools. A pool of a token that has no Tokenize vault is indexed through this list.
export function basePoolIds(): string[] {
  return [
${manifest.poolIds.map((id) => `    '${id.toLowerCase()}',`).join('\n')}
  ]
}

// [vault, strategy account] pairs.
export function baseStrategyVaults(): Array<string[]> {
  return [
${list(vaults)}
  ]
}
`,
)

const sources = {
  PoolManager: POOL_MANAGER,
  PositionManager: lower(manifest.positionManager),
  KittycornBank: lower(manifest.bank),
}
if (manifest.trend) sources.KittycornTrend = lower(manifest.trend)

// A data source runs from its "- kind:" line to the next one, or to the next top-level key.
let skipping = false
const template = readFileSync('subgraph.yaml', 'utf8')
  .split('\n')
  .filter((line, i, all) => {
    const startsSource = /^  - kind: /.test(line)
    if (startsSource || /^\S/.test(line)) {
      skipping = startsSource && !sources.KittycornTrend && /^    name: KittycornTrend\s*$/.test(all[i + 1] ?? '')
    }
    return !skipping
  })
let name = ''
const lines = template
  .map((line) => {
    const named = line.match(/^    name: (\w+)/)
    if (named) name = named[1]
    if (/^    network: /.test(line)) return '    network: base'
    if (/^      address: /.test(line) && sources[name]) return `      address: "${sources[name]}"`
    if (/^      startBlock: /.test(line) && sources[name]) return `      startBlock: ${manifest.sourceBlock}`
    if (/^\s+every: 3600\s*$/.test(line)) return line.replace('3600', dailyBlocks)
    if (/^\s+every: 18000\s*$/.test(line)) return line.replace('18000', hourlyBlocks)
    // The comments beside the intervals describe Base Sepolia's block time.
    if (/# blocks, not seconds/.test(line)) return line.replace(/#.*/, '# blocks, not seconds')
    return line
  })
const output = lines.join('\n')
for (const [source, address] of Object.entries(sources)) {
  if (!output.includes(`address: "${address}"`)) throw new Error(`subgraph.yaml has no data source named ${source}`)
}
writeFileSync('subgraph.base.yaml', output)
console.log(
  `Base deployment: Bank ${sources.KittycornBank}, ${vaults.length} vaults, ` +
    `${sources.KittycornTrend ? 'trend oracle ' + sources.KittycornTrend : 'no trend oracle'}, ` +
    `from block ${manifest.sourceBlock}; snapshots every ${dailyBlocks} and ${hourlyBlocks} blocks`,
)
