#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const ROOT = path.resolve(__dirname, '..');
const failures = [];
const checks = [];

function pass(label) {
  checks.push(label);
  console.log('PASS  ' + label);
}

function fail(label, error) {
  failures.push({ label, error: String(error && error.message ? error.message : error) });
  console.error('FAIL  ' + label + ': ' + failures[failures.length - 1].error);
}

function readProjectFile(relativePath) {
  const fullPath = path.join(ROOT, relativePath);
  if (!fs.existsSync(fullPath)) throw new Error('Required file not found: ' + relativePath);
  return fs.readFileSync(fullPath, 'utf8');
}

function checkJavaScript(source, filename, label) {
  try {
    new vm.Script(source, { filename });
    pass(label);
  } catch (error) {
    fail(label, error);
  }
}

let backend = '';
let geocoder = '';
let html = '';

try {
  backend = readProjectFile('Code.gs');
  checkJavaScript(backend, 'Code.gs', 'Apps Script backend syntax');
} catch (error) {
  fail('Apps Script backend syntax', error);
}


try {
  geocoder = readProjectFile('CustomerGeocoder.gs');
  checkJavaScript(geocoder, 'CustomerGeocoder.gs', 'Customer geocoder Apps Script syntax');
} catch (error) {
  fail('Customer geocoder Apps Script syntax', error);
}

try {
  html = readProjectFile('Index.html');
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  const inlineScripts = scriptTags.filter((match) => {
    const attributes = match[1] || '';
    const type = (attributes.match(/\btype\s*=\s*["']([^"']+)["']/i) || [])[1] || 'text/javascript';
    return !/\bsrc\s*=/i.test(attributes) &&
      /^(text|application)\/(javascript|ecmascript)$/i.test(type.trim());
  });

  if (inlineScripts.length === 0) {
    throw new Error('No inline JavaScript block found in Index.html.');
  }

  inlineScripts.forEach((match, index) => {
    checkJavaScript(match[2], 'Index.html:inline-script-' + (index + 1), 'Index.html inline JavaScript #' + (index + 1));
  });
} catch (error) {
  fail('Index.html inline JavaScript extraction', error);
}

try {
  const manifest = JSON.parse(readProjectFile('appsscript.json'));
  if (manifest.runtimeVersion !== 'V8') throw new Error('Apps Script runtime must be V8.');
  pass('Apps Script manifest JSON and V8 runtime');
} catch (error) {
  fail('Apps Script manifest', error);
}

if (backend) {
  try {
    const sandbox = {};
    vm.runInNewContext(backend, sandbox, { timeout: 5000, filename: 'Code.gs:runtime-tests' });
    const tagGps = sandbox.parseCoordinates_('-6.214914, 106.502303');
    assert.deepEqual(JSON.parse(JSON.stringify(tagGps)), { lat: -6.214914, lng: 106.502303 });
    assert.equal(sandbox.parseCoordinates_('-0.001203, -0.000156'), null,
      'Near-(0,0) placeholder must not become a valid marker.');
    assert.equal(sandbox.parseCoordinates_('91.0000, 106.5000'), null,
      'Out-of-range latitude must be rejected.');

    const master = { lat: -6.214914, lng: 106.502303 };
    const farVisit = { visitCoordinates: { lat: -6.214914, lng: 106.503303 } };
    const farDiff = sandbox.compareVisitLocationWithMaster_(farVisit, {
      address: 'Jl. Mawar', coordinates: master
    });
    assert.ok(farDiff.some((item) => item.field === 'Koordinat GPS' && item.distanceMeters > 50),
      'Coordinate discrepancy over 50m must be recorded.');
    const nearVisit = { visitCoordinates: { lat: -6.214914, lng: 106.502503 } };
    const nearDiff = sandbox.compareVisitLocationWithMaster_(nearVisit, {
      address: 'Jl. Mawar', coordinates: master
    });
    assert.equal(nearDiff.some((item) => item.field === 'Koordinat GPS'), false,
      'Coordinate drift at or below 50m must not be reported.');

    const olderVisit = {
      customerCode: 'C001', customerName: 'Customer A', unit: 'FBLJ',
      visitDateSort: 202611200000, rowNumber: 10, visitDateText: '20 Nov 2026',
      visitCoordinates: { lat: -6.300000, lng: 106.900000 },
      masterCoordinates: master, coordinates: { lat: -6.300000, lng: 106.900000 },
      locationSource: 'Tag GPS', visitCount: 1
    };
    const newerWithoutGps = {
      customerCode: 'C001', customerName: 'Customer A', unit: 'FBLJ',
      visitDateSort: 202612020000, rowNumber: 20, visitDateText: '02 Dec 2026',
      visitCoordinates: null, masterCoordinates: master, coordinates: master,
      locationSource: 'Customer Directory', visitCount: 1
    };
    const oldMap = sandbox.buildCustomerMapGroups_([olderVisit]);
    const newMap = sandbox.buildCustomerMapGroups_([newerWithoutGps]);
    const mergedMap = sandbox.mergeMapShardPayloads_([
      { totalVisits: 1, customers: oldMap },
      { totalVisits: 1, customers: newMap }
    ]);
    assert.equal(mergedMap.customers[0].coordinates.lat, -6.3,
      'Older valid visit GPS must remain preferred over a newer visit with only master fallback.');
    assert.equal(mergedMap.customers[0].coordinateSource, 'Tag GPS');
    pass('Runtime GPS parser, Null Island rejection, 50m discrepancy threshold and cross-month latest-visit GPS precedence');
  } catch (error) {
    fail('Runtime GPS and map behavior tests', error);
  }
}

