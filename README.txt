CUSTOMER VISIT DASHBOARD – FUNCTIONAL JSON CACHE
=================================================

PROJECT FILES
- Code.gs          Backend, dynamic header mapping, incremental source sync, function/month JSON cache and segment APIs.
- Index.html       Dashboard UI, independent segment filters, Leaflet map, dual Chart.js trends and customer history panel.
- appsscript.json  Apps Script V8 manifest (Asia/Jakarta).

SOURCE CONFIGURATION
1. Open the Google Spreadsheet containing the visit data.
2. Open Extensions > Apps Script.
3. Replace Code.gs and the HTML file named Index with the supplied files.
4. Source is preconfigured to Spreadsheet ID `1VSygqiuAWKSPkjVQ5VLoLXbFZiETAllh8vNnJp3YTfU` and tab `Kunjungan`. Confirm the deployment account has at least Viewer access to the source spreadsheet.
5. The cache root is already configured to the Drive folder ID supplied for this project:
   1ph8rlTKZkkO9Kk7BCn0qvunVUTd4cRDt
   https://drive.google.com/drive/folders/1ph8rlTKZkkO9Kk7BCn0qvunVUTd4cRDt
6. The account that executes the Web App must have permission to create and update files in that Drive folder.
7. Save and authorize Sheets + Drive access.
8. Run diagnoseSource_() to validate the source sheet and header map.
9. Deploy as Web App. Recommended: Execute as the approved owner/service account and restrict access to authorized users.
10. Open the Web App and click Refresh once. This first refresh creates the function/month JSON cache in the configured Drive folder.

DRIVE JSON STRUCTURE
--------------------
All cache data is written inside the configured parent folder. The app creates these child folders automatically:

_SYSTEM/manifest.json
SOURCE_VISITS/YYYY/MM/records.json
CUSTOMER_MAP/YYYY/MM/map.json
MONTHLY_VISIT_TREND/YYYY/MM/trend.json
ACKNOWLEDGEMENT_SUMMARY/YYYY/MM/summary.json
CUSTOMER_STATUS_SUMMARY/YYYY/MM/summary.json
CUSTOMER_HISTORY/YYYY/MM/customer_<sha256>.json
VISIT_SUMMARY_CUSTOMERS/YYYY/MM/customers.json

UNDATED records are stored inside an UNDATED child folder under the corresponding function folder.

The manifest stores source identity, dynamic header mapping signature, source row checkpoint, monthly file IDs, filter options and customer-history file references. Customer history uses a per-customer hash filename so the customer code/name is not exposed in the Drive filename.

INCREMENTAL REFRESH
-------------------
The first Refresh reads the source table once and writes the normalized data and derived JSON for each month.

On subsequent Refresh clicks:
1. The script reads only the header scan area and source row counters.
2. It reads source rows appended after manifest.lastProcessedRow.
3. New rows are grouped by visit month.
4. Only the affected month is merged and rewritten, and only inside the relevant function/month folders.
5. The untouched month folders and their JSON files are not opened or rewritten.
6. Only customer-history shards for customers in the appended rows (and any replaced visit-ID owner) are refreshed; other customers and other months are not rewritten.
7. _SYSTEM/manifest.json is updated.

If no new source rows exist, no monthly JSON partition is rewritten.

For faster repeat requests, the last successful manifest is cached in Apps Script Script Cache for up to 5 minutes. Drive remains the source of truth; cache misses, invalid entries or oversized manifests fall back to Drive. The spreadsheet-menu action "Refresh data dashboard" runs the normal incremental sync. User-triggered dashboard refreshes also use a shared 30-second cooldown to prevent repeated source reads and cache rewrites.

IMPORTANT SOURCE-EDIT LIMITATION
-------------------------------
Incremental sync detects appended rows, but does not detect edits/deletions/insertion in the middle of the source table or historical visit-date changes. After making those corrections, open the source spreadsheet and choose:
Customer Visit Dashboard > Rebuild JSON cache penuh (koreksi historis)
Confirm the warning to perform a full source rebuild. This action is separate from the normal incremental refresh and may take longer.


ATOMIC JSON CACHE GENERATIONS
-----------------------------
Cache publication uses immutable generation files. Each sync writes new monthly shards, customer-history shards and snapshots without overwriting files referenced by the currently published manifest. The candidate manifest is written as a new immutable file, read back and verified, then published by updating the Script Properties pointer CV_MANIFEST_FILE_ID. The Script Cache is warmed only after that pointer update succeeds. A no-change refresh does not create a new manifest generation.

