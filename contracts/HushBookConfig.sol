// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {CoprocessorConfig} from "@fhevm/solidity/lib/Impl.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @notice Points FHE operations at the Zama Protocol contracts for the chain we are deployed on.
/// @dev BNB Smart Chain testnet (chainId 97) addresses are Zama's published ones
///      (docs.zama.org > Solidity guides > chains and RPC), and match `ZamaBscConfig` in
///      Zama solidity library 0.14.x. We stay on 0.11.x because Zama's Hardhat mock (plugin 0.4.2)
///      only supports that line; every other chain uses Zama's own Ethereum config.
abstract contract HushBookConfig {
    constructor() {
        if (block.chainid == 97) {
            FHE.setCoprocessor(
                CoprocessorConfig({
                    ACLAddress: 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36,
                    CoprocessorAddress: 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08,
                    KMSVerifierAddress: 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB
                })
            );
        } else {
            FHE.setCoprocessor(ZamaConfig.getEthereumCoprocessorConfig());
        }
    }
}
