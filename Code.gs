/**
 * CUSTOMER VISIT DASHBOARD
 * Backend Google Apps Script
 * Time zone: Asia/Jakarta
 *
 * SETUP: edit SOURCE_SPREADSHEET_ID and SOURCE_SHEET_NAME below.
 */

const CV_CONFIG = Object.freeze({
  SOURCE_SPREADSHEET_ID: '1VSygqiuAWKSPkjVQ5VLoLXbFZiETAllh8vNnJp3YTfU',
  SOURCE_SHEET_NAME: 'Kunjungan',
  CUSTOMER_DIRECTORY_SHEET_NAME: 'List All Customers Handled by Unit',
  HEADER_SCAN_ROWS: 30,
  MAX_HISTORY_ITEMS: 300,
  TIME_ZONE: 'Asia/Jakarta',
  APP_TITLE: 'Customer Visit Dashboard',
  // Verified active Web App deployment URL used by the Google Sheets menu.
  DASHBOARD_URL: 'https://script.google.com/a/macros/sreeyasewu.com/s/AKfycby9wwlXuXlPTzr_n0ZtN3cJgl3TzzL1XwtiYjMGhn_5d_NVHZtmdKUJOQCPyzPwuI_nBA/exec',
  CACHE_FOLDER_ID: '1ph8rlTKZkkO9Kk7BCn0qvunVUTd4cRDt', // Parent folder selected for all dashboard JSON data.
  CACHE_FOLDER_NAME: 'Customer Visit Dashboard - JSON Cache',
  CACHE_SCHEMA_VERSION: 2,
  // Increment when normalized values change; the next Refresh rebuilds existing shards in place.
  NORMALIZATION_VERSION: 7,
  // Reject coordinates within this many degrees of (0, 0), commonly a GPS placeholder.
  GPS_NULL_ISLAND_TOLERANCE_DEGREES: 0.01
});

/**
 * Adds a shortcut menu to the source spreadsheet whenever it is opened.
 * IMPORTANT: this project must be bound to the source spreadsheet.
 */
function onOpen(e) {
  SpreadsheetApp.getUi()
    .createMenu('Customer Visit Dashboard')
    .addItem('Buka Dashboard', 'openCustomerVisitDashboard')
    .addItem('Refresh data dashboard', 'refreshDashboardDataFromMenu')
    .addItem('Rebuild JSON cache penuh (koreksi historis)', 'CV_rebuildJsonCacheFromMenu')
    .addSeparator()
    .addItem('Refresh map snapshot sekarang', 'CV_refreshCustomerMapSnapshotFromMenu')
    .addItem('Aktifkan refresh map harian (06:10 WIB)', 'CV_enableDailyMapRefresh')
    .addItem('Hentikan refresh map harian', 'CV_disableDailyMapRefresh')
    .addToUi();

  // Separate customer geocoding tools; defined in CustomerGeocoder.gs.
  CG_addMenu_();
}

/** Rebuilds the custom menu after the script is installed in a bound spreadsheet. */
function onInstall(e) {
  onOpen(e);
}

/** Enable one daily master-coordinate snapshot refresh shortly after 06:00 Jakarta time. */
function CV_enableDailyMapRefresh() {
  const ui = SpreadsheetApp.getUi();
  CV_disableDailyMapRefresh_();
  ScriptApp.newTrigger('CV_refreshCustomerMapSnapshot')
    .timeBased()
    .atHour(6)
    .nearMinute(10)
    .everyDays(1)
    .inTimezone(CV_CONFIG.TIME_ZONE)
    .create();
  ui.alert('Refresh map harian aktif. Snapshot customer master akan diperiksa setiap hari sekitar pukul 06:10 WIB.');
}

/** Run the regular incremental sync from the spreadsheet menu. */
function refreshDashboardDataFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const result = syncSourceToJsonCacheAdmin_(false);
  ui.alert(
    'REFRESH DASHBOARD SELESAI\n\n' +
    'Mode: ' + result.mode + '\n' +
    'Baris diperiksa: ' + result.rowsScanned + '\n' +
    'Record valid dibaca: ' + result.validRecordsRead + '\n' +
    'Bulan diperbarui: ' + result.monthFilesUpdated + '\n' +
    'Cache record: ' + result.cacheRecordCount + '\n\n' +
    result.message
  );
}

/** Explicit full rebuild for historical edits, deletions, row insertions or moved visit dates. */
function CV_rebuildJsonCacheFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const choice = ui.alert(
    'REBUILD JSON CACHE PENUH',
    'Proses ini membaca ulang seluruh baris Kunjungan dan membangun ulang cache bulanan. Gunakan setelah mengubah/menghapus baris historis atau memindahkan tanggal kunjungan. Proses dapat memerlukan waktu lebih lama. Lanjutkan?',
    ui.ButtonSet.YES_NO
  );
  if (choice !== ui.Button.YES) return;

  const result = syncSourceToJsonCacheAdmin_(true);
  ui.alert(
    'FULL REBUILD SELESAI\n\n' +
    'Baris diperiksa: ' + result.rowsScanned + '\n' +
    'Record valid: ' + result.validRecordsRead + '\n' +
    'Bulan dibangun ulang: ' + result.monthFilesUpdated + '\n' +
    'Cache record: ' + result.cacheRecordCount + '\n' +
    'Selesai: ' + result.lastSyncedAt
  );
}

/** User-facing stop action. */
function CV_disableDailyMapRefresh() {
  const ui = SpreadsheetApp.getUi();
  CV_disableDailyMapRefresh_();
  ui.alert('Refresh map harian dihentikan.');
}

function CV_disableDailyMapRefresh_() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'CV_refreshCustomerMapSnapshot') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

/** Menu wrapper for an immediate refresh. */
function CV_refreshCustomerMapSnapshotFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const result = CV_refreshCustomerMapSnapshot_();
  ui.alert(
    'MAP SNAPSHOT SELESAI\n\n' +
    'Customer master: ' + result.totalCustomers + '\n' +
    'GPS valid: ' + result.customersWithGps + '\n' +
    'Tanpa GPS valid: ' + result.customersWithoutGps + '\n' +
    'Status: ' + (result.changed ? 'Snapshot diperbarui.' : 'Tidak ada perubahan.')
  );
}

/**
 * Refresh only the persisted customer-master snapshot. This deliberately avoids
 * rescanning/rebuilding historical visit JSON and leaves the next manual source
 * sync to refresh historical profile enrichment if the directory signature changed.
 */
function CV_refreshCustomerMapSnapshot(e) {
  const triggerUid = e && String(e.triggerUid || '');
  const isInstalledTrigger = triggerUid && ScriptApp.getProjectTriggers().some(function (trigger) {
    return trigger.getHandlerFunction() === 'CV_refreshCustomerMapSnapshot' &&
      String(trigger.getUniqueId()) === triggerUid;
  });
  if (!isInstalledTrigger) {
    throw new Error('Snapshot hanya dapat dijalankan oleh trigger terjadwal atau menu spreadsheet.');
  }
  return CV_refreshCustomerMapSnapshot_();
}

