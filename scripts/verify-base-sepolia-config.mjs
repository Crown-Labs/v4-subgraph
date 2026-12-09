#!/usr/bin/env node
import { readFileSync } from 'node:fs'

import jsSha3 from 'js-sha3'

const { keccak_256 } = jsSha3
const topic0 = signature => `0x${keccak_256(signature)}`
const SET_CONFIG_TOKENIZE = topic0('SetConfigTokenize(address,address,address)')
const REMOVE_CONFIG_TOKENIZE = topic0('RemoveConfigTokenize(address,address,address)')
const INITIALIZE = topic0('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)')
const BLOCKSCOUT = 'https://base-sepolia.blockscout.com/api/v2'
// the public node, for the three view calls that check each strategy vault
const PUBLIC_RPC = 'https://sepolia.base.org'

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
const strategyVaults = [
  ...captureList(block, 'strategyVaults').matchAll(/\[\s*'(0x[0-9a-fA-F]{40})',\s*'(0x[0-9a-fA-F]{40})'\s*\]/g),
].map(m => [m[1].toLowerCase(), m[2].toLowerCase()])

const bankManifest = networks.KittycornBank.address.toLowerCase()
check(bankManifest === bankConst, `Bank: networks.json ${bankManifest} vs chains.ts ${bankConst}`)
const strategyInit = networks.KittycornStrategyInit
check(
  strategyInit.address.toLowerCase() === bankManifest,
  `KittycornStrategyInit: networks.json ${strategyInit.address.toLowerCase()} vs the Bank ${bankManifest}`,
)
const pmManifest = networks.PositionManager.address.toLowerCase()
check(
  pmManifest === positionManagerConfig,
  `PositionManager: networks.json ${pmManifest} vs chains.ts ${positionManagerConfig}`,
)

for (const [tToken] of tokenizePairs)
  check(whitelistTokens.includes(tToken), `tokenizes tToken ${tToken} is in whitelistTokens`)

const strategyAddresses = strategyVaults.flat()
check(
  new Set(strategyAddresses).size === strategyAddresses.length,
  `strategyVaults lists ${strategyVaults.length} vault(s) with distinct vault and strategy addresses`,
)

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

  for (const pair of tokenizes)
    check(emittedPairs.includes(pair), `tokenizes pair ${pair} is emitted by SetConfigTokenize`)
  for (const pair of emittedPairs)
    check(tokenizes.includes(pair), `SetConfigTokenize pair ${pair} is in chains.ts tokenizes`)

  // the ETH price pool: an Initialize on the PoolManager whose currencies are a stablecoin and the wrapped native
  const poolManager = capture(block, /poolManagerAddress:\s*'(0x[0-9a-fA-F]{40})'/, 'poolManagerAddress').toLowerCase()
  const query = new URLSearchParams({
    module: 'logs',
    action: 'getLogs',
    address: poolManager,
    topic0: INITIALIZE,
    topic1: poolId,
    topic0_1_opr: 'and',
    fromBlock: '0',
    toBlock: 'latest',
  })
  const res = await fetch(`${BLOCKSCOUT.replace('/api/v2', '/api')}?${query}`)
  if (!res.ok) throw new Error(`blockscout answered ${res.status} for the Initialize logs`)
  const initialize = ((await res.json()).result ?? [])[0]
  check(initialize !== undefined, `stablecoinWrappedNativePoolId ${poolId} has an Initialize on PoolManager ${poolManager}`)
  if (initialize) {
    const [currency0, currency1] = initialize.topics.slice(2, 4).map(address)
    const [stable, native] = stablecoinIsToken0 ? [currency0, currency1] : [currency1, currency0]
    check(
      stablecoins.includes(stable) && native === wrappedNative,
      `price pool currencies ${currency0}/${currency1}: stablecoinIsToken0 ${stablecoinIsToken0} puts stablecoin ${stable} ` +
        `(configured: ${stablecoins.includes(stable)}) against wrapped native ${native} (expected ${wrappedNative})`,
    )
    console.log(`     price pool initialized at block ${parseInt(initialize.blockNumber, 16)}`)
  }

  // each strategy vault names its strategy account and the configured Bank, and the account names the vault back
  const view = async (to, signature) => {
    const res = await fetch(PUBLIC_RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_call',
        params: [{ to, data: topic0(signature).slice(0, 10) }, 'latest'],
      }),
    })
    if (!res.ok) throw new Error(`the public node answered ${res.status} for ${signature} on ${to}`)
    const { result } = await res.json()
    // an address without code, or without that function, answers no address
    return typeof result === 'string' && result.length === 66 ? address(result) : 'no answer'
  }
  for (const [vault, strategy] of strategyVaults) {
    const [vaultStrategy, vaultBank, strategyVault] = [
      await view(vault, 'strategy()'),
      await view(vault, 'bank()'),
      await view(strategy, 'vault()'),
    ]
    check(vaultStrategy === strategy, `strategy vault ${vault}: strategy() ${vaultStrategy} vs chains.ts ${strategy}`)
    check(vaultBank === bankConst, `strategy vault ${vault}: bank() ${vaultBank} vs the configured Bank ${bankConst}`)
    check(strategyVault === vault, `strategy account ${strategy}: vault() ${strategyVault} vs chains.ts ${vault}`)
    // the templates are created at KittycornStrategyInit's start block: an event before it would be missed
    for (const contract of [vault, strategy]) {
      const { creation_transaction_hash: hash } = await getJson(`/addresses/${contract}`)
      const { block_number: created } = await getJson(`/transactions/${hash}`)
      check(
        strategyInit.startBlock < created,
        `KittycornStrategyInit startBlock ${strategyInit.startBlock} is before ${contract}'s creation block ${created}`,
      )
    }
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} mismatch(es)`)
  process.exit(1)
}
