import { Address, BigDecimal, BigInt, Bytes, ethereum, store } from '@graphprotocol/graph-ts'
import {
  afterEach,
  assert,
  beforeEach,
  clearStore,
  createMockedFunction,
  dataSourceMock,
  describe,
  test,
} from 'matchstick-as'

import {
  handleBorrow,
  handleBorrowHelper,
  handleConfigBorrowTokenHelper,
  handleEnableCollateral,
  handleRepay,
  handleRepayHelper,
} from '../../src/mappings/bank'
import { handleModifyLiquidityHelper } from '../../src/mappings/modifyLiquidity'
import { Borrow, EnableCollateral, Repay, SetConfigBorrowToken } from '../../src/types/KittycornBank/KittycornBank'
import { ModifyLiquidity } from '../../src/types/PoolManager/PoolManager'
import { BankPosition, BorrowAsset, Bundle, LiquidityPosition, Pool, Position, Token } from '../../src/types/schema'
import { SubgraphConfig } from '../../src/utils/chains'
import { ZERO_BD, ZERO_BI } from '../../src/utils/constants'
import { TickMath } from '../../src/utils/liquidityMath/tickMath'
import {
  assertObjectMatches,
  invokePoolCreatedWithMockedEthCalls,
  KITTYCORN_POSITION_MANAGER_ADDRESS,
  MOCK_EVENT,
  TEST_CONFIG,
  TEST_ETH_PRICE_USD,
  TEST_NETWORK,
  TEST_USDC_DERIVED_ETH,
  TEST_WETH_DERIVED_ETH,
  testConfig,
  USDC_MAINNET_FIXTURE,
  USDC_WETH_POOL_ID,
  WETH_MAINNET_FIXTURE,
} from './constants'

// USDT token address (from arbiscan example)
const USDT_ADDRESS = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'

const id = Bytes.fromHexString(USDC_WETH_POOL_ID) as Bytes

// A real arbitrum-one pair: the Bank allocates its own positionId, which is not the NFT tokenId.
const BANK_POSITION_ID = '9'
const TOKEN_ID = '75'
const OWNER = '0xa11ce00000000000000000000000000000000001'

function mockTotalDebt(ulToken: string, total: BigInt): void {
  createMockedFunction(MOCK_EVENT.address, 'getTotalDebtBalance', 'getTotalDebtBalance(address):(uint256)')
    .withArgs([ethereum.Value.fromAddress(Address.fromString(ulToken))])
    .returns([ethereum.Value.fromUnsignedBigInt(total)])
}

function mockTotalDebtReverts(ulToken: string): void {
  createMockedFunction(MOCK_EVENT.address, 'getTotalDebtBalance', 'getTotalDebtBalance(address):(uint256)')
    .withArgs([ethereum.Value.fromAddress(Address.fromString(ulToken))])
    .reverts()
}

function mockBankPosition(positionId: string, borrowToken: string, borrowShare: BigInt): void {
  const position = changetype<ethereum.Tuple>([
    ethereum.Value.fromUnsignedBigInt(BigInt.fromString(TOKEN_ID)),
    ethereum.Value.fromI32(0),
    ethereum.Value.fromAddress(Address.fromString(OWNER)),
    ethereum.Value.fromAddress(Address.fromString(borrowToken)),
    ethereum.Value.fromUnsignedBigInt(borrowShare),
    ethereum.Value.fromAddress(Address.zero()),
    ethereum.Value.fromUnsignedBigInt(ZERO_BI),
  ])
  createMockedFunction(
    MOCK_EVENT.address,
    'getKittycornPosition',
    'getKittycornPosition(uint256):((uint256,uint8,address,address,uint256,address,uint256))',
  )
    .withArgs([ethereum.Value.fromUnsignedBigInt(BigInt.fromString(positionId))])
    .returns([ethereum.Value.fromTuple(position)])
}

function mockBankPositionReverts(positionId: string): void {
  createMockedFunction(
    MOCK_EVENT.address,
    'getKittycornPosition',
    'getKittycornPosition(uint256):((uint256,uint8,address,address,uint256,address,uint256))',
  )
    .withArgs([ethereum.Value.fromUnsignedBigInt(BigInt.fromString(positionId))])
    .reverts()
}

