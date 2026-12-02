# STEER Dashboard

Customer Visit Dashboard built with Google Apps Script, Google Sheets, Google Drive JSON cache, Leaflet and Chart.js.

## Project files

- `Code.gs` — Apps Script backend, dynamic header mapping, incremental monthly JSON sync, segment APIs and customer lookup.
- `Index.html` — Dashboard UI, independent filters, customer map, dual monthly trends, visit matrix and customer-history popup.
- `appsscript.json` — Apps Script V8 manifest.
- `CHANGELOG.txt` — Feature and maintenance history.
- `README.txt` — Detailed operational setup, cache layout and business rules.
- `scripts/validate-project.js` — Local/CI syntax and structure validation.
- `.github/workflows/ci.yml` — Automatic source validation on pushes and pull requests.
- `.github/workflows/deploy.yml` — Manual, confirmation-gated deployment to the existing Web App deployment.

## Production configuration

The current source is configured for the company spreadsheet and the existing JSON cache folder. The dashboard's active Web App URL is configured in `CV_CONFIG.DASHBOARD_URL`.

**Do not put customer records, JSON cache files, OAuth tokens, or `.clasprc.json` in this repository.** The repository is private, but source/data handling must still comply with company policy. Keep the JSON cache in the configured company Google Drive folder.

## GitHub validation

The `CI` workflow runs on:
- Pull requests targeting `main`.
- Pushes to `main`.
- Manual workflow dispatch.

It checks JavaScript syntax in `Code.gs` and inline scripts in `Index.html`, parses `appsscript.json`, checks key backend endpoints and validates unique HTML element IDs. It does not access Google services or production data.

Run the same check in a Node.js 22+ environment:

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

## Deployment policy

Production deployment is **manual only**. The workflow does not run on `push` or pull request. A maintainer must manually start `Deploy Apps Script` and set `confirm_production` to `true`.

The deployment workflow:
1. Re-validates the source.
2. Installs clasp in the hosted GitHub runner.
3. Writes the two GitHub secrets to temporary files.
4. Pushes the repository's Apps Script files.
5. Updates the existing Web App deployment ID so the current Web App URL remains unchanged.
6. Removes temporary credential files.

**Important:** `clasp push --force` replaces the remote Apps Script project files with the files selected by `.claspignore`. Review changes and run CI before triggering production deployment. Do not make uncommitted production edits directly in the Apps Script editor after GitHub becomes the source of truth.

The deployment workflow is a technical scaffold. Do not run it until the Script ID is verified, both repository secrets are configured, and the account/company policy explicitly permits this access.

## Detailed documentation

See [README.txt](README.txt) and [CHANGELOG.txt](CHANGELOG.txt) for the detailed implementation notes, JSON partition structure, incremental refresh behavior, GPS rules, receivable formatting and dashboard interaction rules.
