# WhaleTrack AI — Pre-submission release preparation

**Status:** pre-submission only. No store submission, publishing, paid service, or payment processing has been activated.
**Snapshot checked:** 2026-12-30 (KST).

## Current app and data snapshot

- Native app source: React Native + Expo Router, with Android/iOS targets.
- SEC report period: Q3 2026, period ended 2026-09-30; Q2 2026 is the comparison baseline.
- Q3 filing dates included: 2026-10-01 through 2026-12-28. The SEC search was checked through 2026-12-30.
- SEC bulk dataset cutoff: 2026-11-30 for Q3 and 2026-08-31 for Q2. The post-cutoff EDGAR search found 61 Q3 filings (42 initial reports, 19 amendments) and 222 Q2 filings (120 initial reports, 102 amendments).
- Generated Q3 selection: 8,945 effective filing records, 7,337 filtered filers, and 1,859,625 filtered information-table position rows. The Q2 baseline has 7,348 filtered filers and 1,823,418 filtered position rows.
- Ticker search: the 503-symbol S&P 500 constituent list. 492 symbols have matched positions in the selected Q3 data; the remaining symbols remain searchable and show no matched holdings.
- The methodology includes eligible SH share rows with sole or defined discretion, excludes options, other/shared discretion, and other-manager allocations, replaces earlier reports with the latest restatement, and adds later NEW HOLDINGS amendments. It is a filtered filing subset—not total institutional ownership, a manager’s full portfolio, or a current position book.
- Reported ownership percentages use SEC Company Facts shares outstanding with a reported end date no later than 2026-09-30. They are not percentages of all institutional ownership.
- Latest completed price close: 2026-12-29 for all 503 tickers, fetched from the free Yahoo Finance chart endpoint. This price source is separate from SEC holdings data.
- Filing values were audited against Yahoo Finance’s 2026-09-30 close for 502 of 503 tracked tickers. The audit found 187 consistent $000-unit filers and normalized 16,163 holder rows, 13,414 quarter-change values, and adjusted 192 fund totals; 1,848 displayed fund top-holding values were updated. Another 22 mixed-filer positions were corrected individually. The Fund screen marks 6,263 fund totals as USD-unit checked and 1,074 as unverified, keeps unverified amounts as filed, and ranks checked totals first. The 1,074 unverified funds include 1,019 with no price-matched tracked holding, 54 mixed-unit filers, and one high outlier. The 806 ambiguous or high-outlier holder rows remain unchanged.
- Regression example: PRICE T ROWE ASSOCIATES reported 98,564,193 AMZN shares and raw `VALUE` 24,557,269. The normalized filing value is **$24,557,269,000**. Its filtered fund total is now **$858,938,362,000**.

### Local data size and search tradeoff

Measured from the generated files on 2026-12-30:

| File | Bytes |
| --- | ---: |
| `assets/whaletrack.db.gz` | 27,313,360 |
| `data13f.json` | 5,010,536 |
| `funds.json` | 5,396,833 |
| `prices.json` | 55,608 |
| **Bundled app data estimate** | **37,776,337 bytes (36.03 MiB)** |
| `share_outstanding.json` update cache (not needed at runtime) | 45,328 |
| `value_reference_prices.json` (normalization input) | 12,198 |

The SQLite snapshot holds the 410,481 mapped ticker/filer holder rows and indexed quarter changes. Its 67,149,824-byte uncompressed form (64.04 MiB) is gzip-compressed losslessly to 27,313,360 bytes (26.05 MiB) for the native fallback and remote data-feed payload. Detail and change lists are queried by ticker and paged; fund and ticker searches filter in memory and render a small page. Search covers the 503-symbol S&P 500 constituent list, not all listed securities or all holdings filed with the SEC.

The web preview uses the same screens and summary JSON, caches validated payloads in IndexedDB, and intentionally skips mounting the SQLite file. Native builds cache the compressed database, validate it, and atomically install its uncompressed copy for indexed Premium queries. The four data payloads total about 36 MB; native runtime also needs about 64 MiB for the active SQLite database. Search over 503 tickers is in-memory and keeps deferred filtering and paged rendering.

## Automatic data architecture

The app reads one manifest URL from `src/config/dataSource.js`. That file currently contains a clearly marked `<user>/<repo>` placeholder. Until the user publishes a public feed and changes that one string, the app uses its bundled snapshot without an error screen.