If a shard write, snapshot write, manifest verification or pointer update fails before publication, the previous manifest pointer and its referenced files remain intact. The incomplete candidate files are not used by dashboard readers. The original manifest.json is still supported as a one-time migration fallback when no pointer exists. The first sync that encounters a cache without atomicGenerationVersion=1 performs a one-time full rebuild to migrate every monthly shard and snapshot into the immutable generation format.

Old-generation and incomplete candidate files are intentionally retained for now; automatic deletion is disabled to protect rollback and readers that may still hold an older manifest. This means Drive storage can grow after repeated full rebuilds or incremental updates. A separate bounded garbage-collection process with a retention window must be implemented and tested before old generations are removed. Do not manually delete cache JSON files while the dashboard is active.

FUNCTION-SPECIFIC DASHBOARD READS
---------------------------------
- Customer Visit Map reads CUSTOMER_MAP partitions only. A selected month reads one month; ALL reads map month partitions to merge one marker per customer.
- Monthly Visit Trend reads only the 12 rolling MONTHLY_VISIT_TREND partitions.
- The combined Total Kunjungan matrix reads ACKNOWLEDGEMENT_SUMMARY monthly partitions. These aggregate files contain Unit Usaha × Pengakuan × Status Pelanggan counts. The legacy CUSTOMER_STATUS_SUMMARY partitions are still generated by the sync engine for compatibility, but are not separately displayed in the current UI.
- Clicking a map marker reads only that customer's CUSTOMER_HISTORY monthly files, using the customer reference stored in manifest.
- The dashboard does not reread the raw source sheet when a filter changes.

FILTER UI AND SEAMLESS UPDATE
-----------------------------
Filter controls show the field name and current choice inside the select box (for example "Bulan : ALL" or "Unit Usaha : Feedmill Balaraja"); the word "Filter" is omitted.
Each dashboard section has its own request and filter state:
- Map month changes call getMapSegmentData() and update only the map + map-scoped KPI cards.
- Monthly Visit Trend has two side-by-side charts: left is split by Customer Status, right by Pengakuan. Its only filters are Month and Unit Usaha.
- Monthly Visit Trend Month=ALL means the rolling 12 months through the current month. Selecting one month shows that month only. Unit filters both charts.
- The combined Total Kunjungan matrix has its own Month filter only; it has no Unit filter and always includes all units. Rows are grouped as Unit Usaha > Status Pelanggan; columns are Pengakuan.
- Summary matrix Month=ALL includes all available monthly partitions. Selecting a month limits the matrix to that month.
- Every non-zero count in the three acknowledgement columns (Mengakui, Tidak Bertemu, Tidak Mengakui) is clickable. It opens a customer popup filtered by month, unit row, customer-status row and acknowledgement column. The popup lists each customer once, customer code, matching visit count, latest matching visit date and a client-side name/code search.
- The count represents visits; the popup also reports unique customer count. If a customer has several visits matching the same matrix cell, the customer appears once with the visit count shown beside the name.
- The popup reads compact VISIT_SUMMARY_CUSTOMERS monthly lookup indexes, not every raw visit record. Existing monthly caches are migrated lazily: one missing month index is built and saved per server request, with progress shown in the popup.
- New or incrementally updated months generate their VISIT_SUMMARY_CUSTOMERS index as part of the normal monthly cache write. After an index exists, popup requests do not reread SOURCE_VISITS for that month.
- The first popup use on an older cache may prepare one index per month; this is a one-time migration and does not change CACHE_SCHEMA_VERSION or NORMALIZATION_VERSION.
- Map color mode and customer search are client-side redraws; they do not call the server.
- Filter changes update only the related segment; they do not reload the other sections.
- Request sequence numbers prevent an older, slower response from overwriting a newer filter selection.
- The full-page loading mask is used only on initial load and manual Refresh.