function CV_refreshCustomerMapSnapshot_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('Refresh lain sedang berjalan. Snapshot map belum diperbarui.');
  try {
    const ss = SpreadsheetApp.openById(CV_CONFIG.SOURCE_SPREADSHEET_ID);
    const directory = readCustomerDirectory_(ss);
    const manifest = requireCacheManifest_();
    const oldSignature = manifest.customerDirectorySnapshot
      ? manifest.customerDirectorySnapshot.signature
      : '';
    let changed = oldSignature !== directory.signature ||
      !manifest.customerDirectorySnapshot ||
      Number(manifest.customerDirectorySnapshot.entryCount || 0) !== directory.entries.length ||
      Number(manifest.customerDirectorySnapshot.totalMasterCustomers || 0) !== directory.totalMasterCustomers;
    if (changed) {
      manifest.customerDirectorySnapshot = writeCustomerDirectorySnapshot_(
        getCacheFolder_(),
        directory.entries,
        directory.signature,
        directory.totalMasterCustomers
      );
      saveCacheManifest_(getCacheFolder_(), manifest);
    }
    const validGps = directory.entries.filter(function (entry) { return !!entry.coordinates; }).length;
    return {
      changed: changed,
      totalCustomers: directory.totalMasterCustomers,
      customersWithGps: validGps,
      customersWithoutGps: directory.totalMasterCustomers - validGps,
      updatedAt: manifest.customerDirectorySnapshot ? manifest.customerDirectorySnapshot.updatedAt : ''
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Opens a small dialog containing the deployed Web App link.
 * Apps Script custom-menu handlers cannot navigate the user's browser tab directly;
 * the user opens the dashboard by clicking the link in this dialog.
 */
function openCustomerVisitDashboard() {
  const ui = SpreadsheetApp.getUi();
  const dashboardUrl = String(CV_CONFIG.DASHBOARD_URL || '').trim();

  if (dashboardUrl.indexOf('https://script.google.com/') !== 0) {
    ui.alert(
      'URL Dashboard belum dikonfigurasi',
      'Isi CV_CONFIG.DASHBOARD_URL dengan URL Web App dashboard yang aktif, lalu simpan project.',
      ui.ButtonSet.OK
    );
    return;
  }

  const safeUrl = String(dashboardUrl)
    .replace(/&/g, '&amp;')
    .replace(/\"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const html = HtmlService.createHtmlOutput(
    '<!DOCTYPE html><html><head><base target="_blank">' +
    '<style>' +
      'body{font-family:Arial,sans-serif;padding:18px;color:#17212b;text-align:center;}' +
      '.open{display:inline-block;background:#16834a;color:#fff;text-decoration:none;' +
      'padding:11px 20px;border-radius:7px;font-weight:600;margin:8px 0 12px;}' +
      '.hint{font-size:12px;color:#64748b;line-height:1.5;}' +
    '</style></head><body>' +
    '<div>Customer Visit Dashboard siap dibuka.</div>' +
    '<a class="open" href="' + safeUrl + '" target="_blank" rel="noopener">Buka Dashboard</a>' +
    '<div class="hint">Dashboard akan terbuka di tab browser baru.</div>' +
    '</body></html>'
  ).setWidth(360).setHeight(170);

  ui.showModalDialog(html, 'Customer Visit Dashboard');
}

const CV_FIELDS = Object.freeze({
  sequenceNo: ['No.', 'No', 'Nomor'],
  unit: ['Unit Usaha', 'Unit', 'Business Unit'],
  customerCode: ['Kode Pelanggan', 'Kode Customer', 'Customer Code', 'Kode Debitur'],
  customerName: ['Nama Pelanggan', 'Nama Customer', 'Customer Name'],
  visitId: ['No. Hasil Kunjungan', 'No Hasil Kunjungan', 'Nomor Hasil Kunjungan'],
  planId: ['No. Perencanaan Kunjungan', 'No Perencanaan Kunjungan', 'Nomor Perencanaan Kunjungan'],
  visitDate: ['Tanggal Kunjungan', 'Tgl Kunjungan', 'Visit Date'],
  receivable: ['Nilai Piutang', 'Outstanding', 'AR Balance'],
  customerStatus: ['Status Pelanggan', 'Status Customer', 'Customer Status'],
  acknowledgement: ['Pengakuan', 'Pengakuan Piutang', 'Acknowledgement'],
  reason: ['Alasan', 'Reason'],
  responsiblePosition: ['Posisi Penanggung Jawab', 'Posisi Penanggungjawab', 'PIC Position'],
  visitStatus: ['Status Kunjungan', 'Visit Status'],
  createdBy: ['Dibuat Oleh', 'Created By', 'Pembuat'],
  address: ['Alamat', 'Address'],
  gpsTag: ['Tag GPS', 'GPS Tag', 'Tag Lokasi'],
  gpsAddress: ['Alamat GPS', 'GPS Address', 'Lokasi GPS'],
  district: ['Kecamatan', 'District'],
  city: ['Kab/Kota', 'Kabupaten/Kota', 'Kabupaten', 'Kota', 'City'],
  province: ['Provinsi', 'Province'],
  postalCode: ['Kode Pos', 'Postal Code'],
  notes: ['Notes', 'Catatan', 'Keterangan']
});

const CV_REQUIRED_FIELDS = ['customerCode', 'customerName', 'visitDate'];

/** Web app entry point. */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle(CV_CONFIG.APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Read-only dashboard endpoint. Each dashboard segment owns an independent filter set.
 * All content is assembled from monthly JSON cache partitions, never from the source table.
 */
function getDashboardData_(filters) {
  const manifest = requireCacheManifest_();
  const f = normalizeSegmentFilters_(filters || {});
  const map = getMapSegmentData_(manifest, f.map);
  const chart = getMonthlyVisitTrendSegmentData_(manifest, f.chart);
  const visitSummary = getVisitMatrixSummarySegmentData_(manifest, f.visitSummary);

  return {
    meta: buildDashboardMeta_(manifest, map),
    filters: f,
    options: buildFilterOptionsFromManifest_(manifest),
    map: map,
    kpi: map,
    markers: map.markers,
    chart: chart,
    visitSummary: visitSummary
  };
}

/** Lightweight first-paint endpoint: manifest metadata and filter options only. */
function getDashboardBootstrap() {
  const manifest = requireCacheManifest_();
  return {
    meta: buildDashboardMeta_(manifest, { markers: [], customersWithoutGps: 0 }),
    filters: normalizeSegmentFilters_({}),
    options: buildFilterOptionsFromManifest_(manifest)
  };
}

/** Read only the CUSTOMER_MAP function partitions required by the map filter. */
function getMapSegmentData(filters) {
  const manifest = requireCacheManifest_();
  const f = normalizeSegmentFilters_({ map: filters || {} });
  return getMapSegmentData_(manifest, f.map);
}

/** Read only selected month(s), or the rolling 12 MONTHLY_VISIT_TREND partitions when ALL is selected. */
function getMonthlyVisitTrendSegmentData(filters) {
  const manifest = requireCacheManifest_();
  const f = normalizeSegmentFilters_({ chart: filters || {} });
  return getMonthlyVisitTrendSegmentData_(manifest, f.chart);
}

/** Read only ACKNOWLEDGEMENT_SUMMARY partitions required by this card. */
function getAcknowledgementSummarySegmentDataLegacy_(filters) {
  const manifest = requireCacheManifest_();
  const f = normalizeSegmentFilters_({ acknowledgementSummary: filters || {} });
  return getAcknowledgementSummarySegmentData_(manifest, f.acknowledgementSummary);
}

/** Read only CUSTOMER_STATUS_SUMMARY partitions required by this card. */
function getStatusSummarySegmentDataLegacy_(filters) {
  const manifest = requireCacheManifest_();
  const f = normalizeSegmentFilters_({ statusSummary: filters || {} });
  return getStatusSummarySegmentData_(manifest, f.statusSummary);
}

/** Read only the monthly aggregate partitions required by the combined visit matrix. */
function getVisitMatrixSummarySegmentData(filters) {
  const manifest = requireCacheManifest_();
  const f = normalizeSegmentFilters_({ visitSummary: filters || {} });
  return getVisitMatrixSummarySegmentData_(manifest, f.visitSummary);
}

/** Returns the customer names behind one clickable acknowledgement cell in Total Kunjungan. */
function getVisitSummaryCustomers(filters) {
  // This endpoint lazily writes monthly lookup-index pointers into the manifest.
  // Serialize it with sync/snapshot/geocoder jobs to prevent lost manifest updates.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('Proses cache lain sedang berjalan. Coba buka daftar pelanggan kembali.');
  }
  try {
    const manifest = requireCacheManifest_();
    const f = filters || {};
    const normalizedFilters = {
      month: cleanText_(f.month) || 'ALL',
      unit: cleanText_(f.unit) || '',
      customerStatus: cleanText_(f.customerStatus) || '',
      acknowledgement: cleanText_(f.acknowledgement) || ''
    };
    const monthKeys = selectedMonthKeys_(manifest, normalizedFilters.month);
  
    // Migrate/build one monthly customer lookup index per request. This keeps the
    // first popup request bounded and lets the UI show real month-by-month progress.
    for (let i = 0; i < monthKeys.length; i++) {
      const monthKey = monthKeys[i];
      const monthInfo = manifest.monthFiles[monthKey];
      monthInfo.files = monthInfo.files || {};
      if (monthInfo.files.summaryCustomers && monthInfo.files.summaryCustomers.fileId) continue;
  
      const sourceRecords = readSingleMonthCache_(monthInfo);
      const indexPayload = buildVisitSummaryCustomerIndex_(sourceRecords, monthKey);
      const indexFile = writeFunctionJson_(
        getCacheFolder_(),
        'VISIT_SUMMARY_CUSTOMERS',
        monthKey,
        'customers.json',
        indexPayload,
        ''
      );
      monthInfo.files.summaryCustomers = indexFile;
      manifest.monthFiles[monthKey] = monthInfo;
      saveCacheManifest_(getCacheFolder_(), manifest);
  
      return {
        ready: false,
        preparedMonth: monthKey,
        preparedCount: i + 1,
        totalMonths: monthKeys.length,
        remainingMonths: monthKeys.length - i - 1
      };
    }
  
    return getVisitSummaryCustomers_(manifest, normalizedFilters);
  } finally {
    lock.releaseLock();
  }
}

/** Called only by the Refresh button: sync appended rows, then reload the map, dual trend and combined visit summary. */
function refreshDashboardData(filters) {
  // A short global cooldown prevents repeated dashboard clicks or parallel
  // domain users from rescanning Sheets and rewriting the same JSON cache.
  const syncResult = syncSourceToJsonCacheAdmin_(false, 30000);
  const data = getDashboardBootstrap();
  data.filters = normalizeSegmentFilters_(filters || {});
  data.meta.sync = syncResult;
  return data;
}

/** Customer history opens only this customer's monthly JSON files. */
function getCustomerHistory_(customerCode) {
  const code = cleanText_(customerCode);
  if (!code) throw new Error('Kode pelanggan tidak boleh kosong.');

  const manifest = requireCacheManifest_();
  const lookupKey = code.indexOf('NAME:') === 0 ? code : code;
  const customerHash = customerHistoryHash_(lookupKey);
  const matches = [];

  Object.keys(manifest.monthFiles || {}).forEach(function (monthKey) {
    const monthInfo = manifest.monthFiles[monthKey];
    const historyInfo = monthInfo && monthInfo.historyFiles ? monthInfo.historyFiles[customerHash] : null;
    if (!historyInfo || !historyInfo.fileId) return;
    const payload = readJsonFileById_(historyInfo.fileId, 'customer_history_' + customerHash + '_' + monthKey + '_' + monthInfo.updatedAt);
    const records = Array.isArray(payload) ? payload : (payload.records || []);
    Array.prototype.push.apply(matches, records);
  });

  matches.sort(compareRecordsNewestFirst_);
  if (!matches.length) throw new Error('Data pelanggan tidak ditemukan: ' + code);

  const latest = matches[0];
  const latestValidGps = matches.find(function (r) { return !!r.visitCoordinates; }) || null;
  const allHistoryCount = matches.length;
  const history = matches.slice(0, CV_CONFIG.MAX_HISTORY_ITEMS).map(toHistoryItem_);
  const discrepancyCount = matches.filter(function (r) {
    return Array.isArray(r.locationDifferences) && r.locationDifferences.length > 0;
  }).length;
  return {
    customer: {
      customerCode: latest.customerCode,
      customerLookupKey: latest.customerCode || ('NAME:' + normalizeValue_(latest.customerName)),
      customerName: latest.customerName,
      unit: displayUnitName_(latest.unit),
      receivable: latest.receivable,
      customerStatus: latest.customerStatus,
      acknowledgement: latest.acknowledgement,
      address: latest.visitAddress || latest.gpsAddress || '',
      masterAddress: latest.masterAddress || '',
      masterCoordinates: latest.masterCoordinates || null,
      locationDifferences: latest.locationDifferences || [],
      discrepancyVisitCount: discrepancyCount,
      district: latest.district,
      city: latest.city,
      province: latest.province,
      postalCode: latest.postalCode,
      latestVisitDate: latest.visitDateText,
      totalVisits: allHistoryCount,
      latestGps: latestValidGps ? latestValidGps.visitCoordinates : null,
      latestGpsDate: latestValidGps ? latestValidGps.visitDateText : '',
      latestGpsSource: latestValidGps ? latestValidGps.locationSource : ''
    },
    history: history,
    historyCount: allHistoryCount,
    historyTruncated: allHistoryCount > history.length
  };
}

/**
 * Marker profile endpoint. A customer-master marker may represent a customer
 * with no visit history yet. In that case return the master profile and GPS
 * instead of treating the click as an error.
 */
function getCustomerProfileByMarker(customerLookupKey, unit) {
  const code = cleanText_(customerLookupKey);
  const unitName = displayUnitName_(unit);
  if (!code) throw new Error('Kode pelanggan tidak boleh kosong.');

  try {
    const profile = getCustomerHistory_(code);
    if (profile && profile.customer) {
      // Preserve the existing visit-history response for visited customers.
      return profile;
    }
  } catch (error) {
    // Only a genuinely unvisited customer should fall back to the master profile.
    // Drive/cache/permission failures must remain visible instead of silently
    // returning an incomplete profile without visit history.
    const message = String(error && error.message ? error.message : error);
    if (message.indexOf('Data pelanggan tidak ditemukan:') !== 0) throw error;
  }

  const manifest = requireCacheManifest_();
  const snapshot = readCustomerDirectorySnapshot_(manifest);
  const codeKey = normalizeValue_(code);
  const unitKey = normalizeValue_(unitName);
  const exactMatches = (snapshot.entries || []).filter(function (entry) {
    return normalizeValue_(entry.customerCode) === codeKey &&
      (!unitKey || normalizeValue_(displayUnitName_(entry.unit)) === unitKey);
  });
  const codeMatches = exactMatches.length ? exactMatches : (snapshot.entries || []).filter(function (entry) {
    return normalizeValue_(entry.customerCode) === codeKey;
  });
  const entry = codeMatches[0];
  if (!entry) throw new Error('Data customer master tidak ditemukan: ' + code);

  return {
    customer: {
      customerCode: entry.customerCode,
      customerLookupKey: entry.customerCode,
      customerName: entry.customerName || '',
      unit: displayUnitName_(entry.unit),
      receivable: '',
      customerStatus: 'Belum dikunjungi',
      acknowledgement: 'Belum dikunjungi',
      address: entry.address || '',
      masterAddress: entry.address || '',
      masterCoordinates: entry.coordinates || null,
      locationDifferences: [],
      discrepancyVisitCount: 0,
      district: '',
      city: entry.area || '',
      province: entry.province || '',
      postalCode: '',
      latestVisitDate: '',
      totalVisits: 0,
      latestGps: null,
      latestGpsDate: '',
      latestGpsSource: ''
    },
    history: [],
    historyCount: 0,
    historyTruncated: false,
    unvisited: true,
    profileSource: 'Customer Master'
  };
}

function requireCacheManifest_() {
  const manifest = readCacheManifest_();
  if (!manifest) {
    throw new Error('JSON_CACHE_NOT_INITIALIZED: Cache JSON belum tersedia. Klik Refresh untuk membuat cache pertama kali.');
  }
  return manifest;
}

function buildDashboardMeta_(manifest, mapData) {
  return {
    spreadsheetName: manifest.source.spreadsheetName,
    sheetName: manifest.source.sheetName,
    headerRow: manifest.header.row,
    totalSourceRows: manifest.totalRecords || 0,
    sourceLastRow: manifest.lastProcessedRow || 0,
    cachedMonthlyFiles: Object.keys(manifest.monthFiles || {}).length,
    validGpsMarkers: mapData.markers.length,
    customersWithoutGps: mapData.customersWithoutGps,
    lastSyncedAt: manifest.lastSyncedAt || '',
    cacheRootFolderId: CV_CONFIG.CACHE_FOLDER_ID,
    generatedAt: Utilities.formatDate(new Date(), CV_CONFIG.TIME_ZONE, 'dd MMM yyyy HH:mm:ss')
  };
}

/**
 * Returns unique customers with one or more visits that have no valid visit GPS.
 * Reads the compact monthly/all-time map index, never the raw visit history.
 */
function getInvalidGpsVisitCustomers(month) {
  const manifest = requireCacheManifest_();
  const monthKeys = selectedMonthKeys_(manifest, month || 'ALL');
  const useAllTimeSnapshot = String(month || 'ALL').toUpperCase() === 'ALL' &&
    manifest.allTimeMapSnapshot && manifest.allTimeMapSnapshot.fileId;
  const payloads = useAllTimeSnapshot
    ? [readAllTimeMapSnapshot_(manifest)]
    : readFunctionPayloads_(manifest, monthKeys, 'map');
  const merged = mergeMapShardPayloads_(payloads);
  const customers = (merged.customers || []).filter(function (customer) {
    return Number(customer.invalidGpsVisitCount || 0) > 0;
  }).map(function (customer) {
    return {
      customerCode: customer.customerCode || '',
      customerName: customer.customerName || '(Nama tidak tersedia)',
      customerLookupKey: customer.customerLookupKey || customer.customerCode || '',
      unit: displayUnitName_(customer.unit),
      invalidVisitCount: Number(customer.invalidGpsVisitCount || 0),
      latestInvalidVisitDate: customer.latestInvalidGpsVisitDate || ''
    };
  }).sort(function (a, b) {
    return b.invalidVisitCount - a.invalidVisitCount ||
      a.customerName.localeCompare(b.customerName, 'id', { sensitivity: 'base' });
  });
  return {
    totalInvalidGpsVisits: Number(merged.invalidGpsVisitCount || 0),
    uniqueCustomers: customers.length,
    customers: customers
  };
}

function getMapSegmentData_(manifest, mapFilter) {
  const monthKeys = selectedMonthKeys_(manifest, mapFilter.month);
  const useAllTimeSnapshot = String(mapFilter.month || 'ALL').toUpperCase() === 'ALL' &&
    manifest.allTimeMapSnapshot && manifest.allTimeMapSnapshot.fileId;
  const payloads = useAllTimeSnapshot
    ? [readAllTimeMapSnapshot_(manifest)]
    : readFunctionPayloads_(manifest, monthKeys, 'map');
  const merged = mergeMapShardPayloads_(payloads);
  const snapshot = readCustomerDirectorySnapshot_(manifest);
  const visitByCustomer = {};
  const visitByCode = {};
  (merged.customers || []).forEach(function (customer) {
    const codeKey = normalizeValue_(customer.customerCode);
    const unitKey = normalizeValue_(displayUnitName_(customer.unit));
    if (!codeKey) return;
    const visit = {
      customerCode: customer.customerCode,
      customerName: customer.customerName,
      unit: customer.unit,
      acknowledgement: customer.acknowledgement,
      customerStatus: customer.customerStatus,
      visitStatus: customer.visitStatus,
      receivable: customer.receivable,
      address: customer.address,
      district: customer.district,
      city: customer.city,
      province: customer.province,
      latestVisitDate: customer.latestVisitDate,
      visitCount: Number(customer.visitCount || 0),
      coordinates: customer.coordinates || null,
      coordinateDate: customer.coordinateDate || '',
      coordinateSource: customer.coordinateSource || ''
    };
    visitByCustomer[codeKey + '\u001f' + unitKey] = visit;
    if (!visitByCode[codeKey]) visitByCode[codeKey] = [];
    visitByCode[codeKey].push(visit);
  });

  const masterMarkers = [];
  let customersWithGps = 0;
  let customersWithoutGps = 0;
  const masterByKey = {};
  (snapshot.entries || []).forEach(function (entry) {
    const key = normalizeValue_(entry.customerCode) + '\u001f' + normalizeValue_(displayUnitName_(entry.unit));
    const existing = masterByKey[key];
    if (!existing || (!existing.coordinates && entry.coordinates)) masterByKey[key] = entry;
  });
  const masterCodes = {};
  Object.keys(masterByKey).forEach(function (masterKey) {
    const entry = masterByKey[masterKey];
    masterCodes[normalizeValue_(entry.customerCode)] = true;
  });
  Object.keys(masterByKey).forEach(function (masterKey) {
    const entry = masterByKey[masterKey];
    const codeKey = normalizeValue_(entry.customerCode);
    const unitKey = normalizeValue_(displayUnitName_(entry.unit));
    const visit = visitByCustomer[codeKey + '\u001f' + unitKey] ||
      ((visitByCode[codeKey] && visitByCode[codeKey].length === 1) ? visitByCode[codeKey][0] : null);

    // Visit GPS is authoritative for a visited customer. Customer-master GPS is
    // only a fallback, so existing Tag GPS values are never hidden by empty
    // LATITUDE/LONGITUDE columns in the master directory.
    const coordinates = (visit && visit.coordinates) || entry.coordinates;
    if (!coordinates || !isFinite(Number(coordinates.lat)) || !isFinite(Number(coordinates.lng))) {
      customersWithoutGps++;
      return;
    }
    customersWithGps++;
    masterMarkers.push({
      customerCode: entry.customerCode,
      customerLookupKey: entry.customerCode,
      customerName: entry.customerName || (visit && visit.customerName) || '',
      unit: displayUnitName_(entry.unit),
      acknowledgement: visit ? (visit.acknowledgement || 'Tidak diisi') : 'Belum dikunjungi',
      customerStatus: visit ? (visit.customerStatus || 'Tidak diisi') : 'Tidak diketahui',
      visitStatus: visit ? visit.visitStatus : 'Belum dikunjungi',
      receivable: visit ? visit.receivable : null,
      address: entry.address || (visit && visit.address) || '',
      district: visit ? visit.district : '',
      city: entry.area || (visit && visit.city) || '',
      province: entry.province || (visit && visit.province) || '',
      latestVisitDate: visit ? visit.latestVisitDate : '',
      visitCount: visit ? Number(visit.visitCount || 0) : 0,
      lat: Number(coordinates.lat),
      lng: Number(coordinates.lng),
      coordinateDate: visit ? visit.coordinateDate : '',
      coordinateSource: visit && visit.coordinates ? (visit.coordinateSource || 'Visit GPS') : 'Customer Master Geocoding',
      isVisitedInFilter: !!visit
    });
  });

  // Preserve GPS-tagged visits whose customer code/unit has no customer-master
  // match. These are still real visit locations and should remain visible.
  (merged.customers || []).forEach(function (customer) {
    const codeKey = normalizeValue_(customer.customerCode);
    const unitKey = normalizeValue_(displayUnitName_(customer.unit));
    const exactKey = codeKey + '\u001f' + unitKey;
    const hasMasterMatch = !!masterByKey[exactKey] ||
      ((visitByCode[codeKey] && visitByCode[codeKey].length === 1) && !!masterCodes[codeKey]);
    const coordinates = customer.coordinates;
    if (hasMasterMatch || !coordinates ||
        !isFinite(Number(coordinates.lat)) || !isFinite(Number(coordinates.lng))) return;
    masterMarkers.push({
      customerCode: customer.customerCode,
      customerLookupKey: customer.customerLookupKey || customer.customerCode,
      customerName: customer.customerName || '',
      unit: displayUnitName_(customer.unit),
      acknowledgement: customer.acknowledgement || 'Tidak diisi',
      customerStatus: customer.customerStatus || 'Tidak diisi',
      visitStatus: customer.visitStatus || '',
      receivable: customer.receivable,
      address: customer.address || '',
      district: customer.district || '',
      city: customer.city || '',
      province: customer.province || '',
      latestVisitDate: customer.latestVisitDate || '',
      visitCount: Number(customer.visitCount || 0),
      lat: Number(coordinates.lat),
      lng: Number(coordinates.lng),
      coordinateDate: customer.coordinateDate || '',
      coordinateSource: customer.coordinateSource || 'Tag GPS',
      isVisitedInFilter: true
    });
  });

  const coverage = getCustomerCoverageSummary_(manifest);
  coverage.customersWithGps = Number(merged.validGpsVisitCount || 0);
  coverage.customersWithoutGps = Number(merged.invalidGpsVisitCount || 0);
  return {
    markers: masterMarkers,
    totalVisits: merged.totalVisits,
    uniqueCustomers: merged.uniqueCustomers,
    customersWithGps: Number(merged.validGpsVisitCount || 0),
    customersWithoutGps: Number(merged.invalidGpsVisitCount || 0),
    coverage: coverage
  };
}

/**
 * Coverage changes only when the source cache or customer directory changes.
 * Cache the small summary to avoid re-reading every monthly map shard and the
 * entire customer master sheet on every dashboard request.
 */
/** Write the current customer master rows once per directory signature. */
function writeCustomerDirectorySnapshot_(rootFolder, entries, signature, totalMasterCustomers, generationId) {
  const folder = getSystemFolder_(rootFolder);
  const payload = {
    schemaVersion: 1,
    signature: signature,
    totalMasterCustomers: Number(totalMasterCustomers || 0),
    generatedAt: new Date().toISOString(),
    entries: entries || []
  };
  const content = JSON.stringify(payload);
  const fileName = 'customer_directory__' + String(generationId || Utilities.getUuid()).replace(/[^a-zA-Z0-9_-]/g, '') + '.json';
  const file = folder.createFile(fileName, content, MimeType.PLAIN_TEXT);
  return {
    fileId: file.getId(),
    signature: signature,
    totalMasterCustomers: payload.totalMasterCustomers,
    entryCount: payload.entries.length,
    updatedAt: payload.generatedAt
  };
}

/** Read the persisted customer master snapshot; never scan the live sheet here. */
function readCustomerDirectorySnapshot_(manifest) {
  const info = manifest.customerDirectorySnapshot;
  if (!info || !info.fileId) {
    throw new Error('CUSTOMER_DIRECTORY_SNAPSHOT_MISSING: Jalankan Refresh untuk membangun snapshot customer master.');
  }
  const payload = readJsonFileById_(info.fileId, 'customer_directory_' + info.signature);
  if (!payload || payload.signature !== info.signature || !Array.isArray(payload.entries)) {
    throw new Error('CUSTOMER_DIRECTORY_SNAPSHOT_INVALID: Snapshot customer master tidak valid. Jalankan Refresh.');
  }
  return payload;
}

function getCustomerCoverageSummary_(manifest) {
  const cache = CacheService.getScriptCache();
  const versionParts = [
    manifest.lastSyncedAt || '',
    manifest.customerDirectorySignature || '',
    (manifest.customerDirectorySnapshot && manifest.customerDirectorySnapshot.signature) || '',
    String(manifest.totalRecords || 0),
    String(Object.keys(manifest.monthFiles || {}).length)
  ];
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    versionParts.join('|'),
    Utilities.Charset.UTF_8
  ).map(function (b) {
    const value = b < 0 ? b + 256 : b;
    return ('0' + value.toString(16)).slice(-2);
  }).join('');
  const cacheKey = 'cv_coverage_v3_' + digest.substring(0, 40);
  const cached = cache.get(cacheKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (ignore) {}
  }

  const monthKeys = Object.keys(manifest.monthFiles || {}).sort();
  const payloads = manifest.allTimeMapSnapshot && manifest.allTimeMapSnapshot.fileId
    ? [readAllTimeMapSnapshot_(manifest)]
    : readFunctionPayloads_(manifest, monthKeys, 'map');
  const mergedCustomers = mergeMapShardPayloads_(payloads).customers || [];
  const directorySnapshot = readCustomerDirectorySnapshot_(manifest);
  const entries = directorySnapshot.entries || [];
  const directoryByCodeAndUnit = {};
  const byCode = {};
  entries.forEach(function (entry) {
    const codeKey = normalizeValue_(entry.customerCode);
    const unitKey = normalizeValue_(displayUnitName_(entry.unit));
    const key = codeKey + '\u001f' + unitKey;
    if (unitKey) directoryByCodeAndUnit[key] = entry;
    if (!byCode[codeKey]) byCode[codeKey] = [];
    byCode[codeKey].push(entry);
  });
  Object.keys(byCode).forEach(function (codeKey) {
    if (byCode[codeKey].length === 1) directoryByCodeAndUnit[codeKey + '\u001f'] = byCode[codeKey][0];
  });

  const visitByCustomer = {};
  const visitByCode = {};
  mergedCustomers.forEach(function (customer) {
    const codeKey = normalizeValue_(customer.customerCode);
    const unitKey = normalizeValue_(displayUnitName_(customer.unit));
    if (!codeKey) return;
    visitByCustomer[codeKey + '\u001f' + unitKey] = customer;
    if (!visitByCode[codeKey]) visitByCode[codeKey] = [];
    visitByCode[codeKey].push(customer);
  });

  const visited = {};
  const unmatchedVisited = {};
  const breakdown = {
    'Active': { visited: 0, total: 0 },
    'Bad Debt': { visited: 0, total: 0 },
    'Other': { visited: 0, total: 0 }
  };
  const unitBreakdown = {};
  const countedMaster = {};
  entries.forEach(function (entry) {
    const codeKey = normalizeValue_(entry.customerCode);
    const unitKey = normalizeValue_(displayUnitName_(entry.unit));
    const masterKey = codeKey + '\u001f' + unitKey;
    if (!codeKey || countedMaster[masterKey]) return;
    countedMaster[masterKey] = true;

    const visit = visitByCustomer[masterKey] ||
      ((visitByCode[codeKey] && visitByCode[codeKey].length === 1) ? visitByCode[codeKey][0] : null);
    const status = canonicalCustomerStatusLabel_(
      visit && visit.customerStatus ? visit.customerStatus : (entry.status || 'Active')
    );
    const statusKey = status === 'Active' ? 'Active' : (status === 'Bad Debt' ? 'Bad Debt' : 'Other');
    const unitName = displayUnitName_(entry.unit);
    if (!unitBreakdown[unitName]) {
      unitBreakdown[unitName] = {
        unit: unitName,
        visited: 0,
        total: 0,
        statusBreakdown: {
          'Active': { visited: 0, total: 0 },
          'Bad Debt': { visited: 0, total: 0 },
          'Other': { visited: 0, total: 0 }
        }
      };
    }
    breakdown[statusKey].total++;
    unitBreakdown[unitName].total++;
    unitBreakdown[unitName].statusBreakdown[statusKey].total++;

    if (visit) {
      const visitedKey = codeKey + '\u001f' + (unitKey || normalizeValue_(displayUnitName_(entry.unit)));
      visited[visitedKey] = true;
      breakdown[statusKey].visited++;
      unitBreakdown[unitName].visited++;
      unitBreakdown[unitName].statusBreakdown[statusKey].visited++;
    }
  });

  // Preserve unmatched visit counts for diagnostics, but exclude them from
  // customer-master coverage because they cannot be reconciled to a master row.
  mergedCustomers.forEach(function (customer) {
    const codeKey = normalizeValue_(customer.customerCode);
    const unitKey = normalizeValue_(displayUnitName_(customer.unit));
    const exactKey = codeKey + '\u001f' + unitKey;
    const fallbackKey = codeKey + '\u001f';
    if (codeKey && !directoryByCodeAndUnit[exactKey] && !directoryByCodeAndUnit[fallbackKey]) {
      unmatchedVisited[exactKey] = true;
    }
  });

  const visitedCustomers = Object.keys(visited).length;
  const totalCustomers = Number(directorySnapshot.totalMasterCustomers || 0);
  const totalBreakdown = {
    visited: visitedCustomers,
    total: totalCustomers,
    coveragePercent: totalCustomers ? Math.round((visitedCustomers / totalCustomers) * 10000) / 100 : 0
  };
  ['Active', 'Bad Debt', 'Other'].forEach(function (key) {
    const item = breakdown[key];
    item.remaining = Math.max(0, item.total - item.visited);
    item.coveragePercent = item.total ? Math.round((item.visited / item.total) * 10000) / 100 : 0;
  });
  Object.keys(unitBreakdown).forEach(function (unitName) {
    const unit = unitBreakdown[unitName];
    unit.remaining = Math.max(0, unit.total - unit.visited);
    unit.coveragePercent = unit.total ? Math.round((unit.visited / unit.total) * 10000) / 100 : 0;
    ['Active', 'Bad Debt', 'Other'].forEach(function (key) {
      const item = unit.statusBreakdown[key];
      item.remaining = Math.max(0, item.total - item.visited);
      item.coveragePercent = item.total ? Math.round((item.visited / item.total) * 10000) / 100 : 0;
    });
  });

  const summary = {
    totalVisits: Number(manifest.totalRecords || 0),
    visitedCustomers: visitedCustomers,
    totalCustomers: totalCustomers,
    customersWithGps: entries.filter(function (entry) { return !!entry.coordinates; }).length,
    customersWithoutGps: entries.filter(function (entry) { return !entry.coordinates; }).length,
    remainingCustomers: Math.max(0, totalCustomers - visitedCustomers),
    unmatchedVisitedCustomers: Object.keys(unmatchedVisited).length,
    coveragePercent: totalBreakdown.coveragePercent,
    statusBreakdown: breakdown,
    unitBreakdown: unitBreakdown
  };
  try { cache.put(cacheKey, JSON.stringify(summary), 900); } catch (ignore) {}
  return summary;
}
function getMonthlyVisitTrendSegmentData_(manifest, chartFilter) {
  const monthKeys = (!chartFilter.month || chartFilter.month === 'ALL')
    ? getRollingMonthKeys_()
    : selectedMonthKeys_(manifest, chartFilter.month);
  const payloads = readFunctionPayloads_(manifest, monthKeys, 'trend');
  const rows = [];
  payloads.forEach(function (payload) {
    if (payload && Array.isArray(payload.groups)) {
      payload.groups.forEach(function (group) {
        rows.push({
          monthKey: payload.monthKey,
          unit: group.unit,
          acknowledgement: group.acknowledgement,
          customerStatus: group.customerStatus,
          count: Number(group.count || 0)
        });
      });
    }
  });
  return buildDualRollingTrendFromAggregateRows_(rows, chartFilter, monthKeys);
}

function getVisitMatrixSummarySegmentData_(manifest, summaryFilter) {
  const monthKeys = selectedMonthKeys_(manifest, summaryFilter.month);
  const payloads = readFunctionPayloads_(manifest, monthKeys, 'acknowledgementSummary');
  const rows = flattenAggregatePayloads_(payloads);
  return buildVisitMatrixSummaryFromAggregateRows_(rows, summaryFilter);
}

function getAcknowledgementSummarySegmentData_(manifest, summaryFilter) {
  const monthKeys = selectedMonthKeys_(manifest, summaryFilter.month);
  const payloads = readFunctionPayloads_(manifest, monthKeys, 'acknowledgementSummary');
  const rows = flattenAggregatePayloads_(payloads);
  return buildCategorySummaryFromAggregateRows_(rows, 'acknowledgement', {
    unit: summaryFilter.unit,
    customerStatus: summaryFilter.customerStatus
  });
}

function getStatusSummarySegmentData_(manifest, summaryFilter) {
  const monthKeys = selectedMonthKeys_(manifest, summaryFilter.month);
  const payloads = readFunctionPayloads_(manifest, monthKeys, 'statusSummary');
  const rows = flattenAggregatePayloads_(payloads);
  return buildCategorySummaryFromAggregateRows_(rows, 'customerStatus', {
    unit: summaryFilter.unit,
    acknowledgement: summaryFilter.acknowledgement
  });
}

function selectedMonthKeys_(manifest, monthFilter) {
  const result = [];
  if (!monthFilter || monthFilter === 'ALL') return Object.keys(manifest.monthFiles || {}).sort();
  if (manifest.monthFiles && manifest.monthFiles[monthFilter]) result.push(monthFilter);
  return result;
}

function flattenAggregatePayloads_(payloads) {
  const rows = [];
  payloads.forEach(function (payload) {
    if (payload && Array.isArray(payload.groups)) {
      payload.groups.forEach(function (group) {
        rows.push({
          monthKey: payload.monthKey,
          unit: group.unit,
          acknowledgement: group.acknowledgement,
          customerStatus: group.customerStatus,
          count: Number(group.count || 0)
        });
      });
    }
  });
  return rows;
}

function buildRollingChartFromAggregateRows_(rows, filters) {
  const monthKeys = getRollingMonthKeys_();
  const monthLabels = monthKeys.map(monthLabel_);
  const active = [];
  if (filters.unit !== 'ALL') active.push('unit');
  if (filters.acknowledgement !== 'ALL') active.push('acknowledgement');
  if (filters.customerStatus !== 'ALL') active.push('customerStatus');
  const dimensions = active.length === 0
    ? ['unit']
    : ['unit', 'acknowledgement', 'customerStatus'].filter(function (field) { return active.indexOf(field) === -1; });
  const breakdownLabels = { unit: 'Unit Usaha', acknowledgement: 'Pengakuan', customerStatus: 'Status Pelanggan' };
  const breakdownLabel = dimensions.length
    ? dimensions.map(function (field) { return breakdownLabels[field]; }).join(' × ')
    : 'Total Kunjungan';
  const scopeParts = [];
  if (filters.unit !== 'ALL') scopeParts.push('Unit: ' + displayUnitName_(filters.unit));
  if (filters.acknowledgement !== 'ALL') scopeParts.push('Pengakuan: ' + filters.acknowledgement);
  if (filters.customerStatus !== 'ALL') scopeParts.push('Status: ' + filters.customerStatus);
  const dataByGroup = {};
  const monthIndex = {};
  monthKeys.forEach(function (key, index) { monthIndex[key] = index; });

  rows.forEach(function (row) {
    const index = monthIndex[row.monthKey];
    if (index === undefined) return;
    if (filters.unit !== 'ALL' && !unitsMatch_(row.unit, filters.unit)) return;
    if (filters.acknowledgement !== 'ALL' && normalizeValue_(row.acknowledgement) !== normalizeValue_(filters.acknowledgement)) return;
    if (filters.customerStatus !== 'ALL' && normalizeValue_(row.customerStatus) !== normalizeValue_(filters.customerStatus)) return;
    const label = dimensions.length
      ? dimensions.map(function (field) {
          return field === 'unit' ? displayUnitName_(row.unit) : (row[field] || 'Tidak diisi');
        }).join(' · ')
      : 'Total';
    if (!dataByGroup[label]) dataByGroup[label] = monthKeys.map(function () { return 0; });
    dataByGroup[label][index] += Number(row.count || 0);
  });

  return {
    labels: monthLabels,
    monthKeys: monthKeys,
    datasets: Object.keys(dataByGroup).sort().map(function (label) { return { label: label, data: dataByGroup[label] }; }),
    breakdownLabel: breakdownLabel,
    scopeLabel: scopeParts.length ? scopeParts.join(' · ') : 'Semua unit dan kategori',
    activeFilters: active
  };
}

function buildDualRollingTrendFromAggregateRows_(rows, filters, monthKeys) {
  const keys = monthKeys || getRollingMonthKeys_();
  const monthLabels = keys.map(monthLabel_);
  const monthIndex = {};
  keys.forEach(function (key, index) { monthIndex[key] = index; });
  const statusSeries = {};
  const acknowledgementSeries = {};

  rows.forEach(function (row) {
    const index = monthIndex[row.monthKey];
    if (index === undefined) return;
    if (filters.unit !== 'ALL' && !unitsMatch_(row.unit, filters.unit)) return;
    const status = canonicalCustomerStatusLabel_(row.customerStatus);
    const acknowledgement = canonicalAcknowledgementLabel_(row.acknowledgement);
    if (!statusSeries[status]) statusSeries[status] = keys.map(function () { return 0; });
    if (!acknowledgementSeries[acknowledgement]) acknowledgementSeries[acknowledgement] = keys.map(function () { return 0; });
    const count = Number(row.count || 0);
    statusSeries[status][index] += count;
    acknowledgementSeries[acknowledgement][index] += count;
  });

  const scopeParts = [];
  if (filters.unit !== 'ALL') scopeParts.push('Unit: ' + displayUnitName_(filters.unit));
  if (filters.month && filters.month !== 'ALL') scopeParts.push('Bulan: ' + monthLabel_(filters.month));
  return {
    labels: monthLabels,
    monthKeys: keys,
    scopeLabel: scopeParts.length ? scopeParts.join(' · ') : 'Semua unit · Rolling 12 bulan',
    status: {
      title: 'Berdasarkan Status Pelanggan',
      datasets: Object.keys(statusSeries).sort().map(function (label) {
        return { label: label, data: statusSeries[label] };
      })
    },
    acknowledgement: {
      title: 'Berdasarkan Pengakuan',
      datasets: Object.keys(acknowledgementSeries).sort().map(function (label) {
        return { label: label, data: acknowledgementSeries[label] };
      })
    }
  };
}

function canonicalAcknowledgementLabel_(value) {
  const text = cleanText_(value) || 'Tidak diisi';
  const key = normalizeValue_(text).replace(/[\s_-]+/g, '');
  if (key === 'mengakui') return 'Mengakui';
  if (key === 'tidakbertemu' || key === 'tidakberhasilbertemu') return 'Tidak Bertemu';
  if (key === 'tidakmengakui') return 'Tidak Mengakui';
  return text;
}

function canonicalCustomerStatusLabel_(value) {
  const text = cleanText_(value) || 'Tidak diisi';
  const key = normalizeValue_(text).replace(/[\s_-]+/g, '');
  if (key === 'active' || key === 'aktif') return 'Active';
  if (key === 'baddebt' || key === 'baddebtcustomer') return 'Bad Debt';
  return text;
}

function buildVisitMatrixSummaryFromAggregateRows_(rows, filters) {
  const categories = ['Mengakui', 'Tidak Bertemu', 'Tidak Mengakui'];
  const byUnit = {};
  const extraAcknowledgements = {};

  rows.forEach(function (row) {
    const unit = displayUnitName_(row.unit || 'Unit tidak diisi');
    const status = canonicalCustomerStatusLabel_(row.customerStatus);
    const acknowledgement = canonicalAcknowledgementLabel_(row.acknowledgement);
    const count = Number(row.count || 0);
    if (categories.indexOf(acknowledgement) === -1) extraAcknowledgements[acknowledgement] = true;
    if (!byUnit[unit]) byUnit[unit] = { total: 0, statuses: {} };
    if (!byUnit[unit].statuses[status]) {
      byUnit[unit].statuses[status] = { total: 0, categories: {} };
    }
    const statusRow = byUnit[unit].statuses[status];
    statusRow.total += count;
    statusRow.categories[acknowledgement] = (statusRow.categories[acknowledgement] || 0) + count;
    byUnit[unit].total += count;
  });

  const allCategories = categories.concat(Object.keys(extraAcknowledgements).sort());
  const units = Object.keys(byUnit).sort().map(function (unit) {
    const statusNames = Object.keys(byUnit[unit].statuses).sort();
    return {
      unit: unit,
      total: byUnit[unit].total,
      statuses: statusNames.map(function (status) {
        const source = byUnit[unit].statuses[status];
        const counts = {};
        allCategories.forEach(function (category) { counts[category] = Number(source.categories[category] || 0); });
        return { status: status, total: source.total, categories: counts };
      })
    };
  });
  return { categories: allCategories, units: units };
}

function buildVisitSummaryCustomerIndex_(records, monthKey) {
  const customers = {};
  records.forEach(function (record) {
    const lookup = customerLookupKeyForRecord_(record);
    if (!lookup || lookup === 'NAME:') return;
    const customerKey = normalizeValue_(lookup);
    const unit = cleanText_(record.unit) || 'Tidak diketahui';
    const customerStatus = canonicalCustomerStatusLabel_(record.customerStatus);
    const acknowledgement = canonicalAcknowledgementLabel_(record.acknowledgement);
    const groupKey = [normalizeValue_(unit), normalizeValue_(customerStatus), normalizeValue_(acknowledgement)].join('\u001f');

    if (!customers[customerKey]) {
      customers[customerKey] = {
        customerLookupKey: lookup,
        customerCode: cleanText_(record.customerCode),
        customerName: cleanText_(record.customerName) || '(Nama pelanggan tidak tersedia)',
        latestVisitSort: Number(record.visitDateSort || 0),
        groups: {}
      };
    }
    const customer = customers[customerKey];
    const customerSort = Number(record.visitDateSort || 0);
    if (customerSort >= customer.latestVisitSort) {
      customer.latestVisitSort = customerSort;
      if (record.customerCode) customer.customerCode = cleanText_(record.customerCode);
      if (record.customerName) customer.customerName = cleanText_(record.customerName);
    }
    if (!customer.groups[groupKey]) {
      customer.groups[groupKey] = {
        unit: unit,
        customerStatus: customerStatus,
        acknowledgement: acknowledgement,
        visitCount: 0,
        latestVisitDate: cleanText_(record.visitDateText),
        latestVisitSort: Number(record.visitDateSort || 0)
      };
    }
    const group = customer.groups[groupKey];
    group.visitCount++;
    const sortValue = Number(record.visitDateSort || 0);
    if (sortValue >= group.latestVisitSort) {
      group.latestVisitSort = sortValue;
      group.latestVisitDate = cleanText_(record.visitDateText);
    }
  });

  const rows = Object.keys(customers).map(function (key) {
    const customer = customers[key];
    return {
      customerLookupKey: customer.customerLookupKey,
      customerCode: customer.customerCode,
      customerName: customer.customerName,
      latestVisitSort: customer.latestVisitSort,
      groups: Object.keys(customer.groups).map(function (groupKey) { return customer.groups[groupKey]; })
    };
  });
  return {
    schemaVersion: CV_CONFIG.CACHE_SCHEMA_VERSION,
    indexVersion: 1,
    monthKey: monthKey,
    customerCount: rows.length,
    customers: rows
  };
}

function getVisitSummaryCustomers_(manifest, filters) {
  const monthKeys = selectedMonthKeys_(manifest, filters.month);
  const grouped = {};
  let matchedVisits = 0;

  monthKeys.forEach(function (monthKey) {
    const monthInfo = manifest.monthFiles[monthKey];
    const fileInfo = monthInfo && monthInfo.files ? monthInfo.files.summaryCustomers : null;
    if (!fileInfo || !fileInfo.fileId) throw new Error('Indeks pelanggan belum tersedia untuk ' + monthKey + '. Tutup popup lalu klik angka kembali.');
    const payload = readJsonFileById_(fileInfo.fileId, 'visit_summary_customers_' + monthKey + '_' + fileInfo.fileId);
    (payload.customers || []).forEach(function (customer) {
      let customerMatch = null;
      (customer.groups || []).forEach(function (group) {
        if (filters.unit && !unitsMatch_(group.unit, filters.unit)) return;
        if (filters.customerStatus && normalizeValue_(canonicalCustomerStatusLabel_(group.customerStatus)) !== normalizeValue_(canonicalCustomerStatusLabel_(filters.customerStatus))) return;
        if (filters.acknowledgement && normalizeValue_(canonicalAcknowledgementLabel_(group.acknowledgement)) !== normalizeValue_(canonicalAcknowledgementLabel_(filters.acknowledgement))) return;
        if (!customerMatch) customerMatch = { visitCount: 0, latestVisitDate: '', latestVisitSort: 0 };
        customerMatch.visitCount += Number(group.visitCount || 0);
        const sortValue = Number(group.latestVisitSort || 0);
        if (sortValue >= customerMatch.latestVisitSort) {
          customerMatch.latestVisitSort = sortValue;
          customerMatch.latestVisitDate = cleanText_(group.latestVisitDate);
        }
      });
      if (!customerMatch || !customerMatch.visitCount) return;

      const key = normalizeValue_(customer.customerLookupKey || customer.customerCode || customer.customerName);
      if (!grouped[key]) {
        grouped[key] = {
          customerCode: cleanText_(customer.customerCode),
          customerName: cleanText_(customer.customerName) || '(Nama pelanggan tidak tersedia)',
          customerLookupKey: cleanText_(customer.customerLookupKey) || customer.customerCode || ('NAME:' + normalizeValue_(customer.customerName)),
          visitCount: 0,
          latestVisitDate: '',
          latestVisitSort: 0
        };
      }
      const target = grouped[key];
      target.visitCount += customerMatch.visitCount;
      matchedVisits += customerMatch.visitCount;
      if (customerMatch.latestVisitSort >= target.latestVisitSort) {
        target.latestVisitSort = customerMatch.latestVisitSort;
        target.latestVisitDate = customerMatch.latestVisitDate;
      }
      if (Number(customer.latestVisitSort || 0) >= target.latestVisitSort) {
        target.latestVisitSort = Number(customer.latestVisitSort || 0);
        if (customer.customerCode) target.customerCode = cleanText_(customer.customerCode);
        if (customer.customerName) target.customerName = cleanText_(customer.customerName);
      }
    });
  });

  const customers = Object.keys(grouped).map(function (key) {
    const item = grouped[key];
    return {
      customerCode: item.customerCode,
      customerName: item.customerName,
      customerLookupKey: item.customerLookupKey,
      visitCount: item.visitCount,
      latestVisitDate: item.latestVisitDate
    };
  }).sort(function (a, b) {
    return a.customerName.localeCompare(b.customerName, 'id', { sensitivity: 'base' });
  });

  return {
    ready: true,
    month: filters.month,
    unit: filters.unit,
    customerStatus: filters.customerStatus,
    acknowledgement: filters.acknowledgement,
    totalVisits: matchedVisits,
    uniqueCustomers: customers.length,
    customers: customers
  };
}

function buildCategorySummaryFromAggregateRows_(rows, categoryField, filters) {
  const byUnit = {};
  const categoriesSet = {};
  rows.forEach(function (row) {
    if (filters.unit !== 'ALL' && !unitsMatch_(row.unit, filters.unit)) return;
    if (filters.acknowledgement && filters.acknowledgement !== 'ALL' && normalizeValue_(row.acknowledgement) !== normalizeValue_(filters.acknowledgement)) return;
    if (filters.customerStatus && filters.customerStatus !== 'ALL' && normalizeValue_(row.customerStatus) !== normalizeValue_(filters.customerStatus)) return;
    const unit = displayUnitName_(row.unit);
    const category = row[categoryField] || 'Tidak diisi';
    const count = Number(row.count || 0);
    categoriesSet[category] = true;
    if (!byUnit[unit]) byUnit[unit] = { total: 0, categories: {} };
    byUnit[unit].total += count;
    byUnit[unit].categories[category] = (byUnit[unit].categories[category] || 0) + count;
  });
  return { categories: Object.keys(categoriesSet).sort(), byUnit: byUnit };
}

function mergeMapShardPayloads_(payloads) {
  const validPayloads = (payloads || []).filter(function (payload) { return !!payload; });

  // The normal dashboard path reads one pre-aggregated monthly or all-time
  // shard. Reuse its immutable customer array instead of cloning every object
  // and constructing a marker array that no caller consumes.
  if (validPayloads.length === 1) {
    const payload = validPayloads[0];
    const customers = Array.isArray(payload.customers) ? payload.customers : [];
    let validGpsVisitCount = Number(payload.validGpsVisitCount || 0);
    let invalidGpsVisitCount = Number(payload.invalidGpsVisitCount || 0);
    if (payload.validGpsVisitCount === undefined || payload.invalidGpsVisitCount === undefined) {
      validGpsVisitCount = 0;
      invalidGpsVisitCount = 0;
      customers.forEach(function (customer) {
        validGpsVisitCount += Number(customer.validGpsVisitCount || 0);
        invalidGpsVisitCount += Number(customer.invalidGpsVisitCount || 0);
      });
    }
    return {
      customers: customers,
      totalVisits: Number(payload.totalVisits || 0),
      validGpsVisitCount: validGpsVisitCount,
      invalidGpsVisitCount: invalidGpsVisitCount,
      uniqueCustomers: customers.length,
      customersWithoutGps: customers.filter(function (customer) { return !customer.coordinates; }).length
    };
  }

  const groups = {};
  let totalVisits = 0;
  let validGpsVisitCount = 0;
  let invalidGpsVisitCount = 0;
  validPayloads.forEach(function (payload) {
    totalVisits += Number(payload.totalVisits || 0);
    const hasPayloadGpsMetrics = payload.validGpsVisitCount !== undefined &&
      payload.invalidGpsVisitCount !== undefined;
    if (hasPayloadGpsMetrics) {
      validGpsVisitCount += Number(payload.validGpsVisitCount || 0);
      invalidGpsVisitCount += Number(payload.invalidGpsVisitCount || 0);
    } else {
      (payload.customers || []).forEach(function (customer) {
        validGpsVisitCount += Number(customer.validGpsVisitCount || 0);
        invalidGpsVisitCount += Number(customer.invalidGpsVisitCount || 0);
      });
    }
    (payload.customers || []).forEach(function (customer) {
      const key = customer.customerKey || normalizeValue_(customer.customerCode || customer.customerName);
      if (!key) return;
      if (!groups[key]) {
        groups[key] = JSON.parse(JSON.stringify(customer));
      } else {
        const target = groups[key];
        target.visitCount += Number(customer.visitCount || 0);
        target.validGpsVisitCount = Number(target.validGpsVisitCount || 0) + Number(customer.validGpsVisitCount || 0);
        target.invalidGpsVisitCount = Number(target.invalidGpsVisitCount || 0) + Number(customer.invalidGpsVisitCount || 0);
        if (Number(customer.latestInvalidGpsVisitOrder || 0) > Number(target.latestInvalidGpsVisitOrder || 0)) {
          target.latestInvalidGpsVisitOrder = Number(customer.latestInvalidGpsVisitOrder || 0);
          target.latestInvalidGpsVisitDate = customer.latestInvalidGpsVisitDate || '';
        }
        if (Number(customer.latestVisitOrder || 0) > Number(target.latestVisitOrder || 0)) {
          copyLatestMapFields_(target, customer);
        }
        if (customer.coordinates && Number(customer.coordinateOrder || 0) > Number(target.coordinateOrder || 0)) {
          target.coordinates = customer.coordinates;
          target.coordinateDate = customer.coordinateDate;
          target.coordinateOrder = customer.coordinateOrder;
          target.coordinateSource = customer.coordinateSource;
        }
      }
    });
  });

  const customers = Object.keys(groups).map(function (key) { return groups[key]; });
  return {
    customers: customers,
    totalVisits: totalVisits,
    validGpsVisitCount: validGpsVisitCount,
    invalidGpsVisitCount: invalidGpsVisitCount,
    uniqueCustomers: customers.length,
    customersWithoutGps: customers.filter(function (customer) { return !customer.coordinates; }).length
  };
}

function copyLatestMapFields_(target, source) {
  [
    'customerCode', 'customerLookupKey', 'customerName', 'unit', 'acknowledgement',
    'customerStatus', 'visitStatus', 'receivable', 'address', 'district', 'city',
    'province', 'latestVisitDate', 'latestVisitOrder'
  ].forEach(function (field) { target[field] = source[field]; });
}

/** Lightweight source diagnostic: reads the header area and row counters only. */
function diagnoseSource_() {
  const context = getSourceContext_();
  const manifest = readCacheManifest_();
  return {
    spreadsheetName: context.spreadsheet.getName(),
    sheetName: context.sheet.getName(),
    headerRow: context.headerInfo.rowIndex + 1,
    recognizedFields: context.headerInfo.fieldColumns,
    sourceLastRow: context.lastRow,
    lastProcessedRow: manifest ? manifest.lastProcessedRow : null,
    cacheInitialized: !!manifest,
    cacheFileCount: manifest ? Object.keys(manifest.monthFiles || {}).length : 0,
    cacheRecordCount: manifest ? manifest.totalRecords : 0,
    nextAction: !manifest ? 'Klik Refresh untuk membuat JSON cache pertama kali.' : 'Klik Refresh untuk mengambil baris baru.'
  };
}

/** Detailed JSON cache diagnostic. */
function diagnoseJsonCache_() {
  const manifest = readCacheManifest_();
  if (!manifest) return { initialized: false, message: 'Belum ada JSON cache.' };
  return {
    initialized: true,
    folderId: getCacheFolder_().getId(),
    folderUrl: getCacheFolder_().getUrl(),
    structure: cacheStructureDescription_(),
    source: manifest.source,
    lastProcessedRow: manifest.lastProcessedRow,
    totalRecords: manifest.totalRecords,
    lastSyncedAt: manifest.lastSyncedAt,
    monthFiles: manifest.monthFiles,
    options: manifest.options
  };
}

/** Force a full rebuild. Run from Apps Script editor after editing/deleting old source rows. */
function rebuildJsonCache_() {
  return syncSourceToJsonCacheAdmin_(true);
}

// -----------------------------------------------------------------------------
// Incremental source -> monthly JSON cache
// -----------------------------------------------------------------------------

/** Internal serialized sync wrapper. The script lock prevents two refreshes writing the same shard. */
function syncSourceToJsonCacheAdmin_(forceFull, minIntervalMs) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('Refresh lain sedang berjalan. Tunggu proses tersebut selesai lalu coba kembali.');
  try {
    const minimumInterval = Math.max(0, Number(minIntervalMs) || 0);
    if (minimumInterval > 0) {
      const currentManifest = readCacheManifest_();
      const lastSyncMs = currentManifest ? Date.parse(currentManifest.lastSyncedAt || '') : 0;
      const elapsedMs = Date.now() - lastSyncMs;
      if (lastSyncMs > 0 && elapsedMs >= 0 && elapsedMs < minimumInterval) {
        return {
          skipped: true,
          reason: 'RECENT_SYNC',
          lastSyncedAt: currentManifest.lastSyncedAt,
          nextSyncAvailableAt: new Date(lastSyncMs + minimumInterval).toISOString(),
          elapsedMs: elapsedMs
        };
      }
    }
    return syncSourceToJsonCache_(!!forceFull);
  } finally {
    lock.releaseLock();
  }
}