function mockDebtAmount(ulToken: string, share: BigInt, amount: BigInt): void {
  createMockedFunction(MOCK_EVENT.address, 'convertToDebtAmount', 'convertToDebtAmount(address,uint256):(uint256)')
    .withArgs([ethereum.Value.fromAddress(Address.fromString(ulToken)), ethereum.Value.fromUnsignedBigInt(share)])
    .returns([ethereum.Value.fromUnsignedBigInt(amount)])
}

function chainDebtConfig(): SubgraphConfig {
  const config = testConfig()
  config.bankPositionDebtFromChain = true
  return config
}

function createEnableCollateralEvent(positionId: BigInt, tokenId: BigInt, owner: Address): EnableCollateral {
  return new EnableCollateral(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    [
      new ethereum.EventParam('positionId', ethereum.Value.fromUnsignedBigInt(positionId)),
      new ethereum.EventParam('tokenId', ethereum.Value.fromUnsignedBigInt(tokenId)),
      new ethereum.EventParam('owner', ethereum.Value.fromAddress(owner)),
    ],
    MOCK_EVENT.receipt,
  )
}

function enableCollateral(positionId: string, tokenId: string): void {
  handleEnableCollateral(
    createEnableCollateralEvent(BigInt.fromString(positionId), BigInt.fromString(tokenId), Address.fromString(OWNER)),
  )
}

function setupPosition(tokenId: string): void {
  const position = new Position(tokenId)
  position.tokenId = BigInt.fromString(tokenId)
  position.owner = OWNER
  position.origin = OWNER
  position.createdAtTimestamp = ZERO_BI
  position.isLiquidated = false
  position.isCollateral = false
  position.isMigrated = false
  position.save()
}

function createBorrowEvent(positionId: BigInt, ulToken: Address, borrowAmount: BigInt): Borrow {
  return new Borrow(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    [
      new ethereum.EventParam('positionId', ethereum.Value.fromUnsignedBigInt(positionId)),
      new ethereum.EventParam('ulToken', ethereum.Value.fromAddress(ulToken)),
      new ethereum.EventParam('borrowAmount', ethereum.Value.fromUnsignedBigInt(borrowAmount)),
    ],
    MOCK_EVENT.receipt,
  )
}

function usdtBorrow(amount: string): Borrow {
  return createBorrowEvent(
    BigInt.fromString(BANK_POSITION_ID),
    Address.fromString(USDT_ADDRESS),
    BigInt.fromString(amount),
  )
}

function usdtRepay(amount: string): Repay {
  return createRepayEvent(
    BigInt.fromString(BANK_POSITION_ID),
    Address.fromString(USDT_ADDRESS),
    BigInt.fromString(amount),
    ZERO_BI,
  )
}

function createRepayEvent(positionId: BigInt, ulToken: Address, repayAmount: BigInt, repayFee: BigInt): Repay {
  return new Repay(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    [
      new ethereum.EventParam('positionId', ethereum.Value.fromUnsignedBigInt(positionId)),
      new ethereum.EventParam('ulToken', ethereum.Value.fromAddress(ulToken)),
      new ethereum.EventParam('repayAmount', ethereum.Value.fromUnsignedBigInt(repayAmount)),
      new ethereum.EventParam('repayFee', ethereum.Value.fromUnsignedBigInt(repayFee)),
    ],
    MOCK_EVENT.receipt,
  )
}

function setupLiquidityPosition(tokenId: string): void {
  const kittycornPMAddress = Address.fromString(KITTYCORN_POSITION_MANAGER_ADDRESS)
  const tokenIdHex = BigInt.fromString(tokenId).toHexString().slice(2)
  const salt = Bytes.fromHexString('0x' + '0'.repeat(64 - tokenIdHex.length) + tokenIdHex) as Bytes

  const event = new ModifyLiquidity(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    [
      new ethereum.EventParam('id', ethereum.Value.fromFixedBytes(id)),
      new ethereum.EventParam('sender', ethereum.Value.fromAddress(kittycornPMAddress)),
      new ethereum.EventParam('tickLower', ethereum.Value.fromI32(-600)),
      new ethereum.EventParam('tickUpper', ethereum.Value.fromI32(600)),
      new ethereum.EventParam(
        'liquidityDelta',
        ethereum.Value.fromSignedBigInt(BigInt.fromString('10000000000000000000000')),
      ),
      new ethereum.EventParam('salt', ethereum.Value.fromFixedBytes(salt)),
    ],
    MOCK_EVENT.receipt,
  )

  const pool = Pool.load(USDC_WETH_POOL_ID)!
  pool.tick = BigInt.fromI32(0)
  pool.sqrtPrice = TickMath.getSqrtRatioAtTick(pool.tick!.toI32())
  pool.save()

  handleModifyLiquidityHelper(event, TEST_CONFIG)
}

