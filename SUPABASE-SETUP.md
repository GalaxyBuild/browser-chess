# Online chess: Supabase setup guide

This file is the step-by-step setup for live online chess (accounts, matchmaking,
ratings, leaderboards, stats). The database itself is in
[`supabase-schema.sql`](supabase-schema.sql). The game code is not wired to it
yet; that comes after these steps.

The site stays on GitHub Pages. Supabase is only the backend: sign-in, the
shared database and realtime updates.

---

## What you will do (short list)

1. Create a free Supabase project.
2. Run `supabase-schema.sql` in the SQL Editor.
3. Turn on email confirmation and change the "Confirm signup" email to show
   the 6-digit code.
4. Turn on Google sign-in (Google Cloud Console + Supabase Auth).
5. Set the site URL and redirect URLs.
6. Check the realtime tables, and copy the Project URL and anon key.

You need a Google account for step 4 and access to the email that Supabase
sends the signup code from (for testing, the built-in sender is enough; for
real players add your own SMTP server, see step 3).

---

## Step 1. Create the project

1. Go to <https://supabase.com/dashboard> and sign in.
2. **New project**. Pick a name (for example `browser-chess`), a strong
   database password (keep it somewhere safe; you do not need to send it to
   me), and a region near your players.
3. Wait about two minutes until the project is ready.
4. Find your **project ref**: open **Project Settings -> General**. The
   **Reference ID** is the part of your Project URL before `.supabase.co`.
   In this guide it is written as `<project-ref>`.

---

## Step 2. Run the SQL

1. Open **SQL Editor** in the left menu, click **New query**.
2. Open `supabase-schema.sql` from this repository, copy all of it, paste it
   in the editor, and click **Run**.
3. The result should say **Success**. If it shows an error, send me the error
   text (do not change the SQL by hand).

The script is safe to run again: it drops and recreates the five online tables
and rebuilds profiles from existing accounts. A re-run deletes online games,
queue entries and online ratings, and every rating starts again at 1200.

What the script creates:

| Object | What it is |
| --- | --- |
| `profiles` | One row per account: id (same as `auth.users.id`) and username. Created by a trigger for email signup and Google sign-in. |
| `player_ratings` | Four rows per player, one per category (Bullet, Blitz, Rapid, Classical): rating (starts at 1200), games, wins, losses, draws. |
| `games` | One row per online game: players, category, time control, clocks, turn, status, result, reason, rating before/after, draw offer, and the Game Review analysis (`analysis`) of a finished game. |
| `moves` | One row per move: game, ply, color, UCI, SAN, FEN after the move. |
| `matchmaking_queue` | Players who are waiting for a game, with category, time control, rating, rated flag, status and game id. |
| `player_stats` view | Player + category + rating + games/wins/losses/draws + win rate. |
| `leaderboards` view | Rank, username, rating and stats per category, best rating first. Only players with at least one rated game in that category. |

---

## Step 3. Email signup with a verification code

The verification code is Supabase's built-in email confirmation. The code is
sent in the "Confirm signup" email, and the account is finished only after the
player types that code back (`supabase.auth.verifyOtp` with type `signup`).
Google sign-ups skip this step, because Google has already verified the email.

1. Open **Authentication -> Sign In / Providers** (older dashboards call it
   **Authentication -> Providers**).
2. Check that **Email** is enabled, and that **Confirm email** is **ON**.
3. Open **Authentication -> Emails** (Email Templates) -> **Confirm signup**.
4. Change the **Subject** to something like:
   `Your browser-chess verification code`
5. Change the **Message body** to show the code. Example:

   ```html
   <h2>Finish your browser-chess account</h2>
   <p>Your verification code is:</p>
   <p style="font-size: 28px; font-weight: bold; letter-spacing: 4px;">{{ .Token }}</p>
   <p>Type this code in the game to finish signing up. The code expires after a while (default: 1 hour).</p>
   ```

   `{{ .Token }}` is replaced by the 6-digit code. Keep the double braces
   exactly as written. Do not use `{{ .ConfirmationURL }}` here; the game
   asks for the code, not a link.
6. Click **Save**.
7. Optional: under **Authentication -> Settings** (or **Sign In / Providers ->
   Email**), set **Email OTP Length** to 6 and **Email OTP Expiration** to
   3600 seconds (the defaults are already 6 and 3600).