function syncSourceToJsonCache_(forceFull) {
  const context = getSourceContext_();
  const oldManifest = readCacheManifest_();
  const sourceIdentity = {
    spreadsheetId: context.spreadsheet.getId(),
    spreadsheetName: context.spreadsheet.getName(),
    sheetId: context.sheet.getSheetId(),
    sheetName: context.sheet.getName()
  };
  const headerSignature = buildHeaderSignature_(context.headerInfo, context.headerDisplay);

  let fullBuild = forceFull || !oldManifest;
  if (oldManifest) {
    if (Number(oldManifest.atomicGenerationVersion || 0) < 1 ||
        oldManifest.source.spreadsheetId !== sourceIdentity.spreadsheetId ||
        String(oldManifest.source.sheetId) !== String(sourceIdentity.sheetId) ||
        oldManifest.header.signature !== headerSignature ||
        oldManifest.customerDirectorySignature !== context.customerDirectorySignature ||
        Number(oldManifest.normalizationVersion || 0) !== CV_CONFIG.NORMALIZATION_VERSION ||
        context.lastRow < oldManifest.lastProcessedRow) {
      fullBuild = true;
    }
  }

  const folder = getCacheFolder_();
  const nowIso = new Date().toISOString();
  const generationId = Utilities.getUuid().replace(/-/g, '');
  let manifest;
  let rowsScanned = 0;
  let recordsRead = 0;
  let duplicatesSkipped = 0;
  let updatedMonths = [];

  if (fullBuild) {
    const startRow = context.headerInfo.rowIndex + 2;
    let newRecords = [];
    if (context.lastRow >= startRow) {
      const rowCount = context.lastRow - startRow + 1;
      const values = context.sheet.getRange(startRow, 1, rowCount, context.lastColumn).getValues();
      const displayValues = context.sheet.getRange(startRow, 1, rowCount, context.lastColumn).getDisplayValues();
      rowsScanned = rowCount;
      newRecords = normalizeSourceRows_(values, displayValues, startRow, context.headerInfo, context.customerDirectory);
    }
    recordsRead = newRecords.length;

    const grouped = groupRecordsByMonth_(newRecords);
    const previousFiles = oldManifest ? (oldManifest.monthFiles || {}) : {};
    const monthFiles = {};
    Object.keys(grouped).sort().forEach(function (monthKey) {
      const deduplicated = deduplicateVisits_(grouped[monthKey]);
      duplicatesSkipped += grouped[monthKey].length - deduplicated.length;
      const existing = previousFiles[monthKey] || null;
      const fileInfo = writeMonthCache_(folder, monthKey, deduplicated, existing, null, generationId);
      monthFiles[monthKey] = fileInfo;
      updatedMonths.push(monthKey);
    });

    // Keep old-generation shards intact until the new manifest pointer is published.
    // Physical cleanup is deferred to a separate safe maintenance pass.

    const uniqueAll = [];
    Object.keys(grouped).forEach(function (monthKey) {
      Array.prototype.push.apply(uniqueAll, deduplicateVisits_(grouped[monthKey]));
    });
    manifest = {
      schemaVersion: CV_CONFIG.CACHE_SCHEMA_VERSION,
      atomicGenerationVersion: 1,
      normalizationVersion: CV_CONFIG.NORMALIZATION_VERSION,
      customerDirectorySignature: context.customerDirectorySignature,
      source: sourceIdentity,
      header: {
        row: context.headerInfo.rowIndex + 1,
        signature: headerSignature,
        fieldColumns: context.headerInfo.fieldColumns
      },
      lastProcessedRow: context.lastRow,
      lastColumn: context.lastColumn,
      totalRecords: uniqueAll.length,
      monthFiles: monthFiles,
      options: buildOptionsFromRecords_(uniqueAll),
      lastSyncedAt: nowIso,
      lastSyncMode: 'FULL_BUILD'
    };
  } else {
    manifest = oldManifest;
    const startRow = Math.max(manifest.lastProcessedRow + 1, context.headerInfo.rowIndex + 2);
    if (context.lastRow >= startRow) {
      const rowCount = context.lastRow - startRow + 1;
      const values = context.sheet.getRange(startRow, 1, rowCount, context.lastColumn).getValues();
      const displayValues = context.sheet.getRange(startRow, 1, rowCount, context.lastColumn).getDisplayValues();
      rowsScanned = rowCount;
      const newRecords = normalizeSourceRows_(values, displayValues, startRow, context.headerInfo, context.customerDirectory);
      recordsRead = newRecords.length;
      const grouped = groupRecordsByMonth_(newRecords);

      // Only these affected monthly JSON files are opened and rewritten.
      Object.keys(grouped).sort().forEach(function (monthKey) {
        const existingInfo = manifest.monthFiles[monthKey] || null;
        const oldRecords = existingInfo ? readSingleMonthCache_(existingInfo) : [];
        const combined = oldRecords.concat(grouped[monthKey]);
        const deduplicated = deduplicateVisits_(combined);
        duplicatesSkipped += combined.length - deduplicated.length;
        const touchedHistoryHashes = {};
        const appendedVisitKeys = {};
        grouped[monthKey].forEach(function (record) {
          touchedHistoryHashes[customerHistoryHash_(customerLookupKeyForRecord_(record))] = true;
          appendedVisitKeys[record.visitKey] = true;
        });
        // If an appended row reuses an existing visit ID for a different customer,
        // refresh the old customer's shard too so obsolete history is removed.
        oldRecords.forEach(function (record) {
          if (appendedVisitKeys[record.visitKey]) {
            touchedHistoryHashes[customerHistoryHash_(customerLookupKeyForRecord_(record))] = true;
          }
        });
        const fileInfo = writeMonthCache_(folder, monthKey, deduplicated, existingInfo, Object.keys(touchedHistoryHashes), generationId);
        manifest.monthFiles[monthKey] = fileInfo;
        updatedMonths.push(monthKey);
      });

      manifest.options = mergeOptions_(manifest.options || {}, newRecords);
      manifest.totalRecords = Object.keys(manifest.monthFiles).reduce(function (sum, key) {
        return sum + Number(manifest.monthFiles[key].recordCount || 0);
      }, 0);
    }

    // Advance the pointer even when newly appended rows are blank / unusable.
    manifest.normalizationVersion = CV_CONFIG.NORMALIZATION_VERSION;
    manifest.customerDirectorySignature = context.customerDirectorySignature;
    manifest.lastProcessedRow = context.lastRow;
    manifest.lastColumn = context.lastColumn;
    manifest.lastSyncedAt = nowIso;
    manifest.lastSyncMode = rowsScanned ? 'INCREMENTAL' : 'NO_CHANGE';
    manifest.source.spreadsheetName = sourceIdentity.spreadsheetName;
    manifest.source.sheetName = sourceIdentity.sheetName;
    manifest.header.row = context.headerInfo.rowIndex + 1;
    manifest.header.fieldColumns = context.headerInfo.fieldColumns;
  }

  // Persist a compact customer-master snapshot so dashboard requests never need
  // to reopen and scan the source master sheet for coverage calculations.
  let customerDirectorySnapshotChanged = false;
  if (!manifest.customerDirectorySnapshot ||
      manifest.customerDirectorySnapshot.signature !== context.customerDirectorySignature ||
      Number(manifest.customerDirectorySnapshot.entryCount || 0) !== context.customerDirectoryEntries.length ||
      Number(manifest.customerDirectorySnapshot.totalMasterCustomers || 0) !== context.customerDirectoryTotal) {
    manifest.customerDirectorySnapshot = writeCustomerDirectorySnapshot_(
      folder,
      context.customerDirectoryEntries,
      context.customerDirectorySignature,
      context.customerDirectoryTotal,
      generationId
    );
    customerDirectorySnapshotChanged = true;
  }

  // Build one compact all-time map index after source changes. The dashboard's
  // default ALL filter then reads one Drive JSON file instead of every month shard.
  let allTimeMapSnapshotChanged = false;
  if (fullBuild || updatedMonths.length || !manifest.allTimeMapSnapshot || !manifest.allTimeMapSnapshot.fileId) {
    manifest.allTimeMapSnapshot = writeAllTimeMapSnapshot_(folder, manifest, generationId);
    allTimeMapSnapshotChanged = true;
  }

  const syncMode = fullBuild ? 'FULL_BUILD' : (rowsScanned ? 'INCREMENTAL' : 'NO_CHANGE');
  const shouldPublishGeneration = fullBuild || rowsScanned > 0 ||
    customerDirectorySnapshotChanged || allTimeMapSnapshotChanged;
  if (shouldPublishGeneration) {
    manifest.generationId = generationId;
    saveCacheManifest_(folder, manifest, generationId);
  } else {
    // A no-change refresh must not create another immutable manifest file.
    // Keep the last successful data-sync timestamp as the published value.
    manifest.lastSyncedAt = oldManifest.lastSyncedAt;
    manifest.lastSyncMode = oldManifest.lastSyncMode;
  }
  return {
    mode: syncMode,
    rowsScanned: rowsScanned,
    validRecordsRead: recordsRead,
    duplicateRowsSkipped: duplicatesSkipped,
    updatedMonths: updatedMonths,
    monthFilesUpdated: updatedMonths.length,
    cacheRecordCount: manifest.totalRecords,
    lastProcessedRow: manifest.lastProcessedRow,
    lastSyncedAt: manifest.lastSyncedAt,
    message: fullBuild
      ? 'Cache JSON dibuat / dibangun ulang.'
      : (rowsScanned ? 'Baris baru ditambahkan ke JSON bulan terkait.' : 'Tidak ada baris baru. JSON bulanan tidak diubah.')
  };
}

