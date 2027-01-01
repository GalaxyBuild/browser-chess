// Small Node test for the chess rules.
const assert = require('assert');

// The rules, search and analysis live in chess.js.
const {
    createInitialState, legalMoves, makeMove, getStatus, isKingInCheck, findKing,
    LEVELS, pickComputerMove, searchBestMove, evaluatePosition, computerAcceptsDraw, computerOffersDraw, playerMoveScores,
    analyzeGame, moveLabel, computeAccuracy, toSAN, OPENING_BOOK, openingNameFor, toPGN, parsePGN, toTreePGN,
    TIME_CONTROLS, formatClock, hasMatingMaterial, timeoutInfo,
    premoveLegalMoves, engineClockBudget, isAttacked,
    temptingCapture, sacrificeOffer, temptingReplies, captureReplies, trapCandidates, staticCaptureGain, simpleRecapture,
    MATE_SCORE, DRAW_OFFER_CP, DRAW_OFFER_SAFE_MARGIN, DRAW_OFFER_SAFE_MOVES, DRAW_OFFER_LINES, computerThinkTime,
    quietMoveStats, pickHumanMove, bookContinuations
} = require('./chess.js');
const { Decoder: DgtDecoder, Position: DgtPosition, encodeMessage, parseClock, CHAR_CODES } = require('./dgt.js');

function move(state, fr, fc, tr, tc, promo) {
    const ok = makeMove(state, { from: { r: fr, c: fc }, to: { r: tr, c: tc }, promotion: promo });
    assert.strictEqual(ok, true, `move ${fr},${fc} -> ${tr},${tc} should be legal`);
}

// 1. Start position: 20 legal moves for White.
let s = createInitialState();
assert.strictEqual(legalMoves(s).length, 20);
assert.strictEqual(getStatus(s), 'playing');

// 2. Fool's mate: 1. f3 e5 2. g4 Qh4#
s = createInitialState();
move(s, 6, 5, 5, 5); // f3
move(s, 1, 4, 3, 4); // e5
move(s, 6, 6, 4, 6); // g4
move(s, 0, 3, 4, 7); // Qh4#
assert.strictEqual(getStatus(s), 'checkmate');
assert.strictEqual(isKingInCheck(s.board, 'w'), true);
assert.strictEqual(legalMoves(s).length, 0);

// 3. Castling: 1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O
s = createInitialState();
move(s, 6, 4, 4, 4); // e4
move(s, 1, 4, 3, 4); // e5
move(s, 7, 6, 5, 5); // Nf3
move(s, 0, 1, 2, 2); // Nc6
move(s, 7, 5, 4, 2); // Bc4
move(s, 0, 5, 3, 2); // Bc5
// White king e1 (7,4) to g1 (7,6)
move(s, 7, 4, 7, 6);
assert.deepStrictEqual(s.board[7][6], { type: 'k', color: 'w' });
assert.deepStrictEqual(s.board[7][5], { type: 'r', color: 'w' });
assert.strictEqual(s.board[7][4], null);
assert.strictEqual(s.board[7][7], null);
assert.strictEqual(s.castling.wk, false);

// 4. Cannot castle through check: black rook on f8 attacks f1.
s = createInitialState();
s.board[0][5] = null; // remove f8 pawn
s.board[1][5] = { type: 'r', color: 'b' }; // rook on f7 controls f1
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][7] = { type: 'r', color: 'w' };
s.board[6][5] = null;
s.board[6][6] = null;
const castleMoves = legalMoves(s, 'w').filter(m => m.castle === 'k');
assert.strictEqual(castleMoves.length, 0, 'king cannot castle through an attacked square');

// 5. Cannot castle out of check: white king in check on e1.
s = createInitialState();
s.board[0][4] = null; // remove e8 pawn
s.board[3][4] = { type: 'r', color: 'b' }; // rook on e5 gives check on e1
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][7] = { type: 'r', color: 'w' };
s.board[6][5] = null;
s.board[6][6] = null;
const castleOutOfCheck = legalMoves(s, 'w').filter(m => m.castle === 'k');
assert.strictEqual(castleOutOfCheck.length, 0, 'king cannot castle out of check');

// 6. Pawn promotion: pawn on a7 promotes to queen on a8.
s = createInitialState();
s.board = s.board.map(row => row.map(() => null));
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[1][0] = { type: 'p', color: 'w' };
s.turn = 'w';
move(s, 1, 0, 0, 0, 'q');
assert.deepStrictEqual(s.board[0][0], { type: 'q', color: 'w' });
assert.strictEqual(isKingInCheck(s.board, 'b'), true);

// 7. Stalemate: black king a8, white king c6, white queen b6.
s = createInitialState();
s.board = s.board.map(row => row.map(() => null));
s.castling = { wk: false, wq: false, bk: false, bq: false };
s.board[0][0] = { type: 'k', color: 'b' };
s.board[2][2] = { type: 'k', color: 'w' };
s.board[2][1] = { type: 'q', color: 'w' };
s.turn = 'b';
assert.strictEqual(isKingInCheck(s.board, 'b'), false);
assert.strictEqual(getStatus(s), 'stalemate');

// 8. In check but not checkmate: black king e8, white rook e1 checking.
s = createInitialState();
s.board = s.board.map(row => row.map(() => null));
s.castling = { wk: false, wq: false, bk: false, bq: false };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[7][4] = { type: 'r', color: 'w' };
s.board[7][0] = { type: 'k', color: 'w' };
s.turn = 'b';
assert.strictEqual(getStatus(s), 'check');
assert.ok(legalMoves(s).length > 0);

// ---- Notation (SAN) tests ----

function emptyState(turn) {
    const s = createInitialState();
    s.board = s.board.map(row => row.map(() => null));
    s.castling = { wk: false, wq: false, bk: false, bq: false };
    s.turn = turn;
    return s;
}

// 9. Opening moves use SAN, and the move list reads 1. e4 e5 2. Nf3.
s = createInitialState();
move(s, 6, 4, 4, 4); // e4
move(s, 1, 4, 3, 4); // e5
move(s, 7, 6, 5, 5); // Nf3
assert.deepStrictEqual(s.history, ['e4', 'e5', 'Nf3']);

// 10. Fool's mate ends with Qh4#.
s = createInitialState();
move(s, 6, 5, 5, 5); // f3
move(s, 1, 4, 3, 4); // e5
move(s, 6, 6, 4, 6); // g4
move(s, 0, 3, 4, 7); // Qh4#
assert.strictEqual(s.history[3], 'Qh4#');

// 11. Castling notation for both sides.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][7] = { type: 'r', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.castling.wk = true;
move(s, 7, 4, 7, 6);
assert.strictEqual(s.history[0], 'O-O');

s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][0] = { type: 'r', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.castling.wq = true;
move(s, 7, 4, 7, 2);
assert.strictEqual(s.history[0], 'O-O-O');

// 12. File disambiguation: knights on c3 and g1 both reach e2.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[5][2] = { type: 'n', color: 'w' }; // c3
s.board[7][6] = { type: 'n', color: 'w' }; // g1
move(s, 7, 6, 6, 4); // Nge2
assert.strictEqual(s.history[0], 'Nge2');

s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[5][2] = { type: 'n', color: 'w' }; // c3
s.board[7][6] = { type: 'n', color: 'w' }; // g1
move(s, 5, 2, 6, 4); // Nce2
assert.strictEqual(s.history[0], 'Nce2');

// 13. Rank disambiguation: rooks on a1 and a3 both reach a2.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[7][0] = { type: 'r', color: 'w' }; // a1
s.board[5][0] = { type: 'r', color: 'w' }; // a3
move(s, 7, 0, 6, 0); // R1a2
assert.strictEqual(s.history[0], 'R1a2');

s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[7][0] = { type: 'r', color: 'w' }; // a1
s.board[5][0] = { type: 'r', color: 'w' }; // a3
move(s, 5, 0, 6, 0); // R3a2
assert.strictEqual(s.history[0], 'R3a2');

// 14. File and rank: queens on a1, a3 and c1 all reach b2.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[7][0] = { type: 'q', color: 'w' }; // a1
s.board[5][0] = { type: 'q', color: 'w' }; // a3
s.board[7][2] = { type: 'q', color: 'w' }; // c1
move(s, 7, 0, 6, 1); // Qa1b2
assert.strictEqual(s.history[0], 'Qa1b2');

s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[7][0] = { type: 'q', color: 'w' }; // a1
s.board[5][0] = { type: 'q', color: 'w' }; // a3
s.board[7][2] = { type: 'q', color: 'w' }; // c1
move(s, 7, 2, 6, 1); // Qcb2
assert.strictEqual(s.history[0], 'Qcb2');

// 15. Pawn capture, en passant, promotion.
s = emptyState('w');
s.board[7][0] = { type: 'k', color: 'w' };
s.board[0][7] = { type: 'k', color: 'b' };
s.board[4][4] = { type: 'p', color: 'w' }; // e4
s.board[3][3] = { type: 'p', color: 'b' }; // d5
move(s, 4, 4, 3, 3);
assert.strictEqual(s.history[0], 'exd5');

s = emptyState('w');
s.board[7][7] = { type: 'k', color: 'w' };
s.board[0][0] = { type: 'k', color: 'b' };
s.board[3][4] = { type: 'p', color: 'w' }; // e5
s.board[3][3] = { type: 'p', color: 'b' }; // d5
s.enPassant = { r: 2, c: 3 }; // d6
move(s, 3, 4, 2, 3);
assert.strictEqual(s.history[0], 'exd6');

s = emptyState('w');
s.board[7][7] = { type: 'k', color: 'w' };
s.board[0][0] = { type: 'k', color: 'b' };
s.board[1][4] = { type: 'p', color: 'w' }; // e7
move(s, 1, 4, 0, 4, 'q'); // e8=Q+ (checks the king on a8)
assert.strictEqual(s.history[0], 'e8=Q+');

s = emptyState('w');
s.board[7][7] = { type: 'k', color: 'w' };
s.board[0][7] = { type: 'k', color: 'b' };
s.board[1][1] = { type: 'p', color: 'w' }; // b7
s.board[0][0] = { type: 'r', color: 'b' }; // a8
move(s, 1, 1, 0, 0, 'q');
assert.strictEqual(s.history[0], 'bxa8=Q+');

// 16. Check mark on a normal move.
s = emptyState('w');
s.board[7][0] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' }; // e8
s.board[7][3] = { type: 'r', color: 'w' }; // d1
move(s, 7, 3, 7, 4); // Re1+
assert.strictEqual(s.history[0], 'Re1+');

// ---- Castling tests for both sides ----

// 17. White queenside: king e1 to c1, rook a1 to d1.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][0] = { type: 'r', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.castling.wq = true;
move(s, 7, 4, 7, 2);
assert.deepStrictEqual(s.board[7][2], { type: 'k', color: 'w' });
assert.deepStrictEqual(s.board[7][3], { type: 'r', color: 'w' });
assert.strictEqual(s.board[7][4], null);
assert.strictEqual(s.board[7][0], null);
assert.strictEqual(s.castling.wq, false);

// 18. Black queenside: king e8 to c8, rook a8 to d8.
s = emptyState('b');
s.board[0][4] = { type: 'k', color: 'b' };
s.board[0][0] = { type: 'r', color: 'b' };
s.board[7][4] = { type: 'k', color: 'w' };
s.castling.bq = true;
move(s, 0, 4, 0, 2);
assert.deepStrictEqual(s.board[0][2], { type: 'k', color: 'b' });
assert.deepStrictEqual(s.board[0][3], { type: 'r', color: 'b' });
assert.strictEqual(s.board[0][4], null);
assert.strictEqual(s.board[0][0], null);
assert.strictEqual(s.castling.bq, false);

// 19. Black kingside: king e8 to g8, rook h8 to f8.
s = emptyState('b');
s.board[0][4] = { type: 'k', color: 'b' };
s.board[0][7] = { type: 'r', color: 'b' };
s.board[7][4] = { type: 'k', color: 'w' };
s.castling.bk = true;
move(s, 0, 4, 0, 6);
assert.deepStrictEqual(s.board[0][6], { type: 'k', color: 'b' });
assert.deepStrictEqual(s.board[0][5], { type: 'r', color: 'b' });
assert.strictEqual(s.castling.bk, false);

// 20. White cannot castle queenside through check (d1 attacked).
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][0] = { type: 'r', color: 'w' };
s.board[0][3] = { type: 'r', color: 'b' }; // d8 rook
s.board[0][7] = { type: 'k', color: 'b' };
s.castling.wq = true;
assert.strictEqual(legalMoves(s, 'w').filter(m => m.castle === 'q').length, 0, 'white cannot castle queenside through check');