if (backend) {
  const requiredLocationLogic = [
    'record.visitCoordinates = tagCoordinates || addressCoordinates || null;',
    'record.masterCoordinates = directoryCoordinates || null;',
    'calculateCoordinateDistanceMeters_',
    'GPS_NULL_ISLAND_TOLERANCE_DEGREES: 0.01',
    'const latestVisitGps = visits.find(function (record) { return !!record.visitCoordinates; }) || null;',
    'coordinateSource: latestVisitGps ? latestVisitGps.locationSource'
  ];
  const missingLocationLogic = requiredLocationLogic.filter((snippet) => !backend.includes(snippet));
  if (missingLocationLogic.length) {
    fail('Visit GPS and master coordinate precedence', 'Missing coordinate handling: ' + missingLocationLogic.join(' | '));
  } else {
    pass('Visit GPS/master coordinate separation, distance comparison and latest valid visit GPS precedence');
  }
}

if (backend && geocoder) {
  const geocoderFunctions = [
    'CG_addMenu_',
    'CG_setup',
    'CG_testAddress',
    'CG_runBatchFromMenu',
    'CG_processBatch_',
    'CG_retryFailed',
    'CG_startAuto',
    'CG_installNightlyAutomation_',
    'CG_autoGeocodeBatch',
    'CG_stopAuto'
  ];
  const missingGeocoderFunctions = geocoderFunctions.filter((name) =>
    !new RegExp('function\\s+' + name + '\\s*\\(').test(geocoder)
  );
  if (missingGeocoderFunctions.length) {
    fail('Customer geocoder feature contract', 'Missing function(s): ' + missingGeocoderFunctions.join(', '));
  } else if (!backend.includes('CG_addMenu_();')) {
    fail('Customer geocoder menu integration', 'The existing spreadsheet onOpen() does not register the geocoder menu.');
  } else if (!geocoder.includes("SHEET_NAME: 'List All Customers Handled by Unit'")) {
    fail('Customer geocoder target sheet', 'Geocoder target sheet is not configured correctly.');
  } else if (!geocoder.includes("ACTIVE_START_HOUR: 0") || !geocoder.includes("ACTIVE_END_HOUR: 6") ||
             !geocoder.includes("CG_stopAuto_();") ||
             !geocoder.includes("addItem('5. Enable nightly auto (00:00–06:00 WIB)', 'CG_startAuto')")) {
    fail('Customer geocoder manual-first contract', 'Geocoder setup must remain manual by default, with optional user-enabled nightly automation.');
  } else {
    pass('Customer geocoder manual-first and optional nightly schedule contract');
  }
}

