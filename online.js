// Online play for browser-chess. Uses the Supabase client (window.supabase) and
// the server functions in supabase-schema.sql. The account, queue and game state
// variables and the DOM elements are declared in index.html. The browser checks
// the chess rules and sends every move with submit_move.

// ---- Small helpers ----

function catName(id) {
    const c = ONLINE_CATEGORIES.find(x => x.id === id);
    return c ? c.name : 'Blitz';
}

// Speed category of a time control in seconds (same rule as the server).
function onlineTimeCategory(base, inc) {
    const estimated = Math.max(0, base || 0) + 40 * Math.max(0, inc || 0);
    if (estimated < 180) return 'bullet';
    if (estimated < 600) return 'blitz';
    if (estimated < 1800) return 'rapid';
    return 'classical';
}

function setOnlineMessage(el, text, kind) {
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('error', kind === 'error');
    el.classList.toggle('ok', kind === 'ok');
}
function setOnlineAuthMessage(text, kind) { setOnlineMessage(onlineAuthMessageEl, text, kind); }
function setOnlineAccountMessage(text, kind) { setOnlineMessage(onlineAccountMessageEl, text, kind); }

// Plain words for an error from Supabase.
function onlineErrorText(error) {
    const raw = error && (error.message || error.msg) ? String(error.message || error.msg) : String(error || 'Unknown error');
    const low = raw.toLowerCase();
    if (low.includes('email not verified')) return 'Verify your email first: sign in, then enter the code from the email.';
    if (low.includes('email not confirmed')) return 'Verify your email first: enter the code from the email.';
    if (low.includes('invalid login credentials')) return 'Email or password is wrong.';
    if (low.includes('user already registered') || low.includes('already been registered')) return 'This email has an account. Sign in instead.';
    if (low.includes('rate limit') || low.includes('too many') || low.includes('security purposes')) return 'Too many emails sent. Wait a few minutes and try again.';
    if (low.includes('invalid otp') || low.includes('otp_expired') || low.includes('token has expired') || low.includes('expired')) return 'The code is wrong or expired. Check the email or send a new code.';
    if (low.includes('password should be') || low.includes('password is too short') || low.includes('password should contain')) return 'The password is too short. Use at least 6 characters.';
    if (low.includes('unable to validate email') || low.includes('invalid email')) return 'Enter a valid email address.';
    if (low.includes('username taken') || low.includes('username is taken')) return 'That username is taken. Pick another one.';
    if (low.includes('duplicate') || low.includes('unique') || (error && error.code === '23505')) return 'That username is taken. Pick another one.';
    if (low.includes('database error saving new user')) return 'Could not create the account. The username may be taken. Pick another username and try again.';
    if (low.includes('not signed in')) return 'Sign in first.';
    if (low.includes('failed to fetch') || low.includes('networkerror') || low.includes('load failed')) return 'Cannot reach the server. Check your internet connection and try again.';
    return raw;
}

function onlineRatingFor(category) {
    return onlineRatings.find(r => r.category === category) || null;
}

// True when another account already has this username (any upper or lower case).
async function onlineUsernameTaken(username, exceptId) {
    if (!sb) return false;
    const name = String(username || '');
    const pattern = name.replace(/[\\%_]/g, '\\$&');
    try {
        const res = await sb.from('profiles').select('id, username').ilike('username', pattern).limit(5);
        if (res.error || !Array.isArray(res.data)) return false;
        return res.data.some(p => String(p.username).toLowerCase() === name.toLowerCase() && p.id !== exceptId);
    } catch (err) {
        return false;
    }
}

// ---- Account and leaderboard ----

async function loadOnlineAccount() {
    if (!sb || !onlineUser) { onlineProfile = null; onlineRatings = []; return; }
    try {
        const [profRes, rateRes] = await Promise.all([
            sb.from('profiles').select('id, username, created_at').eq('id', onlineUser.id).maybeSingle(),
            sb.from('player_ratings').select('category, rating, games, wins, losses, draws').eq('player_id', onlineUser.id)
        ]);
        onlineProfile = profRes && profRes.data ? profRes.data : null;
        onlineRatings = rateRes && Array.isArray(rateRes.data) ? rateRes.data : [];
    } catch (err) {
        onlineProfile = onlineProfile || null;
    }
}

function renderOnlineAccount() {
    if (!onlineAuthEl || !onlineAccountEl) return;
    const signedIn = !!onlineUser;
    onlineAuthEl.hidden = signedIn;
    onlineAccountEl.hidden = !signedIn;
    if (!signedIn) return;
    onlineUsernameEl.textContent = onlineProfile ? onlineProfile.username : '(no profile yet)';
    if (onlineNewUsername && document.activeElement !== onlineNewUsername) {
        onlineNewUsername.value = onlineProfile ? onlineProfile.username : '';
    }
    renderOnlineRatings();
}

function renderOnlineRatings() {
    if (!onlineRatingsEl) return;
    onlineRatingsEl.innerHTML = '';
    for (const c of ONLINE_CATEGORIES) {
        const r = onlineRatingFor(c.id);
        const box = document.createElement('div');
        box.className = 'online-rating';
        const name = document.createElement('div');
        name.className = 'online-rating-name';
        name.textContent = c.name;
        const value = document.createElement('div');
        value.className = 'online-rating-value';
        value.textContent = r ? String(r.rating) : '—';
        const sub = document.createElement('div');
        sub.className = 'online-rating-sub';
        if (r && r.games > 0) {
            const rate = Math.round((1000 * r.wins) / r.games) / 10;
            sub.textContent = r.games + (r.games === 1 ? ' game' : ' games') + ' · ' + r.wins + 'W ' + r.losses + 'L ' + r.draws + 'D · ' + rate.toFixed(1) + '%';
        } else {
            sub.textContent = 'No rated games yet';
        }
        box.appendChild(name);
        box.appendChild(value);
        box.appendChild(sub);
        onlineRatingsEl.appendChild(box);
    }
}

// Called when the Online tab opens.
function refreshOnlineTab() {
    if (sb && onlineUser) {
        loadOnlineAccount().then(() => {
            renderOnlineAccount();
            refreshOnlineLobbyUi();
        });
    }
}

async function loadOnlineLeaderboard() {
    if (!sb || !onlineLeaderboardEl) return;
    const seq = ++onlineLeaderSeq;
    const cat = onlineLeaderCategory;
    onlineLeaderboardEl.textContent = 'Loading...';
    let res;
    try {
        res = await sb.from('leaderboards')
            .select('rank, username, rating, games, wins, losses, draws, win_rate, player_id')
            .eq('category', cat)
            .order('rank', { ascending: true })
            .limit(50);
    } catch (err) {
        if (seq === onlineLeaderSeq) onlineLeaderboardEl.textContent = 'Could not load the leaderboard. Check your internet connection.';
        return;
    }
    if (seq !== onlineLeaderSeq) return;
    if (res.error) {
        onlineLeaderboardEl.textContent = 'Could not load the leaderboard: ' + onlineErrorText(res.error);
        return;
    }
    renderOnlineLeaderboard(Array.isArray(res.data) ? res.data : []);
}

