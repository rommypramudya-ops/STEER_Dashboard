# STEER Dashboard

Customer Visit Dashboard built with Google Apps Script, Google Sheets, Google Drive JSON cache, Leaflet and Chart.js.

## Project files

- `Code.gs` — Apps Script backend, dynamic header mapping, incremental monthly JSON sync, segment APIs and customer lookup.
- `CustomerGeocoder.gs` — isolated batch geocoder for the customer directory, with Maps geocoding, address-aware cache, retry and optional time trigger.
- `Index.html` — Dashboard UI, independent filters, customer map, dual monthly trends, visit matrix and customer-history popup.
- `appsscript.json` — Apps Script V8 manifest.
- `CHANGELOG.txt` — Feature and maintenance history.
- `README.txt` — Detailed operational setup, cache layout and business rules.
- `scripts/validate-project.js` — Local/CI syntax and structure validation.
- `.github/workflows/ci.yml` — Automatic source syntax, structure and regression validation on pushes and pull requests.
- `.github/workflows/deploy.yml` — Manual, confirmation-gated source push to Apps Script; it does not deploy a Web App version.

## Production configuration

The current source is configured for the company spreadsheet and the existing JSON cache folder. The dashboard's active Web App URL is configured in `CV_CONFIG.DASHBOARD_URL`.

**This repository is public.** Its source code, configured spreadsheet/cache identifiers, and deployment URL are visible to anyone. Those identifiers are not authentication credentials, and Google permissions still control access, but they disclose internal project metadata. Do not put customer records, JSON cache files, OAuth tokens, or `.clasprc.json` in this repository. Consider moving spreadsheet and cache-folder IDs into Apps Script Script Properties in a separate hardening change, after planning the one-time configuration migration.

## GitHub validation

The `CI` workflow runs on:
- Pull requests targeting `main`.
- Pushes to `main`.
- Manual workflow dispatch.

It checks JavaScript syntax, runs pure helper/runtime regression tests, validates Apps Script client-callable surface, cache and lock contracts, geocoder batch writes, dashboard API contracts and unique HTML element IDs. It does not access Google services or production data.

The workflows use Node.js 24 and pin GitHub Actions dependencies to verified commit SHAs. The source-push workflow also pins `@google/clasp` to version `3.4.1`.

Run the same check in a Node.js 24+ environment:

```bash
npm run validate
```

## Apps Script connection

This repository uses `@google/clasp` to synchronize source with the existing container-bound Apps Script project.

The following values belong in **GitHub Actions repository secrets**, not in Git:
- `CLASPRC_JSON` — full contents of the authenticated account's `~/.clasprc.json`.
- `CLASP_JSON` — JSON object containing the shared Apps Script project's Script ID, for example `{"scriptId":"YOUR_SCRIPT_ID"}`.

The Google account used for `clasp login` must have Editor access to the bound Apps Script project. Apps Script API access must be enabled for that account, and the account must authorize clasp. Treat `CLASPRC_JSON` as a password-equivalent credential.

### Recommended browser-only authentication setup

A GitHub Codespace can provide the cloud terminal without installing Node.js or clasp on a company laptop, if Codespaces is permitted for this repository/account.

In a Codespace terminal:
1. Install clasp: `npm install --global @google/clasp@3`.
2. Authenticate the approved Google account: `clasp login --no-localhost`.
3. Clone the shared project into a temporary directory using its Script ID to verify access. Do not clone over this repository before comparing the production source.
4. Store the credentials as GitHub repository secrets without printing them:
   - `gh secret set CLASPRC_JSON < ~/.clasprc.json`
   - `gh secret set CLASP_JSON < /path/to/cloned/project/.clasp.json`

Never paste the contents of `.clasprc.json` into an issue, pull request, commit, or chat.

## Customer directory geocoding

The spreadsheet menu **Customer Geocoder** operates on the `List All Customers Handled by Unit` sheet.

1. Run **Setup geocoder** once to ensure `LATITUDE` and `LONGITUDE` follow `PROVINSI`, and create the private geocoding cache sheet.
2. Use **Test address samples** to inspect the address + area + province query before calling Google Maps.
3. Run **Process next batch (20)** to geocode up to 20 eligible rows.
4. Use **Retry NOT_FOUND / ERROR** only when failed addresses have been corrected or should be retried.
5. Setup is manual-first and does not enable a trigger. Use **Start auto batch** only when scheduled processing is intended; it checks every 10 minutes and processes up to 20 addresses only from 00:00 to 06:00 WIB (Asia/Jakarta). Outside that window it exits without geocoding. Use **Stop auto batch** to disable the trigger.

