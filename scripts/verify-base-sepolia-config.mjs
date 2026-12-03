#!/usr/bin/env node
import { readFileSync } from 'node:fs'

import jsSha3 from 'js-sha3'

const { keccak_256 } = jsSha3
const topic0 = signature => `0x${keccak_256(signature)}`
const SET_CONFIG_TOKENIZE = topic0('SetConfigTokenize(address,address,address)')
const REMOVE_CONFIG_TOKENIZE = topic0('RemoveConfigTokenize(address,address,address)')
const SET_CONFIG_COLLATERAL = topic0('SetConfigCollateral(bytes32,bool,uint256,uint256,uint256)')
const BLOCKSCOUT = 'https://base-sepolia.blockscout.com/api/v2'

const getJson = async path => {
  const res = await fetch(`${BLOCKSCOUT}${path}`)
  if (!res.ok) throw new Error(`blockscout answered ${res.status} for ${path}`)
  return res.json()
}

const root = new URL('..', import.meta.url)
const chains = readFileSync(new URL('src/utils/chains.ts', root), 'utf8')
const networks = JSON.parse(readFileSync(new URL('networks.json', root), 'utf8'))['base-sepolia']

const configOnly = process.argv.includes('--config-only')
const failures = []
const check = (ok, line) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`)
  if (!ok) failures.push(line)
}

const start = chains.indexOf('BASE_SEPOLIA_NETWORK_NAME) {')
const end = chains.indexOf('} else', start)
if (start < 0 || end < 0) throw new Error('base-sepolia block not found in src/utils/chains.ts')
const block = chains.slice(start, end)

const capture = (source, regex, what) => {
  const match = source.match(regex)
  if (!match) throw new Error(`${what} not found in src/utils/chains.ts`)
  return match[1]
}
const bankConst = capture(
  chains,
  /BASE_SEPOLIA_KITTYCORN_BANK_ADDRESS\s*=\s*'(0x[0-9a-fA-F]{40})'/,
  'BASE_SEPOLIA_KITTYCORN_BANK_ADDRESS',
).toLowerCase()
const positionManagerConfig = capture(
  block,
  /kittycornPositionManagerAddress:\s*'(0x[0-9a-fA-F]{40})'/,
  'kittycornPositionManagerAddress',
).toLowerCase()
const poolId = capture(
  block,
  /stablecoinWrappedNativePoolId:\s*'(0x[0-9a-fA-F]{64})'/,
  'stablecoinWrappedNativePoolId',
).toLowerCase()
const stablecoinIsToken0 = capture(block, /stablecoinIsToken0:\s*(true|false)/, 'stablecoinIsToken0') === 'true'
const wrappedNative = capture(
  block,
  /wrappedNativeAddress:\s*'(0x[0-9a-fA-F]{40})'/,
  'wrappedNativeAddress',
).toLowerCase()
// Text between the `[` after `key:` and its matching `]`, without `//` comments.
const captureList = (source, key) => {
  const open = source.search(new RegExp(`${key}:\\s*\\[`))
  if (open < 0) throw new Error(`${key} not found in src/utils/chains.ts`)
  const from = source.indexOf('[', open)
  let depth = 0
  for (let i = from; i < source.length; i++) {
    if (source[i] === '[') depth++
    if (source[i] === ']' && --depth === 0) return source.slice(from + 1, i).replace(/\/\/.*$/gm, '')
  }
  throw new Error(`${key} is not closed in src/utils/chains.ts`)
}
const addressesIn = text => [...text.matchAll(/0x[0-9a-fA-F]{40}/g)].map(m => m[0].toLowerCase())
const stablecoins = addressesIn(captureList(block, 'stablecoinAddresses'))
const whitelistTokens = addressesIn(captureList(block, 'whitelistTokens'))
const tokenizePairs = [
  ...captureList(block, 'tokenizes').matchAll(/\[\s*'(0x[0-9a-fA-F]{40})',\s*'(0x[0-9a-fA-F]{40})'\s*\]/g),
].map(m => [m[1].toLowerCase(), m[2].toLowerCase()])
const tokenizes = tokenizePairs.map(pair => pair.join('/'))

