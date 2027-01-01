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

// Text key for a position (pieces, side to move, castling rights and en passant square).
// Used to find the same position again (threefold repetition).
function positionKey(state) {
    let key = '';
    const board = state.board;
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const p = board[r][c];
            key += p ? (p.color === 'w' ? p.type.toUpperCase() : p.type) : '.';
        }
    }
    const cs = state.castling;
    key += ' ' + state.turn + ' ' + (cs.wk ? 'K' : '') + (cs.wq ? 'Q' : '') + (cs.bk ? 'k' : '') + (cs.bq ? 'q' : '') +
        ' ' + (state.enPassant ? state.enPassant.r + ',' + state.enPassant.c : '-');
    return key;
}

function createInitialState() {
    const state = {
        board: createInitialBoard(),
        turn: 'w',
        castling: { wk: true, wq: true, bk: true, bq: true },
        enPassant: null, // { r, c } square that can be captured by en passant
        halfmove: 0,
        fullmove: 1,
        history: [],
        keys: [] // position key after every move, for threefold repetition
    };
    state.keys = [positionKey(state)];
    return state;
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
// opts.ownCapture also lists moves onto the mover's own pieces (premove recaptures).
// opts.pawnCapture also lists pawn captures onto empty squares (premoves: the
// other side may move a piece onto that square, or the capture is just dropped).
// opts.relaxCastle lists castling moves even when a square is attacked now
// (the attack may go away after the opponent's move).
function pseudoMovesForPiece(state, r, c, opts) {
    const board = state.board;
    const piece = board[r][c];
    if (!piece) return [];
    const ownCapture = !!(opts && opts.ownCapture);
    const pawnCapture = !!(opts && opts.pawnCapture);
    const relaxCastle = !!(opts && opts.relaxCastle);
    const moves = [];
    const add = (tr, tc, extra) => {
        if (!inside(tr, tc)) return false;
        const target = board[tr][tc];
        if (target && target.color === piece.color) {
            if (!ownCapture) return false;
            moves.push(Object.assign({ from: { r, c }, to: { r: tr, c: tc } }, extra || {}));
            return false;
        }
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
            if (target && (target.color !== piece.color || ownCapture)) {
                if (tr === promoRow) {
                    for (const p of ['q', 'r', 'b', 'n']) {
                        moves.push({ from: { r, c }, to: { r: tr, c: tc }, promotion: p });
                    }
                } else {
                    moves.push({ from: { r, c }, to: { r: tr, c: tc } });
                }
            } else if (isEnPassant) {
                moves.push({ from: { r, c }, to: { r: tr, c: tc }, enPassant: true });
            } else if (pawnCapture) {
                // Premove: the target square is empty now, but a piece may move there.
                if (tr === promoRow) {
                    for (const p of ['q', 'r', 'b', 'n']) {
                        moves.push({ from: { r, c }, to: { r: tr, c: tc }, promotion: p });
                    }
                } else {
                    moves.push({ from: { r, c }, to: { r: tr, c: tc } });
                }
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
        if (r === homeRow && c === 4 && (relaxCastle || !isKingInCheck(board, piece.color))) {
            const kingSideKey = piece.color === 'w' ? 'wk' : 'bk';
            const queenSideKey = piece.color === 'w' ? 'wq' : 'bq';
            const rook = piece.color === 'w' ? 'r' : 'r';
            if (state.castling[kingSideKey] &&
                !board[homeRow][5] && !board[homeRow][6] &&
                board[homeRow][7] && board[homeRow][7].type === rook && board[homeRow][7].color === piece.color &&
                (relaxCastle || (!isAttacked(board, homeRow, 5, enemy) && !isAttacked(board, homeRow, 6, enemy)))) {
                moves.push({ from: { r, c }, to: { r: homeRow, c: 6 }, castle: 'k' });
            }
            if (state.castling[queenSideKey] &&
                !board[homeRow][1] && !board[homeRow][2] && !board[homeRow][3] &&
                board[homeRow][0] && board[homeRow][0].type === rook && board[homeRow][0].color === piece.color &&
                (relaxCastle || (!isAttacked(board, homeRow, 3, enemy) && !isAttacked(board, homeRow, 2, enemy)))) {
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
            if (target && target.color === piece.color) {
                if (ownCapture) moves.push({ from: { r, c }, to: { r: tr, c: tc } });
                break;
            }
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
// `opts` is passed on to pseudoMovesForPiece (premove rules).
function legalMoves(state, color, opts) {
    const side = color || state.turn;
    const result = [];
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const p = state.board[r][c];
            if (!p || p.color !== side) continue;
            for (const move of pseudoMovesForPiece(state, r, c, opts)) {
                // A premove castle is kept even if a square is attacked now.
                // The real move check runs when the turn comes.
                if (opts && opts.relaxCastle && move.castle) {
                    result.push(move);
                    continue;
                }
                const next = applyMove(state, move);
                if (!isKingInCheck(next.board, side)) result.push(move);
            }
        }
    }
    return result;
}

// Premove targets for the side that is not to move: the move rules are applied
// as if the other side had passed the turn. The caller checks the premove
// against the real position when the turn comes. Moves onto the enemy king are
// left out, because the enemy king moves out of check on its own turn.
// Castling is listed as long as the king and rook have the right and the path is
// empty. A recapture onto an own piece is listed when the other side attacks
// that piece now, so the other side may take it on this turn. A pawn capture is
// listed even when the target square is empty now: a piece may move there.
function premoveLegalMoves(state) {
    const moveColor = state.turn === 'w' ? 'b' : 'w';
    const enemy = state.turn;
    const pseudo = {
        board: state.board,
        turn: moveColor,
        castling: state.castling,
        enPassant: null,
        halfmove: state.halfmove,
        fullmove: state.fullmove,
        history: state.history
    };
    return legalMoves(pseudo, moveColor, { ownCapture: true, relaxCastle: true, pawnCapture: true }).filter(m => {
        const target = state.board[m.to.r][m.to.c];
        if (target && target.type === 'k') return false;
        if (target && target.color === moveColor) {
            return isAttacked(state.board, m.to.r, m.to.c, enemy);
        }
        return true;
    });
}

// Make a move and update the game state. Returns false if the move is not legal.
function makeMove(state, move) {
    const legal = legalMoves(state, state.turn);
    const ok = legal.some(m => m.from.r === move.from.r && m.from.c === move.from.c &&
        m.to.r === move.to.r && m.to.c === move.to.c && (m.promotion || 'q') === (move.promotion || 'q'));
    if (!ok) return false;

    const legalMove = legal.find(m => m.from.r === move.from.r && m.from.c === move.from.c &&
        m.to.r === move.to.r && m.to.c === move.to.c && (m.promotion || 'q') === (move.promotion || 'q'));
    const label = toSAN(state, legalMove, legal);
    const next = applyMove(state, legalMove);
    state.board = next.board;
    state.castling = next.castling;
    state.enPassant = next.enPassant;
    state.halfmove = next.halfmove;
    if (state.turn === 'b') state.fullmove++;
    state.history.push(label);
    state.turn = state.turn === 'w' ? 'b' : 'w';
    if (!state.keys) state.keys = [];
    state.keys.push(positionKey(state));
    return true;
}

// Time (ms) the engine may think on one move in a game with a clock.
// movetime is the level's own limit, remaining the engine's time left in ms
// and inc the increment in ms. The engine spends a small part of what is left,
// plus most of the increment when there is one, and keeps a reserve for the
// time between the end of its search and the moment the move lands.
const ENGINE_MOVE_RESERVE_MS = 120;
function engineClockBudget(movetime, remaining, inc) {
    const avail = Math.max(0, remaining - ENGINE_MOVE_RESERVE_MS);
    if (avail <= 0) return 10;
    let budget = avail * 0.05 + Math.max(0, inc) * 0.75;
    budget = Math.min(budget, avail * 0.5, movetime);
    return Math.min(avail, Math.max(10, Math.round(budget)));
}

// Time (ms) the computer takes for one move in a game with a clock, made to
// look more like a human player. Most moves are quick, and now and then there
// is a longer think: the spread is skewed, so a few moves take much longer
// than the rest. Bullet is fast, Blitz is slower, Rapid and Classical are
// slower still. `rand` (0 to 1) picks the spread. `options` can give the
// number of legal moves and whether the side to move is in check: the computer
// thinks a little longer in busy positions or in check. The result stays
// inside `movetime` (the level's own limit) and inside the time left, so the
// computer does not lose on time, and it keeps time for the rest of the game.
// The rating itself does not change: the level's depth and Skill Level stay
// the same.
const THINK_BASE_MS = { Bullet: 150, Blitz: 750, Rapid: 2000, Classical: 3000 };
const THINK_RESERVE_MS = 150;
const THINK_MOVES_LEFT = 30; // rough number of moves the computer still has to play

// Human-like think time for a player of the given rating. The time comes from
// the clock (a share of the time left, plus most of the increment), and the
// position makes it longer or shorter: many decent moves take longer to choose
// between, a forced move is quick, a check takes a little longer. Weak players
// think less than strong players, and every move has a skewed random spread, so
// most moves are quick and now and then there is a long think. Low on time, the
// player moves fast.
const HUMAN_THINK_BASE_MS = { Bullet: 1200, Blitz: 3500, Rapid: 10000, Classical: 18000, Casual: 7000 };
const HUMAN_THINK_RESERVE_MS = 250;
function humanThinkTime(remaining, incMs, category, movetime, r, opts) {
    const hasClock = remaining > 0 && category !== 'Casual' && category !== 'Unlimited';
    const rating = Math.max(250, Math.min(3200, typeof opts.rating === 'number' ? opts.rating : 1500));
    const baseCap = HUMAN_THINK_BASE_MS[category] || HUMAN_THINK_BASE_MS.Blitz;
    // The share of the clock for this move: about one move out of 30, plus most
    // of the increment. Never more than the time-control base for the category.
    let budget = baseCap;
    if (hasClock) budget = Math.min(baseCap, remaining / THINK_MOVES_LEFT + incMs * 0.8);
    budget = Math.max(10, budget);
    // Weaker players spend less time on their moves.
    const ratingFactor = 0.45 + 0.65 * Math.min(1, Math.max(0, (rating - 250) / 2450));
    // Number of decent moves: more good choices need more time to compare.
    const decent = typeof opts.decentMoves === 'number' ? Math.min(6, Math.max(1, opts.decentMoves)) : 3;
    let posFactor = 0.62 + 0.14 * decent; // 1: 0.76, 3: 1.04, 6: 1.46
    // Known opening moves come quickly from memory.
    if (opts.bookMove) posFactor *= 0.45;
    if (typeof opts.legalMoves === 'number') {
        const n = Math.min(40, Math.max(1, opts.legalMoves));
        posFactor *= 0.8 + 0.4 * (n / 40);
        if (n <= 1) posFactor *= 0.2; // a forced move is almost instant
    }
    if (opts.inCheck) posFactor *= 1.25;
    if (typeof opts.bestGap === 'number') {
        // A clear best move is quicker to find than a position with many equal moves.
        posFactor *= 0.85 + 0.25 * Math.min(1, Math.max(0, 1 - opts.bestGap / 150));
    }
    // Skewed spread: 0.25x at the low end, 5x at the top. Many short moves and
    // a few long thinks, not a flat range.
    const shape = 0.25 + 4.75 * r * r * r;
    let think = budget * ratingFactor * posFactor * shape;
    // A long think can use part of the increment, like a human player does.
    think += incMs * 0.3 * r * r;
    if (hasClock) {
        const avail = Math.max(0, remaining - HUMAN_THINK_RESERVE_MS);
        if (avail <= 0) return 10;
        // Keep time for the rest of the game, and move much faster in time trouble.
        let cap = avail / THINK_MOVES_LEFT + incMs * 0.8;
        if (remaining < 20000) cap = Math.min(cap, avail * 0.1 + incMs * 0.3);
        think = Math.min(think, cap, avail * 0.25, avail);
        if (remaining < 10000) think = Math.min(think, Math.max(10, avail * 0.06 + incMs * 0.2));
    }
    if (movetime > 0) think = Math.min(think, movetime);
    return Math.max(10, Math.round(think));
}

function computerThinkTime(remaining, inc, category, movetime, rand, options) {
    const r = typeof rand === 'number' ? Math.min(1, Math.max(0, rand)) : Math.random();
    const opts = options || {};
    const incMs = Math.max(0, inc);
    // With a rating, use the human model for every computer mode.
    if (typeof opts.rating === 'number') {
        return humanThinkTime(remaining, incMs, category, movetime, r, opts);
    }
    const base = THINK_BASE_MS[category] || THINK_BASE_MS.Blitz;
    // Skewed spread: 0.25x at the low end, 5x at the top. Many short moves and
    // a few long thinks, not a flat range.
    const shape = 0.25 + 4.75 * r * r * r;
    // A position with many legal moves takes a little longer; a check too.
    let posFactor = 1;
    if (typeof opts.legalMoves === 'number') {
        const n = Math.min(40, Math.max(2, opts.legalMoves));
        posFactor = 0.7 + 0.6 * (n / 40);
    }
    if (opts.inCheck) posFactor *= 1.2;
    let think = base * shape * posFactor;
    // A long think can use part of the increment, like a human player does.
    think += incMs * 0.35 * r * r;
    const avail = Math.max(0, remaining - THINK_RESERVE_MS);
    if (avail <= 0) return 10;
    // Keep time for the rest of the game: about one move out of 30, plus half
    // of the increment. When time is low, think much less.
    let cap = avail / THINK_MOVES_LEFT + incMs * 0.5;
    if (remaining < 20000) cap = Math.min(cap, avail * 0.1 + incMs * 0.3);
    think = Math.min(think, cap, avail * 0.25, avail);
    if (movetime > 0) think = Math.min(think, movetime);
    return Math.max(10, Math.round(think));
}

// Quick look at the position for the computer's think time: how many legal moves
// there are, whether it is check, how many moves look decent (within 80 cp of
// the best) and the gap between the best and the second best move. It uses a
// shallow built-in search, so it stays fast.
function quietMoveStats(state, opts) {
    const o = opts || {};
    const moves = legalMoves(state);
    const info = {
        legalMoves: moves.length,
        inCheck: isKingInCheck(state.board, state.turn),
        decentMoves: 1,
        bestGap: 0
    };
    if (moves.length === 0) return info;
    if (moves.length === 1) { info.bestGap = 999; return info; }
    const depth = Math.max(1, Math.min(3, o.depth || 2));
    const ctx = createSearchContext(o.time || 120);
    const scores = [];
    for (const move of moves) {
        const child = childState(state, applyMove(state, move));
        const score = -negamax(ctx, child, depth - 1, -INF, INF, 1);
        if (ctx.stop) break;
        scores.push(score);
    }
    if (scores.length === 0) return info;
    scores.sort((a, b) => b - a);
    const best = scores[0];
    let decent = 0;
    for (const s of scores) {
        if (best - s <= 80) decent++;
    }
    info.decentMoves = Math.max(1, decent);
    info.bestGap = scores.length > 1 ? Math.min(999, Math.max(0, best - scores[1])) : 999;
    return info;
}

// How much worse than the best move a player of the given rating may play, in
// centipawns. A stronger rating keeps a tighter spread; time trouble widens it.
function humanMoveTemperature(rating, timePressure) {
    const r = typeof rating === 'number' ? Math.max(250, Math.min(3200, rating)) : 1500;
    const base = 8 + Math.max(0, 2000 - r) * 0.05; // 250: ~95, 1500: ~33, 2000+: 8
    const p = typeof timePressure === 'number' ? Math.max(0, Math.min(1, timePressure)) : 0;
    return base * (1 + 1.5 * p);
}

// Pick one move among the computer's candidate lines like a human of the given
// rating would: the best move is most likely, but other decent moves also get a
// chance. The chance depends on the rating and on time pressure. `candidates`
// holds { move, score } with the score from the mover's point of view.
function pickHumanMove(candidates, options, rand) {
    rand = rand || Math.random;
    const opts = options || {};
    const list = [];
    for (const c of candidates || []) {
        if (c && c.move && typeof c.score === 'number' && Number.isFinite(c.score)) list.push(c);
    }
    if (list.length === 0) return null;
    list.sort((a, b) => b.score - a.score);
    if (list.length === 1) return list[0].move;
    const best = list[0].score;
    const temp = humanMoveTemperature(opts.rating, opts.timePressure);
    const spread = Math.max(120, temp * 4);
    const pool = list.filter(c => best - c.score <= spread);
    let total = 0;
    const weights = pool.map(c => {
        const w = Math.exp(-(best - c.score) / temp);
        total += w;
        return w;
    });
    let pick = rand() * total;
    for (let i = 0; i < pool.length; i++) {
        pick -= weights[i];
        if (pick <= 0) return pool[i].move;
    }
    return pool[pool.length - 1].move;
}

const PIECE_LETTERS = { n: 'N', b: 'B', r: 'R', q: 'Q', k: 'K' };

// Standard algebraic notation (SAN) for a legal move. `state` is the position before the move.
function toSAN(state, move, legal) {
    if (!legal) legal = legalMoves(state).map(m => m.move || m);
    const board = state.board;
    const piece = board[move.from.r][move.from.c];
    const isCapture = !!board[move.to.r][move.to.c] || !!move.enPassant;
    const target = FILES[move.to.c] + (8 - move.to.r);

    let text;
    if (move.castle === 'k') {
        text = 'O-O';
    } else if (move.castle === 'q') {
        text = 'O-O-O';
    } else if (piece.type === 'p') {
        text = isCapture ? FILES[move.from.c] + 'x' + target : target;
        if (move.promotion) text += '=' + move.promotion.toUpperCase();
    } else {
        // Disambiguate when another piece of the same type can also move to the target.
        const others = legal.filter(m =>
            !(m.from.r === move.from.r && m.from.c === move.from.c) &&
            m.to.r === move.to.r && m.to.c === move.to.c &&
            board[m.from.r][m.from.c] &&
            board[m.from.r][m.from.c].type === piece.type &&
            board[m.from.r][m.from.c].color === piece.color);
        let disambig = '';
        if (others.length > 0) {
            const sameFile = others.some(m => m.from.c === move.from.c);
            const sameRank = others.some(m => m.from.r === move.from.r);
            if (!sameFile) disambig = FILES[move.from.c];
            else if (!sameRank) disambig = String(8 - move.from.r);
            else disambig = FILES[move.from.c] + (8 - move.from.r);
        }
        text = PIECE_LETTERS[piece.type] + disambig + (isCapture ? 'x' : '') + target;
    }

    // Add + for check and # for checkmate, based on the position after the move.
    const next = applyMove(state, move);
    const nextState = {
        board: next.board,
        turn: next.movedColor === 'w' ? 'b' : 'w',
        castling: next.castling,
        enPassant: next.enPassant,
        halfmove: next.halfmove,
        fullmove: state.fullmove,
        history: []
    };
    const status = getStatus(nextState);
    if (status === 'checkmate') text += '#';
    else if (status === 'check') text += '+';
    return text;
}

// ---- Computer opponent ----

// Strength levels. Lower ratings pick a random move more often and look less deep.
// Levels from 2100 up search with a time limit (`time` in milliseconds) and look deeper.
const LEVELS = [
    { rating: 250, depth: 1, time: 100000, random: 0.85, noise: 0, engine: { skill: 0, depth: 1, movetime: 80 } },
    { rating: 400, depth: 1, time: 100000, random: 0.65, noise: 25, engine: { skill: 0, depth: 1, movetime: 100 } },
    { rating: 600, depth: 1, time: 100000, random: 0.45, noise: 40, engine: { skill: 0, depth: 2, movetime: 120 } },
    { rating: 800, depth: 2, time: 100000, random: 0.25, noise: 50, engine: { skill: 0, depth: 2, movetime: 150 } },
    { rating: 1000, depth: 2, time: 100000, random: 0.12, noise: 60, engine: { skill: 1, depth: 2, movetime: 200 } },
    { rating: 1200, depth: 2, time: 100000, random: 0.05, noise: 70, engine: { skill: 2, depth: 3, movetime: 250 } },
    { rating: 1500, depth: 3, time: 100000, random: 0.02, noise: 50, engine: { skill: 3, depth: 3, movetime: 300 } },
    { rating: 1800, depth: 4, time: 100000, random: 0, noise: 25, engine: { skill: 4, depth: 4, movetime: 400 } },
    { rating: 2100, depth: 6, time: 400, random: 0, noise: 0, engine: { skill: 5, depth: 6, movetime: 500 } },
    { rating: 2400, depth: 8, time: 1100, random: 0, noise: 0, engine: { skill: 10, depth: 9, movetime: 1000 } },
    { rating: 2700, depth: 10, time: 2400, random: 0, noise: 0, engine: { skill: 15, depth: 12, movetime: 1800 } },
    { rating: 2800, depth: 11, time: 3200, random: 0, noise: 0, engine: { skill: 18, depth: 16, movetime: 2500 } },
    { rating: 2900, depth: 12, time: 4000, random: 0, noise: 0, engine: { skill: 20, depth: 20, movetime: 3500 } },
    { rating: 3000, depth: 13, time: 5000, random: 0, noise: 0, engine: { skill: 20, depth: 25, movetime: 5000 } },
    { rating: 3200, depth: 14, time: 7000, random: 0, noise: 0, engine: { skill: 20, depth: 30, movetime: 7000 } }
];

const PIECE_VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const MATE_SCORE = 100000;
const INF = 1e9;

// Piece-square tables (the simple evaluation function). Row 0 is rank 8.
const PST = {
    p: [
          0,   0,   0,   0,   0,   0,   0,   0,
         50,  50,  50,  50,  50,  50,  50,  50,
         10,  10,  20,  30,  30,  20,  10,  10,
          5,   5,  10,  25,  25,  10,   5,   5,
          0,   0,   0,  20,  20,   0,   0,   0,
          5,  -5, -10,   0,   0, -10,  -5,   5,
          5,  10,  10, -20, -20,  10,  10,   5,
          0,   0,   0,   0,   0,   0,   0,   0
    ],
    n: [
        -50, -40, -30, -30, -30, -30, -40, -50,
        -40, -20,   0,   0,   0,   0, -20, -40,
        -30,   0,  10,  15,  15,  10,   0, -30,
        -30,   5,  15,  20,  20,  15,   5, -30,
        -30,   0,  15,  20,  20,  15,   0, -30,
        -30,   5,  10,  15,  15,  10,   5, -30,
        -40, -20,   0,   5,   5,   0, -20, -40,
        -50, -40, -30, -30, -30, -30, -40, -50
    ],
    b: [
        -20, -10, -10, -10, -10, -10, -10, -20,
        -10,   0,   0,   0,   0,   0,   0, -10,
        -10,   0,   5,  10,  10,   5,   0, -10,
        -10,   5,   5,  10,  10,   5,   5, -10,
        -10,   0,  10,  10,  10,  10,   0, -10,
        -10,  10,  10,  10,  10,  10,  10, -10,
        -10,   5,   0,   0,   0,   0,   5, -10,
        -20, -10, -10, -10, -10, -10, -10, -20
    ],
    r: [
          0,   0,   0,   0,   0,   0,   0,   0,
          5,  10,  10,  10,  10,  10,  10,   5,
         -5,   0,   0,   0,   0,   0,   0,  -5,
         -5,   0,   0,   0,   0,   0,   0,  -5,
         -5,   0,   0,   0,   0,   0,   0,  -5,
         -5,   0,   0,   0,   0,   0,   0,  -5,
         -5,   0,   0,   0,   0,   0,   0,  -5,
          0,   0,   0,   5,   5,   0,   0,   0
    ],
    q: [
        -20, -10, -10,  -5,  -5, -10, -10, -20,
        -10,   0,   0,   0,   0,   0,   0, -10,
        -10,   0,   5,   5,   5,   5,   0, -10,
         -5,   0,   5,   5,   5,   5,   0,  -5,
          0,   0,   5,   5,   5,   5,   0,  -5,
        -10,   5,   5,   5,   5,   5,   0, -10,
        -10,   0,   5,   0,   0,   0,   0, -10,
        -20, -10, -10,  -5,  -5, -10, -10, -20
    ],
    k: [
        -30, -40, -40, -50, -50, -40, -40, -30,
        -30, -40, -40, -50, -50, -40, -40, -30,
        -30, -40, -40, -50, -50, -40, -40, -30,
        -30, -40, -40, -50, -50, -40, -40, -30,
        -20, -30, -30, -40, -40, -30, -30, -20,
        -10, -20, -20, -20, -20, -20, -20, -10,
         20,  20,   0,   0,   0,   0,  20,  20,
         20,  30,  10,   0,   0,  10,  30,  20
    ]
};

const KING_ENDGAME = [
    -50, -40, -30, -20, -20, -30, -40, -50,
    -30, -20, -10,   0,   0, -10, -20, -30,
    -30, -10,  20,  30,  30,  20, -10, -30,
    -30, -10,  30,  40,  40,  30, -10, -30,
    -30, -10,  30,  40,  40,  30, -10, -30,
    -30, -10,  20,  30,  30,  20, -10, -30,
    -30, -30,   0,   0,   0,   0, -30, -30,
    -50, -30, -30, -30, -30, -30, -30, -50
];

// Score the board from White's point of view: material, piece squares, bishop pair and pawn structure.
function evaluateBoard(board) {
    let score = 0;
    let nonPawn = 0;
    let whiteBishops = 0;
    let blackBishops = 0;
    const pawnFiles = { w: [0, 0, 0, 0, 0, 0, 0, 0], b: [0, 0, 0, 0, 0, 0, 0, 0] };
    let whiteKing = null;
    let blackKing = null;
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const p = board[r][c];
            if (!p) continue;
            const white = p.color === 'w';
            const tr = white ? r : 7 - r; // mirror the tables for Black
            if (p.type === 'k') {
                if (white) whiteKing = { r: tr, c };
                else blackKing = { r: tr, c };
                score += (white ? 1 : -1) * PST.k[tr * 8 + c];
            } else {
                score += (white ? 1 : -1) * (PIECE_VALUES[p.type] + PST[p.type][tr * 8 + c]);
                if (p.type === 'p') {
                    pawnFiles[p.color][c]++;
                } else {
                    nonPawn += PIECE_VALUES[p.type];
                    if (p.type === 'b') {
                        if (white) whiteBishops++;
                        else blackBishops++;
                    }
                }
            }
        }
    }
    if (whiteBishops >= 2) score += 30;
    if (blackBishops >= 2) score -= 30;
    for (let c = 0; c < 8; c++) {
        if (pawnFiles.w[c] > 1) score -= 12 * (pawnFiles.w[c] - 1);
        if (pawnFiles.b[c] > 1) score += 12 * (pawnFiles.b[c] - 1);
        const wNeighbors = (c > 0 ? pawnFiles.w[c - 1] : 0) + (c < 7 ? pawnFiles.w[c + 1] : 0);
        const bNeighbors = (c > 0 ? pawnFiles.b[c - 1] : 0) + (c < 7 ? pawnFiles.b[c + 1] : 0);
        if (pawnFiles.w[c] > 0 && wNeighbors === 0) score -= 15 * pawnFiles.w[c];
        if (pawnFiles.b[c] > 0 && bNeighbors === 0) score += 15 * pawnFiles.b[c];
    }
    // In the endgame the king should walk to the middle.
    if (nonPawn <= 2400) {
        if (whiteKing) score += KING_ENDGAME[whiteKing.r * 8 + whiteKing.c] - PST.k[whiteKing.r * 8 + whiteKing.c];
        if (blackKing) score -= KING_ENDGAME[blackKing.r * 8 + blackKing.c] - PST.k[blackKing.r * 8 + blackKing.c];
    }
    return score;
}

function evaluateForTurn(state) {
    const score = evaluateBoard(state.board);
    return state.turn === 'w' ? score : -score;
}

// Build the state after a move, from an applyMove result.
function childState(state, next) {
    return {
        board: next.board,
        turn: next.movedColor === 'w' ? 'b' : 'w',
        castling: next.castling,
        enPassant: next.enPassant,
        halfmove: next.halfmove,
        fullmove: state.fullmove,
        history: []
    };
}

// ---- Search ----

function sameMove(a, b) {
    return !!a && !!b && a.from.r === b.from.r && a.from.c === b.from.c &&
        a.to.r === b.to.r && a.to.c === b.to.c && (a.promotion || 'q') === (b.promotion || 'q');
}

function isCaptureOrPromotion(state, move) {
    return !!(state.board[move.to.r][move.to.c] || move.enPassant || move.promotion);
}

function moveOrderScore(state, move) {
    const target = state.board[move.to.r][move.to.c];
    let score = 0;
    if (target) {
        score += 10 * PIECE_VALUES[target.type] - PIECE_VALUES[state.board[move.from.r][move.from.c].type];
    }
    if (move.enPassant) score += 105;
    if (move.promotion) score += 800 + PIECE_VALUES[move.promotion];
    return score;
}

// Zobrist keys for the transposition table.
const ZOBRIST = (function () {
    let seed = 0x9e3779b9;
    function next() {
        seed ^= seed << 13; seed >>>= 0;
        seed ^= seed >>> 17;
        seed ^= seed << 5; seed >>>= 0;
        return seed | 0;
    }
    const pieces = {};
    for (const t of ['p', 'n', 'b', 'r', 'q', 'k']) {
        for (const col of ['w', 'b']) {
            const arr = [];
            for (let i = 0; i < 64; i++) arr.push(next());
            pieces[t + col] = arr;
        }
    }
    return {
        pieces,
        castling: [next(), next(), next(), next()],
        ep: [next(), next(), next(), next(), next(), next(), next(), next()],
        side: next()
    };
})();

function hashState(state) {
    let h = 0;
    const board = state.board;
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const p = board[r][c];
            if (p) h ^= ZOBRIST.pieces[p.type + p.color][r * 8 + c];
        }
    }
    if (state.castling.wk) h ^= ZOBRIST.castling[0];
    if (state.castling.wq) h ^= ZOBRIST.castling[1];
    if (state.castling.bk) h ^= ZOBRIST.castling[2];
    if (state.castling.bq) h ^= ZOBRIST.castling[3];
    if (state.enPassant) h ^= ZOBRIST.ep[state.enPassant.c];
    if (state.turn === 'w') h ^= ZOBRIST.side;
    return h;
}