The manifest contains a content-derived `dataVersion`, filing and price as-of dates, counts, SHA-256 checksums, byte sizes, and HTTPS URLs. The app manifest URL will be `https://raw.githubusercontent.com/<user>/<repo>/data-feed/data/manifest.json`; payload URLs use the same `data-feed` branch under `/data/`.

**The payload host is a dedicated raw-content branch.** GitHub raw files include `Access-Control-Allow-Origin: *`, which the web app needs. A public Release download was checked and redirected without a CORS header, so the web app could not fetch Release assets directly. The SQLite payload is about 26 MiB compressed and each of the three JSON files is under 6 MiB. These files are currently below GitHub’s 50 MiB per-file warning threshold; GitHub blocks individual repository files above 100 MiB. If any payload approaches 50 MiB, migrate the feed to another cross-origin static host before it reaches 100 MiB.

The source-code branch keeps the scripts and a small manifest. Each data update force-replaces the `data-feed` branch with a single orphan commit holding only the current manifest and four files, so normal Git history does not grow by 27 MiB every week. Do not put hand-maintained content on `data-feed`; it is an automation-owned branch. GitHub may retain unreachable older blobs until its own cleanup. GitHub Pages is an alternative host if file size grows: its published site limit is 1 GiB and its bandwidth limit is a soft 100 GiB/month. Pages would require changing the publisher and manifest URL, so the current raw branch is the simpler choice at today’s sizes.

On native, the app downloads and validates the payload before staging it in a versioned cache, validates the SQLite schema and dataset ID, then swaps the active cache pointer. On web it validates and stores JSON payloads in IndexedDB. A failed request, malformed JSON/SQLite, or checksum mismatch cannot replace the last good cache. If the cache is missing or invalid, the bundled snapshot remains the fallback. The UI shows active source, version, filing cutoff, and price date.

The app checks the manifest at launch and when brought back to the foreground after six hours. It does not perform background network work while closed. A free GitHub Actions workflow updates the public feed; once configured, new data reaches the app without a new binary.

### GitHub Actions setup (user steps still required)

No GitHub account, repository, secret, workflow run, release, or publication has been created from this workspace. To enable free automatic feed updates:

1. If needed, create a free GitHub account, then create a **public GitHub repository**. Public is appropriate because the underlying SEC filings and published snapshots are public.
2. Copy the contents of `whaletrack-ai/` into the repository root. The workflow files are under `whaletrack-ai/.github/workflows/`; GitHub requires them at `.github/workflows/` in the repository root. If the app stays nested in a monorepo, copy these workflows to that root and adjust their working directory to `whaletrack-ai/`.
3. In GitHub, open **Settings → Secrets and variables → Actions → New repository secret**. Name it `SEC_USER_AGENT` and use `WhaleTrack AI/1.0 (YOUR_REAL_MONITORED_EMAIL)`. The SEC collector requires a real monitored contact; do not use the old `example.com` placeholder.
4. Enable GitHub Actions and run **Refresh weekly SEC 13F snapshot** once with **Run workflow**. It collects data, publishes the current `data-feed` branch, and commits the small manifest to the source branch.
5. Verify that the workflow succeeds and that `https://raw.githubusercontent.com/<user>/<repo>/data-feed/data/manifest.json` and its four referenced payload URLs open.
6. In `src/config/dataSource.js`, replace only the `REMOTE_MANIFEST_URL` value with `https://raw.githubusercontent.com/<user>/<repo>/data-feed/data/manifest.json` (use the actual owner and repository).
7. Run the app and check the data-source line. It should change from **Bundled** to **Remote** or **Cached** after a successful first refresh.

The app code and scripts must be at the repository root for the supplied workflows to work as written. The feed URL always uses the dedicated `data-feed` branch; the source-code default branch can have any name. Workflow-generated payload URLs use the repository name supplied by GitHub Actions.

### Repeatable update commands

Run these from the repository root, the folder containing `scripts/`. For manual publishing, authenticate the GitHub CLI once with `gh auth login`; the Actions workflows get their temporary `GH_TOKEN` automatically.

Weekly SEC collection and full raw-branch update:

```sh
if git fetch origin data-feed; then
  git show FETCH_HEAD:data/whaletrack-prices.json > prices.json
fi
SEC_USER_AGENT="WhaleTrack AI/1.0 (YOUR_REAL_MONITORED_EMAIL)" python3 scripts/update_13f.py
python3 scripts/build_remote_snapshot.py --repository <owner>/<repo>
gh auth login
GITHUB_REPOSITORY=<owner>/<repo> GH_TOKEN="$(gh auth token)" bash scripts/publish_data_feed.sh
git add data/manifest.json && git commit -m "Refresh WhaleTrack data manifest" && git push
```

Daily completed close:

```sh
git fetch origin data-feed
git show FETCH_HEAD:data/whaletrack-prices.json > prices.json
git show FETCH_HEAD:data/whaletrack-data13f.json > data13f.json
mkdir -p data/feed-staging
git show FETCH_HEAD:data/whaletrack-data13f.json > data/feed-staging/whaletrack-data13f.json
git show FETCH_HEAD:data/whaletrack-funds.json > data/feed-staging/whaletrack-funds.json
git show FETCH_HEAD:data/whaletrack.db.gz > data/feed-staging/whaletrack.db.gz
python3 scripts/update_prices.py
python3 scripts/build_remote_snapshot.py --repository <owner>/<repo> --prices-only
GITHUB_REPOSITORY=<owner>/<repo> GH_TOKEN="$(gh auth token)" bash scripts/publish_data_feed.sh
git add data/manifest.json && git commit -m "Refresh WhaleTrack price manifest" && git push
```

`build_remote_snapshot.py` writes the compact manifest and ignored `data/feed-staging/` files. A full build creates the gzip native fallback in `assets/whaletrack.db.gz`; after verifying the compressed copy, it removes the temporary uncompressed database. `--prices-only` updates only the price file and manifest. The publisher requires a GitHub token with repository contents write permission; Actions supplies it automatically.

The workflows run the same commands: weekly SEC collection each Monday and weekday price collection at 22:30 UTC, after the U.S. close in both standard and daylight time. Both support manual dispatch, share one non-cancelling concurrency group, and request only `contents: write`. The SEC workflow needs the `SEC_USER_AGENT` repository secret. Actions does not run until the user copies the app into a repository, enables Actions, adds that secret, and starts the first workflow.

### Free-tier costs, timing, and source limits

- GitHub documents standard GitHub-hosted runner usage as free for public repositories. GitHub Free private repositories have included Actions compute and storage allowances that can change; current documentation lists 2,000 standard Linux minutes/month, 500 MB artifact storage, and 10 GB cache per repository. These workflows do not upload Actions artifacts or use Actions cache. Check [GitHub Actions billing](https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions) before choosing a private repository.
- The `data-feed` branch stores one live snapshot of about 37.8 MB. GitHub does not promise raw repository files as a CDN or publish a raw-download bandwidth allowance; availability and anti-abuse limits can change. A fresh native install may download about 37.8 MB, while the web app skips SQLite and downloads about 10.5 MB. If user traffic becomes large, move the feed to a static host with an explicit bandwidth policy before relying on GitHub raw at scale.
- The current compressed SQLite file is 27,313,360 bytes (26.05 MiB); each JSON file is under 6 MB. Native runtime also needs about 64.04 MiB for the uncompressed active SQLite database. The app retains one validated cache version and removes stale cache folders after activation.
- EDGAR 13F data is quarterly and normally arrives up to 45 days after quarter end. Weekly collection checks for late filers and amendments; it does not make 13F a live position feed. The collector derives candidate quarter ends from the run date, searches the newest completed periods for actual filings, and selects the newest period with filings plus its immediately preceding quarter. The Q3 2026 bundled snapshot is still compared with Q2 2026; a February 2027 run with Q4 filings selects Q4 2026 versus Q3 2026 without a code or app update.
- Prices use Yahoo Finance’s public chart endpoint. It is not a guaranteed service API; access, rate limits, completeness, and terms may change. See [Yahoo Terms of Service](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html). The app displays the actual date and uses cached or bundled data if the feed is unavailable.
- If GitHub, SEC, or Yahoo is unavailable, the scheduled workflow keeps the previous data-feed branch and the app uses the last good validated cache, then the bundled snapshot. The app retries on a later launch/resume. No system background refresh runs while it is closed.
- This architecture uses GitHub as a free public static data host; it has no paid server, private hosting account, or user-specific data service.

## Premium proposal and public pricing research

Research checked on 2026-12-30 from public pages only; no competitor product or design has been copied:

- [WhaleWisdom pricing](https://whalewisdom.com/pricing) displayed quarterly Standard at **$90/quarter** and Pro at **$150/quarter**. Its public page showed a limited free tier; exact account limits can change.
- [Fintel pricing](https://fintel.io/pricing) returned HTTP 403 during this check. No price or free/paid boundary is inferred from the inaccessible page.
- HedgeFollow’s public `/pricing` and `/premium` paths returned HTTP 404; its accessible homepage did not expose a price. No price is inferred.

**Proposed WhaleTrack structure (not active store pricing):**

- **Free:** ticker/company search, reported ownership percentage, latest/prior-quarter filer counts and trend, top 10 matched holders, and a short filing-number summary.
- **Premium:** complete matched holder list, full quarter-change details, expanded deterministic data-generated summary, and on-device watchlist filtering of the bundled change feed.
- **Proposed price:** **$7.99 monthly** or **$59.99 yearly**. The yearly proposal is about 37.4% below twelve monthly payments. This creates a lower-cost mobile entry point than the quarterly prices visible on WhaleWisdom while keeping the delayed, filtered nature of 13F research clear. Fintel and HedgeFollow prices were not verified, so no direct comparison is claimed.
- The “Smart Summary” is formula-based text derived from disclosed counts and changes when no remote summary endpoint is configured. It does not infer manager intent. A manifest may optionally provide `aiSummaryEndpoint` (or `summary.endpoint`): the app requests JSON with `summary` text and passes `dataVersion`, `period`, `previousPeriod`, and optional `ticker` query parameters. If the endpoint is absent or unavailable, the app shows the formula-based summary. The endpoint must be HTTPS and must not require client-side secrets; review its privacy, availability, and content before configuring it.

## In-app purchases: scaffold only, not enabled

The app includes a RevenueCat integration boundary using `react-native-purchases`, an entitlement check for `premium`, store-offering price display, purchase and restore handlers, and gated Premium views. No purchase can start in this build: there are no API keys, products, store accounts, or active RevenueCat offering. The paywall labels the proposed prices **not purchasable** and reports that no charge was made.

Before enabling a sandbox purchase or submitting:

1. Create the RevenueCat project and connect the Apple App Store and Google Play apps.
2. Create store products `whaletrack_premium_monthly` and `whaletrack_premium_annual`, the `premium` entitlement, and the `default` offering; verify localized store prices and renewal periods.
3. Add the public platform SDK keys through workspace environment configuration:
   - `EXPO_PUBLIC_REVENUECAT_IOS_API_KEY`
   - `EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY`
   - Optional development-only `EXPO_PUBLIC_REVENUECAT_TEST_API_KEY`
4. Configure the final owned iOS bundle identifier and Android application ID in RevenueCat and the stores.
5. Verify buy, cancel, restore, expiration, and entitlement refresh with Apple/Google sandbox accounts.

`react-native-purchases` needs a custom native development build. Expo Go is not compatible with this dependency. Do not use a paid cloud build as part of this preparation.

## Store description draft

> WhaleTrack AI helps you research quarterly institutional stock disclosures using SEC Form 13F filings. Search S&P 500 companies, compare the latest available reported quarter with its prior-quarter baseline, browse reporting managers, and review new, increased, reduced, and closed positions in a dated offline snapshot. The app also displays separately sourced closing prices. 13F reports are delayed and incomplete; this filtered subset is not total institutional ownership or current trading activity. WhaleTrack AI is an independent research tool, not investment advice, brokerage, or an affiliate of the U.S. Securities and Exchange Commission.

## Privacy policy draft

**Draft only — not a hosted or legally reviewed policy.** Before submission, name the legal publisher, add a monitored privacy contact, publish this policy at a stable HTTPS URL, and confirm it against the final binary and each store’s privacy disclosures.

### Data in this build

WhaleTrack AI does not create user accounts and does not include an analytics SDK or a hosted application account. The SEC holdings snapshot, ticker list, and price snapshot ship with the app. When the public feed URL is configured, the app requests the public manifest and snapshot files from GitHub on launch and foreground refresh, then stores a validated copy locally. Those requests may disclose ordinary network metadata such as the device IP address to GitHub; the app does not send search queries or the watchlist to GitHub. Search runs on-device. The optional Premium watchlist is stored locally. Removing watchlist entries or uninstalling the app removes the local preference data.

No RevenueCat key is configured in this build, so the app does not send purchase or account information to RevenueCat and cannot process a purchase. If subscriptions are enabled later, the app will send the minimum purchase/entitlement information required by Apple or Google and RevenueCat; the publisher must update this policy with the applicable providers, retention, contact, and user-rights details before release.

### Sources, purpose, and limitations

The offline holdings dataset is derived from public SEC EDGAR Form 13F submissions and SEC Company Facts. Closing prices come from Yahoo Finance’s public chart endpoint. The app uses these sources to display dated research information. 13F filings are delayed, may be amended, and omit positions outside this selected methodology. Price data may be incomplete or unavailable; users should consult original filings and other sources.

### Security, retention, and contact

The current build stores the optional watchlist locally and does not upload it. The publisher has not configured an account service, analytics, or a hosted database. A privacy contact, legal publisher identity, and hosted policy URL remain to be supplied before store submission. There is no account-deletion request flow because there are no app accounts; if accounts are added, provide an in-app account-deletion flow before release.

## Store review checklist

- [ ] Replace `com.example.whaletrackai` on both platforms with a unique identifier controlled by the publisher.
- [ ] Replace placeholder app icon assets with final 1024×1024 iOS and Android adaptive/monochrome artwork; prepare splash artwork if required by the final config.
- [ ] Capture current iOS and Android screenshots on real or supported test devices, including Home, Search, Stock Detail, Funds, Alerts, Profile, and the non-purchasable proposal paywall.
- [ ] Publish and test HTTPS Privacy Policy, Terms, and Support URLs; add the legal publisher name and monitored contact.
- [ ] Include a financial disclaimer in the store listing and app: informational research only, not investment advice, no guarantee of completeness, and no current trading inference.
- [ ] Attribute SEC EDGAR as the public filing source and state that the app is not affiliated with or endorsed by the SEC. Cite the Yahoo Finance price source and display each data date.
- [ ] Complete Apple’s age-rating questionnaire and Google Play content-rating questionnaire based on the final app. The current app has no user-generated content, chat, gambling, or brokerage transactions; stores assign the final rating.
- [ ] Select the appropriate Finance category and complete each store’s financial-services/declaration questions truthfully. Do not describe the app as a broker, advisor, portfolio manager, or live SEC data service.
- [ ] If app accounts are introduced later, implement and verify in-app account deletion and disclose retention/deletion behavior. There are no accounts in this version.
- [ ] Before subscriptions are activated, disclose the localized price, billing period, auto-renewal, cancellation route, and terms before purchase; verify restore purchases and sandbox behavior in both stores.
- [ ] Verify privacy/data-safety declarations against the final SDK list. Update the privacy policy if RevenueCat, analytics, authentication, or a hosted API is added.
- [ ] Confirm data-update source dates, app version, and offline snapshot limitations in review notes.

## Known dependency advisory

`npm audit --omit=dev` reported **3 moderate findings** in the `minimatch` dependency pulled by `@expo/fingerprint` from Expo SDK 58. The latest checked `@expo/fingerprint` release still declares `minimatch@^10.2.6`; npm’s forced remediation proposes downgrading Expo to SDK 52. No force downgrade or incompatible override was applied. Recheck this advisory after Expo publishes a compatible fix and before submitting.

## Remaining blockers before store submission

1. Publisher: provide the owned reverse-domain bundle/package identifiers, legal publisher name, monitored SEC contact email, and public support contact.
2. Brand: replace the placeholder icon and prepare final store screenshots/splash assets.
3. Legal: publish and review the Privacy Policy, Terms, and Support pages at stable HTTPS URLs.
4. Store access: create/verify Apple Developer and App Store Connect accounts, Google Play Console account, app records, signing assets, and sandbox testers.
5. Billing: create RevenueCat and store product/entitlement/offering configuration, set the three environment keys as applicable, and run sandbox purchase/restore tests. No price is live.
6. Native QA: use an approved development device/build environment or account-backed custom development build to test iOS and Android. This workspace currently has no iOS/Android native build toolchain, EAS account, or native simulator verification.
7. Data operations: create a public GitHub repository, move the app contents/workflows to its root, add the `SEC_USER_AGENT` secret, enable Actions, and run the weekly workflow once. Replace the single placeholder manifest URL in `src/config/dataSource.js`, then verify the source label changes to Remote or Cached. No GitHub account or repository has been created for the user.

No store submission, deployment, publishing, paid service, or payment activation was performed.
