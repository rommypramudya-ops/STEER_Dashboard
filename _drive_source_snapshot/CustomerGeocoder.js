/**
 * CUSTOMER DIRECTORY GEOCODER
 * Isolated module for the "List All Customers Handled by Unit" sheet.
 * Uses the built-in Google Maps Geocoder and a dedicated cache sheet.
 *
 * Coordinates are only generated when missing, or when a previously
 * geocoded address changes. Existing manually entered coordinates are kept.
 */

const CG_CONFIG = Object.freeze({
  SPREADSHEET_ID: '1VSygqiuAWKSPkjVQ5VLoLXbFZiETAllh8vNnJp3YTfU',
  SHEET_NAME: 'List All Customers Handled by Unit',
  CACHE_SHEET_NAME: '_CG_GEOCODE_CACHE',
  BATCH_SIZE: 20,
  DELAY_MS: 700,
  CACHE_VERSION: 'CG_V1',
  COUNTRY: 'Indonesia',
  TIME_ZONE: 'Asia/Jakarta',
  ACTIVE_START_HOUR: 0,
  ACTIVE_END_HOUR: 6,
  TRIGGER_MINUTES: 10
});

const CG_HEADERS = Object.freeze({
  unit: ['UNIT', 'UNIT USAHA', 'BUSINESS UNIT'],
  code: ['CUSTOMER CODE', 'KODE PELANGGAN', 'KODE CUSTOMER'],
  name: ['CUSTOMER NAME', 'NAMA PELANGGAN', 'NAMA CUSTOMER'],
  address: ['ALAMAT', 'ADDRESS', 'CUSTOMER ADDRESS'],
  area: ['AREA', 'KOTA', 'KABUPATEN', 'KAB/KOTA'],
  province: ['PROVINSI', 'PROVINCE'],
  latitude: ['LATITUDE', 'LAT', 'GARIS LINTANG'],
  longitude: ['LONGITUDE', 'LONG', 'LNG', 'LON', 'GARIS BUJUR']
});

const CG_META_HEADERS = [
  'GEO_STATUS',
  'GEO_SOURCE_ADDRESS',
  'GEO_FORMATTED_ADDRESS',
  'GEO_UPDATED_AT',
  'GEO_ERROR'
];

/** Adds a separate menu; called by the dashboard's existing onOpen(). */
function CG_addMenu_() {
  SpreadsheetApp.getUi()
    .createMenu('Customer Geocoder')
    .addItem('1. Setup geocoder', 'CG_setup')
    .addItem('2. Test address samples', 'CG_testAddress')
    .addSeparator()
    .addItem('3. Process next batch (20)', 'CG_runBatchFromMenu')
    .addItem('4. Retry NOT_FOUND / ERROR', 'CG_retryFailed')
    .addSeparator()
    .addItem('5. Enable nightly auto (00:00–06:00 WIB)', 'CG_startAuto')
    .addItem('6. Stop auto batch', 'CG_stopAuto')
    .addToUi();
}

/** Creates coordinate/metadata columns and the dedicated cache sheet. */
function CG_setup() {
  const ui = SpreadsheetApp.getUi();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    ui.alert('Proses dashboard/geocoder lain sedang berjalan. Coba kembali beberapa saat lagi.');
    return;
  }
  try {
    const sheet = CG_getTargetSheet_();
    const cols = CG_ensureColumns_(sheet);
    CG_getCacheSheet_();
    // Setup is intentionally manual-only. Users can explicitly enable nightly automation from the sheet menu.
    CG_stopAuto_();
    ui.alert(
      'GEOCODER READY\n\n' +
      'Target: ' + CG_CONFIG.SHEET_NAME + '\n' +
      'Address: ' + CG_columnLetter_(cols.address) + '\n' +
      'Latitude: ' + CG_columnLetter_(cols.latitude) + '\n' +
      'Longitude: ' + CG_columnLetter_(cols.longitude) + '\n\n' +
      'Geocoding berjalan melalui menu Google Sheets. Automatic batch tidak aktif secara default.'
    );
  } finally {
    lock.releaseLock();
  }
}

