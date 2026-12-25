// Simple two-player chess rules.
// Board: 8x8 array. Row 0 is rank 8 (Black's back rank). Column 0 is file a.
// A piece is an object: { type: 'p'|'n'|'b'|'r'|'q'|'k', color: 'w'|'b' }.
// A null square is empty.

const FILES = 'abcdefgh';

function inside(r, c) {
    return r >= 0 && r < 8 && c >= 0 && c < 8;
}

function cloneBoard(board) {
    return board.map(row => row.map(p => p ? { type: p.type, color: p.color } : null));
}

function createInitialBoard() {
    const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
    const board = [];
    for (let r = 0; r < 8; r++) board.push([null, null, null, null, null, null, null, null]);
    for (let c = 0; c < 8; c++) {
        board[0][c] = { type: back[c], color: 'b' };
        board[1][c] = { type: 'p', color: 'b' };
        board[6][c] = { type: 'p', color: 'w' };
        board[7][c] = { type: back[c], color: 'w' };
    }
    return board;
}

function createInitialState() {
    return {
        board: createInitialBoard(),
        turn: 'w',
        castling: { wk: true, wq: true, bk: true, bq: true },
        enPassant: null, // { r, c } square that can be captured by en passant
        halfmove: 0,
        fullmove: 1,
        history: []
    };
}

function findKing(board, color) {
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const p = board[r][c];
            if (p && p.type === 'k' && p.color === color) return { r, c };
        }
    }
    return null;
}

// True if `color`'s king is attacked by the other side on this board.
function isKingInCheck(board, color) {
    const king = findKing(board, color);
    if (!king) return false;
    const enemy = color === 'w' ? 'b' : 'w';

    // Pawns
    const pawnDir = color === 'w' ? -1 : 1; // enemy pawns that attack the king sit one row "ahead"
    for (const dc of [-1, 1]) {
        const r = king.r + pawnDir;
        const c = king.c + dc;
        if (inside(r, c)) {
            const p = board[r][c];
            if (p && p.color === enemy && p.type === 'p') return true;
        }
    }

    // Knights
    const knightMoves = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
    for (const [dr, dc] of knightMoves) {
        const r = king.r + dr, c = king.c + dc;
        if (inside(r, c)) {
            const p = board[r][c];
            if (p && p.color === enemy && p.type === 'n') return true;
        }
    }

    // King
    for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const r = king.r + dr, c = king.c + dc;
            if (inside(r, c)) {
                const p = board[r][c];
                if (p && p.color === enemy && p.type === 'k') return true;
            }
        }
    }

    // Sliding pieces: rook/queen on lines, bishop/queen on diagonals
    const lines = [
        { dirs: [[-1, 0], [1, 0], [0, -1], [0, 1]], types: ['r', 'q'] },
        { dirs: [[-1, -1], [-1, 1], [1, -1], [1, 1]], types: ['b', 'q'] }
    ];
    for (const line of lines) {
        for (const [dr, dc] of line.dirs) {
            let r = king.r + dr, c = king.c + dc;
            while (inside(r, c)) {
                const p = board[r][c];
                if (p) {
                    if (p.color === enemy && line.types.includes(p.type)) return true;
                    break;
                }
                r += dr;
                c += dc;
            }
        }
    }
    return false;
}