const TT_EXACT = 0, TT_LOWER = 1, TT_UPPER = 2;

function createSearchContext(timeMs) {
    return {
        nodes: 0,
        deadline: Date.now() + (timeMs || 100000),
        tt: new Map(),
        killers: [],
        history: new Int32Array(4096),
        stop: false
    };
}

function historyIndex(move) {
    return (move.from.r * 8 + move.from.c) * 64 + (move.to.r * 8 + move.to.c);
}

function orderScore(ctx, state, move, ttMove, ply) {
    if (sameMove(move, ttMove)) return 10000000;
    const capture = moveOrderScore(state, move);
    if (capture > 0) return capture;
    const killers = ctx.killers[ply];
    if (killers) {
        if (sameMove(move, killers[0])) return 9000;
        if (sameMove(move, killers[1])) return 8000;
    }
    return ctx.history[historyIndex(move)] || 0;
}

function checkTime(ctx) {
    if ((ctx.nodes & 1023) === 0 && Date.now() >= ctx.deadline) ctx.stop = true;
}

// Look only at captures and promotions at the end of the search, so the player does not
// stop thinking in the middle of a trade.
function quiescence(ctx, state, alpha, beta) {
    ctx.nodes++;
    checkTime(ctx);
    if (ctx.stop) return 0;

    const standPat = evaluateForTurn(state);
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;

    const moves = legalMoves(state).filter(m => isCaptureOrPromotion(state, m));
    if (moves.length === 0) return alpha;
    moves.sort((a, b) => moveOrderScore(state, b) - moveOrderScore(state, a));
    for (const move of moves) {
        const child = childState(state, applyMove(state, move));
        const score = -quiescence(ctx, child, -beta, -alpha);
        if (ctx.stop) return 0;
        if (score >= beta) return beta;
        if (score > alpha) alpha = score;
    }
    return alpha;
}

