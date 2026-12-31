# Security Specification — No te Enojes 3D (Paid Multi-Round Rooms, Access Passes & Device Trial Guard)

## 1. Data Invariants & Master Source of Truth
1. **Access-Code Rooms & Creator Passes (Zero PII)**: `/rooms`, `/voice`, `/signals`, `/accessPasses`, and `/deviceTrials` store zero PII (no emails, card numbers, phone numbers, or addresses). Stripe handles all payment card data on Stripe Checkout.
2. **No Enumeration**: `allow list` is strictly `false` on `/rooms`, `/accessPasses`, and `/deviceTrials`. Lookups require exact 5-char room codes, 13-char creator access codes (`NTE-XXXX-XXXX`, >1.09 trillion combinations), or 64-char SHA-256 device hashes.
3. **Immutable Room Round Allowance**: `roomTier` (`free|pack3|pack6|pack15`) and `totalRounds` (`1|3|6|15`) are set on room creation and strictly immutable thereafter. `currentRound` can only increment by `+1` up to `totalRounds` via `isHostNextRoundAction()`.
4. **Terminal State Locking**: Once a room completes its final round (`status == 'finished'`), all subsequent updates are unconditionally denied.
5. **Immutable Device Trial Lock**: `/deviceTrials/{deviceHash}` documents are create-only (`used == true`, `createdAt == request.time`). `allow update` and `allow delete` are permanently `false` so no client can clear or reset a device's free trial record.
6. **Cross-Device Host Reclaim Guard**: `isCreatorReclaimHostAction()` permits migrating `hostUid` onto a new browser's seat ID only when `existing().accessCode` is present (`>= 13` chars) and unchanged (`incoming().accessCode == existing().accessCode`).
7. **Subcollection Master Gate**: `/rooms/{roomCode}/voice/{memberUid}` and `/rooms/{roomCode}/signals/{signalId}` require parent room existence and seated membership (`memberUids`) for creates/updates.
8. **Mid-Game Player Rejoin Guard**: Players returning with the 5-char room code during `status == 'playing'` may add exactly `+1` UID to `memberUids` (never exceeding `players.size()` or removing existing members) while strictly preserving `hostUid`, `currentRound`, `turnPhase`, `currentPlayerIndex`, `diceValue`, `diceRollSeq`, `turnCount`, and `players.size()` / `marbles.size()`, with `affectedKeys().hasOnly(...)` allowlisting only seat-reclaim fields.

## 2. Adversarial Invariants (Must Return PERMISSION_DENIED)
1. **Collection Enumeration**: `list /rooms`, `list /accessPasses`, or `list /deviceTrials` strictly denied.
2. **Invalid Path ID Poisoning**: `create` or `get` with malformed roomCode, accessCode, or deviceHash rejected.
3. **Shadow Field Injection**: Extra ghost keys on `/rooms`, `/accessPasses`, or `/deviceTrials` rejected by strict `hasOnly`.
4. **Round Allowance Escalation**: Updating `totalRounds` (e.g., changing a 1-round free room to 15 rounds) or `roomTier` on `/rooms/{roomCode}` rejected.
5. **Terminal State Tampering**: Updating `/rooms/{roomCode}` after `existing().status == 'finished'` rejected (including mid-game rejoin attempts).
6. **Round Skipping / Regression**: Setting `currentRound` beyond `totalRounds` or skipping rounds (`incoming().currentRound != existing().currentRound + 1`) rejected.
7. **Device Trial Reset / Deletion**: `update` or `delete` on `/deviceTrials/{deviceHash}` unconditionally rejected.
8. **Invalid Device Trial Payload**: Creating `/deviceTrials/{hash}` with `used: false` or non-SHA256 hash rejected.
9. **Access Pass Deletion**: `delete /accessPasses/{accessCode}` unconditionally rejected.
10. **Credit Overflow / Negative Credits**: Creating or updating `/accessPasses/{accessCode}` with negative credits, `free > 1`, or `pack* > 200` rejected.
11. **Client-Spoofed Timestamps**: Any `create` or `update` where `createdAt`/`updatedAt != request.time` rejected.
12. **Orphaned / Non-Seated Voice & Signal Writes**: Writing `/voice` or `/signals` for a non-existent room or non-seated UID rejected.
13. **Mid-Game Rejoin Tampering / Overflow**: Rejoining a `playing` room while altering `hostUid`, `diceValue`, `turnCount`, `currentPlayerIndex`, or exceeding `players.size()` rejected.
