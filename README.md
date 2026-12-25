# Browser Chess

A simple two-player chess game that runs in the browser. Two players share one screen. White moves first. You can also play against the computer.

## Features

- A clickable 8x8 board with pieces and coordinates. Click or drag a piece to move it.
- Legal move hints: dots for empty squares and rings for captures.
- Check, checkmate and stalemate are detected and shown.
- Castling on both sides, with the normal rules: no castling out of check, through check, or after the king or rook moves.
- En passant and pawn promotion. The player picks the new piece.
- A move list in standard chess notation (SAN): `e4`, `Nf3`, `exd5`, `Nge2`, `R1a2`, `e8=Q+`, `O-O`, `O-O-O`, `Qh4#`.
- A list of captured pieces.
- A "New game" button.

## Modes

- **Two players:** two players share the screen. The board flips after each move, so the player to move is always at the bottom.
- **Play computer:** you play White and stay at the bottom. The computer plays Black. Pick the computer rating in the list: 250, 400, 600, 800, 1000, 1200, 1500, 1800 or 2100. A lower rating plays random moves more often and looks less deep. The top ratings look 4 moves ahead.

Changing the mode or the computer rating starts a new game.

## Run it

Open `index.html` in a browser. No build step and no server are needed. The game is one file, so it works even if you open it straight from the ZIP. Do not run it from inside the ZIP preview. Extract it first, or open the file from the extracted folder.

## Files

- `index.html`: the whole game. It holds the page, the styles, the chess rules and the computer player.
- `test.js`: a small Node test for the chess rules, notation and computer player. It reads the rules from `index.html`.

## Test

```
node test.js
```

## Limits

- The computer always plays Black. You cannot pick the Black side yet.
- The computer looks at most 4 moves ahead. It is not a strong engine.
- No draw rules by repetition or the fifty-move rule.
- No move history undo or takeback.
