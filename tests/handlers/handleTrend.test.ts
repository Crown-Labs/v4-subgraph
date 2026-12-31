import { Address, BigInt, Bytes, ethereum } from '@graphprotocol/graph-ts'
import { afterEach, assert, clearStore, describe, newMockEvent, test } from 'matchstick-as'

import { handleTrendFillHelper, handleTrendSeedHelper, handleTrendUpdateHelper } from '../../src/mappings/trend'
import { Fill, Seed, Update } from '../../src/types/KittycornTrend/KittycornTrend'
import { TrendDayData } from '../../src/types/schema'
import { BASE_SEPOLIA_SEED_INPUT } from './trendSeedInput'

const TREND = '0x65131072cc185b9319072abc04774afa5ecfdf47'
const WETH = '0x4200000000000000000000000000000000000006'
const SEED_SELECTOR = '0xe52b284b'
// the day of the last seeded close
const DAY = 20000
const COUNT = 200

// The averages KittycornTrend holds after seed() with the closes below, in its own integer arithmetic. The same
// closes are in kittycorn-contracts' KittycornTrend.t.sol, which compares the averages with the daily MACD(12, 26).
const SEED_FAST = '3448883064361600714610'
const SEED_SLOW = '3428392864286559704087'
// then one day at 3,200, which turns the trend down
const NEXT_FAST = '3410593362152123681593'
const NEXT_SLOW = '3411474874339407133413'
// then three days at 3,300 taken in by one update
const GAP_FAST = ['3393578998744104653655', '3379182229706550091554', '3367000348213234692853']
const GAP_SLOW = ['3403217476240191790197', '3395571737259436842775', '3388492349314293372939']

// Or, right after the seed, the owner fills three days nobody updated on with their own closes: 3,500, 3,200 and
// 3,100. The averages after each close, computed apart from this code with the contract's integer arithmetic; the
// trend turns down on the third day.
const FILL_PRICE = ['350000000000', '320000000000', '310000000000']
const FILL_FAST = ['3456747208305969835439', '3417247637797359091525', '3368440308905457692828']
const FILL_SLOW = ['3433697096561629355636', '3416386200520027181144', '3392950185666691834392']
const FILL_UPTREND = ['true', 'true', 'false']
// then two days at 3,400 taken in by one update
const AFTER_FILL_FAST = ['3373295645996925740085', '3377404008151244856995']
const AFTER_FILL_SLOW = ['3393472394135825772585', '3393955920496134974615']
// The input of a transaction that calls fill(WETH, [3,500, 3,200, 3,100]) directly, encoded by hand: the selector,
// the token, the offset and the length of the closes, then each close in the oracle's 8 decimals.
const FILL_INPUT =
  '0x567bad0f' +
  '0000000000000000000000004200000000000000000000000000000000000006' +
  '0000000000000000000000000000000000000000000000000000000000000040' +
  '0000000000000000000000000000000000000000000000000000000000000003' +
  '000000000000000000000000000000000000000000000000000000517da02c00' +
  '0000000000000000000000000000000000000000000000000000004a817c8000' +
  '000000000000000000000000000000000000000000000000000000482d709c00'
// a multisig's execTransaction selector: the closes are not in such a transaction's own input
const MULTISIG_INPUT = '0x6a761202'

function usd(value: i32): BigInt {
  return BigInt.fromI32(value).times(BigInt.fromI32(100000000))
}

// 200 daily closes that rise by 2 a day around a repeating pattern of up to 99.7, in the oracle's 8 decimals.
function closes(): BigInt[] {
  const values: BigInt[] = []
  for (let i = 0; i < COUNT; i++) {
    const pattern = BigInt.fromI32((i * 7919 + 13) % 997).times(BigInt.fromI32(10000000))
    values.push(
      usd(3000)
        .plus(pattern)
        .plus(usd(2 * i)),
    )
  }
  return values
}

function dayId(day: i32): string {
  return WETH + '-' + day.toString()
}

// The input of a transaction that calls seed(token, closes, day) directly.
function seedInput(): Bytes {
  const values: ethereum.Value[] = [
    ethereum.Value.fromAddress(Address.fromString(WETH)),
    ethereum.Value.fromUnsignedBigIntArray(closes()),
    ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(DAY)),
  ]
  const encoded = ethereum.encode(ethereum.Value.fromTuple(changetype<ethereum.Tuple>(values)))!
  // calldata is the selector and the tuple without its leading offset word
  return Bytes.fromHexString(SEED_SELECTOR + encoded.toHexString().slice(2 + 64))
}

