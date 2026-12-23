// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The part of OpenFour's public interface the rail uses. Struct layouts are taken from OpenFour's docs
///         (github.com/four-meme-community/openfour-docs, MIT) and must match them field for field.
library OpenFourArgs {
    struct TokenInitParams {
        string name;
        string symbol;
        string tokenUri;
        uint256 maxSupply;
        uint256 saleAmount;
        uint256 raiseAmount;
        address quoteAsset;
        bytes32 tokenSalt;
        bytes tokenParams;
        bytes vaultParams;
        bytes curveParams;
        bytes tradeParams;
        bytes migrateParams;
        bytes customDataParams;
    }

    struct CreateTokenArgs {
        uint256 requestId;
        uint256 presetId;
        uint256 validTimestamp;
        uint256 createFee;
        uint256 presaleQuote;
        bool antiSniperEnabled;
        address partner;
        TokenInitParams initParams;
    }

    /// FairLaunchCurveModule
    struct CurveParams {
        uint256 fixedPrice;
        uint16 sellPenaltyBps;
        bool enableSell;
        uint256 minPurchase;
        uint256 maxPurchase;
    }

    /// FairLaunchTradeModule
    struct TradeParams {
        uint256 maxBuyAmount;
        uint256 maxPerAddress;
        uint256 maxSellAmount;
        uint16 buyFeeBps;
        uint16 sellFeeBps;
        address feeRecipient;
    }

    /// FairLaunchMigrateModule
    struct MigrateParams {
        uint256 softCap;
        uint256 duration;
        uint256 tokenLiquidityAmount;
        uint256 maxQuoteToUse;
    }
}

interface IOpenFourCoreMinimal {
    function createToken(bytes memory createArgs, bytes memory signature) external payable returns (address token);

    function buy(
        address token,
        uint256 amount,
        uint256 maxPayAmount,
        uint256 options,
        bytes calldata proof
    ) external payable;
}
