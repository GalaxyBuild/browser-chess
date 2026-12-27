# Browser Chess

A simple chess game that runs in the browser. Two players share one screen, or you can play against the computer.

## Features

- A clickable 8x8 board with pieces and coordinates. Click or drag a piece to move it.
- Legal move hints: dots for empty squares and rings for captures.
- Check, checkmate and stalemate are detected and shown.
- Draw rules: the fifty-move rule (50 moves by each side with no pawn move and no capture) and threefold repetition (the same position three times). The game ends as a draw when either rule applies.
- Castling on both sides, with the normal rules: no castling out of check, through check, or after the king or rook moves.
- En passant and pawn promotion. The player picks the new piece.
- An accuracy score in the game analysis, shown as a percent for each side: White and Black, or Player and Computer in Play computer mode. It uses the method from Lichess: Stockfish evaluations are turned into winning chances (Win%), each move is scored by the drop in Win%, and the game score is the average of a weighted mean (weighted by how much the winning chance changed around the move) and a harmonic mean of the move scores.
- A move list in standard chess notation (SAN): `e4`, `Nf3`, `exd5`, `Nge2`, `R1a2`, `e8=Q+`, `O-O`, `O-O-O`, `Qh4#`.
- A list of captured pieces. The side that is ahead in material shows the lead, for example "(+3)".
- Clocks and time controls. Pick a time control in the menu: 1+0, 1+1 and 2+1 (Bullet), 3+0, 3+2, 5+0 and 5+3 (Blitz), 10+0, 10+5 and 15+10 (Rapid), 30+0 (Classical), or Unlimited (no clock). The first number is the starting minutes for each side; the second number is the increment in seconds added after each move. The two clocks sit above the board: the active clock has a blue border, turns orange under 20 seconds and red under 10 seconds, and shows tenths of a second under 10 seconds. When a clock reaches zero, that side loses on time, unless the other side cannot checkmate (then the game is a draw). A move that is made at zero time does not count. In Play computer mode the computer has the same clock; it keeps its engine search inside the time it has left. With a clock, the strong levels (2100 and up) plan their search time from the time left and the increment: they spend about 5% of the time left on each move, plus most of the increment when there is one, keep a small reserve, and never use more than the level's own time limit. So in bullet the engine thinks fast and does not flag. With a clock, the eval bar also stops searching while the computer is about to move, so the engine is free for the move. The computer waits 0.1 seconds before it starts its move in a clock game (0.3 seconds without a clock).
- Premoves. While the other side is to move, pick your piece and the target square to set a premove. The square pair gets a blue border. When your turn comes the premove plays at once if it is still legal; if it is not legal, it is dropped. You can premove a castle (the king and rook must have the right and the path must be empty) and a recapture onto one of your own pieces that the other side attacks. The real move rules run when your turn comes. A piece you hold in a drag stays in your hand when the other side moves. Right-click the board to cancel a premove or a selection. In Play computer mode you can premove while the computer thinks. In the analysis review there are no premoves.
- Board feel. A dragged piece follows the pointer under the finger or cursor, scales up a little, and slides back cleanly if the drag is cancelled. A piece that just moved slides from its old square to the new one. If the pointer is released outside the window, or the window loses focus, the drag ends with no piece left on the cursor.
- A "New game" button.
- Phone layout: on a screen 640 px wide or less, the clocks and the board come first, and the controls move below the board. The tool buttons sit in two columns and are at least 42 px tall, the clocks show the name above the time, and nothing scrolls sideways. The desktop layout does not change.
- Resign and Offer draw buttons.
- Takeback button in Play computer mode. It takes back your last move and the computer's reply, so you can try a different move.
- Opening name under the Moves title, for example "Opening: Sicilian Defense: Najdorf Variation". The name comes from the longest line of the opening dataset that matches the moves played. It updates while you play and while you review the analysis.
- Sound effects made in the browser (no sound files): a sound for a move, a capture, castling, a promotion, a check, and the end of the game (win, loss or draw). The "Sound" button turns them on and off.
- A result popup when the game ends. It shows the result (checkmate, draw, resignation, and so on) and has "New game" and "Close" buttons. A click outside the popup also closes it.
- An Export PGN button. It downloads the game as a PGN file with the player names, the date, the result, the time control and the moves.
- An Analyze game button for finished games. It shows an evaluation and a label for each move: Book (a known opening move), Brilliant, Best, Excellent, Good, Tricky, Inaccuracy, Mistake, Miss or Blunder. When Stockfish runs, the review uses Stockfish (depth 14) for the evaluations and labels, so it matches the eval bar. It also shows an accuracy score for each player, a short summary and a board review: click a move to see that position, or use the left and right arrow keys to go back and forth one move at a time.   While you review a move position, the eval bar shows the evaluation that the analysis found for that position, and the message under the board shows it too (for example "Eval: +0.2"). The review board always keeps White at the bottom. Use the "Flip Board" button in the analysis to put Black at the bottom. The analysis card also shows the best line that Stockfish found for the reviewed position (for example "Best line: e5 Nf3 Nc6"), and the "Start position" button goes to move 0. The analysis board is free: you can move pieces from any reviewed position to try out a line. The eval bar then searches the new position with Stockfish and shows the live best line. The left arrow key takes back the last move you played on the analysis board. The game itself does not change.
- When the game ends, the board shows no selection and no legal move markers.
- An evaluation bar next to the board. White is at the bottom of the bar. The bar uses the Stockfish chess engine (version 16, single thread), and it moves as Stockfish finds a deeper answer, so blunders show right away. The evaluation starts again by itself after every move, for both players and for the computer. In Play computer mode it also runs while the computer thinks. The computer waits until the bar has seen the new position (depth 12, or 1.5 seconds at most) before it plays its reply, so a blunder by the player shows before the computer answers. The bar keeps searching up to depth 30 while you think, with a 128 MB hash table, and it shows the mate distance when a mate is found (for example "+M3"). Weak computer levels use a lower Skill Level setting in Stockfish, which the bar resets to full strength after the move. Stockfish also runs when you open `index.html` as a local file. If the engine cannot start, the bar and the analysis use the built-in search instead. The "Eval bar" button turns the bar on and off.