function seeded(input: Bytes, day: i32 = DAY, fast: string = SEED_FAST, slow: string = SEED_SLOW): Seed {
  const event = changetype<Seed>(newMockEvent())
  event.address = Address.fromString(TREND)
  event.transaction.input = input
  event.parameters = [
    new ethereum.EventParam('token', ethereum.Value.fromAddress(Address.fromString(WETH))),
    new ethereum.EventParam('day', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(day))),
    new ethereum.EventParam('fast', ethereum.Value.fromUnsignedBigInt(BigInt.fromString(fast))),
    new ethereum.EventParam('slow', ethereum.Value.fromUnsignedBigInt(BigInt.fromString(slow))),
  ]
  return event
}

function filled(input: Bytes, day: i32, fast: string, slow: string): Fill {
  const event = changetype<Fill>(newMockEvent())
  event.address = Address.fromString(TREND)
  event.transaction.input = input
  event.parameters = [
    new ethereum.EventParam('token', ethereum.Value.fromAddress(Address.fromString(WETH))),
    new ethereum.EventParam('day', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(day))),
    new ethereum.EventParam('fast', ethereum.Value.fromUnsignedBigInt(BigInt.fromString(fast))),
    new ethereum.EventParam('slow', ethereum.Value.fromUnsignedBigInt(BigInt.fromString(slow))),
  ]
  return event
}

function updated(day: i32, price: i32, fast: string, slow: string): Update {
  const event = changetype<Update>(newMockEvent())
  event.address = Address.fromString(TREND)
  event.parameters = [
    new ethereum.EventParam('token', ethereum.Value.fromAddress(Address.fromString(WETH))),
    new ethereum.EventParam('day', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(day))),
    new ethereum.EventParam('price', ethereum.Value.fromUnsignedBigInt(usd(price))),
    new ethereum.EventParam('fast', ethereum.Value.fromUnsignedBigInt(BigInt.fromString(fast))),
    new ethereum.EventParam('slow', ethereum.Value.fromUnsignedBigInt(BigInt.fromString(slow))),
  ]
  return event
}

