#!/usr/bin/env node
// Compares the strategy vault entities of a deployed subgraph with the chain. Read-only.
//
//   node scripts/verify-strategy-index.mjs <graphql url> [--max-lag=<blocks>] [--skip-logs]
//
// For every vault in `strategyVaults` of src/utils/chains.ts (base-sepolia) it reads the index as of its own head
// block (_meta.block.number) and makes every eth_call at that same block, so a chain that keeps moving cannot cause a
// false failure. The logs come from Blockscout, 50 per request, because the public node serves eth_getLogs 200 blocks
// at a time: one address each for the Bank, every vault and every strategy account. When Blockscout answers 429 the
// script waits for the reset time it names. --skip-logs leaves the log comparison out and checks the rest.
// ORMI_SUBGRAPH_API_KEY in the environment (the query key kittycorn-api uses) is sent as a bearer token, and only to
// an ormilabs.com host.
// Exit code 0: every check passed. 1: at least one mismatch. 2: nothing was verified, because the subgraph reports
// indexing errors or is not synced near the chain head (its numbers would not mean anything), or a request failed.
import { readFileSync } from 'node:fs'

import jsSha3 from 'js-sha3'

const { keccak_256 } = jsSha3
const BLOCKSCOUT = 'https://base-sepolia.blockscout.com/api/v2'
const PUBLIC_RPC = 'https://sepolia.base.org'
// 10 minutes at Base Sepolia's 0.2-second blocks
const DEFAULT_MAX_LAG = 3000
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

const url = process.argv.slice(2).find(arg => !arg.startsWith('--'))
const maxLagArg = process.argv.find(arg => arg.startsWith('--max-lag='))
const maxLag = maxLagArg ? Number(maxLagArg.split('=')[1]) : DEFAULT_MAX_LAG
const skipLogs = process.argv.includes('--skip-logs')
if (!url || !Number.isFinite(maxLag)) {
  console.error('usage: node scripts/verify-strategy-index.mjs <graphql url> [--max-lag=<blocks>] [--skip-logs]')
  process.exit(2)
}

// ───── output ─────

const failures = []
let passed = 0
const check = (ok, line) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`)
  if (ok) passed++
  else failures.push(line)
}
const refuse = reason => {
  console.error(`REFUSED: ${reason}`)
  process.exit(2)
}
// a config file that cannot be read, or a request that failed for good (a wrong URL, a node that stays unreachable):
// nothing was verified
process.on('uncaughtException', error => {
  console.error(`STOPPED: ${error.message}`)
  process.exit(2)
})

// ───── config: the same files the subgraph is built from ─────

const root = new URL('..', import.meta.url)
const chains = readFileSync(new URL('src/utils/chains.ts', root), 'utf8')
const networks = JSON.parse(readFileSync(new URL('networks.json', root), 'utf8'))['base-sepolia']
const manifest = readFileSync(new URL('subgraph.yaml', root), 'utf8')

const start = chains.indexOf('BASE_SEPOLIA_NETWORK_NAME) {')
const end = chains.indexOf('} else', start)
if (start < 0 || end < 0) throw new Error('base-sepolia block not found in src/utils/chains.ts')
const block = chains.slice(start, end)
// Text between the `[` after `strategyVaults:` and its matching `]`, without `//` comments.
const listStart = block.search(/strategyVaults:\s*\[/)
if (listStart < 0) throw new Error('strategyVaults not found in src/utils/chains.ts')
const from = block.indexOf('[', listStart)
let list = ''
for (let i = from, depth = 0; i < block.length; i++) {
  if (block[i] === '[') depth++
  if (block[i] === ']' && --depth === 0) {
    list = block.slice(from + 1, i).replace(/\/\/.*$/gm, '')
    break
  }
}
const strategyVaults = [...list.matchAll(/\[\s*'(0x[0-9a-fA-F]{40})',\s*'(0x[0-9a-fA-F]{40})'\s*\]/g)].map(m => [
  m[1].toLowerCase(),
  m[2].toLowerCase(),
])
const bank = networks.KittycornBank.address.toLowerCase()
const bankStart = networks.KittycornBank.startBlock
const pollMatch = manifest.match(
  /handler: handleStrategyVaultHourlySnapshot\s+filter:\s+kind: polling[^]*?every: (\d+)/,
)
if (!pollMatch) throw new Error('the strategy vault poll was not found in subgraph.yaml')
const pollEvery = Number(pollMatch[1])

// ───── chain and index access ─────

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const topic0 = signature => `0x${keccak_256(signature)}`
const pad = value =>
  BigInt(value)
    .toString(16)
    .padStart(64, '0')
const words = data => (data.slice(2).match(/.{64}/g) ?? []).map(word => BigInt(`0x${word}`))
const toAddress = word => `0x${word.toString(16).padStart(40, '0')}`
const topicAddress = topic => `0x${topic.slice(-40)}`
const signed = word => (word >= 1n << 255n ? word - (1n << 256n) : word)

const fetchJson = async (target, init, what) => {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(target, init)
    if (res.ok) return res.json()
    // only a rate limit or a server error is worth another try
    if (attempt === 5 || (res.status < 500 && res.status !== 429)) throw new Error(`${what} answered ${res.status}`)
    // Blockscout names the milliseconds until its limit resets; retrying sooner only uses up the next allowance
    const reset = Number(res.headers.get('x-ratelimit-reset'))
    const wait = res.status === 429 && reset > 0 ? Math.min(reset, 900000) + 1000 : 2000 * attempt
    if (wait > 5000) console.log(`     ${what} is rate limited: waiting ${Math.ceil(wait / 1000)} seconds`)
    await sleep(wait)
  }
}

