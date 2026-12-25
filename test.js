// Small Node test for the chess rules.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

// The rules live inside index.html in the script tag with id "chess-rules".
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const match = html.match(/<script id="chess-rules">([\s\S]*?)<\/script>/);
if (!match) throw new Error('Could not find the chess rules in index.html');
const rulesModule = { exports: {} };
new Function('module', match[1])(rulesModule);
const {
    createInitialState, legalMoves, makeMove, getStatus, isKingInCheck, findKing
} = rulesModule.exports;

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

console.log('All chess rule tests passed.');