8. Email sender for real players: the built-in Supabase email sender is only
   for testing and allows very few emails per hour (about 2 per hour). For
   real players, open **Authentication -> SMTP Settings**, turn on **Custom
   SMTP** and enter the SMTP details of a mail service (for example Resend,
   Brevo or SendGrid). After that, raise **Authentication -> Rate Limits ->
   Emails per hour** if needed. The code template and the flow stay the same.

What the player does in the game:

- Sign up with email, password and a username. The username is passed as
  `options.data.username` and becomes the profile username (a free name is
  made if it is taken).
- Supabase sends the email with the 6-digit code. The account exists but
  cannot sign in yet.
- The player types the code. The client calls
  `supabase.auth.verifyOtp({ email, token, type: 'signup' })`. Only then is
  the account verified and the player signed in.
- "Resend code" uses `supabase.auth.resend({ type: 'signup', email })`.

Unverified accounts cannot join matchmaking (the server returns
`email not verified`). Google accounts are verified by Google, so they skip
the code.

---

## Step 4. Sign in with Google

You need a Google OAuth client. Two windows: Google Cloud Console and your
Supabase dashboard.

### 4a. Google Cloud Console

1. Go to <https://console.cloud.google.com/> and sign in with the Google
   account that should own the app.
2. Create a project (top bar **Select a project -> New project**) or pick an
   existing one.
3. Open **APIs & Services -> OAuth consent screen**:
   - User type: **External** -> **Create**.
   - App name: `browser-chess` (or any name).
   - User support email and developer contact email: your email.
   - Scopes: leave the defaults (`email`, `profile`, `openid`); no need to add
     more.
   - Test users: while the app is in **Testing** mode, only listed test users
     can sign in. Add your own Gmail address here for testing. For all
     players, click **Publish app** later.
   - Save.
4. Open **APIs & Services -> Credentials -> Create credentials -> OAuth client
   ID**.
   - Application type: **Web application**.
   - Name: `browser-chess web`.
   - **Authorized JavaScript origins**: add both
     - `https://<project-ref>.supabase.co`
     - `https://galaxybuild.github.io`
   - **Authorized redirect URIs**: add
     - `https://<project-ref>.supabase.co/auth/v1/callback`
   - Click **Create**.
5. Copy the **Client ID** and the **Client secret**. Keep the secret private.

### 4b. Supabase dashboard

1. Open **Authentication -> Sign In / Providers -> Auth Providers -> Google**.
2. Turn **Enable sign in with Google** ON.
3. Paste the **Client ID** and **Client secret** from Google.
4. Copy the **Callback URL** that Supabase shows. It must be exactly
   `https://<project-ref>.supabase.co/auth/v1/callback`, the same as the
   redirect URI in Google. If it is different, fix the Google entry.
5. Click **Save**.

The game will use `supabase.auth.signInWithOAuth({ provider: 'google' })`.
Google accounts already have a verified email, so they have no code step.

---

## Step 5. URL configuration

Open **Authentication -> URL Configuration**.

1. **Site URL**: `https://galaxybuild.github.io/browser-chess/`
2. **Redirect URLs**: add
   - `https://galaxybuild.github.io/browser-chess/**`
   - `http://127.0.0.1:8766/**` (only for testing on your computer)

These URLs are where players come back after Google sign-in. If your site
address changes later, update both places.

---

## Step 6. Realtime check

The SQL script adds `games`, `moves` and `matchmaking_queue` to the
`supabase_realtime` publication. This is what makes moves, clocks and the
matchmaking status update on the other device without a page refresh.

1. Open **Database -> Publications** (or **Database -> Realtime**).
2. Open the `supabase_realtime` publication and check that **games**,
   **moves** and **matchmaking_queue** are enabled. If they are missing, turn
   them on there.
3. Check that `matchmaking_queue` has a replica identity. Without it, queue
   deletes fail with "does not have a replica identity and publishes deletes".
   The SQL script sets it with `alter table public.matchmaking_queue replica
   identity full;`. You can run that line again at any time.

The game will use Supabase Realtime with the player's own sign-in token, so
Row Level Security still applies: a player receives updates only for their own
queue row, their own games and the moves of their own games.

---