/** Displays up to ten address/query samples without making Maps requests. */
function CG_testAddress() {
  const ui = SpreadsheetApp.getUi();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    ui.alert('Proses dashboard/geocoder lain sedang berjalan. Coba kembali beberapa saat lagi.');
    return;
  }
  try {
    const sheet = CG_getTargetSheet_();
    const cols = CG_ensureColumns_(sheet);
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) {
      ui.alert('Belum ada data pelanggan.');
      return;
    }
    const rows = sheet.getRange(2, 1, Math.min(10, lastRow - 1), sheet.getLastColumn()).getDisplayValues();
    const lines = rows.map(function(row, i) {
      const address = CG_cleanAddress_(row[cols.address - 1]);
      const query = CG_buildQuery_(address, row[cols.area - 1], row[cols.province - 1]);
      return (i + 2) + '. ' + (query || '[ALAMAT KOSONG / TIDAK VALID]');
    });
    ui.alert('SAMPLE GEOCODING QUERY\n\n' + lines.join('\n'));
  } finally {
    lock.releaseLock();
  }
}

/** Menu wrapper: runs one batch and shows its result. */
function CG_runBatchFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const result = CG_processBatch_();
  if (result.busy) {
    ui.alert('GEOCODER SEDANG BERJALAN\n\nBatch lain masih memproses data. Coba kembali setelah proses selesai.');
    return;
  }
  ui.alert(
    'BATCH SELESAI\n\n' +
    'Diproses: ' + result.processed + '\n' +
    'Berhasil: ' + result.success + '\n' +
    'Tidak ditemukan: ' + result.notFound + '\n' +
    'Dilewati: ' + result.skipped + '\n' +
    'Error: ' + result.errors + '\n' +
    'Sisa kandidat: ' + result.remaining
  );
}

function CG_isOwnTrigger_(event) {
  const triggerUid = event && String(event.triggerUid || '');
  if (!triggerUid) return false;
  return ScriptApp.getProjectTriggers().some(function(trigger) {
    return trigger.getHandlerFunction() === 'CG_autoGeocodeBatch' &&
      String(trigger.getUniqueId()) === triggerUid;
  });
}

/** Trigger entry point; geocoding is allowed only during the configured Jakarta-time window. */
function CG_autoGeocodeBatch(e) {
  if (!CG_isOwnTrigger_(e)) return;
  const localHour = Number(Utilities.formatDate(new Date(), CG_CONFIG.TIME_ZONE, 'H'));
  if (localHour < CG_CONFIG.ACTIVE_START_HOUR || localHour >= CG_CONFIG.ACTIVE_END_HOUR) return;
  CG_processBatch_();
}

/** Processes at most BATCH_SIZE eligible rows. Safe to run repeatedly. */
function CG_processBatch_() {
  // Share the script lock with dashboard sync/snapshot jobs. This prevents
  // the map snapshot from reading latitude/longitude halfway through a write.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    return { processed: 0, success: 0, notFound: 0, skipped: 0, errors: 0, remaining: -1, busy: true };
  }

  try {
    const sheet = CG_getTargetSheet_();
    const cols = CG_ensureColumns_(sheet);
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) {
      return { processed: 0, success: 0, notFound: 0, skipped: 0, errors: 0, remaining: 0 };
    }

    const width = sheet.getLastColumn();
    const sourceRange = sheet.getRange(2, 1, lastRow - 1, width);
    const rawValues = sourceRange.getValues();
    const displayValues = sourceRange.getDisplayValues();
    const cache = CG_loadCache_();
    const pendingWrites = [];
    const pendingCacheEntries = [];
    const stats = { processed: 0, success: 0, notFound: 0, skipped: 0, errors: 0, remaining: 0 };

    for (let i = 0; i < displayValues.length; i++) {
      const row = displayValues[i];
      const rowNumber = i + 2;
      const address = CG_cleanAddress_(row[cols.address - 1]);
      if (!address) {
        stats.skipped++;
        continue;
      }

      const query = CG_buildQuery_(address, row[cols.area - 1], row[cols.province - 1]);
      const status = String(row[cols.status - 1] || '').trim().toUpperCase();
      const sourceAddress = String(row[cols.sourceAddress - 1] || '').trim();
      const lat = String(row[cols.latitude - 1] || '').trim();
      const lng = String(row[cols.longitude - 1] || '').trim();

      // Preserve manually entered coordinates. Re-geocode only rows managed by this module
      // when their source address changes or when coordinates are missing.
      if (lat && lng && status !== 'OK' && status !== 'RETRY') {
        stats.skipped++;
        continue;
      }
      if (status === 'OK' && sourceAddress === query && lat && lng) {
        stats.skipped++;
        continue;
      }
      if ((status === 'NOT_FOUND' || status === 'ERROR') && sourceAddress === query) {
        stats.skipped++;
        continue;
      }

      if (stats.processed >= CG_CONFIG.BATCH_SIZE) {
        stats.remaining++;
        continue;
      }

      const cacheKey = CG_cacheKey_(query);
      let result = status !== 'RETRY' ? cache[cacheKey] : null;

      if (!result) {
        try {
          result = CG_geocode_(query, address);
        } catch (error) {
          result = {
            status: 'ERROR',
            lat: '',
            lng: '',
            formatted: '',
            error: String(error && error.message ? error.message : error)
          };
        }
        if (result.status !== 'ERROR') {
          cache[cacheKey] = result;
          pendingCacheEntries.push([
            cacheKey, query, result.status, result.lat || '', result.lng || '',
            result.formatted || '', result.error || '', new Date()
          ]);
        }
        Utilities.sleep(CG_CONFIG.DELAY_MS);
      }

      pendingWrites.push({ rowNumber: rowNumber, query: query, result: result });
      stats.processed++;
      if (result.status === 'OK') stats.success++;
      else if (result.status === 'NOT_FOUND') stats.notFound++;
      else stats.errors++;
    }

    // Batch the sheet mutations after geocoding. The original typed cell values
    // are retained for rows skipped between processed rows.
    CG_writeBatchResults_(sheet, cols, pendingWrites, rawValues, 2);

    // Persist all cache entries in one range write instead of one appendRow per address.
    if (pendingCacheEntries.length) {
      const cacheSheet = CG_getCacheSheet_();
      cacheSheet.getRange(
        cacheSheet.getLastRow() + 1,
        1,
        pendingCacheEntries.length,
        8
      ).setValues(pendingCacheEntries);
    }

    // stats.remaining was counted during the first scan, so no second full-sheet read is needed.

    return stats;
  } finally {
    lock.releaseLock();
  }
}

