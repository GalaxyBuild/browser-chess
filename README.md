# Browser Chess

A simple chess game that runs in the browser. Two players share one screen, or you can play against the computer.

## Features

- A clickable 8x8 board with pieces and coordinates. Click or drag a piece to move it.
- Legal move hints: dots for empty squares and rings for captures.
- Check, checkmate and stalemate are detected and shown.
- Draw rules: the fifty-move rule (50 moves by each side with no pawn move and no capture) and threefold repetition (the same position three times). The game ends as a draw when either rule applies.
- Castling on both sides, with the normal rules: no castling out of check, through check, or after the king or rook moves.
- En passant and pawn promotion. The player picks the new piece.
- A move list in standard chess notation (SAN): `e4`, `Nf3`, `exd5`, `Nge2`, `R1a2`, `e8=Q+`, `O-O`, `O-O-O`, `Qh4#`.
- A list of captured pieces.
- A "New game" button.
- Resign and Offer draw buttons.
- An Export PGN button. It downloads the game as a PGN file with the player names, the date, the result and the moves.
- An Analyze game button for finished games. It shows an evaluation and a label for each move: Book (a known opening move), Best, Good, Inaccuracy, Mistake or Blunder. It also shows a short summary and a board review: click a move to see that position, or use the left and right arrow keys to go back and forth one move at a time.
- When the game ends, the board shows no selection and no legal move markers.
- An evaluation bar next to the board. White is at the bottom of the bar. The bar uses the Stockfish chess engine (version 16, single thread), and it moves as Stockfish finds a deeper answer, so blunders show right away. When Stockfish cannot run (see Run it), the bar uses the built-in search instead. The "Eval bar" button turns it on and off.

## Modes

- **Two players:** two players share the screen. The board flips after each move, so the player to move is always at the bottom. Resign resigns for the side to move. Offer draw asks the other player to accept or decline.
- **Play computer:** you play White and stay at the bottom. The computer plays Black. Pick the computer rating: 250, 400, 600, 800, 1000, 1200, 1500, 1800, 2100, 2400 or 2700. A lower rating plays random moves more often and looks less deep. The 2100, 2400 and 2700 levels search with a time limit and look deeper (the 2700 level can use about 2.4 seconds per move). If you offer a draw, the computer accepts when it is not ahead and declines when it is winning. The computer can also offer a draw itself. It does this when the position is nearly equal (the evaluation is between -1.5 and +1.5 pawns), from move 20 on, and at most once per game. You can accept or decline.

Changing the mode or the computer rating starts a new game.

## Run it

Extract the ZIP to a folder, then open `index.html` in a browser. No build step is needed. Keep `chess.js`, `book.js`, `stockfish-nnue-16-single.js` and `stockfish-nnue-16-single.wasm` in the same folder as `index.html`. Do not run the game from inside the ZIP preview.

Stockfish runs in a web worker. Browsers block workers on local files, so the eval bar uses Stockfish only when the page is served by a web server (for example, GitHub Pages or `npx serve`). When you open `index.html` as a file, the eval bar uses the built-in search instead.

## Files

- `index.html`: the page, the styles and the game logic.
- `chess.js`: the chess rules, the computer player, the analysis and the draw decision. It loads `book.js`.
- `book.js`: the opening book (about 200 lines in SAN).
- `stockfish-nnue-16-single.js` and `stockfish-nnue-16-single.wasm`: the Stockfish 16 engine for the eval bar (GPLv3, see `STOCKFISH-LICENSE.txt`).
- `test.js`: a small Node test for the rules, notation, computer player, draw decision and analysis. It loads `chess.js`.

## Test

```
node test.js
```

## Limits

- The computer always plays Black. You cannot pick the Black side yet.
- The computer uses a simple board evaluation. The top levels search deeper, but they are not a full chess engine. The eval bar uses Stockfish only when the page is served by a web server.
- The analysis uses a short search (3 moves ahead). It can miss deep mistakes.
- The opening book has about 200 main lines. Many common opening moves are labeled Book, but the book is not complete.
- No insufficient material rule.
- No move history undo or takeback.
