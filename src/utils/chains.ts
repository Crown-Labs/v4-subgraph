import { Address, BigDecimal, BigInt, dataSource } from '@graphprotocol/graph-ts'

import {
  BASE_BANK_ADDRESS,
  BASE_MIGRATOR_ADDRESS,
  BASE_POSITION_MANAGER_ADDRESS,
  BASE_REFERENCE_POOL_ID,
  BASE_STABLECOIN_IS_TOKEN0,
  baseStrategyVaults,
  baseTokenizes,
} from './baseDeployment'
import { NativeTokenDetails } from './nativeTokenDetails'
import { StaticTokenDefinition } from './staticTokenDefinition'

// assemblyscript does not support string enums, hence these constants
const ARBITRUM_ONE_NETWORK_NAME = 'arbitrum-one'
const BASE_SEPOLIA_NETWORK_NAME = 'base-sepolia'
const BASE_NETWORK_NAME = 'base'
// Note: All token and pool addresses should be lowercased!
export class SubgraphConfig {
  // deployment address
  poolManagerAddress: string

  // the address of a pool where one token is a stablecoin and the other is a
  // token that tracks the price of the native token use this to calculate the
  // price of the native token, so prefer a pool with highest liquidity
  stablecoinWrappedNativePoolId: string

  // true is stablecoin is token0, false if stablecoin is token1
  stablecoinIsToken0: boolean

  // the address of a token that tracks the price of the native token, most of
  // the time, this is a wrapped asset but could also be the native token itself
  // for some chains
  wrappedNativeAddress: string

  // the mimimum liquidity in a pool needed for it to be used to help calculate
  // token prices. for new chains, this should be initialized to ~4000 USD
  minimumNativeLocked: BigDecimal

  // list of stablecoin addresses
  stablecoinAddresses: string[]

  // a token must be in a pool with one of these tokens in order to derive a
  // price (in addition to passing the minimumEthLocked check). This is also
  // used to determine whether volume is tracked or not.
  whitelistTokens: string[]

  tokenizes: Array<string[]>

  // false where the deployed Tokenize predates ERC-4626 (kittycorn-contracts #80) and has no convertToAssets
  tokenizeRateFromVault: boolean

  // token overrides are used to override RPC calls for the symbol, name, and
  // decimals for tokens. for new chains this is typically empty.
  tokenOverrides: StaticTokenDefinition[]

  // skip the creation of these pools in handlePoolCreated. for new chains this is typically empty.
  poolsToSkip: string[]

  // when true, handleInitialize only indexes the stablecoinWrappedNativePoolId, the allowedPoolIds, and
  // pools whose two currencies are all known tokens (native, wrapped native, stablecoins, tokenize tokens
  // and their underlyings). Every other pool is never created, so none of its swaps, liquidity changes,
  // ticks or day/hour rows are indexed either. Changing this value requires a full re-index.
  restrictPoolsToKnownTokens: boolean

  // pool ids indexed regardless of their currencies while restrictPoolsToKnownTokens is on, e.g. a
  // collateral pool that includes a token outside the known set
  allowedPoolIds: string[]

  // initialize this list of pools and token addresses on factory creation. for new chains this is typically empty.
  poolMappings: Array<Address[]>

  // native token details for the chain.
  nativeTokenDetails: NativeTokenDetails

  // address of the kittycorn bank contract
  kittycornBankAddress: string

  // read LiquidityPosition.borrowAmount from the Bank's getKittycornPosition and convertToDebtAmount
  bankPositionDebtFromChain: boolean

  // address of the kittycorn position manager contract
  kittycornPositionManagerAddress: string

  // address of the kittycorn migrator contract
  kittycornMigratorAddress: string

  // Kittycorn strategy vaults as [vault, strategy account] pairs (KittycornVault and its KittycornStrategy). Nothing
  // on chain announces a vault, so both contracts are watched from the Bank's start block through this list.
  // Changing it requires a full re-index.
  strategyVaults: Array<string[]>
}

