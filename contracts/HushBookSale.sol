// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, euint8, euint64, ebool, externalEuint8, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {HushBookConfig} from "./HushBookConfig.sol";
import {LaunchToken} from "./LaunchToken.sol";

/// @title HushBook sale: a sealed-bid, uniform-price token sale on Zama FHE.
/// @notice Each bid is an encrypted (price step, quantity), paid up front in a confidential dollar (ERC-7984).
///         The contract keeps an encrypted demand curve and, at close, finds the clearing price under encryption.
///         Only the clearing step is ever decrypted (with a KMS proof checked here). Winners get their tokens at
///         that one price, minted as confidential LaunchTokens, and are refunded the difference. At the clearing
///         step, supply is filled in bid order.
///
/// What stays private: every bid's price, quantity and deposit; every allocation and refund; the total sold
/// and the seller's proceeds. What is public: the number of bids, who bid, and the clearing price.
contract HushBookSale is HushBookConfig {
    // ---- configuration (public) ----
    IERC7984 public immutable PAYMENT; // confidential dollar, e.g. cUSDC
    LaunchToken public immutable TOKEN; // confidential token being sold, minted to winners
    address public immutable SELLER;
    uint8 public immutable STEPS; // number of price steps
    uint64 public immutable SUPPLY; // tokens for sale (whole tokens)
    uint64 public immutable BASE_PRICE; // price at step 0, in PAYMENT base units per token
    uint64 public immutable STEP_SIZE; // price increase per step
    uint64 public immutable END_TIME; // bids accepted until this timestamp
    /// bids processed per allocate() call at most; ~2.5M HCU each keeps a call well under the 20M HCU limit
    uint256 public constant MAX_ALLOCATE_BATCH = 5;

    // ---- state ----
    struct Bid {
        address bidder;
        euint8 step;
        euint64 qty; // 0 if the deposit failed
        euint64 paid; // deposit actually received
        euint64 allocation; // tokens won (set by allocate)
        euint64 refund; // paid - allocation * clearing price (set by allocate)
    }

    enum Phase {
        Bidding,
        Closing, // clearing count requested, waiting for the public decryption proof
        Allocating,
        Done
    }

    Phase public phase;
    Bid[] private bids;
    mapping(address bidder => uint256[] indexes) private bidsByBidder;

    /// demand[s] = total quantity bid at step s or higher (non-increasing in s)
    euint64[] private demand;
    euint8 public clearingCountHandle; // number of steps whose demand >= SUPPLY
    uint8 public clearingStep;
    uint64 public clearingPrice;
    euint64 private remaining; // supply still available to bids exactly at the clearing step
    euint64 private proceeds; // seller's take, encrypted; seller can decrypt
    uint256 public allocatedCount;

    event BidPlaced(address indexed bidder, uint256 indexed index);
    event SaleClosed(bytes32 clearingCountHandle);
    event SaleCleared(uint8 step, uint64 price);
    event Allocated(uint256 indexed index, address indexed bidder);
    event ProceedsWithdrawn(address indexed seller);

    error WrongPhase();
    error BiddingOpen();
    error BiddingEnded();
    error BadConfig();
    error NotSeller();

    constructor(
        IERC7984 payment_,
        string memory tokenName,
        string memory tokenSymbol,
        uint8 steps_,
        uint64 supply_,
        uint64 basePrice_,
        uint64 stepSize_,
        uint64 endTime_
    ) {
        if (steps_ == 0 || steps_ > 32 || supply_ == 0 || endTime_ <= block.timestamp) revert BadConfig();
        // the largest possible deposit, SUPPLY tokens at the top price, must fit in 64 bits
        uint256 top = uint256(basePrice_) + uint256(stepSize_) * (steps_ - 1);
        if (uint256(supply_) * top > type(uint64).max) revert BadConfig();

        PAYMENT = payment_;
        TOKEN = new LaunchToken(tokenName, tokenSymbol, address(this));
        SELLER = msg.sender;
        STEPS = steps_;
        SUPPLY = supply_;
        BASE_PRICE = basePrice_;
        STEP_SIZE = stepSize_;
        END_TIME = endTime_;

        for (uint8 s = 0; s < steps_; ++s) {
            euint64 z = FHE.asEuint64(0);
            FHE.allowThis(z);
            demand.push(z);
        }
        proceeds = FHE.asEuint64(0);
        FHE.allowThis(proceeds);
    }

    // ------------------------------------------------------------------ bidding

    /// @notice Place a sealed bid. Before calling, make this contract an operator on PAYMENT
    ///         (`setOperator(sale, until)`). The deposit is quantity x price at the chosen step.
    ///         If the deposit cannot be paid, the bid counts as zero.
    function bid(externalEuint8 encStep, externalEuint64 encQty, bytes calldata proof) external returns (uint256) {
        if (phase != Phase.Bidding) revert WrongPhase();
        if (block.timestamp >= END_TIME) revert BiddingEnded();

        // clamp so a malformed input cannot point outside the price grid or overflow the deposit
        euint8 step = FHE.min(FHE.fromExternal(encStep, proof), STEPS - 1);
        euint64 qty = FHE.min(FHE.fromExternal(encQty, proof), SUPPLY);

        euint64 price = FHE.add(FHE.mul(FHE.asEuint64(step), STEP_SIZE), BASE_PRICE);
        euint64 deposit = FHE.mul(qty, price);

        FHE.allowTransient(deposit, address(PAYMENT));
        euint64 paid = PAYMENT.confidentialTransferFrom(msg.sender, address(this), deposit);
        // all-or-nothing transfer: paid is either the full deposit or 0
        euint64 zero = FHE.asEuint64(0);
        qty = FHE.select(FHE.eq(paid, deposit), qty, zero);

        for (uint8 s = 0; s < STEPS; ++s) {
            demand[s] = FHE.add(demand[s], FHE.select(FHE.ge(step, s), qty, zero));
            FHE.allowThis(demand[s]);
        }

        uint256 index = bids.length;
        bids.push(Bid({bidder: msg.sender, step: step, qty: qty, paid: paid, allocation: zero, refund: zero}));
        bidsByBidder[msg.sender].push(index);

        FHE.allowThis(step);
        FHE.allowThis(qty);
        FHE.allowThis(paid);
        FHE.allowThis(zero);
        FHE.allow(step, msg.sender);
        FHE.allow(qty, msg.sender);
        FHE.allow(paid, msg.sender);

        emit BidPlaced(msg.sender, index);
        return index;
    }

    // ------------------------------------------------------------------ clearing

    /// @notice Anyone can close the sale once bidding has ended. Computes, under encryption, how many
    ///         price steps have demand >= supply, and marks that one number for public decryption.
    function close() external {
        if (phase != Phase.Bidding) revert WrongPhase();
        if (block.timestamp < END_TIME) revert BiddingOpen();
        phase = Phase.Closing;

        euint8 one = FHE.asEuint8(1);
        euint8 zero = FHE.asEuint8(0);
        euint8 count = zero;
        for (uint8 s = 0; s < STEPS; ++s) {
            count = FHE.add(count, FHE.select(FHE.ge(demand[s], SUPPLY), one, zero));
        }
        FHE.allowThis(count);
        FHE.makePubliclyDecryptable(count);
        clearingCountHandle = count;
        emit SaleClosed(FHE.toBytes32(count));
    }

    /// @notice Anyone can submit the decrypted clearing count with its KMS proof.
    ///         The clearing step is the highest step whose demand covers supply; if no step does
    ///         (undersubscribed), the sale clears at step 0 and every bid is filled in full.
    function settle(uint8 count, bytes calldata decryptionProof) external {
        if (phase != Phase.Closing) revert WrongPhase();
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(clearingCountHandle);
        FHE.checkSignatures(handles, abi.encode(count), decryptionProof);

        uint8 step = count == 0 ? 0 : count - 1;
        clearingStep = step;
        clearingPrice = priceAt(step);

        // supply left for bids exactly at the clearing step = SUPPLY - demand strictly above it
        remaining = step + 1 < STEPS ? FHE.sub(FHE.asEuint64(SUPPLY), demand[step + 1]) : FHE.asEuint64(SUPPLY);
        FHE.allowThis(remaining);

        phase = Phase.Allocating;
        emit SaleCleared(step, clearingPrice);
    }

    /// @notice Anyone can process the next `maxBids` bids in bid order: mint each winner's tokens at the
    ///         clearing price and refund the rest of their deposit. Call until `phase` is Done.
    function allocate(uint256 maxBids) external {
        if (phase != Phase.Allocating) revert WrongPhase();
        if (maxBids > MAX_ALLOCATE_BATCH) maxBids = MAX_ALLOCATE_BATCH;
        uint256 i = allocatedCount;
        uint256 end = i + maxBids;
        if (end > bids.length) end = bids.length;

        euint64 zero = FHE.asEuint64(0);
        euint64 rem = remaining;
        euint64 take = proceeds;
        for (; i < end; ++i) {
            Bid storage b = bids[i];
            ebool above = FHE.gt(b.step, clearingStep);
            ebool atClearing = FHE.eq(b.step, clearingStep);
            euint64 marginal = FHE.select(atClearing, FHE.min(b.qty, rem), zero);
            rem = FHE.sub(rem, marginal);

            euint64 allocation = FHE.select(above, b.qty, marginal);
            euint64 cost = FHE.mul(allocation, clearingPrice);
            // the bid price is >= the clearing price for any filled bid, so paid >= cost
            euint64 refund = FHE.sub(b.paid, cost);
            take = FHE.add(take, cost);

            FHE.allowTransient(allocation, address(TOKEN));
            TOKEN.mint(b.bidder, allocation);
            FHE.allowTransient(refund, address(PAYMENT));
            PAYMENT.confidentialTransfer(b.bidder, refund);

            b.allocation = allocation;
            b.refund = refund;
            FHE.allowThis(allocation);
            FHE.allowThis(refund);
            FHE.allow(allocation, b.bidder);
            FHE.allow(refund, b.bidder);
            emit Allocated(i, b.bidder);
        }
        allocatedCount = end;

        remaining = rem;
        proceeds = take;
        FHE.allowThis(rem);
        FHE.allowThis(take);
        FHE.allow(take, SELLER);

        if (end == bids.length) phase = Phase.Done;
    }

    /// @notice Seller collects the proceeds (encrypted) once every bid is allocated.
    function withdrawProceeds() external {
        if (msg.sender != SELLER) revert NotSeller();
        if (phase != Phase.Done) revert WrongPhase();
        euint64 amount = proceeds;
        proceeds = FHE.asEuint64(0);
        FHE.allowThis(proceeds);
        FHE.allowTransient(amount, address(PAYMENT));
        PAYMENT.confidentialTransfer(SELLER, amount);
        emit ProceedsWithdrawn(SELLER);
    }

    // ------------------------------------------------------------------ views

    function priceAt(uint8 step) public view returns (uint64) {
        return BASE_PRICE + STEP_SIZE * step;
    }

    function bidCount() external view returns (uint256) {
        return bids.length;
    }

    function bidsOf(address bidder) external view returns (uint256[] memory) {
        return bidsByBidder[bidder];
    }

    /// Encrypted handles of one bid. Only the bidder (and this contract) can decrypt them.
    function bidHandles(
        uint256 index
    )
        external
        view
        returns (address bidder, euint8 step, euint64 qty, euint64 paid, euint64 allocation, euint64 refund)
    {
        Bid storage b = bids[index];
        return (b.bidder, b.step, b.qty, b.paid, b.allocation, b.refund);
    }

    /// Encrypted proceeds handle. Only the seller can decrypt it.
    function proceedsHandle() external view returns (euint64) {
        return proceeds;
    }
}
