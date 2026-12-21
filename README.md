# Track · Simplify Money

A React Native transaction history that remains useful when the server is slow, offline, or halfway through a sync. Built with Expo SDK 54, TypeScript, Hermes, and SQLite. No account signup or credentials.

## Run in under five minutes

Prerequisites: **Node 22 LTS**, npm, Git, and an Android phone/emulator.

```sh
git clone https://github.com/dattaprasadnaik/simplify-track.git
cd simplify-track
npm run demo
```

That **one command** installs the locked dependencies if needed, clones the original [mock API](https://github.com/simplify-money/track-api-mock) at a pinned revision, starts it on port 4010, and starts Expo. It does not disable the mock's delays or deliberate errors. Stop both with Ctrl+C.

**Recommended on a real phone:** install the newest [standalone Android preview APK](https://github.com/dattaprasadnaik/simplify-track/releases). The APK does not need Expo Go or Metro: run `npm run mock` on your computer, open the app's **Connection settings**, and enter `http://YOUR_COMPUTER_LAN_IP:4010`. Phone and computer must share Wi-Fi; permit port 4010 through your computer's firewall. Do not use `localhost` on a phone. For an Android emulator the built-in default is `http://10.0.2.2:4010`.

For source development, use an **SDK 54-compatible Expo Go** from [Expo's Android downloads](https://expo.dev/go?sdkVersion=54&platform=android&device=true), or `npm run android:native` with an Android SDK installed. The current Play Store Expo Go may target a newer SDK. Scan the Expo QR code; set the mock URL in Connection settings. The Metro server and mock API are separate ports; an Expo tunnel does not tunnel port 4010.

The mock's data is dated October 2025–October 2026, not the phone's current month. Initial sync loads every page automatically, then the changes feed. The UI labels partial history **provisional** until both finish. Search includes every loaded month; clear a month filter to search the whole year. Tap a row for normalized details and **all original fields**.

### Configuration and commands

| Need                                        | Command / setting                                             |
| ------------------------------------------- | ------------------------------------------------------------- |
| Run app + mock                              | `npm run demo`                                                |
| Mock only, including for the standalone APK | `npm run mock`                                                |
| Existing alternative mock checkout          | `MOCK_API_DIR=/absolute/path npm run mock`                    |
| Different dataset                           | `FIXTURES=/absolute/path/to/fixtures npm run mock`            |
| Default URL at bundle time                  | `EXPO_PUBLIC_API_URL=http://192.168.1.20:4010 npm start`      |
| Change URL without rebuilding               | Connection settings in the app; each URL has a separate cache |
| Type checks + all tests                     | `npm ci` then `npm run check`                                 |
| Rebuild installable APK                     | `npm ci` then `npm run build:android`                         |

Shell environment examples above use macOS/Linux syntax. `PORT=4020` changes the mock port; update the app URL too. Tests accept `FIXTURES` and load that directory's checkpoint rather than assuming the supplied values.

## Android build

`npm run build:android` runs Expo prebuild and Gradle `assembleRelease`, producing `artifacts/simplify-track.apk` for **arm64-v8a and x86_64**. It bundles JS and assets, so the app restarts offline without a development server. Requires JDK 17 and Android SDK (API/build-tools 36; NDK 27.1.12297006). Set `ANDROID_HOME` to your SDK. First native compilation takes longer than the five-minute Expo/installed-APK path.

This is an **installable assignment preview**, using the generated development signing key, not a Play Store production release. HTTP cleartext is enabled intentionally to reach the local mock; a production banking app would require HTTPS and a different signing/secrets process. No credentials are bundled.

## Decision log

1. **Expo, not a hand-maintained bare app.** SQLite and network/app lifecycle APIs cover the difficult parts here. Expo's native prebuild also gives an offline, installable APK without requiring an Expo account or EAS. The cost is an SDK-version requirement for Expo Go; the APK avoids it.
2. **Normalize before storage, retain the source alongside it.** The history switches schema partway through. I did not put legacy conditionals in list rows. Each page is decoded once into one shape; the original object remains available in details. A bad page fails as a whole rather than silently dropping transactions.
3. **Strings at rest, BigInt for money.** Decimal legacy strings are parsed digit-by-digit into paise. JSON cannot store BigInt, so the DB keeps decimal integer strings and aggregation converts them to BigInt. I rejected `parseFloat(amount) * 100` and `Number.toFixed` as arithmetic policies, including for unseen larger values.
4. **India determines the date, not the device.** Month/day keys use India's fixed UTC+05:30 offset; displayed dates explicitly use `Asia/Kolkata`. UTC slices moved late-evening transactions into the wrong month. A fixed offset is deliberate here because India has no DST in the transaction period.
5. **A full history is not a completed sync.** The list token is a starting point for changes, not proof the list is current. I drain the changes feed before publishing a completed snapshot. Intermediate change-page tokens are ignored; only the terminal page advances the durable token.
6. **Stage first; swap in one SQLite transaction.** An existing snapshot stays on screen throughout refresh, token-expiry recovery and errors. On a first launch, durable staged pages are shown as partial so a slow sync is still useful. This costs roughly two snapshots of disk space, but avoids an empty screen when a rebuild fails.
7. **Version order beats response order.** IDs are strings and primary keys, never array indices. `updated_at` wins regardless of arrival order; a deletion wins equal-version ties. Legacy records without update metadata fall back to transaction time rather than inventing freshness. I keep tombstones so stale replays cannot resurrect deleted rows.
8. **Single-flight sync rather than competing request generations.** Refresh, foreground, and reconnect join one writer. A full sync's cursor and page contents commit together; an interrupted run resumes the last durable cursor. The app has one engine for its active server; this is not a claim of cross-process/background-job locking.
9. **Local totals, virtualized rows.** The backend summary disagrees with the eligible settled history, so it is not used as an authority or mixed with local partial rows. A memoized `SectionList` renders a window of rows; search filters normalized merchant text across loaded history. I chose reliability sync as the stretch, not unmeasured Android FPS claims.

## What the data made me decide

| What I found                                                                                                       | Choice in this app                                                                                                     | With more time                                                                              |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 2,281 legacy full-list rows use epoch seconds, decimal strings, `DR`/`CR`, and account last-four references        | Parse both schemas, resolve accounts from the accounts endpoint, preserve Unicode and unknown categories               | A formal runtime schema with field-specific diagnostics                                     |
| Full-list page boundaries overlap                                                                                  | Primary-key upsert, not append; list keys use IDs                                                                      | Detect server-side ID-contract violations                                                   |
| Changes include repeated updates, a stale pending update after a posted one, tombstones and backdated transactions | Merge newest versions first; regroup from occurrence time, not update time                                             | Audit trail of revisions, rather than just the newest raw object                            |
| Own transfers occur in two forms, including card repayments                                                        | Both legs remain visible but add nothing to spend or income; category `TRANSFER` alone does not prove ownership        | User-facing explanation of an unmatched transfer leg                                        |
| Foreign currency has an INR settlement                                                                             | Show original currency in each row/detail; sum settlement paise. Missing FX is visible as incomplete, never guessed    | Currency-specific fractional-digit metadata if this API grows beyond its two-decimal shapes |
| Pending rows exist; refunds are credits; categories can be null/new                                                | Only `POSTED` rows affect totals. Refunds are money received in their own month. Null category gets a neutral fallback | Explicit product wording for cash flow versus expense-net-of-refunds                        |
| UTC month boundaries differ from India; the server summary includes misleading totals                              | Compute both totals from the same deduplicated, eligible IST-month dataset; checkpoint is a test oracle only           | Expose a reconciliation view, not just raw detail                                           |
| Slow pages, 500, 429, 503, expiring tokens                                                                         | 15-second request timeout; bounded exponential retry; honour `Retry-After`; preserve data and offer retry              | Reachability-aware retry cancellation and OS-scheduled background work                      |

The fixture checkpoint is used **only in tests**. App code never imports fixture data, expected counts, IDs, monthly answers or the checkpoint. The supplied data finishes with 4,686 visible transactions across 13 Indian calendar months; tests read these expectations dynamically.

## Reliability stretch: sync that holds up

The database has `live` and `stage` areas, partitioned by server URL, plus a durable state row. Each page transaction writes its version-resolved rows and next cursor together. Full sync transitions into delta mode without publishing a false “complete”. Final delta completion replaces `live`, saves the next token, and records the sync time in one exclusive transaction.

- **Kill during a full load:** resume the last committed full cursor; initial staged rows remain visible as provisional.
- **Kill during changes:** retain the old live view, old `since` token and committed changes cursor; finish staging after restart.
- **Expired token / invalid cursor:** rebuild offscreen once, retaining the old view; a second recovery failure is shown, not looped forever.
- **Two triggers race:** both callers receive the same in-flight promise. There cannot be an older list request completing over a newer refresh.
- **Offline restart:** hydrate SQLite before attempting the network. Search and detail need no network.

This is **foreground incremental sync**, also triggered on app foreground/reconnect. It is not background execution while the app is suspended. SQLite WAL and an exclusive writer connection keep readers away from the intermediate delete/insert during snapshot promotion.

## Tests and verification

`npm run check` runs strict TypeScript and 23 behavior tests, including an integration test against the **unmodified chaotic mock**. The integration test starts its own server on a free port and recovers the supplied 500, 429 and 503 responses; it checks unique count, every month's spend/income and idempotent second sync. A normal run takes about a minute, largely server latency. `npm run format:check` checks source formatting. GitHub Actions runs the checks and builds an APK artifact.

Synthetic cases vary IDs/values and cover mixed schemas, huge exact money, Unicode search in old months, detail lookup, timezones, ownership versus external transfers, pending/FX handling, out-of-order updates, deletions, overlapping pages, rollback on a malformed page, reopened SQLite checkpoints, expired-token rebuild failure, concurrent triggers, reader isolation, server separation and bounded HTTP retries. The Node adapter uses **real SQLite with separate read/write connections**, not an in-memory Map pretending to be SQLite. Native UI checks are listed separately below; passing a Node test is not a claim of phone UI coverage.

### Native Android verification

Tested the bundled preview APK on an Android 35 x86_64 Google APIs emulator with KVM, the original mock's chaos enabled, and **no Metro**. Results across the recorded runs:

| Check                                    | Result and scope                                                                                                                                                                                      |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fresh full + delta sync                  | Passed: provisional rows remained usable; recovered 500/429/503; 4,686 final rows and all 13 monthly spend/income headers matched the checkpoint.                                                     |
| Search, month filters and source details | Passed: mixed-case Notion across older months, empty filtered results, month-preserving clear, FX/raw source, own-transfer exclusion and an open detail updating from pending to posted.              |
| Mock outage and manual Retry             | Passed: existing list remained visible; retry cleared the error after the server returned.                                                                                                            |
| Offline cold launch, search and detail   | Passed on the final APK: Airplane Mode, Wi-Fi off, no Android default network, force-stop/relaunch; all cached rows restored and Notion search/detail worked before startup sync failed.              |
| Reconnect and pull-to-refresh            | Passed on the final APK: automatic delta sync on reconnect and a separate downward refresh gesture.                                                                                                   |
| Connection settings                      | Passed on the final APK: rejected a URL with a path; saved port 4011 survived relaunch; its initially empty cache resumed a partial sync; switching back to 4010 restored the original cache offline. |

Native testing caught a slow offline-startup search that the Node tests did not. Removing deferred query scheduling alone did not fix it. Search now indexes merchant/month keys and exact totals once per snapshot, and date formatting reuses ICU formatter instances instead of constructing them per visible row. In the final targeted regression, the first captured frame already showed all three `notion` matches with startup sync still active, approximately 240 ms after the input command returned. This is an observed frame timestamp, **not** an exact latency or physical-device performance benchmark. Earlier full-sync/totals/source-detail/outage checks were not repeated on the final search-only fix; focused offline and settings checks were.

## PR review — supplied PR #412

**Verdict: Block.** This can crash before the full history is loaded, lose already-visible transactions on failure or refresh, and show incorrect spending even on a successful load. The existing approval doesn't outweigh those user-visible failures.

1. **Block · Critical — `review/useTransactions.ts:31–32,54–58`: Normalize both transaction shapes before rendering.** The supplied history includes 2,281 legacy rows with `txn_time`, `amount`, `type`, and `merchant_name`; the first reaches `occurred_at.slice()` with `undefined`. Decode both shapes at the API boundary: parse epoch seconds and decimal money explicitly, map `DR`/`CR` and merchant fields, and reject malformed pages without changing the last good data. Test with a mixed page.
2. **Block · Critical — `review/useTransactions.ts:21–24,30–36`; `review/TrackScreen.tsx:31`: Keep history visible when requests fail.** The mock sends JSON 500 and 429 responses with no `items`. Fetch still resolves: on append, spreading `body.items` throws; on refresh, the reset branch writes `undefined` and grouping crashes. A thrown fetch instead empties the list, and the screen-level error hides it with no retry. Check status and payload before committing, preserve rows and cursor, show an inline retry (honouring `Retry-After`), clear errors on recovery, and hydrate a persisted last-good snapshot on an offline restart.
3. **Block · High — `review/useTransactions.ts:29–33,49`: Refresh never reaches the latest server truth.** It replaces the history with page one and ignores the changes feed. The fixture even sends a Chai Point update to ₹89.00 posted before an _older_ ₹39.00 pending update for the same ID. Capture the full-sync token, page through changes, apply upserts and tombstones by ID and newest `updated_at` (not arrival order), and commit the result and next token together. On an expired token, rebuild offscreen and swap only when the replacement is complete.
4. **Block · High — `review/useTransactions.ts:26–38,45–49`: Stop stale requests from overwriting newer state.** An end-of-list request can still be in flight when the user pulls to refresh. If it resolves last, it commits the pre-refresh `transactions` closure and its older cursor over the refreshed result. Guard pagination synchronously, bind each request to a refresh generation so obsolete results and errors cannot commit, and update rows and cursor together from the current state. Test by resolving the old page after the refresh.
5. **Block · High — `review/useTransactions.ts:32`; `review/TrackScreen.tsx:36`: Replayed boundary rows must not become extra transactions.** The mock deliberately repeats the last row of one page as the first of the next. Appending both renders the same transaction twice and can count a debit twice. Merge by transaction ID before grouping or summing, and key list rows by transaction ID and headers by month rather than by position. Test a two-page overlap.
6. **Block · High — `review/TrackScreen.tsx:7–8,14–16`; `review/useTransactions.ts:63–66`: Respect currency and keep calculations exact.** The $10.00 Notion charge is currently shown and summed as ₹10.00 even though its INR settlement is ₹866.61. Format rows with their actual currency and Indian digit grouping. For INR totals use INR minor units or the supplied `fx.inr_minor`, not the foreign minor units. Add integer minor units and format once; if FX is missing, flag the total as incomplete rather than guessing.
7. **Block · High — `review/useTransactions.ts:63–66`; `review/TrackScreen.tsx:26–28,39–41`: The month header claims more than it knows.** It counts pending debits and own-account transfers as spending, never shows income, and labels whatever pages happen to be loaded as “Spent.” The ₹25,000 October self-transfer must remain visible but add nothing to either total. Calculate spend and income from eligible posted rows, excluding both legs identified by `counterparty.type` or a legacy `linked_account` that matches an owned account. Mark totals provisional while data is incomplete and test final totals against the checkpoint.
8. **Block · High — `review/useTransactions.ts:57`; `review/TrackScreen.tsx:40`: Use the Indian calendar month consistently.** `2026-09-30T23:25:00Z` is already 1 October in India, but slicing the UTC timestamp books it in September. Derive the month key in `Asia/Kolkata` and render the header from that same key without letting the device timezone reinterpret it. Add a UTC/IST boundary test.
9. **Block · High — `review/useTransactions.ts:6`: The API URL only works on the Android emulator.** The required on-device flow cannot reach the mock at `10.0.2.2`. Read the mock URL from build or runtime configuration and document the LAN-IP option for a real phone; keep the emulator address as an explicit development default only.
10. **Block · High — `review/TrackScreen.tsx:10–18,33–49`: The user cannot find or open a transaction.** The list renders only merchant and amount in a non-interactive row, with no merchant search. Add search across all synced transactions, including older months, and open a detail view keyed by transaction ID that shows the available data. Test finding an older merchant and opening the matching transaction.

This review is of the exercise files in the mock repository, not an actual PR opened against it. No issue or PR was filed there. The implementation here uses the alternative single-flight design for finding 4, eliminating competing pagination/refresh responses instead of allowing them and discarding by generation.

## AI disclosure

**Devin (Cognition)** assisted with API/data inspection, app implementation, tests, Android build setup and this write-up. A separate Devin session reviewed the supplied PR. Candidate-owned tasks (real-app use, friends' feedback, referrals, CV and the phone walkthrough) are not represented as completed by this code.

A concrete incorrect first draft was the snapshot transaction implementation. It used the shared connection:

```ts
await db.withTransactionAsync(async () => {
  await db.runAsync("DELETE FROM records WHERE area='live'");
  await db.runAsync(
    "INSERT INTO records SELECT ... FROM records WHERE area='stage'",
  );
});
```

That sounds atomic, but asynchronous queries from outside the callback can run on the **same Expo SQLite connection** and join the open transaction. A UI read could observe the empty middle. The implementation was changed to an exclusive writer connection, and all work is performed on the transaction handle:

```ts
await db.withExclusiveTransactionAsync(async (writer) => {
  await writer.runAsync(
    "DELETE FROM records WHERE dataset=? AND area='live'",
    dataset,
  );
  await writer.runAsync(
    "INSERT INTO records SELECT dataset,'live',id,version,deleted,payload FROM records WHERE dataset=? AND area='stage'",
    dataset,
  );
  // The cursor/token/state update is also on writer, before commit.
});
```

The reader-isolation regression test deliberately reads through the main connection after the writer's delete and before commit. It must still see the old live row. This is a real correction made during implementation, not a fabricated anecdote about manually catching an AI mistake. Dattaprasad should review the implementation and make these decisions his own before submitting.

## What's unfinished / not claimed

- **User-owned deliverables, outside this repo:** Task 0 referrals/feedback/screenshots, Task 1 teardown, updated CV, and the required maximum-five-minute phone walkthrough. The candidate reports completing the real-app teardown separately; no findings were supplied to change this implementation. No real-bank screenshots or friend feedback are fabricated here.
- The assignment requests teardown before coding. Implementation began before the separately completed teardown was available, with explicit direction to proceed using the mock/spec.
- **Replacing fixtures at the same URL:** the mock's sync tokens encode record counts, not a dataset revision, and its health endpoint exposes no reset identity. A same-size fixture replacement can therefore accept the previous dataset's final token and return no changes. For a different fixture set, use a fresh app install/clear app storage or a different port (for example `PORT=4011 FIXTURES=/path/to/fixtures npm run mock`, then change Connection settings). Distinct origins have isolated caches. Automatic reset detection would need a server dataset revision or an explicit authoritative cache-reset flow; the app does not pretend it can infer that from a still-valid opaque token.
- The [development-signed APK](https://github.com/dattaprasadnaik/simplify-track/releases) and emulator checks above are complete; a later URL-canonicalization-only correction was covered by an HTTP regression test and APK rebuild, not another UI run. The candidate's physical-phone walkthrough is still required.
- No physical-device performance/FPS benchmark or before/after claim. A virtualized list is an implementation choice, not measured smoothness evidence.
- Accessibility labels, touch targets, scalable text and detail focus are present, but a TalkBack-only audit is not yet claimed.
- No iOS native build/verification, background OS task, cross-process multi-writer support, cache encryption, or production authentication. This is a local mock assignment, not a production banking client.
- Raw snapshot hydration/search use JS arrays for a history of this size. Larger histories would need indexed SQL queries or a dedicated search index, with measurements before making claims.

### Phone walkthrough checklist (candidate records; maximum five minutes)

First launch → full history loaded → compare a month's spend and income with `.mock-api/fixtures/checkpoint.json` → search an older merchant → open details → stop the mock during sync → airplane mode and force-stop/restart → browse saved rows → back online and retry → show `npm run check` passing. Use a fresh install to demonstrate first launch. Keep the real phone and terminal visible as needed; upload to unlisted YouTube/Loom and include the public link in the submission email.