// All pseudo-legal moves for the piece on square (r, c). Ignores check.
function pseudoMovesForPiece(state, r, c) {
    const board = state.board;
    const piece = board[r][c];
    if (!piece) return [];
    const moves = [];
    const add = (tr, tc, extra) => {
        if (!inside(tr, tc)) return false;
        const target = board[tr][tc];
        if (target && target.color === piece.color) return false;
        moves.push(Object.assign({ from: { r, c }, to: { r: tr, c: tc } }, extra || {}));
        return !target;
    };

    if (piece.type === 'p') {
        const dir = piece.color === 'w' ? -1 : 1;
        const startRow = piece.color === 'w' ? 6 : 1;
        const promoRow = piece.color === 'w' ? 0 : 7;

        // Forward one
        if (inside(r + dir, c) && !board[r + dir][c]) {
            if (r + dir === promoRow) {
                for (const p of ['q', 'r', 'b', 'n']) {
                    moves.push({ from: { r, c }, to: { r: r + dir, c }, promotion: p });
                }
            } else {
                moves.push({ from: { r, c }, to: { r: r + dir, c } });
            }
            // Forward two from start
            if (r === startRow && !board[r + dir * 2][c]) {
                moves.push({ from: { r, c }, to: { r: r + dir * 2, c }, double: true });
            }
        }

        // Captures
        for (const dc of [-1, 1]) {
            const tr = r + dir, tc = c + dc;
            if (!inside(tr, tc)) continue;
            const target = board[tr][tc];
            const isEnPassant = !target && state.enPassant &&
                state.enPassant.r === tr && state.enPassant.c === tc;
            if (target && target.color !== piece.color) {
                if (tr === promoRow) {
                    for (const p of ['q', 'r', 'b', 'n']) {
                        moves.push({ from: { r, c }, to: { r: tr, c: tc }, promotion: p });
                    }
                } else {
                    moves.push({ from: { r, c }, to: { r: tr, c: tc } });
                }
            } else if (isEnPassant) {
                moves.push({ from: { r, c }, to: { r: tr, c: tc }, enPassant: true });
            }
        }
        return moves;
    }

    if (piece.type === 'n') {
        for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [2, -1], [2, 1], [1, -2], [1, 2]]) {
            add(r + dr, c + dc);
        }
        return moves;
    }

    if (piece.type === 'k') {
        for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
                if (dr === 0 && dc === 0) continue;
                add(r + dr, c + dc);
            }
        }
        // Castling
        const enemy = piece.color === 'w' ? 'b' : 'w';
        const homeRow = piece.color === 'w' ? 7 : 0;
        if (r === homeRow && c === 4 && !isKingInCheck(board, piece.color)) {
            const kingSideKey = piece.color === 'w' ? 'wk' : 'bk';
            const queenSideKey = piece.color === 'w' ? 'wq' : 'bq';
            const rook = piece.color === 'w' ? 'r' : 'r';
            if (state.castling[kingSideKey] &&
                !board[homeRow][5] && !board[homeRow][6] &&
                board[homeRow][7] && board[homeRow][7].type === rook && board[homeRow][7].color === piece.color &&
                !isAttacked(board, homeRow, 5, enemy) && !isAttacked(board, homeRow, 6, enemy)) {
                moves.push({ from: { r, c }, to: { r: homeRow, c: 6 }, castle: 'k' });
            }
            if (state.castling[queenSideKey] &&
                !board[homeRow][1] && !board[homeRow][2] && !board[homeRow][3] &&
                board[homeRow][0] && board[homeRow][0].type === rook && board[homeRow][0].color === piece.color &&
                !isAttacked(board, homeRow, 3, enemy) && !isAttacked(board, homeRow, 2, enemy)) {
                moves.push({ from: { r, c }, to: { r: homeRow, c: 2 }, castle: 'q' });
            }
        }
        return moves;
    }

    const dirs = [];
    if (piece.type === 'r' || piece.type === 'q') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
    if (piece.type === 'b' || piece.type === 'q') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
    for (const [dr, dc] of dirs) {
        let tr = r + dr, tc = c + dc;
        while (inside(tr, tc)) {
            const target = board[tr][tc];
            if (target && target.color === piece.color) break;
            moves.push({ from: { r, c }, to: { r: tr, c: tc } });
            if (target) break;
            tr += dr;
            tc += dc;
        }
    }
    return moves;
}

// True if square (r, c) is attacked by any piece of color `byColor`.
function isAttacked(board, r, c, byColor) {
    // Pawns
    const pawnSourceRow = byColor === 'w' ? r + 1 : r - 1; // white pawns attack upward (row-1)
    for (const dc of [-1, 1]) {
        const pc = c + dc;
        if (inside(pawnSourceRow, pc)) {
            const p = board[pawnSourceRow][pc];
            if (p && p.color === byColor && p.type === 'p') return true;
        }
    }
    // Knights
    for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [2, -1], [2, 1], [1, -2], [1, 2]]) {
        const rr = r + dr, cc = c + dc;
        if (inside(rr, cc)) {
            const p = board[rr][cc];
            if (p && p.color === byColor && p.type === 'n') return true;
        }
    }
    // King
    for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const rr = r + dr, cc = c + dc;
            if (inside(rr, cc)) {
                const p = board[rr][cc];
                if (p && p.color === byColor && p.type === 'k') return true;
            }
        }
    }
    // Sliding pieces
    const lines = [
        { dirs: [[-1, 0], [1, 0], [0, -1], [0, 1]], types: ['r', 'q'] },
        { dirs: [[-1, -1], [-1, 1], [1, -1], [1, 1]], types: ['b', 'q'] }
    ];
    for (const line of lines) {
        for (const [dr, dc] of line.dirs) {
            let rr = r + dr, cc = c + dc;
            while (inside(rr, cc)) {
                const p = board[rr][cc];
                if (p) {
                    if (p.color === byColor && line.types.includes(p.type)) return true;
                    break;
                }
                rr += dr;
                cc += dc;
            }
        }
    }
    return false;
}

