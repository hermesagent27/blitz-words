# Blitz Words

5x5 word-hunt scanner: play the largest words possible, with gravity.

## Blitz Words scanner

While acquiring a board, the scanner captures camera snapshots every 500 ms,
detects the tile grid, corrects perspective, and reads all 25 cells. Older
pending snapshots are discarded when processing is slow. A letter is confirmed
after two matching reads; at least 21 confirmed, currently readable tiles are
needed to lock a snapshot. The locked image stays on screen until **Refresh** is
pressed and a new board is confirmed. No timed or automatic refresh occurs.
Obstruction detection checks for large dark patches, not skin color, and may
not recognize every hand or lighting condition.

Refresh marks all currently suggested words as played, so play them before
pressing it. Played words are excluded from later suggestions until **New game**
is selected in settings. This list is kept in memory for the current page session.

The app suggests up to four non-overlapping words to maximize their combined
score, preferring higher-scoring words first when gravity permits. Each word
scores the sum of its letter values multiplied by its length minus two. Q and U
are separate tiles; Q is worth 10 points. Only words of at least three letters
are playable. The solver simulates gravity and only includes follow-up paths
whose original letters remain adjacent. Replacement tiles are unknown and are
not used in the plan. The numbered paths mark the original snapshot, so later
paths can move as tiles fall.
Suggested paths have larger solid-color start markers.
The camera or locked snapshot and suggested words fit within the available
screen.

The dictionary combines the existing SCOWL common-English list (sizes 10–50)
with lowercase alphabetic words of at least three letters from the
[SCOWL/ESDB American English large list, release 2026.02.25](https://github.com/en-wl/wordlist-diff/blob/rel-2026.02.25/en_US-large.txt).
It includes uncommon words, which may change the suggestions. Copyright and
permission notices are in [SCOWL-Copyright.txt](public/dict/SCOWL-Copyright.txt)
and [ESDB-Copyright.txt](public/dict/ESDB-Copyright.txt).

Use the speaker button to enable or mute speech. When enabled, the app reads
each locked board's suggested words once in their displayed order; enabling it
on an already locked board reads that board immediately. Otherwise it says
"Speech enabled" while waiting for a board. Only words are spoken, with a
300 ms pause between them and a speech rate of 0.9. Paths remain visible and
are highlighted segment by segment as each word is spoken, or in order without
speech when muted. Muting stops speech and restarts the highlights silently.
Speech is off initially because browsers may require a
user gesture, and availability depends on the browser and installed voices.

Run scanner and gravity checks with:

```bash
node --experimental-strip-types --test scripts/test-blitz5x5.mts scripts/test-scanner.mts scripts/test-gravity.mts
```

To test the three 5x5 photos in `public`, start the development server and sign in, then run
the following in that page's browser developer console. Replace the path with
the absolute project path, using `/` in the URL:

```js
await (await import("/_nuxt/@fs/C:/absolute/path/to/words/scripts/test-photos.ts")).testPhotos();
```

The photo test checks two repeated still-image reads, all 25 expected letters,
and a known playable word on each board. It does not replace testing with a
moving camera, a real finger or real falling tiles.

## Repository Structure

- `data/`: Aggregate data that is the main data source for the app.
- `docs/`: Documentation for what things are and what they should do.
- `frontend/`: The Nuxt application.
- `scripts/`: Agent Python scripts, including skills and general scripts.
- `.hermes/plans/`: Planning files for the agent to logically plan out features.

## Setup

Make sure to install dependencies:

```bash
# npm
npm install
```

## Development Server

Start the development server on `http://localhost:3000`:

```bash
# npm
npm run dev
```

## Production

Build the application for production:

```bash
# npm
npm run build
```

Locally preview production build:

```bash
# npm
npm run preview
```

Check out the [deployment documentation](https://nuxt.com/docs/getting-started/deployment) for more information.