describe('KittycornTrend', () => {
  afterEach(() => {
    clearStore()
  })

  test('rebuilds the daily history from the seed call and ends on the averages of the contract', () => {
    handleTrendSeedHelper(seeded(seedInput()))

    assert.entityCount('TrendDayData', COUNT)
    // the first close: no average has its whole period yet
    const first = dayId(DAY - COUNT + 1)
    assert.fieldEquals('TrendDayData', first, 'price', '300130000000')
    assert.fieldEquals('TrendDayData', first, 'date', ((DAY - COUNT + 1) * 86400).toString())
    assert.fieldEquals('TrendDayData', first, 'fast', 'null')
    assert.fieldEquals('TrendDayData', first, 'slow', 'null')
    assert.assertNull(TrendDayData.load(first)!.get('uptrend'))
    assert.fieldEquals('TrendDayData', first, 'seeded', 'true')
    // the 12th close: the fast average is the mean of the first 12
    const twelfth = dayId(DAY - COUNT + 12)
    assert.fieldEquals('TrendDayData', twelfth, 'fast', '3072341666666666666666')
    assert.fieldEquals('TrendDayData', twelfth, 'slow', 'null')
    assert.assertNull(TrendDayData.load(twelfth)!.get('uptrend'))
    // the 26th close: both averages exist
    const twentySixth = dayId(DAY - COUNT + 26)
    assert.fieldEquals('TrendDayData', twentySixth, 'fast', '3101549374563712971459')
    assert.fieldEquals('TrendDayData', twentySixth, 'slow', '3081592307692307692307')
    assert.fieldEquals('TrendDayData', twentySixth, 'uptrend', 'true')
    // the last close: the same integers as the contract
    assert.fieldEquals('TrendDayData', dayId(DAY), 'price', '346140000000')
    assert.fieldEquals('TrendDayData', dayId(DAY), 'fast', SEED_FAST)
    assert.fieldEquals('TrendDayData', dayId(DAY), 'slow', SEED_SLOW)

    assert.fieldEquals('Trend', WETH, 'source', TREND)
    assert.fieldEquals('Trend', WETH, 'day', DAY.toString())
    assert.fieldEquals('Trend', WETH, 'fast', SEED_FAST)
    assert.fieldEquals('Trend', WETH, 'slow', SEED_SLOW)
    assert.fieldEquals('Trend', WETH, 'uptrend', 'true')
  })

  test('reads the history out of the seed transaction that Base Sepolia mined', () => {
    // what the contract held after it: average(WETH) and the event, which was named TrendSeeded then
    const day = 20795
    const fast = '1530662039439201586360'
    const slow = '1678421959987009648680'
    handleTrendSeedHelper(seeded(Bytes.fromHexString(BASE_SEPOLIA_SEED_INPUT), day, fast, slow))

    assert.entityCount('TrendDayData', 399)
    const first = dayId(day - 398)
    assert.fieldEquals('TrendDayData', first, 'price', '342429000000')
    assert.fieldEquals('TrendDayData', first, 'fast', 'null')
    // the 12th and the 26th close, computed apart from this code with the contract's integer arithmetic
    assert.fieldEquals('TrendDayData', dayId(day - 398 + 11), 'price', '309529000000')
    assert.fieldEquals('TrendDayData', dayId(day - 398 + 11), 'fast', '3347340833333333333333')
    assert.fieldEquals('TrendDayData', dayId(day - 398 + 11), 'slow', 'null')
    assert.fieldEquals('TrendDayData', dayId(day - 398 + 25), 'price', '299126000000')
    assert.fieldEquals('TrendDayData', dayId(day - 398 + 25), 'fast', '3004528984267094987093')
    assert.fieldEquals('TrendDayData', dayId(day - 398 + 25), 'slow', '3134120000000000000000')
    assert.fieldEquals('TrendDayData', dayId(day - 398 + 25), 'uptrend', 'false')
    // the last close ends on the contract's own averages
    assert.fieldEquals('TrendDayData', dayId(day), 'price', '142918000000')
    assert.fieldEquals('TrendDayData', dayId(day), 'date', (day * 86400).toString())
    assert.fieldEquals('TrendDayData', dayId(day), 'fast', fast)
    assert.fieldEquals('TrendDayData', dayId(day), 'slow', slow)
    assert.fieldEquals('TrendDayData', dayId(day), 'uptrend', 'false')
    assert.fieldEquals('TrendDayData', dayId(day), 'seeded', 'true')

    assert.fieldEquals('Trend', WETH, 'day', day.toString())
    assert.fieldEquals('Trend', WETH, 'fast', fast)
    assert.fieldEquals('Trend', WETH, 'slow', slow)
    assert.fieldEquals('Trend', WETH, 'uptrend', 'false')
  })

  test('adds a row for every day an update takes in, with the price of that update', () => {
    handleTrendSeedHelper(seeded(seedInput()))

    handleTrendUpdateHelper(updated(DAY + 1, 3200, NEXT_FAST, NEXT_SLOW))
    assert.entityCount('TrendDayData', COUNT + 1)
    assert.fieldEquals('TrendDayData', dayId(DAY + 1), 'price', '320000000000')
    assert.fieldEquals('TrendDayData', dayId(DAY + 1), 'fast', NEXT_FAST)
    assert.fieldEquals('TrendDayData', dayId(DAY + 1), 'slow', NEXT_SLOW)
    assert.fieldEquals('TrendDayData', dayId(DAY + 1), 'uptrend', 'false')
    assert.fieldEquals('TrendDayData', dayId(DAY + 1), 'seeded', 'false')
    assert.fieldEquals('Trend', WETH, 'uptrend', 'false')

    // three days pass before the next update: the two days in between are stepped from the stored averages
    handleTrendUpdateHelper(updated(DAY + 4, 3300, GAP_FAST[2], GAP_SLOW[2]))
    assert.entityCount('TrendDayData', COUNT + 4)
    for (let i = 0; i < 3; i++) {
      const id = dayId(DAY + 2 + i)
      assert.fieldEquals('TrendDayData', id, 'price', '330000000000')
      assert.fieldEquals('TrendDayData', id, 'fast', GAP_FAST[i])
      assert.fieldEquals('TrendDayData', id, 'slow', GAP_SLOW[i])
      assert.fieldEquals('TrendDayData', id, 'uptrend', 'false')
    }
    assert.fieldEquals('Trend', WETH, 'day', (DAY + 4).toString())
    assert.fieldEquals('Trend', WETH, 'fast', GAP_FAST[2])
    assert.fieldEquals('Trend', WETH, 'slow', GAP_SLOW[2])
  })

  test('keeps the trend and writes no history when the seed was not a direct call', () => {
    handleTrendSeedHelper(seeded(Bytes.fromHexString(MULTISIG_INPUT)))

    assert.entityCount('TrendDayData', 0)
    assert.fieldEquals('Trend', WETH, 'fast', SEED_FAST)
    assert.fieldEquals('Trend', WETH, 'uptrend', 'true')

    // updates still add their days
    handleTrendUpdateHelper(updated(DAY + 1, 3200, NEXT_FAST, NEXT_SLOW))
    assert.entityCount('TrendDayData', 1)
    assert.fieldEquals('TrendDayData', dayId(DAY + 1), 'fast', NEXT_FAST)
  })

  test('adds a row for every day a fill covers, each with its own close', () => {
    handleTrendSeedHelper(seeded(seedInput()))

    handleTrendFillHelper(filled(Bytes.fromHexString(FILL_INPUT), DAY + 3, FILL_FAST[2], FILL_SLOW[2]))

    assert.entityCount('TrendDayData', COUNT + 3)
    for (let i = 0; i < 3; i++) {
      const id = dayId(DAY + 1 + i)
      assert.fieldEquals('TrendDayData', id, 'day', (DAY + 1 + i).toString())
      assert.fieldEquals('TrendDayData', id, 'date', ((DAY + 1 + i) * 86400).toString())
      assert.fieldEquals('TrendDayData', id, 'price', FILL_PRICE[i])
      assert.fieldEquals('TrendDayData', id, 'fast', FILL_FAST[i])
      assert.fieldEquals('TrendDayData', id, 'slow', FILL_SLOW[i])
      assert.fieldEquals('TrendDayData', id, 'uptrend', FILL_UPTREND[i])
      assert.fieldEquals('TrendDayData', id, 'seeded', 'false')
    }
    // the last seeded day is as the seed wrote it
    assert.fieldEquals('TrendDayData', dayId(DAY), 'fast', SEED_FAST)
    assert.fieldEquals('TrendDayData', dayId(DAY), 'seeded', 'true')
    assert.fieldEquals('Trend', WETH, 'source', TREND)
    assert.fieldEquals('Trend', WETH, 'day', (DAY + 3).toString())
    assert.fieldEquals('Trend', WETH, 'fast', FILL_FAST[2])
    assert.fieldEquals('Trend', WETH, 'slow', FILL_SLOW[2])
    assert.fieldEquals('Trend', WETH, 'uptrend', 'false')

    // two days pass before the next update: the day in between is stepped from the averages the fill left
    handleTrendUpdateHelper(updated(DAY + 5, 3400, AFTER_FILL_FAST[1], AFTER_FILL_SLOW[1]))
    assert.entityCount('TrendDayData', COUNT + 5)
    for (let i = 0; i < 2; i++) {
      const id = dayId(DAY + 4 + i)
      assert.fieldEquals('TrendDayData', id, 'price', '340000000000')
      assert.fieldEquals('TrendDayData', id, 'fast', AFTER_FILL_FAST[i])
      assert.fieldEquals('TrendDayData', id, 'slow', AFTER_FILL_SLOW[i])
    }
    assert.fieldEquals('Trend', WETH, 'day', (DAY + 5).toString())
  })

  test('keeps the trend and writes no history when the fill was not a direct call', () => {
    handleTrendSeedHelper(seeded(seedInput()))

    handleTrendFillHelper(filled(Bytes.fromHexString(MULTISIG_INPUT), DAY + 3, FILL_FAST[2], FILL_SLOW[2]))

    assert.entityCount('TrendDayData', COUNT)
    assert.fieldEquals('Trend', WETH, 'day', (DAY + 3).toString())
    assert.fieldEquals('Trend', WETH, 'fast', FILL_FAST[2])
    assert.fieldEquals('Trend', WETH, 'slow', FILL_SLOW[2])
    assert.fieldEquals('Trend', WETH, 'uptrend', 'false')

    // the next update goes on from the filled day and leaves the days of the fill without rows
    handleTrendUpdateHelper(updated(DAY + 4, 3400, AFTER_FILL_FAST[0], AFTER_FILL_SLOW[0]))
    assert.entityCount('TrendDayData', COUNT + 1)
    assert.notInStore('TrendDayData', dayId(DAY + 3))
    assert.fieldEquals('TrendDayData', dayId(DAY + 4), 'fast', AFTER_FILL_FAST[0])
  })

  test('keeps the trend and writes no history when the closes of a fill do not continue the stored day', () => {
    handleTrendSeedHelper(seeded(seedInput()))

    // three closes, but the fill ends five days after the last day the index has
    handleTrendFillHelper(filled(Bytes.fromHexString(FILL_INPUT), DAY + 5, FILL_FAST[2], FILL_SLOW[2]))

    assert.entityCount('TrendDayData', COUNT)
    assert.fieldEquals('Trend', WETH, 'day', (DAY + 5).toString())
    assert.fieldEquals('Trend', WETH, 'fast', FILL_FAST[2])
    assert.fieldEquals('Trend', WETH, 'slow', FILL_SLOW[2])
  })

  test('keeps the trend and writes no history when a fill finds no trend to continue', () => {
    handleTrendFillHelper(filled(Bytes.fromHexString(FILL_INPUT), DAY + 3, FILL_FAST[2], FILL_SLOW[2]))

    assert.entityCount('TrendDayData', 0)
    assert.fieldEquals('Trend', WETH, 'day', (DAY + 3).toString())
    assert.fieldEquals('Trend', WETH, 'fast', FILL_FAST[2])
  })
})