function setupBorrowAsset(tokenAddress: string): void {
  const borrowAsset = new BorrowAsset(tokenAddress)
  borrowAsset.token = tokenAddress
  borrowAsset.totalSupply = ZERO_BI
  borrowAsset.supplyAPY = ZERO_BI
  borrowAsset.borrowAPY = ZERO_BI
  borrowAsset.allowBorrow = true
  borrowAsset.borrowFee = ZERO_BI
  borrowAsset.totalBorrowAmount = ZERO_BI
  borrowAsset.save()
}

function setupUSDTToken(): void {
  const usdtToken = new Token(USDT_ADDRESS)
  usdtToken.symbol = 'USDT'
  usdtToken.name = 'Tether USD'
  usdtToken.address = USDT_ADDRESS
  usdtToken.decimals = BigInt.fromI32(6)
  usdtToken.totalSupply = BigInt.fromI32(1000000000)
  usdtToken.volume = ZERO_BD
  usdtToken.volumeUSD = ZERO_BD
  usdtToken.untrackedVolumeUSD = ZERO_BD
  usdtToken.feesUSD = ZERO_BD
  usdtToken.txCount = ZERO_BI
  usdtToken.poolCount = ZERO_BI
  usdtToken.totalValueLocked = ZERO_BD
  usdtToken.totalValueLockedUSD = ZERO_BD
  usdtToken.totalValueLockedUSDUntracked = ZERO_BD
  usdtToken.derivedETH = TEST_USDC_DERIVED_ETH
  usdtToken.whitelistPools = []
  usdtToken.isKittycornLiquidity = false
  usdtToken.save()
}

