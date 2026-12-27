import { Address, BigDecimal, BigInt, Bytes, ethereum } from '@graphprotocol/graph-ts'
import { assert, createMockedFunction, MockedFunction } from 'matchstick-as'

import { handleSetConfigCollateralHelper } from '../../src/mappings/bank'
import { handleModifyLiquidityHelper } from '../../src/mappings/modifyLiquidity'
import { handleInitializeHelper } from '../../src/mappings/poolManager'
import { handleSwapHelper } from '../../src/mappings/swap'
import { SetConfigCollateral } from '../../src/types/KittycornBank/KittycornBank'
import { Initialize, ModifyLiquidity, Swap } from '../../src/types/PoolManager/PoolManager'
import { getSubgraphConfig, SubgraphConfig } from '../../src/utils/chains'
import { ADDRESS_ZERO } from '../../src/utils/constants'
import { tokenizeRateProbe } from '../../src/utils/pricing'
import { createAndStoreTestToken, MOCK_EVENT } from '../handlers/constants'

// Shared fixtures for handler-level tests that run against the real base-sepolia config in src/utils/chains.ts.
export const BASE_SEPOLIA_NETWORK = 'base-sepolia'
export const ARBITRUM_ONE_NETWORK = 'arbitrum-one'

export const BASE_SEPOLIA_POOL_MANAGER = '0x05e73354cfdd6745c338b50bcfdfa3aa6fa03408'
export const BASE_SEPOLIA_KITTYCORN_PM = '0x3952c618200be8541739bcf830c85cab636f9ab1'

export const USDC_ADDRESS = '0x036cbd53842c5426634e7929541ec2318f3dcf7e'
export const WETH_ADDRESS = '0x4200000000000000000000000000000000000006'
export const TWETH_ADDRESS = '0x2bbe1dd2301f89680d12ea26087c298c093e739c'
export const TUSDC_ADDRESS = '0x1dd864b33cbcf1020f2e72cd1da9aad44959ff3e'
export const AAVE_USDC_ADDRESS = '0xba50cd2a20f6da35d788639e581bca8d0b5d4d5f' // underlying of tUSDC
export const AAVE_USDT_ADDRESS = '0x0a215d8ba66387dca84b284d18c3b4ec3de6e54a' // underlying of tUSDT

// the ETH price pool: Uniswap v4 Circle USDC / WETH 1% (USDC is currency0), at ~1447.92 USDC per WETH
export const REFERENCE_POOL_ID = '0x025d03111ace126acfa746647812b6e921f950821df269826b73ccffebec9814'
export const REFERENCE_POOL_SQRT_PRICE_X96 = '2082129321097175390846447897950392'
export const REFERENCE_POOL_TICK = 203541
// a second reference-pool price so the Bundle moves between two events (1700 USDC per WETH)
export const REFERENCE_POOL_SQRT_PRICE_X96_MOVED = '1921565191587726726404356470166642'
export const REFERENCE_POOL_TICK_MOVED = 201936
export const REFERENCE_POOL_SWAP_AMOUNT0 = '-17'
export const REFERENCE_POOL_SWAP_AMOUNT1 = '10000000000'

// a Kittycorn tWETH/tUSDC 0.05% pool with tWETH as currency0, at Initialize values of ~1447.92 tUSDC per tWETH. The
// id is the pool of the 23 December deployment; the current tokens sort tUSDC first, which no test here depends on
export const TWETH_TUSDC_POOL_ID = '0xcb8b4289572b6b358414af90f9d130abb40efed58f0e26c11000d41d6d873161'
export const TWETH_TUSDC_POOL_SQRT_PRICE_X96 = '3014751135668638491798280'
export const TWETH_TUSDC_POOL_TICK = -203542
// 1700 tUSDC per tWETH
export const TWETH_TUSDC_POOL_SQRT_PRICE_X96_MOVED = '3266660825699135434887405'
export const TWETH_TUSDC_POOL_TICK_MOVED = -201937

export const TOKENIZED_POOL_ID = '0x00000000000000000000000000000000000000000000000000000000000000aa'
// A public pool between two tokens the config knows nothing about (no ERC20 mocks on purpose:
// an eth_call for them would make matchstick fail, which proves the allowlist runs first)
export const UNKNOWN_POOL_ID = '0x00000000000000000000000000000000000000000000000000000000000000bb'
export const NATIVE_USDC_POOL_ID = '0x00000000000000000000000000000000000000000000000000000000000000cc'
export const UNKNOWN_TOKEN_A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
export const UNKNOWN_TOKEN_B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
export const Q96 = '79228162514264337593543950336' // sqrtPriceX96 for price 1, tick 0
export const SOME_SENDER = '0x1111111111111111111111111111111111111111'