/** Reopens failed rows for one explicit retry; cached NOT_FOUND is bypassed. */
function CG_retryFailed() {
  const ui = SpreadsheetApp.getUi();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    ui.alert('Proses dashboard/geocoder lain sedang berjalan. Coba kembali beberapa saat lagi.');
    return;
  }
  try {
    const sheet = CG_getTargetSheet_();
    const cols = CG_ensureColumns_(sheet);
    const lastRow = sheet.getLastRow();
    let count = 0;
    if (lastRow >= 2) {
      const range = sheet.getRange(2, cols.status, lastRow - 1, 1);
      const statuses = range.getDisplayValues();
      statuses.forEach(function(row) {
        const status = String(row[0] || '').trim().toUpperCase();
        if (status === 'NOT_FOUND' || status === 'ERROR') {
          row[0] = 'RETRY';
          count++;
        }
      });
      if (count) range.setValues(statuses);
    }
    ui.alert(count + ' baris disiapkan untuk retry. Jalankan "Process next batch" untuk memprosesnya.');
  } finally {
    lock.releaseLock();
  }
}

/** Enables a persistent 10-minute trigger; geocoding itself is restricted to 00:00–06:00 WIB. */
function CG_startAuto() {
  const ui = SpreadsheetApp.getUi();
  CG_installNightlyAutomation_();
  ui.alert('Nightly auto geocoding aktif. Batch maksimal 20 alamat berjalan setiap 10 menit hanya pukul 00:00–06:00 WIB. Di luar jam tersebut trigger tidak melakukan geocoding.');
}

function CG_installNightlyAutomation_() {
  CG_stopAuto_();
  ScriptApp.newTrigger('CG_autoGeocodeBatch')
    .timeBased()
    .everyMinutes(CG_CONFIG.TRIGGER_MINUTES)
    .create();
}

/** User-facing stop action. */
function CG_stopAuto() {
  const ui = SpreadsheetApp.getUi();
  CG_stopAuto_();
  ui.alert('Nightly auto geocoding dihentikan.');
}

/** Internal trigger cleanup. */
function CG_stopAuto_() {
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === 'CG_autoGeocodeBatch') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

function CG_getTargetSheet_() {
  const ss = SpreadsheetApp.openById(CG_CONFIG.SPREADSHEET_ID);
  const sheet = ss.getSheetByName(CG_CONFIG.SHEET_NAME);
  if (!sheet) throw new Error('Sheet "' + CG_CONFIG.SHEET_NAME + '" tidak ditemukan.');
  return sheet;
}