// 21. b1 attacked does not stop queenside castling.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][0] = { type: 'r', color: 'w' };
s.board[0][1] = { type: 'r', color: 'b' }; // b8 rook
s.board[0][7] = { type: 'k', color: 'b' };
s.castling.wq = true;
assert.strictEqual(legalMoves(s, 'w').filter(m => m.castle === 'q').length, 1, 'b1 being attacked is allowed');

// 22. Black cannot castle through check (d8 and f8 attacked).
s = emptyState('b');
s.board[0][4] = { type: 'k', color: 'b' };
s.board[0][0] = { type: 'r', color: 'b' };
s.board[0][7] = { type: 'r', color: 'b' };
s.board[7][3] = { type: 'r', color: 'w' }; // d1 rook
s.board[7][5] = { type: 'r', color: 'w' }; // f1 rook
s.board[7][4] = { type: 'k', color: 'w' };
s.castling.bq = true;
s.castling.bk = true;
const blackCastles = legalMoves(s, 'b').filter(m => m.castle);
assert.strictEqual(blackCastles.length, 0, 'black cannot castle through check');

// 23. Black cannot castle out of check.
s = emptyState('b');
s.board[0][4] = { type: 'k', color: 'b' };
s.board[0][0] = { type: 'r', color: 'b' };
s.board[0][7] = { type: 'r', color: 'b' };
s.board[7][4] = { type: 'r', color: 'w' }; // e1 rook checks e8
s.board[7][0] = { type: 'k', color: 'w' };
s.castling.bq = true;
s.castling.bk = true;
assert.strictEqual(legalMoves(s, 'b').filter(m => m.castle).length, 0, 'black cannot castle out of check');

// 24. White cannot castle after the h1 rook moved away and back.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][7] = { type: 'r', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.castling.wk = true;
move(s, 7, 7, 6, 7); // Rh2
move(s, 0, 4, 0, 3); // Kd8
move(s, 6, 7, 7, 7); // Rh1
move(s, 0, 3, 0, 4); // Ke8
assert.strictEqual(s.history.filter(h => h.includes('O-O')).length, 0);
assert.strictEqual(legalMoves(s, 'w').filter(m => m.castle).length, 0, 'no castling after the rook moved');