// Negamax with alpha-beta pruning, a transposition table, quiescence and move ordering.
// Returns the score for the side to move.
function negamax(ctx, state, depth, alpha, beta, ply) {
    ctx.nodes++;
    checkTime(ctx);
    if (ctx.stop) return 0;

    if (depth <= 0) return quiescence(ctx, state, alpha, beta);

    const key = hashState(state);
    const entry = ctx.tt.get(key);
    const alphaOrig = alpha;
    let ttMove = null;
    if (entry) {
        ttMove = entry.move;
        if (entry.depth >= depth) {
            if (entry.flag === TT_EXACT) return entry.score;
            if (entry.flag === TT_LOWER && entry.score >= beta) return entry.score;
            if (entry.flag === TT_UPPER && entry.score <= alpha) return entry.score;
        }
    }

    const moves = legalMoves(state);
    if (moves.length === 0) {
        return isKingInCheck(state.board, state.turn) ? -(MATE_SCORE + ply) : 0;
    }

    const scored = moves.map(m => ({ move: m, score: orderScore(ctx, state, m, ttMove, ply) }));
    scored.sort((a, b) => b.score - a.score);

    let best = -INF;
    let bestMove = null;
    for (const item of scored) {
        const move = item.move;
        const child = childState(state, applyMove(state, move));
        const score = -negamax(ctx, child, depth - 1, -beta, -alpha, ply + 1);
        if (ctx.stop) return 0;
        if (score > best) {
            best = score;
            bestMove = move;
        }
        if (score > alpha) alpha = score;
        if (alpha >= beta) {
            if (!isCaptureOrPromotion(state, move)) {
                if (!ctx.killers[ply]) ctx.killers[ply] = [null, null];
                const killers = ctx.killers[ply];
                if (!sameMove(move, killers[0])) {
                    killers[1] = killers[0];
                    killers[0] = move;
                }
                ctx.history[historyIndex(move)] += depth * depth;
            }
            break;
        }
    }

    if (bestMove && !ctx.stop) {
        const flag = best <= alphaOrig ? TT_UPPER : (best >= beta ? TT_LOWER : TT_EXACT);
        if (ctx.tt.size > 200000) ctx.tt.clear();
        ctx.tt.set(key, { depth, score: best, flag, move: bestMove });
    }
    return best;
}