function renderOnlineLeaderboard(rows) {
    if (!onlineLeaderboardEl) return;
    onlineLeaderboardEl.innerHTML = '';
    if (!rows || rows.length === 0) {
        const p = document.createElement('p');
        p.className = 'empty-text';
        p.textContent = 'No rated games yet in ' + catName(onlineLeaderCategory) + '. Play a rated online game to enter the list.';
        onlineLeaderboardEl.appendChild(p);
        return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'online-table-wrap';
    const table = document.createElement('table');
    table.className = 'online-table';
    const head = document.createElement('thead');
    const hr = document.createElement('tr');
    const cols = [['Rank', true], ['Player', false], ['Rating', true], ['Games', true], ['W', true], ['L', true], ['D', true], ['Win %', true]];
    for (const col of cols) {
        const th = document.createElement('th');
        th.textContent = col[0];
        if (col[1]) th.className = 'num';
        hr.appendChild(th);
    }
    head.appendChild(hr);
    table.appendChild(head);
    const body = document.createElement('tbody');
    for (const row of rows) {
        const tr = document.createElement('tr');
        if (onlineUser && row.player_id === onlineUser.id) tr.className = 'me';
        const rate = row.games > 0
            ? (row.win_rate != null ? Number(row.win_rate) : (100 * row.wins / row.games))
            : 0;
        const cells = [String(row.rank), row.username, String(row.rating), String(row.games), String(row.wins), String(row.losses), String(row.draws), rate.toFixed(1) + '%'];
        cells.forEach((text, i) => {
            const td = document.createElement('td');
            td.textContent = text;
            if (i !== 1) td.className = 'num';
            tr.appendChild(td);
        });
        body.appendChild(tr);
    }
    table.appendChild(body);
    wrap.appendChild(table);
    onlineLeaderboardEl.appendChild(wrap);
}

// ---- Stats tab ----

const STATS_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function statsDateText(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.getDate() + ' ' + STATS_MONTHS[d.getMonth()] + ' ' + d.getFullYear();
}

function statsWinPercent(games, wins) {
    return games > 0 ? (100 * wins / games).toFixed(1) + '%' : '—';
}

function statsRecordText(rec) {
    return rec.wins + 'W ' + rec.losses + 'L ' + rec.draws + 'D · ' + statsWinPercent(rec.games, rec.wins) + ' win rate';
}

// Summary of the signed-in player: ratings and finished online games.
function computeOnlineStats() {
    const uid = onlineUser ? onlineUser.id : null;
    const games = onlineStatsGames.slice().sort((a, b) => String(a.finished_at || '').localeCompare(String(b.finished_at || '')));
    const all = { games: 0, wins: 0, losses: 0, draws: 0 };
    const asWhite = { games: 0, wins: 0, losses: 0, draws: 0 };
    const asBlack = { games: 0, wins: 0, losses: 0, draws: 0 };
    const byCat = { bullet: 0, blitz: 0, rapid: 0, classical: 0 };
    let streak = 0;
    let bestStreak = 0;
    for (const g of games) {
        const mine = g.white_id === uid ? 'white' : 'black';
        const side = mine === 'white' ? asWhite : asBlack;
        let outcome;
        if (g.result === 'draw') outcome = 'draw';
        else outcome = g.result === mine ? 'win' : 'loss';
        side.games++;
        all.games++;
        if (byCat[g.category] != null) byCat[g.category]++;
        if (outcome === 'win') {
            side.wins++;
            all.wins++;
            streak++;
            if (streak > bestStreak) bestStreak = streak;
        } else if (outcome === 'loss') {
            side.losses++;
            all.losses++;
            streak = 0;
        } else {
            side.draws++;
            all.draws++;
            streak = 0;
        }
    }
    const rated = { games: 0, wins: 0, losses: 0, draws: 0 };
    let bestRating = null;
    let favCat = null;
    let favCount = 0;
    for (const c of ONLINE_CATEGORIES) {
        const r = onlineRatingFor(c.id);
        if (r) {
            rated.games += r.games;
            rated.wins += r.wins;
            rated.losses += r.losses;
            rated.draws += r.draws;
            if (bestRating === null || r.rating > bestRating) bestRating = r.rating;
        }
        if (byCat[c.id] > favCount) { favCount = byCat[c.id]; favCat = c.id; }
    }
    return { all, asWhite, asBlack, rated, bestRating, favCat, favCount, streak, bestStreak };
}

function statsTile(name, value, sub) {
    const box = document.createElement('div');
    box.className = 'stats-tile';
    const n = document.createElement('div');
    n.className = 'stats-tile-name';
    n.textContent = name;
    const v = document.createElement('div');
    v.className = 'stats-tile-value';
    v.textContent = value;
    box.appendChild(n);
    box.appendChild(v);
    if (sub) {
        const s = document.createElement('div');
        s.className = 'stats-tile-sub';
        s.textContent = sub;
        box.appendChild(s);
    }
    return box;
}

function renderOnlineStats() {
    if (!statsTilesEl || !statsCategoriesEl || !onlineUser) return;
    const s = computeOnlineStats();
    if (statsUsernameEl) statsUsernameEl.textContent = onlineProfile ? onlineProfile.username : '(no profile yet)';
    statsTilesEl.innerHTML = '';
    const gameWord = n => n === 1 ? ' game' : ' games';
    statsTilesEl.appendChild(statsTile('Online games', String(s.all.games), s.rated.games + ' rated · ' + s.all.wins + 'W ' + s.all.losses + 'L ' + s.all.draws + 'D'));
    statsTilesEl.appendChild(statsTile('Win rate', statsWinPercent(s.all.games, s.all.wins), 'All finished online games'));
    statsTilesEl.appendChild(statsTile('Rated win rate', statsWinPercent(s.rated.games, s.rated.wins), s.rated.wins + 'W ' + s.rated.losses + 'L ' + s.rated.draws + 'D in rated games'));
    statsTilesEl.appendChild(statsTile('Best rating', s.bestRating != null ? String(s.bestRating) : '—', 'Across the four time controls'));
    statsTilesEl.appendChild(statsTile('As White', s.asWhite.games + gameWord(s.asWhite.games), statsRecordText(s.asWhite)));
    statsTilesEl.appendChild(statsTile('As Black', s.asBlack.games + gameWord(s.asBlack.games), statsRecordText(s.asBlack)));
    statsTilesEl.appendChild(statsTile('Longest win streak', String(s.bestStreak), 'Current streak: ' + s.streak));
    statsTilesEl.appendChild(statsTile('Favourite time control', s.favCat ? catName(s.favCat) : '—', s.favCat ? s.favCount + gameWord(s.favCount) : 'No online games yet'));
    statsTilesEl.appendChild(statsTile('Member since', statsDateText(onlineProfile && onlineProfile.created_at), 'Joined Browser Chess'));

    statsCategoriesEl.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'online-table-wrap';
    const table = document.createElement('table');
    table.className = 'online-table';
    const head = document.createElement('thead');
    const hr = document.createElement('tr');
    const cols = [['Time control', false], ['Rating', true], ['Games', true], ['W', true], ['L', true], ['D', true], ['Win %', true]];
    for (const col of cols) {
        const th = document.createElement('th');
        th.textContent = col[0];
        if (col[1]) th.className = 'num';
        hr.appendChild(th);
    }
    head.appendChild(hr);
    table.appendChild(head);
    const body = document.createElement('tbody');
    for (const c of ONLINE_CATEGORIES) {
        const r = onlineRatingFor(c.id);
        const g = r ? r.games : 0;
        const tr = document.createElement('tr');
        const cells = [
            c.name,
            r ? String(r.rating) : '—',
            String(g),
            r ? String(r.wins) : '0',
            r ? String(r.losses) : '0',
            r ? String(r.draws) : '0',
            g > 0 ? statsWinPercent(g, r.wins) : '—'
        ];
        cells.forEach((text, i) => {
            const td = document.createElement('td');
            td.textContent = text;
            if (i !== 0) td.className = 'num';
            tr.appendChild(td);
        });
        body.appendChild(tr);
    }
    table.appendChild(body);
    wrap.appendChild(table);
    statsCategoriesEl.appendChild(wrap);
}

function showStatsView(kind) {
    if (statsUnavailableEl) statsUnavailableEl.hidden = kind !== 'unavailable';
    if (statsSignedOutEl) statsSignedOutEl.hidden = kind !== 'signedout';
    if (statsSignedInEl) statsSignedInEl.hidden = kind !== 'signedin';
}

// Called when the Stats tab opens and after sign in or sign out.
async function refreshStatsTab() {
    loadOnlineLeaderboard();
    if (!sb) return;
    if (!onlineUser) {
        statsSeq++;
        showStatsView('signedout');
        return;
    }
    const seq = ++statsSeq;
    const uid = onlineUser.id;
    setOnlineMessage(statsMessageEl, 'Loading your stats...', '');
    let gamesRes;
    try {
        [gamesRes] = await Promise.all([
            sb.from('games')
                .select('id, white_id, black_id, category, base_seconds, increment_seconds, rated, result, finished_at')
                .or('white_id.eq.' + uid + ',black_id.eq.' + uid)
                .eq('status', 'finished')
                .order('finished_at', { ascending: false })
                .limit(500),
            loadOnlineAccount()
        ]);
    } catch (err) {
        if (seq === statsSeq) setOnlineMessage(statsMessageEl, 'Could not load your stats. Check your internet connection and try again.', 'error');
        return;
    }
    if (seq !== statsSeq || !onlineUser || onlineUser.id !== uid) return;
    showStatsView('signedin');
    if (gamesRes && gamesRes.error) {
        onlineStatsGames = [];
        setOnlineMessage(statsMessageEl, 'Could not load your games: ' + onlineErrorText(gamesRes.error), 'error');
        renderOnlineStats();
        return;
    }
    onlineStatsGames = gamesRes && Array.isArray(gamesRes.data) ? gamesRes.data : [];
    setOnlineMessage(statsMessageEl, '', '');
    renderOnlineStats();
}

// ---- Play page: the online card ----

// The time controls picked on the Play page for the online queue.
function onlinePickedControls() {
    const list = typeof onlineSelectedControls === 'function' ? onlineSelectedControls() : [];
    const out = list.map(tc => ({
        base: tc.base,
        inc: tc.inc,
        category: onlineTimeCategory(tc.base, tc.inc),
        name: tc.name
    }));
    if (out.length === 0 && clockControl.base >= 30 && clockControl.base <= 10800 && clockControl.inc >= 0 && clockControl.inc <= 180) {
        out.push({
            base: clockControl.base,
            inc: clockControl.inc,
            category: onlineTimeCategory(clockControl.base, clockControl.inc),
            name: clockControl.name
        });
    }
    return out;
}

function onlineControlText(c) {
    return catName(c.category) + ' ' + c.name;
}

function onlineQueueClockText(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ':' + String(s).padStart(2, '0');
}

function updateOnlineSearchTimer() {
    if (!onlineSearchTimer) return;
    const ms = onlineQueue ? Date.now() - onlineQueue.startedAt : 0;
    onlineSearchTimer.textContent = onlineQueueClockText(ms);
}

// One pill per time control in the search, then pills for the game options.
function renderOnlineSearchChips() {
    if (!onlineSearchChips) return;
    onlineSearchChips.innerHTML = '';
    if (!onlineQueue) return;
    for (const c of onlineQueue.controls) {
        const chip = document.createElement('span');
        chip.className = 'online-search-chip';
        chip.textContent = c.name;
        const small = document.createElement('small');
        small.textContent = catName(c.category);
        chip.appendChild(small);
        onlineSearchChips.appendChild(chip);
    }
    const ratedChip = document.createElement('span');
    ratedChip.className = 'online-search-chip online-search-tag';
    ratedChip.textContent = onlineQueue.rated ? 'Rated' : 'Unrated';
    onlineSearchChips.appendChild(ratedChip);
    if (onlineQueue.flexible) {
        const flexChip = document.createElement('span');
        flexChip.className = 'online-search-chip online-search-tag';
        flexChip.textContent = 'Similar time controls allowed';
        onlineSearchChips.appendChild(flexChip);
    }
}

// The rated and similar-time-control options picked on the Play page.
function onlineQueueRated() {
    return !onlineRatedToggle || onlineRatedToggle.checked;
}
function onlineQueueFlexible() {
    return !!(onlineFlexibleToggle && onlineFlexibleToggle.checked);
}

function refreshOnlineLobbyUi() {
    if (!onlinePlayCard || !startGameBtn) return;
    const online = mode === 'online';
    onlinePlayCard.hidden = !online;
    if (!online) {
        startGameBtn.classList.remove('is-searching');
        startGameBtn.textContent = 'Start game';
        startGameBtn.disabled = false;
        return;
    }
    const signedIn = !!onlineUser;
    const queued = !!onlineQueue;
    const picked = onlinePickedControls();
    const rated = queued ? onlineQueue.rated : onlineQueueRated();
    const flexible = queued ? onlineQueue.flexible : onlineQueueFlexible();
    onlinePlaySignedOut.hidden = signedIn;
    onlinePlaySearch.hidden = !queued;
    onlinePlayStatus.hidden = queued || !signedIn;
    if (onlineRatedToggle && onlineRatedToggle.disabled !== queued) onlineRatedToggle.disabled = queued;
    if (onlineFlexibleToggle && onlineFlexibleToggle.disabled !== queued) onlineFlexibleToggle.disabled = queued;
    let statusText = '';
    if (!signedIn) {
        statusText = 'Sign in or create an account to play online with another player.';
    } else if (!queued && picked.length > 1) {
        const name = onlineProfile ? onlineProfile.username : 'you';
        statusText = name + ' · Search in ' + picked.map(onlineControlText).join(', ') +
            ' · ' + (rated ? 'Rated' : 'Unrated') + (flexible ? ', similar time controls allowed' : '') +
            '. You get a game when an opponent picks any of them.';
    } else if (!queued) {
        const tc = picked[0] || clockControl;
        const cat = onlineTimeCategory(tc.base, tc.inc);
        const r = onlineRatingFor(cat);
        const name = onlineProfile ? onlineProfile.username : 'you';
        const showRating = r && rated;
        statusText = name + (showRating ? ' (' + r.rating + ')' : '') + ' · ' + catName(cat) + ' ' + tc.name +
            ' · ' + (rated ? 'Rated' : 'Unrated') +
            (flexible ? ', similar ' + catName(cat) + ' time controls allowed' : '') +
            (rated ? '. Both clocks start at once and run for the whole game.' : '. No rating change.');
    }
    // Change the text only when it is different, so a toggle does not repaint the card.
    if (statusText && onlinePlayStatus.textContent !== statusText) onlinePlayStatus.textContent = statusText;
    if (queued) {
        let note = 'Waiting in ' + onlineQueue.controls.map(onlineControlText).join(', ') +
            ' · ' + (onlineQueue.rated ? 'Rated' : 'Unrated') +
            (onlineQueue.flexible ? ' · similar time controls allowed' : '') + '. Keep this page open.';
        if (onlineQueue.note) note += ' ' + onlineQueue.note;
        if (onlineSearchNote && onlineSearchNote.textContent !== note) onlineSearchNote.textContent = note;
        renderOnlineSearchChips();
        updateOnlineSearchTimer();
    }
    startGameBtn.classList.toggle('is-searching', queued);
    startGameBtn.textContent = queued ? 'Searching for an opponent' : 'Find opponent';
    startGameBtn.disabled = !signedIn || queued;
}

// ---- Online game info card ----

function updateOnlineGameCard() {
    if (!onlineGameCard) return;
    if (mode !== 'online' || !onlineGame) { onlineGameCard.hidden = true; return; }
    const og = onlineGame;
    const box = onlineGameInfoEl;
    box.innerHTML = '';

    // One row for each player: color dot, name, You/Opponent tag and rating.
    const players = document.createElement('div');
    players.className = 'og-players';
    const sides = [
        { color: 'w', name: og.whiteName, rating: og.whiteRating, before: og.white_rating_before, after: og.white_rating_after, you: og.myColor === 'w' },
        { color: 'b', name: og.blackName, rating: og.blackRating, before: og.black_rating_before, after: og.black_rating_after, you: og.myColor === 'b' }
    ];
    for (const p of sides) {
        const row = document.createElement('div');
        row.className = 'og-player';
        const dot = document.createElement('span');
        dot.className = 'og-dot ' + (p.color === 'w' ? 'white' : 'black');
        dot.setAttribute('aria-hidden', 'true');
        row.appendChild(dot);
        const details = document.createElement('div');
        details.className = 'og-details';
        const who = document.createElement('span');
        who.className = 'og-who';
        const name = document.createElement('span');
        name.className = 'og-name';
        name.textContent = p.name || 'Player';
        who.appendChild(name);
        const tag = document.createElement('span');
        tag.className = 'og-tag';
        tag.textContent = p.you ? 'You' : 'Opponent';
        who.appendChild(tag);
        details.appendChild(who);
        const rating = document.createElement('span');
        rating.className = 'og-rating';
        if (og.status === 'finished' && og.rated && p.before != null && p.after != null) {
            const before = document.createElement('span');
            before.className = 'og-before';
            before.textContent = String(p.before);
            rating.appendChild(before);
            const arrow = document.createElement('span');
            arrow.className = 'og-arrow';
            arrow.textContent = '→';
            rating.appendChild(arrow);
            const diff = p.after - p.before;
            const after = document.createElement('span');
            after.className = 'og-after ' + (diff > 0 ? 'up' : diff < 0 ? 'down' : '');
            after.textContent = String(p.after) + ' (' + (diff >= 0 ? '+' : '') + diff + ')';
            rating.appendChild(after);
        } else {
            rating.textContent = p.rating != null ? 'Rating ' + p.rating : 'No rating';
        }
        details.appendChild(rating);
        row.appendChild(details);
        players.appendChild(row);
    }
    box.appendChild(players);

    // One row for the time control and the rated setting.
    const meta = document.createElement('div');
    meta.className = 'og-meta';
    const tc = document.createElement('span');
    tc.className = 'og-tc';
    tc.textContent = catName(og.category) + ' ' + customTimeName(og.base_seconds, og.increment_seconds);
    meta.appendChild(tc);
    const rated = document.createElement('span');
    rated.className = 'og-rated' + (og.rated ? ' is-rated' : '');
    rated.textContent = og.rated ? 'Rated' : 'Unrated';
    meta.appendChild(rated);
    box.appendChild(meta);

    // Short note about the state of the game.
    let note = '';
    if (og.status === 'finished' && !og.rated) note = 'Unrated game. No rating change.';
    else if (og.status === 'aborted') note = 'Game aborted. No rating change.';
    else if (og.status === 'active' && og.drawOfferMine) note = 'Draw offer sent.';
    else if (og.status === 'finished' && og.rated && og.white_rating_before == null) note = 'Rated game. No rating change.';
    if (note) {
        const p = document.createElement('div');
        p.className = 'og-note';
        p.textContent = note;
        box.appendChild(p);
    }
    onlineGameCard.hidden = false;
}

// ---- Matchmaking ----

function stopOnlineSearchLocal() {
    onlineQueue = null;
    if (onlineHeartbeatTimer) { clearInterval(onlineHeartbeatTimer); onlineHeartbeatTimer = null; }
    if (onlineSearchTicker) { clearInterval(onlineSearchTicker); onlineSearchTicker = null; }
    if (onlineSearchTimer) onlineSearchTimer.textContent = '0:00';
    if (onlineSearchChips) onlineSearchChips.innerHTML = '';
    if (onlineQueueChannel && sb) { try { sb.removeChannel(onlineQueueChannel); } catch (err) {} }
    onlineQueueChannel = null;
    refreshOnlineLobbyUi();
    if (typeof syncTimeChips === 'function') syncTimeChips();
}

// Remove every queue row of this player on the server after a game starts.
function onlineLeaveQueueOnServer() {
    if (!sb) return;
    try { sb.rpc('leave_queue').then(() => {}, () => {}); } catch (err) {}
}

async function cancelOnlineSearch(silent) {
    if (!onlineQueue) return;
    stopOnlineSearchLocal();
    if (!silent && sb) { try { await sb.rpc('leave_queue'); } catch (err) {} }
}

function subscribeOnlineQueue() {
    if (!sb || !onlineUser) return;
    if (onlineQueueChannel) { try { sb.removeChannel(onlineQueueChannel); } catch (err) {} }
    onlineQueueChannel = sb.channel('online-queue-' + onlineUser.id)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'matchmaking_queue', filter: 'player_id=eq.' + onlineUser.id }, payload => {
            const row = payload && payload.new ? payload.new : {};
            if (onlineQueue && row.status === 'matched' && row.game_id) {
                const gid = row.game_id;
                stopOnlineSearchLocal();
                onlineLeaveQueueOnServer();
                enterOnlineGame(gid);
            }
        })
        .subscribe();
}

