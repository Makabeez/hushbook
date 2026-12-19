// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {HushBookConfig} from "./HushBookConfig.sol";

/// @notice Confidential token sold by a HushBook sale. Balances are encrypted (ERC-7984).
///         Only the sale contract that created it can mint, and it mints exactly what each winner was allocated,
///         so the amount sold is never written in plain text.
contract LaunchToken is ERC7984, HushBookConfig {
    address public immutable MINTER;

    error NotMinter();

    constructor(string memory name_, string memory symbol_, address minter_) ERC7984(name_, symbol_, "") {
        MINTER = minter_;
    }

    /// Whole tokens: one unit of `qty` in a bid is one token.
    function decimals() public pure override returns (uint8) {
        return 0;
    }

    function mint(address to, euint64 amount) external returns (euint64) {
        if (msg.sender != MINTER) revert NotMinter();
        return _mint(to, amount);
    }
}