// Search the root position with iterative deepening. Returns { move, score, depth, nodes }.
// `score` is from the point of view of the side to move.
function searchBestMove(state, level, rootMoves) {
    const ctx = createSearchContext(level.time);
    const maxDepth = level.depth || 4;
    const moves = rootMoves || legalMoves(state);
    if (moves.length === 0) return { move: null, score: 0, depth: 0, nodes: 0 };

    let ordered = moves.slice();
    let bestMove = ordered[0];
    let bestScore = -INF;
    let reachedDepth = 0;

    for (let depth = 1; depth <= maxDepth; depth++) {
        let alpha = -INF;
        let iterationBest = null;
        let iterationScore = -INF;
        const scored = [];
        for (const move of ordered) {
            const child = childState(state, applyMove(state, move));
            const score = -negamax(ctx, child, depth - 1, -INF, -alpha, 1);
            if (ctx.stop) break;
            scored.push({ move, score });
            if (score > iterationScore) {
                iterationScore = score;
                iterationBest = move;
            }
            if (score > alpha) alpha = score;
        }
        if (ctx.stop || !iterationBest) break;
        bestMove = iterationBest;
        bestScore = iterationScore;
        reachedDepth = depth;
        if (Math.abs(bestScore) > MATE_SCORE / 2) break; // a forced mate is found
        scored.sort((a, b) => b.score - a.score);
        ordered = scored.map(item => item.move);
        if (Date.now() >= ctx.deadline) break;
    }
    return { move: bestMove, score: bestScore, depth: reachedDepth, nodes: ctx.nodes };
}

// Pick a move for the side to move at the given level. `rand` returns a number from 0 to 1.
// Weak levels play random moves or add noise to the score. Strong levels search with a time limit.
function pickComputerMove(state, level, rand) {
    rand = rand || Math.random;
    const moves = legalMoves(state);
    if (moves.length === 0) return null;

    // Weak levels often play a random legal move.
    if (level.random > 0 && rand() < level.random) {
        return moves[Math.floor(rand() * moves.length)];
    }

    if (level.noise > 0) {
        const ctx = createSearchContext(100000);
        moves.sort((a, b) => moveOrderScore(state, b) - moveOrderScore(state, a));
        let bestMove = moves[0];
        let bestScore = -INF;
        for (const move of moves) {
            const child = childState(state, applyMove(state, move));
            let score = -negamax(ctx, child, level.depth - 1, -INF, INF, 1);
            score += (rand() * 2 - 1) * level.noise;
            if (score > bestScore) {
                bestScore = score;
                bestMove = move;
            }
        }
        return bestMove;
    }

    // Levels that use Stockfish in the browser fall back to a shorter built-in
    // search here (and when the engine cannot start).
    if (level.engine) {
        return searchBestMove(state, { depth: Math.min(level.depth || 8, 8), time: Math.min(level.time || 2000, 1500) }, moves).move;
    }

    return searchBestMove(state, level, moves).move;
}