// True when the server does not have a function yet (it was not applied in Supabase).
function onlineMissingFunction(error) {
    const code = error && error.code ? String(error.code) : '';
    const msg = error && (error.message || error.msg) ? String(error.message || error.msg).toLowerCase() : '';
    return code === 'PGRST202' || msg.includes('could not find the function') || msg.includes('schema cache');
}

// Join the queue with the picked time controls and the game options. The rated
// and similar-time-control options need the newer server function. If the
// server does not have it yet, older calls are tried so the search can start.
async function onlineJoinQueueRpc(controls, opts) {
    const rated = !opts || opts.rated !== false;
    const flexible = !!(opts && opts.flexible);
    const list = controls.map(c => ({ base: c.base, inc: c.inc }));
    let res;
    try {
        res = await sb.rpc('join_queue_multi', { p_controls: list, p_rated: rated, p_flexible: flexible });
    } catch (err) {
        res = { error: err };
    }
    if (!res.error || !onlineMissingFunction(res.error)) return { res: res, fellBack: null };
    // Older server: join_queue_multi with one argument (controls only, rated games).
    try {
        res = await sb.rpc('join_queue_multi', { p_controls: list });
    } catch (err) {
        res = { error: err };
    }
    if (!res.error) return { res: res, fellBack: 'options' };
    if (!onlineMissingFunction(res.error)) return { res: res, fellBack: null };
    // Oldest server: join_queue with one time control.
    try {
        res = await sb.rpc('join_queue', { p_base_seconds: controls[0].base, p_increment_seconds: controls[0].inc });
    } catch (err) {
        res = { error: err };
    }
    return { res: res, fellBack: 'single' };
}