/** Open source spreadsheet and read only the header scan area, not the full dataset. */
function getSourceContext_() {
  let ss = CV_CONFIG.SOURCE_SPREADSHEET_ID
    ? SpreadsheetApp.openById(CV_CONFIG.SOURCE_SPREADSHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Spreadsheet sumber belum terhubung. Isi SOURCE_SPREADSHEET_ID atau gunakan bound script.');

  const sheet = CV_CONFIG.SOURCE_SHEET_NAME
    ? ss.getSheetByName(CV_CONFIG.SOURCE_SHEET_NAME)
    : ss.getSheets()[0];
  if (!sheet) throw new Error('Tab sumber "' + CV_CONFIG.SOURCE_SHEET_NAME + '" tidak ditemukan.');

  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  if (!lastRow || !lastColumn) throw new Error('Tab sumber tidak memiliki data.');
  const scanRows = Math.min(lastRow, CV_CONFIG.HEADER_SCAN_ROWS);
  const headerGrid = sheet.getRange(1, 1, scanRows, lastColumn).getDisplayValues();
  const headerInfo = detectHeaderRow_(headerGrid);
  const customerDirectory = readCustomerDirectory_(ss);
  return {
    spreadsheet: ss,
    sheet: sheet,
    lastRow: lastRow,
    lastColumn: lastColumn,
    headerInfo: headerInfo,
    headerDisplay: headerGrid[headerInfo.rowIndex],
    customerDirectory: customerDirectory.byCodeAndUnit,
    customerDirectoryEntries: customerDirectory.entries,
    customerDirectoryTotal: customerDirectory.totalMasterCustomers,
    customerDirectorySignature: customerDirectory.signature
  };
}

/** Read customer master coordinates and descriptive fields, indexed by customer code + unit. */
function readCustomerDirectory_(ss) {
  const sheet = ss.getSheetByName(CV_CONFIG.CUSTOMER_DIRECTORY_SHEET_NAME);
  if (!sheet) throw new Error('Tab customer master "' + CV_CONFIG.CUSTOMER_DIRECTORY_SHEET_NAME + '" tidak ditemukan.');
  let lastRow = sheet.getLastRow();
  let lastColumn = sheet.getLastColumn();
  if (lastRow < 1 || lastColumn < 1) throw new Error('Tab customer master tidak memiliki header.');

  let headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
  const findColumn = function (aliases) {
    const wanted = aliases.map(normalizeHeader_);
    for (let i = 0; i < headers.length; i++) {
      if (wanted.indexOf(normalizeHeader_(headers[i])) >= 0) return i;
    }
    return -1;
  };
  const provinceIndex = findColumn(['Provinsi', 'Province']);
  if (provinceIndex < 0) throw new Error('Header PROVINSI tidak ditemukan pada tab customer master.');
  const missingCoordinateHeaders = [];
  if (findColumn(['Latitude', 'Lat']) < 0) missingCoordinateHeaders.push('LATITUDE');
  if (findColumn(['Longitude', 'Long', 'Lng', 'Lon']) < 0) missingCoordinateHeaders.push('LONGITUDE');
  if (missingCoordinateHeaders.length) {
    sheet.insertColumnsAfter(provinceIndex + 1, missingCoordinateHeaders.length);
    sheet.getRange(1, provinceIndex + 2, 1, missingCoordinateHeaders.length).setValues([missingCoordinateHeaders]);
    lastColumn = sheet.getLastColumn();
    headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
  }
  const columns = {
    unit: findColumn(['Unit', 'Unit Usaha', 'Business Unit']),
    code: findColumn(['Customer Code', 'Kode Pelanggan', 'Kode Customer']),
    name: findColumn(['Customer Name', 'Nama Pelanggan', 'Nama Customer']),
    status: findColumn(['Status']),
    address: findColumn(['Alamat', 'Address']),
    area: findColumn(['Area']),
    province: findColumn(['Provinsi', 'Province']),
    latitude: findColumn(['Latitude', 'Lat']),
    longitude: findColumn(['Longitude', 'Long', 'Lng', 'Lon'])
  };
  if (columns.code < 0 || columns.latitude < 0 || columns.longitude < 0) {
    throw new Error('Header tab customer master harus memiliki Customer Code, LATITUDE, dan LONGITUDE.');
  }

  const rows = lastRow > 1
    ? sheet.getRange(2, 1, lastRow - 1, lastColumn).getValues()
    : [];
  const byCodeAndUnit = {};
  const byCode = {};
  const uniqueMasterCustomers = {};
  const signatureRows = [];
  const entries = [];
  rows.forEach(function (row) {
    const code = cleanText_(row[columns.code]);
    if (!code) return;
    const unit = columns.unit >= 0 ? cleanText_(row[columns.unit]) : '';
    const rawLat = row[columns.latitude];
    const rawLng = row[columns.longitude];
    const hasLatitude = rawLat !== '' && rawLat !== null && rawLat !== undefined;
    const hasLongitude = rawLng !== '' && rawLng !== null && rawLng !== undefined;
    const lat = typeof rawLat === 'number' ? rawLat : Number(String(rawLat || '').replace(',', '.'));
    const lng = typeof rawLng === 'number' ? rawLng : Number(String(rawLng || '').replace(',', '.'));
    let coordinates = null;
    if (hasLatitude && hasLongitude && isFinite(lat) && isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      const tolerance = Number(CV_CONFIG.GPS_NULL_ISLAND_TOLERANCE_DEGREES || 0);
      if (!(tolerance > 0 && Math.abs(lat) <= tolerance && Math.abs(lng) <= tolerance)) {
        coordinates = { lat: lat, lng: lng };
      }
    }
    const entry = {
      unit: unit,
      customerCode: code,
      customerName: columns.name >= 0 ? cleanText_(row[columns.name]) : '',
      status: columns.status >= 0 ? canonicalCustomerStatusLabel_(row[columns.status]) : 'Active',
      address: columns.address >= 0 ? cleanText_(row[columns.address]) : '',
      area: columns.area >= 0 ? cleanText_(row[columns.area]) : '',
      province: columns.province >= 0 ? cleanText_(row[columns.province]) : '',
      coordinates: coordinates
    };
    const codeKey = normalizeValue_(code);
    const unitKey = normalizeValue_(displayUnitName_(unit));
    const masterKey = codeKey + '\u001f' + unitKey;
    uniqueMasterCustomers[masterKey] = true;
    entries.push(entry);
    if (unitKey) byCodeAndUnit[masterKey] = entry;
    if (!byCode[codeKey]) byCode[codeKey] = [];
    byCode[codeKey].push(entry);
    signatureRows.push([code, unit, entry.customerName, entry.status, entry.address, entry.area, entry.province, rawLat, rawLng]);
  });

  // Code-only fallback is safe only when the customer code is unique in the master list.
  Object.keys(byCode).forEach(function (codeKey) {
    if (byCode[codeKey].length === 1) byCodeAndUnit[codeKey + '\u001f'] = byCode[codeKey][0];
  });
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify(signatureRows),
    Utilities.Charset.UTF_8
  );
  const signature = digest.map(function (b) {
    const value = b < 0 ? b + 256 : b;
    return ('0' + value.toString(16)).slice(-2);
  }).join('');
  return {
    byCodeAndUnit: byCodeAndUnit,
    entries: entries,
    signature: signature,
    totalMasterCustomers: Object.keys(uniqueMasterCustomers).length
  };
}