## Step 7. Keys to send me

Open **Project Settings -> API** (or **Project Settings -> API Keys**).

Send me:

- **Project URL**: `https://<project-ref>.supabase.co`
- **anon public key**: the public client key (older projects show a long
  string starting with `eyJ...`; newer projects show a **publishable key**
  starting with `sb_publishable_...`). Either works as the public key.

Never send the **service_role** key (or `sb_secret_...`), and never send your
database password. Those are secrets; the public key is made to be used in the
browser.

After that I will add the Supabase client to the game, the Online tab, the
signup/verification/Google screens, matchmaking, live play, ratings,
leaderboard and stats. The public key and URL are safe to place in the browser
code; the schema's security rules protect the data.

---

## How the game will use the database

All writes go through server functions in the database; players cannot change
their rating, game result or opponent directly.

| Call | What it does |
| --- | --- |
| `join_queue_multi(controls, rated, flexible)` | Joins the queue for one or more time controls (preset or custom). `controls` is a JSON array like `[{"base": 180, "inc": 2}, {"base": 600, "inc": 0}]`. `rated` is `true` (default) or `false` for an unrated game. `flexible` is `true` to also match a similar time control of the same category (base within 2 times, increment within 5 seconds). Returns `{ matched: false, waiting }` while waiting, or `{ matched: true, game_id, category, base, inc, rated, flexible, color }` when an opponent is found in any of the time controls. `base` and `inc` are the time control of the game, and `flexible` is `true` when it is a similar one. Makes a game at once for both players. |
| `join_queue(base_seconds, increment_seconds, rated, flexible)` | Joins the queue for one time control. Calls `join_queue_multi` with one time control and the same `rated` and `flexible` values. Returns `{ matched: false, category }` while waiting, or `{ matched: true, game_id, category, base, inc, rated, flexible, color }` when an opponent is found. |
| `queue_heartbeat()` | Keeps the queue rows fresh (call about every 20 s) and returns `{ status, game_id }`. `status` is `matched` when any of the own time controls found a game. |
| `leave_queue()` | Leaves the queue and removes all the own rows. |
| `submit_move(game_id, uci, san, fen_after)` | Plays a move. Only the side to move may call it. The server sets the ply and color, runs the mover's clock, adds the increment and changes the turn. If the mover's time is already gone, the game ends as a timeout loss and the move is not recorded. In the first two moves, a move that comes 15 seconds or more after the turn started aborts the game and is not recorded. |
| `resign_game(game_id)` | Resigns. The opponent wins. |
| `claim_timeout(game_id)` | Claims a win because the side to move has no time left. The server checks the clocks. In the first two moves, 15 seconds without a move aborts the game instead (no rating change). |
| `declare_result(game_id, result, reason)` | Ends the game from the board position: `checkmate` (with the winner), or a draw with `stalemate`, `insufficient_material`, `fifty_moves` or `threefold_repetition`. |
| `offer_draw(game_id)` / `respond_draw(game_id, accept)` | Offers and answers a draw. The offer stays open for 5 minutes. |
| `abort_game(game_id)` | Cancels a game with fewer than two moves played (the first two moves). No rating change. From the third move on, use `resign_game`. |
| `save_game_analysis(game_id, analysis)` | Saves the Game Review analysis of a finished or aborted game on the game row (`games.analysis`). Only the two players of the game may call it, and only after the game has ended. Both players then see the same analysis in Game History. |
| `leaderboards` view | `select * from leaderboards where category = 'blitz' order by rank` (one category) or no filter (all four). |
| `player_stats` view | `select * from player_stats where player_id = '...'` for one player's stats in all four categories. |

Realtime: after a match, each client listens to `games` and `moves` for its
`game_id`, and to its own row of `matchmaking_queue`.

### Speed categories (presets and custom times)

The category is computed in the database from the time control, with the
estimated length of a game in seconds:

`estimated seconds = base seconds + 40 moves x increment seconds`

