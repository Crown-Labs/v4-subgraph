// Written by scripts/base-deployment.mjs from a deployment manifest. Do not edit by hand.
// Deployment by 0xcccc55668b6e7398a7697fabfe7ec76f7fa2e075 at block 71351054.

export const BASE_BANK_ADDRESS = '0xd74e9c7d8299a54173db52e9e5d976050196a625'
export const BASE_POSITION_MANAGER_ADDRESS = '0xed7be201640f0a06defe6f13e6da1905137cc9e1'
export const BASE_MIGRATOR_ADDRESS = '0x0a1bf5c1f4e9dc5e4523d0994fcd68b7516695ac'
// tWETH / tUSDC: the pool the native price is read from.
export const BASE_REFERENCE_POOL_ID = '0x7ffb0655c98c80022806fc1bc9196b9200b71c86642d5870c11d2335890ed145'
export const BASE_STABLECOIN_IS_TOKEN0 = true

// [Tokenize vault, underlying] pairs.
export function baseTokenizes(): Array<string[]> {
  return [
    ['0x5fb49e37681c626e99f4f9c29ec199b39304b2d1', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'],
    ['0xbd8083b8b69a88c5758d66f0bf120b3d204b70f6', '0x4200000000000000000000000000000000000006'],
    ['0x85d7ba35f2c1b7be182294193c65152bd366964f', '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'],
  ]
}

// The deployment's collateral pools. A pool of a token that has no Tokenize vault is indexed through this list.
export function basePoolIds(): string[] {
  return [
    '0x7ffb0655c98c80022806fc1bc9196b9200b71c86642d5870c11d2335890ed145',
    '0xffa71993776f102004a9d1321923fab6319c1f774082439864137bab9f637939',
    '0xccfa5b4d19fa9050e6fa9cf0f02a27c6785772285628fe955566f87c41ada9f6',
  ]
}

// [vault, strategy account] pairs.
export function baseStrategyVaults(): Array<string[]> {
  return [
    ['0x315b8ed35a92d9d6ca010060d9c5e817af5cfef7', '0x3f57c2010fc3201b155b7e3384b7f2182e6168e6'],
    ['0xfd453431ef76c034566882c2ee84ebaa66db9fa0', '0xf135e181f102a1a06fbd7f4d9c14897c9bc17a30'],
    ['0x9e1aa09be81c144608410260ea06ea72799b2af3', '0x78271d9f2699a2c181539c33f914e49c5f292ba4'],
    ['0x83ddfc052b08799c21621e5a4e4189b3a5453852', '0xde25451d51f07d3b806d87601dc3e8fc6f52fdb1'],
    ['0xbb893b5d05bb26dd34e27e59f3d6c1ffc5a8d133', '0x14d4b0c74baab232376cc1389e01d8c0661663f8'],
    ['0x33d9c9bb0ae2813565dae977b67acdcdb89401e5', '0xe026ce4e19ac83ef2abaa67f6e5f2901a9d180bb'],
    ['0x8a227466891feec628d6a9168806377464683656', '0x901d57892ff0ad0643138686afda1920f611abd1'],
  ]
}
