// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

interface IHushBookSaleSeller {
    function SELLER() external view returns (address);
}

/// @notice Public list of HushBook sales, so the app can show them. Only a sale's own seller can list it.
///         Listing proves nothing about the sale's code: the app checks each listed sale before showing it.
contract SaleDirectory {
    address[] private sales;
    mapping(address sale => bool isListed) public listed;

    event SaleListed(address indexed sale, address indexed seller, uint256 index);

    error NotSeller();
    error AlreadyListed();

    function list(address sale) external {
        if (listed[sale]) revert AlreadyListed();
        if (IHushBookSaleSeller(sale).SELLER() != msg.sender) revert NotSeller();
        listed[sale] = true;
        sales.push(sale);
        emit SaleListed(sale, msg.sender, sales.length - 1);
    }

    function count() external view returns (uint256) {
        return sales.length;
    }

    /// Most recent first: up to `n` sales, skipping the newest `offset`.
    function latest(uint256 offset, uint256 n) external view returns (address[] memory out) {
        uint256 total = sales.length;
        if (offset >= total) return new address[](0);
        uint256 avail = total - offset;
        if (n > avail) n = avail;
        out = new address[](n);
        for (uint256 i = 0; i < n; ++i) out[i] = sales[total - 1 - offset - i];
    }
}