// Evaluation of a position from White's point of view, in centipawns (100 = one pawn).
// Values near +MATE_SCORE mean White can mate soon; near -MATE_SCORE mean Black can mate soon.
function evaluatePosition(state, level) {
    const moves = legalMoves(state);
    if (moves.length === 0) {
        if (isKingInCheck(state.board, state.turn)) return state.turn === 'w' ? -MATE_SCORE : MATE_SCORE;
        return 0;
    }
    const result = searchBestMove(state, level || { depth: 2, time: 400 }, moves);
    return state.turn === 'w' ? result.score : -result.score;
}

// A draw offer is only for a calm, really level position where the computer is not
// the side pressing for a win.
const DRAW_OFFER_CP = 50;            // the computer may be up to half a pawn worse and ask for a draw
const DRAW_OFFER_SAFE_MARGIN = 50;   // a player move within half a pawn of the best move holds the draw
const DRAW_OFFER_SAFE_MOVES = 3;     // the player needs this many drawing moves for a quiet position
const DRAW_OFFER_LINES = 4;          // how many of the player's moves are looked at

// Scores of the side to move's best moves, from that side's point of view and
// best first. The draw offer uses this to count how many good moves the player
// has. Each legal move is searched to `level.depth`, and the best few scores are
// returned.
function playerMoveScores(state, level) {
    const moves = legalMoves(state);
    if (moves.length === 0) return [];
    const depth = (level && level.depth) || 3;
    const ctx = createSearchContext((level && level.time) || 500);
    const scores = [];
    for (const move of moves) {
        const child = childState(state, applyMove(state, move));
        const score = -negamax(ctx, child, depth - 1, -INF, INF, 1);
        if (ctx.stop) break;
        scores.push(score);
    }
    scores.sort((a, b) => b - a);
    return scores.slice(0, DRAW_OFFER_LINES);
}

// The computer accepts a draw when it is not ahead and declines when it is winning.
// `color` is the computer's color (default Black, where White's evaluation 0 or more
// means the computer is not ahead). `evalWhite` is optional: a stronger evaluation
// from the caller (Stockfish) replaces the built-in search.
function computerAcceptsDraw(state, color, evalWhite) {
    const white = typeof evalWhite === 'number'
        ? evalWhite
        : evaluatePosition(state, { depth: 2, time: 600 });
    return (color === 'w' ? white <= 0 : white >= 0);
}

// The computer offers a draw only when it is not the side pressing for a win,
// like a human player:
// - It does not offer when it is ahead on the evaluation, even by a little: a
//   player who is better plays on. It may be up to half a pawn worse and ask for
//   a draw, and it never offers in a forced mate for either side.
// - It does not offer right after giving check.
// - The player must have several moves that hold the draw. When the player has
//   one good move and the others lose, the position is scary for the player and
//   safe for the computer, so the computer keeps playing: it has the practical
//   winning chances and no risk. The same rule stops the offer when the computer
//   has a big attack and the player must find the only defence.
//
// `evalWhite` is optional: a stronger evaluation from the caller (Stockfish)
// replaces the built-in search. `info.playerScores` are the scores of the
// player's best moves, from the player's point of view, best first. The caller
// fills them in from a Stockfish MultiPV search; when they are absent (or empty),
// playerMoveScores runs the built-in search instead.
function computerOffersDraw(state, evalWhite, info) {
    const computer = state.turn === 'w' ? 'b' : 'w'; // the computer has just moved
    const white = typeof evalWhite === 'number'
        ? evalWhite
        : evaluatePosition(state, { depth: 4, time: 900 });
    if (!isFinite(white) || Math.abs(white) > MATE_SCORE / 2) return false;
    const cp = computer === 'w' ? white : -white; // the computer's point of view
    if (cp > 0 || cp < -DRAW_OFFER_CP) return false;
    if (isKingInCheck(state.board, state.turn)) return false;
    let playerScores = info && Array.isArray(info.playerScores)
        ? info.playerScores.filter(s => typeof s === 'number' && isFinite(s))
        : [];
    if (playerScores.length === 0) playerScores = playerMoveScores(state, { depth: 3, time: 500 });
    if (playerScores.length === 0) return false;
    const best = Math.max.apply(null, playerScores);
    const safe = playerScores.filter(s => best - s <= DRAW_OFFER_SAFE_MARGIN).length;
    return safe >= Math.min(DRAW_OFFER_SAFE_MOVES, playerScores.length);
}

// In Node the opening book comes from book.js. In the browser, book.js defines OPENING_BOOK first.
if (typeof module !== 'undefined' && module.exports) {
    globalThis.OPENING_BOOK = require('./book.js');
    const bookModule = require('./book.js');
    globalThis.OPENING_NAMES = (bookModule && bookModule.OPENING_NAMES) || (typeof OPENING_NAMES !== 'undefined' ? OPENING_NAMES : {});
}

// Every prefix of every book line, for quick lookup by the SAN moves played so far.
const BOOK_PREFIXES = (function () {
    const set = new Set();
    for (const line of OPENING_BOOK) {
        const moves = line.split(' ');
        for (let i = 1; i <= moves.length; i++) set.add(moves.slice(0, i).join(' '));
    }
    return set;
})();

function isBookMove(sanMoves) {
    return BOOK_PREFIXES.has(sanMoves.join(' '));
}

// Book moves that can follow the SAN moves played so far, each with the number
// of book lines that continue with it. Returns [] when the moves leave the book.
function bookContinuations(sanMoves) {
    const depth = sanMoves.length;
    const counts = new Map();
    for (const line of OPENING_BOOK) {
        const moves = line.split(' ');
        if (moves.length <= depth) continue;
        let same = true;
        for (let i = 0; i < depth; i++) {
            if (moves[i] !== sanMoves[i]) { same = false; break; }
        }
        if (!same) continue;
        const next = moves[depth];
        counts.set(next, (counts.get(next) || 0) + 1);
    }
    return Array.from(counts, item => ({ san: item[0], count: item[1] }));
}

// Name of the opening for a list of SAN moves, for example "Sicilian Defense: Najdorf Variation".
// Uses the longest move list that has a name. Returns '' when no opening matches.
function openingNameFor(sanMoves) {
    const names = typeof OPENING_NAMES !== 'undefined' ? OPENING_NAMES : null;
    if (!names) return '';
    for (let i = sanMoves.length; i > 0; i--) {
        const key = sanMoves.slice(0, i).join(' ');
        if (Object.prototype.hasOwnProperty.call(names, key)) return names[key];
    }
    return '';
}

// The cheapest legal capturer of the piece on square (r, c) in `state`, or null
// when nothing can take it. The value of a king capturer is 0, because a king
// cannot be taken back.
function cheapestRecapture(state, r, c) {
    let value = null;
    for (const m of legalMoves(state)) {
        if (m.to.r !== r || m.to.c !== c) continue;
        const p = state.board[m.from.r][m.from.c];
        if (!p) continue;
        const v = p.type === 'k' ? 0 : PIECE_VALUES[p.type];
        if (value === null || v < value) value = v;
    }
    return value;
}

// Material balance (centipawns) for `color`: the value of its pieces minus the
// value of the other side's pieces. Kings do not count.
function materialBalance(state, color) {
    let value = 0;
    for (const row of state.board) {
        for (const p of row) {
            if (!p || p.type === 'k') continue;
            value += p.color === color ? PIECE_VALUES[p.type] : -PIECE_VALUES[p.type];
        }
    }
    return value;
}

// Material (centipawns) that the side to move appears to win by the legal capture
// `move`: the value of the captured piece, minus the value of the capturing piece
// when the other side can take it back, or the full piece when it is undefended.
// This is only the static count; tactics are not part of it.
function staticCaptureGain(state, move) {
    const victim = state.board[move.to.r][move.to.c];
    const capturer = state.board[move.from.r][move.from.c];
    if (!victim || !capturer || victim.type === 'k') return 0;
    const reply = childState(state, applyMove(state, move));
    const back = cheapestRecapture(reply, move.to.r, move.to.c);
    return PIECE_VALUES[victim.type] - (back === null ? 0 : PIECE_VALUES[capturer.type]);
}

// True when the mover's piece on (r, c) cannot be saved: it has no legal move
// that keeps it safe. Every legal move of the piece leaves it where the other
// side can win material by taking it, or the piece cannot move at all. A move
// that offers such a piece is not a sacrifice: the piece was lost anyway (for
// example, a trapped bishop that takes a pawn before it goes).
function pieceCannotBeSaved(state, r, c) {
    const piece = state.board[r][c];
    if (!piece || piece.color !== state.turn) return true;
    const moves = legalMoves(state).filter(m => m.from.r === r && m.from.c === c);
    if (moves.length === 0) return true;
    for (const m of moves) {
        const after = childState(state, applyMove(state, m));
        let lost = false;
        for (const reply of legalMoves(after)) {
            if (reply.to.r !== m.to.r || reply.to.c !== m.to.c) continue;
            const victim = after.board[reply.to.r][reply.to.c];
            if (!victim || victim.color !== state.turn || victim.type === 'k') continue;
            if (staticCaptureGain(after, reply) > 0) { lost = true; break; }
        }
        if (!lost) return false;
    }
    return true;
}