export const BASE_SEPOLIA_KITTYCORN_BANK_ADDRESS = '0x9624c5befd2f649805e279b152e21985590c1a47'

export function getSubgraphConfig(): SubgraphConfig {
  // Update this value to the corresponding chain you want to deploy
  const selectedNetwork = dataSource.network()

  if (selectedNetwork == ARBITRUM_ONE_NETWORK_NAME) {
    return {
      poolManagerAddress: '0x360e68faccca8ca495c1b759fd9eee466db9fb32',
      stablecoinWrappedNativePoolId: '0xfc7b3ad139daaf1e9c3637ed921c154d1b04286f8a82b805a6c352da57028653', // <- WETH-USDC 0.05% https://app.uniswap.org/explore/pools/arbitrum/0xfc7b3ad139daaf1e9c3637ed921c154d1b04286f8a82b805a6c352da57028653
      stablecoinIsToken0: false,
      wrappedNativeAddress: '0x82af49447d8a07e3bd95bd0d56f35241523fbab1', // WETH
      minimumNativeLocked: BigDecimal.fromString('1'),
      stablecoinAddresses: [
        '0xff970a61a04b1ca14834a43f5de4533ebddb5cc8', // USDC.e
        '0xda10009cbd5d07dd0cecc66161fc93d7c9000da1', // DAI
        '0xaf88d065e77c8cc2239327c5edb3a432268e5831', // USDC
        '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9', // USDT
      ],
      whitelistTokens: [
        '0x0000000000000000000000000000000000000000', // Native ETH
        '0xff970a61a04b1ca14834a43f5de4533ebddb5cc8', // USDC.e
        '0xda10009cbd5d07dd0cecc66161fc93d7c9000da1', // DAI
        '0xaf88d065e77c8cc2239327c5edb3a432268e5831', // USDC
        '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9', // USDT,
        '0x82af49447d8a07e3bd95bd0d56f35241523fbab1', // WETH
        '0xba5ddd1f9d7f570dc94a51479a000e3bce967196', // AAVE
        '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f', // WBTC
        '0xf97f4df75117a78c1a5a0dbb814af92458539fb4', // LINK
        '0x3ed9d2e07d314f2dca05f920ed5cbf2dff60bc9a', // tAAVE
        '0x8fecd0452bbf493c4915834e75310a5e8fe1fdde', // tWBTC
        '0xcfdab139da7252ec3d8df14f03659a46d1d1848c', // tWETH
        '0xdd816723cf1b310d1755156c4f37b4c8ed54ed5c', // tLINK
        '0x43297fbd1306f9fcdf96ee3a27e0113e4295d738', // tUSDC
        '0x93ee5b16f4dde4566b94488b8d929f39df112f60', // tUSDT
      ],
      tokenizes: [
        ['0x3ed9d2e07d314f2dca05f920ed5cbf2dff60bc9a', '0xba5ddd1f9d7f570dc94a51479a000e3bce967196'], // tAAVE
        ['0x8fecd0452bbf493c4915834e75310a5e8fe1fdde', '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f'], // tWBTC
        ['0xcfdab139da7252ec3d8df14f03659a46d1d1848c', '0x82af49447d8a07e3bd95bd0d56f35241523fbab1'], // tWETH
        ['0xdd816723cf1b310d1755156c4f37b4c8ed54ed5c', '0xf97f4df75117a78c1a5a0dbb814af92458539fb4'], // tLINK
        ['0x43297fbd1306f9fcdf96ee3a27e0113e4295d738', '0xaf88d065e77c8cc2239327c5edb3a432268e5831'], // tUSDC
        ['0x93ee5b16f4dde4566b94488b8d929f39df112f60', '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'], // tUSDT
      ],
      tokenizeRateFromVault: false,
      tokenOverrides: [
        {
          address: Address.fromString('0x82af49447d8a07e3bd95bd0d56f35241523fbab1'),
          symbol: 'WETH',
          name: 'Wrapped Ethereum',
          decimals: BigInt.fromI32(18),
        },
        {
          address: Address.fromString('0xff970a61a04b1ca14834a43f5de4533ebddb5cc8'),
          symbol: 'USDC',
          name: 'USD Coin',
          decimals: BigInt.fromI32(6),
        },
      ],
      poolsToSkip: [],
      restrictPoolsToKnownTokens: false,
      allowedPoolIds: [],
      poolMappings: [],
      nativeTokenDetails: {
        symbol: 'ETH',
        name: 'Ethereum',
        decimals: BigInt.fromI32(18),
      },
      kittycornBankAddress: '0xf0e778f51865b9c3bcbfe2b59ad19a12d6d1a0fc',
      // its Bank returns a 5-field KittycornPosition and has no convertToDebtAmount, so the shared ABI cannot decode it
      bankPositionDebtFromChain: false,
      kittycornPositionManagerAddress: '0x0989f4a52cc70099392b38e3d405e4f515d12630',
      kittycornMigratorAddress: '0xc78c603644b59ccbc869fa36b72ade24c9e04c40',
      strategyVaults: [],
    }
  } else if (selectedNetwork == BASE_SEPOLIA_NETWORK_NAME) {
    return {
      poolManagerAddress: '0x05e73354cfdd6745c338b50bcfdfa3aa6fa03408',
      // USDC (Circle) / WETH 1% (fee 10000, tickSpacing 200, no hooks), initialized at block 37351689. Its testnet
      // price is skewed (~$39.5k per ETH); that is the reference price on purpose. The Aave USDC / USDT underlyings of
      // tUSDC / tUSDT stay at $1 through stablecoinAddresses.
      stablecoinWrappedNativePoolId: '0x025d03111ace126acfa746647812b6e921f950821df269826b73ccffebec9814',
      stablecoinIsToken0: true, // USDC is currency0
      wrappedNativeAddress: '0x4200000000000000000000000000000000000006', // WETH
      minimumNativeLocked: BigDecimal.fromString('0'),
      stablecoinAddresses: [
        '0x036cbd53842c5426634e7929541ec2318f3dcf7e', // USDC (Circle)
        '0xba50cd2a20f6da35d788639e581bca8d0b5d4d5f', // USDC (Aave testnet asset, underlying of tUSDC)
        '0x0a215d8ba66387dca84b284d18c3b4ec3de6e54a', // USDT (Aave testnet asset, underlying of tUSDT)
      ],
      whitelistTokens: [
        '0x0000000000000000000000000000000000000000', // Native ETH
        '0x036cbd53842c5426634e7929541ec2318f3dcf7e', // USDC (Circle)
        '0xba50cd2a20f6da35d788639e581bca8d0b5d4d5f', // USDC (Aave testnet)
        '0x0a215d8ba66387dca84b284d18c3b4ec3de6e54a', // USDT (Aave testnet)
        '0x4200000000000000000000000000000000000006', // WETH
        '0x51d038233600bf873533893fdcdce08fabccc627', // tWETH
        '0x952e7d89639433d0ba55eb6691a40da24e50fb80', // tUSDC
        '0x2adeb1dc04a1e764a79dac93012156b4a5932d5d', // tUSDT
      ],
      tokenizes: [
        ['0x51d038233600bf873533893fdcdce08fabccc627', '0x4200000000000000000000000000000000000006'], // tWETH
        ['0x952e7d89639433d0ba55eb6691a40da24e50fb80', '0xba50cd2a20f6da35d788639e581bca8d0b5d4d5f'], // tUSDC
        ['0x2adeb1dc04a1e764a79dac93012156b4a5932d5d', '0x0a215d8ba66387dca84b284d18c3b4ec3de6e54a'], // tUSDT
      ],
      tokenizeRateFromVault: true,
      tokenOverrides: [],
      poolsToSkip: [],
      restrictPoolsToKnownTokens: true, // Kittycorn-only deployment; see src/utils/poolAllowlist.ts
      allowedPoolIds: [],
      poolMappings: [],
      nativeTokenDetails: {
        symbol: 'ETH',
        name: 'Ethereum',
        decimals: BigInt.fromI32(18),
      },
      kittycornBankAddress: BASE_SEPOLIA_KITTYCORN_BANK_ADDRESS,
      bankPositionDebtFromChain: true,
      // Kittycorn deployment for the Bank proxy above (deployer 0xcccc55668b6e7398a7697fabfe7ec76f7fa2e075)
      kittycornPositionManagerAddress: '0x0a10bae30c75ed4f7aff26cce5f0e9a98859ce95',
      kittycornMigratorAddress: '0x15d62bbfcc9ca383edaee31960f37ade26ed894f',
      // deployed 2026-12-09 against the Bank above (kittycorn-contracts 4f92c6c)
      strategyVaults: [
        ['0xa747a288a0deebcfd074d9fb1dfc337d06088312', '0x392f0b23ddd32373dc81977dd19cd8e82208ee0f'], // kcETHHEDGE
        ['0x9c9cc055f0a176aa4bf4ae74736c25e152adf0eb', '0x7c16fcfbb2998365fc8fcfb1da31a415dd6854b6'], // kcETHLONG
        ['0xc1d57b09428f17234e0436806e71bc9966010ee0', '0x7ef763f74f53c893267db0cab35ece4b2e58dc0e'], // kcETHHOLD
      ],
    }
  } else if (selectedNetwork == BASE_NETWORK_NAME) {
    // One Kittycorn deployment on Base or a fork of it. Its addresses come from the deployment manifest through
    // scripts/base-deployment.mjs, which writes src/utils/baseDeployment.ts.
    const tokenizes = baseTokenizes()
    const whitelistTokens: string[] = ['0x0000000000000000000000000000000000000000'] // Native ETH
    for (let i = 0; i < tokenizes.length; i++) {
      whitelistTokens.push(tokenizes[i][0])
      whitelistTokens.push(tokenizes[i][1])
    }
    return {
      poolManagerAddress: '0x498581ff718922c3f8e6a244956af099b2652b2b',
      // tWETH / tUSDC, the deployment's own pool: pools older than the deployment are not indexed, so no Uniswap
      // pool of plain USDC and WETH can serve. getNativePriceInUSD factors the two share rates out.
      stablecoinWrappedNativePoolId: BASE_REFERENCE_POOL_ID,
      stablecoinIsToken0: BASE_STABLECOIN_IS_TOKEN0,
      wrappedNativeAddress: '0x4200000000000000000000000000000000000006', // WETH
      minimumNativeLocked: BigDecimal.fromString('0'),
      stablecoinAddresses: [
        '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', // USDC
      ],
      whitelistTokens,
      tokenizes,
      tokenizeRateFromVault: true,
      tokenOverrides: [],
      poolsToSkip: [],
      restrictPoolsToKnownTokens: true, // Kittycorn-only deployment; see src/utils/poolAllowlist.ts
      allowedPoolIds: [],
      poolMappings: [],
      nativeTokenDetails: {
        symbol: 'ETH',
        name: 'Ethereum',
        decimals: BigInt.fromI32(18),
      },
      kittycornBankAddress: BASE_BANK_ADDRESS,
      bankPositionDebtFromChain: true,
      kittycornPositionManagerAddress: BASE_POSITION_MANAGER_ADDRESS,
      kittycornMigratorAddress: BASE_MIGRATOR_ADDRESS,
      strategyVaults: baseStrategyVaults(),
    }
  } else {
    throw new Error('Unsupported Network')
  }
}