async function startOnlineSearch() {
    if (!sb || !onlineUser) {
        setOnlineAuthMessage('Sign in to play online.', 'error');
        setTab('online');
        return;
    }
    if (onlineQueue) return;
    const controls = onlinePickedControls();
    if (controls.length === 0) {
        onlinePlayStatus.hidden = false;
        onlinePlayStatus.textContent = 'Pick a time control with a clock for online play (30 seconds to 3 hours).';
        return;
    }
    const opts = { rated: onlineQueueRated(), flexible: onlineQueueFlexible() };
    onlineQueue = { controls: controls, startedAt: Date.now(), note: '', rated: opts.rated, flexible: opts.flexible };
    refreshOnlineLobbyUi();
    if (typeof syncTimeChips === 'function') syncTimeChips();
    updateOnlineSearchTimer();
    onlineSearchTicker = setInterval(updateOnlineSearchTimer, 500);
    const out = await onlineJoinQueueRpc(controls, opts);
    const res = out.res;
    const data = res && res.data ? res.data : {};
    if (!onlineQueue) {
        // The search was cancelled while the server answered.
        if (data.matched && data.game_id) await enterOnlineGame(data.game_id);
        else onlineLeaveQueueOnServer();
        return;
    }
    if (out.fellBack === 'single') {
        // The server can queue one time control at a time. Keep the first one only.
        const first = onlineQueue.controls[0];
        onlineQueue.controls = [first];
        onlineQueue.note = 'The server can queue one time control at a time now, so only ' + onlineControlText(first) + ' is in the queue.';
        refreshOnlineLobbyUi();
        if (typeof syncTimeChips === 'function') syncTimeChips();
    } else if (out.fellBack === 'options' && (!onlineQueue.rated || onlineQueue.flexible)) {
        onlineQueue.note = 'The server is not updated for the rated and similar options yet, so this search uses ' +
            (onlineQueue.controls.length > 1 ? 'the picked time controls' : 'the picked time control') + ' and rated games only.';
        refreshOnlineLobbyUi();
    }
    if (res && res.error) {
        stopOnlineSearchLocal();
        onlinePlayStatus.hidden = false;
        onlinePlayStatus.textContent = 'Could not start the search: ' + onlineErrorText(res.error);
        return;
    }
    if (data.matched && data.game_id) {
        stopOnlineSearchLocal();
        onlineLeaveQueueOnServer();
        await enterOnlineGame(data.game_id);
        return;
    }
    subscribeOnlineQueue();
    onlineHeartbeatTimer = setInterval(onlineQueueHeartbeat, 5000);
}

async function onlineQueueHeartbeat() {
    if (!sb || !onlineQueue) return;
    const controls = onlineQueue.controls;
    let res;
    try {
        res = await sb.rpc('queue_heartbeat');
    } catch (err) {
        return;
    }
    if (!onlineQueue || !res || res.error) return;
    const d = res.data || {};
    if (d.status === 'matched' && d.game_id) {
        stopOnlineSearchLocal();
        onlineLeaveQueueOnServer();
        await enterOnlineGame(d.game_id);
        return;
    }
    if (d.status === 'none') {
        // The queue rows are gone (for example the server cleaned them up). Join again.
        const out = await onlineJoinQueueRpc(controls, { rated: onlineQueue.rated, flexible: onlineQueue.flexible });
        const again = out.res;
        if (onlineQueue && again && again.data && again.data.matched && again.data.game_id) {
            stopOnlineSearchLocal();
            onlineLeaveQueueOnServer();
            await enterOnlineGame(again.data.game_id);
        }
    }
}

async function findMyActiveOnlineGame() {
    if (!sb || !onlineUser) return null;
    const uid = onlineUser.id;
    try {
        const { data, error } = await sb.from('games')
            .select('id')
            .or('white_id.eq.' + uid + ',black_id.eq.' + uid)
            .eq('status', 'active')
            .order('created_at', { ascending: false })
            .limit(1);
        if (error || !Array.isArray(data) || data.length === 0) return null;
        return data[0].id;
    } catch (err) {
        return null;
    }
}