function detectHeaderRow_(grid) {
  const scanLimit = Math.min(grid.length, CV_CONFIG.HEADER_SCAN_ROWS);
  let best = null;
  for (let r = 0; r < scanLimit; r++) {
    const map = {};
    const fieldColumns = {};
    let recognized = 0;
    for (let c = 0; c < grid[r].length; c++) {
      const normalizedHeader = normalizeHeader_(grid[r][c]);
      if (!normalizedHeader) continue;
      Object.keys(CV_FIELDS).some(function (field) {
        const aliases = CV_FIELDS[field].map(normalizeHeader_);
        if (aliases.indexOf(normalizedHeader) !== -1 && map[field] === undefined) {
          map[field] = c;
          fieldColumns[field] = columnLetter_(c + 1);
          recognized++;
          return true;
        }
        return false;
      });
    }
    const requiredFound = CV_REQUIRED_FIELDS.filter(function (field) {
      return map[field] !== undefined;
    }).length;
    const score = recognized + (requiredFound * 10);
    if (!best || score > best.score) {
      best = {
        rowIndex: r,
        map: map,
        fieldColumns: fieldColumns,
        score: score,
        requiredFound: requiredFound,
        recognized: recognized
      };
    }
  }
  if (!best || best.requiredFound !== CV_REQUIRED_FIELDS.length) {
    throw new Error('Header tidak ditemukan. Pastikan terdapat header Kode Pelanggan, Nama Pelanggan, dan Tanggal Kunjungan dalam ' + CV_CONFIG.HEADER_SCAN_ROWS + ' baris pertama.');
  }
  return best;
}