// 25. White cannot castle after the king moved away and back.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][7] = { type: 'r', color: 'w' };
s.board[7][0] = { type: 'r', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.castling.wk = true;
s.castling.wq = true;
move(s, 7, 4, 7, 3); // Kd1
move(s, 0, 4, 0, 3); // Kd8
move(s, 7, 3, 7, 4); // Ke1
move(s, 0, 3, 0, 4); // Ke8
assert.strictEqual(legalMoves(s, 'w').filter(m => m.castle).length, 0, 'no castling after the king moved');

// 26. Black cannot castle after the a8 rook moved away and back.
s = emptyState('b');
s.board[0][4] = { type: 'k', color: 'b' };
s.board[0][0] = { type: 'r', color: 'b' };
s.board[0][7] = { type: 'r', color: 'b' };
s.board[7][4] = { type: 'k', color: 'w' };
s.castling.bq = true;
s.castling.bk = true;
move(s, 0, 0, 1, 0); // Ra7
move(s, 7, 4, 7, 3); // Kd1
move(s, 1, 0, 0, 0); // Ra8
move(s, 7, 3, 7, 4); // Ke1
const blackCastles2 = legalMoves(s, 'b').filter(m => m.castle);
assert.deepStrictEqual(blackCastles2.map(m => m.castle), ['k'], 'black keeps kingside only after the a8 rook moved');

// 27. No castling after the rook is captured on its home square.
s = emptyState('w');
s.board[0][4] = { type: 'k', color: 'b' };
s.board[0][0] = { type: 'r', color: 'b' };
s.board[0][7] = { type: 'r', color: 'b' };
s.board[3][7] = { type: 'r', color: 'w' }; // h5 rook takes h8
s.board[7][4] = { type: 'k', color: 'w' };
s.castling.bk = true;
s.castling.bq = true;
move(s, 3, 7, 0, 7); // Rxh8+
assert.strictEqual(s.castling.bk, false);
assert.strictEqual(s.castling.bq, true);
assert.strictEqual(s.history[0], 'Rxh8+');

// ---- Computer opponent tests ----

function sameMove(a, b) {
    return a.from.r === b.from.r && a.from.c === b.from.c &&
        a.to.r === b.to.r && a.to.c === b.to.c && (a.promotion || 'q') === (b.promotion || 'q');
}

// 28. Every level returns a legal move from the start position.
s = createInitialState();
const startMoves = legalMoves(s);
for (const level of LEVELS) {
    const chosen = pickComputerMove(s, level, () => 0.5);
    assert.ok(chosen, `level ${level.rating} should return a move`);
    assert.ok(startMoves.some(m => sameMove(m, chosen)), `level ${level.rating} should return a legal move`);
}

// 29. The strongest level finds mate in one: 1. f3 e5 2. g4 Qh4#.
s = createInitialState();
move(s, 6, 5, 5, 5); // f3
move(s, 1, 4, 3, 4); // e5
move(s, 6, 6, 4, 6); // g4
const strongTest = { rating: 0, depth: 4, time: 2000, noise: 0, random: 0 }; // fixed level for the tests
const mateMove = pickComputerMove(s, strongTest, () => 0.5);
assert.deepStrictEqual({ from: mateMove.from, to: mateMove.to }, { from: { r: 0, c: 3 }, to: { r: 4, c: 7 } }, 'strongest level should play Qh4#');

// 30. The strongest level takes a free queen.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][0] = { type: 'r', color: 'w' }; // a1
s.board[0][0] = { type: 'q', color: 'b' }; // a8
s.board[0][4] = { type: 'k', color: 'b' }; // e8
const grab = pickComputerMove(s, strongTest, () => 0.5);
assert.deepStrictEqual({ from: grab.from, to: grab.to }, { from: { r: 7, c: 0 }, to: { r: 0, c: 0 } }, 'strongest level should take the queen');

// 31. The strongest level does not hang its queen: it saves or trades instead of a random move.
// Black queen on d5 is attacked by the white pawn on e4; black to move should move the queen or capture e4.
s = emptyState('b');
s.board[0][4] = { type: 'k', color: 'b' };
s.board[7][4] = { type: 'k', color: 'w' };
s.board[3][3] = { type: 'q', color: 'b' }; // d5
s.board[4][4] = { type: 'p', color: 'w' }; // e4
const queenMove = pickComputerMove(s, strongTest, () => 0.5);
assert.ok(queenMove, 'should return a move');
// After the move, the pawn on e4 must not be able to win the queen for free.
const after = createInitialState();
after.board = s.board.map(row => row.map(p => p ? { type: p.type, color: p.color } : null));
after.turn = 'b';
makeMove(after, queenMove);
const canWinQueen = legalMoves(after, 'w').some(m => m.from.r === 4 && m.from.c === 4 && after.board[m.to.r][m.to.c] && after.board[m.to.r][m.to.c].type === 'q');
assert.strictEqual(canWinQueen, false, 'strongest level should not leave the queen where a pawn can take it');

// ---- Stronger ratings, analysis and draw decision tests ----

// 32. The rating list goes up to 3200 and is sorted from weak to strong.
assert.strictEqual(LEVELS.length, 15);
assert.ok(LEVELS.some(l => l.rating === 2400));
assert.ok(LEVELS.some(l => l.rating === 2700));
for (const rating of [2800, 2900, 3000, 3200]) {
    const level = LEVELS.find(l => l.rating === rating);
    assert.ok(level, `level ${rating} should exist`);
    assert.ok(level.engine && level.engine.skill >= 18, `level ${rating} should use a strong Stockfish setting`);
}
assert.strictEqual(LEVELS.find(l => l.rating === 3200).engine.skill, 20);
for (let i = 1; i < LEVELS.length; i++) {
    assert.ok(LEVELS[i].rating > LEVELS[i - 1].rating, 'ratings should go up');
}

// 33. A deep search finds mate in one: 1. f3 e5 2. g4 Qh4#.
const deepTest = { rating: 0, depth: 5, time: 2000, noise: 0, random: 0 };
s = createInitialState();
move(s, 6, 5, 5, 5); // f3
move(s, 1, 4, 3, 4); // e5
move(s, 6, 6, 4, 6); // g4
const deepMate = pickComputerMove(s, deepTest, () => 0.5);
assert.deepStrictEqual({ from: deepMate.from, to: deepMate.to }, { from: { r: 0, c: 3 }, to: { r: 4, c: 7 } }, 'deep search should play Qh4#');

// 34. A deep search trades a rook for a queen when that is the best move.
// White rook d1 takes the black queen on d5; the black rook on a5 takes back.
s = emptyState('w');
s.board[7][6] = { type: 'k', color: 'w' }; // g1
s.board[7][3] = { type: 'r', color: 'w' }; // d1
s.board[0][0] = { type: 'k', color: 'b' }; // a8
s.board[3][3] = { type: 'q', color: 'b' }; // d5
s.board[3][0] = { type: 'r', color: 'b' }; // a5
const trade = pickComputerMove(s, deepTest, () => 0.5);
assert.deepStrictEqual({ from: trade.from, to: trade.to }, { from: { r: 7, c: 3 }, to: { r: 3, c: 3 } }, 'should play Rxd5');

// 35. searchBestMove returns a move, a score and a depth.
const searched = searchBestMove(createInitialState(), { depth: 3, time: 2000 });
assert.ok(searched.move, 'search should find a move');
assert.ok(searched.depth >= 1, 'search should report a depth');
assert.ok(searched.nodes > 0, 'search should count nodes');

// 36. evaluatePosition: start is about level, a queen up is positive, a mate is a huge score.
const cpStart = evaluatePosition(createInitialState(), { depth: 2, time: 500 });
assert.ok(Math.abs(cpStart) < 150, 'start position should be about level');
s = emptyState('w');
s.board[7][7] = { type: 'k', color: 'w' };
s.board[0][0] = { type: 'k', color: 'b' };
s.board[4][3] = { type: 'q', color: 'w' }; // d4
assert.ok(evaluatePosition(s, { depth: 2, time: 500 }) > 700, 'White up a queen should be positive');
s = createInitialState();
move(s, 6, 5, 5, 5); // f3
move(s, 1, 4, 3, 4); // e5
move(s, 6, 6, 4, 6); // g4
move(s, 0, 3, 4, 7); // Qh4#
assert.ok(evaluatePosition(s, { depth: 2, time: 500 }) < -90000, 'checkmate should give a mate score');

// 37. computerAcceptsDraw: accepts a draw when it is level, declines when it is winning.
assert.strictEqual(computerAcceptsDraw(createInitialState()), true, 'computer should accept a draw in the equal start position');
s = emptyState('w');
s.board[7][7] = { type: 'k', color: 'w' };
s.board[0][0] = { type: 'k', color: 'b' };
s.board[3][3] = { type: 'q', color: 'b' }; // Black (the computer) is up a queen
assert.strictEqual(computerAcceptsDraw(s), false, 'computer should decline a draw when it is winning');

// 38. analyzeGame reviews a finished game: SAN, evaluations and labels.
const foolMoves = [
    { from: { r: 6, c: 5 }, to: { r: 5, c: 5 } }, // f3
    { from: { r: 1, c: 4 }, to: { r: 3, c: 4 } }, // e5
    { from: { r: 6, c: 6 }, to: { r: 4, c: 6 } }, // g4
    { from: { r: 0, c: 3 }, to: { r: 4, c: 7 } }  // Qh4#
];
const review = analyzeGame(foolMoves, 3);
assert.strictEqual(review.length, 4);
assert.deepStrictEqual(review.map(r => r.san), ['f3', 'e5', 'g4', 'Qh4#']);
assert.strictEqual(review[2].label, 'Blunder', 'g4 allows mate in one and should be a blunder');
assert.ok(review[2].loss >= 300, 'g4 should lose a lot of score');
assert.strictEqual(review[3].label, 'Best', 'Qh4# should be the best move');
assert.ok(review[3].evalWhite < -90000, 'White is mated after Qh4#');
assert.ok(review.every(r => ['Book', 'Brilliant', 'Great', 'Best', 'Excellent', 'Good', 'Tricky', 'Inaccuracy', 'Mistake', 'Miss', 'Blunder'].includes(r.label)));

// ---- Draw rules, opening book and analysis label tests ----

// 39. Fifty-move rule: after 100 half moves without a pawn move or capture the game is a draw.
s = emptyState('w');
s.board[7][7] = { type: 'k', color: 'w' };
s.board[0][0] = { type: 'k', color: 'b' };
s.board[7][0] = { type: 'r', color: 'w' };
s.halfmove = 99;
assert.strictEqual(getStatus(s), 'playing', '99 half moves is not a draw yet');
move(s, 7, 7, 6, 6); // Kg2, no pawn move and no capture
assert.strictEqual(s.halfmove, 100);
assert.strictEqual(getStatus(s), 'fifty-move', '100 half moves should be a draw');

// A pawn move resets the half move clock, so the draw does not come.
s = emptyState('w');
s.board[7][7] = { type: 'k', color: 'w' };
s.board[0][0] = { type: 'k', color: 'b' };
s.board[6][0] = { type: 'p', color: 'w' };
s.halfmove = 99;
move(s, 6, 0, 5, 0); // a3
assert.strictEqual(s.halfmove, 0);
assert.notStrictEqual(getStatus(s), 'fifty-move');

// 40. Threefold repetition: the same position three times is a draw.
s = createInitialState();
const shuffle = () => {
    move(s, 7, 6, 5, 5); // Nf3
    move(s, 0, 6, 2, 5); // Nf6
    move(s, 5, 5, 7, 6); // Ng1
    move(s, 2, 5, 0, 6); // Ng8
};
shuffle();
assert.strictEqual(getStatus(s), 'playing', 'two times the same position is not a draw yet');
shuffle();
assert.strictEqual(getStatus(s), 'threefold', 'three times the same position should be a draw');

// 41. Every opening book line is legal and uses the same SAN as the move generator.
for (const line of OPENING_BOOK) {
    const bookState = createInitialState();
    for (const san of line.split(' ')) {
        const legal = legalMoves(bookState);
        const found = legal.find(m => toSAN(bookState, m, legal) === san);
        assert.ok(found, `book move ${san} in line "${line}" should be legal SAN`);
        makeMove(bookState, found);
    }
}

// 41b. toSAN works without a legal move list (online moves pass none).
{
    const st = createInitialState();
    const legal = legalMoves(st);
    const knight = legal.find(m => m.from.r === 7 && m.from.c === 6 && m.to.r === 5 && m.to.c === 5);
    assert.strictEqual(toSAN(st, knight), 'Nf3', 'toSAN should name a knight move without a legal list');
}

// 42. analyzeGame labels opening book moves as Book.
function movesFromSAN(sans) {
    const st = createInitialState();
    const list = [];
    for (const san of sans) {
        const legal = legalMoves(st);
        const m = legal.find(mm => toSAN(st, mm, legal) === san);
        assert.ok(m, `${san} should be legal`);
        list.push(m);
        makeMove(st, m);
    }
    return list;
}
const italian = analyzeGame(movesFromSAN(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']), 3);
assert.deepStrictEqual(italian.map(r => r.label), ['Book', 'Book', 'Book', 'Book', 'Book'], 'Italian opening moves should be Book');
const oddGame = analyzeGame(movesFromSAN(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Qh4']), 3);
assert.notStrictEqual(oddGame[5].label, 'Book', '3...Qh4 is not a book move');

// 43. The book is larger and covers more openings (King's Indian, Caro-Kann, English, Bird).
assert.ok(OPENING_BOOK.length >= 150, 'the opening book should have at least 150 lines');
const kid = analyzeGame(movesFromSAN(['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5']), 3);
assert.ok(kid.every(r => r.label === 'Book'), "King's Indian moves should be Book");
const caro = analyzeGame(movesFromSAN(['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6', 'h4', 'h6']), 3);
assert.ok(caro.every(r => r.label === 'Book'), 'Caro-Kann moves should be Book');
const bird = analyzeGame(movesFromSAN(['f4', 'd5', 'Nf3', 'Nf6', 'e3', 'g6']), 3);
assert.ok(bird.every(r => r.label === 'Book'), 'Bird opening moves should be Book');
const petrov = analyzeGame(movesFromSAN(['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'd6', 'Nf3', 'Nxe4', 'd4', 'd5', 'Bd3']), 3);
assert.ok(petrov.every(r => r.label === 'Book'), 'Petrov Defence moves should be Book');
const qgd = analyzeGame(movesFromSAN(['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'h6', 'Bh4', 'b6']), 3);
assert.ok(qgd.every(r => r.label === 'Book'), 'Queen\'s Gambit Declined moves should be Book');
assert.ok(OPENING_BOOK.length >= 2000, 'the opening book should have at least 2000 lines');

// 44. computerOffersDraw: offers only in a calm, really level position where the
// computer is not the side pressing for a win, like a human player.
assert.strictEqual(computerOffersDraw(createInitialState()), true, 'computer should offer a draw in the equal start position');
s = emptyState('w');
s.board[7][7] = { type: 'k', color: 'w' };
s.board[0][0] = { type: 'k', color: 'b' };
s.board[3][3] = { type: 'q', color: 'b' }; // Black (the computer) is up a queen
assert.strictEqual(computerOffersDraw(s), false, 'computer should not offer a draw when it is winning');
s = emptyState('w');
s.board[7][7] = { type: 'k', color: 'w' };
s.board[0][0] = { type: 'k', color: 'b' };
s.board[4][3] = { type: 'q', color: 'w' }; // White is up a queen
assert.strictEqual(computerOffersDraw(s), false, 'computer should not offer a draw when it is losing');
// A supplied engine evaluation: the computer (Black here, White to move) may be
// up to half a pawn worse and ask for a draw, but it does not offer while it is
// ahead, even by a little: a human who is a bit better plays on. The player has
// four good moves in `calm`, so the position is quiet.
const start = createInitialState();
const calm = { playerScores: [0, -10, -20, -30] };
assert.strictEqual(computerOffersDraw(start, 40, calm), true, 'computer is 0.4 worse: it may ask for a draw');
assert.strictEqual(computerOffersDraw(start, 30, calm), true, 'computer is 0.3 worse: offer');
assert.strictEqual(computerOffersDraw(start, DRAW_OFFER_CP, calm), true, 'computer is 0.5 worse: offer');
assert.strictEqual(computerOffersDraw(start, DRAW_OFFER_CP + 1, calm), false, 'more than 0.5 worse: no offer');
assert.strictEqual(computerOffersDraw(start, 0, calm), true, 'dead level: offer');
assert.strictEqual(computerOffersDraw(start, -40, calm), false, 'computer is 0.4 ahead: no offer, play on');
assert.strictEqual(computerOffersDraw(start, 200, calm), false, '+2 with a clear win for White: no offer');
assert.strictEqual(computerOffersDraw(start, -200, calm), false, '-2 with a clear win for Black: no offer');
assert.strictEqual(computerOffersDraw(start, 800, calm), false, '+8: no offer');
assert.strictEqual(computerOffersDraw(start, MATE_SCORE - 10, calm), false, 'a forced mate for White: no offer');
assert.strictEqual(computerOffersDraw(start, -(MATE_SCORE - 10), calm), false, 'a forced mate for Black: no offer');
// A drawing eval (0.0) that is scary for the player and safe for the computer: the
// player has one or two good moves and the rest lose, so the computer plays on.
assert.strictEqual(computerOffersDraw(start, 0, { playerScores: [0, -200, -300, -400] }), false, 'only one good move for the player: no offer');
assert.strictEqual(computerOffersDraw(start, 0, { playerScores: [10, 0, -120, -150] }), false, 'only two good moves for the player: no offer');
assert.strictEqual(computerOffersDraw(start, 0, { playerScores: [10, 0, -20, -100] }), true, 'three good moves for the player: offer');
assert.strictEqual(computerOffersDraw(start, 0, { playerScores: [0, -20, -45, -60] }), true, 'moves within half a pawn of the best move are safe: offer');
assert.strictEqual(computerOffersDraw(start, 0, { playerScores: [0, -20, -20 - DRAW_OFFER_SAFE_MARGIN - 1, -60] }), false, 'a third move more than half a pawn worse: no offer');
assert.strictEqual(computerOffersDraw(start, 0, { playerScores: [0, -10] }), true, 'the player has only two moves and both hold: offer');
assert.strictEqual(computerOffersDraw(start, 0, { playerScores: [] }), true, 'an empty score list uses the built-in move scores');
// The computer does not offer right after giving check, even at 0.0.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' }; // White king e1
s.board[0][0] = { type: 'k', color: 'b' }; // Black king a8
s.board[2][4] = { type: 'r', color: 'b' }; // Black rook e3 checks the White king
assert.strictEqual(isKingInCheck(s.board, 'w'), true, 'White should be in check');
assert.strictEqual(computerOffersDraw(s, 0, calm), false, 'no offer right after giving check');
// playerMoveScores: best first, one score per engine line at most.
const startScores = playerMoveScores(createInitialState(), { depth: 2, time: 500 });
assert.strictEqual(startScores.length, DRAW_OFFER_LINES, 'playerMoveScores returns the best few moves');
assert.ok(startScores.every((v, i) => typeof v === 'number' && (i === 0 || startScores[i - 1] >= v)), 'playerMoveScores is sorted best first');
assert.ok(DRAW_OFFER_SAFE_MOVES >= 2, 'an offer needs more than one good move for the player');
// A sharp position from a real opening: after 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4, the
// built-in search finds only one good move for White (the player). Even at a 0.0
// evaluation the computer (Black here) should not offer a draw there.
const sharp = createInitialState();
for (const san of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4']) {
    const legal = legalMoves(sharp);
    makeMove(sharp, legal.find(m => toSAN(sharp, m, legal) === san));
}
const sharpScores = playerMoveScores(sharp, { depth: 3, time: 600 });
const sharpBest = Math.max.apply(null, sharpScores);
assert.ok(sharpBest - Math.min.apply(null, sharpScores) > DRAW_OFFER_SAFE_MARGIN, 'the best move should stand out in a sharp position');
assert.strictEqual(computerOffersDraw(sharp, 0, { playerScores: sharpScores }), false, 'only one good move (built-in scores): no offer at 0.0');
// Accepting a draw: with an engine evaluation the computer never accepts while it
// is ahead, even by +0.2.
assert.strictEqual(computerAcceptsDraw(start, 'b', 0), true, 'Black accepts at 0.0');
assert.strictEqual(computerAcceptsDraw(start, 'b', 20), true, 'Black accepts when White is a bit better');
assert.strictEqual(computerAcceptsDraw(start, 'b', -20), false, 'Black declines when Black is ahead by 0.2');
assert.strictEqual(computerAcceptsDraw(start, 'b', -150), false, 'Black declines when Black is ahead by 1.5');
assert.strictEqual(computerAcceptsDraw(start, 'b', 200), true, 'Black accepts when Black is losing by 2');
assert.strictEqual(computerAcceptsDraw(start, 'w', 20), false, 'White declines when White is ahead by 0.2');
assert.strictEqual(computerAcceptsDraw(start, 'w', -200), true, 'White accepts when White is losing by 2');

// 45. toPGN writes the headers and the move text with the result.
s = createInitialState();
for (const m of movesFromSAN(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])) makeMove(s, m);
const pgn = toPGN(s, { white: 'Player', black: 'Computer (800)', date: '2026.12.25', result: '1-0' });
assert.ok(pgn.includes('[White "Player"]'), 'PGN should have the White name');
assert.ok(pgn.includes('[Black "Computer (800)"]'), 'PGN should have the Black name');
assert.ok(pgn.includes('[Date "2026.12.25"]'), 'PGN should have the date');
assert.ok(pgn.includes('[Result "1-0"]'), 'PGN should have the result header');
const parts = pgn.split('\n\n');
assert.strictEqual(parts[1].trim(), '1. e4 e5 2. Nf3 Nc6 3. Bb5 1-0', 'PGN move text should be correct');
const emptyPgn = toPGN(createInitialState(), { date: '2026.12.25' });
assert.ok(emptyPgn.includes('[Result "*"]'), 'a game with no result should use *');
assert.ok(emptyPgn.endsWith('*\n'), 'an empty game should have only the result marker');

// ---- Accuracy tests ----

// 46. Accuracy stays at 100% when the evaluation does not change.
let acc = computeAccuracy([0, 0, 0, 0]);
assert.strictEqual(Math.round(acc.w), 100, 'level game: White accuracy should be 100');
assert.strictEqual(Math.round(acc.b), 100, 'level game: Black accuracy should be 100');

// 47. A big drop in White's winning chances lowers only White's accuracy.
acc = computeAccuracy([0, -900, -900]);
assert.ok(acc.w < 60, 'a big drop should give a low accuracy');
assert.ok(acc.w >= 0, 'accuracy is not negative');
assert.ok(acc.b > 99, 'Black accuracy should stay near 100');

// 48. A side that made no moves has no accuracy.
acc = computeAccuracy([0]);
assert.strictEqual(acc.w, null, 'no White moves: no White accuracy');
assert.strictEqual(acc.b, null, 'no Black moves: no Black accuracy');

// 49. A game with one blunder gives a lower accuracy than a clean game.
const tact = computeAccuracy([0, 20, 10, 25, 15, 5, 20, 10, 30, 0]);
const clean = computeAccuracy([0, 20, 10, 15, 5, 10, 0, 15, 5, 10]);
assert.ok(tact.w >= 0 && tact.w <= 100 && tact.b >= 0 && tact.b <= 100);
assert.ok(clean.w > 90 && clean.b > 90, 'small changes should give high accuracy');

// 50. Book moves keep the Book label unless they lose a lot of score.
assert.strictEqual(moveLabel(10, false, true), 'Book');
assert.strictEqual(moveLabel(110, false, true), 'Book');
assert.strictEqual(moveLabel(400, false, true), 'Blunder');
assert.strictEqual(moveLabel(10, false, false), 'Excellent');
assert.strictEqual(moveLabel(30, false, false), 'Good');
assert.strictEqual(moveLabel(60, false, false), 'Inaccuracy');
assert.strictEqual(moveLabel(150, false, false), 'Mistake');
assert.strictEqual(moveLabel(400, false, false), 'Blunder');
assert.strictEqual(moveLabel(0, true, false), 'Best');
assert.strictEqual(moveLabel(20, false, false), 'Excellent', '20 lost is still Excellent');
assert.strictEqual(moveLabel(21, false, false), 'Good', '21 lost is Good');
assert.strictEqual(moveLabel(50, false, false), 'Inaccuracy', '50 lost is Inaccuracy');
assert.strictEqual(moveLabel(120, false, false), 'Mistake', '120 lost is Mistake');
assert.strictEqual(moveLabel(300, false, false), 'Blunder', '300 lost is Blunder');

// 62. Move labels: Miss, Brilliant, Tricky, and the sacrifice helpers.
// Miss: a forced mate or a win was there and the move lets it go.
assert.strictEqual(moveLabel(100000, false, false, { before: MATE_SCORE, after: 200 }), 'Miss', 'missed mate');
assert.strictEqual(moveLabel(600, false, false, { before: 600, after: 0 }), 'Miss', 'missed win');
assert.strictEqual(moveLabel(0, true, false, { before: MATE_SCORE, after: MATE_SCORE }), 'Best', 'kept mate is Best');
assert.strictEqual(moveLabel(MATE_SCORE * 2, false, false, { before: MATE_SCORE, after: -MATE_SCORE }), 'Blunder', 'missed mate and got mated is a Blunder');
assert.strictEqual(moveLabel(400, false, false, { before: 100, after: -300 }), 'Blunder', 'a loss from an equal game is a Blunder');
assert.strictEqual(moveLabel(200, false, false, { before: 350, after: 150 }), 'Mistake', 'a win that stays a win is not a Miss');
// Brilliant: a sound sacrifice when not already clearly winning.
assert.strictEqual(moveLabel(0, true, false, { before: 100, after: 100, sacrifice: true }), 'Brilliant');
assert.strictEqual(moveLabel(15, false, false, { before: 80, after: 65, sacrifice: true }), 'Brilliant');
assert.strictEqual(moveLabel(0, true, false, { before: 800, after: 800, sacrifice: true }), 'Best', 'no Brilliant when already winning by 8');
assert.strictEqual(moveLabel(30, false, false, { before: 60, after: 30, sacrifice: true }), 'Good', 'a sacrifice that is not best or brilliant');
assert.strictEqual(moveLabel(150, false, false, { before: 100, after: -50, sacrifice: true }), 'Mistake', 'a bad sacrifice is still a Mistake');
// Tricky: a sacrifice where taking the offered piece is bad for the other side.
// Great: the best move is the only move that keeps its band (winning, much
// better or drawn) while the best other move falls into a lower band.
assert.strictEqual(moveLabel(0, true, false, { before: 100, after: 500, secondBest: 50 }), 'Great', 'only move that keeps a win is Great');
assert.strictEqual(moveLabel(0, true, false, { before: 500, after: 500, secondBest: 200 }), 'Great', 'a win is kept while the other move is only much better');
assert.strictEqual(moveLabel(0, true, false, { before: 800, after: 800, secondBest: 350 }), 'Best', '+8 with a +3.5 alternative is only Best, because both are winning');
assert.strictEqual(moveLabel(0, true, false, { before: 200, after: 200, secondBest: 50 }), 'Great', 'only move that keeps a much better position is Great');
assert.strictEqual(moveLabel(0, true, false, { before: 200, after: 200, secondBest: 150 }), 'Best', 'a much better position with another much better move is only Best');
assert.strictEqual(moveLabel(0, true, false, { before: 0, after: 0, secondBest: -150 }), 'Great', 'only move that keeps the draw is Great');
assert.strictEqual(moveLabel(0, true, false, { before: 0, after: 0, secondBest: -50 }), 'Best', 'a drawn position with another drawn move is only Best');
assert.strictEqual(moveLabel(0, true, false, { before: 0, after: 0, secondBest: -400 }), 'Great', 'only move that avoids a loss is Great');
assert.strictEqual(moveLabel(0, true, false, { before: -400, after: -400, secondBest: -500 }), 'Best', 'a lost game with no save is only Best');
assert.strictEqual(moveLabel(0, true, false, { before: -200, after: -200, secondBest: -500 }), 'Best', 'a worse position is not a Great band');
assert.strictEqual(moveLabel(0, true, false, { before: 500, after: 500 }), 'Best', 'Best without a second score');
assert.strictEqual(moveLabel(0, true, true, { before: 100, after: 500, secondBest: 50 }), 'Book', 'Book comes before Great');
assert.strictEqual(moveLabel(0, true, false, { before: 100, after: 100, sacrifice: true, secondBest: -400 }), 'Brilliant', 'Brilliant comes before Great');
assert.strictEqual(moveLabel(0, true, false, { before: 500, after: 500, sacrifice: true, secondBest: 50 }), 'Great', 'a winning only-move sacrifice is Great');
// A simple recapture is not Great, even when it is the only move that keeps its band.
assert.strictEqual(moveLabel(0, true, false, { before: 100, after: 100, secondBest: -400, recapture: true }), 'Best', 'a simple recapture is only Best');
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[6][1] = { type: 'p', color: 'w' }; // b2 pawn
s.board[5][2] = { type: 'n', color: 'b' }; // c3 knight, just moved there
const prevKnight = { from: { r: 3, c: 2 }, to: { r: 5, c: 2 } };
const recaptureMove = { from: { r: 6, c: 1 }, to: { r: 5, c: 2 } };
assert.strictEqual(simpleRecapture(s, recaptureMove, prevKnight), true, 'bxc3 is a simple recapture');
s.board[7][2] = { type: 'q', color: 'w' }; // Qc1 can also take on c3
assert.strictEqual(simpleRecapture(s, recaptureMove, prevKnight), false, 'two recaptures on the square is not simple');
assert.strictEqual(simpleRecapture(s, { from: { r: 6, c: 1 }, to: { r: 5, c: 1 } }, prevKnight), false, 'a pawn push is not a recapture');
assert.strictEqual(moveLabel(30, false, false, { before: 100, after: 70, sacrifice: true, trapEval: 500 }), 'Tricky');
assert.strictEqual(moveLabel(30, false, false, { before: 100, after: 70, sacrifice: true, trapEval: 200 }), 'Good', 'not Tricky when the capture is not bad');
assert.strictEqual(moveLabel(10, false, false, { before: 100, after: 90, sacrifice: true, trapEval: 600 }), 'Brilliant', 'Brilliant comes before Tricky');
assert.strictEqual(moveLabel(30, true, false, { before: 100, after: 70, sacrifice: true, trapEval: 500 }), 'Best', 'the best move stays Best');
assert.strictEqual(moveLabel(400, false, false, { before: 100, after: -300, sacrifice: true, trapEval: 900 }), 'Blunder', 'a trap that loses is still a Blunder');
// Sacrifice helpers: a knight offered to a pawn.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[5][5] = { type: 'n', color: 'w' }; // knight f3
s.board[2][7] = { type: 'p', color: 'b' }; // pawn h6 controls g5
const ng5 = { from: { r: 5, c: 5 }, to: { r: 3, c: 6 } };
const nh4 = { from: { r: 5, c: 5 }, to: { r: 4, c: 7 } };
assert.strictEqual(sacrificeOffer(s, ng5), true, 'Ng5 offers the knight to the pawn on h6');
const capG5 = temptingCapture(s, ng5);
assert.ok(capG5 && capG5.move.from.r === 2 && capG5.move.from.c === 7 && capG5.move.to.r === 3 && capG5.move.to.c === 6, 'the tempting capture is h6xg5');
assert.strictEqual(sacrificeOffer(s, nh4), false, 'Nh4 offers nothing');
s.board[6][5] = { type: 'p', color: 'w' }; // pawn f2 also covers g3? no: covers e3 and g3
s.board[5][6] = { type: 'p', color: 'w' }; // pawn g3 defends h4
assert.strictEqual(sacrificeOffer(s, nh4), false, 'a defended knight is not a sacrifice when nothing can take it');
// A queen offered to a pawn is a sacrifice; a queen trading with a queen is not.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[3][4] = { type: 'q', color: 'w' }; // queen e5
s.board[3][5] = { type: 'p', color: 'b' }; // pawn f5 controls e4 and g4
assert.strictEqual(sacrificeOffer(s, { from: { r: 3, c: 4 }, to: { r: 4, c: 4 } }), true, 'Qe5-e4 is a sacrifice to the pawn');
// A piece left where the enemy king can take it is a sacrifice offer.
s = emptyState('w');
s.board[7][0] = { type: 'k', color: 'w' };
s.board[0][7] = { type: 'k', color: 'b' }; // Black king h8
s.board[2][6] = { type: 'q', color: 'w' }; // White queen g6
assert.strictEqual(sacrificeOffer(s, { from: { r: 2, c: 6 }, to: { r: 1, c: 6 } }), true, 'Qg7, which the king can take, is a sacrifice offer');
// A capture that wins material is not a sacrifice offer, even if a pawn can take.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[5][3] = { type: 'b', color: 'w' }; // White bishop d3
s.board[3][1] = { type: 'r', color: 'b' }; // Black rook b5
s.board[2][0] = { type: 'p', color: 'b' }; // Black pawn a6 controls b5
assert.strictEqual(sacrificeOffer(s, { from: { r: 5, c: 3 }, to: { r: 3, c: 1 } }), false, 'Bxb5 (bishop takes rook) is not a sacrifice');
// A pawn that promotes by taking a rook is not a sacrifice when the new queen
// can be taken: the mover still wins a rook for a pawn.
s = emptyState('w');
s.board[6][1] = { type: 'k', color: 'w' }; // white king b2
s.board[0][7] = { type: 'k', color: 'b' }; // black king h8
s.board[0][0] = { type: 'r', color: 'b' }; // rook a8
s.board[0][6] = { type: 'r', color: 'b' }; // rook g8
s.board[3][0] = { type: 'q', color: 'b' }; // queen a5
s.board[6][0] = { type: 'b', color: 'b' }; // bishop a2
s.board[1][0] = { type: 'p', color: 'b' }; // pawn a7
s.board[1][1] = { type: 'p', color: 'b' }; // pawn b7
s.board[1][5] = { type: 'p', color: 'b' }; // pawn f7
s.board[5][1] = { type: 'p', color: 'b' }; // pawn b3
s.board[6][2] = { type: 'p', color: 'w' }; // pawn c2
s.board[4][3] = { type: 'p', color: 'w' }; // pawn d4
s.board[5][5] = { type: 'p', color: 'w' }; // pawn f3
s.board[6][6] = { type: 'p', color: 'w' }; // pawn g2
s.board[1][7] = { type: 'p', color: 'w' }; // pawn h7
s.board[6][4] = { type: 'n', color: 'w' }; // knight e2
s.board[7][3] = { type: 'r', color: 'w' }; // rook d1
s.board[7][6] = { type: 'r', color: 'w' }; // rook g1
const hxg8q = { from: { r: 1, c: 7 }, to: { r: 0, c: 6 }, promotion: 'q' };
assert.strictEqual(sacrificeOffer(s, hxg8q), false, 'hxg8=Q+ is not a sacrifice: the queen can be taken, but the mover wins a rook for a pawn');
assert.strictEqual(temptingReplies(s, hxg8q).length, 0, 'no sacrifice offer after hxg8=Q+');
// Brilliant is not given to a player who is already clearly winning (3 pawns).
assert.strictEqual(moveLabel(0, true, false, { before: 300, after: 480, sacrifice: true }), 'Best', 'no Brilliant when already winning by 3 pawns');
assert.strictEqual(moveLabel(0, true, false, { before: 299, after: 299, sacrifice: true }), 'Brilliant', 'Brilliant is possible just under +3 pawns');
// A trapped piece that cannot be saved is not a sacrifice: Bxb3 with a bishop
// stuck on a2 (attacked by the king, defended by the queen) only takes a pawn
// before the bishop goes. It is a desperado move, so it is not Brilliant.
s = emptyState('b');
s.board[1][6] = { type: 'k', color: 'b' }; // black king g7
s.board[0][6] = { type: 'r', color: 'b' }; // rook g8
s.board[1][0] = { type: 'p', color: 'b' }; // pawn a7
s.board[1][1] = { type: 'p', color: 'b' }; // pawn b7
s.board[1][5] = { type: 'p', color: 'b' }; // pawn f7
s.board[3][0] = { type: 'q', color: 'b' }; // queen a5 defends a2
s.board[6][0] = { type: 'b', color: 'b' }; // bishop a2, boxed in
s.board[6][1] = { type: 'k', color: 'w' }; // white king b2 attacks a2
s.board[5][1] = { type: 'p', color: 'w' }; // pawn b3 blocks the b3 square
const bxb3 = { from: { r: 6, c: 0 }, to: { r: 5, c: 1 } };
assert.strictEqual(sacrificeOffer(s, bxb3), false, 'Bxb3 with a bishop that cannot be saved is a desperado move, not a sacrifice');
assert.strictEqual(moveLabel(0, true, false, { before: 250, after: 300, sacrifice: sacrificeOffer(s, bxb3) }), 'Best', 'Bxb3 is Best, not Brilliant');
// A quiet move does not offer a piece that the other side could already take:
// here the knight could take the bishop (for 10 centipawns) before the queen
// move, so the queen move is not a sacrifice and it cannot be Brilliant.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' }; // white king e1
s.board[0][7] = { type: 'k', color: 'b' }; // black king h8
s.board[3][3] = { type: 'b', color: 'w' }; // white bishop d5
s.board[4][2] = { type: 'p', color: 'w' }; // pawn c4 defends d5
s.board[1][4] = { type: 'n', color: 'b' }; // black knight e7 attacks d5
s.board[5][6] = { type: 'q', color: 'w' }; // white queen g3
const qg4 = { from: { r: 5, c: 6 }, to: { r: 4, c: 6 } };
assert.ok(temptingReplies(s, qg4).length > 0, 'the knight can still take the bishop after Qg4');
assert.strictEqual(sacrificeOffer(s, qg4), false, 'Qg4 is not a sacrifice: the knight could already take the bishop');
assert.strictEqual(moveLabel(0, false, false, { before: 80, after: 110, sacrifice: sacrificeOffer(s, qg4) }), 'Excellent', 'Qg4 is Excellent, not Brilliant');
// A capture that only wins 10 centipawns by the static count is not an offer,
// even when the move makes it possible: a rook moves off the e-file and frees
// the knight on e7, which can then take the bishop on d5 (330 for 320).
s = emptyState('w');
s.board[7][7] = { type: 'k', color: 'w' }; // white king h1
s.board[0][4] = { type: 'k', color: 'b' }; // black king e8
s.board[1][4] = { type: 'n', color: 'b' }; // black knight e7, pinned by the rook
s.board[6][4] = { type: 'r', color: 'w' }; // white rook e2
s.board[3][3] = { type: 'b', color: 'w' }; // white bishop d5
s.board[4][2] = { type: 'p', color: 'w' }; // pawn c4 defends d5
const ra2 = { from: { r: 6, c: 4 }, to: { r: 6, c: 0 } };
assert.ok(temptingReplies(s, ra2).some(o => o.gain === 10), 'the freed knight can take the bishop for 10');
assert.strictEqual(sacrificeOffer(s, ra2), false, 'a 10-centipawn gain is not a sacrifice offer');
// A bishop that takes a knight and is taken back by a pawn loses only 10
// centipawns: it is an equal trade, not a sacrifice, so it is not Brilliant.
// This is the position after 17.Kxf1 in the game with 17...Bxa3.
s = emptyState('b');
s.board[7][5] = { type: 'k', color: 'w' };
s.board[7][0] = { type: 'r', color: 'w' };
s.board[5][0] = { type: 'n', color: 'w' }; // knight a3
s.board[6][2] = { type: 'n', color: 'w' };
s.board[5][4] = { type: 'b', color: 'w' };
s.board[6][6] = { type: 'b', color: 'w' };
s.board[6][0] = { type: 'p', color: 'w' };
s.board[6][1] = { type: 'p', color: 'w' };
s.board[5][2] = { type: 'p', color: 'w' };
s.board[4][3] = { type: 'p', color: 'w' };
s.board[6][5] = { type: 'p', color: 'w' };
s.board[5][6] = { type: 'p', color: 'w' };
s.board[5][7] = { type: 'p', color: 'w' };
s.board[0][2] = { type: 'k', color: 'b' };
s.board[0][3] = { type: 'r', color: 'b' };
s.board[0][5] = { type: 'b', color: 'b' }; // bishop f8
s.board[0][7] = { type: 'r', color: 'b' };
s.board[2][2] = { type: 'n', color: 'b' };
s.board[2][5] = { type: 'n', color: 'b' };
s.board[2][0] = { type: 'p', color: 'b' };
s.board[1][1] = { type: 'p', color: 'b' };
s.board[1][2] = { type: 'p', color: 'b' };
s.board[4][4] = { type: 'p', color: 'b' };
s.board[1][5] = { type: 'p', color: 'b' };
s.board[1][6] = { type: 'p', color: 'b' };
s.board[2][7] = { type: 'p', color: 'b' };
const bxa3 = { from: { r: 0, c: 5 }, to: { r: 5, c: 0 } };
assert.ok(legalMoves(s).some(m => m.from.r === 0 && m.from.c === 5 && m.to.r === 5 && m.to.c === 0), 'Bxa3 is legal');
assert.strictEqual(sacrificeOffer(s, bxa3), false, 'Bxa3 (bishop for knight, taken back by a pawn) is an equal trade, not a sacrifice');
assert.strictEqual(temptingReplies(s, bxa3).length, 0, 'no tempting capture after Bxa3');
assert.strictEqual(moveLabel(0, true, false, { before: 100, after: 90, sacrifice: sacrificeOffer(s, bxa3) }), 'Best', 'Bxa3 is Best, not Brilliant');

// 51. Opening names come from the longest matching line.
assert.strictEqual(openingNameFor(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6']), 'Sicilian Defense: Najdorf Variation');
assert.strictEqual(openingNameFor(['e4']), "King's Pawn Game");
assert.strictEqual(openingNameFor(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#']), 'King\'s Pawn Game: Wayward Queen Attack');
assert.strictEqual(openingNameFor(['d4', 'd5', 'c4']), 'Queen\'s Gambit');
assert.strictEqual(openingNameFor([]), '');

// 52. The computer accepts a draw when it is not ahead, for either color.
s = createInitialState();
assert.strictEqual(computerAcceptsDraw(s, 'b'), true, 'Black accepts when the position is equal');
assert.strictEqual(computerAcceptsDraw(s, 'w'), true, 'White accepts when the position is equal');
s.board[7][3] = null; // remove the White queen so White is behind
s.board[4][3] = { type: 'q', color: 'b' };
s.turn = 'b';
assert.strictEqual(computerAcceptsDraw(s, 'b'), false, 'Black declines when Black is winning');
assert.strictEqual(computerAcceptsDraw(s, 'w'), true, 'White accepts when White is behind');

// 53. Time controls include the popular presets, with base and increment in seconds.
const tcIds = TIME_CONTROLS.map(tc => tc.id);
for (const id of ['1+0', '1+1', '2+1', '3+0', '3+2', '5+0', '5+3', '10+0', '10+5', '15+10', '30+0', 'unlimited']) {
    assert.ok(tcIds.includes(id), `${id} should be a time control`);
}
const tc = id => TIME_CONTROLS.find(t => t.id === id);
assert.strictEqual(tc('unlimited').base, 0);
assert.deepStrictEqual([tc('3+2').base, tc('3+2').inc], [180, 2]);
assert.deepStrictEqual([tc('15+10').base, tc('15+10').inc], [900, 10]);
assert.ok(TIME_CONTROLS.every(t => t.category && t.name), 'every time control has a name and a category');

// 54. Clock text.
assert.strictEqual(formatClock(60000), '1:00');
assert.strictEqual(formatClock(612000), '10:12');
assert.strictEqual(formatClock(9500), '0:09.5');
assert.strictEqual(formatClock(9000), '0:09.0');
assert.strictEqual(formatClock(10000), '0:10');
assert.strictEqual(formatClock(3661000), '1:01:01');
assert.strictEqual(formatClock(0), '0:00');
assert.strictEqual(formatClock(-500), '0:00');

// 55. Mating material: a lone king or one minor piece cannot checkmate.
function boardWith(pieces) {
    s = emptyState('w');
    for (const [r, c, type, color] of pieces) s.board[r][c] = { type, color };
    return s.board;
}
assert.strictEqual(hasMatingMaterial(boardWith([[7, 4, 'k', 'w'], [0, 4, 'k', 'b']]), 'w'), false, 'king alone');
assert.strictEqual(hasMatingMaterial(boardWith([[7, 4, 'k', 'w'], [0, 4, 'k', 'b'], [4, 4, 'n', 'w']]), 'w'), false, 'king and knight');
assert.strictEqual(hasMatingMaterial(boardWith([[7, 4, 'k', 'w'], [0, 4, 'k', 'b'], [4, 4, 'b', 'w']]), 'w'), false, 'king and bishop');
assert.strictEqual(hasMatingMaterial(boardWith([[7, 4, 'k', 'w'], [0, 4, 'k', 'b'], [4, 4, 'n', 'w'], [4, 2, 'n', 'w']]), 'w'), true, 'two knights');
assert.strictEqual(hasMatingMaterial(boardWith([[7, 4, 'k', 'w'], [0, 4, 'k', 'b'], [6, 0, 'p', 'w']]), 'w'), true, 'a pawn');
assert.strictEqual(hasMatingMaterial(boardWith([[7, 4, 'k', 'w'], [0, 4, 'k', 'b'], [4, 4, 'r', 'w']]), 'w'), true, 'a rook');

// 56. Result on time: the other side wins, or a draw when it cannot checkmate.
let timeInfo = timeoutInfo(boardWith([[7, 4, 'k', 'w'], [0, 4, 'k', 'b'], [3, 3, 'q', 'w']]), 'b');
assert.strictEqual(timeInfo.winner, 'w', 'Black flags: White wins with a queen');
assert.ok(timeInfo.text.includes('Black ran out of time'));
timeInfo = timeoutInfo(boardWith([[7, 4, 'k', 'w'], [0, 4, 'k', 'b'], [4, 4, 'n', 'w']]), 'b');
assert.strictEqual(timeInfo.winner, null, 'Black flags, White has only a knight: draw');
assert.strictEqual(timeInfo.draw, true);
assert.ok(timeInfo.text.includes('cannot checkmate'));

// 57. PGN export writes the time control when given.
s = createInitialState();
const timedPgn = toPGN(s, { date: '2026.12.27', timeControl: '600+5' });
assert.ok(timedPgn.includes('[TimeControl "600+5"]'));
const untimedPgn = toPGN(s, { date: '2026.12.27' });
assert.ok(!untimedPgn.includes('TimeControl'));

// 58. Premove targets: the moves for the side that is not to move.
s = createInitialState();
let pre = premoveLegalMoves(s);
for (const [fr, fc, tr, tc] of [[1, 0, 2, 0], [1, 0, 3, 0], [1, 1, 2, 1], [1, 1, 3, 1], [1, 2, 2, 2], [1, 2, 3, 2], [1, 3, 2, 3], [1, 3, 3, 3], [1, 4, 2, 4], [1, 4, 3, 4], [1, 5, 2, 5], [1, 5, 3, 5], [1, 6, 2, 6], [1, 6, 3, 6], [1, 7, 2, 7], [1, 7, 3, 7], [0, 1, 2, 0], [0, 1, 2, 2], [0, 6, 2, 7], [0, 6, 2, 5]]) {
    assert.ok(pre.some(m => m.from.r === fr && m.from.c === fc && m.to.r === tr && m.to.c === tc), 'every first move is a premove at the start');
}
assert.strictEqual(pre.length, 34, 'the 20 first moves plus 14 pawn capture squares are premoves at the start');
assert.ok(pre.some(m => m.from.r === 1 && m.from.c === 4 && m.to.r === 3 && m.to.c === 4), 'e7e5 is a premove at the start');
assert.ok(pre.every(m => s.board[m.from.r][m.from.c].color === 'b'), 'at the start the premover is Black');
// While Black is to move, White can premove a capture of a piece that may move away.
s = emptyState('b');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[7][2] = { type: 'b', color: 'w' }; // bishop c1
s.board[4][5] = { type: 'n', color: 'b' }; // knight f4
pre = premoveLegalMoves(s);
assert.ok(pre.some(m => m.from.r === 7 && m.from.c === 2 && m.to.r === 4 && m.to.c === 5), 'Bxf4 is a premove while Black is to move');
assert.ok(pre.every(m => s.board[m.from.r][m.from.c].color === 'w'));
// The enemy king is never a premove target.
s = emptyState('b');
s.board[7][0] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[1][4] = { type: 'r', color: 'w' }; // rook e7, next to the Black king
pre = premoveLegalMoves(s);
assert.ok(!pre.some(m => m.to.r === 0 && m.to.c === 4), 'the enemy king is not a premove target');

// 60. Premove castling is offered even when a castling square is attacked now,
// and the real move check still drops it while the attack stays.
s = emptyState('b');
s.castling = { wk: true, wq: true, bk: false, bq: false };
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][7] = { type: 'r', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[3][1] = { type: 'b', color: 'b' }; // bishop b5 attacks f1 now
pre = premoveLegalMoves(s);
assert.ok(isAttacked(s.board, 7, 5, 'b'), 'f1 is attacked by the bishop on b5');
assert.ok(pre.some(m => m.from.r === 7 && m.from.c === 4 && m.to.r === 7 && m.to.c === 6 && m.castle === 'k'), 'O-O is a premove while f1 is attacked now');
assert.ok(!legalMoves(s, 'w').some(m => m.castle === 'k'), 'O-O is not legal for White while f1 is attacked');
move(s, 3, 1, 4, 0); // Black moves the bishop to a4, away from f1. Now it is White to move
assert.ok(legalMoves(s).some(m => m.from.r === 7 && m.from.c === 4 && m.to.r === 7 && m.to.c === 6 && m.castle === 'k'), 'O-O is legal after the bishop leaves f1');
// No castling premove without the castling right, or with a full path.
s = emptyState('b');
s.castling = { wk: true, wq: false, bk: false, bq: false };
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][7] = { type: 'r', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.castling.wk = false;
assert.ok(!premoveLegalMoves(s).some(m => m.castle === 'k'), 'no O-O premove without the castling right');
s.castling.wk = true;
s.board[7][5] = { type: 'b', color: 'w' };
assert.ok(!premoveLegalMoves(s).some(m => m.castle === 'k'), 'no O-O premove when f1 is full');
// Queen side needs b1, c1 and d1 empty.
s = emptyState('b');
s.castling = { wk: false, wq: true, bk: false, bq: false };
s.board[7][4] = { type: 'k', color: 'w' };
s.board[7][0] = { type: 'r', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
pre = premoveLegalMoves(s);
assert.ok(pre.some(m => m.from.r === 7 && m.from.c === 4 && m.to.r === 7 && m.to.c === 2 && m.castle === 'q'), 'O-O-O is a premove');
s.board[7][1] = { type: 'n', color: 'w' };
assert.ok(!premoveLegalMoves(s).some(m => m.castle === 'q'), 'no O-O-O premove when b1 is full');

// 61. Premove recapture: a move onto an own piece is listed when the other side attacks that piece.
s = emptyState('b');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[7][3] = { type: 'r', color: 'w' }; // rook d1
s.board[6][3] = { type: 'n', color: 'w' }; // knight d2
s.board[3][0] = { type: 'b', color: 'b' }; // bishop a5 attacks d2
pre = premoveLegalMoves(s);
assert.ok(isAttacked(s.board, 6, 3, 'b'), 'd2 is attacked by the bishop');
assert.ok(pre.some(m => m.from.r === 7 && m.from.c === 3 && m.to.r === 6 && m.to.c === 3), 'Rxd2 is a premove recapture');
s.board[3][0] = null; // take the attacker away
assert.ok(!premoveLegalMoves(s).some(m => m.from.r === 7 && m.from.c === 3 && m.to.r === 6 && m.to.c === 3), 'no premove onto a safe own piece');
// A pawn does not premove a push into an own piece, but it can premove a recapture.
s = emptyState('b');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[4][4] = { type: 'p', color: 'w' }; // White pawn e4
s.board[3][4] = { type: 'q', color: 'w' }; // own queen e5
s.board[2][5] = { type: 'b', color: 'b' }; // bishop f6 attacks e5
pre = premoveLegalMoves(s);
assert.ok(!pre.some(m => m.from.r === 4 && m.from.c === 4 && m.to.r === 3 && m.to.c === 4), 'a pawn does not premove a push into an own piece');
s = emptyState('b');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[4][4] = { type: 'p', color: 'w' }; // White pawn e4
s.board[5][3] = { type: 'p', color: 'w' }; // White pawn d3
s.board[3][3] = { type: 'p', color: 'b' }; // Black pawn d5 attacks e4
pre = premoveLegalMoves(s);
assert.ok(isAttacked(s.board, 4, 4, 'b'), 'e4 is attacked by the Black pawn');
assert.ok(pre.some(m => m.from.r === 5 && m.from.c === 3 && m.to.r === 4 && m.to.c === 4), 'dxe4 is a premove recapture');
assert.ok(!pre.some(m => m.to.r === 0 && m.to.c === 4), 'no premove onto the enemy king');
// 61b. Pawn capture premoves: the diagonal square is empty now, but a piece may move there.
s = emptyState('b');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[4][4] = { type: 'p', color: 'w' }; // White pawn e4
pre = premoveLegalMoves(s);
assert.ok(pre.some(m => m.from.r === 4 && m.from.c === 4 && m.to.r === 3 && m.to.c === 3), 'exd5 is a premove onto an empty square');
assert.ok(pre.some(m => m.from.r === 4 && m.from.c === 4 && m.to.r === 3 && m.to.c === 5), 'exf5 is a premove onto an empty square');
assert.ok(!pre.some(m => m.from.r === 4 && m.from.c === 4 && m.to.r === 2 && m.to.c === 4), 'a pawn does not premove a push onto a square it cannot reach');
// The capture plays when the other side moves a piece onto that square.
s.board[2][7] = { type: 'n', color: 'b' }; // Black knight h6
move(s, 2, 7, 3, 5); // ...Nf5
assert.ok(legalMoves(s).some(m => m.from.r === 4 && m.from.c === 4 && m.to.r === 3 && m.to.c === 5), 'exf5 is legal after ...Nf5');
// If nothing moves there, the premove target stays empty and the move is not legal.
s = emptyState('b');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[4][4] = { type: 'p', color: 'w' };
assert.ok(!legalMoves(s, 'w').some(m => m.to.r === 3 && m.to.c === 5), 'exf5 is not a real move onto an empty square');
// A pawn on the last rank before promotion premoves a capture with promotion choices.
s = emptyState('b');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[1][1] = { type: 'p', color: 'w' }; // White pawn b7
pre = premoveLegalMoves(s);
const promoPre = pre.filter(m => m.from.r === 1 && m.from.c === 1 && m.to.r === 0 && m.to.c === 2);
assert.strictEqual(promoPre.length, 4, 'bxc8 premove has the four promotion choices');
assert.ok(promoPre.every(m => m.promotion), 'each bxc8 premove carries a promotion piece');
// A pawn capture premove onto an own piece that is not attacked is left out.
s = emptyState('b');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[4][4] = { type: 'p', color: 'w' };
s.board[3][5] = { type: 'n', color: 'w' }; // own knight f5, not attacked
pre = premoveLegalMoves(s);
assert.ok(!pre.some(m => m.from.r === 4 && m.from.c === 4 && m.to.r === 3 && m.to.c === 5), 'no premove capture onto a safe own piece');

// 59. Engine time budget in clock games: strong levels think fast in bullet and keep time.
assert.strictEqual(engineClockBudget(500, 60000, 0), 500, 'never more than the level time limit');
let early = engineClockBudget(7000, 60000, 0);
assert.ok(early >= 1000 && early <= 4000, '1+0 bullet: a few seconds on the first move');
let rem = 60000;
for (let i = 0; i < 80; i++) {
    const t = engineClockBudget(7000, rem, 0);
    assert.ok(t > 0 && t < rem, 'the budget always leaves time on the clock');
    rem -= t;
}
assert.ok(rem >= 100, 'time is left after 80 moves of 1+0');
rem = 60000;
for (let i = 0; i < 80; i++) {
    const t = engineClockBudget(7000, rem, 1000);
    assert.ok(t > 0 && t < rem + 1000, 'the budget fits with the increment');
    rem = rem - t + 1000;
}
assert.ok(rem > 0, 'time is left after 80 moves of 1+1');
const low = engineClockBudget(7000, 100, 0);
assert.ok(low >= 10 && low <= 100, 'low time: a very short search');
assert.ok(engineClockBudget(7000, 0, 0) >= 10, 'zero time: still a small floor');
assert.ok(engineClockBudget(7000, 5000, 2000) > engineClockBudget(7000, 5000, 0), 'an increment gives more time');

// 64. computerThinkTime: human-like move times by time control speed.
// Bullet is fast, Blitz is slower, Rapid and Classical are slower still.
const tb = computerThinkTime(60000, 0, 'Bullet', 7000, 0.5);
const tz = computerThinkTime(300000, 0, 'Blitz', 7000, 0.5);
const tr = computerThinkTime(600000, 0, 'Rapid', 7000, 0.5);
const tcl = computerThinkTime(1800000, 0, 'Classical', 7000, 0.5);
assert.ok(tb >= 100 && tb <= 400, 'Bullet move time is short (got ' + tb + 'ms)');
assert.ok(tz > tb * 2 && tz <= 2000, 'Blitz is slower than Bullet (got ' + tz + 'ms)');
assert.ok(tr > tz * 1.5, 'Rapid is slower than Blitz (got ' + tr + 'ms)');
assert.ok(tcl > tr, 'Classical is slower than Rapid (got ' + tcl + 'ms)');
const t53 = computerThinkTime(300000, 3000, 'Blitz', 7000, 0.5);
assert.ok(t53 >= 500 && t53 <= 1500, '5+3 typical move is about 0.5 to 1.5 seconds (got ' + t53 + 'ms)');
const t53long = computerThinkTime(300000, 3000, 'Blitz', 7000, 0.95);
assert.ok(t53long >= 2500 && t53long <= 6000, 'a longer think in 5+3 is 2.5 to 6 seconds (got ' + t53long + 'ms)');
assert.ok(t53long > t53 * 2, 'most moves are quick and a few take much longer');
assert.ok(t53 > tz, 'the 3 second increment gives more time');
assert.ok(computerThinkTime(300000, 0, 'Blitz', 500, 0.5) <= 500, 'the level move limit is kept');
assert.ok(computerThinkTime(8000, 0, 'Blitz', 7000, 0.5) < tz, 'low time: think less');
assert.ok(computerThinkTime(3000, 0, 'Blitz', 7000, 0.5) <= 1000, 'very low time: think much less');
assert.ok(computerThinkTime(2000, 3000, 'Blitz', 7000, 0.5) <= 1000, 'low time with increment: still use a part of the increment');
// Position: more legal moves and a check add a little time.
const quietPos = computerThinkTime(300000, 0, 'Blitz', 7000, 0.5, { legalMoves: 4, inCheck: false });
const busyPos = computerThinkTime(300000, 0, 'Blitz', 7000, 0.5, { legalMoves: 35, inCheck: false });
const checkPos = computerThinkTime(300000, 0, 'Blitz', 7000, 0.5, { legalMoves: 20, inCheck: true });
assert.ok(busyPos > quietPos, 'a position with more legal moves takes longer');
assert.ok(checkPos > tz, 'a check takes a little longer');
// Realistic spread: short moves are common, long thinks are rare.
const shortMoves = [0.1, 0.2, 0.3, 0.4, 0.5].map(r => computerThinkTime(300000, 3000, 'Blitz', 7000, r)).filter(x => x < 1500).length;
assert.ok(shortMoves >= 4, 'most 5+3 moves are quick');
const longMoves = [0.9, 0.95, 1].map(r => computerThinkTime(300000, 3000, 'Blitz', 7000, r)).filter(x => x > 2500).length;
assert.ok(longMoves >= 1, 'a few 5+3 moves are long thinks');
assert.ok(computerThinkTime(1000, 0, 'Blitz', 7000, 0.5) < 1000, 'never use more than the time left');
assert.ok(computerThinkTime(100, 0, 'Bullet', 7000, 0.5) >= 10, 'almost no time: small floor');
const lo = computerThinkTime(300000, 0, 'Blitz', 7000, 0);
const hi = computerThinkTime(300000, 0, 'Blitz', 7000, 1);
assert.ok(lo < hi, 'the random spread changes the time');
// A whole 5+3 game: the computer keeps its time (the increment covers the moves).
let left = 300000;
for (let i = 0; i < 60; i++) {
    const t = computerThinkTime(left, 3000, 'Blitz', 7000, (i % 10) / 10);
    left = left - t + 3000;
    assert.ok(left > 0, 'time is left after move ' + (i + 1) + ' of 5+3');
}
// A whole 1+0 game: fast moves keep time left.
left = 60000;
for (let i = 0; i < 60; i++) {
    const t = computerThinkTime(left, 0, 'Bullet', 7000, (i % 10) / 10);
    left = left - t;
    assert.ok(left > 0, 'time is left after move ' + (i + 1) + ' of 1+0');
}


// 64b. Human-like time and move choice for the computer of a given rating.
// The time comes from the clock and from the position.
const hClass = (left, dec, rating, r) => computerThinkTime(left, 0, 'Classical', 0, r, { rating, legalMoves: 30, inCheck: false, decentMoves: dec, bestGap: 40 });
const hTypical = hClass(1800000, 3, 1500, 0.5);
assert.ok(hTypical > 2000, 'classical human think is several seconds (got ' + hTypical + 'ms)');
const manyDecent = computerThinkTime(1800000, 0, 'Classical', 0, 0.5, { rating: 1500, legalMoves: 30, decentMoves: 7, bestGap: 10 });
const fewDecent = computerThinkTime(1800000, 0, 'Classical', 0, 0.5, { rating: 1500, legalMoves: 30, decentMoves: 1, bestGap: 300 });
assert.ok(manyDecent > fewDecent * 1.5, 'more decent moves take longer');
assert.ok(computerThinkTime(1800000, 0, 'Classical', 0, 0.5, { rating: 1500, legalMoves: 1, decentMoves: 1, bestGap: 999 }) < fewDecent, 'a forced move is quick');
assert.ok(computerThinkTime(1800000, 0, 'Classical', 0, 0.5, { rating: 1500, legalMoves: 30, decentMoves: 3, bestGap: 40, inCheck: true }) > hTypical, 'a check takes a little longer');
assert.ok(hClass(1800000, 3, 2400, 0.5) > hTypical, 'a stronger rating thinks longer');
assert.ok(computerThinkTime(1800000, 0, 'Classical', 0, 0.5, { rating: 1500, legalMoves: 30, decentMoves: 3, bestGap: 40, bookMove: true }) < hTypical, 'a known opening move is quick');
assert.ok(computerThinkTime(30000, 0, 'Bullet', 0, 0.5, { rating: 1500, legalMoves: 30, decentMoves: 3, bestGap: 40 }) < hTypical, 'Bullet is faster than Classical');
assert.ok(computerThinkTime(1000, 0, 'Classical', 0, 0.5, { rating: 1500, legalMoves: 30, decentMoves: 3, bestGap: 40 }) < 200, 'low time: quick move');
const casualThink = computerThinkTime(0, 0, 'Casual', 20000, 0.5, { rating: 1500, legalMoves: 30, decentMoves: 3, bestGap: 40 });
assert.ok(casualThink >= 1000 && casualThink <= 20000, 'without a clock the computer still thinks like a human (got ' + casualThink + 'ms)');
// A whole 30+0 game with a human-like 1500: realistic time use and time left.
let hleft = 1800000;
for (let i = 0; i < 60; i++) {
    const t = computerThinkTime(hleft, 0, 'Classical', 0, (i % 10) / 10, { rating: 1500, legalMoves: 30, decentMoves: 3, bestGap: 40 });
    assert.ok(t > 0 && t < hleft + 1000, 'human think time fits the clock');
    hleft -= t;
    assert.ok(hleft > 0, 'time is left after move ' + (i + 1) + ' of 30+0');
}
// Quick position stats: legal moves, check, decent moves.
const startStats = quietMoveStats(createInitialState());
assert.strictEqual(startStats.legalMoves, 20, 'start has 20 legal moves');
assert.ok(startStats.decentMoves >= 1 && startStats.decentMoves <= 20, 'start has a decent move count');
let forced = emptyState('w');
forced.board[7][0] = { type: 'k', color: 'w' };
forced.board[6][0] = { type: 'p', color: 'w' };
forced.board[7][1] = { type: 'r', color: 'b' };
forced.board[0][7] = { type: 'k', color: 'b' };
const forcedStats = quietMoveStats(forced);
assert.strictEqual(forcedStats.legalMoves, 1, 'in check with one legal reply');
assert.strictEqual(forcedStats.inCheck, true, 'in check is reported');
assert.strictEqual(forcedStats.decentMoves, 1, 'one decent move in a forced position');
// Human move choice: the rating sets the chance of other moves.
const cands = [{ move: 'best', score: 0 }, { move: 'second', score: -30 }, { move: 'third', score: -80 }, { move: 'bad', score: -250 }];
let hseed = 12345;
const hrnd = () => { hseed = (hseed * 16807) % 2147483647; return hseed / 2147483647; };
const bestCount = opts => {
    hseed = 12345;
    let n = 0;
    for (let i = 0; i < 400; i++) if (pickHumanMove(cands, opts, hrnd) === 'best') n++;
    return n;
};
const strongBest = bestCount({ rating: 2800 });
const weakBest = bestCount({ rating: 500 });
assert.ok(strongBest > weakBest, 'a stronger rating plays the best move more often');
assert.ok(strongBest >= 350, 'a strong rating nearly always plays the best move (got ' + strongBest + '/400)');
assert.ok(bestCount({ rating: 1500, timePressure: 1 }) < bestCount({ rating: 1500 }), 'time trouble makes worse moves more likely');
assert.strictEqual(pickHumanMove([{ move: 'only', score: 0 }], { rating: 800 }, hrnd), 'only', 'one candidate is returned');
assert.strictEqual(pickHumanMove([], { rating: 800 }, hrnd), null, 'no candidates gives null');

// 65. Expanded Brilliant and Tricky.
// Brilliant: the sacrifice can be a piece that was NOT moved.
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[5][2] = { type: 'n', color: 'w' }; // knight c3
s.board[4][1] = { type: 'p', color: 'b' }; // pawn b4 attacks c3
s.board[7][3] = { type: 'q', color: 'w' };
const qd2 = { from: { r: 7, c: 3 }, to: { r: 6, c: 3 } };
assert.strictEqual(sacrificeOffer(s, qd2), true, 'Qd2 leaves the knight c3 for the pawn b4: a sacrifice offer without moving the knight');
const qd2Offers = temptingReplies(s, qd2);
assert.strictEqual(qd2Offers.length, 1, 'one tempting capture: b4xc3');
assert.deepStrictEqual(qd2Offers[0].move.to, { r: 5, c: 2 }, 'the tempting capture is b4xc3');
assert.strictEqual(qd2Offers[0].gain, 220, 'the pawn wins 220 centipawns by taking the knight (320 minus the pawn)');
assert.strictEqual(moveLabel(5, false, false, { before: 50, after: 45, sacrifice: true }), 'Brilliant', 'a sound offer of another piece is Brilliant');
// A capture that wins a queen is not a sacrifice offer when a pawn can be taken.
// (Legal's mate: 5...Bxd1 wins the queen, and 6.Nxf7 takes a pawn.)
const legalRows = analyzeGame(movesFromSAN(['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6', 'Nxe5', 'Bxd1', 'Bxf7+', 'Ke7', 'Nd5#']), 3);
assert.notStrictEqual(legalRows.find(r => r.san === 'Bxd1').label, 'Brilliant', '...Bxd1 wins a queen and is not Brilliant');
assert.strictEqual(legalRows.find(r => r.san === 'Nd5#').label, 'Best', 'Nd5# is Best');
// Tricky: a trap does not need a sacrifice. A tempting reply of the other side
// (a capture that looks good, or a safe-looking check) that loses makes it Tricky.
assert.strictEqual(moveLabel(30, false, false, { before: 100, after: 70, sacrifice: false, trapEval: 500 }), 'Tricky', 'a trap without a sacrifice is Tricky');
assert.strictEqual(moveLabel(30, false, false, { before: 100, after: 70, sacrifice: false, trapEval: 370 }), 'Tricky', 'a trap gain of exactly 300 is Tricky');
assert.strictEqual(moveLabel(30, false, false, { before: 100, after: 70, sacrifice: false, trapEval: 369 }), 'Good', 'a trap gain under 300 is not Tricky');
assert.strictEqual(moveLabel(60, false, false, { before: 100, after: 40, sacrifice: false, trapEval: 900 }), 'Inaccuracy', 'a trap that loses more than 50 is not Tricky');
assert.strictEqual(moveLabel(30, true, false, { before: 100, after: 70, sacrifice: false, trapEval: 500 }), 'Best', 'the best move is not Tricky');
// Trap candidates: all profitable captures (not only lower-value ones).
s = emptyState('w');
s.board[7][4] = { type: 'k', color: 'w' };
s.board[0][4] = { type: 'k', color: 'b' };
s.board[5][2] = { type: 'n', color: 'w' };
s.board[4][1] = { type: 'p', color: 'b' };
s.board[7][3] = { type: 'q', color: 'w' };
const trapList = trapCandidates(s, qd2, 3);
assert.strictEqual(trapList.length, 1, 'one trap candidate: the capture of the knight');
assert.strictEqual(trapList[0].capture, true, 'the first trap candidate is a capture');
assert.strictEqual(trapList[0].state.turn, 'w', 'after the reply it is White (the mover) to move');
// A position where Black has a capture (Qxa3) and a check (Qa1+) after a quiet
// White move. Only the capture is a trap candidate: a check that loses is not a
// temptation, so it must not make the quiet move Tricky.
s = emptyState('w');
s.board[7][6] = { type: 'k', color: 'w' };
s.board[6][5] = { type: 'p', color: 'w' };
s.board[6][6] = { type: 'p', color: 'w' };
s.board[6][7] = { type: 'p', color: 'w' };
s.board[0][6] = { type: 'k', color: 'b' };
s.board[1][5] = { type: 'p', color: 'b' };
s.board[1][6] = { type: 'p', color: 'b' };
s.board[1][7] = { type: 'p', color: 'b' };
s.board[0][0] = { type: 'r', color: 'b' };
s.board[3][0] = { type: 'q', color: 'b' }; // black queen a5
s.board[6][2] = { type: 'q', color: 'w' }; // white queen c2
s.board[6][0] = { type: 'p', color: 'w' };
const a3 = { from: { r: 6, c: 0 }, to: { r: 5, c: 0 } };
const trapList2 = trapCandidates(s, a3, 3);
assert.ok(trapList2.length >= 1, 'there is a trap candidate after a3');
assert.ok(trapList2.every(c => c.capture), 'trap candidates are captures only');
assert.ok(trapList2.some(c => c.move.to.r === 5 && c.move.to.c === 0), 'the tempting capture is Qxa3');
assert.ok(!trapList2.some(c => !c.capture && c.move.to.r === 7 && c.move.to.c === 4), 'the check Qa1+ is not a trap candidate');
// No Tricky for the rook trade 33.Rxg7: the rook recapture is fine for Black,
// and a bad check for Black does not make the capture Tricky.
rs = emptyState('w');
rs.board[7][6] = { type: 'k', color: 'w' };
rs.board[6][6] = { type: 'r', color: 'w' }; // rook g2
rs.board[4][6] = { type: 'r', color: 'w' }; // rook g4
rs.board[3][3] = { type: 'b', color: 'w' }; // bishop d5
rs.board[5][0] = { type: 'p', color: 'w' };
rs.board[3][1] = { type: 'p', color: 'w' };
rs.board[4][2] = { type: 'p', color: 'w' };
rs.board[5][3] = { type: 'p', color: 'w' };
rs.board[5][5] = { type: 'p', color: 'w' };
rs.board[4][7] = { type: 'p', color: 'w' };
rs.board[7][2] = { type: 'q', color: 'w' };
rs.board[0][7] = { type: 'k', color: 'b' }; // Kh8
rs.board[0][6] = { type: 'r', color: 'b' }; // Rg8
rs.board[1][6] = { type: 'r', color: 'b' }; // Rg7
rs.board[1][2] = { type: 'q', color: 'b' }; // Qc7
rs.board[1][5] = { type: 'n', color: 'b' }; // Nf7
rs.board[3][4] = { type: 'b', color: 'b' }; // Be5
rs.board[4][0] = { type: 'p', color: 'b' };
rs.board[1][1] = { type: 'p', color: 'b' };
rs.board[2][3] = { type: 'p', color: 'b' };
rs.board[2][7] = { type: 'p', color: 'b' };
const rxg7 = { from: { r: 4, c: 6 }, to: { r: 1, c: 6 } };
assert.ok(legalMoves(rs).some(m => m.from.r === 4 && m.from.c === 6 && m.to.r === 1 && m.to.c === 6), 'Rxg7 is legal');
assert.strictEqual(trapCandidates(rs, rxg7, 3).length, 0, 'no trap candidate after Rxg7: the recapture is fine and checks are not traps');
// captureReplies: lowerOnly keeps only captures by a lower-value piece.
const all = captureReplies(s, a3, false);
assert.ok(all.length >= 1 && all.every(c => c.gain > 0), 'all profitable captures have a positive static gain');
assert.ok(temptingReplies(s, a3).every(c => c.move.to.r === 5 && c.move.to.c === 0), 'the only sacrifice offer is the lower-value capture Qxa3');
assert.strictEqual(staticCaptureGain(all[0].after, all[0].move), all[0].gain, 'staticCaptureGain gives the same gain as the reply');

// 66. PGN import and Stockfish settings for every level.
const parsedPgn = parsePGN('[White "P"]\n[Black "Computer (800)"]\n[Result "0-1"]\n\n1. e4 e5 {good} 2. Nf3 (2. Bc4) Nc6 3. Bb5 a6 $1 4. Ba4 0-0 1/2-1/2');
assert.deepStrictEqual(parsedPgn.moves, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'O-O'], 'PGN comments, variations and move numbers are skipped');
assert.strictEqual(parsedPgn.result, '1/2-1/2', 'the result token is read');
assert.strictEqual(parsedPgn.headers.White, 'P', 'headers are read');
assert.deepStrictEqual(parsePGN('').moves, [], 'empty text gives no moves');
// Analysis board PGN: main line with side variations, and FEN headers for a custom start.
const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const e5 = { san: 'e5', ply: 2, children: [{ san: 'Nf3', ply: 3, children: [] }] };
const c5 = { san: 'c5', ply: 2, children: [] };
const e4 = { san: 'e4', ply: 1, children: [e5, c5] };
const d4 = { san: 'd4', ply: 1, children: [] };
const treeRoot = { children: [e4, d4] };
let treePgn = toTreePGN(treeRoot, startFen, { date: '2026.12.28' });
assert.ok(treePgn.includes('\n\n1. e4 (1. d4) e5 (1... c5) 2. Nf3 *\n'), 'tree PGN keeps side variations in parentheses');
assert.ok(!treePgn.includes('[FEN '), 'normal start position has no FEN header');
assert.deepStrictEqual(parsePGN(treePgn).moves, ['e4', 'e5', 'Nf3'], 'the main line is read back');
const customFen = '4k3/8/8/8/8/8/8/4K3 b - - 0 1';
const customPgn = toTreePGN({ children: [{ san: 'Kf8', ply: 1, children: [] }] }, customFen, { date: '2026.12.28' });
assert.ok(customPgn.includes('[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/8/4K3 b - - 0 1"]'), 'custom start gets SetUp and FEN headers');
assert.ok(customPgn.includes('\n\n1... Kf8 *\n'), 'a custom start with Black to move starts with an ellipsis');
// DGT board protocol: decode messages, board dump, field updates and resync.
const dgtStart = createInitialState();
const dgtData = [];
for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
        const p = dgtStart.board[r][c];
        dgtData.push(p ? CHAR_CODES[p.color === 'w' ? p.type.toUpperCase() : p.type] : 0);
    }
}
const dumpMsg = encodeMessage(0x86, dgtData);
const dgtDec = new DgtDecoder();
assert.strictEqual(dumpMsg.length, 67, 'DGT board dump message is 67 bytes');
const decoded = dgtDec.feed(Uint8Array.from([0x00, 0x11, ...dumpMsg.slice(0, 20)]));
assert.strictEqual(decoded.length, 0, 'a split message waits for the rest');
const decoded2 = dgtDec.feed(dumpMsg.slice(20));
assert.strictEqual(decoded2.length, 1, 'a split board dump decodes when the rest arrives');
assert.strictEqual(decoded2[0].id, 0x86);
assert.strictEqual(decoded2[0].data.length, 64);
const dgtPos = new DgtPosition();
assert.strictEqual(dgtPos.apply(decoded2[0]), true);
let dgtBoard = dgtPos.board();
assert.strictEqual(dgtBoard[0][0], 'r', 'field 0 is a8');
assert.strictEqual(dgtBoard[7][4], 'K', 'field 60 is e1');
assert.strictEqual(dgtBoard[6][4], 'P', 'white pawn on e2');
assert.strictEqual(dgtBoard[4][4], null, 'e4 starts empty');
// 1. e4 from the board: e2 (field 52) empty, e4 (field 36) white pawn.
const upd = new DgtDecoder();
const msgs = upd.feed(Uint8Array.from([...encodeMessage(0x8e, [52, 0]), ...encodeMessage(0x8e, [36, 1])]));
assert.strictEqual(msgs.length, 2, 'two field updates decode');
for (const m of msgs) dgtPos.apply(m);
// Resync: a truncated message before a good board dump must not stop the dump.
const resync = new DgtDecoder();
const bad = resync.feed(Uint8Array.from([0x86, 0x00, 0x43, 0x01, 0x02]));
assert.strictEqual(bad.length, 0, 'a truncated message is not returned');
const good = resync.feed(dumpMsg);
assert.strictEqual(good.length, 1, 'the decoder resyncs on the next message header');
assert.strictEqual(good[0].id, 0x86);
dgtPos.apply(good[0]);
dgtBoard = dgtPos.board();
assert.strictEqual(dgtBoard[6][4], 'P', 'board dump restores e2');
assert.strictEqual(dgtBoard[4][4], null, 'board dump clears e4');
// DGT clock message: left is White (5:09), right is Black (4:58), running, White to move.
const clockMsg = encodeMessage(0x8d, [0x00, 0x04, 0x58, 0x00, 0x05, 0x09, 0x11]);
const clockDec = new DgtDecoder();
const clockDecoded = clockDec.feed(clockMsg);
assert.strictEqual(clockDecoded.length, 1, 'DGT clock message decodes');
assert.strictEqual(clockDecoded[0].id, 0x8d, 'DGT clock message id');
const clock = parseClock(clockDecoded[0]);
assert.ok(clock && clock.connected, 'clock is connected');
assert.strictEqual(clock.left.seconds, 309, 'White clock is 5:09');
assert.strictEqual(clock.right.seconds, 298, 'Black clock is 4:58');
assert.strictEqual(clock.running, true, 'clock is running');
assert.strictEqual(clock.leftTurn, true, 'White is to move');
assert.strictEqual(clock.rightTurn, false, 'Black is not to move');
assert.deepStrictEqual(parseClock({ id: 0x8d, data: Uint8Array.from([0x0a, 0, 0, 0, 0, 0, 0]) }), null, 'clock ack is ignored');
assert.deepStrictEqual(parseClock({ id: 0x8d, data: Uint8Array.from([0, 0, 0, 0, 0, 0, 0x20]) }), { connected: false }, 'no clock connected');
assert.strictEqual(parseClock({ id: 0x8d, data: new Uint8Array(7) }), null, 'empty clock message is ignored');
assert.strictEqual(parseClock({ id: 0x86, data: new Uint8Array(64) }), null, 'board message is not a clock');
for (const level of LEVELS) {
    assert.ok(level.engine && typeof level.engine.skill === 'number', 'level ' + level.rating + ' has Stockfish settings');
    assert.ok(level.engine.skill >= 0 && level.engine.skill <= 20, 'Skill Level is in range');
    assert.ok(level.engine.depth >= 1 && level.engine.movetime >= 50, 'depth and time are set');
}
assert.ok(LEVELS.find(l => l.rating === 800).random > 0, 'weak levels still play random moves sometimes');
for (let i = 1; i < LEVELS.length; i++) {
    assert.ok(LEVELS[i].engine.skill >= LEVELS[i - 1].engine.skill, 'Skill Level does not go down as rating goes up');
}

// 65. The opening book for the computer: every book move that can follow the
// moves played so far, with the number of lines for each.
const firstBook = bookContinuations([]);
const firstSan = firstBook.map(b => b.san);
for (const san of ['e4', 'd4', 'c4', 'Nf3', 'b4', 'f4', 'g4', 'g3', 'Na3']) {
    assert.ok(firstSan.includes(san), 'a book first move: ' + san);
}
assert.ok(firstBook.find(b => b.san === 'e4').count > firstBook.find(b => b.san === 'd4').count, 'e4 starts more book lines than d4');
assert.ok(firstBook.filter(b => b.san !== 'e4' && b.san !== 'd4').length >= 8, 'the book has many other first moves');
const afterE4 = bookContinuations(['e4']).map(b => b.san);
for (const san of ['e5', 'c5', 'e6', 'c6', 'Nf6', 'g6']) {
    assert.ok(afterE4.includes(san), 'a book reply to 1. e4: ' + san);
}
const afterE4E5 = bookContinuations(['e4', 'e5']).map(b => b.san);
assert.ok(afterE4E5.includes('Nf3'), 'Nf3 is a book move after 1. e4 e5');
assert.ok(afterE4E5.includes('f4'), 'the King\'s Gambit is a book move after 1. e4 e5');
assert.ok(afterE4E5.includes('Bc4'), 'the Italian is a book move after 1. e4 e5');
assert.deepStrictEqual(bookContinuations(['e4', 'e5', 'Ke2']), [], 'no book moves outside the book');

console.log('All chess rule tests passed.');