// Captures for the other side after `move` that win material by the static
// count. This covers any of the mover's pieces, not only the moved piece (a
// knight left for a pawn, a piece that became undefended, and so on). A moved
// piece that just won material is not a sacrifice offer, so its recapture is
// left out. A capture also has to cost the mover at least a pawn: if the mover
// is still ahead of its material before the move (for example, a pawn promotes
// by taking a rook, and the new queen is then taken), it is not a sacrifice
// offer. An equal trade is not a sacrifice offer either (for example, a bishop
// takes a knight and a pawn takes the bishop back: 330 for 320 is only 10
// centipawns).
// With `lowerOnly`, only captures by a piece of lower value than the victim
// count (a pawn takes a knight, a king takes a piece, and so on): that is what
// makes an offer a sacrifice. A piece that cannot be saved anyway (see
// pieceCannotBeSaved) is not a sacrifice either. Returns [{ move, gain, after,
// state }], best gain first: `after` is the position with the other side to
// move, `state` the position after the reply.
function captureReplies(state, move, lowerOnly) {
    const after = childState(state, applyMove(state, move));
    const moved = after.board[move.to.r][move.to.c];
    const target = state.board[move.to.r][move.to.c];
    const capturedValue = target ? PIECE_VALUES[target.type] : (move.enPassant ? PIECE_VALUES.p : 0);
    const balanceBefore = materialBalance(state, state.turn);
    const replies = [];
    for (const reply of legalMoves(after)) {
        const victim = after.board[reply.to.r][reply.to.c];
        if (!victim || victim.color !== state.turn || victim.type === 'k') continue;
        const capturer = after.board[reply.from.r][reply.from.c];
        if (!capturer) continue;
        const capturerValue = capturer.type === 'k' ? 0 : PIECE_VALUES[capturer.type];
        if (lowerOnly && capturerValue >= PIECE_VALUES[victim.type]) continue;
        const isMovedPiece = victim === moved && reply.to.r === move.to.r && reply.to.c === move.to.c;
        if (isMovedPiece && capturedValue >= PIECE_VALUES[victim.type]) continue;
        const gain = staticCaptureGain(after, reply);
        if (gain <= 0) continue;
        if (lowerOnly) {
            const fromR = isMovedPiece ? move.from.r : reply.to.r;
            const fromC = isMovedPiece ? move.from.c : reply.to.c;
            if (pieceCannotBeSaved(state, fromR, fromC)) continue;
        }
        const replyState = childState(after, applyMove(after, reply));
        // The reply must cost the mover at least a pawn. A bishop that takes a
        // knight and is taken back by a pawn loses only 10 centipawns: that is
        // an equal trade, not a sacrifice.
        if (balanceBefore - materialBalance(replyState, state.turn) < PIECE_VALUES.p) continue;
        replies.push({ move: reply, gain, after, state: replyState });
    }
    replies.sort((x, y) => y.gain - x.gain);
    return replies;
}

// Offers of material: tempting captures after `move` by a piece of lower value
// than the one it takes. See captureReplies.
function temptingReplies(state, move) {
    return captureReplies(state, move, true);
}

// The other side's best tempting capture of the moved piece on its new square, or
// null. Returns { move, value, after }: the reply, the value of the capturing
// piece and the position after the move (the other side to move).
function temptingCapture(state, move) {
    const list = temptingReplies(state, move);
    for (const item of list) {
        if (item.move.to.r !== move.to.r || item.move.to.c !== move.to.c) continue;
        const capturer = item.after.board[item.move.from.r][item.move.from.c];
        return { move: item.move, value: capturer ? (capturer.type === 'k' ? 0 : PIECE_VALUES[capturer.type]) : 0, after: item.after };
    }
    return null;
}

// True when the move offers material: the other side gets a tempting capture
// (see temptingReplies) that wins at least a pawn by the static count and that
// it did not have before the move. A capture that was already there (a piece
// that was en prise before the move, such as a bishop a knight could already
// take) is not an offer made by this move. The offered piece does not have to
// be the moved piece.
function sacrificeOffer(state, move) {
    return temptingReplies(state, move)
        .filter(o => o.gain >= PIECE_VALUES.p)
        .some(o => !hadTemptingCapture(state, o.move));
}

// True for a simple recapture: the move takes an enemy piece on the square where
// the other side just moved, and no other legal move can take on that square.
function simpleRecapture(state, move, prevMove) {
    if (!state || !move || !move.to || !prevMove || !prevMove.to) return false;
    if (move.to.r !== prevMove.to.r || move.to.c !== prevMove.to.c) return false;
    const target = state.board[move.to.r][move.to.c];
    if (!target || target.color === state.turn) return false;
    const takes = legalMoves(state).filter(m => {
        if (!m.to || m.to.r !== move.to.r || m.to.c !== move.to.c) return false;
        const t = state.board[m.to.r][m.to.c];
        return (t && t.color !== state.turn) || !!m.enPassant;
    });
    return takes.length <= 1;
}

// True when `reply` (a capture by the other side from the position after the
// judged move) was already a tempting capture in `state`, the position before
// that move. See temptingReplies.
function hadTemptingCapture(state, reply) {
    const victim = state.board[reply.to.r][reply.to.c];
    const capturer = state.board[reply.from.r][reply.from.c];
    if (!victim || victim.color !== state.turn || victim.type === 'k') return false;
    if (!capturer || capturer.color === state.turn) return false;
    const capturerValue = capturer.type === 'k' ? 0 : PIECE_VALUES[capturer.type];
    if (capturerValue >= PIECE_VALUES[victim.type]) return false;
    const now = legalMoves(state).find(m => m.from.r === reply.from.r && m.from.c === reply.from.c
        && m.to.r === reply.to.r && m.to.c === reply.to.c);
    if (!now) return false;
    if (staticCaptureGain(state, now) < PIECE_VALUES.p) return false;
    if (pieceCannotBeSaved(state, reply.to.r, reply.to.c)) return false;
    const after = childState(state, applyMove(state, now));
    return materialBalance(after, state.turn) < materialBalance(state, state.turn);
}

// Replies for the other side after `move` that can spring a trap: the captures
// that appear to win material (see captureReplies). A check is not a trap: the
// other side is not tempted to play it, and a bad check does not make the
// mover's move Tricky. Returns up to `limit` replies: [{ move, capture, after,
// state }]. `state` is the position after the reply, with the mover to move.
function trapCandidates(state, move, limit) {
    limit = limit || 3;
    const out = [];
    for (const cap of captureReplies(state, move, false)) {
        if (out.length >= limit) break;
        out.push({ move: cap.move, capture: true, after: cap.after, state: cap.state });
    }
    return out;
}

// Label for one move in the analysis. `loss` is the score the mover gave up, in
// centipawns (100 = one pawn). `extra` is optional and holds: before and after,
// the mover's evaluation before and after the move; sacrifice, true when the move
// leaves any of the mover's pieces for a tempting capture; trapEval, the mover's
// best evaluation after a tempting reply of the other side (a capture that looks
// good, or a check that looks safe) that springs a trap.
// Limits on loss: Excellent up to 20, Good up to 50, Inaccuracy up to 120,
// Mistake up to 300, Blunder above 300.
// Book: a known opening move with loss below 300.
// Miss: the mover had a forced mate, or a winning game (at least +300), and the
// move lets it go (no forced mate after, or the win falls under +100).
// Brilliant: a sacrifice (of the moved piece or of any other piece) with loss up
// to 20 that keeps at least an equal game (after at least -20), when the mover
// was not already clearly winning (under +300).
// Great: the best move, with loss up to 20, when it is the only move that keeps
// the position in a better band than every other move. The bands are: winning
// (+300 or more), much better (+100 to +299), drawn (above -100 and under +100)
// and worse (-100 or less). A Great move must keep one of the first three bands
// while the best other legal move falls into a lower band: a win is lost under
// +300, a much better position is lost under +100, and the draw is lost under
// -100. So a +8 move is not Great when the next best move is +3 or +4, because
// both keep a win. `extra.secondBest` is the mover's evaluation after the best
// other legal move.
// A simple recapture is never Great: when the move takes back on the square the
// other side just moved to, and no other legal move can take back there, the
// move is obvious. `extra.recapture` skips the Great label.
// Tricky: a move that is not brilliant, with loss up to 50 and at least an equal
// game, that sets a trap: a capture for the other side that looks good (it wins
// material by the static count) is bad for them by at least 300. It does not
// need a sacrifice.
const LABEL_EXCELLENT = 20;
const LABEL_GOOD = 50;
const LABEL_INACCURACY = 120;
const LABEL_MISTAKE = 300;
const LABEL_WIN = 300;
const LABEL_WIN_GONE = 100;
const LABEL_BRILLIANT_MAX_BEFORE = 300;
const LABEL_TRAP_GAIN = 300;