## Modes

- **Two players:** two players share the screen. The board flips after each move, so the player to move is always at the bottom. Resign resigns for the side to move. Offer draw asks the other player to accept or decline.
- **Play computer:** pick your side, White or Black. The board stays flipped for you, so your pieces are at the bottom. If you pick Black, the computer plays White and moves first. Pick the computer rating: 250, 400, 600, 800, 1000, 1200, 1500, 1800, 2100, 2400, 2700, 2800, 2900, 3000 or 3200. A lower rating plays random moves more often and looks less deep. From 1800 up, the levels use Stockfish with a Skill Level setting (0 for 1800 up to 20 for 2900-3200) and a depth and time limit: the 3200 level plays at full Skill Level (20) and can search for up to 7 seconds per move. If Stockfish cannot start, these levels use the built-in search instead. Use Takeback to undo your last move and the computer's reply. If you offer a draw, the computer accepts when it is not ahead and declines when it is winning. The computer can also offer a draw itself. It does this only when the position is really level: the evaluation must be within half a pawn each way (-0.5 to +0.5) with no forced mate for either side, so it does not offer in a clear win such as +2. Both draw decisions use the Stockfish evaluation when the engine runs (depth 12), and the built-in search otherwise. The computer offers from move 20 on, and at most once per game. You can accept or decline.

Changing the mode or the computer rating starts a new game.

## Run it

Extract the ZIP to a folder, then open `index.html` in a browser. No build step is needed. Keep `chess.js`, `book.js`, `stockfish-nnue-16-single.js`, `stockfish-nnue-16-single.wasm` and `stockfish-local.js` in the same folder as `index.html`. Do not run the game from inside the ZIP preview.