function deduplicateVisits_(records) {
  const keyed = new Map();
  records.forEach(function (record) {
    // Explicit visit IDs are unique within their month. Rows without IDs remain separate.
    keyed.set(record.visitKey, record);
  });
  return Array.from(keyed.values()).sort(compareRecordsNewestFirst_);
}

function normalizeSourceRows_(values, displayValues, startRow, headerInfo, customerDirectory) {
  const records = [];
  for (let i = 0; i < values.length; i++) {
    const rawRow = values[i];
    const displayRow = displayValues[i];
    if (!rawRow.some(function (v) { return v !== '' && v !== null; })) continue;

    const record = {};
    Object.keys(CV_FIELDS).forEach(function (field) {
      const colIndex = headerInfo.map[field];
      if (colIndex === undefined || colIndex < 0) {
        record[field] = '';
        return;
      }
      const rawValue = rawRow[colIndex];
      const displayValue = displayRow[colIndex];
      if (field === 'visitDate') {
        record[field] = rawValue || displayValue || '';
      } else if (field === 'receivable') {
        // Keep parseable receivables numeric in JSON; this keeps later calculations reliable.
        record[field] = parseReceivableAmount_(rawValue, displayValue);
      } else {
        record[field] = cleanText_(displayValue !== '' ? displayValue : rawValue);
      }
    });

    record.customerCode = cleanText_(record.customerCode);
    record.customerName = cleanText_(record.customerName);
    if (!record.customerCode && !record.customerName) continue;

    const parsedDate = parseDate_(record.visitDate);
    record.dateKey = parsedDate ? parsedDate.key : '';
    record.monthKey = parsedDate ? parsedDate.monthKey : '';
    record.visitDateText = parsedDate ? parsedDate.display : cleanText_(record.visitDate);
    record.visitDateSort = parsedDate ? parsedDate.sortValue : 0;
    record.rowNumber = startRow + i;
    record.unit = record.unit || 'Tidak diketahui';
    record.visitId = cleanText_(record.visitId);
    record.visitKey = record.visitId
      ? 'ID:' + normalizeValue_(record.visitId)
      : 'ROW:' + record.rowNumber;

    const tagCoordinates = parseCoordinates_(record.gpsTag);
    const addressCoordinates = parseCoordinates_(record.gpsAddress);
    const codeKey = normalizeValue_(record.customerCode);
    const unitKey = normalizeValue_(displayUnitName_(record.unit));
    const directoryEntry = customerDirectory
      ? (customerDirectory[codeKey + '\u001f' + unitKey] || customerDirectory[codeKey + '\u001f'] || null)
      : null;
    const directoryCoordinates = directoryEntry ? directoryEntry.coordinates : null;
    // Keep master and visit GPS separate. "coordinates" remains the effective
    // location used by downstream map/history consumers (visit first, master fallback).
    record.visitCoordinates = tagCoordinates || addressCoordinates || null;
    record.masterCoordinates = directoryCoordinates || null;
    record.coordinates = record.visitCoordinates || directoryCoordinates;
    record.locationSource = tagCoordinates ? 'Tag GPS'
      : (addressCoordinates ? 'Alamat GPS' : (directoryCoordinates ? 'Customer Directory' : ''));
    if (directoryEntry) {
      record.masterAddress = directoryEntry.address || '';
      record.visitAddress = record.address || '';
      record.locationDifferences = compareVisitLocationWithMaster_(record, directoryEntry);
      record.address = record.address || directoryEntry.address;
      record.customerName = record.customerName || directoryEntry.customerName;
      record.province = record.province || directoryEntry.province;
      record.customerArea = directoryEntry.area;
    } else {
      record.masterAddress = '';
      record.visitAddress = record.address || '';
      record.masterCoordinates = null;
      record.locationDifferences = [];
    }
    records.push(record);
  }
  return records;
}

function compareVisitLocationWithMaster_(record, directoryEntry) {
  const differences = [];
  const masterAddress = cleanText_(directoryEntry.address);
  const masterKey = normalizeLocationText_(masterAddress);

  const visitAddress = cleanText_(record.address);
  if (masterAddress && visitAddress && normalizeLocationText_(visitAddress) !== masterKey) {
    differences.push({
      field: 'Alamat kunjungan',
      visitValue: visitAddress,
      masterValue: masterAddress,
      message: 'Alamat kunjungan berbeda dari alamat customer master.'
    });
  }

  const gpsAddress = cleanText_(record.gpsAddress);
  if (masterAddress && gpsAddress && !parseCoordinates_(gpsAddress) && normalizeLocationText_(gpsAddress) !== masterKey) {
    differences.push({
      field: 'Alamat GPS',
      visitValue: gpsAddress,
      masterValue: masterAddress,
      message: 'Alamat GPS berbeda dari alamat customer master.'
    });
  }

  const gpsTag = cleanText_(record.gpsTag);
  if (masterAddress && gpsTag && !parseCoordinates_(gpsTag) && normalizeLocationText_(gpsTag) !== masterKey) {
    differences.push({
      field: 'Tag GPS',
      visitValue: gpsTag,
      masterValue: masterAddress,
      message: 'Tag GPS berbeda dari alamat customer master.'
    });
  }

  const visitCoordinates = record.visitCoordinates ||
    parseCoordinates_(record.gpsTag) || parseCoordinates_(record.gpsAddress);
  const masterCoordinates = directoryEntry.coordinates || null;
  if (visitCoordinates && masterCoordinates) {
    const distanceMeters = calculateCoordinateDistanceMeters_(visitCoordinates, masterCoordinates);
    // Ignore small GPS drift; report only meaningful differences above 50 metres.
    if (distanceMeters > 50) {
      differences.push({
        field: 'Koordinat GPS',
        visitValue: formatCoordinatePair_(visitCoordinates),
        masterValue: formatCoordinatePair_(masterCoordinates),
        distanceMeters: Math.round(distanceMeters),
        message: 'Koordinat GPS kunjungan berbeda lebih dari 50 meter dari koordinat customer master.'
      });
    }
  }
  return differences;
}

function formatCoordinatePair_(coordinates) {
  if (!coordinates) return '';
  return Number(coordinates.lat).toFixed(6) + ', ' + Number(coordinates.lng).toFixed(6);
}