const bankManifest = networks.KittycornBank.address.toLowerCase()
check(bankManifest === bankConst, `Bank: networks.json ${bankManifest} vs chains.ts ${bankConst}`)
const pmManifest = networks.PositionManager.address.toLowerCase()
check(
  pmManifest === positionManagerConfig,
  `PositionManager: networks.json ${pmManifest} vs chains.ts ${positionManagerConfig}`,
)

const KITTYCORN_POOL_FEE = 500
const KITTYCORN_TICK_SPACING = 10
const NO_HOOKS = '0x' + '0'.repeat(40)
const word = value => value.replace(/^0x/, '').padStart(64, '0')
const poolIdOf = (currency0, currency1, fee, tickSpacing, hooks) => {
  const encoded = [currency0, currency1, fee.toString(16), tickSpacing.toString(16), hooks].map(word).join('')
  return `0x${keccak_256(Buffer.from(encoded, 'hex'))}`
}
const wrappedT = tokenizePairs.find(([, underlying]) => underlying === wrappedNative)?.[0]
const candidates = tokenizePairs
  .filter(([, underlying]) => stablecoins.includes(underlying))
  .map(([stableT]) => {
    const isToken0 = stableT < wrappedT
    const [c0, c1] = isToken0 ? [stableT, wrappedT] : [wrappedT, stableT]
    return { poolId: poolIdOf(c0, c1, KITTYCORN_POOL_FEE, KITTYCORN_TICK_SPACING, NO_HOOKS), isToken0 }
  })
const match = candidates.find(candidate => candidate.poolId === poolId)
check(
  match !== undefined,
  `stablecoinWrappedNativePoolId ${poolId} is one of ${candidates
    .map(c => `${c.poolId} (fee ${KITTYCORN_POOL_FEE}, tickSpacing ${KITTYCORN_TICK_SPACING})`)
    .join(', ')}`,
)
if (match)
  check(
    match.isToken0 === stablecoinIsToken0,
    `stablecoinIsToken0 is ${stablecoinIsToken0}, pool order says ${match.isToken0}`,
  )

for (const [tToken] of tokenizePairs)
  check(whitelistTokens.includes(tToken), `tokenizes tToken ${tToken} is in whitelistTokens`)

if (!configOnly) {
  for (const name of ['KittycornBank', 'PositionManager']) {
    const { address, startBlock } = networks[name]
    const { creation_transaction_hash: hash } = await getJson(`/addresses/${address}`)
    const { block_number: created } = await getJson(`/transactions/${hash}`)
    check(startBlock === created, `${name} startBlock ${startBlock} vs creation block ${created}`)
  }

  const logs = []
  let params = ''
  do {
    const page = await getJson(`/addresses/${bankManifest}/logs${params}`)
    logs.push(...page.items)
    params = page.next_page_params ? `?${new URLSearchParams(page.next_page_params)}` : ''
  } while (params)

  const address = topic => `0x${topic.slice(-40)}`
  const live = new Set()
  logs
    .sort((a, b) => a.block_number - b.block_number || a.index - b.index)
    .forEach(log => {
      const [signature, tokenize, , ulToken] = log.topics
      if (signature === SET_CONFIG_TOKENIZE) live.add(`${address(tokenize)}/${address(ulToken)}`)
      if (signature === REMOVE_CONFIG_TOKENIZE) live.delete(`${address(tokenize)}/${address(ulToken)}`)
    })
  const emittedPairs = [...live]
  const emittedPools = logs
    .filter(log => log.topics[0] === SET_CONFIG_COLLATERAL)
    .map(log => log.topics[1].toLowerCase())

  for (const pair of tokenizes)
    check(emittedPairs.includes(pair), `tokenizes pair ${pair} is emitted by SetConfigTokenize`)
  for (const pair of emittedPairs)
    check(tokenizes.includes(pair), `SetConfigTokenize pair ${pair} is in chains.ts tokenizes`)
  check(emittedPools.includes(poolId), `stablecoinWrappedNativePoolId ${poolId} is a SetConfigCollateral pool`)
}

if (failures.length > 0) {
  console.error(`\n${failures.length} mismatch(es)`)
  process.exit(1)
}
