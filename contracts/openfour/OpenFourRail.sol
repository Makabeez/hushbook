// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {HushBookConfig} from "../HushBookConfig.sol";
import {HushBookSale} from "../HushBookSale.sol";
import {LaunchToken} from "../LaunchToken.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IOpenFourCoreMinimal, OpenFourArgs} from "./IOpenFour.sol";

/// @notice Subset of the ERC-7984 <-> ERC-20 wrapper (cUSDC) the rail needs.
interface IConfidentialWrapper is IERC7984 {
    function unwrap(address from, address to, euint64 amount) external returns (bytes32);
    function unwrapAmount(bytes32 unwrapRequestId) external view returns (euint64);
    function unwrapRequester(bytes32 unwrapRequestId) external view returns (address);
    function finalizeUnwrap(bytes32 unwrapRequestId, uint64 cleartext, bytes calldata proof) external;
    function underlying() external view returns (address);
    function rate() external view returns (uint256);
}

interface ISaleDirectory {
    function list(address sale) external;
}

/// @title Takes a HushBook sealed-bid sale to an OpenFour launch.
/// @notice The rail is the seller of one HushBook sale, so nobody can touch the proceeds. When the sale is done:
///         1. `collect` / `finalizeCollect` turn the encrypted proceeds into plain dollars. This is where the total
///            raised becomes public; individual bids stay sealed.
///         2. `launch` creates the token on OpenFour and buys the whole sale in the same transaction, so there is no
///            block in which anyone else could buy. OpenFour then migrates the raise to a PancakeSwap pool that
///            opens at the clearing price, with the liquidity burned by OpenFour's migrate module.
///         3. Winners swap their confidential LaunchTokens for the OpenFour token, 1 for 1, whenever they like and in
///            any split. Only the amounts they swap become public.
///         If the token is not launched within REFUND_DELAY after collection, anyone can open refunds and
///         LaunchTokens are swapped back for dollars at the clearing price instead.
contract OpenFourRail is HushBookConfig {
    using SafeERC20 for IERC20;

    uint256 private constant ONE = 1e18; // OpenFour tokens have 18 decimals, LaunchTokens have 0
    uint256 private constant BPS = 10_000;
    /// Below this the fee-adjusted price rounds by more than 0.1%
    uint64 public constant MIN_BASE_PRICE = 1000;
    uint256 public constant REFUND_DELAY = 14 days;

    IOpenFourCoreMinimal public immutable CORE;
    IConfidentialWrapper public immutable PAYMENT;
    IERC20 public immutable QUOTE;
    uint256 public immutable PRESET_ID;
    uint256 public immutable FEE_BPS; // OpenFour's total buy fee for the preset
    bytes32 public immutable SALE_CODE_HASH; // keccak256 of HushBookSale's creation code
    address public immutable CREATOR;

    HushBookSale public sale;
    LaunchToken public launchToken;
    bytes32 public unwrapId;
    euint64 private proceedsHandle;
    bool public collected;
    uint256 public collectedAt;
    uint256 public raised; // plain dollars, from the KMS-verified proceeds
    uint256 public sold; // whole tokens
    address public token; // the OpenFour token, once launched
    bool public refundsOpen;

    struct Swap {
        euint64 amount;
        address holder;
        bool done;
    }
    Swap[] public swaps;

    event SaleCreated(address indexed sale);
    event CollectRequested(bytes32 proceedsHandle);
    event Collected(uint256 raised, uint256 sold);
    event Launched(address indexed token, uint256 sold, uint256 raised, uint64 clearingPrice);
    event RefundsOpened();
    event SwapRequested(uint256 indexed id, address indexed holder, bytes32 amountHandle);
    event SwapFinalized(uint256 indexed id, address indexed holder, uint64 amount);

    error NotCreator();
    error WrongState();
    error BadConfig();
    error BadSaleCode();
    error ShortBuy();

    constructor(
        IOpenFourCoreMinimal core_,
        IConfidentialWrapper payment_,
        uint256 presetId_,
        uint256 feeBps_,
        bytes32 saleCodeHash_
    ) {
        if (feeBps_ > 1000) revert BadConfig();
        CORE = core_;
        PAYMENT = payment_;
        QUOTE = IERC20(payment_.underlying());
        PRESET_ID = presetId_;
        FEE_BPS = feeBps_;
        SALE_CODE_HASH = saleCodeHash_;
        CREATOR = msg.sender;
    }

    // ------------------------------------------------------------------ 0. the sale

    /// @notice Deploy the HushBook sale with this contract as its seller, and list it in the app's directory.
    /// @param saleCode HushBookSale's creation code; must match SALE_CODE_HASH.
    function createSale(
        bytes calldata saleCode,
        string calldata name,
        string calldata symbol,
        uint8 steps,
        uint64 supply,
        uint64 basePrice,
        uint64 stepSize,
        uint64 endTime,
        ISaleDirectory directory
    ) external returns (address saleAddress) {
        if (msg.sender != CREATOR) revert NotCreator();
        if (address(sale) != address(0)) revert WrongState();
        if (keccak256(saleCode) != SALE_CODE_HASH) revert BadSaleCode();
        if (basePrice < MIN_BASE_PRICE) revert BadConfig();

        bytes memory initCode = bytes.concat(
            saleCode,
            abi.encode(address(PAYMENT), name, symbol, steps, supply, basePrice, stepSize, endTime)
        );
        // solhint-disable-next-line no-inline-assembly
        assembly {
            saleAddress := create(0, add(initCode, 0x20), mload(initCode))
        }
        if (saleAddress == address(0)) revert BadConfig();
        sale = HushBookSale(saleAddress);
        launchToken = sale.TOKEN();
        if (address(directory) != address(0)) directory.list(saleAddress);
        emit SaleCreated(saleAddress);
    }

    // ------------------------------------------------------------------ 1. proceeds

    /// @notice Once every bid is allocated, anyone can pull the encrypted proceeds and ask to unwrap them.
    function collect() external {
        if (address(sale) == address(0) || unwrapId != bytes32(0)) revert WrongState();
        sale.withdrawProceeds(); // reverts until the sale is Done
        unwrapId = PAYMENT.unwrap(address(this), address(this), PAYMENT.confidentialBalanceOf(address(this)));
        proceedsHandle = PAYMENT.unwrapAmount(unwrapId);
        emit CollectRequested(FHE.toBytes32(proceedsHandle));
    }

    /// @notice Anyone can finish the unwrap with the KMS proof.
    function finalizeCollect(uint64 amount, bytes calldata proof) external {
        if (unwrapId == bytes32(0) || collected) revert WrongState();
        _checkDecryption(proceedsHandle, amount, proof);
        // the wrapper lets anyone finalize, so it may already be done
        if (PAYMENT.unwrapRequester(unwrapId) != address(0)) PAYMENT.finalizeUnwrap(unwrapId, amount, proof);
        collected = true;
        collectedAt = block.timestamp;
        // divide, never read balanceOf: a donation must not change how many tokens are created
        sold = amount / sale.clearingPrice();
        raised = uint256(amount) * PAYMENT.rate();
        emit Collected(raised, sold);
    }

    // ------------------------------------------------------------------ 2. launch

    /// @notice The exact OpenFour create arguments for this launch. Everything that matters comes from the sale;
    ///         the caller only picks the request id, the deadline and the metadata link.
    ///         OpenFour's signer signs keccak256(createArgs) with this contract as the caller.
    function createArgs(
        uint256 requestId,
        uint256 validTimestamp,
        uint256 createFee,
        string memory tokenUri
    ) public view returns (bytes memory) {
        if (!collected || sold == 0) revert WrongState();
        uint256 price = sale.clearingPrice() * PAYMENT.rate();
        // OpenFour adds its fee on top of the curve price, so buyers pay the clearing price fee included
        uint256 curvePrice = (price * BPS) / (BPS + FEE_BPS);
        uint256 saleAmount = sold * ONE;
        uint256 toPool = sold * curvePrice;
        // enough tokens next to the raise for the pool to open at the clearing price
        uint256 poolTokens = (toPool * ONE) / price;

        OpenFourArgs.CreateTokenArgs memory a;
        a.requestId = requestId;
        a.presetId = PRESET_ID;
        a.validTimestamp = validTimestamp;
        a.createFee = createFee;
        a.initParams.name = launchToken.name();
        a.initParams.symbol = launchToken.symbol();
        a.initParams.tokenUri = tokenUri;
        a.initParams.maxSupply = saleAmount + poolTokens;
        a.initParams.saleAmount = saleAmount;
        a.initParams.raiseAmount = toPool;
        a.initParams.quoteAsset = address(QUOTE);
        a.initParams.curveParams = abi.encode(OpenFourArgs.CurveParams(curvePrice, 0, false, 1, saleAmount));
        a.initParams.tradeParams = abi.encode(OpenFourArgs.TradeParams(saleAmount, 0, 0, 0, 0, address(0)));
        a.initParams.migrateParams = abi.encode(OpenFourArgs.MigrateParams(0, 7 days, poolTokens, 0));
        return abi.encode(a);
    }

    /// @notice Create the token on OpenFour and buy the whole sale, in one transaction. Anyone can call it with a
    ///         valid OpenFour signature.
    function launch(
        uint256 requestId,
        uint256 validTimestamp,
        string calldata tokenUri,
        bytes calldata signature
    ) external payable returns (address created) {
        if (token != address(0) || refundsOpen) revert WrongState();
        bytes memory args = createArgs(requestId, validTimestamp, msg.value, tokenUri);
        uint256 amount = sold * ONE;
        token = address(this); // blocks re-entry until the real address is known

        created = CORE.createToken{value: msg.value}(args, signature);
        QUOTE.forceApprove(address(CORE), raised);
        CORE.buy(created, amount, raised, 0, "");
        QUOTE.forceApprove(address(CORE), 0);
        if (IERC20(created).balanceOf(address(this)) < amount) revert ShortBuy();

        token = created;
        emit Launched(created, sold, raised, sale.clearingPrice());
    }

    /// @notice If there is still no launch REFUND_DELAY after collection, anyone can open refunds.
    function openRefunds() external {
        if (!collected || token != address(0) || refundsOpen) revert WrongState();
        if (block.timestamp < collectedAt + REFUND_DELAY) revert WrongState();
        refundsOpen = true;
        emit RefundsOpened();
    }

    // ------------------------------------------------------------------ 3. swap LaunchTokens

    /// @notice Hand in LaunchTokens. First make this contract an operator on the LaunchToken. The amount is
    ///         encrypted until it is decrypted for `finalizeSwap`; asking for more than you hold swaps nothing.
    function requestSwap(externalEuint64 encAmount, bytes calldata proof) external returns (uint256 id) {
        if (!_canSwap()) revert WrongState();
        euint64 amount = FHE.fromExternal(encAmount, proof);
        FHE.allowTransient(amount, address(launchToken));
        euint64 moved = launchToken.confidentialTransferFrom(msg.sender, address(this), amount);
        FHE.allowThis(moved);
        FHE.makePubliclyDecryptable(moved);
        id = swaps.length;
        swaps.push(Swap(moved, msg.sender, false));
        emit SwapRequested(id, msg.sender, FHE.toBytes32(moved));
    }

    /// @notice Anyone can deliver a swap with its KMS proof; the holder always receives the tokens (or the refund).
    function finalizeSwap(uint256 id, uint64 amount, bytes calldata proof) external {
        Swap storage s = swaps[id];
        if (s.done) revert WrongState();
        _checkDecryption(s.amount, amount, proof);
        s.done = true;
        emit SwapFinalized(id, s.holder, amount);
        if (refundsOpen) {
            QUOTE.safeTransfer(s.holder, uint256(amount) * sale.clearingPrice() * PAYMENT.rate());
        } else {
            IERC20(token).safeTransfer(s.holder, uint256(amount) * ONE);
        }
    }

    function swapCount() external view returns (uint256) {
        return swaps.length;
    }

    // ------------------------------------------------------------------ internal

    function _canSwap() private view returns (bool) {
        return refundsOpen || (token != address(0) && token != address(this));
    }

    function _checkDecryption(euint64 handle, uint64 amount, bytes calldata proof) private {
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(handle);
        FHE.checkSignatures(handles, abi.encode(amount), proof);
    }
}
