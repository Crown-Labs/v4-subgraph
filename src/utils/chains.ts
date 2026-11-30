import { Address, BigDecimal, BigInt, dataSource } from '@graphprotocol/graph-ts'

import { NativeTokenDetails } from './nativeTokenDetails'
import { StaticTokenDefinition } from './staticTokenDefinition'

// assemblyscript does not support string enums, hence these constants
const ARBITRUM_ONE_NETWORK_NAME = 'arbitrum-one'
const BASE_SEPOLIA_NETWORK_NAME = 'base-sepolia'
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

  // address of the kittycorn position manager contract
  kittycornPositionManagerAddress: string

  // address of the kittycorn migrator contract
  kittycornMigratorAddress: string

  // Kittycorn router / Universal Router wrapper / market contracts. Used only by the Earn exclusion list
  // (src/utils/earn.ts): these contracts hold tTokens transiently and are not Earn users. '' = not deployed.
  kittycornRouterAddress: string
  universalRouterAddress: string
  kittycornMarketAddress: string

  // Other contracts that are never Earn users (e.g. Kittycorn strategy vaults). Used only by the Earn exclusion list
  // (src/utils/earn.ts); lowercase addresses, empty for networks without such contracts.
  earnExcludedExtraAddresses: string[]
}

// base-sepolia KittycornBank: the TransparentUpgradeableProxy (kittycorn-contracts #75), created at block 63766069.
// Change it together with networks.json["base-sepolia"].KittycornBank (address + startBlock = proxy creation block),
// which is the only other place it appears; `node scripts/verify-earn.mjs --config-only` checks that they match.
// History of the previous (pre-proxy) Bank 0xcc331ec1d6cf4542f9eb988b49249cfa163081dc is intentionally not indexed.
// Earn handlers do not read this constant: the Tokenize template receives the Bank address from the data source
// that created it, so Earn always follows the manifest.
export const BASE_SEPOLIA_KITTYCORN_BANK_ADDRESS = '0x421cb4490c79727ec961c8fd214a98474425bdde'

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
      kittycornPositionManagerAddress: '0x0989f4a52cc70099392b38e3d405e4f515d12630',
      kittycornMigratorAddress: '0xc78c603644b59ccbc869fa36b72ade24c9e04c40',
      // Earn is not indexed on arbitrum-one (only base-sepolia is in scope); unknown, left empty
      kittycornRouterAddress: '',
      universalRouterAddress: '',
      kittycornMarketAddress: '',
      earnExcludedExtraAddresses: [],
    }
  } else if (selectedNetwork == BASE_SEPOLIA_NETWORK_NAME) {
    return {
      poolManagerAddress: '0x05e73354cfdd6745c338b50bcfdfa3aa6fa03408',
      // Kittycorn tWETH/tUSDC 0.05% (fee 500, tickSpacing 10, no hooks), initialized at block 63766137: the pool the
      // Kittycorn router trades ETH through. Tokenize tokens are priced 1:1 with their underlying everywhere in this
      // subgraph, so tUSDC per tWETH is used as USD per ETH; ethPriceUSD is 0 before that block. Do not point this
      // back at Circle USDC/WETH 1% 0x025d0311…9814: it is an idle testnet pool whose price drifted to ~$41k.
      stablecoinWrappedNativePoolId: '0x5878febc94008e4a0f7659c562f551cbd50630f92c8e3480a913d17146f3dc06',
      stablecoinIsToken0: false, // tUSDC is currency1 (tWETH 0x5427… sorts below tUSDC 0x9fff…)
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
        '0x54270025def2f08333cfbb8a68d9a94b6ac20f20', // tWETH
        '0x9fffc7710fd0df623a4007904516db6b323710a7', // tUSDC
        '0xaf6adc15309e143de39d3ae8b9ed2f829e9b0bf2', // tUSDT
      ],
      // tToken <-> underlying pairs registered on the Bank proxy (SetConfigTokenize at blocks 63766101 / 63766114 /
      // 63766128; getSupportUnderlyingByTokenize returns these underlyings)
      tokenizes: [
        ['0x54270025def2f08333cfbb8a68d9a94b6ac20f20', '0x4200000000000000000000000000000000000006'], // tWETH
        ['0x9fffc7710fd0df623a4007904516db6b323710a7', '0xba50cd2a20f6da35d788639e581bca8d0b5d4d5f'], // tUSDC
        ['0xaf6adc15309e143de39d3ae8b9ed2f829e9b0bf2', '0x0a215d8ba66387dca84b284d18c3b4ec3de6e54a'], // tUSDT
      ],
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
      // Kittycorn deployment for the Bank proxy above (deployer 0xcccc55668b6e7398a7697fabfe7ec76f7fa2e075)
      kittycornPositionManagerAddress: '0xd74e9c7d8299a54173db52e9e5d976050196a625',
      kittycornMigratorAddress: '0x59287241a99b9020edc83788011384cf524697c3',
      kittycornRouterAddress: '0xed7be201640f0a06defe6f13e6da1905137cc9e1',
      // Kittycorn Universal Router wrapper, the swap router the interface uses on base-sepolia
      universalRouterAddress: '0x8a227466891feec628d6a9168806377464683656',
      // KittycornMarket is not deployed yet (kittycorn-contracts #72 is still open)
      kittycornMarketAddress: '',
      // Kittycorn strategy vaults: protocol contracts, never Earn users
      earnExcludedExtraAddresses: [
        '0x2757067620365066ddf03294db1c7fce00a961f6', // kcETHHEDGE
        '0xbc4d353322b97c43a931906c051ca4aabf221309', // kcETHLONG
        '0x85d7ba35f2c1b7be182294193c65152bd366964f', // kcETHHOLD
      ],
    }
  } else {
    throw new Error('Unsupported Network')
  }
}