let rpcId = 0
const rpc = async (method, params) => {
  const body = await fetchJson(
    PUBLIC_RPC,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
    },
    `the public node (${method})`,
  )
  return body
}

// The words a view returns at `atBlock`, or null when it reverts or the address has no such function. Any other
// error of the node (a rate limit, a block it no longer has) is retried and then stops the check.
const call = async (to, signature, args, atBlock) => {
  const data = topic0(signature).slice(0, 10) + args.map(pad).join('')
  for (let attempt = 1; ; attempt++) {
    const { result, error } = await rpc('eth_call', [{ to, data }, `0x${atBlock.toString(16)}`])
    if (typeof result === 'string') return result === '0x' ? null : words(result)
    if (error && (error.code === 3 || /revert/i.test(error.message ?? ''))) return null
    if (attempt === 4) throw new Error(`eth_call ${signature} on ${to} at block ${atBlock} failed: ${error?.message}`)
    await sleep(1500 * attempt)
  }
}

// A view that returns one ABI string.
const callString = async (to, signature, atBlock) => {
  const result = await call(to, signature, [], atBlock)
  if (result === null) return null
  const length = Number(result[1])
  const hex = result
    .slice(2)
    .map(word => word.toString(16).padStart(64, '0'))
    .join('')
    .slice(0, length * 2)
  return Buffer.from(hex, 'hex').toString('utf8')
}

const ormiHost = /(^|\.)ormilabs\.com$/.test(new URL(url).hostname)
const queryKey = ormiHost ? process.env.ORMI_SUBGRAPH_API_KEY : undefined
const gqlHeaders = { 'content-type': 'application/json', ...(queryKey ? { authorization: `Bearer ${queryKey}` } : {}) }
const post = query =>
  fetchJson(url, { method: 'POST', headers: gqlHeaders, body: JSON.stringify({ query }) }, 'the subgraph')
const gql = async query => {
  const body = await post(query)
  if (body.errors) throw new Error(`the subgraph rejected a query: ${body.errors.map(e => e.message).join('; ')}`)
  return body.data
}

// Every log of `address` up to the index's head, oldest first. Blockscout pages them newest first, 50 at a time.
const getLogs = async (address, head) => {
  const logs = new Map()
  let params = ''
  do {
    const page = await fetchJson(`${BLOCKSCOUT}/addresses/${address}/logs${params}`, undefined, 'Blockscout')
    if (!Array.isArray(page.items)) throw new Error(`Blockscout returned no log list for ${address}`)
    const before = logs.size
    for (const log of page.items) {
      const id = `${log.transaction_hash}-${log.index}`
      logs.set(id, {
        id,
        block: log.block_number,
        index: log.index,
        topics: log.topics.filter(topic => topic !== null),
        data: words(log.data),
      })
    }
    if (page.items.length > 0 && logs.size === before)
      throw new Error(`Blockscout repeated a page of ${address}'s logs`)
    params = page.next_page_params ? `?${new URLSearchParams(page.next_page_params)}` : ''
  } while (params)
  return [...logs.values()].filter(log => log.block <= head).sort((a, b) => a.block - b.block || a.index - b.index)
}

