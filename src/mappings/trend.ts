import { BigInt, ByteArray, Bytes, ethereum, log } from '@graphprotocol/graph-ts'

import { Fill, Seed, Update } from '../types/KittycornTrend/KittycornTrend'
import { Trend, TrendDayData } from '../types/schema'
import { ZERO_BI } from '../utils/constants'

// KittycornTrend's own constants.
const FAST_DAYS = 12
const SLOW_DAYS = 26
const SCALE = BigInt.fromString('10000000000')
// Days nobody updated on take the price of the next update. One update takes in at most this many days: past that
// the contract reverts until its owner has filled the skipped days.
const MAX_FILL_DAYS = 3
const SECONDS_PER_DAY = BigInt.fromI32(86400)
const TWO = BigInt.fromI32(2)

// seed(address,uint256[],uint256)
const SEED_SELECTOR = '0xe52b284b'
// fill(address,uint256[])
const FILL_SELECTOR = '0x567bad0f'
// A function's arguments are encoded like a tuple without its leading offset word; ethereum.decode wants that word.
const TUPLE_OFFSET = '0x0000000000000000000000000000000000000000000000000000000000000020'

export function handleTrendSeed(event: Seed): void {
  handleTrendSeedHelper(event)
}

export function handleTrendUpdate(event: Update): void {
  handleTrendUpdateHelper(event)
}

export function handleTrendFill(event: Fill): void {
  handleTrendFillHelper(event)
}

// One day of an exponential moving average, as KittycornTrend._next computes it. `price` is in oracle units.
function nextAverage(value: BigInt, price: BigInt, days: i32): BigInt {
  return price
    .times(SCALE)
    .times(TWO)
    .plus(value.times(BigInt.fromI32(days - 1)))
    .div(BigInt.fromI32(days + 1))
}

// The arguments of the transaction when it calls `selector` directly, decoded as `types`; null when it calls
// something else (a multisig, say).
function directCallArguments(event: ethereum.Event, selector: string, types: string): ethereum.Tuple | null {
  const input = event.transaction.input
  if (input.length <= 4 || !input.toHexString().startsWith(selector)) return null
  const tuple = ByteArray.fromHexString(TUPLE_OFFSET).concat(Bytes.fromUint8Array(input.subarray(4)))
  const decoded = ethereum.decode(types, Bytes.fromByteArray(tuple))
  if (decoded === null) return null
  return decoded.toTuple()
}

// The closes passed to seed(), or an empty list when the transaction is not a direct call of it.
function seedCloses(event: Seed): BigInt[] {
  const values = directCallArguments(event, SEED_SELECTOR, '(address,uint256[],uint256)')
  if (values === null) return []
  if (values[0].toAddress() != event.params.token || values[2].toBigInt() != event.params.day) return []
  return values[1].toBigIntArray()
}

// The closes passed to fill(), or an empty list when the transaction is not a direct call of it.
function fillCloses(event: Fill): BigInt[] {
  const values = directCallArguments(event, FILL_SELECTOR, '(address,uint256[])')
  if (values === null) return []
  if (values[0].toAddress() != event.params.token) return []
  return values[1].toBigIntArray()
}

function saveTrendDay(
  token: Bytes,
  day: BigInt,
  price: BigInt,
  fast: BigInt | null,
  slow: BigInt | null,
  seeded: boolean,
): void {
  const row = new TrendDayData(token.toHexString() + '-' + day.toString())
  row.token = token
  row.day = day
  row.date = day.times(SECONDS_PER_DAY)
  row.price = price
  row.fast = fast
  row.slow = slow
  if (fast !== null && slow !== null) row.uptrend = fast.gt(slow)
  row.seeded = seeded
  row.save()
}

function saveTrend(token: Bytes, day: BigInt, fast: BigInt, slow: BigInt, event: ethereum.Event): void {
  const id = token.toHexString()
  let trend = Trend.load(id)
  if (trend === null) trend = new Trend(id)
  trend.source = event.address
  trend.day = day
  trend.fast = fast
  trend.slow = slow
  trend.uptrend = fast.gt(slow)
  trend.updatedAtTimestamp = event.block.timestamp
  trend.updatedAtBlock = event.block.number
  trend.save()
}