BUSINESS RULES
--------------
- Header row/column positions are detected dynamically within the first 30 rows.
- Required headers: Kode Pelanggan, Nama Pelanggan, Tanggal Kunjungan.
- One marker represents one unique Kode Pelanggan (or normalized customer name when no code exists).
- Map month filter changes map coverage only. Color mode selects marker grouping, not a category exclusion.
- FSDA is displayed as Feedmill Sidoarjo (blue); FBLJ is displayed as Feedmill Balaraja (green). Raw source and normalized visit JSON values remain unchanged.
- Acknowledgement colors: Mengakui #587529, Tidak Bertemu #F4BE38, Tidak Mengakui #6D0808. Customer-status colors: Active #587529, Bad Debt #6D0808. These colors are used consistently in map categories, charts and the matrix labels/headers.
- Monthly trend covers the current calendar month and previous 11 months.
- Monthly Visit Trend contains two simultaneous views: one split by customer status (Active / Bad Debt) and one split by acknowledgement (Mengakui / Tidak Bertemu / Tidak Mengakui).
- Monthly Visit Trend defaults to rolling 12 months; selecting a month narrows both charts to that month. Only Month and Unit Usaha filters are shown.
- Total Kunjungan is one cross-tab matrix: Unit Usaha groups contain customer-status rows; acknowledgement categories are the columns. It has an independent Month filter only and always includes all units.
- Non-zero numbers in acknowledgement columns open a popup listing unique customers represented by the visit count, including matching visit counts and latest matching visit dates.
- Customer history always shows all visits for that customer and is not restricted by dashboard segment filters.
- Explicit No. Hasil Kunjungan values are deduplicated within their month. Rows without visit IDs are identified by source row number.
- GPS values are parsed from Tag GPS first, then Alamat GPS. Tag GPS examples such as `-6.214914, 106.502303` are interpreted as latitude, longitude decimal degrees. Coordinates where both latitude and longitude are within 0.01 degrees of (0,0), including the supplied `-0.001203, -0.000156` example, are treated as likely placeholder GPS and excluded from map markers. Their visit records remain counted.
- Nilai Piutang is normalized to a numeric value in JSON whenever it is parseable, including Indonesian and international thousands/decimal separators. In the customer profile and visit history it is displayed with Indonesian thousands separators and two decimal places, e.g. `25.000.000,50`.

MAINTENANCE / DIAGNOSTICS
-------------------------
- diagnoseSource_(): checks source connection, detected header row/columns, current source row and checkpoint.
- diagnoseJsonCache_(): returns cache root URL, monthly manifest and function folder structure.
- Full rebuild is also available from the source spreadsheet menu and asks for confirmation before rescanning all source rows.

DATA RULES / LIMITATIONS
------------------------
- Incremental sync assumes source rows are appended at the bottom. Edits to old rows, deletions, inserting rows in the middle, or changing historical visit dates are not automatically detected. Run rebuildJsonCache_() after such corrections.
- Maintenance helpers ending in `_` are intentionally private from `google.script.run`; run them only from the Apps Script editor when needed.
- The first build into this configured Drive folder is a full extraction because it creates schema version 2 caches. This project currently uses normalization version 7; when the stored cache has an older normalization version, the next Refresh automatically performs a full rebuild in place so existing GPS and receivable values are normalized without creating duplicate JSON files.
- The all-history map needs one CUSTOMER_MAP JSON per month to merge the latest customer position. It does not open SOURCE_VISITS or the summary JSONs.
- Customer history reads only the JSON shards belonging to the selected customer.
- Folder/file permissions follow the Google account executing the Web App. Restrict Web App access because the data includes customer names, GPS coordinates and receivable values.
- Leaflet, MarkerCluster, Chart.js and OpenStreetMap tiles require internet access. Follow the tile provider usage policy for production use.


GOOGLE SHEETS MENU – DASHBOARD SHORTCUT (URL FIX)
-------------------------------------------------
The Customer Visit Dashboard > Buka Dashboard menu uses an explicit, verified
Web App URL configured in CV_CONFIG.DASHBOARD_URL. It does not resolve a URL
dynamically, avoiding an older or unrelated deployment URL.

Configured active dashboard URL:
https://script.google.com/a/macros/sreeyasewu.com/s/AKfycby9wwlXuXlPTzr_n0ZtN3cJgl3TzzL1XwtiYjMGhn_5d_NVHZtmdKUJOQCPyzPwuI_nBA/exec

After replacing Code.gs, save the bound Apps Script project and reload the
source spreadsheet. The custom menu opens a dialog with a link to the configured
dashboard. If the deployment URL changes in the future, update only
CV_CONFIG.DASHBOARD_URL and save/reload the spreadsheet.