function moveLabel(loss, wasBest, inBook, extra) {
    extra = extra || {};
    const before = typeof extra.before === 'number' ? extra.before : 0;
    const after = typeof extra.after === 'number' ? extra.after : 0;
    if (inBook && loss < LABEL_MISTAKE) return 'Book';
    if (!wasBest) {
        const mateLimit = MATE_SCORE / 2;
        const hadMate = before > mateLimit;
        const hasMate = after > mateLimit;
        if (hadMate && !hasMate && after > -mateLimit) return 'Miss';
        if (!hadMate && before >= LABEL_WIN && after < LABEL_WIN_GONE && loss >= LABEL_INACCURACY) return 'Miss';
    }
    if (extra.sacrifice && loss <= LABEL_EXCELLENT && after >= -LABEL_EXCELLENT && before < LABEL_BRILLIANT_MAX_BEFORE) return 'Brilliant';
    if (wasBest && !inBook && !extra.recapture && loss <= LABEL_EXCELLENT && typeof extra.secondBest === 'number') {
        const second = extra.secondBest;
        let onlyBand = false;
        if (after >= LABEL_WIN) onlyBand = second < LABEL_WIN;
        else if (after >= LABEL_WIN_GONE) onlyBand = second < LABEL_WIN_GONE;
        else if (after > -LABEL_WIN_GONE) onlyBand = second < -LABEL_WIN_GONE;
        if (onlyBand) return 'Great';
    }
    if (!wasBest && loss <= LABEL_GOOD && after >= -LABEL_GOOD &&
        typeof extra.trapEval === 'number' && extra.trapEval >= after + LABEL_TRAP_GAIN) return 'Tricky';
    if (wasBest) return 'Best';
    if (loss >= LABEL_MISTAKE) return 'Blunder';
    if (loss >= LABEL_INACCURACY) return 'Mistake';
    if (loss >= LABEL_GOOD) return 'Inaccuracy';
    if (loss <= LABEL_EXCELLENT) return 'Excellent';
    return 'Good';
}

// Accuracy, using the method from Lichess: turn each engine evaluation into a
// winning chance (Win%), score each move by the drop in Win%, then combine the
// move scores with a volatility-weighted mean and a harmonic mean.
const ACC_WIN_CP = 0.00368208;
const ACC_A = 103.1668100711649;
const ACC_B = -0.04354415386753951;
const ACC_C = -3.166924740191411;

function winPercentFromCp(cp) {
    const value = 50 + 50 * (2 / (1 + Math.exp(-ACC_WIN_CP * cp)) - 1);
    return value < 0 ? 0 : (value > 100 ? 100 : value);
}

function accuracyFromWinPercents(before, after) {
    if (after >= before) return 100;
    const drop = before - after;
    const raw = ACC_A * Math.exp(ACC_B * drop) + ACC_C + 1;
    return raw < 0 ? 0 : (raw > 100 ? 100 : raw);
}

function standardDeviation(values) {
    if (values.length < 2) return 0;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / values.length;
    return Math.sqrt(variance);
}

// evalsWhite: White's evaluation in centipawns for each position: before move 1,
// after move 1, ..., after the last move. Returns { w, b } accuracy in percent
// (0 to 100), or null for a side that made no moves.
function computeAccuracy(evalsWhite) {
    const n = evalsWhite.length - 1;
    if (n < 1) return { w: null, b: null };
    const wins = evalsWhite.map(cp => winPercentFromCp(cp));
    // Window size follows Lichess: the game is cut into windows of 2 to 8 positions.
    // A move is weighted by the standard deviation of Win% in its window.
    const windowSize = Math.max(2, Math.min(8, Math.floor(n / 10)));
    const windows = [];
    const pad = Math.min(windowSize, wins.length) - 2;
    for (let i = 0; i < pad; i++) windows.push(wins.slice(0, windowSize));
    for (let i = 0; i + windowSize <= wins.length; i++) windows.push(wins.slice(i, i + windowSize));
    const weights = [];
    for (let i = 0; i < n; i++) {
        const window = windows[i] || wins.slice(0, Math.min(windowSize, wins.length));
        weights.push(Math.max(0.5, Math.min(12, standardDeviation(window))));
    }
    const accuracies = [];
    for (let i = 0; i < n; i++) {
        const whiteMove = i % 2 === 0;
        const before = whiteMove ? wins[i] : 100 - wins[i];
        const after = whiteMove ? wins[i + 1] : 100 - wins[i + 1];
        accuracies.push(accuracyFromWinPercents(before, after));
    }
    const result = { w: null, b: null };
    for (const [color, parity] of [['w', 0], ['b', 1]]) {
        const items = [];
        for (let i = parity; i < n; i += 2) items.push({ acc: accuracies[i], weight: weights[i] });
        if (items.length === 0) continue;
        let sumWeight = 0;
        let sumWeighted = 0;
        let sumInverse = 0;
        let allPositive = true;
        for (const item of items) {
            sumWeight += item.weight;
            sumWeighted += item.acc * item.weight;
            if (item.acc > 0) sumInverse += 1 / item.acc;
            else allPositive = false;
        }
        const weighted = sumWeight > 0 ? sumWeighted / sumWeight : 0;
        const harmonic = allPositive && sumInverse > 0 ? items.length / sumInverse : 0;
        result[color] = (weighted + harmonic) / 2;
    }
    return result;
}

// Review a finished game. `moves` is the list of move objects that were played, in order.
// Returns one row per move: { move, san, evalWhite, loss, label }.
// evalWhite is the evaluation after the move in centipawns from White's point of view.
function analyzeGame(moves, depth) {
    const level = { depth: depth || 3, time: 4000 };
    let s = createInitialState();
    let before = searchBestMove(s, level);
    const rows = [];
    const played = [];
    let prevMove = null;
    for (const move of moves) {
        const legal = legalMoves(s);
        const legalMove = legal.find(m => sameMove(m, move));
        if (!legalMove) break;
        const mover = s.turn;
        const san = toSAN(s, legalMove, legal);
        played.push(san);
        const inBook = isBookMove(played);
        const beforeForMover = before.score;
        const wasBest = sameMove(legalMove, before.move);

        const next = childState(s, applyMove(s, legalMove));
        const nextMoves = legalMoves(next);
        let afterResult = null;
        let afterForMover;
        if (nextMoves.length === 0) {
            afterForMover = isKingInCheck(next.board, next.turn) ? MATE_SCORE : 0;
        } else {
            afterResult = searchBestMove(next, level, nextMoves);
            afterForMover = -afterResult.score;
        }

        let loss = beforeForMover - afterForMover;
        if (!isFinite(loss) || loss < 0) loss = 0;
        if (loss > MATE_SCORE) loss = MATE_SCORE;

        // A sacrifice offer: a new tempting capture for the other side (see sacrificeOffer).
        const sacrifice = sacrificeOffer(s, legalMove);
        let trapEval = null;
        if (!wasBest && !(inBook && loss < LABEL_MISTAKE) && loss <= LABEL_GOOD && afterForMover >= -LABEL_GOOD) {
            for (const cand of trapCandidates(s, legalMove, 3)) {
                let moverEval;
                if (legalMoves(cand.state).length === 0) {
                    moverEval = isKingInCheck(cand.state.board, cand.state.turn) ? -MATE_SCORE : 0;
                } else {
                    moverEval = searchBestMove(cand.state, level).score;
                }
                if (trapEval === null || moverEval > trapEval) trapEval = moverEval;
            }
        }
        const recapture = simpleRecapture(s, legalMove, prevMove);
        const label = moveLabel(loss, wasBest, inBook, {
            before: beforeForMover, after: afterForMover, sacrifice, trapEval, recapture
        });

        const evalWhite = mover === 'w' ? afterForMover : -afterForMover;
        rows.push({ move: legalMove, san, evalWhite, loss, label });

        prevMove = legalMove;
        s = next;
        before = afterResult || { move: null, score: -afterForMover };
    }
    return rows;
}

// Wrap PGN move tokens at 80 columns. Parentheses stay close to the moves
// inside them: "(1. d4)", not "( 1. d4 )".
function wrapPGNText(tokens) {
    const lines = [];
    let line = '';
    for (const token of tokens) {
        const attach = token === ')' || (line && line.endsWith('('));
        const glue = !line || attach ? '' : ' ';
        if (line && !attach && line.length + glue.length + token.length > 80) {
            lines.push(line);
            line = token;
        } else {
            line = line ? line + glue + token : token;
        }
    }
    if (line) lines.push(line);
    return lines.join('\n');
}

// Build PGN text for the game. `state.history` holds the SAN moves.
// meta: { white, black, date, result } (result is '1-0', '0-1', '1/2-1/2' or '*').
function toPGN(state, meta) {
    meta = meta || {};
    const result = meta.result || '*';
    const white = meta.white || 'White';
    const black = meta.black || 'Black';
    let date = meta.date;
    if (!date) {
        const now = new Date();
        const pad = n => String(n).padStart(2, '0');
        date = `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())}`;
    }
    const headers = [
        '[Event "Browser Chess"]',
        '[Site "Browser Chess"]',
        `[Date "${date}"]`,
        '[Round "-"]',
        `[White "${white}"]`,
        `[Black "${black}"]`,
        `[Result "${result}"]`
    ];
    if (meta.timeControl) headers.push(`[TimeControl "${meta.timeControl}"]`);
    const tokens = [];
    const moves = state.history || [];
    for (let i = 0; i < moves.length; i += 2) {
        tokens.push(`${i / 2 + 1}.`);
        tokens.push(moves[i]);
        if (i + 1 < moves.length) tokens.push(moves[i + 1]);
    }
    tokens.push(result);
    return headers.join('\n') + '\n\n' + wrapPGNText(tokens) + '\n';
}