/** Ensures LATITUDE/LONGITUDE immediately follow PROVINSI; metadata follows the data columns. */
function CG_ensureColumns_(sheet) {
  let headers = CG_getHeaders_(sheet);
  const province = CG_findHeader_(headers, CG_HEADERS.province, true);
  let latitude = CG_findHeader_(headers, CG_HEADERS.latitude, false);
  let longitude = CG_findHeader_(headers, CG_HEADERS.longitude, false);

  if (!latitude && !longitude) {
    sheet.insertColumnsAfter(province, 2);
    sheet.getRange(1, province + 1, 1, 2).setValues([['LATITUDE', 'LONGITUDE']]);
  } else if (!latitude) {
    sheet.insertColumnBefore(longitude);
    sheet.getRange(1, longitude, 1, 1).setValue('LATITUDE');
  } else if (!longitude) {
    sheet.insertColumnAfter(latitude);
    sheet.getRange(1, latitude + 1, 1, 1).setValue('LONGITUDE');
  }

  headers = CG_getHeaders_(sheet);
  const required = {
    address: CG_findHeader_(headers, CG_HEADERS.address, true),
    area: CG_findHeader_(headers, CG_HEADERS.area, false),
    province: CG_findHeader_(headers, CG_HEADERS.province, true),
    latitude: CG_findHeader_(headers, CG_HEADERS.latitude, true),
    longitude: CG_findHeader_(headers, CG_HEADERS.longitude, true)
  };

  CG_META_HEADERS.forEach(function(header) {
    if (!CG_findHeader_(headers, [header], false)) {
      sheet.getRange(1, sheet.getLastColumn() + 1).setValue(header);
      headers = CG_getHeaders_(sheet);
    }
  });

  required.status = CG_findHeader_(headers, ['GEO_STATUS'], true);
  required.sourceAddress = CG_findHeader_(headers, ['GEO_SOURCE_ADDRESS'], true);
  required.formatted = CG_findHeader_(headers, ['GEO_FORMATTED_ADDRESS'], true);
  required.updated = CG_findHeader_(headers, ['GEO_UPDATED_AT'], true);
  required.error = CG_findHeader_(headers, ['GEO_ERROR'], true);
  return required;
}

function CG_getHeaders_(sheet) {
  const width = Math.max(sheet.getLastColumn(), 1);
  return sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
}

function CG_findHeader_(headers, aliases, required) {
  const normalized = headers.map(CG_normalizeHeader_);
  for (let i = 0; i < aliases.length; i++) {
    const index = normalized.indexOf(CG_normalizeHeader_(aliases[i]));
    if (index >= 0) return index + 1;
  }
  if (required) throw new Error('Header wajib tidak ditemukan: ' + aliases.join(' / '));
  return 0;
}

function CG_normalizeHeader_(value) {
  return String(value || '').toLowerCase().trim().replace(/[\s_-]+/g, '');
}

function CG_cleanAddress_(value) {
  let text = String(value || '').replace(/<br\s*\/?>/gi, ', ').replace(/<[^>]*>/g, ' ');
  text = text.replace(/\r\n|\r|\n/g, ', ').replace(/\s+/g, ' ').trim();
  text = text.replace(/\s*,\s*/g, ', ').replace(/(?:,\s*){2,}/g, ', ').replace(/^,\s*|,\s*$/g, '');
  text = text.replace(/\bJalan\b/gi, 'Jl').replace(/\bJln\b/gi, 'Jl');
  const invalid = ['', '#n/a', '#na', '#ref!', '#value!', 'n/a', 'na', 'null', 'undefined', 'none', '0', '-', '--', '---'];
  return invalid.indexOf(text.toLowerCase()) >= 0 ? '' : text;
}

function CG_buildQuery_(address, area, province) {
  if (!address) return '';
  const parts = [address, area, province, CG_CONFIG.COUNTRY]
    .map(function(value) { return String(value || '').trim(); })
    .filter(function(value, index, array) {
      return value && array.findIndex(function(other) {
        return other.toLowerCase() === value.toLowerCase();
      }) === index;
    });
  return parts.join(', ');
}

function CG_geocode_(query, cleanAddress) {
  const response = Maps.newGeocoder().setLanguage('id').setRegion('id').geocode(query);
  if (!response || !response.results || !response.results.length) {
    return { status: 'NOT_FOUND', lat: '', lng: '', formatted: '', error: '' };
  }
  const match = response.results[0];
  const location = match.geometry && match.geometry.location;
  if (!location || !isFinite(Number(location.lat)) || !isFinite(Number(location.lng))) {
    return { status: 'NOT_FOUND', lat: '', lng: '', formatted: '', error: '' };
  }
  const lat = Number(location.lat);
  const lng = Number(location.lng);
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || (Math.abs(lat) <= 0.01 && Math.abs(lng) <= 0.01)) {
    return { status: 'NOT_FOUND', lat: '', lng: '', formatted: '', error: 'Koordinat tidak valid atau berada di sekitar Null Island.' };
  }
  return {
    status: 'OK',
    lat: lat,
    lng: lng,
    formatted: match.formatted_address || '',
    error: ''
  };
}

