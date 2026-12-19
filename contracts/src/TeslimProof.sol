// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

/// @title TESLİM — Live Block-Hash Proof-of-Delivery
/// @notice The buyer locks a native MON deposit and registers an ephemeral browser `sessionSigner`.
///  At the door, the buyer's screen shows a QR with a signature over the latest Monad block hash.
///  Anyone (the courier, or a relayer) submits it; the contract checks that the signed block is real,
///  recent (within `maxBlockWindow` blocks) and signed by the session key, then pays the courier.
///  A forwarded screenshot is too old by the time it is used and reverts with `ExpiredProof`.
contract TeslimProof {
    enum Status { None, Open, Confirmed, Cancelled }

    struct Delivery {
        address buyer;
        address courier;
        address sessionSigner;
        uint256 amount;
        uint64 createdBlock;
        uint32 maxBlockWindow;
        Status status;
    }

    uint256 public constant DEFAULT_MAX_BLOCK_WINDOW = 12; // ~3.7 s at ~305 ms blocks (measured)
    uint256 public constant MAX_BLOCK_WINDOW_LIMIT = 256; // EVM blockhash() horizon
    uint256 public constant CANCEL_DELAY_BLOCKS = 2000; // buyer refund only after ~10 min unconfirmed

    uint256 public nextDeliveryId = 1;
    mapping(uint256 => Delivery) private _deliveries;

    event DeliveryCreated(
        uint256 indexed deliveryId,
        address indexed buyer,
        address indexed courier,
        address sessionSigner,
        uint256 amount,
        uint256 maxBlockWindow
    );
    event DeliveryConfirmed(
        uint256 indexed deliveryId,
        address indexed courier,
        uint256 amount,
        uint256 signedBlock,
        uint256 confirmedBlock,
        uint256 blockDelta
    );
    event DeliveryCancelled(uint256 indexed deliveryId, address indexed buyer, uint256 amount);

    error InvalidParams();
    error NotOpen(uint256 deliveryId, Status status);
    error FutureBlock(uint256 blockNum, uint256 currentBlock);
    error ExpiredProof(uint256 blockDelta, uint256 maxWindow);
    error BlockHashMismatch(uint256 blockNum, bytes32 expected, bytes32 actual);
    error InvalidSignature(address recovered);
    error NotBuyer();
    error TooEarly(uint256 availableAtBlock);
    error TransferFailed();

    function createDelivery(address courier, address sessionSigner, uint256 maxBlockWindow)
        external
        payable
        returns (uint256 deliveryId)
    {
        if (courier == address(0) || sessionSigner == address(0) || msg.value == 0) revert InvalidParams();
        if (maxBlockWindow == 0) maxBlockWindow = DEFAULT_MAX_BLOCK_WINDOW;
        if (maxBlockWindow > MAX_BLOCK_WINDOW_LIMIT) revert InvalidParams();

        deliveryId = nextDeliveryId++;
        _deliveries[deliveryId] = Delivery({
            buyer: msg.sender,
            courier: courier,
            sessionSigner: sessionSigner,
            amount: msg.value,
            createdBlock: uint64(block.number),
            maxBlockWindow: uint32(maxBlockWindow),
            status: Status.Open
        });
        emit DeliveryCreated(deliveryId, msg.sender, courier, sessionSigner, msg.value, maxBlockWindow);
    }

    /// @notice Callable by anyone; funds always go to the delivery's registered courier.
    function confirmDelivery(uint256 deliveryId, uint256 blockNum, bytes32 blockHash, bytes calldata signature)
        external
    {
        Delivery storage d = _deliveries[deliveryId];
        if (d.status != Status.Open) revert NotOpen(deliveryId, d.status);

        if (blockNum >= block.number) revert FutureBlock(blockNum, block.number);
        uint256 delta = block.number - blockNum;
        if (delta > d.maxBlockWindow) revert ExpiredProof(delta, d.maxBlockWindow);

        bytes32 actual = blockhash(blockNum);
        if (actual != blockHash) revert BlockHashMismatch(blockNum, blockHash, actual);

        address recovered = _recover(proofDigest(deliveryId, blockNum, blockHash), signature);
        if (recovered != d.sessionSigner) revert InvalidSignature(recovered);

        d.status = Status.Confirmed;
        uint256 amount = d.amount;
        address courier = d.courier;
        (bool ok,) = courier.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit DeliveryConfirmed(deliveryId, courier, amount, blockNum, block.number, delta);
    }

    /// @notice Buyer refund if the delivery was never confirmed.
    function cancelDelivery(uint256 deliveryId) external {
        Delivery storage d = _deliveries[deliveryId];
        if (d.status != Status.Open) revert NotOpen(deliveryId, d.status);
        if (msg.sender != d.buyer) revert NotBuyer();
        uint256 availableAt = uint256(d.createdBlock) + CANCEL_DELAY_BLOCKS;
        if (block.number < availableAt) revert TooEarly(availableAt);

        d.status = Status.Cancelled;
        uint256 amount = d.amount;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit DeliveryCancelled(deliveryId, msg.sender, amount);
    }

    function getDelivery(uint256 deliveryId) external view returns (Delivery memory) {
        return _deliveries[deliveryId];
    }

    /// @notice EIP-191 hash the session key signs (viem: signMessage({ message: { raw: innerHash } })).
    function proofDigest(uint256 deliveryId, uint256 blockNum, bytes32 blockHash) public view returns (bytes32) {
        bytes32 inner = keccak256(abi.encodePacked(block.chainid, address(this), deliveryId, blockNum, blockHash));
        return keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", inner));
    }

    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (v < 27) v += 27;
        // reject malleable high-s signatures
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        return ecrecover(digest, v, r, s);
    }
}