function calculateCoordinateDistanceMeters_(a, b) {
  const toRadians = function (degrees) { return degrees * Math.PI / 180; };
  const lat1 = toRadians(Number(a.lat));
  const lat2 = toRadians(Number(b.lat));
  const deltaLat = toRadians(Number(b.lat) - Number(a.lat));
  const deltaLng = toRadians(Number(b.lng) - Number(a.lng));
  const sinLat = Math.sin(deltaLat / 2);
  const sinLng = Math.sin(deltaLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
function normalizeLocationText_(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\bjalan\b/g, 'jl')
    .replace(/\bjln\b/g, 'jl')
    .replace(/[^a-z0-9]/g, '');
}

function groupRecordsByMonth_(records) {
  const groups = {};
  records.forEach(function (record) {
    const monthKey = record.monthKey || 'UNDATED';
    if (!groups[monthKey]) groups[monthKey] = [];
    groups[monthKey].push(record);
  });
  return groups;
}

function buildHeaderSignature_(headerInfo, headerDisplay) {
  const fields = Object.keys(headerInfo.map).sort().map(function (field) {
    const index = headerInfo.map[field];
    return [field, index, normalizeHeader_(headerDisplay[index] || '')];
  });
  return JSON.stringify({ row: headerInfo.rowIndex + 1, fields: fields });
}

// -----------------------------------------------------------------------------
// Drive JSON cache files and manifest
// -----------------------------------------------------------------------------

function getCacheFolder_() {
  if (CV_CONFIG.CACHE_FOLDER_ID) return DriveApp.getFolderById(CV_CONFIG.CACHE_FOLDER_ID);
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty('CV_CACHE_FOLDER_ID');
  if (savedId) {
    try { return DriveApp.getFolderById(savedId); } catch (ignore) {}
  }
  const folder = DriveApp.createFolder(CV_CONFIG.CACHE_FOLDER_NAME);
  props.setProperty('CV_CACHE_FOLDER_ID', folder.getId());
  return folder;
}

function getOrCreateChildFolder_(parent, name) {
  const iterator = parent.getFoldersByName(name);
  return iterator.hasNext() ? iterator.next() : parent.createFolder(name);
}

function getFunctionFolder_(rootFolder, functionName) {
  return getOrCreateChildFolder_(rootFolder, functionName);
}

function getFunctionMonthFolder_(rootFolder, functionName, monthKey) {
  const functionFolder = getFunctionFolder_(rootFolder, functionName);
  if (monthKey === 'UNDATED') return getOrCreateChildFolder_(functionFolder, 'UNDATED');
  const parts = monthKey.split('-');
  const yearFolder = getOrCreateChildFolder_(functionFolder, parts[0]);
  return getOrCreateChildFolder_(yearFolder, parts[1]);
}

function getSystemFolder_(rootFolder) {
  return getOrCreateChildFolder_(rootFolder, '_SYSTEM');
}

/** Persist the merged all-time customer map once per sync, avoiding N monthly Drive reads on ALL. */
function writeAllTimeMapSnapshot_(rootFolder, manifest, generationId) {
  const monthKeys = Object.keys(manifest.monthFiles || {}).sort();
  const monthPayloads = readFunctionPayloads_(manifest, monthKeys, 'map');
  const merged = mergeMapShardPayloads_(monthPayloads);
  const payload = {
    schemaVersion: CV_CONFIG.CACHE_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    monthCount: monthKeys.length,
    totalVisits: merged.totalVisits,
    validGpsVisitCount: merged.validGpsVisitCount || 0,
    invalidGpsVisitCount: merged.invalidGpsVisitCount || 0,
    customers: merged.customers || []
  };
  const folder = getSystemFolder_(rootFolder);
  const content = JSON.stringify(payload);
  const fileName = 'map_all__' + String(generationId || Utilities.getUuid()).replace(/[^a-zA-Z0-9_-]/g, '') + '.json';
  const file = folder.createFile(fileName, content, MimeType.PLAIN_TEXT);
  return {
    fileId: file.getId(),
    monthCount: monthKeys.length,
    customerCount: payload.customers.length,
    totalVisits: payload.totalVisits,
    updatedAt: payload.generatedAt
  };
}

/** Read the single all-time map index used by the ALL map filter and coverage calculation. */
function readAllTimeMapSnapshot_(manifest) {
  const info = manifest.allTimeMapSnapshot;
  if (!info || !info.fileId) throw new Error('ALL_TIME_MAP_SNAPSHOT_MISSING: Jalankan Refresh untuk membangun indeks peta all-time.');
  const payload = readJsonFileById_(info.fileId, 'map_all_' + (info.updatedAt || info.fileId));
  if (!payload || !Array.isArray(payload.customers)) {
    throw new Error('ALL_TIME_MAP_SNAPSHOT_INVALID: Indeks peta all-time tidak valid. Jalankan Refresh.');
  }
  return payload;
}

function cacheStructureDescription_() {
  return [
    '_SYSTEM/manifest.json',
    'SOURCE_VISITS/YYYY/MM/records.json',
    'CUSTOMER_MAP/YYYY/MM/map.json',
    'MONTHLY_VISIT_TREND/YYYY/MM/trend.json',
    'ACKNOWLEDGEMENT_SUMMARY/YYYY/MM/summary.json',
    'CUSTOMER_STATUS_SUMMARY/YYYY/MM/summary.json',
    'CUSTOMER_HISTORY/YYYY/MM/customer_<hash>.json',
    'VISIT_SUMMARY_CUSTOMERS/YYYY/MM/customers.json'
  ];
}

function readCacheManifest_() {
  const cache = CacheService.getScriptCache();
  const cacheKey = 'cv_manifest_v' + CV_CONFIG.CACHE_SCHEMA_VERSION;
  const properties = PropertiesService.getScriptProperties();
  const manifestFileId = properties.getProperty('CV_MANIFEST_FILE_ID');
  let cached = null;
  try { cached = cache.get(cacheKey); } catch (ignore) {}
  if (cached) {
    try {
      const envelope = JSON.parse(cached);
      const cachedManifest = envelope && envelope.manifest;
      const pointerMatches = manifestFileId
        ? envelope.fileId === manifestFileId
        : envelope.legacy === true;
      if (pointerMatches && cachedManifest &&
          cachedManifest.schemaVersion === CV_CONFIG.CACHE_SCHEMA_VERSION) {
        return cachedManifest;
      }
    } catch (ignore) {
      try { cache.remove(cacheKey); } catch (cacheError) {}
    }
  }
  let file = null;
  if (manifestFileId) {
    try {
      file = DriveApp.getFileById(manifestFileId);
      if (file.isTrashed()) file = null;
    } catch (ignore) {
      file = null;
    }
  }

  // Backward-compatible migration path for the original mutable manifest.json.
  if (!file) {
    const root = getCacheFolder_();
    const folder = getSystemFolder_(root);
    const iterator = folder.getFilesByName('manifest.json');
    if (!iterator.hasNext()) return null;
    file = iterator.next();
    if (file.isTrashed()) return null;
  }

  const parsed = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
  if (!parsed || parsed.schemaVersion !== CV_CONFIG.CACHE_SCHEMA_VERSION) return null;

  // Script Cache has a per-value size limit. Cache only safely small manifests;
  // Drive remains the source of truth when the manifest grows beyond that limit.
  try {
    const content = JSON.stringify({
      fileId: file.getId(),
      legacy: !manifestFileId,
      manifest: parsed
    });
    if (Utilities.newBlob(content).getBytes().length < 90000) {
      cache.put(cacheKey, content, 300);
    }
  } catch (ignore) {}
  return parsed;
}

function saveCacheManifest_(rootFolder, manifest, generationId) {
  const folder = getSystemFolder_(rootFolder);
  const id = String(generationId || Utilities.getUuid()).replace(/[^a-zA-Z0-9_-]/g, '');
  manifest.generationId = id;
  const fileName = 'manifest__' + id + '.json';
  const content = JSON.stringify(manifest);

  // Phase 1: write and verify an immutable manifest candidate. The currently
  // published pointer remains unchanged if creation or verification fails.
  const candidate = folder.createFile(fileName, content, MimeType.PLAIN_TEXT);
  const persisted = candidate.getBlob().getDataAsString('UTF-8');
  if (persisted !== content) {
    try { candidate.setTrashed(true); } catch (ignore) {}
    throw new Error('MANIFEST_WRITE_VERIFY_FAILED: Manifest baru tidak lolos verifikasi konten.');
  }
  const verified = JSON.parse(persisted);
  if (!verified || verified.generationId !== id ||
      verified.schemaVersion !== CV_CONFIG.CACHE_SCHEMA_VERSION) {
    try { candidate.setTrashed(true); } catch (ignore) {}
    throw new Error('MANIFEST_VALIDATION_FAILED: Manifest baru tidak valid.');
  }

  // Phase 2: publish using one Script Properties pointer update. Old immutable
  // shards and the previous manifest remain available if this step fails.
  PropertiesService.getScriptProperties().setProperty('CV_MANIFEST_FILE_ID', candidate.getId());

  // Phase 3: warm the hot-path cache only after pointer publication succeeds.
  const cacheKey = 'cv_manifest_v' + CV_CONFIG.CACHE_SCHEMA_VERSION;
  try {
    const cache = CacheService.getScriptCache();
    const cacheContent = JSON.stringify({ fileId: candidate.getId(), legacy: false, manifest: manifest });
    if (Utilities.newBlob(cacheContent).getBytes().length < 90000) {
      cache.put(cacheKey, cacheContent, 300);
    } else {
      cache.remove(cacheKey);
    }
  } catch (ignore) {}
}

function writeFunctionJson_(rootFolder, functionName, monthKey, fileName, payload, existingFileId, generationId) {
  const folder = getFunctionMonthFolder_(rootFolder, functionName, monthKey);
  const content = JSON.stringify(payload);
  const safeGeneration = String(generationId || Utilities.getUuid()).replace(/[^a-zA-Z0-9_-]/g, '');
  const immutableName = fileName.replace(/\.json$/i, '') + '__' + safeGeneration + '.json';
  // Never overwrite a file referenced by the currently published manifest.
  const file = folder.createFile(immutableName, content, MimeType.PLAIN_TEXT);
  return { fileId: file.getId(), fileName: immutableName, folderId: folder.getId() };
}

function writeMonthCache_(rootFolder, monthKey, records, existingInfo, touchedHistoryHashes, generationId) {
  const nowIso = new Date().toISOString();
  const oldInfo = existingInfo || {};
  const oldFiles = oldInfo.files || {};
  const sourcePayload = {
    schemaVersion: CV_CONFIG.CACHE_SCHEMA_VERSION,
    monthKey: monthKey,
    updatedAt: nowIso,
    recordCount: records.length,
    records: records
  };
  const mapPayload = {
    schemaVersion: CV_CONFIG.CACHE_SCHEMA_VERSION,
    monthKey: monthKey,
    updatedAt: nowIso,
    totalVisits: records.length,
    validGpsVisitCount: records.filter(function (record) { return !!record.visitCoordinates; }).length,
    invalidGpsVisitCount: records.filter(function (record) { return !record.visitCoordinates; }).length,
    customers: buildCustomerMapGroups_(records)
  };
  const aggregateGroups = buildMonthlyAggregateGroups_(records);
  const aggregatePayload = {
    schemaVersion: CV_CONFIG.CACHE_SCHEMA_VERSION,
    monthKey: monthKey,
    updatedAt: nowIso,
    recordCount: records.length,
    groups: aggregateGroups
  };
  const customerLookupPayload = buildVisitSummaryCustomerIndex_(records, monthKey);

  const files = {
    visits: writeFunctionJson_(rootFolder, 'SOURCE_VISITS', monthKey, 'records.json', sourcePayload, oldFiles.visits && oldFiles.visits.fileId, generationId),
    map: writeFunctionJson_(rootFolder, 'CUSTOMER_MAP', monthKey, 'map.json', mapPayload, oldFiles.map && oldFiles.map.fileId, generationId),
    trend: writeFunctionJson_(rootFolder, 'MONTHLY_VISIT_TREND', monthKey, 'trend.json', aggregatePayload, oldFiles.trend && oldFiles.trend.fileId, generationId),
    acknowledgementSummary: writeFunctionJson_(rootFolder, 'ACKNOWLEDGEMENT_SUMMARY', monthKey, 'summary.json', aggregatePayload, oldFiles.acknowledgementSummary && oldFiles.acknowledgementSummary.fileId, generationId),
    statusSummary: writeFunctionJson_(rootFolder, 'CUSTOMER_STATUS_SUMMARY', monthKey, 'summary.json', aggregatePayload, oldFiles.statusSummary && oldFiles.statusSummary.fileId, generationId),
    summaryCustomers: writeFunctionJson_(rootFolder, 'VISIT_SUMMARY_CUSTOMERS', monthKey, 'customers.json', customerLookupPayload, oldFiles.summaryCustomers && oldFiles.summaryCustomers.fileId, generationId)
  };

  const customerRecords = groupRecordsByCustomerHash_(records);
  const oldHistoryFiles = oldInfo.historyFiles || {};
  const historyFiles = {};
  // Preserve unaffected customer/month files and rewrite only touched customers
  // during an incremental sync. A full build (no touched list) rebuilds all shards.
  Object.keys(oldHistoryFiles).forEach(function (hash) {
    if (customerRecords[hash]) historyFiles[hash] = oldHistoryFiles[hash];
    // Obsolete files are retained until a safe post-publication cleanup pass.
  });
  const hashesToWrite = touchedHistoryHashes ? touchedHistoryHashes : Object.keys(customerRecords);
  hashesToWrite.forEach(function (hash) {
    if (!customerRecords[hash]) return;
    const oldHistory = oldHistoryFiles[hash];
    const filename = 'customer_' + hash + '.json';
    const payload = {
      schemaVersion: CV_CONFIG.CACHE_SCHEMA_VERSION,
      monthKey: monthKey,
      customerHash: hash,
      updatedAt: nowIso,
      recordCount: customerRecords[hash].length,
      records: customerRecords[hash]
    };
    historyFiles[hash] = writeFunctionJson_(
      rootFolder, 'CUSTOMER_HISTORY', monthKey, filename, payload,
      oldHistory && oldHistory.fileId, generationId
    );
  });

  return {
    recordCount: records.length,
    updatedAt: nowIso,
    lastSourceRow: records.reduce(function (max, record) { return Math.max(max, Number(record.rowNumber || 0)); }, 0),
    files: files,
    historyFiles: historyFiles
  };
}

function buildCustomerMapGroups_(records) {
  const groups = {};
  records.forEach(function (record) {
    const identity = normalizeValue_(record.customerCode || record.customerName);
    if (!identity) return;
    const key = identity + '\u001f' + normalizeValue_(displayUnitName_(record.unit));
    if (!groups[key]) groups[key] = [];
    groups[key].push(record);
  });

  return Object.keys(groups).map(function (key) {
    const visits = groups[key].sort(compareRecordsNewestFirst_);
    const latest = visits[0];
    // Prefer the newest actual visit GPS across all visits. A newer visit with
    // no GPS must not hide an older valid visit GPS behind its master fallback.
    const latestVisitGps = visits.find(function (record) { return !!record.visitCoordinates; }) || null;
    const latestMasterGps = visits.find(function (record) {
      return !!record.masterCoordinates || (!!record.coordinates && record.locationSource === 'Customer Directory');
    }) || null;
    const latestGps = latestVisitGps || latestMasterGps ||
      visits.find(function (record) { return !!record.coordinates; }) || null;
    const selectedCoordinates = latestGps
      ? (latestVisitGps ? latestVisitGps.visitCoordinates :
        (latestGps.masterCoordinates || latestGps.coordinates))
      : null;
    const latestOrder = recordOrderValue_(latest);
    const coordinateOrder = latestVisitGps ? recordOrderValue_(latestVisitGps) :
      (latestMasterGps ? 0 : (latestGps ? recordOrderValue_(latestGps) : 0));
    return {
      customerKey: key,
      customerCode: latest.customerCode,
      customerLookupKey: latest.customerCode || ('NAME:' + normalizeValue_(latest.customerName)),
      customerName: latest.customerName,
      unit: latest.unit,
      acknowledgement: latest.acknowledgement || 'Tidak diisi',
      customerStatus: latest.customerStatus || 'Tidak diisi',
      visitStatus: latest.visitStatus,
      receivable: latest.receivable,
      address: latest.address || latest.gpsAddress,
      district: latest.district,
      city: latest.city,
      province: latest.province,
      latestVisitDate: latest.visitDateText,
      latestVisitOrder: latestOrder,
      visitCount: visits.length,
      validGpsVisitCount: visits.filter(function (record) { return !!record.visitCoordinates; }).length,
      invalidGpsVisitCount: visits.filter(function (record) { return !record.visitCoordinates; }).length,
      latestInvalidGpsVisitDate: (visits.find(function (record) { return !record.visitCoordinates; }) || {}).visitDateText || '',
      latestInvalidGpsVisitOrder: (function () { const invalid = visits.find(function (record) { return !record.visitCoordinates; }); return invalid ? recordOrderValue_(invalid) : 0; })(),
      coordinates: selectedCoordinates,
      coordinateDate: latestVisitGps ? latestVisitGps.visitDateText : '',
      coordinateOrder: coordinateOrder,
      coordinateSource: latestVisitGps ? latestVisitGps.locationSource :
        (selectedCoordinates ? 'Customer Master Geocoding' : '')
    };
  });
}

function recordOrderValue_(record) {
  return Number(record.visitDateSort || 0) * 1000000 + Number(record.rowNumber || 0);
}

function buildMonthlyAggregateGroups_(records) {
  const groups = {};
  records.forEach(function (record) {
    const unit = cleanText_(record.unit) || 'Tidak diketahui';
    const acknowledgement = cleanText_(record.acknowledgement) || 'Tidak diisi';
    const customerStatus = cleanText_(record.customerStatus) || 'Tidak diisi';
    const key = [unit, acknowledgement, customerStatus].join('\u001f');
    if (!groups[key]) groups[key] = { unit: unit, acknowledgement: acknowledgement, customerStatus: customerStatus, count: 0 };
    groups[key].count++;
  });
  return Object.keys(groups).map(function (key) { return groups[key]; });
}

function customerLookupKeyForRecord_(record) {
  return record.customerCode
    ? cleanText_(record.customerCode)
    : 'NAME:' + normalizeValue_(record.customerName);
}

function groupRecordsByCustomerHash_(records) {
  const groups = {};
  records.forEach(function (record) {
    const lookupKey = customerLookupKeyForRecord_(record);
    if (!lookupKey || lookupKey === 'NAME:') return;
    const hash = customerHistoryHash_(lookupKey);
    if (!groups[hash]) groups[hash] = [];
    groups[hash].push(record);
  });
  Object.keys(groups).forEach(function (hash) { groups[hash].sort(compareRecordsNewestFirst_); });
  return groups;
}

function customerHistoryHash_(lookupKey) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(lookupKey), Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    const value = b < 0 ? b + 256 : b;
    return ('0' + value.toString(16)).slice(-2);
  }).join('');
}

function readJsonFileById_(fileId, cacheDiscriminator) {
  const cache = CacheService.getScriptCache();
  const cacheKey = 'cv_json_' + String(cacheDiscriminator || fileId).replace(/[^a-zA-Z0-9_]/g, '_').substring(0, 200);
  let content = cache.get(cacheKey);
  if (!content) {
    const file = DriveApp.getFileById(fileId);
    if (file.isTrashed()) throw new Error('JSON cache tidak ditemukan: ' + fileId);
    content = file.getBlob().getDataAsString('UTF-8');
    if (content.length < 90000) {
      try { cache.put(cacheKey, content, 300); } catch (ignore) {}
    }
  }
  return JSON.parse(content);
}

function readFunctionPayloads_(manifest, monthKeys, functionKey) {
  const result = [];
  Array.from(new Set(monthKeys || [])).forEach(function (monthKey) {
    const monthInfo = manifest.monthFiles && manifest.monthFiles[monthKey];
    const fileInfo = monthInfo && monthInfo.files ? monthInfo.files[functionKey] : null;
    if (!fileInfo || !fileInfo.fileId) return;
    const payload = readJsonFileById_(fileInfo.fileId, functionKey + '_' + monthKey + '_' + monthInfo.updatedAt);
    result.push(payload);
  });
  return result;
}

function readSingleMonthCache_(monthInfo) {
  const info = typeof monthInfo === 'string' ? { fileId: monthInfo } : monthInfo;
  const fileId = info.files && info.files.visits ? info.files.visits.fileId : info.fileId;
  if (!fileId) return [];
  const payload = readJsonFileById_(fileId, 'source_visits_' + (info.updatedAt || fileId));
  return Array.isArray(payload) ? payload : (payload.records || []);
}

function readCacheMonthRecords_(manifest, monthKeys) {
  const result = [];
  Array.from(new Set(monthKeys || [])).forEach(function (monthKey) {
    const info = (manifest.monthFiles || {})[monthKey];
    if (!info) return;
    Array.prototype.push.apply(result, readSingleMonthCache_(info));
  });
  return result;
}

function trashMonthCacheInfo_(monthInfo) {
  if (!monthInfo) return;
  const ids = [];
  Object.keys(monthInfo.files || {}).forEach(function (key) {
    if (monthInfo.files[key] && monthInfo.files[key].fileId) ids.push(monthInfo.files[key].fileId);
  });
  Object.keys(monthInfo.historyFiles || {}).forEach(function (key) {
    if (monthInfo.historyFiles[key] && monthInfo.historyFiles[key].fileId) ids.push(monthInfo.historyFiles[key].fileId);
  });
  ids.forEach(function (id) { try { DriveApp.getFileById(id).setTrashed(true); } catch (ignore) {} });
}

function buildOptionsFromRecords_(records) {
  return {
    units: uniqueSorted_(records.map(function (r) { return r.unit; })),
    acknowledgements: uniqueSorted_(records.map(function (r) { return r.acknowledgement; })),
    customerStatuses: uniqueSorted_(records.map(function (r) { return r.customerStatus; }))
  };
}