function CG_writeBatchResults_(sheet, cols, pendingWrites, originalValues, firstDataRow) {
  if (!pendingWrites || !pendingWrites.length) return;

  // Keep each write span small. If eligible addresses are far apart, create
  // separate row groups instead of rewriting thousands of skipped rows.
  const groups = [];
  pendingWrites.forEach(function (item) {
    const current = groups.length ? groups[groups.length - 1] : null;
    if (!current || item.rowNumber - current.lastRow > 4) {
      groups.push({ firstRow: item.rowNumber, lastRow: item.rowNumber, items: [item] });
    } else {
      current.lastRow = item.rowNumber;
      current.items.push(item);
    }
  });

  groups.forEach(function (group) {
    const firstRow = group.firstRow;
    const lastRow = group.lastRow;
    const rowCount = lastRow - firstRow + 1;
    const coordinateLatitude = [];
    const coordinateLongitude = [];
    const statuses = [];
    const sourceAddresses = [];
    const formattedAddresses = [];
    const updatedAt = [];
    const errors = [];

    for (let rowNumber = firstRow; rowNumber <= lastRow; rowNumber++) {
      const original = originalValues[rowNumber - firstDataRow] || [];
      coordinateLatitude.push([original[cols.latitude - 1]]);
      coordinateLongitude.push([original[cols.longitude - 1]]);
      statuses.push([original[cols.status - 1]]);
      sourceAddresses.push([original[cols.sourceAddress - 1]]);
      formattedAddresses.push([original[cols.formatted - 1]]);
      updatedAt.push([original[cols.updated - 1]]);
      errors.push([original[cols.error - 1]]);
    }

    group.items.forEach(function (item) {
      const offset = item.rowNumber - firstRow;
      const result = item.result || {};
      coordinateLatitude[offset][0] = result.status === 'OK' ? result.lat : '';
      coordinateLongitude[offset][0] = result.status === 'OK' ? result.lng : '';
      statuses[offset][0] = result.status || 'ERROR';
      sourceAddresses[offset][0] = item.query || '';
      formattedAddresses[offset][0] = result.formatted || '';
      updatedAt[offset][0] = new Date();
      errors[offset][0] = result.error || '';
    });

    // Write latitude and longitude independently: older sheets may have these
    // columns separated by other fields, so never assume adjacency.
    sheet.getRange(firstRow, cols.latitude, rowCount, 1).setValues(coordinateLatitude);
    sheet.getRange(firstRow, cols.longitude, rowCount, 1).setValues(coordinateLongitude);
    sheet.getRange(firstRow, cols.status, rowCount, 1).setValues(statuses);
    sheet.getRange(firstRow, cols.sourceAddress, rowCount, 1).setValues(sourceAddresses);
    sheet.getRange(firstRow, cols.formatted, rowCount, 1).setValues(formattedAddresses);
    sheet.getRange(firstRow, cols.updated, rowCount, 1).setValues(updatedAt);
    sheet.getRange(firstRow, cols.error, rowCount, 1).setValues(errors);
  });
}
function CG_cacheKey_(query) {
  return CG_CONFIG.CACHE_VERSION + '|' + String(query).toLowerCase().replace(/\s+/g, ' ').trim();
}

function CG_getCacheSheet_() {
  const ss = SpreadsheetApp.openById(CG_CONFIG.SPREADSHEET_ID);
  let sheet = ss.getSheetByName(CG_CONFIG.CACHE_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CG_CONFIG.CACHE_SHEET_NAME);
    sheet.appendRow(['CACHE_KEY', 'QUERY', 'STATUS', 'LATITUDE', 'LONGITUDE', 'FORMATTED_ADDRESS', 'ERROR', 'UPDATED_AT']);
  }
  return sheet;
}

function CG_loadCache_() {
  const sheet = CG_getCacheSheet_();
  const lastRow = sheet.getLastRow();
  const cache = {};
  if (lastRow < 2) return cache;
  const rows = sheet.getRange(2, 1, lastRow - 1, 8).getValues();
  rows.forEach(function(row) {
    const key = String(row[0] || '');
    if (!key) return;
    cache[key] = {
      status: String(row[2] || ''),
      lat: row[3],
      lng: row[4],
      formatted: row[5] || '',
      error: row[6] || ''
    };
  });
  return cache;
}

function CG_columnLetter_(column) {
  let value = column;
  let letter = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    letter = String.fromCharCode(65 + remainder) + letter;
    value = Math.floor((value - remainder) / 26);
  }
  return letter;
}