// ---- The game on the board ----

function moveFromUci(uci) {
    const m = /^([a-h])([1-8])([a-h])([1-8])([qrbn])?$/.exec(String(uci || '').toLowerCase());
    if (!m) return null;
    const move = {
        from: { r: 8 - Number(m[2]), c: FILES.indexOf(m[1]) },
        to: { r: 8 - Number(m[4]), c: FILES.indexOf(m[3]) }
    };
    if (m[5]) move.promotion = m[5];
    return move;
}

const ONLINE_ABORT_MOVES = 2;    // abort is possible for the first two moves
const ONLINE_ABORT_SECONDS = 15; // no move in this time aborts the game

function onlineCanMove() {
    if (mode !== 'online' || !onlineGame || onlineGame.status !== 'active') return false;
    if (onlineActionPending || viewState) return false;
    if (extraResult || isOverStatus(getStatus(state))) return false;
    return state.turn === playerColor;
}

// True while the online game can be aborted: the first two moves.
function onlineCanAbort() {
    return mode === 'online' && !!onlineGame && onlineGame.status === 'active' &&
        gameMoves.length < ONLINE_ABORT_MOVES;
}

function unsubscribeOnlineGame() {
    if (onlinePollTimer) { clearInterval(onlinePollTimer); onlinePollTimer = null; }
    if (onlineGameChannel && sb) { try { sb.removeChannel(onlineGameChannel); } catch (err) {} }
    onlineGameChannel = null;
}

function stopOnlineClockTicker() {
    if (onlineClockInterval) { clearInterval(onlineClockInterval); onlineClockInterval = null; }
}

function startOnlineClockTicker() {
    stopOnlineClockTicker();
    onlineClockInterval = setInterval(() => {
        if (mode === 'online' && onlineGame && activeTab === 'play' && playView === 'game') updateClockDisplay();
    }, 100);
}

function cleanupOnlineGame() {
    unsubscribeOnlineGame();
    stopOnlineClockTicker();
    removeOnlineDrawDialog();
    document.querySelectorAll('.online-confirm-overlay').forEach(el => el.remove());
    onlineGame = null;
    onlineActionPending = false;
    onlineClaiming = false;
    onlineEntering = false;
    updateOnlineGameCard();
}

function subscribeOnlineGame() {
    if (!sb || !onlineGame) return;
    if (onlineGameChannel) { try { sb.removeChannel(onlineGameChannel); } catch (err) {} }
    const gid = onlineGame.id;
    onlineGameChannel = sb.channel('online-game-' + gid)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'moves', filter: 'game_id=eq.' + gid }, () => { syncOnlineGame(); })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'games', filter: 'id=eq.' + gid }, () => { syncOnlineGame(); })
        .subscribe();
}

function onlineApplyMoves(rows) {
    const parsed = [];
    for (const r of rows) {
        const m = moveFromUci(r.uci);
        if (!m) break;
        parsed.push(m);
    }
    gameMoves = parsed;
    rebuildGame();
    selected = null;
    legalForSelected = [];
    pendingPromotion = null;
    lastMoveSlide = null;
}

async function enterOnlineGame(gameId) {
    if (!sb || !onlineUser || !gameId) return;
    if (onlineGame && onlineGame.id === gameId) return;
    if (onlineEntering) return;
    onlineEntering = true;
    try {
        cleanupOnlineGame();
        let gameRes, movesRes;
        try {
            const results = await Promise.all([
                sb.from('games').select('*').eq('id', gameId).single(),
                sb.from('moves').select('ply, uci').eq('game_id', gameId).order('ply', { ascending: true })
            ]);
            gameRes = results[0];
            movesRes = results[1];
        } catch (err) {
            return;
        }
        if (!gameRes || gameRes.error || !gameRes.data) return;
        const row = gameRes.data;
        const myId = onlineUser.id;
        if (row.white_id !== myId && row.black_id !== myId) return;
        const ids = [row.white_id, row.black_id];
        let profs = [], rats = [];
        try {
            const extra = await Promise.all([
                sb.from('profiles').select('id, username').in('id', ids),
                sb.from('player_ratings').select('player_id, rating').in('player_id', ids).eq('category', row.category)
            ]);
            profs = extra[0] && Array.isArray(extra[0].data) ? extra[0].data : [];
            rats = extra[1] && Array.isArray(extra[1].data) ? extra[1].data : [];
        } catch (err) {}
        const nameOf = id => { const p = profs.find(x => x.id === id); return p ? p.username : 'Player'; };
        const ratingOf = id => { const r = rats.find(x => x.player_id === id); return r ? r.rating : null; };
        const myColor = row.white_id === myId ? 'w' : 'b';
        mode = 'online';
        playerColor = myColor;
        for (const input of modeInputs) input.checked = input.value === 'online';
        const preset = TIME_CONTROLS.find(tc => tc.base === row.base_seconds && tc.inc === row.increment_seconds);
        clockControl = preset || {
            id: row.base_seconds + '+' + row.increment_seconds,
            name: customTimeName(row.base_seconds, row.increment_seconds),
            category: catName(row.category),
            base: row.base_seconds,
            inc: row.increment_seconds,
            custom: true
        };
        playView = 'game';
        clearGameState();
        stopClockTimer();
        onlineGame = {
            id: row.id,
            white_id: row.white_id,
            black_id: row.black_id,
            myColor: myColor,
            category: row.category,
            base_seconds: row.base_seconds,
            increment_seconds: row.increment_seconds,
            rated: row.rated,
            whiteName: nameOf(row.white_id),
            blackName: nameOf(row.black_id),
            whiteRating: ratingOf(row.white_id),
            blackRating: ratingOf(row.black_id),
            status: '',
            result: null,
            reason: null,
            turn: '',
            turn_started_at: '',
            white_time_ms: 0,
            black_time_ms: 0,
            draw_offered_by: null,
            draw_offered_at: null,
            white_rating_before: null,
            white_rating_after: null,
            black_rating_before: null,
            black_rating_after: null,
            drawPromptAt: null,
            drawOfferMine: false,
            finishedShown: false
        };
        resultPopupShown = false;
        note = '';
        extraResult = null;
        onlineApplyMoves(movesRes && Array.isArray(movesRes.data) ? movesRes.data : []);
        updateControls();
        if (activeTab !== 'play') setTab('play');
        else updateTabUi();
        applyOnlineGameRow(row, true);
        subscribeOnlineGame();
        startOnlineClockTicker();
        onlinePollTimer = setInterval(syncOnlineGame, 4000);
    } finally {
        onlineEntering = false;
    }
}

async function onlineSendMove(move, san, fenAfter) {
    if (!sb || !onlineGame || onlineGame.status !== 'active') return;
    const gid = onlineGame.id;
    onlineActionPending = true;
    let data = null, error = null;
    try {
        const res = await sb.rpc('submit_move', {
            p_game_id: gid,
            p_uci: uciOf(move),
            p_san: san,
            p_fen_after: fenAfter
        });
        data = res.data;
        error = res.error;
    } catch (err) {
        error = err;
    }
    onlineActionPending = false;
    if (!onlineGame || onlineGame.id !== gid) return;
    if (error) {
        note = 'Move was not saved: ' + onlineErrorText(error);
        render();
        syncOnlineGame();
        return;
    }
    if (data && data.accepted) {
        syncOnlineGame();          // the new clocks and turn come from the server
        onlineDeclareFromBoard();  // checkmate or a draw rule after this move
    } else {
        syncOnlineGame();          // for example a timeout: build the board from the server again
    }
}

function onlineDeclareFromBoard() {
    if (!sb || !onlineGame || onlineGame.status !== 'active') return;
    const status = getStatus(state);
    let result = null, reason = null;
    if (status === 'checkmate') { result = state.turn === 'w' ? 'black' : 'white'; reason = 'checkmate'; }
    else if (status === 'stalemate') { result = 'draw'; reason = 'stalemate'; }
    else if (status === 'fifty-move') { result = 'draw'; reason = 'fifty_moves'; }
    else if (status === 'threefold') { result = 'draw'; reason = 'threefold_repetition'; }
    if (!result) return;
    const gid = onlineGame.id;
    sb.rpc('declare_result', { p_game_id: gid, p_result: result, p_reason: reason }).then(() => {
        if (onlineGame && onlineGame.id === gid) syncOnlineGame();
    }, () => {});
}