When the page is opened as a local file, browsers block web workers that load another file. To run Stockfish there, the page loads `stockfish-local.js`. This file packs the engine script and the wasm file into one script, and the page starts the engine from a blob worker. When the page is served by a web server (for example, GitHub Pages or `npx serve`), the page loads `stockfish-nnue-16-single.js` directly.

## Files

- `index.html`: the page, the styles and the game logic.
- `chess.js`: the chess rules, the computer player, the analysis and the draw decision. It loads `book.js`.
- `book.js`: the opening book (about 2580 lines in SAN) and the opening names (about 3860 lines, from the same dataset). It is built from the Lichess openings list (the lichess-org/chess-openings dataset, CC0). Trap lines that end in checkmate are left out of the book.
- `stockfish-nnue-16-single.js` and `stockfish-nnue-16-single.wasm`: the Stockfish 16 engine for the eval bar and the game analysis (GPLv3, see `STOCKFISH-LICENSE.txt`).
- `stockfish-local.js`: the same engine script and wasm file packed into one script. The page uses it to start Stockfish when it is opened as a local file.
- `test.js`: a small Node test for the rules, notation, computer player, draw decision and analysis. It loads `chess.js`.

## Test

```
node test.js
```

## Limits

- The weaker computer levels (below 1800) use the built-in search with a simple board evaluation. The strong levels use Stockfish when it starts; if not, they fall back to the built-in search.
- Takeback works in Play computer mode only, not in two-player mode, and only before the game ends.
- When Stockfish runs, the analysis searches each position to depth 14. It can take a few seconds for a short game and longer for a long game. If Stockfish cannot start, the analysis uses a short built-in search (3 moves ahead).
- The accuracy uses the published Lichess method with Stockfish evaluations. Chess.com uses its own score (CAPS2) and does not publish its formula, so the accuracy here can differ from the Chess.com number. Move labels use these limits on lost score: 20 (Excellent or better), 50 (Good), 120 (Inaccuracy), 300 (Mistake) and Blunder above 300 centipawns. A move is Miss when the mover had a forced mate, or a winning game (at least +3 pawns), and the move lets it go (no forced mate after, or the win falls under +1 pawn). A move is Brilliant when it offers a piece to a lower-value enemy piece (a pawn can take it), loses at most 20 centipawns, keeps at least an equal game, and the mover was not already clearly winning (under +5 pawns). A move is Tricky when it offers a piece in the same way, is not Brilliant, loses at most 50 centipawns and keeps at least an equal game, and the other side's capture of the offered piece is bad for them: taking it leaves the mover at least 3 pawns better than after the move itself. The review searches one extra position for each sacrifice offer to find Tricky moves.
- The opening book has about 2580 lines and covers the named openings from the Lichess list. A move leaves the book when the game goes outside those lines. A book move stays Book unless it loses a lot of score (for example, a named line that walks into a mate).
- The analysis board lets you try moves, but you cannot save a variation as a new game or export it.
- Clocks: the time is taken from the side to move about ten times a second. A new game, a change of mode, side, rating or time control, or the end of the game (resign, draw, checkmate, time out) resets or stops the clocks. Takeback does not give time back; the clocks keep running from where they are. In Play computer mode with a clock, the computer thinks for a human-like time. The time depends on the speed of the control: about 0.2 seconds per move in Bullet, about 1 second in Blitz, about 2.5 seconds in Rapid and about 4 seconds in Classical, plus a share of the increment. The time is shorter when little time is left. In a fast game the computer gets less search time, so it can miss the best move. The rating does not change: depth, Skill Level and noise stay the same.
- The insufficient material rule only applies on time: a player who runs out of time does not lose if the other side has only a king, or a king and one bishop or one knight.
- Opening names cover the named openings in the Lichess dataset. A game that leaves those lines shows the last name that matched.