describe('handleBorrow', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(TEST_NETWORK)
    invokePoolCreatedWithMockedEthCalls(MOCK_EVENT, TEST_CONFIG)

    const bundle = new Bundle('1')
    bundle.ethPriceUSD = TEST_ETH_PRICE_USD
    bundle.save()

    const usdcEntity = Token.load(USDC_MAINNET_FIXTURE.address)!
    usdcEntity.derivedETH = TEST_USDC_DERIVED_ETH
    usdcEntity.save()

    const wethEntity = Token.load(WETH_MAINNET_FIXTURE.address)!
    wethEntity.derivedETH = TEST_WETH_DERIVED_ETH
    wethEntity.save()

    setupUSDTToken()
    setupBorrowAsset(USDT_ADDRESS)
    setupPosition(TOKEN_ID)
    enableCollateral(BANK_POSITION_ID, TOKEN_ID)
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('success - handleBorrow sets borrowToken and borrowAmount on LiquidityPosition', () => {
    // Create LiquidityPosition via ModifyLiquidity
    setupLiquidityPosition(TOKEN_ID)

    // Verify initial state - borrowToken is null, borrowAmount is zero
    const initialPosition = LiquidityPosition.load(TOKEN_ID)!
    assert.assertNotNull(initialPosition)
    assert.assertNull(initialPosition.borrowToken)
    assert.bigIntEquals(ZERO_BI, initialPosition.borrowAmount)

    // Create Borrow event (1 USDT = 1000000 with 6 decimals)
    const borrowAmount = BigInt.fromString('1000000')
    const borrowEvent = createBorrowEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      borrowAmount,
    )

    mockTotalDebt(USDT_ADDRESS, borrowAmount)
    handleBorrow(borrowEvent)

    // Verify borrowToken references Token entity and borrowAmount is set
    assertObjectMatches('LiquidityPosition', TOKEN_ID, [
      ['borrowToken', USDT_ADDRESS],
      ['borrowAmount', borrowAmount.toString()],
    ])
  })

  test('success - handleBorrow accumulates borrowAmount on multiple borrows', () => {
    setupLiquidityPosition(TOKEN_ID)

    // First borrow: 1 USDT
    const borrowAmount1 = BigInt.fromString('1000000')
    const borrowEvent1 = createBorrowEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      borrowAmount1,
    )
    mockTotalDebt(USDT_ADDRESS, borrowAmount1)
    handleBorrow(borrowEvent1)

    // Second borrow: 2 USDT
    const borrowAmount2 = BigInt.fromString('2000000')
    const borrowEvent2 = createBorrowEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      borrowAmount2,
    )
    mockTotalDebt(USDT_ADDRESS, borrowAmount1.plus(borrowAmount2))
    handleBorrow(borrowEvent2)

    // Verify borrowAmount is accumulated
    const expectedTotal = borrowAmount1.plus(borrowAmount2)
    assertObjectMatches('LiquidityPosition', TOKEN_ID, [
      ['borrowToken', USDT_ADDRESS],
      ['borrowAmount', expectedTotal.toString()],
    ])
  })

  test('success - handleBorrow updates BorrowAsset totalBorrowAmount', () => {
    setupLiquidityPosition(TOKEN_ID)

    const borrowAmount = BigInt.fromString('1000000')
    const borrowEvent = createBorrowEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      borrowAmount,
    )
    mockTotalDebt(USDT_ADDRESS, borrowAmount)
    handleBorrow(borrowEvent)

    assertObjectMatches('BorrowAsset', USDT_ADDRESS, [['totalBorrowAmount', borrowAmount.toString()]])
  })

  test('success - handleBorrow takes BorrowAsset totalBorrowAmount from the Bank', () => {
    setupLiquidityPosition(TOKEN_ID)

    mockTotalDebt(USDT_ADDRESS, BigInt.fromString('1000'))
    handleBorrow(usdtBorrow('1000'))

    assertObjectMatches('BorrowAsset', USDT_ADDRESS, [['totalBorrowAmount', '1000']])
  })

  test('success - handleBorrow without a BankPosition updates the asset total and no LiquidityPosition', () => {
    store.remove('BankPosition', BANK_POSITION_ID)
    // a LiquidityPosition whose tokenId equals the Bank positionId must not be hit by a positionId fallback
    setupLiquidityPosition(BANK_POSITION_ID)
    setupLiquidityPosition(TOKEN_ID)

    const borrowAmount = BigInt.fromString('1000000')
    mockTotalDebt(USDT_ADDRESS, borrowAmount)
    handleBorrow(createBorrowEvent(BigInt.fromString(BANK_POSITION_ID), Address.fromString(USDT_ADDRESS), borrowAmount))

    assertObjectMatches('BorrowAsset', USDT_ADDRESS, [['totalBorrowAmount', borrowAmount.toString()]])
    assertObjectMatches('LiquidityPosition', BANK_POSITION_ID, [['borrowAmount', '0']])
    assertObjectMatches('LiquidityPosition', TOKEN_ID, [['borrowAmount', '0']])
  })
})

describe('handleEnableCollateral', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(TEST_NETWORK)
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('maps the Bank positionId to the NFT tokenId and links the Position', () => {
    setupPosition(TOKEN_ID)

    enableCollateral(BANK_POSITION_ID, TOKEN_ID)

    assertObjectMatches('BankPosition', BANK_POSITION_ID, [
      ['positionId', BANK_POSITION_ID],
      ['tokenId', TOKEN_ID],
      ['owner', OWNER],
      ['position', TOKEN_ID],
    ])
    assertObjectMatches('Position', TOKEN_ID, [['isCollateral', 'true']])
  })

  test('still maps the positionId when the Position entity does not exist', () => {
    enableCollateral(BANK_POSITION_ID, TOKEN_ID)

    const bankPosition = BankPosition.load(BANK_POSITION_ID)!
    assert.bigIntEquals(BigInt.fromString(TOKEN_ID), bankPosition.tokenId)
    assert.assertNull(bankPosition.position)
    assert.entityCount('Position', 0)
  })

  test('a re-enable with a new positionId keeps the earlier mapping', () => {
    enableCollateral(BANK_POSITION_ID, TOKEN_ID)
    enableCollateral('10', TOKEN_ID)

    assertObjectMatches('BankPosition', BANK_POSITION_ID, [['tokenId', TOKEN_ID]])
    assertObjectMatches('BankPosition', '10', [['tokenId', TOKEN_ID]])
  })
})