Existing manually populated coordinates are preserved. Rows successfully geocoded by this module are reprocessed if their address, area, or province query changes. Successful and not-found lookups are cached in a dedicated `_CG_GEOCODE_CACHE` sheet. This feature uses the built-in Apps Script Maps service and may be subject to Google Maps geocoding quotas. It does not run during dashboard refresh.


## Customer coverage and profile history

- `TOTAL KUNJUNGAN` counts all valid visit records across all cached periods and is independent of the map month filter.
- `PELANGGAN DIKUNJUNGI` shows unique visited customers matched to the customer master, against the unique customer-code + unit count in `List All Customers Handled by Unit`.
- The map month filter changes map markers only; it does not change these two all-time coverage KPIs.
- Customer history records preserve the master address and the visit address. Differences in visit address, textual GPS address, or a non-coordinate GPS tag are flagged in `Customer Profile & Visit History`.
- Clicking a customer in the Total Kunjungan list opens a separate profile/history popup.

## Deployment policy

Apps Script source synchronization is **manual only**. The `Push STEER Dashboard source to Apps Script` workflow runs only through `workflow_dispatch`; the operator must set `confirm_push` to `true`. It validates the source and runs `clasp push --force`. It does **not** create or update a Web App deployment.

The deployment workflow:
1. Re-validates the source.
2. Installs clasp in the hosted GitHub runner.
3. Writes the two GitHub secrets to temporary files.
4. Pushes the repository's Apps Script files with `clasp push --force`.
5. Removes temporary credential files.

**Important:** `clasp push --force` replaces the remote Apps Script project files with the files selected by `.claspignore`. Review changes and run validation before triggering the push. Use the spreadsheet menu **Refresh data dashboard** for normal incremental synchronization. After editing or deleting historical rows, inserting rows in the middle, or changing historical visit dates, use **Rebuild JSON cache penuh (koreksi historis)** and confirm the warning; ordinary incremental sync does not detect those historical edits. After a source push, test with the Apps Script `/dev` URL. Only after successful testing should a maintainer manually create a new version of the existing Web App deployment in Apps Script. Do not assume a source push updates the production `/exec` deployment.

The deployment workflow is a technical scaffold. Do not run it until the Script ID is verified, both repository secrets are configured, and the account/company policy explicitly permits this access.

## Detailed documentation

See [README.txt](README.txt) and [CHANGELOG.txt](CHANGELOG.txt) for the detailed implementation notes, JSON partition structure, incremental refresh behavior, GPS rules, receivable formatting and dashboard interaction rules.


## Atomic JSON cache publication

Cache updates use immutable generation files. Monthly shards, customer-history files, the all-time map snapshot and the customer-directory snapshot are written as new files; files referenced by the active manifest are never overwritten in place. The new manifest is written separately, read back and verified, then made active by a single CV_MANIFEST_FILE_ID Script Properties pointer update. Script Cache is refreshed only after publication succeeds. A no-change refresh skips manifest creation entirely. The original manifest.json remains a migration fallback for existing installations. If the current cache does not yet carry atomicGenerationVersion=1, the next sync performs a one-time full rebuild so all active shards and snapshots are migrated into the immutable format.

If generation writing or manifest publication fails, the previous pointer and its referenced JSON files remain intact. Old-generation and incomplete candidate files are currently retained intentionally; automatic cleanup is disabled. Drive storage will therefore grow until a separately tested, bounded garbage-collection process with a safe retention window is introduced. Do not manually delete cache JSON files.

## GitHub Actions

This repository uses automated validation on changes to `main`.

- Apps Script source synchronization is controlled by the repository variable `GAS_SYNC_ENABLED`.
- When enabled, a successful validation on a push to `main` permits the workflow to run `clasp push --force`.
- Pull requests run validation only; they do not push source to Apps Script.
- Web App deployments remain a separate, manually controlled process. GitHub Actions does not run `clasp deploy`.
