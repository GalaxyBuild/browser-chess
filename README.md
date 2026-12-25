# Browser Chess

A simple two-player chess game that runs in the browser. Two players share one screen. White moves first.

## Features

- A clickable 8x8 board with pieces and coordinates.
- Legal move hints: dots for empty squares and rings for captures.
- Check, checkmate and stalemate are detected and shown.
- Castling on both sides, with the normal rules: no castling out of check, through check, or after the king or rook moves.
- En passant and pawn promotion. The player picks the new piece.
- A move list and a list of captured pieces.
- A "New game" button.

## Run it

Open `index.html` in a browser. No build step and no server are needed.

## Files

- `index.html`: the page.
- `style.css`: the styles.
- `chess.js`: the chess rules. It has no page code, so it can run in Node.
- `script.js`: the page logic and rendering.
- `test.js`: a small Node test for the rules.

## Test

```
node test.js
```

## Limits

- No computer opponent.
- No draw rules by repetition or the fifty-move rule.
- No move history undo or takeback.