async function syncOnlineGame() {
    if (!sb || !onlineGame) return;
    if (onlineSyncing) { onlineSyncAgain = true; return; }
    onlineSyncing = true;
    const gid = onlineGame.id;
    try {
        const results = await Promise.all([
            sb.from('games').select('*').eq('id', gid).single(),
            sb.from('moves').select('ply, uci').eq('game_id', gid).order('ply', { ascending: true })
        ]);
        if (!onlineGame || onlineGame.id !== gid) return;
        const gameRes = results[0];
        const movesRes = results[1];
        if (gameRes.error || movesRes.error || !gameRes.data) return;
        const row = gameRes.data;
        const rows = Array.isArray(movesRes.data) ? movesRes.data : [];
        let rebuilt = false;
        const waitForOwnMove = onlineActionPending && gameMoves.length > rows.length;
        if (!waitForOwnMove && rows.length !== gameMoves.length) {
            const parsed = [];
            let ok = true;
            for (const r of rows) {
                const m = moveFromUci(r.uci);
                if (!m) { ok = false; break; }
                parsed.push(m);
            }
            if (ok) {
                const prevCount = gameMoves.length;
                const opponentMoved = parsed.length > prevCount && ((prevCount % 2 === 0 ? 'w' : 'b') !== playerColor);
                gameMoves = parsed;
                rebuildGame();
                selected = null;
                legalForSelected = [];
                pendingPromotion = null;
                rebuilt = true;
                if (opponentMoved && !isOverStatus(getStatus(state))) {
                    playSound(getStatus(state) === 'check' ? 'check' : 'move');
                }
            }
        }
        applyOnlineGameRow(row, rebuilt);
    } catch (err) {
        // network problem: the next Realtime event or poll tries again
    } finally {
        onlineSyncing = false;
        if (onlineSyncAgain) {
            onlineSyncAgain = false;
            syncOnlineGame();
        }
    }
}

function applyOnlineGameRow(row, rebuilt) {
    const og = onlineGame;
    if (!og) return;
    const myId = onlineUser ? onlineUser.id : null;
    const changed = row.status !== og.status || row.turn !== og.turn || row.turn_started_at !== og.turn_started_at ||
        row.white_time_ms !== og.white_time_ms || row.black_time_ms !== og.black_time_ms ||
        row.result !== og.result || row.reason !== og.reason ||
        (row.draw_offered_by || null) !== (og.draw_offered_by || null) ||
        (row.draw_offered_at || null) !== (og.draw_offered_at || null) ||
        row.white_rating_after !== og.white_rating_after || row.black_rating_after !== og.black_rating_after;
    if (row.turn_started_at && row.turn_started_at !== og.turn_started_at) {
        onlineClockSkew = Date.parse(row.turn_started_at) - Date.now();
    }
    og.status = row.status;
    og.result = row.result;
    og.reason = row.reason;
    og.turn = row.turn;
    og.white_time_ms = row.white_time_ms;
    og.black_time_ms = row.black_time_ms;
    og.turn_started_at = row.turn_started_at;
    og.draw_offered_by = row.draw_offered_by;
    og.draw_offered_at = row.draw_offered_at;
    og.white_rating_before = row.white_rating_before;
    og.white_rating_after = row.white_rating_after;
    og.black_rating_before = row.black_rating_before;
    og.black_rating_after = row.black_rating_after;
    // Store the clock times on the last move, so the review can show them.
    if (row.status === 'active' && gameMoves.length > 0) {
        const last = gameMoves[gameMoves.length - 1];
        if (last && !last.clocks) last.clocks = { w: row.white_time_ms, b: row.black_time_ms };
    }
    // Draw offers.
    const offerBy = row.draw_offered_by;
    const offeredAtMs = row.draw_offered_at ? Date.parse(row.draw_offered_at) : 0;
    const offerFresh = !!(offerBy && offeredAtMs && (Date.now() + onlineClockSkew - offeredAtMs) < 305000);
    if (row.status === 'active' && offerFresh && offerBy !== myId) {
        og.drawOfferMine = false;
        if (og.drawPromptAt !== row.draw_offered_at) {
            og.drawPromptAt = row.draw_offered_at;
            showOnlineDrawDialog();
        }
    } else {
        if (og.drawPromptAt) { og.drawPromptAt = null; removeOnlineDrawDialog(); }
        if (row.status === 'active' && offerFresh && offerBy === myId) {
            og.drawOfferMine = true;
        } else {
            if (og.drawOfferMine && row.status === 'active') note = 'Draw offer declined.';
            og.drawOfferMine = false;
        }
    }
    if (row.status !== 'active') {
        if (!og.finishedShown) {
            og.finishedShown = true;
            onlineFinishFromServer(row);
            refreshOnlineAfterGame();
        } else if (changed || rebuilt) {
            render();
        }
        return;
    }
    if (changed || rebuilt) {
        updateOnlineGameCard();
        render();
        if (isGameOver() && !extraResult) onlineDeclareFromBoard();
    }
}

function onlineResultInfo(row) {
    const og = onlineGame || {};
    const winner = row.result === 'white' ? 'w' : (row.result === 'black' ? 'b' : null);
    const winnerName = winner === 'w' ? og.whiteName : og.blackName;
    const loserName = winner === 'w' ? og.blackName : og.whiteName;
    let text = '';
    const reason = row.reason;
    if (reason === 'checkmate') text = winnerName + ' wins by checkmate.';
    else if (reason === 'resign') text = loserName + ' resigned. ' + winnerName + ' wins.';
    else if (reason === 'timeout') text = loserName + ' ran out of time. ' + winnerName + ' wins.';
    else if (reason === 'stalemate') text = 'Draw by stalemate.';
    else if (reason === 'insufficient_material') text = 'Draw. Not enough material to checkmate.';
    else if (reason === 'fifty_moves') text = 'Draw by the fifty-move rule.';
    else if (reason === 'threefold_repetition') text = 'Draw by threefold repetition.';
    else if (reason === 'agreement') text = 'Draw agreed.';
    else if (reason === 'abandonment') text = loserName + ' left the game. ' + winnerName + ' wins.';
    else if (reason === 'abort') text = 'Game aborted. No rating change.';
    else text = winner ? winnerName + ' wins.' : 'Draw.';
    return { text: text, winner: winner, kind: reason };
}

function onlineFinishFromServer(row) {
    if (!onlineGame) return;
    stopOnlineClockTicker();
    removeOnlineDrawDialog();
    document.querySelectorAll('.online-confirm-overlay').forEach(el => el.remove());
    if (pendingPromotion) {
        pendingPromotion = null;
        document.querySelectorAll('.promotion-overlay:not(.result-overlay)').forEach(el => el.remove());
    }
    selected = null;
    legalForSelected = [];
    premove = null;
    selectingPremove = false;
    leavePlayBrowse();
    clearLiveAnnotations();
    extraResult = onlineResultInfo(row);
    note = '';
    render();
    afterGameEnd();
    updateOnlineGameCard();
}

function refreshOnlineAfterGame() {
    if (!onlineUser) return;
    loadOnlineAccount().then(() => {
        renderOnlineRatings();
        refreshOnlineLobbyUi();
        updateOnlineGameCard();
    });
    if (activeTab === 'online') loadOnlineLeaderboard();
}

// Save the Game Review analysis of a finished online game on the server, so the
// other player also sees it in Game History.
async function onlineSaveAnalysis(gameId, analysis) {
    if (!sb || !onlineUser || !gameId || !analysis) return;
    try {
        await sb.rpc('save_game_analysis', { p_game_id: gameId, p_analysis: analysis });
    } catch (err) {
        // The local history keeps the analysis; the other player can still
        // analyze the game on their side.
    }
}

// ---- Clocks ----