if (backend) {
  const privateHelpers = [
    'getDashboardData_',
    'getAcknowledgementSummarySegmentData_',
    'getStatusSummarySegmentData_',
    'getAcknowledgementSummarySegmentDataLegacy_',
    'getStatusSummarySegmentDataLegacy_',
    'diagnoseSource_',
    'diagnoseJsonCache_',
    'rebuildJsonCache_',
    'syncSourceToJsonCacheAdmin_',
    'getCustomerHistory_'
  ];
  const missingPrivateHelpers = privateHelpers.filter((name) =>
    !new RegExp('function\\s+' + name + '\\s*\\(').test(backend)
  );
  const exposedHelpers = [
    'getDashboardData',
    'getAcknowledgementSummarySegmentData',
    'getStatusSummarySegmentData',
    'diagnoseSource',
    'diagnoseJsonCache',
    'rebuildJsonCache',
    'syncSourceToJsonCache',
    'getCustomerHistory'
  ].filter((name) => new RegExp('function\\s+' + name + '\\s*\\(').test(backend));
  if (missingPrivateHelpers.length || exposedHelpers.length) {
    fail('Apps Script client-callable surface', 'Missing private helpers: ' +
      missingPrivateHelpers.join(', ') + '; still publicly exposed: ' + exposedHelpers.join(', '));
  } else {
    pass('Apps Script maintenance and legacy helpers are private from google.script.run');
  }

  const declaredFunctions = [...backend.matchAll(/^\s*function\s+([A-Za-z0-9_$]+)\s*\(/gm)].map((match) => match[1]);
  const duplicateFunctions = [...new Set(declaredFunctions.filter((name, index) => declaredFunctions.indexOf(name) !== index))];
  if (duplicateFunctions.length) {
    fail('Backend function declarations', 'Duplicate function names: ' + duplicateFunctions.join(', '));
  } else {
    pass('Backend function declarations are unique');
  }

  const summaryEndpointStart = backend.indexOf('function getVisitSummaryCustomers(filters)');
  const summaryEndpointEnd = backend.indexOf('\nfunction refreshDashboardData(', summaryEndpointStart);
  const summaryEndpoint = summaryEndpointStart >= 0 && summaryEndpointEnd >= 0
    ? backend.slice(summaryEndpointStart, summaryEndpointEnd)
    : '';
  if (!summaryEndpoint.includes('LockService.getScriptLock()') ||
      !summaryEndpoint.includes('lock.tryLock(30000)') ||
      !summaryEndpoint.includes('lock.releaseLock()')) {
    fail('Summary-index manifest concurrency', 'Lazy summary-index writes must share the script lock with source sync and snapshot jobs.');
  } else {
    pass('Summary-index manifest writes are serialized');
  }

  const manifestSaveStart = backend.indexOf('function saveCacheManifest_');
  const manifestSaveEnd = backend.indexOf('\nfunction ', manifestSaveStart + 10);
  const manifestSave = manifestSaveStart >= 0 && manifestSaveEnd >= 0
    ? backend.slice(manifestSaveStart, manifestSaveEnd)
    : '';
  if (!backend.includes("const cacheKey = 'cv_manifest_v' + CV_CONFIG.CACHE_SCHEMA_VERSION;") ||
      !backend.includes('const cached = cache.get(cacheKey)') ||
      !backend.includes('cache.put(cacheKey, cacheContent, 300)') ||
      !backend.includes('cache.remove(cacheKey)') ||
      !backend.includes('envelope.fileId === manifestFileId') ||
      !backend.includes('envelope.legacy === true') ||
      !manifestSave ||
      manifestSave.indexOf("setProperty('CV_MANIFEST_FILE_ID'") > manifestSave.indexOf('cache.put(cacheKey, cacheContent, 300)')) {
    fail('Manifest hot-path cache', 'Manifest cache must be bounded, tied to the current published pointer, and warmed only after pointer publication.');
  } else {
    pass('Manifest hot-path cache is pointer-aware with Drive fallback');
  }

  const refreshStart = backend.indexOf('function refreshDashboardData(filters)');
  const refreshEnd = backend.indexOf('\nfunction ', refreshStart + 10);
  const refreshEndpoint = refreshStart >= 0 && refreshEnd >= 0
    ? backend.slice(refreshStart, refreshEnd)
    : '';
  const syncStart = backend.indexOf('function syncSourceToJsonCacheAdmin_(');
  const syncEnd = backend.indexOf('\nfunction ', syncStart + 10);
  const syncWrapper = syncStart >= 0 && syncEnd >= 0
    ? backend.slice(syncStart, syncEnd)
    : '';
  if (!refreshEndpoint.includes('syncSourceToJsonCacheAdmin_(false, 30000)') ||
      !syncWrapper.includes('minimumInterval') ||
      !syncWrapper.includes("reason: 'RECENT_SYNC'") ||
      !syncWrapper.includes('lock.releaseLock()')) {
    fail('Refresh burst protection', 'User-triggered refresh must apply a short global cooldown while preserving the shared lock and force-full maintenance path.');
  } else {
    pass('Refresh burst protection and lock release on skipped sync');
  }

  const mapSegmentStart = backend.indexOf('function getMapSegmentData_(manifest, mapFilter)');
  const mapSegmentEnd = backend.indexOf('\nfunction ', mapSegmentStart + 10);
  const mapSegment = mapSegmentStart >= 0 && mapSegmentEnd >= 0
    ? backend.slice(mapSegmentStart, mapSegmentEnd)
    : '';
  if (!mapSegment.includes('const masterCodes = {};') ||
      !mapSegment.includes('!!masterCodes[codeKey]') ||
      mapSegment.includes('Object.keys(masterByKey).some')) {
    fail('Map customer matching complexity', 'Map matching must use a precomputed customer-code lookup rather than scanning all master markers for each visit customer.');
  } else {
    pass('Map customer matching uses indexed lookup instead of nested full scan');
  }

  const mergeStart = backend.indexOf('function mergeMapShardPayloads_(payloads)');
  const mergeEnd = backend.indexOf('\nfunction ', mergeStart + 10);
  const mergeHelper = mergeStart >= 0 && mergeEnd >= 0
    ? backend.slice(mergeStart, mergeEnd)
    : '';
  if (!mergeHelper.includes('if (validPayloads.length === 1)') ||
      !mergeHelper.includes('customers: customers') ||
      mergeHelper.includes('markers.push') ||
      mergeHelper.includes('markers: markers')) {
    fail('Single-shard map merge fast path', 'Single monthly/all-time map shards should be reused directly without cloning customers or building an unused marker collection.');
  } else {
    pass('Single-shard map merge reuses cached customers and skips unused marker construction');
  }

  if (!backend.includes("if (message.indexOf('Data pelanggan tidak ditemukan:') !== 0) throw error;")) {
    fail('Customer profile error propagation', 'Unexpected Drive/cache errors must not be silently treated as an unvisited customer.');
  } else {
    pass('Customer profile preserves non-not-found backend errors');
  }
}

if (backend && geocoder) {
  function functionSource(source, name) {
    const start = source.indexOf('function ' + name + '(');
    if (start < 0) return '';
    const next = source.indexOf('\nfunction ', start + 10);
    return source.slice(start, next < 0 ? source.length : next);
  }

  const geocoderUiFirst = [
    ['CG_setup', 'CG_getTargetSheet_'],
    ['CG_testAddress', 'CG_getTargetSheet_'],
    ['CG_runBatchFromMenu', 'CG_processBatch_'],
    ['CG_retryFailed', 'CG_getTargetSheet_'],
    ['CG_startAuto', 'CG_installNightlyAutomation_'],
    ['CG_stopAuto', 'CG_stopAuto_']
  ];
  const geocoderUiFailures = geocoderUiFirst.filter(([name, action]) => {
    const body = functionSource(geocoder, name);
    return !body || body.indexOf('SpreadsheetApp.getUi()') < 0 ||
      body.indexOf('SpreadsheetApp.getUi()') > body.indexOf(action);
  });
  if (geocoderUiFailures.length || !geocoder.includes('function CG_isOwnTrigger_(event)') ||
      !geocoder.includes('if (!CG_isOwnTrigger_(e)) return;')) {
    fail('Geocoder privileged entry points', 'Menu handlers must verify spreadsheet UI context before changes, and the time trigger must verify its installed trigger ID.');
  } else {
    pass('Geocoder menu actions require spreadsheet UI context and scheduled trigger identity');
  }

  const snapshotUiFirst = [
    ['CV_enableDailyMapRefresh', 'CV_disableDailyMapRefresh_'],
    ['CV_disableDailyMapRefresh', 'CV_disableDailyMapRefresh_'],
    ['CV_refreshCustomerMapSnapshotFromMenu', 'CV_refreshCustomerMapSnapshot_']
  ];
  const snapshotUiFailures = snapshotUiFirst.filter(([name, action]) => {
    const body = functionSource(backend, name);
    return !body || body.indexOf('SpreadsheetApp.getUi()') < 0 ||
      body.indexOf('SpreadsheetApp.getUi()') > body.indexOf(action);
  });
  if (snapshotUiFailures.length ||
      !backend.includes('function CV_refreshCustomerMapSnapshot(e)') ||
      !backend.includes('trigger.getUniqueId()') ||
      !backend.includes('return CV_refreshCustomerMapSnapshot_();')) {
    fail('Dashboard maintenance entry points', 'Snapshot menu actions must require spreadsheet UI context and scheduled execution must verify its trigger ID.');
  } else {
    pass('Dashboard maintenance actions require spreadsheet UI context and scheduled trigger identity');
  }

  const cacheMaintenanceUi = ['refreshDashboardDataFromMenu', 'CV_rebuildJsonCacheFromMenu'];
  const cacheMaintenanceFailures = cacheMaintenanceUi.filter((name) => {
    const body = functionSource(backend, name);
    return !body || body.indexOf('SpreadsheetApp.getUi()') < 0 ||
      body.indexOf('SpreadsheetApp.getUi()') > body.indexOf('syncSourceToJsonCacheAdmin_(');
  });
  if (cacheMaintenanceFailures.length ||
      !backend.includes("addItem('Refresh data dashboard', 'refreshDashboardDataFromMenu')") ||
      !backend.includes("addItem('Rebuild JSON cache penuh (koreksi historis)', 'CV_rebuildJsonCacheFromMenu')") ||
      !backend.includes('ui.ButtonSet.YES_NO') ||
      !backend.includes('syncSourceToJsonCacheAdmin_(true)')) {
    fail('Manual cache maintenance controls', 'Spreadsheet menu must expose incremental refresh and a confirmation-gated full rebuild for historical source corrections.');
  } else {
    pass('Incremental refresh and confirmation-gated full rebuild menu actions');
  }

  const syncWriter = functionSource(backend, 'syncSourceToJsonCache_');
  const jsonWriter = functionSource(backend, 'writeFunctionJson_');
  const monthWriter = functionSource(backend, 'writeMonthCache_');
  const manifestReader = functionSource(backend, 'readCacheManifest_');
  const manifestWriter = functionSource(backend, 'saveCacheManifest_');
  const mapSnapshotWriter = functionSource(backend, 'writeAllTimeMapSnapshot_');
  const directorySnapshotWriter = functionSource(backend, 'writeCustomerDirectorySnapshot_');
  const pointerPublishIndex = manifestWriter.indexOf("setProperty('CV_MANIFEST_FILE_ID'");
  if (!syncWriter.includes('const generationId = Utilities.getUuid()') ||
      !syncWriter.includes('saveCacheManifest_(folder, manifest, generationId)') ||
      !syncWriter.includes('Number(oldManifest.atomicGenerationVersion || 0) < 1') ||
      !syncWriter.includes('atomicGenerationVersion: 1') ||
      !syncWriter.includes('const shouldPublishGeneration = fullBuild || rowsScanned > 0') ||
      syncWriter.indexOf('if (shouldPublishGeneration)') < 0 ||
      syncWriter.indexOf('if (shouldPublishGeneration)') > syncWriter.indexOf('saveCacheManifest_(folder, manifest, generationId)') ||
      !syncWriter.includes('A no-change refresh must not create another immutable manifest file.') ||
      !jsonWriter.includes('folder.createFile(immutableName') ||
      jsonWriter.includes('file.setContent(') ||
      !monthWriter.includes('generationId') ||
      monthWriter.includes('setTrashed(true)') ||
      !manifestReader.includes("getProperty('CV_MANIFEST_FILE_ID')") ||
      manifestReader.indexOf("getProperty('CV_MANIFEST_FILE_ID')") > manifestReader.indexOf("getFilesByName('manifest.json')") ||
      !manifestWriter.includes('candidate.getBlob().getDataAsString') ||
      !manifestWriter.includes('verified.generationId !== id') ||
      pointerPublishIndex < 0 ||
      pointerPublishIndex < manifestWriter.indexOf('JSON.parse(persisted)') ||
      !mapSnapshotWriter.includes('folder.createFile(fileName') ||
      mapSnapshotWriter.includes('file.setContent(') ||
      !directorySnapshotWriter.includes('folder.createFile(fileName') ||
      directorySnapshotWriter.includes('file.setContent(')) {
    fail('Atomic immutable JSON generation', 'Cache shards and snapshots must be immutable; publish only after manifest verification through one Script Properties pointer, retaining the previous generation.');
  } else {
    pass('Atomic immutable JSON generation and verified manifest pointer publication');
  }

  try {
    const sandbox = {
      CV_CONFIG: { CACHE_SCHEMA_VERSION: 2 },
      MimeType: { PLAIN_TEXT: 'text/plain' },
      getSystemFolder_: () => ({
        createFile: (name, content) => ({
          getId: () => 'manifest-new-id',
          getBlob: () => ({ getDataAsString: () => content }),
          setTrashed: () => {}
        })
      }),
      PropertiesService: {
        getScriptProperties: () => ({
          setProperty: (key, value) => { sandbox.pointer = value; }
        })
      },
      CacheService: {
        getScriptCache: () => ({
          put: () => { sandbox.cacheWarmed = true; },
          remove: () => { sandbox.cacheWarmed = true; }
        })
      },
      Utilities: { newBlob: (value) => ({ getBytes: () => Array.from(String(value)).map((x) => x.charCodeAt(0)) }) }
    };
    vm.runInNewContext(manifestWriter, sandbox, { timeout: 5000, filename: 'Code.gs:manifest-runtime-test' });
    sandbox.saveCacheManifest_({}, { schemaVersion: 2, lastSyncedAt: 'test' }, 'generation-test');
    assert.equal(sandbox.pointer, 'manifest-new-id');
    assert.equal(sandbox.cacheWarmed, true);
    pass('Manifest publication runtime: verified candidate then pointer swap');

    const failingSandbox = {
      CV_CONFIG: { CACHE_SCHEMA_VERSION: 2 },
      MimeType: { PLAIN_TEXT: 'text/plain' },
      getSystemFolder_: () => ({
        createFile: (name, content) => ({
          getId: () => 'unpublished-candidate',
          getBlob: () => ({ getDataAsString: () => content }),
          setTrashed: () => {}
        })
      }),
      PropertiesService: {
        getScriptProperties: () => ({ setProperty: () => { throw new Error('simulated pointer failure'); } })
      },
      CacheService: { getScriptCache: () => ({ put: () => { throw new Error('cache must not warm'); }, remove: () => {} }) },
      Utilities: { newBlob: (value) => ({ getBytes: () => Array.from(String(value)).map((x) => x.charCodeAt(0)) }) }
    };
    vm.runInNewContext(manifestWriter, failingSandbox, { timeout: 5000, filename: 'Code.gs:manifest-failure-test' });
    assert.throws(() => failingSandbox.saveCacheManifest_({}, { schemaVersion: 2 }, 'generation-fail'), /simulated pointer failure/);
    pass('Manifest publication failure leaves previous pointer untouched');
  } catch (error) {
    fail('Atomic manifest publication runtime', error);
  }

  const geocoderBatchWriter = functionSource(geocoder, 'CG_writeBatchResults_');
  if (!geocoder.includes('LockService.getScriptLock()') ||
      geocoder.includes('LockService.getDocumentLock()') ||
      !geocoderBatchWriter.includes('sheet.getRange(firstRow, cols.latitude, rowCount, 1).setValues') ||
      !geocoderBatchWriter.includes('sheet.getRange(firstRow, cols.longitude, rowCount, 1).setValues') ||
      !/pendingCacheEntries\.length,\s*8\s*\)\.setValues\(pendingCacheEntries\)/.test(geocoder) ||
      geocoder.includes('CG_saveCacheEntry_(') ||
      geocoder.includes('const updatedValues = sheet.getRange')) {
    fail('Geocoder concurrency and I/O contract', 'Geocoder must share the dashboard lock, batch coordinate/metadata writes, batch cache appends and avoid a second full-sheet scan.');
  } else {
    pass('Geocoder serialization, batched row writes/cache appends and single-scan processing');
  }

  try {
    const geocoderSandbox = {};
    vm.runInNewContext(geocoder, geocoderSandbox, { timeout: 5000, filename: 'CustomerGeocoder.gs:runtime-tests' });
    const writes = [];
    const fakeSheet = {
      getRange: (row, column, rowCount, columnCount) => ({
        setValues: (values) => writes.push({ row, column, rowCount, columnCount, values })
      })
    };
    const originalValues = [
      ['A', -6, 'x', 'y', 106, 'OLD', 'old-query', 'old-address', new Date(0), 'old-error'],
      ['B', -7, 'x', 'y', 107, 'KEEP', 'keep-query', 'keep-address', new Date(1), 'keep-error'],
      ['C', -8, 'x', 'y', 108, 'OLD', 'old-query-2', 'old-address-2', new Date(2), 'old-error-2']
    ];
    geocoderSandbox.CG_writeBatchResults_(
      fakeSheet,
      { latitude: 2, longitude: 5, status: 6, sourceAddress: 7, formatted: 8, updated: 9, error: 10 },
      [
        { rowNumber: 2, query: 'new-query-a', result: { status: 'OK', lat: -6.2, lng: 106.2, formatted: 'Address A', error: '' } },
        { rowNumber: 4, query: 'new-query-b', result: { status: 'NOT_FOUND', lat: '', lng: '', formatted: '', error: 'Not found' } }
      ],
      originalValues,
      2
    );
    const latitudeWrite = writes.find((item) => item.column === 2);
    const longitudeWrite = writes.find((item) => item.column === 5);
    const statusWrite = writes.find((item) => item.column === 6);
    assert.deepEqual(JSON.parse(JSON.stringify(latitudeWrite.values)), [[-6.2], [-7], ['']]);
    assert.deepEqual(JSON.parse(JSON.stringify(longitudeWrite.values)), [[106.2], [107], ['']]);
    assert.deepEqual(JSON.parse(JSON.stringify(statusWrite.values)), [['OK'], ['KEEP'], ['NOT_FOUND']]);
    if (writes.length !== 7) throw new Error('Expected seven batched column writes, got ' + writes.length);

    const sparseWrites = [];
    const sparseSheet = {
      getRange: (row, column, rowCount, columnCount) => ({
        setValues: (values) => sparseWrites.push({ row, column, rowCount, columnCount, values })
      })
    };
    const sparseOriginal = Array.from({ length: 99 }, (_, index) => [
      'C' + index, '', '', '', '', '', '', '', '', ''
    ]);
    geocoderSandbox.CG_writeBatchResults_(
      sparseSheet,
      { latitude: 2, longitude: 5, status: 6, sourceAddress: 7, formatted: 8, updated: 9, error: 10 },
      [
        { rowNumber: 2, query: 'far-query-a', result: { status: 'OK', lat: -6.1, lng: 106.1, formatted: 'A', error: '' } },
        { rowNumber: 100, query: 'far-query-b', result: { status: 'OK', lat: -6.3, lng: 106.3, formatted: 'B', error: '' } }
      ],
      sparseOriginal,
      2
    );
    if (sparseWrites.length !== 14 ||
        sparseWrites.some((item) => item.rowCount !== 1 || (item.row !== 2 && item.row !== 100))) {
      throw new Error('Sparse geocoder results must write separate small ranges, not the gap between rows.');
    }
    pass('Geocoder batch writer bounds sparse row ranges');
    pass('Geocoder batch writer preserves skipped rows and supports non-adjacent coordinate columns');
  } catch (error) {
    fail('Geocoder batch writer runtime', error);
  }
}

