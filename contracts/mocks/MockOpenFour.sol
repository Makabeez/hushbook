// SPDX-License-Identifier: BSD-3-Clause-Clear
// Test-only mocks: gas and style rules do not matter here.
// solhint-disable one-contract-per-file, max-line-length, gas-calldata-parameters, gas-custom-errors
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {HushBookConfig} from "../HushBookConfig.sol";
import {IOpenFourCoreMinimal, OpenFourArgs} from "../openfour/IOpenFour.sol";

/// Test-only dollar, 6 decimals, open mint.
contract MockUSD is ERC20 {
    constructor() ERC20("Mock USD", "mUSD") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Test-only cUSDC: the same OpenZeppelin wrapper interface as Zama's cUSDC mock on BSC testnet.
contract MockWrappedUSD is ERC7984ERC20Wrapper, HushBookConfig {
    constructor(IERC20 usd) ERC7984("Mock cUSD", "mcUSD", "") ERC7984ERC20Wrapper(usd) {}
}

contract MockLaunched is ERC20 {
    constructor(string memory n, string memory s, uint256 supply) ERC20(n, s) {
        _mint(msg.sender, supply);
    }
}

/// @notice Test-only stand-in for OpenFour Core: checks the creation signature, the raise and the fixed price, and
///         charges a fee on top. The real Core is exercised on BSC testnet (docs/openfour.md), not here.
contract MockOpenFourCore is IOpenFourCoreMinimal {
    address public immutable SIGNER;
    uint256 public feeBps;
    uint256 public shortBy; // to simulate a partial fill
    OpenFourArgs.CreateTokenArgs private last;
    mapping(address token => uint256 price) public priceOf;

    constructor(address signer, uint256 feeBps_) {
        SIGNER = signer;
        feeBps = feeBps_;
    }

    function set(uint256 feeBps_, uint256 shortBy_) external {
        feeBps = feeBps_;
        shortBy = shortBy_;
    }

    function lastArgs() external view returns (OpenFourArgs.CreateTokenArgs memory) {
        return last;
    }

    function createToken(bytes memory args, bytes memory signature) external payable returns (address token) {
        bytes32 digest = keccak256(abi.encodePacked("createOpenFourToken", block.chainid, msg.sender, keccak256(args)));
        require(ECDSA.recover(MessageHashUtils.toEthSignedMessageHash(digest), signature) == SIGNER, "bad signature");
        OpenFourArgs.CreateTokenArgs memory a = abi.decode(args, (OpenFourArgs.CreateTokenArgs));
        require(a.validTimestamp >= block.timestamp && a.createFee == msg.value, "bad args");
        OpenFourArgs.CurveParams memory c = abi.decode(a.initParams.curveParams, (OpenFourArgs.CurveParams));
        require(a.initParams.raiseAmount == (a.initParams.saleAmount * c.fixedPrice) / 1e18, "raise mismatch");
        last = a;
        token = address(new MockLaunched(a.initParams.name, a.initParams.symbol, a.initParams.maxSupply));
        priceOf[token] = c.fixedPrice;
    }

    function buy(address token, uint256 amount, uint256 maxPay, uint256, bytes calldata) external payable {
        uint256 quote = (amount * priceOf[token]) / 1e18;
        uint256 pay = quote + (quote * feeBps) / 10_000;
        require(pay <= maxPay, "slippage");
        IERC20(last.initParams.quoteAsset).transferFrom(msg.sender, address(this), pay);
        IERC20(token).transfer(msg.sender, amount - shortBy);
    }
}