export function mockErc20(address: string, symbol: string, decimals: i32): void {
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

function mockConvertToAssets(address: string, decimals: i32): MockedFunction {
  return createMockedFunction(
    Address.fromString(address),
    'convertToAssets',
    'convertToAssets(uint256):(uint256)',
  ).withArgs([ethereum.Value.fromUnsignedBigInt(tokenizeRateProbe(decimals))])
}

export function mockTokenizeRateProbe(address: string, decimals: i32, assetsPerProbe: string): void {
  mockConvertToAssets(address, decimals).returns([ethereum.Value.fromUnsignedBigInt(BigInt.fromString(assetsPerProbe))])
}

export function mockTokenizeRate(address: string, decimals: i32, assetsPerShare: string): void {
  const assetsPerProbe = BigInt.fromString(assetsPerShare)
    .times(tokenizeRateProbe(decimals))
    .div(BigInt.fromI32(10).pow(decimals as u8))
  mockTokenizeRateProbe(address, decimals, assetsPerProbe.toString())
}

export function mockTokenizeRateReverts(address: string, decimals: i32): void {
  mockConvertToAssets(address, decimals).reverts()
}

export function mockBaseSepoliaErc20s(): void {
  mockErc20(USDC_ADDRESS, 'USDC', 6)
  mockErc20(WETH_ADDRESS, 'WETH', 18)
  mockErc20(TUSDC_ADDRESS, 'tUSDC', 6)
  mockErc20(TWETH_ADDRESS, 'tWETH', 18)
}

export function mockBaseSepoliaTokens(): void {
  mockBaseSepoliaErc20s()
  mockTokenizeRate(TUSDC_ADDRESS, 6, '1000000')
  mockTokenizeRate(TWETH_ADDRESS, 18, '1000000000000000000')
}

export function initializePool(
  poolId: string,
  currency0: string,
  currency1: string,
  sqrtPriceX96: string,
  tick: i32,
  config: SubgraphConfig = getSubgraphConfig(),
  fee: i32 = 3000,
  tickSpacing: i32 = 60,
  hooks: string = ADDRESS_ZERO,
): void {
  const event = new Initialize(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    [
      new ethereum.EventParam('id', ethereum.Value.fromFixedBytes(Bytes.fromHexString(poolId) as Bytes)),
      new ethereum.EventParam('currency0', ethereum.Value.fromAddress(Address.fromString(currency0))),
      new ethereum.EventParam('currency1', ethereum.Value.fromAddress(Address.fromString(currency1))),
      new ethereum.EventParam('fee', ethereum.Value.fromI32(fee)),
      new ethereum.EventParam('tickSpacing', ethereum.Value.fromI32(tickSpacing)),
      new ethereum.EventParam('hooks', ethereum.Value.fromAddress(Address.fromString(hooks))),
      new ethereum.EventParam('sqrtPriceX96', ethereum.Value.fromUnsignedBigInt(BigInt.fromString(sqrtPriceX96))),
      new ethereum.EventParam('tick', ethereum.Value.fromI32(tick)),
    ],
    MOCK_EVENT.receipt,
  )
  handleInitializeHelper(event, config)
}

export function initializeReferencePool(config: SubgraphConfig = getSubgraphConfig()): void {
  initializePool(
    REFERENCE_POOL_ID,
    USDC_ADDRESS,
    WETH_ADDRESS,
    REFERENCE_POOL_SQRT_PRICE_X96,
    REFERENCE_POOL_TICK,
    config,
    10000,
    200,
  )
}

export function initializeTwethTusdcPool(config: SubgraphConfig = getSubgraphConfig()): void {
  initializePool(
    TWETH_TUSDC_POOL_ID,
    TWETH_ADDRESS,
    TUSDC_ADDRESS,
    TWETH_TUSDC_POOL_SQRT_PRICE_X96,
    TWETH_TUSDC_POOL_TICK,
    config,
    500,
    10,
  )
}

/** Swap on the tWETH/tUSDC pool to 1700 tUSDC per tWETH. */
export function swapTwethTusdcPool(config: SubgraphConfig = getSubgraphConfig()): void {
  swap(
    TWETH_TUSDC_POOL_ID,
    TWETH_TUSDC_POOL_SQRT_PRICE_X96_MOVED,
    TWETH_TUSDC_POOL_TICK_MOVED,
    '10000000000',
    '-17',
    config,
  )
}

/** The base-sepolia config with the tWETH/tUSDC pool as the ETH price pool, to test the share-rate correction. */
export function tTokenReferenceConfig(): SubgraphConfig {
  const config = getSubgraphConfig()
  config.stablecoinWrappedNativePoolId = TWETH_TUSDC_POOL_ID
  config.stablecoinIsToken0 = false
  return config
}

/** Swap on the reference pool that moves ethPriceUSD to 1700. */
export function swapReferencePool(config: SubgraphConfig = getSubgraphConfig()): void {
  swap(
    REFERENCE_POOL_ID,
    REFERENCE_POOL_SQRT_PRICE_X96_MOVED,
    REFERENCE_POOL_TICK_MOVED,
    REFERENCE_POOL_SWAP_AMOUNT0,
    REFERENCE_POOL_SWAP_AMOUNT1,
    config,
  )
}

/** ModifyLiquidity of +1e12 liquidity on ticks [-600, 600] by `sender` (defaults to an address that is not the Kittycorn PM). */
export function modifyLiquidity(
  poolId: string,
  sender: string = SOME_SENDER,
  config: SubgraphConfig = getSubgraphConfig(),
): void {
  const event = new ModifyLiquidity(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    [
      new ethereum.EventParam('id', ethereum.Value.fromFixedBytes(Bytes.fromHexString(poolId) as Bytes)),
      new ethereum.EventParam('sender', ethereum.Value.fromAddress(Address.fromString(sender))),
      new ethereum.EventParam('tickLower', ethereum.Value.fromI32(-600)),
      new ethereum.EventParam('tickUpper', ethereum.Value.fromI32(600)),
      new ethereum.EventParam('liquidityDelta', ethereum.Value.fromSignedBigInt(BigInt.fromString('1000000000000'))),
      new ethereum.EventParam(
        'salt',
        ethereum.Value.fromFixedBytes(
          Bytes.fromHexString('0x0000000000000000000000000000000000000000000000000000000000000000') as Bytes,
        ),
      ),
    ],
    MOCK_EVENT.receipt,
  )
  handleModifyLiquidityHelper(event, config)
}

/** Swap that moves the pool to `sqrtPriceX96` / `tick`; by default 1 unit of token0 (6 decimals) in, 0.0005 of token1 (18 decimals) out. */
export function swap(
  poolId: string,
  sqrtPriceX96: string,
  tick: i32,
  amount0: string = '-1000000',
  amount1: string = '500000000000000',
  config: SubgraphConfig = getSubgraphConfig(),
): void {
  const event = new Swap(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    [
      new ethereum.EventParam('id', ethereum.Value.fromFixedBytes(Bytes.fromHexString(poolId) as Bytes)),
      new ethereum.EventParam('sender', ethereum.Value.fromAddress(Address.fromString(SOME_SENDER))),
      new ethereum.EventParam('amount0', ethereum.Value.fromSignedBigInt(BigInt.fromString(amount0))),
      new ethereum.EventParam('amount1', ethereum.Value.fromSignedBigInt(BigInt.fromString(amount1))),
      new ethereum.EventParam('sqrtPriceX96', ethereum.Value.fromUnsignedBigInt(BigInt.fromString(sqrtPriceX96))),
      new ethereum.EventParam('liquidity', ethereum.Value.fromUnsignedBigInt(BigInt.fromString('1000000000000'))),
      new ethereum.EventParam('tick', ethereum.Value.fromI32(tick)),
      new ethereum.EventParam('fee', ethereum.Value.fromI32(3000)),
    ],
    MOCK_EVENT.receipt,
  )
  handleSwapHelper(event, config)
}

export function setConfigCollateral(poolId: string): void {
  const event = new SetConfigCollateral(
    MOCK_EVENT.address,
    MOCK_EVENT.logIndex,
    MOCK_EVENT.transactionLogIndex,
    MOCK_EVENT.logType,
    MOCK_EVENT.block,
    MOCK_EVENT.transaction,
    [
      new ethereum.EventParam('poolId', ethereum.Value.fromFixedBytes(Bytes.fromHexString(poolId) as Bytes)),
      new ethereum.EventParam('allowCollateral', ethereum.Value.fromBoolean(true)),
      new ethereum.EventParam('maxLTV', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(7000))),
      new ethereum.EventParam('liquidationThreshold', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(8000))),
      new ethereum.EventParam('liquidationDiscount', ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1500))),
    ],
    MOCK_EVENT.receipt,
  )
  handleSetConfigCollateralHelper(event)
}

