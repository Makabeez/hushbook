// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

/// @title OpenSale
/// @notice What HushBook protects against: a sale that stores bids the usual way, in plain sight. Used only by the
///         app's "Be the bot" comparison. It takes no money and sells nothing.
contract OpenSale {
    struct Bid {
        address bidder;
        uint64 price;
        uint64 quantity;
    }

    Bid[] public bids;

    event BidPlaced(uint256 indexed index, address indexed bidder, uint64 price, uint64 quantity);

    function bid(uint64 price, uint64 quantity) external {
        emit BidPlaced(bids.length, msg.sender, price, quantity);
        bids.push(Bid(msg.sender, price, quantity));
    }

    function bidCount() external view returns (uint256) {
        return bids.length;
    }
}
