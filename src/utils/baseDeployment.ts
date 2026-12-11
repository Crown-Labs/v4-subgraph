// Written by scripts/base-deployment.mjs from a deployment manifest. Do not edit by hand.
// Deployment by 0x58e677449ac6713e36466084bc092709aedea099 at block 68940575.

export const BASE_BANK_ADDRESS = '0x7959ce16cc64a4214295f430a7241ee6c8e8f44c'
export const BASE_POSITION_MANAGER_ADDRESS = '0x649e9d247ab99c20de026068e50950847e41ddad'
export const BASE_MIGRATOR_ADDRESS = '0x4702402991b61178f70d8b85954cc8e5b7ca21ba'
// tWETH / tUSDC: the pool the native price is read from.
export const BASE_REFERENCE_POOL_ID = '0x21c3184639f5c145ad33eb5100afc91dd873b4a8f82832da5c0984f69de32eed'
export const BASE_STABLECOIN_IS_TOKEN0 = false

// [Tokenize vault, underlying] pairs.
export function baseTokenizes(): Array<string[]> {
  return [
    ['0xe6f5603550fb035c33d8f43399f14320f83ad7ff', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'],
    ['0xe016c2c1ff2c03d6b18a49003f903117c2788950', '0x4200000000000000000000000000000000000006'],
    ['0xa15722b55e3ae71e85e52c9c881888f8db3089eb', '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'],
  ]
}

// [vault, strategy account] pairs.
export function baseStrategyVaults(): Array<string[]> {
  return [
    ['0xb7b82bb0ce83a3cd68121a210375ef31dd1d5ae9', '0x9e7b5b9e8cd3f118e151d7133a066273f564d4db'],
    ['0x5afd7435308d4ce6ada0c9e16602c8ca9d29d4c9', '0x98e3057a9103d083ef4b2e13c26e5a0fc74e447f'],
    ['0x54255765387d1da6d36574a0dd259cb636c8a111', '0x837d052ba557f7d618d3999dd7ed696f7711727a'],
    ['0x93ea3bfe913d676622df81b72375f46001711c34', '0xbf03a2626d778a21524b49ab495da56fd9cf25ca'],
    ['0x22655775d5efaf2596dea0fbc67f46629c938562', '0xc60feba4e224cf7c8bbb8b6b2fcaeb001449b39e'],
    ['0x5086e25a07ed64f5e04ad46df92a8b334dca6489', '0xb6edc20af8b67c1a50c94b4c2abb448a893204f7'],
  ]
}
