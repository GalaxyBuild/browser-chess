// Browser UI for the chess game. Uses the rules in chess.js.

const PIECE_GLYPHS = {
    w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
    b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' }
};

const boardEl = document.getElementById('board');
const turnEl = document.getElementById('turnIndicator');
const messageEl = document.getElementById('statusMessage');
const resetBtn = document.getElementById('resetBtn');
const moveListEl = document.getElementById('moveList');
const capturedByWhiteEl = document.getElementById('capturedByWhite');
const capturedByBlackEl = document.getElementById('capturedByBlack');

let state = createInitialState();
let selected = null;          // { r, c } or null
let legalForSelected = [];    // legal moves for the selected piece
let lastMove = null;          // { from, to } for highlighting
let pendingPromotion = null;  // { from, to }
let captured = { w: [], b: [] }; // pieces captured BY each color

function opposite(color) {
    return color === 'w' ? 'b' : 'w';
}

function colorName(color) {
    return color === 'w' ? 'White' : 'Black';
}

function render() {
    boardEl.innerHTML = '';
    const status = getStatus(state);
    const inCheck = isKingInCheck(state.board, state.turn);
    const kingSquare = inCheck ? findKing(state.board, state.turn) : null;

    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const square = document.createElement('div');
            square.className = 'square ' + ((r + c) % 2 === 0 ? 'light' : 'dark');
            square.dataset.r = r;
            square.dataset.c = c;

            if (lastMove && ((lastMove.from.r === r && lastMove.from.c === c) ||
                (lastMove.to.r === r && lastMove.to.c === c))) {
                square.classList.add('last-move');
            }
            if (selected && selected.r === r && selected.c === c) {
                square.classList.add('selected');
            }
            if (kingSquare && kingSquare.r === r && kingSquare.c === c) {
                square.classList.add('check');
            }

            const piece = state.board[r][c];
            if (piece) {
                const span = document.createElement('span');
                span.className = 'piece ' + (piece.color === 'w' ? 'white' : 'black');
                span.textContent = PIECE_GLYPHS[piece.color][piece.type];
                span.setAttribute('aria-label', `${colorName(piece.color)} ${pieceTypeName(piece.type)}`);
                square.appendChild(span);
            }

            // Legal target markers for the selected piece.
            if (selected) {
                const target = legalForSelected.find(m => m.to.r === r && m.to.c === c);
                if (target) {
                    const marker = document.createElement('span');
                    marker.className = (piece || target.enPassant) ? 'ring' : 'dot';
                    square.appendChild(marker);
                }
            }

            // Coordinates
            if (c === 0) {
                const rank = document.createElement('span');
                rank.className = 'coord rank';
                rank.textContent = 8 - r;
                square.appendChild(rank);
            }
            if (r === 7) {
                const file = document.createElement('span');
                file.className = 'coord file';
                file.textContent = FILES[c];
                square.appendChild(file);
            }

            square.addEventListener('click', () => onSquareClick(r, c));
            boardEl.appendChild(square);
        }
    }

    renderStatus(status);
    renderMoves();
    renderCaptured();
}

function pieceTypeName(type) {
    return { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' }[type];
}

function renderStatus(status) {
    turnEl.textContent = colorName(state.turn) + ' to move';
    if (status === 'checkmate') {
        messageEl.textContent = `Checkmate! ${colorName(opposite(state.turn))} wins.`;
    } else if (status === 'stalemate') {
        messageEl.textContent = 'Stalemate. The game is a draw.';
    } else if (status === 'check') {
        messageEl.textContent = `${colorName(state.turn)} is in check.`;
    } else {
        messageEl.textContent = '';
    }
}

function renderMoves() {
    moveListEl.innerHTML = '';
    const pairs = Math.ceil(state.history.length / 2);
    for (let i = 0; i < pairs; i++) {
        const li = document.createElement('li');
        const whiteMove = state.history[i * 2];
        const blackMove = state.history[i * 2 + 1];
        li.textContent = blackMove ? `${whiteMove} / ${blackMove}` : whiteMove;
        moveListEl.appendChild(li);
    }
    moveListEl.scrollTop = moveListEl.scrollHeight;
}

function renderCaptured() {
    capturedByWhiteEl.textContent = captured.w.map(p => PIECE_GLYPHS.b[p]).join(' ') || '—';
    capturedByBlackEl.textContent = captured.b.map(p => PIECE_GLYPHS.w[p]).join(' ') || '—';
}

function onSquareClick(r, c) {
    if (pendingPromotion) return;
    const status = getStatus(state);
    if (status === 'checkmate' || status === 'stalemate') return;

    const piece = state.board[r][c];

    // Pick up own piece
    if (piece && piece.color === state.turn) {
        if (selected && selected.r === r && selected.c === c) {
            selected = null;
            legalForSelected = [];
        } else {
            selected = { r, c };
            legalForSelected = legalMoves(state).filter(m => m.from.r === r && m.from.c === c);
        }
        render();
        return;
    }

    // Move to a legal target
    if (selected) {
        const candidates = legalForSelected.filter(m => m.to.r === r && m.to.c === c);
        if (candidates.length > 0) {
            if (candidates.length > 1 && candidates[0].promotion) {
                // Pawn promotion: pick a piece, then move.
                pendingPromotion = { from: selected, to: { r, c }, candidates };
                showPromotionDialog();
                return;
            }
            doMove(candidates[0]);
            return;
        }
        // Clicked an empty or enemy square that is not a target: clear selection.
        selected = null;
        legalForSelected = [];
        render();
    }
}

// Show a small menu over the promotion square. The player picks a piece.
function showPromotionDialog() {
    const overlay = document.createElement('div');
    overlay.className = 'promotion-overlay';
    overlay.innerHTML = '<div class="promotion-dialog" role="dialog" aria-label="Choose promotion piece"></div>';
    const dialog = overlay.firstChild;
    const color = state.turn;
    for (const type of ['q', 'r', 'b', 'n']) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'promotion-btn';
        btn.textContent = PIECE_GLYPHS[color][type];
        btn.setAttribute('aria-label', pieceTypeName(type));
        btn.addEventListener('click', () => {
            const move = pendingPromotion.candidates.find(m => m.promotion === type);
            pendingPromotion = null;
            overlay.remove();
            doMove(move);
        });
        dialog.appendChild(btn);
    }
    document.body.appendChild(overlay);
}

function doMove(move) {
    const piece = state.board[move.from.r][move.from.c];
    let capturedPiece = null;
    if (move.enPassant) {
        const capRow = move.to.r + (piece.color === 'w' ? 1 : -1);
        capturedPiece = state.board[capRow][move.to.c];
    } else if (state.board[move.to.r][move.to.c]) {
        capturedPiece = state.board[move.to.r][move.to.c];
    }

    if (makeMove(state, move)) {
        if (capturedPiece) captured[piece.color].push(capturedPiece.type);
        lastMove = { from: move.from, to: move.to };
        selected = null;
        legalForSelected = [];
        render();
    }
}

resetBtn.addEventListener('click', () => {
    state = createInitialState();
    selected = null;
    legalForSelected = [];
    lastMove = null;
    pendingPromotion = null;
    captured = { w: [], b: [] };
    document.querySelectorAll('.promotion-overlay').forEach(el => el.remove());
    render();
});

render();
