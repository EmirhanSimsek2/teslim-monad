// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

/// @notice Technical spike for TESLİM: checks inside a REAL transaction that
///  (1) blockhash(b) on Monad equals the hash the RPC reported for block b, and
///  (2) an off-chain session-key signature over keccak256(id, b, h) recovers on-chain,
///  and records the block delta between the signed block and the execution block.
contract BlockhashSpike {
    event Checked(uint256 indexed id, uint256 signedBlock, uint256 execBlock, uint256 delta, address signer);

    error HashMismatch(uint256 b, bytes32 expected, bytes32 actual, uint256 execBlock);
    error BadSignature(address recovered, address expected);

    function check(uint256 id, uint256 b, bytes32 h, address signer, bytes calldata sig)
        external
        returns (uint256 delta)
    {
        bytes32 actual = blockhash(b);
        if (actual != h) revert HashMismatch(b, h, actual, block.number);

        bytes32 digest = keccak256(abi.encodePacked(id, b, h));
        bytes32 ethHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        address rec = _recover(ethHash, sig);
        if (rec != signer) revert BadSignature(rec, signer);

        delta = block.number - b;
        emit Checked(id, b, block.number, delta, signer);
    }

    /// @notice What the EVM sees for blockhash(b) right now (used via eth_call).
    function peek(uint256 b) external view returns (bytes32 h, uint256 nowBlock) {
        return (blockhash(b), block.number);
    }

    function _recover(bytes32 h, bytes calldata sig) internal pure returns (address) {
        require(sig.length == 65, "sig len");
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (v < 27) v += 27;
        return ecrecover(h, v, r, s);
    }
}