if (backend && html) {
  const endpoints = [
    'getDashboardBootstrap',
    'getMapSegmentData',
    'getMonthlyVisitTrendSegmentData',
    'getVisitMatrixSummarySegmentData',
    'getVisitSummaryCustomers',
    'getCustomerProfileByMarker',
    'refreshDashboardData'
  ];

  const missing = endpoints.filter((name) =>
    !new RegExp('function\\s+' + name + '\\s*\\(').test(backend) || !html.includes(name)
  );

  if (missing.length) fail('Dashboard API contract', 'Missing backend/UI endpoint(s): ' + missing.join(', '));
  else pass('Dashboard API endpoint contract');

  const requiredUiCopy = [
    'Credit Intelligence Center · Customer Visit Monitoring',
    'Total kunjungan yang ditangani oleh Team CC Unit, tidak termasuk pelanggan yang ditangani oleh Task Force.',
    'Pelanggan · ',
    'Active:',
    'Bad Debt:',
    'Pelanggan yang masih bertransaksi.',
    'Pelanggan yang tidak melakukan pengambilan dan sudah masuk &gt;90 hari'
  ];
  const missingUiCopy = requiredUiCopy.filter((value) => !html.includes(value));
  if (missingUiCopy.length ||
      html.includes('Credit Intelligence Center · Customer Visit Intelligence') ||
      html.includes('customer master ber-GPS') ||
      html.includes('Total Customer master')) {
    fail('Dashboard Indonesian terminology and KPI explanations', 'Missing required copy or obsolete Customer wording remains: ' + missingUiCopy.join(', '));
  } else {
    pass('Dashboard subtitle, KPI scope, Pelanggan terminology and Active / Bad Debt definitions');
  }

  const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]);
  const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  if (duplicates.length) fail('HTML element IDs', 'Duplicate IDs: ' + duplicates.join(', '));
  else pass('HTML element IDs are unique');

  const requiredIds = [
    'refreshButton',
    'mapMonthFilter',
    'chartMonthFilter',
    'chartUnitFilter',
    'summaryMonthFilter',
    'statusVisitChart',
    'acknowledgementVisitChart',
    'visitMatrixSummary',
    'visitCoverageBreakdown',
    'visitCoveragePanel',
    'summaryCustomerModal',
    'customerProfileModal',
    'customerProfileModalContent',
    'customerProfileModalClose',
    'kpiCustomerCoverageNote'
  ];
  const missingIds = requiredIds.filter((id) => !ids.includes(id));
  if (missingIds.length) fail('Dashboard UI structure', 'Missing element IDs: ' + missingIds.join(', '));
  else pass('Dashboard UI required elements');

  const coveragePanelStart = html.indexOf('id="visitCoveragePanel"');
  const coveragePanelEnd = html.indexOf('</section>', coveragePanelStart);
  const coveragePanelMarkup = coveragePanelStart >= 0 && coveragePanelEnd >= 0
    ? html.slice(coveragePanelStart, coveragePanelEnd)
    : '';
  if (!coveragePanelMarkup ||
      coveragePanelMarkup.includes('summaryMonthFilter') ||
      !coveragePanelMarkup.includes('Cakupan Kunjungan Pelanggan') ||
      !coveragePanelMarkup.includes('Pelanggan yang sudah dikunjungi / Total master pelanggan') ||
      !html.includes("'% dari Total Pelanggan · '") ||
      !html.includes("normalizeFilterValue(value) !== 'belum dikunjungi'") ||
      !html.includes("normalizeFilterValue(value) !== 'tidak diketahui'") ||
      !html.includes("{ value: 'Sudah dikunjungi', label: 'Sudah Dikunjungi' }") ||
      !html.includes("{ value: 'Belum dikunjungi', label: 'Belum' }") ||
      !html.includes("(m.isVisitedInFilter ? 'Sudah dikunjungi' : 'Belum dikunjungi')") ||
      !html.includes("SDA — Feedmill Sidoarjo") ||
      !html.includes("BLJ — Feedmill Balaraja") ||
      !html.includes("Belum dikunjungi") ||
      html.includes("select.options[0].textContent = label + ': ALL'") ||
      html.includes("visitSelect.options[0].textContent = 'Status Kunjungan: ALL'")) {
    fail('Customer coverage cards and map filter contract', 'Coverage must be independent of the monthly filter, and map filters must exclude invalid options and use the two visit states.');
  } else {
    pass('Independent customer coverage card and simplified map filter contract');
  }

  if (!backend.includes('getCustomerCoverageSummary_(manifest)') ||
      !backend.includes('cv_coverage_v3_') ||
      !backend.includes('statusBreakdown: breakdown') ||
      !backend.includes("status: columns.status >= 0 ? canonicalCustomerStatusLabel_(row[columns.status]) : 'Active'") ||
      !backend.includes('cache.put(cacheKey, JSON.stringify(summary), 900)') ||
      !backend.includes('compareVisitLocationWithMaster_') ||
      !html.includes('openSummaryCustomerProfile(customerLookupKey)')) {
    fail('Customer coverage cache and profile history contract', 'Coverage cache, location discrepancy, or clickable customer profile integration is missing.');
  } else {
    pass('Customer coverage cache, location discrepancy and profile history contract');
  }

  if (!backend.includes('function getDashboardBootstrap()') ||
      !html.includes('.getDashboardBootstrap()') ||
      !html.includes('loadMapSegment();') ||
      !html.includes('loadChartSegment();') ||
      !html.includes('loadVisitSummarySegment();')) {
    fail('Progressive dashboard loading', 'Bootstrap endpoint or independent segment loading is missing.');
  } else {
    pass('Progressive dashboard loading');
  }

  if (!backend.includes('const snapshot = readCustomerDirectorySnapshot_(manifest);') ||
      !backend.includes('isVisitedInFilter: !!visit') ||
      !html.includes('Belum dikunjungi pada periode ini') ||
      !html.includes("' Pelanggan · '")) {
    fail('Customer master map integration', 'Map must plot geocoded customer-master coordinates and distinguish customers not visited in the selected period.');
  } else {
    pass('Customer master map integration and unvisited-customer state');
  }

  if (!backend.includes('customerDirectoryEntries: customerDirectory.entries') ||
      !backend.includes('customerDirectoryTotal: customerDirectory.totalMasterCustomers') ||
      !backend.includes('Number(manifest.customerDirectorySnapshot.entryCount || 0) !== context.customerDirectoryEntries.length') ||
      !backend.includes('Number(manifest.customerDirectorySnapshot.entryCount || 0) !== directory.entries.length')) {
    fail('Customer master snapshot source context', 'The sync context must pass master entries and totals and repair an empty or incomplete persisted snapshot.');
  } else {
    pass('Customer master snapshot source context and repair');
  }

  if (!backend.includes('function CV_refreshCustomerMapSnapshot(e)') ||
      !backend.includes('function CV_refreshCustomerMapSnapshot_()') ||
      !backend.includes('function CV_enableDailyMapRefresh()') ||
      !backend.includes("nearMinute(10)") ||
      !backend.includes("addItem('Aktifkan refresh map harian (06:10 WIB)'") ||
      !backend.includes('manifest.customerDirectorySnapshot.signature')) {
    fail('Daily customer map snapshot refresh', 'Daily 06:10 WIB snapshot refresh must be available from the spreadsheet menu and invalidate coverage cache by snapshot signature.');
  } else {
    pass('Daily customer map snapshot refresh');
  }

  if (!backend.includes('function writeAllTimeMapSnapshot_') ||
      !backend.includes('function readAllTimeMapSnapshot_') ||
      !backend.includes('manifest.allTimeMapSnapshot') ||
      !backend.includes("readAllTimeMapSnapshot_(manifest)") ||
      !backend.includes('customers: customers')) {
    fail('All-time map snapshot cache', 'ALL map and coverage requests must use the persisted merged customer index.');
  } else {
    pass('All-time map snapshot cache');
  }

  if (!backend.includes('function writeCustomerDirectorySnapshot_') ||
      !backend.includes('function readCustomerDirectorySnapshot_') ||
      !backend.includes('customerDirectorySnapshot') ||
      !backend.includes('readCustomerDirectorySnapshot_(manifest)') ||
      backend.includes('SpreadsheetApp.openById(CV_CONFIG.SOURCE_SPREADSHEET_ID);', backend.indexOf('function getCustomerCoverageSummary_'))) {
    fail('Customer directory snapshot cache', 'Coverage must use the persisted customer directory snapshot instead of scanning the live master sheet.');
  } else {
    pass('Customer directory snapshot cache');
  }
}

if (failures.length) {
  console.error('\nValidation failed: ' + failures.length + ' issue(s).');
  process.exit(1);
}

console.log('\nValidation successful: ' + checks.length + ' checks passed.');
