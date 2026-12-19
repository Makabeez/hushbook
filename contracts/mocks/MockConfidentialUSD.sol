// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {HushBookConfig} from "../HushBookConfig.sol";

/// @notice Test-only confidential dollar (6 decimals) with an open faucet. Never deploy to mainnet.
contract MockConfidentialUSD is ERC7984, HushBookConfig {
    constructor() ERC7984("Mock Confidential USD", "mcUSD", "") {}

    function mint(address to, uint64 amount) external {
        _mint(to, FHE.asEuint64(amount));
    }
}