// A token received its history. The daily rows repeat KittycornTrend._seedAverage over the closes: each average is
// the plain mean of its first period, then one step per close.
export function handleTrendSeedHelper(event: Seed): void {
  const token = event.params.token
  const closes = seedCloses(event)
  let fast = ZERO_BI
  let slow = ZERO_BI
  for (let i = 0; i < closes.length; i++) {
    const scaled = closes[i].times(SCALE)
    if (i < FAST_DAYS) {
      fast = fast.plus(scaled)
      if (i == FAST_DAYS - 1) fast = fast.div(BigInt.fromI32(FAST_DAYS))
    } else {
      fast = nextAverage(fast, closes[i], FAST_DAYS)
    }
    if (i < SLOW_DAYS) {
      slow = slow.plus(scaled)
      if (i == SLOW_DAYS - 1) slow = slow.div(BigInt.fromI32(SLOW_DAYS))
    } else {
      slow = nextAverage(slow, closes[i], SLOW_DAYS)
    }
    saveTrendDay(
      token,
      event.params.day.minus(BigInt.fromI32(closes.length - 1 - i)),
      closes[i],
      i >= FAST_DAYS - 1 ? fast : null,
      i >= SLOW_DAYS - 1 ? slow : null,
      true,
    )
  }
  if (closes.length == 0) {
    log.warning('Seed {}: no history, the seed was not a direct call', [token.toHexString()])
  } else if (fast != event.params.fast || slow != event.params.slow) {
    log.error('Seed {}: the history gives {} / {}, the contract has {} / {}', [
      token.toHexString(),
      fast.toString(),
      slow.toString(),
      event.params.fast.toString(),
      event.params.slow.toString(),
    ])
  }
  saveTrend(token, event.params.day, event.params.fast, event.params.slow, event)
}

// The contract took in every day up to `day`, each at `price`. One row per day; the last has the event's own values.
export function handleTrendUpdateHelper(event: Update): void {
  const token = event.params.token
  const last = event.params.day
  const price = event.params.price
  const trend = Trend.load(token.toHexString())
  if (trend !== null && last.gt(trend.day)) {
    let count = last.minus(trend.day).toI32()
    if (count > MAX_FILL_DAYS) count = MAX_FILL_DAYS
    let fast = trend.fast
    let slow = trend.slow
    for (let i = 1; i < count; i++) {
      fast = nextAverage(fast, price, FAST_DAYS)
      slow = nextAverage(slow, price, SLOW_DAYS)
      saveTrendDay(token, last.minus(BigInt.fromI32(count - i)), price, fast, slow, false)
    }
  }
  saveTrendDay(token, last, price, event.params.fast, event.params.slow, false)
  saveTrend(token, last, event.params.fast, event.params.slow, event)
}

// The owner filled the days nobody updated on: one close per day after the stored one, the last of them `day`. One
// row per day, each a step of the stored averages by its own close; the last has the event's own values. A day's row
// is written once, so the rows are written only when the closes are known and continue the stored day.
export function handleTrendFillHelper(event: Fill): void {
  const token = event.params.token
  const last = event.params.day
  const closes = fillCloses(event)
  const trend = Trend.load(token.toHexString())
  if (closes.length == 0) {
    log.warning('Fill {}: no history, the fill was not a direct call', [token.toHexString()])
  } else if (trend !== null && last.minus(trend.day).equals(BigInt.fromI32(closes.length))) {
    let fast = trend.fast
    let slow = trend.slow
    for (let i = 0; i < closes.length; i++) {
      fast = nextAverage(fast, closes[i], FAST_DAYS)
      slow = nextAverage(slow, closes[i], SLOW_DAYS)
      const day = last.minus(BigInt.fromI32(closes.length - 1 - i))
      if (i < closes.length - 1) saveTrendDay(token, day, closes[i], fast, slow, false)
      else saveTrendDay(token, day, closes[i], event.params.fast, event.params.slow, false)
    }
    if (fast != event.params.fast || slow != event.params.slow) {
      log.error('Fill {}: the closes give {} / {}, the contract has {} / {}', [
        token.toHexString(),
        fast.toString(),
        slow.toString(),
        event.params.fast.toString(),
        event.params.slow.toString(),
      ])
    }
  } else {
    log.warning('Fill {}: {} closes do not continue the stored trend to day {}, no history', [
      token.toHexString(),
      closes.length.toString(),
      last.toString(),
    ])
  }
  saveTrend(token, last, event.params.fast, event.params.slow, event)
}