describe('handleRepay', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(TEST_NETWORK)
    invokePoolCreatedWithMockedEthCalls(MOCK_EVENT, TEST_CONFIG)

    const bundle = new Bundle('1')
    bundle.ethPriceUSD = TEST_ETH_PRICE_USD
    bundle.save()

    const usdcEntity = Token.load(USDC_MAINNET_FIXTURE.address)!
    usdcEntity.derivedETH = TEST_USDC_DERIVED_ETH
    usdcEntity.save()

    const wethEntity = Token.load(WETH_MAINNET_FIXTURE.address)!
    wethEntity.derivedETH = TEST_WETH_DERIVED_ETH
    wethEntity.save()

    setupUSDTToken()
    setupBorrowAsset(USDT_ADDRESS)
    setupPosition(TOKEN_ID)
    enableCollateral(BANK_POSITION_ID, TOKEN_ID)
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('success - handleRepay decreases borrowAmount on LiquidityPosition', () => {
    setupLiquidityPosition(TOKEN_ID)

    // Borrow 5 USDT
    const borrowAmount = BigInt.fromString('5000000')
    const borrowEvent = createBorrowEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      borrowAmount,
    )
    mockTotalDebt(USDT_ADDRESS, borrowAmount)
    handleBorrow(borrowEvent)

    // Repay 2 USDT
    const repayAmount = BigInt.fromString('2000000')
    const repayFee = BigInt.fromString('1000')
    const repayEvent = createRepayEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      repayAmount,
      repayFee,
    )
    mockTotalDebt(USDT_ADDRESS, borrowAmount.minus(repayAmount))
    handleRepay(repayEvent)

    const expectedRemaining = borrowAmount.minus(repayAmount)
    assertObjectMatches('LiquidityPosition', TOKEN_ID, [['borrowAmount', expectedRemaining.toString()]])
  })

  test('success - handleRepay decreases BorrowAsset totalBorrowAmount', () => {
    setupLiquidityPosition(TOKEN_ID)

    // Borrow 5 USDT
    const borrowAmount = BigInt.fromString('5000000')
    const borrowEvent = createBorrowEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      borrowAmount,
    )
    mockTotalDebt(USDT_ADDRESS, borrowAmount)
    handleBorrow(borrowEvent)

    // Repay 2 USDT
    const repayAmount = BigInt.fromString('2000000')
    const repayFee = BigInt.fromString('1000')
    const repayEvent = createRepayEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      repayAmount,
      repayFee,
    )
    mockTotalDebt(USDT_ADDRESS, borrowAmount.minus(repayAmount))
    handleRepay(repayEvent)

    const expectedRemaining = borrowAmount.minus(repayAmount)
    assertObjectMatches('BorrowAsset', USDT_ADDRESS, [['totalBorrowAmount', expectedRemaining.toString()]])
  })

  test('success - handleRepay to zero clears borrowAmount', () => {
    setupLiquidityPosition(TOKEN_ID)

    // Borrow 1 USDT
    const borrowAmount = BigInt.fromString('1000000')
    const borrowEvent = createBorrowEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      borrowAmount,
    )
    mockTotalDebt(USDT_ADDRESS, borrowAmount)
    handleBorrow(borrowEvent)

    // Repay full amount
    const repayFee = BigInt.fromString('1000')
    const repayEvent = createRepayEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      borrowAmount,
      repayFee,
    )
    mockTotalDebt(USDT_ADDRESS, ZERO_BI)
    handleRepay(repayEvent)

    assertObjectMatches('BorrowAsset', USDT_ADDRESS, [['totalBorrowAmount', '0']])
    assertObjectMatches('LiquidityPosition', TOKEN_ID, [['borrowAmount', '0']])
  })

  // Test with real data from arbiscan tx:
  // Borrow: https://arbiscan.io/tx/0x85952bb24c2a5339c919b3bcbb168d73e9cf5a2340434def56dd6b3ef2dd7907#eventlog
  // Repay: https://arbiscan.io/tx/0x9b86ae8dd30b3fe592af833621f288a8aa2d0498ecfc782f5b6d9d776ae5e744#eventlog
  test('success - handleRepay clamps to zero when repayAmount exceeds borrowAmount (real arbiscan data)', () => {
    setupLiquidityPosition(TOKEN_ID)

    // Real Borrow event data: positionId=9, tokenId=75, ulToken=USDT, borrowAmount=1000000
    const borrowAmount = BigInt.fromString('1000000')
    const borrowEvent = createBorrowEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      borrowAmount,
    )
    mockTotalDebt(USDT_ADDRESS, borrowAmount)
    handleBorrow(borrowEvent)

    // Verify after borrow
    assertObjectMatches('LiquidityPosition', TOKEN_ID, [
      ['borrowToken', USDT_ADDRESS],
      ['borrowAmount', '1000000'],
    ])

    // Real Repay event data: positionId=9, tokenId=75, ulToken=USDT, repayAmount=1000012, repayFee=4
    // repayAmount (1000012) > borrowAmount (1000000) due to accrued interest
    const repayAmount = BigInt.fromString('1000012')
    const repayFee = BigInt.fromString('4')
    const repayEvent = createRepayEvent(
      BigInt.fromString(BANK_POSITION_ID),
      Address.fromString(USDT_ADDRESS),
      repayAmount,
      repayFee,
    )
    mockTotalDebt(USDT_ADDRESS, ZERO_BI)
    handleRepay(repayEvent)

    // borrowAmount should be clamped to 0 (not negative -12)
    assertObjectMatches('LiquidityPosition', TOKEN_ID, [['borrowAmount', '0']])
  })

  test('success - handleRepay adds the repayFee, scaled by the token decimals, to borrowFeesUSD', () => {
    const repayFee = BigInt.fromString('1000')
    mockTotalDebt(USDT_ADDRESS, ZERO_BI)
    handleRepay(
      createRepayEvent(
        BigInt.fromString(BANK_POSITION_ID),
        Address.fromString(USDT_ADDRESS),
        BigInt.fromString('2000000'),
        repayFee,
      ),
    )

    // 1000 raw units of a 6-decimal token is 0.001 token
    const feeToken = repayFee.toBigDecimal().div(BigDecimal.fromString('1000000'))
    const expectedFeeUSD = feeToken.times(TEST_USDC_DERIVED_ETH).times(TEST_ETH_PRICE_USD)
    const dayId = (MOCK_EVENT.block.timestamp.toI32() / 86400).toString()
    assert.fieldEquals('KittycornDayData', dayId, 'borrowFeesUSD', expectedFeeUSD.toString())
  })

  test('a repay that retires interest leaves the Bank value, not a negative or clamped sum', () => {
    setupLiquidityPosition(TOKEN_ID)
    mockTotalDebt(USDT_ADDRESS, BigInt.fromString('1000'))
    handleBorrow(usdtBorrow('1000'))

    // repayAmount carries 50 of accrued interest, so event arithmetic would give -50, clamped to 0
    mockTotalDebt(USDT_ADDRESS, BigInt.fromString('30'))
    handleRepay(usdtRepay('1050'))

    assertObjectMatches('BorrowAsset', USDT_ADDRESS, [['totalBorrowAmount', '30']])
  })

  test('a partial repay leaves the Bank value, not borrowed minus repaid', () => {
    setupLiquidityPosition(TOKEN_ID)
    mockTotalDebt(USDT_ADDRESS, BigInt.fromString('1000'))
    handleBorrow(usdtBorrow('1000'))

    // 60 of interest accrued, so 500 repaid leaves 560 and event arithmetic would give 500
    mockTotalDebt(USDT_ADDRESS, BigInt.fromString('560'))
    handleRepay(usdtRepay('500'))

    assertObjectMatches('BorrowAsset', USDT_ADDRESS, [['totalBorrowAmount', '560']])
  })

  test('falls back to clamped event arithmetic when getTotalDebtBalance reverts', () => {
    setupLiquidityPosition(TOKEN_ID)
    mockTotalDebtReverts(USDT_ADDRESS)
    handleBorrow(usdtBorrow('1000'))

    assertObjectMatches('BorrowAsset', USDT_ADDRESS, [['totalBorrowAmount', '1000']])

    handleRepay(usdtRepay('1200'))

    assertObjectMatches('BorrowAsset', USDT_ADDRESS, [['totalBorrowAmount', '0']])
  })

  test('flag on - borrowAmount is the Bank debt of the position share', () => {
    setupLiquidityPosition(TOKEN_ID)
    mockTotalDebt(USDT_ADDRESS, BigInt.fromString('1000'))
    mockBankPosition(BANK_POSITION_ID, USDT_ADDRESS, BigInt.fromString('1000'))
    mockDebtAmount(USDT_ADDRESS, BigInt.fromString('1000'), BigInt.fromString('1000'))

    handleBorrowHelper(usdtBorrow('1000'), chainDebtConfig())

    assertObjectMatches('LiquidityPosition', TOKEN_ID, [
      ['borrowToken', USDT_ADDRESS],
      ['borrowAmount', '1000'],
    ])
  })

  test('flag on - a partial repay leaves the Bank debt, not borrowed minus repaid', () => {
    setupLiquidityPosition(TOKEN_ID)
    mockTotalDebt(USDT_ADDRESS, BigInt.fromString('1000'))
    mockBankPosition(BANK_POSITION_ID, USDT_ADDRESS, BigInt.fromString('1000'))
    mockDebtAmount(USDT_ADDRESS, BigInt.fromString('1000'), BigInt.fromString('1000'))
    handleBorrowHelper(usdtBorrow('1000'), chainDebtConfig())

    // 500 shares left are worth 560 with the accrued interest, event arithmetic would give 500
    mockTotalDebt(USDT_ADDRESS, BigInt.fromString('560'))
    mockBankPosition(BANK_POSITION_ID, USDT_ADDRESS, BigInt.fromString('500'))
    mockDebtAmount(USDT_ADDRESS, BigInt.fromString('500'), BigInt.fromString('560'))
    handleRepayHelper(usdtRepay('500'), chainDebtConfig())

    assertObjectMatches('LiquidityPosition', TOKEN_ID, [['borrowAmount', '560']])
  })

  test('flag on - a repay that leaves no shares zeroes borrowAmount without converting', () => {
    setupLiquidityPosition(TOKEN_ID)
    mockTotalDebt(USDT_ADDRESS, BigInt.fromString('1000'))
    mockBankPosition(BANK_POSITION_ID, USDT_ADDRESS, BigInt.fromString('1000'))
    mockDebtAmount(USDT_ADDRESS, BigInt.fromString('1000'), BigInt.fromString('1000'))
    handleBorrowHelper(usdtBorrow('1000'), chainDebtConfig())

    // no convertToDebtAmount mock for share 0: matchstick panics if it is called
    mockTotalDebt(USDT_ADDRESS, ZERO_BI)
    mockBankPosition(BANK_POSITION_ID, USDT_ADDRESS, ZERO_BI)
    handleRepayHelper(usdtRepay('1050'), chainDebtConfig())

    assertObjectMatches('LiquidityPosition', TOKEN_ID, [['borrowAmount', '0']])
  })

  test('flag on - falls back to clamped event arithmetic when getKittycornPosition reverts', () => {
    setupLiquidityPosition(TOKEN_ID)
    mockTotalDebt(USDT_ADDRESS, BigInt.fromString('1000'))
    mockBankPositionReverts(BANK_POSITION_ID)
    handleBorrowHelper(usdtBorrow('1000'), chainDebtConfig())

    assertObjectMatches('LiquidityPosition', TOKEN_ID, [['borrowAmount', '1000']])

    mockTotalDebt(USDT_ADDRESS, ZERO_BI)
    handleRepayHelper(usdtRepay('1200'), chainDebtConfig())

    assertObjectMatches('LiquidityPosition', TOKEN_ID, [['borrowAmount', '0']])
  })

  test('flag off - borrowAmount follows event arithmetic and the position is never read from the Bank', () => {
    setupLiquidityPosition(TOKEN_ID)
    mockTotalDebt(USDT_ADDRESS, BigInt.fromString('1000'))
    // the Bank would answer 777; the flag-off path must not ask
    mockBankPosition(BANK_POSITION_ID, USDT_ADDRESS, BigInt.fromString('1000'))
    mockDebtAmount(USDT_ADDRESS, BigInt.fromString('1000'), BigInt.fromString('777'))

    handleBorrowHelper(usdtBorrow('1000'), testConfig())

    assertObjectMatches('LiquidityPosition', TOKEN_ID, [['borrowAmount', '1000']])
  })
})