// Build PGN text for the move tree of the analysis board. `root` is the tree
// node { children: [...] }; each move node has `san` and `ply` (1 for the first
// move), and `children`. The first child of a position is the main line; the
// other children are side variations, written in parentheses after the main
// move. `startFen` is the FEN of the root position: when it is not the normal
// start position, the PGN gets SetUp and FEN headers.
function toTreePGN(root, startFen, meta) {
    meta = meta || {};
    const result = meta.result || '*';
    const white = meta.white || 'White';
    const black = meta.black || 'Black';
    let date = meta.date;
    if (!date) {
        const now = new Date();
        const pad = n => String(n).padStart(2, '0');
        date = `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())}`;
    }
    const fen = String(startFen || '').trim();
    const parts = fen.split(/\s+/);
    const startTurn = parts[1] === 'b' ? 'b' : 'w';
    const fullmove = Math.max(1, parseInt(parts[5], 10) || 1);
    const normalStart = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
    const isNormal = parts.slice(0, 4).join(' ') === normalStart;
    const headers = [
        '[Event "Browser Chess"]',
        '[Site "Browser Chess"]',
        `[Date "${date}"]`,
        '[Round "-"]',
        `[White "${white}"]`,
        `[Black "${black}"]`,
        `[Result "${result}"]`
    ];
    if (fen && !isNormal) {
        headers.push('[SetUp "1"]');
        headers.push(`[FEN "${fen}"]`);
    }
    const tokens = [];
    const appendMove = (node, lineStart) => {
        const whiteMoves = startTurn === 'b' ? node.ply % 2 === 0 : node.ply % 2 === 1;
        const number = fullmove + Math.ceil(node.ply / 2) - 1;
        if (whiteMoves) tokens.push(number + '.');
        else if (lineStart) tokens.push(number + '...');
        tokens.push(node.san);
    };
    function writePosition(parent, firstOfLine) {
        if (!parent || !parent.children || parent.children.length === 0) return;
        const main = parent.children[0];
        appendMove(main, firstOfLine);
        for (let i = 1; i < parent.children.length; i++) {
            tokens.push('(');
            writeVariation(parent.children[i]);
            tokens.push(')');
        }
        writePosition(main, false);
    }
    function writeVariation(node) {
        appendMove(node, true);
        writePosition(node, false);
    }
    writePosition(root, true);
    tokens.push(result);
    return headers.join('\n') + '\n\n' + wrapPGNText(tokens) + '\n';
}

// Read the moves from PGN text, for example an exported game or a game from
// another site. Headers, comments, variations, move numbers and annotations are
// skipped; 0-0 and 0-0-0 become O-O and O-O-O. The moves are not checked here:
// the caller plays them with the rules. Returns { headers, moves, result }.
function parsePGN(text) {
    const headers = {};
    let body = String(text || '').replace(/\r\n?/g, '\n');
    body = body.replace(/^\s*\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/gm, (all, key, value) => {
        headers[key] = value.replace(/\\(.)/g, '$1');
        return '';
    });
    let prev;
    // Comments in braces, including several in a row.
    do { prev = body; body = body.replace(/\{[^}]*\}/g, ' '); } while (body !== prev);
    // Comments to the end of the line.
    body = body.replace(/;[^\n]*/g, ' ');
    // Variations in brackets, including nested ones.
    do { prev = body; body = body.replace(/\([^()]*\)/g, ' '); } while (body !== prev);
    // Numeric annotations ($1) and move notes (!, ?).
    body = body.replace(/\$\d+/g, ' ').replace(/[!?]+/g, '');
    // Move numbers, also when they touch the move: "1.e4", "12...Nf6".
    body = body.replace(/\d+\s*\.+\s*/g, ' ');
    const tokens = body.split(/\s+/).filter(Boolean);
    const moves = [];
    let result = headers.Result || '*';
    for (const raw of tokens) {
        let token = raw;
        if (/^0-0-0/.test(token)) token = 'O-O-O' + token.slice(5);
        else if (/^0-0/.test(token)) token = 'O-O' + token.slice(3);
        if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) { result = token; break; }
        if (/^[0-9]+$/.test(token)) continue;
        if (token === 'e.p.' || token === 'e.p' || token === '...') continue;
        moves.push(token);
    }
    return { headers, moves, result };
}

// Game status for the side to move: 'playing', 'check', 'checkmate', 'stalemate',
// 'fifty-move' (draw) or 'threefold' (draw by threefold repetition).
function getStatus(state) {
    const moves = legalMoves(state);
    const inCheck = isKingInCheck(state.board, state.turn);
    if (moves.length === 0) return inCheck ? 'checkmate' : 'stalemate';
    // Fifty-move rule: 100 half moves (50 for each side) without a pawn move or a capture.
    if (state.halfmove >= 100) return 'fifty-move';
    // Threefold repetition: the same position for the third time.
    if (state.keys && state.keys.length > 0) {
        const current = state.keys[state.keys.length - 1];
        let count = 0;
        for (const k of state.keys) if (k === current) count++;
        if (count >= 3) return 'threefold';
    }
    return inCheck ? 'check' : 'playing';
}

// ---- Time controls ----

// Popular time controls. base and inc are in seconds. base 0 means no clock.
const TIME_CONTROLS = [
    { id: 'unlimited', name: 'Unlimited (no clock)', category: 'Casual', base: 0, inc: 0 },
    { id: '1+0', name: '1+0', category: 'Bullet', base: 60, inc: 0 },
    { id: '1+1', name: '1+1', category: 'Bullet', base: 60, inc: 1 },
    { id: '2+1', name: '2+1', category: 'Bullet', base: 120, inc: 1 },
    { id: '3+0', name: '3+0', category: 'Blitz', base: 180, inc: 0 },
    { id: '3+2', name: '3+2', category: 'Blitz', base: 180, inc: 2 },
    { id: '5+0', name: '5+0', category: 'Blitz', base: 300, inc: 0 },
    { id: '5+3', name: '5+3', category: 'Blitz', base: 300, inc: 3 },
    { id: '10+0', name: '10+0', category: 'Rapid', base: 600, inc: 0 },
    { id: '10+5', name: '10+5', category: 'Rapid', base: 600, inc: 5 },
    { id: '15+10', name: '15+10', category: 'Rapid', base: 900, inc: 10 },
    { id: '30+0', name: '30+0', category: 'Classical', base: 1800, inc: 0 }
];

// Text for a clock time in milliseconds: "1:05", "0:09.4" under ten seconds,
// or "1:02:03" for an hour or more. Seconds are rounded up, so 1:00 stays on
// the clock for the first second and 0:00 is shown only when the time is gone.
function formatClock(ms) {
    if (!(ms > 0)) return '0:00';
    if (ms < 10000) {
        const tenths = Math.floor(ms / 100);
        return '0:0' + Math.floor(tenths / 10) + '.' + (tenths % 10);
    }
    const total = Math.ceil(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = n => String(n).padStart(2, '0');
    if (h > 0) return h + ':' + pad(m) + ':' + pad(s);
    return m + ':' + pad(s);
}

// True if `color` can still checkmate with the pieces on the board.
// A lone king, or a king with one bishop or one knight, cannot checkmate.
function hasMatingMaterial(board, color) {
    let minors = 0;
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const p = board[r][c];
            if (!p || p.color !== color) continue;
            if (p.type === 'p' || p.type === 'r' || p.type === 'q') return true;
            if (p.type === 'b' || p.type === 'n') minors++;
        }
    }
    return minors >= 2;
}

// Result when `flaggedColor` runs out of time. The other side wins, unless
// it has no way to checkmate (then the game is a draw).
function timeoutInfo(board, flaggedColor) {
    const other = flaggedColor === 'w' ? 'b' : 'w';
    const name = c => c === 'w' ? 'White' : 'Black';
    if (!hasMatingMaterial(board, other)) {
        return {
            winner: null,
            draw: true,
            text: `${name(flaggedColor)} ran out of time, but ${name(other)} cannot checkmate. The game is a draw.`
        };
    }
    return { winner: other, draw: false, text: `${name(flaggedColor)} ran out of time. ${name(other)} wins.` };
}

// Export for Node tests.
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        FILES, inside, cloneBoard, createInitialBoard, createInitialState,
        findKing, isKingInCheck, isAttacked, pseudoMovesForPiece, applyMove,
        legalMoves, makeMove, premoveLegalMoves, toSAN, getStatus, positionKey,
        temptingCapture, sacrificeOffer, temptingReplies, captureReplies, trapCandidates, staticCaptureGain, simpleRecapture,
        LEVELS, evaluateBoard, negamax, pickComputerMove, searchBestMove,
        evaluatePosition, computerAcceptsDraw, computerOffersDraw, playerMoveScores, analyzeGame, moveLabel, childState, computeAccuracy, sameMove, hashState,
        OPENING_BOOK, isBookMove, bookContinuations, openingNameFor, toPGN, parsePGN, toTreePGN,
        TIME_CONTROLS, formatClock, hasMatingMaterial, timeoutInfo, engineClockBudget, MATE_SCORE,
        DRAW_OFFER_CP, DRAW_OFFER_SAFE_MARGIN, DRAW_OFFER_SAFE_MOVES, DRAW_OFFER_LINES, computerThinkTime,
        quietMoveStats, humanMoveTemperature, pickHumanMove
    };
}