function updateOnlineClockDisplay() {
    const og = onlineGame;
    if (!og) return;
    const on = !dgtLiveDisplay() && clockControl.base > 0;
    if (clockBarEl.hidden === on) {
        clockBarEl.hidden = !on;
        if (activeTab === 'play' && playView === 'game') fitPlayBoard();
    }
    if (firstMoveBarEl) firstMoveBarEl.hidden = true;
    if (!on) return;
    const viewed = viewedClockTimes();
    const over = og.status !== 'active' || isGameOver();
    const elapsed = Math.max(0, (Date.now() + onlineClockSkew) - Date.parse(og.turn_started_at));
    const vals = { w: og.white_time_ms, b: og.black_time_ms };
    if (!viewed && !over) vals[og.turn] = Math.max(0, vals[og.turn] - elapsed);
    for (const color of ['w', 'b']) {
        const ms = viewed ? Math.max(0, viewed[color]) : Math.max(0, vals[color]);
        clockTimeEls[color].textContent = formatClock(ms);
        clockNameEls[color].textContent = clockLabel(color);
        const box = clockEls[color];
        const activeSide = !viewed && !over && og.turn === color;
        box.classList.toggle('active', activeSide);
        box.classList.toggle('low', ms < 20000 && ms >= 10000);
        box.classList.toggle('critical', ms < 10000);
        box.classList.toggle('idle', !activeSide);
    }
    if (!viewed && !over && vals[og.turn] <= 0) onlineClaimTimeout();
    // In the first two moves, 15 seconds without a move aborts the game on
    // the server (no rating change).
    if (!viewed && !over && gameMoves.length < ONLINE_ABORT_MOVES &&
        elapsed >= ONLINE_ABORT_SECONDS * 1000) {
        onlineClaimTimeout();
    }
}

function onlineClaimTimeout() {
    if (!sb || !onlineGame || onlineGame.status !== 'active' || onlineClaiming) return;
    const now = Date.now();
    if (now - onlineClaimAt < 1500) return;
    onlineClaimAt = now;
    onlineClaiming = true;
    const gid = onlineGame.id;
    sb.rpc('claim_timeout', { p_game_id: gid }).then(() => {
        onlineClaiming = false;
        if (onlineGame && onlineGame.id === gid) syncOnlineGame();
    }, () => { onlineClaiming = false; });
}

// ---- Resign, abort and draw offers ----

function showOnlineConfirm(title, text, okLabel, onOk) {
    document.querySelectorAll('.online-confirm-overlay').forEach(el => el.remove());
    const overlay = document.createElement('div');
    overlay.className = 'promotion-overlay online-confirm-overlay';
    overlay.innerHTML = '<div class="promotion-dialog draw-dialog" role="dialog" aria-label="Confirm"></div>';
    const dialog = overlay.firstChild;
    const h = document.createElement('h3');
    h.className = 'result-title';
    h.textContent = title;
    const p = document.createElement('p');
    p.className = 'result-text';
    p.textContent = text;
    const actions = document.createElement('div');
    actions.className = 'result-actions';
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'tool-btn primary-btn';
    ok.textContent = okLabel;
    ok.addEventListener('click', () => { overlay.remove(); onOk(); });
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'tool-btn';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => overlay.remove());
    actions.appendChild(ok);
    actions.appendChild(cancel);
    dialog.appendChild(h);
    dialog.appendChild(p);
    dialog.appendChild(actions);
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
}

function onlineResign() {
    if (!sb || !onlineGame || onlineGame.status !== 'active') return;
    const og = onlineGame;
    const canAbort = gameMoves.length < ONLINE_ABORT_MOVES;
    showOnlineConfirm(
        canAbort ? 'Abort game?' : 'Resign game?',
        canAbort ? 'The game is aborted and no rating changes.' : 'You lose this game and your rating can go down.',
        canAbort ? 'Abort game' : 'Resign',
        async () => {
            if (!onlineGame || onlineGame.id !== og.id || onlineGame.status !== 'active') return;
            try {
                const res = await sb.rpc(canAbort ? 'abort_game' : 'resign_game', { p_game_id: og.id });
                if (res && res.error) {
                    note = onlineErrorText(res.error);
                    render();
                }
            } catch (err) {}
            syncOnlineGame();
        }
    );
}

async function onlineOfferDraw() {
    if (!sb || !onlineGame || onlineGame.status !== 'active') return;
    const og = onlineGame;
    let res;
    try {
        res = await sb.rpc('offer_draw', { p_game_id: og.id });
    } catch (err) {
        res = { error: err };
    }
    if (!onlineGame || onlineGame.id !== og.id) return;
    if (res.error) {
        note = 'Could not offer a draw: ' + onlineErrorText(res.error);
        render();
        return;
    }
    if (res.data && res.data.offered) {
        og.drawOfferMine = true;
        note = 'Draw offer sent.';
        render();
        syncOnlineGame();
    } else {
        syncOnlineGame();
    }
}

function removeOnlineDrawDialog() {
    const el = document.getElementById('onlineDrawOverlay');
    if (el) el.remove();
}

function showOnlineDrawDialog() {
    removeOnlineDrawDialog();
    const overlay = document.createElement('div');
    overlay.id = 'onlineDrawOverlay';
    overlay.className = 'promotion-overlay';
    overlay.innerHTML = '<div class="promotion-dialog draw-dialog" role="dialog" aria-label="Draw offer"></div>';
    const dialog = overlay.firstChild;
    const text = document.createElement('p');
    text.className = 'draw-text';
    text.textContent = 'Your opponent offers a draw. Do you accept?';
    const accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'tool-btn';
    accept.textContent = 'Accept draw';
    accept.addEventListener('click', async () => {
        removeOnlineDrawDialog();
        if (!sb || !onlineGame || onlineGame.status !== 'active') return;
        try { await sb.rpc('respond_draw', { p_game_id: onlineGame.id, p_accept: true }); } catch (err) {}
        syncOnlineGame();
    });
    const decline = document.createElement('button');
    decline.type = 'button';
    decline.className = 'tool-btn';
    decline.textContent = 'Decline';
    decline.addEventListener('click', async () => {
        removeOnlineDrawDialog();
        if (!sb || !onlineGame || onlineGame.status !== 'active') return;
        try { await sb.rpc('respond_draw', { p_game_id: onlineGame.id, p_accept: false }); } catch (err) {}
        note = 'Draw offer declined.';
        render();
        syncOnlineGame();
    });
    dialog.appendChild(text);
    dialog.appendChild(accept);
    dialog.appendChild(decline);
    document.body.appendChild(overlay);
}

// ---- Sign in, sign up and Google ----

async function onOnlineSignInSubmit(e) {
    e.preventDefault();
    if (!sb) return;
    const email = (onlineSignInEmail.value || '').trim();
    const password = onlineSignInPassword.value || '';
    if (!email || !password) {
        setOnlineAuthMessage('Enter your email and password.', 'error');
        return;
    }
    setOnlineAuthMessage('Signing in...', '');
    try {
        const { error } = await sb.auth.signInWithPassword({ email: email, password: password });
        if (error) {
            setOnlineAuthMessage(onlineErrorText(error), 'error');
            return;
        }
        onlineSignInPassword.value = '';
        setOnlineAuthMessage('Signed in.', 'ok');
    } catch (err) {
        setOnlineAuthMessage(onlineErrorText(err), 'error');
    }
}

async function onOnlineSignUpSubmit(e) {
    e.preventDefault();
    if (!sb) return;
    const username = (onlineSignUpUsername.value || '').trim();
    const email = (onlineSignUpEmail.value || '').trim();
    const password = onlineSignUpPassword.value || '';
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
        setOnlineAuthMessage('Username must be 3 to 20 letters, numbers or _.', 'error');
        return;
    }
    if (!email) {
        setOnlineAuthMessage('Enter your email address.', 'error');
        return;
    }
    if (password.length < 6) {
        setOnlineAuthMessage('Password must have at least 6 characters.', 'error');
        return;
    }
    setOnlineAuthMessage('Checking the username...', '');
    if (await onlineUsernameTaken(username)) {
        setOnlineAuthMessage('That username is taken. Pick another one.', 'error');
        onlineSignUpUsername.focus();
        return;
    }
    setOnlineAuthMessage('Sending the code...', '');
    try {
        const { data, error } = await sb.auth.signUp({
            email: email,
            password: password,
            options: { data: { username: username } }
        });
        if (error) {
            setOnlineAuthMessage(onlineErrorText(error), 'error');
            return;
        }
        if (data && data.session) {
            onlineSignUpForm.reset();
            setOnlineAuthMessage('Account created and signed in.', 'ok');
            return;
        }
        pendingSignUpEmail = email;
        onlineCodeNote.textContent = 'We sent a code to ' + email + '. Enter the code from the email.';
        onlineCodeForm.hidden = false;
        onlineSignUpForm.hidden = true;
        onlineCodeInput.value = '';
        setOnlineAuthMessage('Enter the code from the email.', '');
        onlineCodeInput.focus();
    } catch (err) {
        setOnlineAuthMessage(onlineErrorText(err), 'error');
    }
}