// Apply a move on a cloned board. Returns { board, castling, enPassant, halfmove }.
function applyMove(state, move) {
    const board = cloneBoard(state.board);
    const piece = board[move.from.r][move.from.c];
    const color = piece.color;
    const enemy = color === 'w' ? 'b' : 'w';
    let halfmove = state.halfmove + 1;
    const newCastling = Object.assign({}, state.castling);
    let enPassant = null;

    // Reset halfmove clock on pawn moves and captures.
    if (piece.type === 'p') halfmove = 0;

    // En passant capture removes the pawn behind the target square.
    if (move.enPassant) {
        const capturedRow = move.to.r + (color === 'w' ? 1 : -1);
        board[capturedRow][move.to.c] = null;
        halfmove = 0;
    } else if (board[move.to.r][move.to.c]) {
        halfmove = 0;
    }

    // Move the piece (with promotion if set).
    board[move.to.r][move.to.c] = piece.type === 'p' && move.promotion
        ? { type: move.promotion, color }
        : { type: piece.type, color };
    board[move.from.r][move.from.c] = null;

    // En passant target square after a double pawn push.
    if (move.double) {
        enPassant = { r: (move.from.r + move.to.r) / 2, c: move.from.c };
    }

    // Move the rook for castling. (The piece move above already emptied from.c.)
    if (move.castle === 'k') {
        board[move.from.r][5] = board[move.from.r][7];
        board[move.from.r][7] = null;
    } else if (move.castle === 'q') {
        board[move.from.r][3] = board[move.from.r][0];
        board[move.from.r][0] = null;
    }

    // Update castling rights.
    if (piece.type === 'k') {
        if (color === 'w') { newCastling.wk = false; newCastling.wq = false; }
        else { newCastling.bk = false; newCastling.bq = false; }
    }
    if (piece.type === 'r') {
        if (color === 'w' && move.from.r === 7 && move.from.c === 0) newCastling.wq = false;
        if (color === 'w' && move.from.r === 7 && move.from.c === 7) newCastling.wk = false;
        if (color === 'b' && move.from.r === 0 && move.from.c === 0) newCastling.bq = false;
        if (color === 'b' && move.from.r === 0 && move.from.c === 7) newCastling.bk = false;
    }
    // A rook captured on its home square also removes that castling right.
    if (move.to.r === 7 && move.to.c === 0) newCastling.wq = false;
    if (move.to.r === 7 && move.to.c === 7) newCastling.wk = false;
    if (move.to.r === 0 && move.to.c === 0) newCastling.bq = false;
    if (move.to.r === 0 && move.to.c === 7) newCastling.bk = false;

    return { board, castling: newCastling, enPassant, halfmove, movedColor: color, enemy };
}

// All legal moves for the side to move. `color` defaults to state.turn.
function legalMoves(state, color) {
    const side = color || state.turn;
    const result = [];
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const p = state.board[r][c];
            if (!p || p.color !== side) continue;
            for (const move of pseudoMovesForPiece(state, r, c)) {
                const next = applyMove(state, move);
                if (!isKingInCheck(next.board, side)) result.push(move);
            }
        }
    }
    return result;
}

// Make a move and update the game state. Returns false if the move is not legal.
function makeMove(state, move) {
    const legal = legalMoves(state, state.turn);
    const ok = legal.some(m => m.from.r === move.from.r && m.from.c === move.from.c &&
        m.to.r === move.to.r && m.to.c === move.to.c && (m.promotion || 'q') === (move.promotion || 'q'));
    if (!ok) return false;

    const piece = state.board[move.from.r][move.from.c];
    const label = formatMove(piece, move, state.turn);
    const legalMove = legal.find(m => m.from.r === move.from.r && m.from.c === move.from.c &&
        m.to.r === move.to.r && m.to.c === move.to.c && (m.promotion || 'q') === (move.promotion || 'q'));
    const next = applyMove(state, legalMove);
    state.board = next.board;
    state.castling = next.castling;
    state.enPassant = next.enPassant;
    state.halfmove = next.halfmove;
    if (state.turn === 'b') state.fullmove++;
    state.history.push(label);
    state.turn = state.turn === 'w' ? 'b' : 'w';
    return true;
}

function formatMove(piece, move, color) {
    const to = FILES[move.to.c] + (8 - move.to.r);
    const from = FILES[move.from.c] + (8 - move.from.r);
    return `${color === 'w' ? 'White' : 'Black'} ${piece.type.toUpperCase()} ${from}-${to}${move.castle ? ' (castle)' : ''}`;
}

// Game status for the side to move: 'playing', 'check', 'checkmate', or 'stalemate'.
function getStatus(state) {
    const moves = legalMoves(state);
    const inCheck = isKingInCheck(state.board, state.turn);
    if (moves.length === 0) return inCheck ? 'checkmate' : 'stalemate';
    return inCheck ? 'check' : 'playing';
}

// Export for Node tests.
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        FILES, inside, cloneBoard, createInitialBoard, createInitialState,
        findKing, isKingInCheck, isAttacked, pseudoMovesForPiece, applyMove,
        legalMoves, makeMove, getStatus
    };
}
