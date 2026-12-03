# STEER Dashboard — Standalone Web

This branch is the independent-web experiment for the Customer Visit Dashboard.

## Current state

The root `index.html` is a standalone browser page. It does **not** execute Google Apps Script. It currently uses a small local mock API so the existing dashboard UI can be tested independently from Google Sheets/Drive.

The mock data is deliberately fictional.

## Architecture target

```
Browser
  ↓
GitHub Pages
  ↓
Frontend JavaScript
  ↓
Supabase API
  ↓
PostgreSQL
```

GitHub remains the source-control and deployment layer.

## Branches

- `main` — existing Google Apps Script baseline.
- `standalone-web` — independent web application.

Do not merge this branch into `main` yet.

## Next migration steps

1. Enable GitHub Pages for this branch/workflow.
2. Create a Supabase free project.
3. Apply `supabase/schema.sql`.
4. Replace the mock API in `index.html` with a Supabase data layer.
5. Recreate dashboard queries and customer profile/history.
6. Add authentication and Row Level Security before real data.
7. Import anonymized test data.
8. Performance-test against the GAS version.
9. Only then consider real company data.

## Security rule

Never put a Supabase service-role key in frontend code. A browser application may use the public/anon key only with appropriate Row Level Security policies.