function mergeOptions_(oldOptions, newRecords) {
  const add = buildOptionsFromRecords_(newRecords);
  return {
    units: uniqueSorted_((oldOptions.units || []).concat(add.units)),
    acknowledgements: uniqueSorted_((oldOptions.acknowledgements || []).concat(add.acknowledgements)),
    customerStatuses: uniqueSorted_((oldOptions.customerStatuses || []).concat(add.customerStatuses))
  };
}

function buildFilterOptionsFromManifest_(manifest) {
  const months = Object.keys(manifest.monthFiles || {})
    .filter(function (key) { return key !== 'UNDATED'; })
    .sort().reverse().slice(0, 60).map(function (key) {
      return { value: key, label: monthLabel_(key) };
    });
  const options = manifest.options || {};
  return {
    units: uniqueSorted_((options.units || []).map(function (unit) { return displayUnitName_(unit); })),
    acknowledgements: options.acknowledgements || [],
    customerStatuses: options.customerStatuses || [],
    months: months
  };
}

// -----------------------------------------------------------------------------
// Independent section filters, aggregation, chart and markers
// -----------------------------------------------------------------------------

function normalizeSegmentFilters_(filters) {
  const map = filters.map || {};
  const chart = filters.chart || {};
  const visitSummary = filters.visitSummary || {};
  const validColorModes = ['unit', 'acknowledgement', 'customerStatus'];
  const colorBy = cleanText_(map.colorBy) || 'unit';

  return {
    map: {
      month: cleanText_(map.month) || 'ALL',
      colorBy: validColorModes.indexOf(colorBy) >= 0 ? colorBy : 'unit'
    },
    chart: {
      month: cleanText_(chart.month) || 'ALL',
      unit: cleanText_(chart.unit) || 'ALL'
    },
    visitSummary: {
      month: cleanText_(visitSummary.month) || 'ALL'
    },
    acknowledgementSummary: {
      month: cleanText_((filters.acknowledgementSummary || {}).month) || 'ALL',
      unit: cleanText_((filters.acknowledgementSummary || {}).unit) || 'ALL',
      customerStatus: cleanText_((filters.acknowledgementSummary || {}).customerStatus) || 'ALL'
    },
    statusSummary: {
      month: cleanText_((filters.statusSummary || {}).month) || 'ALL',
      unit: cleanText_((filters.statusSummary || {}).unit) || 'ALL',
      acknowledgement: cleanText_((filters.statusSummary || {}).acknowledgement) || 'ALL'
    }
  };
}

function addMonthKeysForFilter_(target, manifest, monthFilter) {
  if (monthFilter === 'ALL') {
    Object.keys(manifest.monthFiles || {}).forEach(function (key) { target[key] = true; });
    return;
  }
  if (manifest.monthFiles && manifest.monthFiles[monthFilter]) target[monthFilter] = true;
}

function filterByMonth_(records, monthFilter) {
  if (!monthFilter || monthFilter === 'ALL') return records;
  return records.filter(function (r) { return r.monthKey === monthFilter; });
}

/**
 * Presentation aliases for business-unit codes.
 * Raw source values remain unchanged in monthly JSON files; only API output and
 * displayed labels use these names. This avoids a cache rebuild.
 */
function displayUnitName_(value) {
  const raw = cleanText_(value);
  const key = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (key === 'FBLJ' || key === 'FEEDMILLBALARAJA' || key.indexOf('FBLJ') >= 0 || key.indexOf('FEEDMILLBALARAJA') >= 0) {
    return 'Feedmill Balaraja';
  }
  if (key === 'FSDA' || key === 'FEEDMILLSIDOARJO' || key.indexOf('FSDA') >= 0 || key.indexOf('FEEDMILLSIDOARJO') >= 0) {
    return 'Feedmill Sidoarjo';
  }
  return raw || 'Tidak diketahui';
}

function unitsMatch_(left, right) {
  return normalizeValue_(displayUnitName_(left)) === normalizeValue_(displayUnitName_(right));
}

function applyDimensionFilters_(records, filters) {
  filters = filters || {};
  return records.filter(function (r) {
    if (filters.unit && filters.unit !== 'ALL' && !unitsMatch_(r.unit, filters.unit)) return false;
    if (filters.acknowledgement && filters.acknowledgement !== 'ALL' && normalizeValue_(r.acknowledgement) !== normalizeValue_(filters.acknowledgement)) return false;
    if (filters.customerStatus && filters.customerStatus !== 'ALL' && normalizeValue_(r.customerStatus) !== normalizeValue_(filters.customerStatus)) return false;
    return true;
  });
}

function buildCustomerMarkers_(records) {
  const groups = new Map();
  records.forEach(function (r) {
    const key = normalizeValue_(r.customerCode || r.customerName);
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });

  const markers = [];
  let withoutGps = 0;
  groups.forEach(function (visits) {
    visits.sort(compareRecordsNewestFirst_);
    const latest = visits[0];
    const latestCoordinateRecord = visits.find(function (r) { return !!r.coordinates; });
    if (!latestCoordinateRecord) {
      withoutGps++;
      return;
    }
    markers.push({
      customerCode: latest.customerCode,
      customerLookupKey: latest.customerCode || ('NAME:' + normalizeValue_(latest.customerName)),
      customerName: latest.customerName,
      unit: displayUnitName_(latest.unit),
      acknowledgement: latest.acknowledgement || 'Tidak diisi',
      customerStatus: latest.customerStatus || 'Tidak diisi',
      visitStatus: latest.visitStatus,
      receivable: latest.receivable,
      address: latest.address || latest.gpsAddress,
      district: latest.district,
      city: latest.city,
      province: latest.province,
      latestVisitDate: latest.visitDateText,
      visitCount: visits.length,
      lat: latestCoordinateRecord.coordinates.lat,
      lng: latestCoordinateRecord.coordinates.lng,
      coordinateDate: latestCoordinateRecord.visitDateText,
      coordinateSource: latestCoordinateRecord.locationSource
    });
  });

  return { markers: markers, withoutGps: withoutGps, totalCustomers: groups.size };
}

/**
 * Trend rules:
 * - No filters: series split by Unit Usaha (e.g. F.SDA / F.BLJ).
 * - One dimension filtered: series split by the other two dimensions.
 * - Two dimensions filtered: series split by the remaining dimension.
 * - All three filtered: one total series.
 */
function buildRollingChart_(records, filters) {
  const monthKeys = getRollingMonthKeys_();
  const monthLabels = monthKeys.map(function (key) { return monthLabel_(key); });
  const active = [];
  if (filters.unit !== 'ALL') active.push('unit');
  if (filters.acknowledgement !== 'ALL') active.push('acknowledgement');
  if (filters.customerStatus !== 'ALL') active.push('customerStatus');

  let dimensions;
  if (active.length === 0) dimensions = ['unit'];
  else dimensions = ['unit', 'acknowledgement', 'customerStatus'].filter(function (field) {
    return active.indexOf(field) === -1;
  });

  const breakdownLabels = {
    unit: 'Unit Usaha',
    acknowledgement: 'Pengakuan',
    customerStatus: 'Status Pelanggan'
  };
  const breakdownLabel = dimensions.length
    ? dimensions.map(function (field) { return breakdownLabels[field]; }).join(' × ')
    : 'Total Kunjungan';
  const scopeParts = [];
  if (filters.unit !== 'ALL') scopeParts.push('Unit: ' + displayUnitName_(filters.unit));
  if (filters.acknowledgement !== 'ALL') scopeParts.push('Pengakuan: ' + filters.acknowledgement);
  if (filters.customerStatus !== 'ALL') scopeParts.push('Status: ' + filters.customerStatus);
  const scopeLabel = scopeParts.length ? scopeParts.join(' · ') : 'Semua unit dan kategori';

  const dataByGroup = {};
  const monthIndex = {};
  monthKeys.forEach(function (key, index) { monthIndex[key] = index; });

  records.forEach(function (r) {
    const index = monthIndex[r.monthKey];
    if (index === undefined) return;
    const groupLabel = dimensions.length
      ? dimensions.map(function (field) { return field === 'unit' ? displayUnitName_(r.unit) : (r[field] || 'Tidak diisi'); }).join(' · ')
      : 'Total';
    if (!dataByGroup[groupLabel]) dataByGroup[groupLabel] = monthKeys.map(function () { return 0; });
    dataByGroup[groupLabel][index]++;
  });

  const datasets = Object.keys(dataByGroup).sort().map(function (label) {
    return { label: label, data: dataByGroup[label] };
  });

  return {
    labels: monthLabels,
    monthKeys: monthKeys,
    datasets: datasets,
    breakdownLabel: breakdownLabel,
    scopeLabel: scopeLabel,
    activeFilters: active
  };
}

function getRollingMonthKeys_() {
  const currentKey = Utilities.formatDate(new Date(), CV_CONFIG.TIME_ZONE, 'yyyy-MM');
  const parts = currentKey.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const keys = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(year, month - 1 - i, 1);
    keys.push(Utilities.formatDate(d, CV_CONFIG.TIME_ZONE, 'yyyy-MM'));
  }
  return keys;
}

function buildCategorySummary_(records, field) {
  const byUnit = {};
  const categories = uniqueSorted_(records.map(function (r) { return r[field] || 'Tidak diisi'; }));
  records.forEach(function (r) {
    const unit = displayUnitName_(r.unit);
    const category = r[field] || 'Tidak diisi';
    if (!byUnit[unit]) byUnit[unit] = { total: 0, categories: {} };
    byUnit[unit].total++;
    byUnit[unit].categories[category] = (byUnit[unit].categories[category] || 0) + 1;
  });
  return { categories: categories, byUnit: byUnit };
}

// -----------------------------------------------------------------------------
// Customer history serialization
// -----------------------------------------------------------------------------

function toHistoryItem_(r) {
  return {
    sequenceNo: r.sequenceNo,
    visitId: r.visitId,
    planId: r.planId,
    visitDate: r.visitDateText,
    unit: displayUnitName_(r.unit),
    receivable: r.receivable,
    customerStatus: r.customerStatus,
    acknowledgement: r.acknowledgement,
    reason: r.reason,
    responsiblePosition: r.responsiblePosition,
    visitStatus: r.visitStatus,
    createdBy: r.createdBy,
    address: r.address,
    visitAddress: r.visitAddress || '',
    masterAddress: r.masterAddress || '',
    locationDifferences: r.locationDifferences || [],
    masterCoordinates: r.masterCoordinates || null,
    visitCoordinates: r.visitCoordinates || null,
    locationSource: r.locationSource || '',
    gpsTag: r.gpsTag,
    gpsAddress: r.gpsAddress,
    district: r.district,
    city: r.city,
    province: r.province,
    postalCode: r.postalCode,
    notes: r.notes,
    lat: r.visitCoordinates ? r.visitCoordinates.lat : null,
    lng: r.visitCoordinates ? r.visitCoordinates.lng : null,
    rowNumber: r.rowNumber
  };
}

// -----------------------------------------------------------------------------
// Utility functions
// -----------------------------------------------------------------------------

function parseCoordinates_(input) {
  const text = cleanText_(input);
  if (!text) return null;

  const candidates = [];
  const patterns = [
    /@\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/i,
    /!3d\s*(-?\d{1,2}(?:\.\d+)?)!4d\s*(-?\d{1,3}(?:\.\d+)?)/i,
    /(?:lat|latitude)\s*[:=]?\s*(-?\d{1,2}(?:\.\d+)?).*?(?:lng|lon|longitude)\s*[:=]?\s*(-?\d{1,3}(?:\.\d+)?)/i,
    /(-?\d{1,2}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)/
  ];
  patterns.forEach(function (pattern) {
    const m = text.match(pattern);
    if (m) candidates.push([Number(m[1]), Number(m[2])]);
  });

  // Indonesian decimal-comma coordinate format: -6,12345;106,12345
  const decimalComma = text.match(/(-?\d{1,2},\d+)\s*;\s*(-?\d{1,3},\d+)/);
  if (decimalComma) {
    candidates.push([Number(decimalComma[1].replace(',', '.')), Number(decimalComma[2].replace(',', '.'))]);
  }

  // Space-delimited coordinate pair, e.g. "-6.2000 106.8166".
  const spacePair = text.match(/(?:^|\s)(-?\d{1,2}\.\d+)\s+(-?\d{1,3}\.\d+)(?:\s|$)/);
  if (spacePair) candidates.push([Number(spacePair[1]), Number(spacePair[2])]);

  for (let i = 0; i < candidates.length; i++) {
    const lat = candidates[i][0];
    const lng = candidates[i][1];
    if (!isFinite(lat) || !isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;

    // The supplied sample -0.001203, -0.000156 is a likely placeholder near Null Island.
    // Keep the visit record, but do not use near-(0,0) coordinates as a map marker.
    const tolerance = Number(CV_CONFIG.GPS_NULL_ISLAND_TOLERANCE_DEGREES || 0);
    if (tolerance > 0 && Math.abs(lat) <= tolerance && Math.abs(lng) <= tolerance) continue;

    return { lat: lat, lng: lng };
  }
  return null;
}

/** Parse numeric or localized currency-like values to a number for JSON storage. */
function parseReceivableAmount_(rawValue, displayValue) {
  if (typeof rawValue === 'number' && isFinite(rawValue)) return rawValue;
  const source = cleanText_(displayValue !== '' && displayValue !== null && displayValue !== undefined ? displayValue : rawValue);
  if (!source) return '';

  let text = source.replace(/\u00a0/g, ' ').trim();
  const negativeByParentheses = /^\(.*\)$/.test(text);
  text = text.replace(/[()]/g, '').replace(/[^0-9,\.\-]/g, '');
  if (!text || !/\d/.test(text)) return source;

  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // The last punctuation is the decimal separator; the other is a thousands separator.
    if (lastComma > lastDot) text = text.replace(/\./g, '').replace(',', '.');
    else text = text.replace(/,/g, '');
  } else if (lastComma >= 0) {
    if (/^-?\d{1,3}(,\d{3})+$/.test(text)) text = text.replace(/,/g, '');
    else text = text.replace(',', '.');
  } else if (lastDot >= 0) {
    if (/^-?\d{1,3}(\.\d{3})+$/.test(text)) text = text.replace(/\./g, '');
  }

  const amount = Number(text);
  if (!isFinite(amount)) return source;
  return negativeByParentheses ? -Math.abs(amount) : amount;
}

function parseDate_(value) {
  if (value === null || value === undefined || value === '') return null;
  let date = null;

  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    date = value;
  } else if (typeof value === 'number' && isFinite(value)) {
    // Google Sheets serial date number.
    date = new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86400000));
  } else {
    const text = cleanText_(value);
    let m = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (m) {
      date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    } else {
      m = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
      if (m) date = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
      else {
        const guess = new Date(text);
        if (!isNaN(guess.getTime())) date = guess;
      }
    }
  }

  if (!date || isNaN(date.getTime())) return null;
  const key = Utilities.formatDate(date, CV_CONFIG.TIME_ZONE, 'yyyy-MM-dd');
  return {
    key: key,
    monthKey: key.substring(0, 7),
    display: Utilities.formatDate(date, CV_CONFIG.TIME_ZONE, 'dd MMM yyyy'),
    sortValue: Number(key.replace(/-/g, ''))
  };
}

function compareRecordsNewestFirst_(a, b) {
  if (a.visitDateSort !== b.visitDateSort) return b.visitDateSort - a.visitDateSort;
  return b.rowNumber - a.rowNumber;
}

function normalizeHeader_(value) {
  return cleanText_(value).toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function normalizeValue_(value) {
  return cleanText_(value).toLowerCase().replace(/\s+/g, ' ');
}

function cleanText_(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\u00a0/g, ' ').trim();
}

function uniqueSorted_(values) {
  const map = {};
  values.forEach(function (value) {
    const text = cleanText_(value);
    if (text) map[text] = true;
  });
  return Object.keys(map).sort(function (a, b) { return a.localeCompare(b, 'id'); });
}

function monthLabel_(monthKey) {
  const parts = monthKey.split('-');
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return names[Number(parts[1]) - 1] + ' ' + parts[0];
}

function columnLetter_(column) {
  let temp = column;
  let letter = '';
  while (temp > 0) {
    const rem = (temp - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    temp = Math.floor((temp - rem) / 26);
  }
  return letter;
}