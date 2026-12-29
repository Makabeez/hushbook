// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

interface IMintableUSD {
    function mint(address to, uint256 amount) external;
    function approve(address spender, uint256 amount) external returns (bool);
}

interface IWrapper {
    function wrap(address to, uint256 amount) external returns (bytes32);
}

/// @title QuickStart
/// @notice Testnet helper for "Try it with no wallet": in one transaction, gives an address test cUSDC and forwards the
///         tBNB sent along for gas. It holds nothing and has no owner. Works only with an open-mint mock dollar.
contract QuickStart {
    uint64 public constant AMOUNT = 10_000_000_000; // 10,000 cUSDC

    IMintableUSD public immutable USD;
    IWrapper public immutable WRAPPER;

    error GasNotForwarded();

    constructor(IMintableUSD usd, IWrapper wrapper) {
        USD = usd;
        WRAPPER = wrapper;
        usd.approve(address(wrapper), type(uint256).max);
    }

    function start(address payable to) external payable {
        USD.mint(address(this), AMOUNT);
        WRAPPER.wrap(to, AMOUNT);
        (bool ok, ) = to.call{value: msg.value}("");
        if (!ok) revert GasNotForwarded();
    }
}
