// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, euint8, euint64, ebool, externalEuint8, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {HushBookConfig} from "./HushBookConfig.sol";

/// @notice Prototype: sealed-bid uniform-price batch auction. Each bid is an encrypted (price tick, quantity).
///         The demand curve is kept encrypted and updated incrementally at bid time, so closing the
///         batch is O(ticks) no matter how many bids came in. Only the clearing tick is ever decrypted.
contract SealedBatch is HushBookConfig {
    uint8 public immutable TICKS;
    uint64 public immutable SUPPLY;

    error Closed();
    error BadState();

    /// demand[t] = total quantity of bids whose price tick is >= t (non-increasing in t)
    euint64[] private demand;
    uint256 public bidCount;
    bool public closed;
    euint8 public clearingCountHandle;
    bool public settled;
    uint8 public clearingCount; // number of ticks where demand >= supply; clearing tick = count - 1

    constructor(uint8 ticks_, uint64 supply_) {
        TICKS = ticks_;
        SUPPLY = supply_;
        for (uint8 t = 0; t < ticks_; ++t) {
            euint64 z = FHE.asEuint64(0);
            FHE.allowThis(z);
            demand.push(z);
        }
    }

    function bid(externalEuint8 encTick, externalEuint64 encQty, bytes calldata proof) external {
        if (closed) revert Closed();
        euint8 tick = FHE.fromExternal(encTick, proof);
        euint64 qty = FHE.fromExternal(encQty, proof);
        euint64 zero = FHE.asEuint64(0);
        for (uint8 t = 0; t < TICKS; ++t) {
            ebool reaches = FHE.ge(tick, t);
            demand[t] = FHE.add(demand[t], FHE.select(reaches, qty, zero));
            FHE.allowThis(demand[t]);
        }
        ++bidCount;
    }

    function close() external {
        if (closed) revert Closed();
        closed = true;
        euint8 one = FHE.asEuint8(1);
        euint8 zero = FHE.asEuint8(0);
        euint8 count = zero;
        for (uint8 t = 0; t < TICKS; ++t) {
            count = FHE.add(count, FHE.select(FHE.ge(demand[t], SUPPLY), one, zero));
        }
        FHE.allowThis(count);
        FHE.makePubliclyDecryptable(count);
        clearingCountHandle = count;
    }

    function settle(uint8 clearCount, bytes calldata proof) external {
        if (!closed || settled) revert BadState();
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(clearingCountHandle);
        FHE.checkSignatures(handles, abi.encode(clearCount), proof);
        clearingCount = clearCount;
        settled = true;
    }
}