// A Token entity for tUSDC's underlying, as handleConfigBorrowToken would create it (derivedETH 0, no pools).
export function createUnderlyingUsdc(derivedETH: BigDecimal): void {
  const underlying = createAndStoreTestToken({
    address: AAVE_USDC_ADDRESS,
    symbol: 'USDC',
    name: 'USD Coin',
    totalSupply: '1000000',
    decimals: '6',
    balanceOf: '0',
  })
  underlying.derivedETH = derivedETH
  underlying.save()
}

export function dayId(): string {
  return (MOCK_EVENT.block.timestamp.toI32() / 86400).toString()
}

export function hourId(): string {
  return (MOCK_EVENT.block.timestamp.toI32() / 3600).toString()
}

/** BigDecimal equality up to arbitrary-precision rounding noise (|a - b| < 1e-18). */
export function assertClose(actual: BigDecimal, expected: BigDecimal, message: string): void {
  let diff = actual.minus(expected)
  if (diff.lt(BigDecimal.zero())) {
    diff = diff.neg()
  }
  assert.assertTrue(
    diff.lt(BigDecimal.fromString('0.000000000000000001')),
    message + ': expected ' + expected.toString() + ', got ' + actual.toString(),
  )
}

export function assertBetween(value: BigDecimal, low: string, high: string, label: string): void {
  assert.assertTrue(
    value.gt(BigDecimal.fromString(low)) && value.lt(BigDecimal.fromString(high)),
    label + ' should be in (' + low + ', ' + high + '), got ' + value.toString(),
  )
}
