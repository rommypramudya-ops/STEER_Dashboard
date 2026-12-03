# STEER Customer Visit Dashboard — Standalone

This is the independent web version of the STEER Customer Visit Dashboard. It is deployed as a static site through GitHub Pages and does not use Google Apps Script, Google Sheets, or Google Drive at runtime.

## Current architecture

```
Browser
  ├── index.html       Dashboard UI
  ├── mock-data.js     Deterministic fictional demo dataset
  └── steer-api.js     Standalone asynchronous data API
```

GitHub Pages hosts the frontend. The current data API reads a local in-memory demo dataset. Supabase/PostgreSQL is the planned persistent backend, but it is not connected yet.

## Demo dataset

- 1,000 fictional customer master records.
- 500 fictional visit records.
- 350 customers with at least one visit.
- 650 customers never visited.
- Four demo units: FBLJ, FSDA, COFA, and BREEDING.
- Twelve demo periods: January–December 2026, with 500 visits distributed evenly (41–42 visits per month).
- Customer addresses and coordinates are synthetic and must not be treated as real locations.

## Available dashboard behavior

- Customer map with marker clustering and search.
- Latest valid visit GPS takes precedence over customer-master coordinates; unvisited customers use customer-master coordinates.
- Map month filter and marker coloring by unit, acknowledgement, or customer status; filter controls remain on one horizontal row and omit the `: ALL` suffix.
- Customer visit KPIs and coverage, including SDA and BLJ unit breakdown plus all-unit total.
- Separate monthly trends for customer status and acknowledgement.
- Visit summary matrix with customer drill-down.
- Customer profile and visit history, including master/visit GPS comparison.
- All dashboard calls use the Promise-based `window.STEER_API` interface. There is no `google.script.run` bridge.

## Run locally

Any static web server can host the three runtime files. For example, with Python installed:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000`.

Do not open `index.html` directly from the file system; browser module/network behavior is more reliable over HTTP.

## Validation

The repository includes automated smoke tests for:

- JavaScript syntax and inline dashboard script syntax.
- Dataset cardinality and visited/unvisited customer counts.
- Latest-visit GPS precedence and master-coordinate fallback.
- Monthly map filtering and coverage KPIs.
- Both chart series, visit matrix totals, and summary drill-down filters.
- Visited and unvisited customer profiles.
- Absence of Google Apps Script runtime references.

Run:

```bash
npm run validate
```

GitHub Actions runs validation before deploying the site.

## Branch separation

- `main` remains the Google Apps Script baseline and is not modified by this standalone migration.
- `standalone-web` contains this independent static web application.

Do not merge `standalone-web` into `main` as part of normal deployment.

## Next stage: persistent backend

The next stage is to connect the frontend API to Supabase/PostgreSQL. Before real company data is used:

1. Create the Supabase project and apply the reviewed schema in `supabase/schema.sql`.
2. Add authentication and Row Level Security policies.
3. Keep the service-role key on a trusted server only; never put it in browser JavaScript.
4. Import anonymized test data and validate matching by customer code + unit.
5. Compare counts and behavior against the GAS baseline before any production cutover.

## Important limitations

This version is a read-only demonstration. Its synthetic records are generated in the browser and reset on page reload. It does not yet persist edits, authenticate users, synchronize company data, or connect to Supabase. GitHub Pages is static hosting, not a database or secure application server.