// A borrow token is often first seen on SetConfigBorrowToken, before any pool of it is indexed
const NEW_BORROW_TOKEN = '0x00000000000000000000000000000000000000b7'

function mockErc20(address: string, symbol: string, decimals: i32): void {
  const token = Address.fromString(address)
  createMockedFunction(token, 'symbol', 'symbol():(string)').returns([ethereum.Value.fromString(symbol)])
  createMockedFunction(token, 'name', 'name():(string)').returns([ethereum.Value.fromString(symbol)])
  createMockedFunction(token, 'totalSupply', 'totalSupply():(uint256)').returns([
    ethereum.Value.fromUnsignedBigInt(BigInt.fromString('1000000')),
  ])
  createMockedFunction(token, 'decimals', 'decimals():(uint32)').returns([
    ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(decimals)),
  ])
}

function configBorrowToken(ulToken: string, config: SubgraphConfig): void {
  handleConfigBorrowTokenHelper(
    new SetConfigBorrowToken(
      MOCK_EVENT.address,
      MOCK_EVENT.logIndex,
      MOCK_EVENT.transactionLogIndex,
      MOCK_EVENT.logType,
      MOCK_EVENT.block,
      MOCK_EVENT.transaction,
      [
        new ethereum.EventParam('ulToken', ethereum.Value.fromAddress(Address.fromString(ulToken))),
        new ethereum.EventParam('allowBorrow', ethereum.Value.fromBoolean(true)),
        new ethereum.EventParam('borrowFee', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(10))),
      ],
      MOCK_EVENT.receipt,
    ),
    config,
  )
}