| Category | Estimated game length | Examples |
| --- | --- | --- |
| Bullet | under 3:00 (under 180 s) | 1+0 (60), 1+1 (100), 2+1 (160), 0:30+0 (30) |
| Blitz | 3:00 to under 10:00 (180 s to under 600 s) | 3+0 (180), 3+2 (260), 5+0 (300), 5+3 (420), 1+3 (180) |
| Rapid | 10:00 to under 30:00 (600 s to under 1800 s) | 10+0 (600), 10+5 (800), 15+10 (1300), 20+5 (1400) |
| Classical | 30:00 or more (1800 s or more) | 30+0 (1800), 45+5 (2900), 60+0 (3600) |

All preset time controls of the game already fall in their expected category:
1+0, 1+1, 2+1 are Bullet; 3+0, 3+2, 5+0, 5+3 are Blitz; 10+0, 10+5, 15+10
are Rapid; 30+0 is Classical.

Allowed time control values in the database: base 30 seconds to 3 hours
(30 to 10800 seconds), increment 0 to 180 seconds. The Play page lets a player
queue preset and custom time controls. Matchmaking pairs players who picked
the same base and increment, so two players with the same custom time control
meet each other. With the similar-time-controls option on, a player can also
meet a waiting player in a similar control of the same category (see below).

Note: the game's current local helper for custom times
(`customTimeCategory`) looks at the base time only. When we wire the online
code I will make it use the same rule as the database so a custom game is
always rated in the same category everywhere.

### Elo rating

- Every player starts at 1200 in each category.
- One rating per category: Bullet, Blitz, Rapid and Classical.
- Only finished rated games change ratings. Aborted games do not.
- K factor: 40 for the first 20 rated games in the category, 16 when the
  rating is 2100 or higher, 24 otherwise.
- Expected score: `1 / (1 + 10 ^ ((opponent rating - own rating) / 400))`.
- New rating = old rating + K x (score - expected score), rounded, kept
  between 100 and 4000. Score is 1 for a win, 0.5 for a draw, 0 for a loss.
- The game row keeps both ratings before and after the game.

### Matchmaking

- Same category and same base + increment. A rated search only matches a rated
  waiting row; an unrated search only matches an unrated waiting row.
- The waiting opponent must be within a rating window: 100 points plus 25
  points for every 10 seconds they have waited, up to 600 points. Unrated
  searches match any rating.
- Similar time controls (option on the Play page): the joining player can also
  match a waiting player in the same category with the base time within 2
  times and the increment within 5 seconds (for example 3+0 with 3+2, or 5+0
  with 5+3). The game uses the time control of the waiting player. The waiting
  player always gets the time control they picked.
- Closest rating first, then the longest wait.
- The pairing is done in one database transaction, so one waiting player is
  never paired into two games.
- Waiting rows with no heartbeat for 60 seconds are removed when the next
  player joins that pool.
- Colors are random for each new game.

### Security rules (RLS)

- **profiles** and **player_ratings**: readable by everyone (they contain only
  username, ratings and stats, no email). A player can change only the
  username of the own profile. Ratings and stats change only through the
  server functions.
- **games** and **moves**: readable only by the two players of the game.
  Nobody can insert, update or delete them from the browser; only the server
  functions do that.
- **matchmaking_queue**: a player can see and delete only the own rows (one
  per time control). Joining and pairing go through `join_queue_multi`.
- The internal functions (`finish_game`, `ensure_profile`, `handle_new_user`,
  `elo_new_rating`, `time_category`, `set_updated_at`) cannot be called by
  players. The game functions are granted to signed-in users only.
- Functions that change data run as the database owner and set a fixed
  `search_path`.

### Known limit

The server checks who may move, the move number, turns, the clocks and the
result rules, but it does not check that a move is legal chess: that check is
still done by the browser with the existing chess rules. A modified browser
could try an illegal move. Closing that gap needs the move check on the
server (for example a Supabase Edge Function with a chess library). That can
be a later step after the online game works end to end.

---

## If something goes wrong

- **SQL error**: send me the line and the error text from the SQL Editor.
- **Google sign-in shows `redirect_uri_mismatch`**: the Google redirect URI
  must be exactly `https://<project-ref>.supabase.co/auth/v1/callback`, and
  the Supabase callback URL must be the same. Check for a trailing slash.
- **No email arrives**: check the spam folder, check **Confirm email** is ON,
  and remember the built-in sender only allows a few emails per hour. Add
  custom SMTP for real use.
- **Queue works but the opponent's moves do not arrive**: check step 6
  (Realtime) and the RLS rules were not changed.