// ───── the events the subgraph subscribes to ─────

const VAULT_EVENTS = {
  Transfer: topic0('Transfer(address,address,uint256)'),
  Deposit: topic0('Deposit(address,address,uint256,uint256)'),
  Withdraw: topic0('Withdraw(address,address,address,uint256,uint256)'),
  RedeemRequest: topic0('RedeemRequest(address,address,uint256,address,uint256)'),
  RedeemCanceled: topic0('RedeemCanceled(address,address,uint256)'),
  RedeemFunded: topic0('RedeemFunded(address,uint256,uint256)'),
  StrategyFunded: topic0('StrategyFunded(uint256)'),
  FeeAccrued: topic0('FeeAccrued(uint256,uint256,uint256,uint256,uint256)'),
  Paused: topic0('Paused(bool)'),
}
const STRATEGY_EVENTS = {
  LiquidityChanged: topic0('LiquidityChanged(uint256,uint256,bool,uint256)'),
  Rebalanced: topic0('Rebalanced(bool,uint256,int256)'),
  CashReturned: topic0('CashReturned(uint256)'),
  CashSwapped: topic0('CashSwapped(address,address,uint256,uint256)'),
  ExecutionLossCharged: topic0('ExecutionLossCharged(uint256,uint256)'),
  ExecutionLossReset: topic0('ExecutionLossReset(uint256)'),
}
// Bank events whose first indexed parameter is the positionId
const BANK_EVENTS = {
  Borrow: topic0('Borrow(uint256,address,uint256)'),
  Repay: topic0('Repay(uint256,address,uint256,uint256)'),
  DepositMargin: topic0('DepositMargin(uint256,address,uint256,uint256)'),
  WithdrawMargin: topic0('WithdrawMargin(uint256,address,uint256,uint256)'),
  CollectPositionFees: topic0('CollectPositionFees(uint256,uint256,uint256,uint256)'),
  Liquidate: topic0('Liquidate(uint256,uint256,address,address,uint256,uint256,uint256,uint256,uint256)'),
}

// What one StrategyActivity row must hold; a field left out must be null in the index.
const row = (type, fields) => ({
  type,
  account: null,
  token: null,
  amount: null,
  tokenOut: null,
  amountOut: null,
  shares: null,
  liquidity: null,
  exposureBefore: null,
  lossRatio: null,
  ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, String(value)])),
})

// ───── preconditions ─────

// graph-node answers a query to a deployment that has recorded indexing errors with the error `indexing_error` and
// no entities, so the raw answer is read here
console.log(`subgraph ${url}`)
const metaAnswer = await post('{ _meta { hasIndexingErrors block { number } } }')
const meta = metaAnswer.data?._meta
const metaErrors = (metaAnswer.errors ?? []).map(e => String(e.message))
if (meta?.hasIndexingErrors || metaErrors.some(message => message.includes('indexing_error'))) {
  refuse('the subgraph reports indexing errors: a handler failed and its entities are not trustworthy')
}
if (metaErrors.length > 0 || !meta) {
  throw new Error(`the subgraph did not answer the _meta query: ${metaErrors.join('; ') || 'no data'}`)
}
const head = meta.block.number
const chainHead = Number(BigInt((await rpc('eth_blockNumber', [])).result))
console.log(
  `index head ${head}, chain head ${chainHead} (${chainHead - head} blocks behind), poll every ${pollEvery} blocks`,
)
if (chainHead - head > maxLag) {
  refuse(
    `the subgraph is ${chainHead - head} blocks behind the chain head, more than ${maxLag}: wait until it has synced ` +
      '(or pass --max-lag=<blocks> to check a lagging index on purpose)',
  )
}
if (strategyVaults.length === 0) refuse('src/utils/chains.ts lists no strategy vaults for base-sepolia')