describe('handleConfigBorrowToken', () => {
  beforeEach(() => {
    dataSourceMock.setNetwork(TEST_NETWORK)
    const bundle = new Bundle('1')
    bundle.ethPriceUSD = TEST_ETH_PRICE_USD
    bundle.save()
  })

  afterEach(() => {
    clearStore()
    dataSourceMock.resetValues()
  })

  test('a wrapped-native borrow token is created at 1 ETH, so its repay fees are priced', () => {
    // no WETH pool is indexed: the Token is first created here
    const config = testConfig()
    config.wrappedNativeAddress = NEW_BORROW_TOKEN
    mockErc20(NEW_BORROW_TOKEN, 'WETH', 18)
    configBorrowToken(NEW_BORROW_TOKEN, config)

    assertObjectMatches('Token', NEW_BORROW_TOKEN, [['derivedETH', '1']])

    // 0.001 WETH of repay fee at $2000
    mockTotalDebt(NEW_BORROW_TOKEN, ZERO_BI)
    handleRepayHelper(
      createRepayEvent(
        BigInt.fromString(BANK_POSITION_ID),
        Address.fromString(NEW_BORROW_TOKEN),
        BigInt.fromString('1000000000000000000'),
        BigInt.fromString('1000000000000000'),
      ),
      config,
    )
    const dayId = (MOCK_EVENT.block.timestamp.toI32() / 86400).toString()
    assert.fieldEquals('KittycornDayData', dayId, 'borrowFeesUSD', '2')
  })

  test('any other new borrow token starts at 0 ETH until a pool prices it', () => {
    mockErc20(NEW_BORROW_TOKEN, 'XYZ', 18)
    configBorrowToken(NEW_BORROW_TOKEN, testConfig())

    assertObjectMatches('Token', NEW_BORROW_TOKEN, [['derivedETH', '0']])
  })
})