async function onOnlineCodeSubmit(e) {
    e.preventDefault();
    if (!sb || !pendingSignUpEmail) return;
    const token = (onlineCodeInput.value || '').trim();
    if (!token) {
        setOnlineAuthMessage('Enter the code from the email.', 'error');
        return;
    }
    setOnlineAuthMessage('Checking the code...', '');
    try {
        const { error } = await sb.auth.verifyOtp({ email: pendingSignUpEmail, token: token, type: 'signup' });
        if (error) {
            setOnlineAuthMessage(onlineErrorText(error), 'error');
            return;
        }
        pendingSignUpEmail = null;
        onlineCodeForm.hidden = true;
        onlineSignUpForm.hidden = false;
        onlineSignUpForm.reset();
        setOnlineAuthMessage('Email verified. You are signed in.', 'ok');
    } catch (err) {
        setOnlineAuthMessage(onlineErrorText(err), 'error');
    }
}

async function onOnlineResend() {
    if (!sb || !pendingSignUpEmail) return;
    setOnlineAuthMessage('Sending a new code...', '');
    try {
        const { error } = await sb.auth.resend({ type: 'signup', email: pendingSignUpEmail });
        if (error) {
            setOnlineAuthMessage(onlineErrorText(error), 'error');
            return;
        }
        setOnlineAuthMessage('A new code was sent to ' + pendingSignUpEmail + '.', 'ok');
    } catch (err) {
        setOnlineAuthMessage(onlineErrorText(err), 'error');
    }
}

async function onOnlineGoogle() {
    if (!sb) return;
    try {
        sessionStorage.setItem('browser-chess-online-auth', '1');
    } catch (err) {}
    const redirectTo = location.origin + location.pathname;
    setOnlineAuthMessage('Opening Google sign-in...', '');
    try {
        const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirectTo } });
        if (error) setOnlineAuthMessage(onlineErrorText(error), 'error');
    } catch (err) {
        setOnlineAuthMessage(onlineErrorText(err), 'error');
    }
}

async function onOnlineRename() {
    if (!sb || !onlineUser || !onlineProfile) return;
    const name = (onlineNewUsername.value || '').trim();
    if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) {
        setOnlineAccountMessage('Username must be 3 to 20 letters, numbers or _.', 'error');
        return;
    }
    try {
        setOnlineAccountMessage('Checking the username...', '');
        if (await onlineUsernameTaken(name, onlineUser.id)) {
            setOnlineAccountMessage('That username is taken. Pick another one.', 'error');
            onlineNewUsername.focus();
            return;
        }
        const { error } = await sb.from('profiles').update({ username: name }).eq('id', onlineUser.id);
        if (error) {
            setOnlineAccountMessage(onlineErrorText(error), 'error');
            return;
        }
        onlineProfile.username = name;
        setOnlineAccountMessage('Username changed.', 'ok');
        renderOnlineAccount();
        refreshOnlineLobbyUi();
        updateOnlineGameCard();
        if (activeTab === 'stats' && onlineUser) renderOnlineStats();
    } catch (err) {
        setOnlineAccountMessage(onlineErrorText(err), 'error');
    }
}

async function onOnlineSignOut() {
    if (!sb) return;
    if (onlineGame && onlineGame.status === 'active') {
        setOnlineAccountMessage('Finish or resign your online game before you sign out.', 'error');
        return;
    }
    if (onlineQueue) await cancelOnlineSearch(false);
    cleanupOnlineGame();
    setOnlineAccountMessage('');
    setOnlineAuthMessage('');
    try {
        const { error } = await sb.auth.signOut();
        if (error) setOnlineAccountMessage('Could not sign out: ' + onlineErrorText(error), 'error');
    } catch (err) {
        setOnlineAccountMessage(onlineErrorText(err), 'error');
    }
}

async function handleOnlineAuthChange(event, session) {
    if (!sb) return;
    const user = session && session.user ? session.user : null;
    if (event === 'SIGNED_OUT' || !user) {
        if (onlineUser || onlineGame || onlineQueue) {
            cleanupOnlineGame();
            stopOnlineSearchLocal();
        }
        onlineUser = null;
        onlineProfile = null;
        onlineRatings = [];
        onlineStatsGames = [];
        renderOnlineAccount();
        refreshOnlineLobbyUi();
        if (activeTab === 'stats') refreshStatsTab();
        return;
    }
    const isNewUser = !onlineUser || onlineUser.id !== user.id;
    onlineUser = user;
    try { if (session && session.access_token) sb.realtime.setAuth(session.access_token); } catch (err) {}
    if (!isNewUser) {
        refreshOnlineLobbyUi();
        return;
    }
    await loadOnlineAccount();
    renderOnlineAccount();
    refreshOnlineLobbyUi();
    let returned = false;
    try {
        returned = sessionStorage.getItem('browser-chess-online-auth') === '1';
        if (returned) sessionStorage.removeItem('browser-chess-online-auth');
    } catch (err) {}
    if (returned) setTab('online');
    if (!onlineGame && !(playView === 'game' && !isGameOver())) {
        const gid = await findMyActiveOnlineGame();
        if (gid && !onlineGame && onlineUser && onlineUser.id === user.id) {
            await enterOnlineGame(gid);
            if (onlineGame) setTab('play');
        }
    }
    if (activeTab === 'stats') refreshStatsTab();
}

// ---- Start-up ----

function bindOnlineEvents() {
    if (onlineSignInForm) onlineSignInForm.addEventListener('submit', onOnlineSignInSubmit);
    if (onlineSignUpForm) onlineSignUpForm.addEventListener('submit', onOnlineSignUpSubmit);
    if (onlineCodeForm) onlineCodeForm.addEventListener('submit', onOnlineCodeSubmit);
    if (onlineResendBtn) onlineResendBtn.addEventListener('click', onOnlineResend);
    if (onlineCodeCancelBtn) onlineCodeCancelBtn.addEventListener('click', () => {
        pendingSignUpEmail = null;
        if (onlineCodeForm) onlineCodeForm.hidden = true;
        if (onlineSignUpForm) onlineSignUpForm.hidden = false;
        setOnlineAuthMessage('');
    });
    if (onlineGoogleBtn) onlineGoogleBtn.addEventListener('click', onOnlineGoogle);
    if (onlineRenameBtn) onlineRenameBtn.addEventListener('click', onOnlineRename);
    if (onlineSignOutBtn) onlineSignOutBtn.addEventListener('click', onOnlineSignOut);
    if (onlinePlaySignInBtn) onlinePlaySignInBtn.addEventListener('click', () => setTab('online'));
    if (statsSignInBtn) statsSignInBtn.addEventListener('click', () => setTab('online'));
    if (onlineCancelSearchBtn) onlineCancelSearchBtn.addEventListener('click', () => cancelOnlineSearch(false));
    if (onlineRatedToggle) onlineRatedToggle.addEventListener('change', refreshOnlineLobbyUi);
    if (onlineFlexibleToggle) onlineFlexibleToggle.addEventListener('change', refreshOnlineLobbyUi);
    if (onlineBoardTabsEl) onlineBoardTabsEl.addEventListener('click', e => {
        const btn = e.target.closest('.seg-pill');
        if (!btn) return;
        onlineLeaderCategory = btn.dataset.cat || 'bullet';
        for (const b of onlineBoardTabsEl.querySelectorAll('.seg-pill')) b.classList.toggle('active', b === btn);
        loadOnlineLeaderboard();
    });
}

function onlineLibraryMissing() {
    if (onlineAuthEl) onlineAuthEl.hidden = true;
    if (onlineLeaderboardCard) onlineLeaderboardCard.hidden = true;
    if (onlineUnavailableEl) onlineUnavailableEl.hidden = false;
    showStatsView('unavailable');
    refreshOnlineLobbyUi();
}

async function initOnline() {
    bindOnlineEvents();
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
        onlineLibraryMissing();
        return;
    }
    try {
        sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    } catch (err) {
        sb = null;
        onlineLibraryMissing();
        return;
    }
    sb.auth.onAuthStateChange((event, session) => {
        // Do other Supabase calls outside the callback.
        setTimeout(() => { handleOnlineAuthChange(event, session); }, 0);
    });
    let session = null;
    try {
        const res = await sb.auth.getSession();
        session = res && res.data ? res.data.session : null;
    } catch (err) {
        session = null;
    }
    handleOnlineAuthChange('INITIAL_SESSION', session);
    if (activeTab === 'stats') refreshStatsTab();
}