const at = `block: { number: ${head} }`
// Blockscout must have imported the index's head block, or the newest logs would be missing from its answers
for (let attempt = 1; !skipLogs; attempt++) {
  const newest = (await fetchJson(`${BLOCKSCOUT}/main-page/blocks`, undefined, 'Blockscout'))[0]?.height ?? 0
  if (newest >= head) break
  if (attempt === 10) throw new Error(`Blockscout has imported up to block ${newest}, not yet the index head ${head}`)
  await sleep(3000)
}
// one request for every vault: the Bank events are picked by topic and positionId below
const bankLogs = skipLogs ? [] : await getLogs(bank, head)
const of = (logs, signature) => logs.filter(log => log.topics[0] === signature)
const sum = (items, pick) => items.reduce((total, item) => total + BigInt(pick(item)), 0n)

// ───── one vault ─────

for (const [vault, strategy] of strategyVaults) {
  const symbol = (await callString(vault, 'symbol()', head)) ?? vault
  const say = (ok, line) => check(ok, `${symbol}: ${line}`)
  console.log(`\n== ${symbol} ${vault}`)

  const data = await gql(`{
    strategyVault(id: "${vault}", ${at}) {
      strategy symbol name decimals asset assetDecimals marketToken marketDecimals launchedAtBlock totalAssets
      totalSupply sharePrice highWaterMark cumulativeManagementFeeShare cumulativePerformanceFeeShare
      pendingRedeemShare pendingRequestCount reservedAsset paused positionId tokenId executionLossRatio holderCount
      txCount
    }
    strategyVaultAccounts(first: 1000, where: { vault: "${vault}" }, ${at}) {
      account shares pendingShare claimableShare claimableAsset depositedAsset claimedAsset
    }
    strategyVaultHourDatas(first: 1, orderBy: periodStartUnix, orderDirection: desc, where: { vault: "${vault}" }, ${at}) {
      id periodStartUnix blockNumber totalAssets totalSupply sharePrice grossAsset debtAsset exposure lpAmount0 lpAmount1
      assetPriceUSD marketPriceUSD navAvailable
    }
    strategyBankPositions(first: 1000, where: { vault: "${vault}" }, ${at}) { id }
    strategyAccount(id: "${strategy}", ${at}) { vault lastHourData }
  }`)
  const indexed = data.strategyVault
  if (indexed === null) {
    // The row appears with the vault's first event, or with the first hourly poll after its deployment. Without one
    // the vault is still empty.
    const supply = await call(vault, 'totalSupply()', [], head)
    say(
      supply === null || supply[0] === 0n,
      `no StrategyVault row; the vault's totalSupply() is ${supply?.[0] ?? 'unanswered'}`,
    )
    continue
  }

  // static fields
  const config = await call(strategy, 'config()', [], head)
  const asset = toAddress((await call(vault, 'asset()', [], head))[0])
  const market = toAddress(config[2])
  const decimals = (await call(vault, 'decimals()', [], head))[0]
  const assetDecimals = (await call(asset, 'decimals()', [], head))[0]
  const marketDecimals = (await call(market, 'decimals()', [], head))[0]
  say(indexed.strategy === strategy, `strategy ${indexed.strategy} is the configured ${strategy}`)
  say(toAddress((await call(vault, 'strategy()', [], head))[0]) === strategy, 'the vault names that strategy account')
  say(indexed.symbol === symbol, `symbol ${indexed.symbol}`)
  const name = await callString(vault, 'name()', head)
  say(indexed.name === name, `name "${indexed.name}" vs chain "${name}"`)
  say(indexed.decimals === String(decimals), `decimals ${indexed.decimals} vs chain ${decimals}`)
  say(indexed.asset === asset, `asset ${indexed.asset} vs chain ${asset}`)
  say(
    indexed.assetDecimals === String(assetDecimals),
    `assetDecimals ${indexed.assetDecimals} vs chain ${assetDecimals}`,
  )
  say(indexed.marketToken === market, `marketToken ${indexed.marketToken} vs chain ${market}`)
  say(
    indexed.marketDecimals === String(marketDecimals),
    `marketDecimals ${indexed.marketDecimals} vs chain ${marketDecimals}`,
  )

  // event-tracked values against the chain at the index's head
  const closed = (await call(strategy, 'isPositionClosed()', [], head))[0] === 1n
  const views = [
    ['totalSupply', vault, 'totalSupply()'],
    ['pendingRedeemShare', vault, 'pendingRedeemShare()'],
    ['reservedAsset', vault, 'reservedAsset()'],
    ['highWaterMark', vault, 'highWaterMark()'],
    ['cumulativeManagementFeeShare', vault, 'cumulativeManagementFeeShare()'],
    ['cumulativePerformanceFeeShare', vault, 'cumulativePerformanceFeeShare()'],
    ['executionLossRatio', strategy, 'executionLossRatio()'],
    // a liquidated position stays in the strategy until it opens the next one; the index clears it at once
    ['positionId', strategy, 'positionId()', closed],
    ['tokenId', strategy, 'tokenId()', closed],
  ]
  for (const [field, target, signature, cleared] of views) {
    const chain = cleared ? 0n : (await call(target, signature, [], head))[0]
    say(indexed[field] === String(chain), `${field} ${indexed[field]} vs chain ${chain} at block ${head}`)
  }
  const paused = (await call(vault, 'paused()', [], head))[0] === 1n
  say(indexed.paused === paused, `paused ${indexed.paused} vs chain ${paused}`)
  say(
    data.strategyAccount?.vault === vault,
    `the strategy account's row names the vault (${data.strategyAccount?.vault})`,
  )

  // the margin the Bank holds for the vault's position
  if (indexed.positionId !== '0') {
    const held = await call(bank, 'getKittycornPosition(uint256)', [indexed.positionId], head)
    const position = (
      await gql(`{ liquidityPosition(id: "${indexed.tokenId}", ${at}) { marginShare marginToken { id } } }`)
    ).liquidityPosition
    say(
      position?.marginShare === String(held[6]),
      `position ${indexed.positionId} (NFT ${indexed.tokenId}) marginShare ${position?.marginShare} vs Bank ${held[6]}`,
    )
    if (held[6] > 0n)
      say(
        position?.marginToken?.id === toAddress(held[5]),
        `position ${indexed.positionId} marginToken ${position?.marginToken?.id} vs Bank ${toAddress(held[5])}`,
      )
  }

  // accounts against the chain at the index's head
  const accounts = new Map(data.strategyVaultAccounts.map(account => [account.account, account]))
  say(
    !accounts.has(vault) && !accounts.has(ZERO_ADDRESS),
    'the escrow (the vault itself) and the zero address have no account row',
  )
  for (const [holder, account] of accounts) {
    const balance = (await call(vault, 'balanceOf(address)', [holder], head))[0]
    const redemption = (await call(vault, 'redemption(address)', [holder], head)).join(' / ')
    say(account.shares === String(balance), `account ${holder} shares ${account.shares} vs balanceOf ${balance}`)
    const index = [account.pendingShare, account.claimableShare, account.claimableAsset].join(' / ')
    say(
      index === redemption,
      `account ${holder} pending / claim share / claim asset ${index} vs redemption() ${redemption}`,
    )
  }
  const rows = [...accounts.values()]
  const holders = rows.filter(a => [a.shares, a.pendingShare, a.claimableShare, a.claimableAsset].some(v => v !== '0'))
  say(
    indexed.holderCount === String(holders.length),
    `holderCount ${indexed.holderCount} vs ${holders.length} account(s) with a balance`,
  )
  const pending = rows.filter(a => a.pendingShare !== '0').length
  say(
    indexed.pendingRequestCount === String(pending),
    `pendingRequestCount ${indexed.pendingRequestCount} vs ${pending} account(s) with pending shares`,
  )

  // activity rows: each rebalance against the strategy at its own block, then all of them against the logs
  const activities = new Map()
  for (let last = ''; ; ) {
    const page = (
      await gql(`{ strategyActivities(first: 1000, orderBy: id, where: { vault: "${vault}", id_gt: "${last}" }, ${at}) {
        id type blockNumber account token amount tokenOut amountOut shares liquidity exposureBefore exposureAfter lossRatio
      } }`)
    ).strategyActivities
    page.forEach(activity => activities.set(activity.id, activity))
    if (page.length < 1000) break
    last = page[page.length - 1].id
  }
  say(indexed.txCount === String(activities.size), `txCount ${indexed.txCount} vs ${activities.size} activity rows`)
  for (const activity of activities.values()) {
    if (!activity.type.startsWith('REBALANCE_')) continue
    const balance = await call(strategy, 'getBalance()', [], Number(activity.blockNumber))
    const after = balance === null ? null : String(signed(balance[2]))
    say(
      activity.exposureAfter === after,
      `${activity.type} at block ${activity.blockNumber}: exposureAfter ${activity.exposureAfter} vs getBalance() ${after}`,
    )
  }

  if (skipLogs) {
    console.log('     logs not read (--skip-logs): activity rows, deposit sums and the launch block are not compared')
  } else {
    const vaultLogs = await getLogs(vault, head)
    const strategyLogs = await getLogs(strategy, head)

    // every wallet that held shares or controlled a request has a row
    const seen = new Set()
    for (const log of of(vaultLogs, VAULT_EVENTS.Transfer))
      log.topics.slice(1, 3).forEach(t => seen.add(topicAddress(t)))
    for (const log of of(vaultLogs, VAULT_EVENTS.RedeemRequest)) seen.add(topicAddress(log.topics[1]))
    seen.delete(ZERO_ADDRESS)
    seen.delete(vault)
    const missing = [...seen].filter(holder => !accounts.has(holder))
    say(
      missing.length === 0,
      `the ${seen.size} wallet(s) in the Transfer and RedeemRequest logs have account rows` +
        (missing.length > 0 ? `; missing: ${missing.join(', ')}` : ''),
    )
    const deposits = of(vaultLogs, VAULT_EVENTS.Deposit)
    const deposited = sum(deposits, log => log.data[0])
    const claimed = sum(of(vaultLogs, VAULT_EVENTS.Withdraw), log => log.data[0])
    say(
      sum(rows, a => a.depositedAsset) === deposited,
      `depositedAsset over the accounts ${sum(rows, a => a.depositedAsset)} vs Deposit logs ${deposited}`,
    )
    say(
      sum(rows, a => a.claimedAsset) === claimed,
      `claimedAsset over the accounts ${sum(rows, a => a.claimedAsset)} vs Withdraw logs ${claimed}`,
    )
    const launched = deposits.length > 0 ? deposits[0].block : 0
    say(
      indexed.launchedAtBlock === String(launched),
      `launchedAtBlock ${indexed.launchedAtBlock} vs first Deposit log ${launched}`,
    )
    const fees = of(vaultLogs, VAULT_EVENTS.FeeAccrued)
    say(
      indexed.cumulativeManagementFeeShare === String(sum(fees, log => log.data[0])) &&
        indexed.cumulativePerformanceFeeShare === String(sum(fees, log => log.data[1])),
      `cumulative fee shares ${indexed.cumulativeManagementFeeShare} / ${indexed.cumulativePerformanceFeeShare} vs the ${fees.length} FeeAccrued logs`,
    )

    // the row every subscribed log must have produced
    const expected = new Map()
    for (const log of vaultLogs) {
      const [signature, a, b, c] = log.topics
      const d = log.data
      if (signature === VAULT_EVENTS.Deposit)
        expected.set(log.id, row('DEPOSIT', { account: topicAddress(b), token: asset, amount: d[0], shares: d[1] }))
      if (signature === VAULT_EVENTS.Withdraw)
        expected.set(log.id, row('CLAIM', { account: topicAddress(c), token: asset, amount: d[0], shares: d[1] }))
      if (signature === VAULT_EVENTS.RedeemRequest)
        expected.set(log.id, row('REDEEM_REQUEST', { account: topicAddress(a), shares: d[1] }))
      if (signature === VAULT_EVENTS.RedeemCanceled)
        expected.set(log.id, row('REDEEM_CANCEL', { account: topicAddress(a), shares: d[0] }))
      if (signature === VAULT_EVENTS.RedeemFunded)
        expected.set(log.id, row('REDEEM_FUND', { account: topicAddress(a), token: asset, amount: d[1], shares: d[0] }))
      if (signature === VAULT_EVENTS.StrategyFunded)
        expected.set(log.id, row('STRATEGY_FUND', { token: asset, amount: d[0] }))
      if (signature === VAULT_EVENTS.Paused) expected.set(log.id, row(d[0] === 1n ? 'PAUSE' : 'UNPAUSE', {}))
    }
    const positionIds = new Set()
    for (const log of strategyLogs) {
      const [signature, a, b] = log.topics
      const d = log.data
      if (signature === STRATEGY_EVENTS.LiquidityChanged) {
        if (d[0] === 1n) positionIds.add(BigInt(a))
        expected.set(log.id, row(d[0] === 1n ? 'LIQUIDITY_ADD' : 'LIQUIDITY_REMOVE', { liquidity: d[1] }))
      }
      if (signature === STRATEGY_EVENTS.Rebalanced)
        expected.set(
          log.id,
          row(d[0] === 1n ? 'REBALANCE_INCREASE' : 'REBALANCE_REDUCE', { amount: d[1], exposureBefore: signed(d[2]) }),
        )
      if (signature === STRATEGY_EVENTS.CashReturned)
        expected.set(log.id, row('CASH_RETURN', { token: asset, amount: d[0] }))
      if (signature === STRATEGY_EVENTS.CashSwapped)
        expected.set(
          log.id,
          row('CASH_SWAP', { token: topicAddress(a), amount: d[0], tokenOut: topicAddress(b), amountOut: d[1] }),
        )
      if (signature === STRATEGY_EVENTS.ExecutionLossCharged)
        expected.set(log.id, row('EXECUTION_LOSS', { token: asset, amount: d[0], lossRatio: d[1] }))
      if (signature === STRATEGY_EVENTS.ExecutionLossReset)
        expected.set(log.id, row('EXECUTION_LOSS_RESET', { lossRatio: d[0] }))
    }
    // the underlyings of the collateral pool's two currencies, for the fee rows: the Bank's registry names them
    const underlying = async currency => {
      const answer = await call(bank, 'getUlTokenByTokenize(address)', [currency], head)
      return answer !== null && answer[0] === 1n ? toAddress(answer[1]) : toAddress(currency)
    }
    const poolTokens = [await underlying(config[3]), await underlying(config[4])]
    for (const log of bankLogs) {
      const event = Object.keys(BANK_EVENTS).find(key => BANK_EVENTS[key] === log.topics[0])
      if (event === undefined || !positionIds.has(BigInt(log.topics[1]))) continue
      const d = log.data
      const ulToken = topicAddress(log.topics[2])
      if (event === 'Borrow') expected.set(log.id, row('BORROW', { token: ulToken, amount: d[0] }))
      if (event === 'Repay') expected.set(log.id, row('REPAY', { token: ulToken, amount: d[0] }))
      if (event === 'DepositMargin')
        expected.set(log.id, row('MARGIN_DEPOSIT', { token: ulToken, amount: d[0], shares: d[1] }))
      if (event === 'WithdrawMargin')
        expected.set(log.id, row('MARGIN_WITHDRAW', { token: ulToken, amount: d[0], shares: d[1] }))
      if (event === 'CollectPositionFees')
        expected.set(
          log.id,
          row('FEE_COLLECT', { token: poolTokens[0], amount: d[0], tokenOut: poolTokens[1], amountOut: d[1] }),
        )
      if (event === 'Liquidate')
        expected.set(
          log.id,
          row('LIQUIDATE', { token: toAddress(d[0]), amount: d[3], tokenOut: toAddress(d[0]), amountOut: d[5] }),
        )
    }
    const wrong = []
    for (const [id, want] of expected) {
      const got = activities.get(id)
      if (!got) wrong.push(`${want.type} ${id} is missing`)
      else
        for (const field of Object.keys(want))
          if (got[field] !== want[field]) wrong.push(`${want.type} ${id} ${field} ${got[field]} vs log ${want[field]}`)
    }
    for (const [id, got] of activities) if (!expected.has(id)) wrong.push(`${got.type} ${id} has no log`)
    const counts = {}
    for (const want of expected.values()) counts[want.type] = (counts[want.type] ?? 0) + 1
    const summary = Object.entries(counts).map(([type, count]) => `${count} ${type}`)
    say(
      wrong.length === 0,
      `${activities.size} activity rows match the ${expected.size} logs in type and amounts (${summary.join(', ') ||
        'none'})`,
    )
    wrong.slice(0, 20).forEach(line => console.log(`     ${line}`))
    const links = data.strategyBankPositions.map(position => position.id).sort()
    const opened = [...positionIds].map(String).sort()
    say(
      links.join(',') === opened.join(','),
      `Bank positions linked to the vault [${links}] vs opened by the strategy [${opened}]`,
    )
  }

  // the newest hour row against the chain at the block that wrote it
  const hour = data.strategyVaultHourDatas[0]
  if (indexed.launchedAtBlock === '0') {
    say(hour === undefined, 'no hour row: the vault has had no deposit')
    continue
  }
  if (hour === undefined) {
    say(false, 'the vault has had a deposit but has no hour row')
    continue
  }
  say(
    data.strategyAccount?.lastHourData === hour.id,
    `the strategy account's lastHourData ${data.strategyAccount?.lastHourData} is the newest hour row ${hour.id}`,
  )
  const writtenAt = Number(hour.blockNumber)
  const supply = (await call(vault, 'totalSupply()', [], writtenAt))[0]
  const assets = await call(vault, 'totalAssets()', [], writtenAt)
  say(
    hour.totalSupply === String(supply),
    `hour ${hour.periodStartUnix}: totalSupply ${hour.totalSupply} vs chain ${supply} at block ${writtenAt}`,
  )
  if (assets === null) {
    say(
      hour.navAvailable === false,
      `hour ${hour.periodStartUnix}: totalAssets() reverts at block ${writtenAt} and navAvailable is ${hour.navAvailable}`,
    )
  } else {
    say(
      hour.totalAssets === String(assets[0]),
      `hour ${hour.periodStartUnix}: totalAssets ${hour.totalAssets} vs chain ${assets[0]} at block ${writtenAt}`,
    )
    const price = Number(assets[0]) / 10 ** Number(assetDecimals) / (Number(supply) / 10 ** Number(decimals))
    say(
      Math.abs(Number(hour.sharePrice) - price) < 1e-9,
      `hour ${hour.periodStartUnix}: sharePrice ${hour.sharePrice.slice(0, 14)} is totalAssets / totalSupply`,
    )
  }
  // The position values and prices are read by the hour's poll. An event later in the hour moves the row's block and
  // totals on, and they then describe an earlier block than the row names.
  if ((writtenAt - bankStart) % pollEvery !== 0) {
    console.log(
      `     hour ${hour.periodStartUnix} was last written by an event (block ${writtenAt}): position values not compared`,
    )
    continue
  }
  const balance = await call(strategy, 'getBalance()', [], writtenAt)
  const lp = await call(strategy, 'getLpBalance()', [], writtenAt)
  if (balance !== null && lp !== null) {
    const got = [hour.grossAsset, hour.debtAsset, hour.exposure, hour.lpAmount0, hour.lpAmount1].join(' / ')
    const want = [balance[0], balance[1], signed(balance[2]), lp[0], lp[1]].join(' / ')
    say(
      got === want,
      `hour ${hour.periodStartUnix}: gross / debt / exposure / LP amounts ${got} vs getBalance() and getLpBalance() ${want}`,
    )
  }
  for (const [field, token] of [
    ['assetPriceUSD', asset],
    ['marketPriceUSD', market],
  ]) {
    const price = await call(bank, 'getOraclePrice(address)', [token], writtenAt)
    const want = price === null ? 0 : Number(price[0]) / 1e8
    say(
      Math.abs(Number(hour[field]) - want) < 1e-9,
      `hour ${hour.periodStartUnix}: ${field} ${hour[field]} vs Bank oracle ${want}`,
    )
  }
}

console.log(
  `\n${passed} checks passed, ${failures.length} failed (index head ${head}${skipLogs ? ', logs not compared' : ''})`,
)
if (failures.length > 0) {
  failures.forEach(line => console.error(`FAILED: ${line}`))
  process.exit(1)
}
