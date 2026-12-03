/* Node smoke tests for the standalone STEER demo. */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

async function main() {
  const root = process.cwd();
  const mockSource = fs.readFileSync(root + '/mock-data.js', 'utf8');
  const apiSource = fs.readFileSync(root + '/steer-api.js', 'utf8');
  const html = fs.readFileSync(root + '/index.html', 'utf8');

  const window = { setTimeout: setTimeout };
  const context = vm.createContext({ window: window, console: console, Map: Map, Set: Set, Date: Date, Promise: Promise, Number: Number, String: String, Array: Array, Object: Object, Math: Math });
  vm.runInContext(mockSource, context, { filename: 'mock-data.js' });
  const fallbackCustomer = window.STEER_MOCK_DATA.customers.find(function (customer) { return customer.visitCount >= 2; });
  const fallbackCustomerVisits = window.STEER_MOCK_DATA.visits
    .filter(function (visit) { return visit.customerCode === fallbackCustomer.customerCode; })
    .sort(function (a, b) { return String(b.visitDate).localeCompare(String(a.visitDate)) || String(b.visitId).localeCompare(String(a.visitId)); });
  const latestVisitWithoutGps = fallbackCustomerVisits[0];
  latestVisitWithoutGps.visitCoordinates = null;
  const expectedFallbackGpsVisit = fallbackCustomerVisits.find(function (visit) {
    const p = visit.visitCoordinates;
    return !!p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) &&
      Math.abs(Number(p.lat)) <= 90 && Math.abs(Number(p.lng)) <= 180 &&
      !(Math.abs(Number(p.lat)) < 0.01 && Math.abs(Number(p.lng)) < 0.01);
  });
  vm.runInContext(apiSource, context, { filename: 'steer-api.js' });
  const api = window.STEER_API;
  assert.ok(api, 'STEER_API must be initialized');
  assert.equal(window.STEER_MOCK_DATA.customers.length, 1000, 'must generate 1,000 customers');
  assert.equal(window.STEER_MOCK_DATA.visits.length, 500, 'must generate 500 visits');
  assert.equal(window.STEER_MOCK_DATA.options.months.length, 13, 'ALL plus twelve months of 2026');

  const diagnostics = api.getDiagnostics();
  assert.equal(diagnostics.visitedCustomers, 350, '350 customers should have visits');
  assert.equal(diagnostics.unvisitedCustomers, 650, '650 customers should remain unvisited');
  assert.equal(diagnostics.months.length, 12, 'visits should be spread across all twelve months');
  const expectedMonthlyVisitCounts = [18, 22, 28, 31, 35, 38, 42, 46, 51, 58, 64, 67];
  const actualMonthlyVisitCounts = diagnostics.months.map(function (month) {
    return window.STEER_MOCK_DATA.visits.filter(v => v.visitDate.slice(0, 7) === month).length;
  });
  assert.deepEqual(actualMonthlyVisitCounts, expectedMonthlyVisitCounts,
    'monthly visits should follow the intentionally uneven January–December distribution');
  assert.equal(actualMonthlyVisitCounts.reduce((sum, count) => sum + count, 0), 500,
    'monthly distribution must still total 500 visits');
  assert.ok(Math.max.apply(null, actualMonthlyVisitCounts) - Math.min.apply(null, actualMonthlyVisitCounts) >= 40,
    'monthly visit distribution should be visibly spread rather than nearly even');

  const bootstrap = await api.getDashboardBootstrap();
  assert.equal(bootstrap.meta.mode, 'standalone-demo');
  assert.equal(bootstrap.options.units.length, 5, 'ALL plus four business units');

  const allMap = await api.getMapSegmentData({ month: 'ALL' });
  assert.equal(allMap.markers.length, 1000);
  assert.equal(allMap.coverage.totalCustomers, 1000);
  assert.equal(allMap.coverage.visitedCustomers, 350);
  const expectedUnitCodes = Array.from(new Set(window.STEER_MOCK_DATA.customers.map(c => c.unit))).sort();
  assert.deepEqual(Object.keys(allMap.coverage.unitBreakdown).sort(), expectedUnitCodes,
    'coverage must include every unit represented in customer master');
  let coverageMasterTotal = 0;
  let coverageVisitedTotal = 0;
  expectedUnitCodes.forEach(function (unitCode) {
    const unit = allMap.coverage.unitBreakdown[unitCode];
    const masterCount = window.STEER_MOCK_DATA.customers.filter(c => c.unit === unitCode).length;
    const visitedCount = new Set(window.STEER_MOCK_DATA.visits.filter(v => v.unit === unitCode).map(v => v.customerCode)).size;
    assert.equal(unit.total, masterCount, unitCode + ' coverage denominator must use customer master');
    assert.equal(unit.visited, visitedCount, unitCode + ' coverage numerator must use unique visited customers');
    assert.equal(unit.remaining, masterCount - visitedCount, unitCode + ' remaining customers must reconcile');
    coverageMasterTotal += unit.total;
    coverageVisitedTotal += unit.visited;
  });
  assert.equal(coverageMasterTotal, allMap.coverage.totalCustomers,
    'sum of unit master totals must reconcile to overall customer master');
  assert.equal(coverageVisitedTotal, allMap.coverage.visitedCustomers,
    'sum of unit visited customers must reconcile to overall unique visited customers');
  assert.equal(allMap.totalVisits, 500);
  const expectedValidGpsVisits = window.STEER_MOCK_DATA.visits.filter(v => {
    const p = v.visitCoordinates;
    return !!p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) &&
      Math.abs(Number(p.lat)) <= 90 && Math.abs(Number(p.lng)) <= 180 &&
      !(Math.abs(Number(p.lat)) < 0.01 && Math.abs(Number(p.lng)) < 0.01);
  }).length;
  assert.equal(allMap.validGpsVisitCount, expectedValidGpsVisits, 'GPS KPI must count valid visit records only');
  assert.equal(allMap.invalidGpsVisitCount, 500 - expectedValidGpsVisits, 'invalid GPS KPI must count invalid visit records only');
  assert.equal(allMap.customersWithGps, expectedValidGpsVisits);
  assert.equal(allMap.customersWithoutGps, 500 - expectedValidGpsVisits);
  const invalidGpsCustomers = await api.getInvalidGpsVisitCustomers({ month: 'ALL' });
  assert.equal(invalidGpsCustomers.totalInvalidGpsVisits, allMap.invalidGpsVisitCount);
  assert.ok(invalidGpsCustomers.uniqueCustomers > 0);
  assert.ok(invalidGpsCustomers.customers.every(c => c.invalidVisitCount > 0));

  const latestValidGpsByCustomer = new Map();
  window.STEER_MOCK_DATA.visits.forEach(function (visit) {
    const p = visit.visitCoordinates;
    if (!p || !Number.isFinite(Number(p.lat)) || !Number.isFinite(Number(p.lng)) ||
        Math.abs(Number(p.lat)) > 90 || Math.abs(Number(p.lng)) > 180 ||
        (Math.abs(Number(p.lat)) < 0.01 && Math.abs(Number(p.lng)) < 0.01)) return;
    const old = latestValidGpsByCustomer.get(visit.customerCode);
    const isLater = !old || visit.visitDate > old.visitDate ||
      (visit.visitDate === old.visitDate && visit.visitId > old.visitId);
    if (isLater) latestValidGpsByCustomer.set(visit.customerCode, visit);
  });
  allMap.markers.forEach(function (marker) {
    const latestValidGps = latestValidGpsByCustomer.get(marker.customerCode);
    if (latestValidGps) {
      assert.equal(marker.coordinateSource, 'Visit GPS');
      assert.equal(marker.lat, latestValidGps.visitCoordinates.lat);
      assert.equal(marker.lng, latestValidGps.visitCoordinates.lng);
    } else {
      assert.equal(marker.coordinateSource, 'Customer Master Geocoding');
    }
  });

  const allTrend = await api.getMonthlyVisitTrendSegmentData({ month: 'ALL', unit: 'ALL' });
  const statusTotal = allTrend.status.datasets.reduce((sum, series) => sum + series.data.reduce((a, b) => a + b, 0), 0);
  const acknowledgementTotal = allTrend.acknowledgement.datasets.reduce((sum, series) => sum + series.data.reduce((a, b) => a + b, 0), 0);
  assert.equal(statusTotal, 500, 'status trend totals must equal visits');
  assert.equal(acknowledgementTotal, 500, 'acknowledgement trend totals must equal visits');

  const summary = await api.getVisitMatrixSummarySegmentData({ month: 'ALL' });
  const summaryTotal = summary.units.reduce((sum, unit) => sum + unit.total, 0);
  assert.equal(summaryTotal, 500, 'matrix summary total must equal visits');

  let monthVisitTotal = 0;
  for (const month of diagnostics.months) {
    const monthMap = await api.getMapSegmentData({ month: month });
    const monthVisits = window.STEER_MOCK_DATA.visits.filter(v => v.visitDate.slice(0, 7) === month);
    const monthUnique = new Set(monthVisits.map(v => v.customerCode)).size;
    assert.equal(monthMap.period.totalVisits, monthVisits.length, 'monthly map period count must respect month filter');
    assert.equal(monthMap.period.visitedCustomers, monthUnique, 'monthly map period must count unique visited customers');
    const monthValidGps = monthVisits.filter(v => {
      const p = v.visitCoordinates;
      return !!p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) &&
        Math.abs(Number(p.lat)) <= 90 && Math.abs(Number(p.lng)) <= 180 &&
        !(Math.abs(Number(p.lat)) < 0.01 && Math.abs(Number(p.lng)) < 0.01);
    }).length;
    assert.equal(monthMap.validGpsVisitCount, monthValidGps, 'monthly valid GPS KPI must count visit records');
    assert.equal(monthMap.invalidGpsVisitCount, monthVisits.length - monthValidGps, 'monthly invalid GPS KPI must count visit records');
    const monthInvalidList = await api.getInvalidGpsVisitCustomers({ month: month });
    assert.equal(monthInvalidList.totalInvalidGpsVisits, monthMap.invalidGpsVisitCount, 'invalid GPS detail must match month KPI');
    assert.equal(monthMap.totalVisits, 500, 'headline total visits must remain all-time when map month changes');
    assert.equal(monthMap.coverage.visitedCustomers, 350, 'headline customer coverage must remain all-time when map month changes');
    monthVisitTotal += monthMap.period.totalVisits;
    const trend = await api.getMonthlyVisitTrendSegmentData({ month: month, unit: 'ALL' });
    const chartTotal = trend.status.datasets.reduce((sum, series) => sum + series.data.reduce((a, b) => a + b, 0), 0);
    assert.equal(chartTotal, monthVisits.length, 'monthly trend must respect month filter');
  }
  assert.equal(monthVisitTotal, 500, 'month partitions must account for all visits');

  const filteredList = await api.getVisitSummaryCustomers({
    month: 'ALL', unit: 'FBLJ', customerStatus: 'Active', acknowledgement: 'Mengakui'
  });
  const expectedFiltered = window.STEER_MOCK_DATA.visits.filter(v =>
    v.unit === 'FBLJ' && v.customerStatus === 'Active' && v.acknowledgement === 'Mengakui'
  );
  assert.equal(filteredList.totalVisits, expectedFiltered.length, 'summary drill-down visit total must respect filters');
  const expectedCodes = new Set(expectedFiltered.map(v => v.customerCode));
  assert.ok(filteredList.customers.every(c => expectedCodes.has(c.customerCode)), 'summary drill-down must only contain matching customers');

  const visited = window.STEER_MOCK_DATA.customers.find(c => c.visitCount > 0 && c.customerCode !== fallbackCustomer.customerCode);
  const visitedProfile = await api.getCustomerProfileByMarker(visited.customerCode, visited.unit);
  assert.equal(visitedProfile.unvisited, false);
  assert.equal(visitedProfile.historyCount, visited.visitCount);
  assert.ok(visitedProfile.customer.masterAddress);
  assert.ok(visitedProfile.customer.latestGps);
  assert.ok(visitedProfile.history.some(item => {
    const p = item.visitCoordinates;
    return !!p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) &&
      Math.abs(Number(p.lat)) <= 90 && Math.abs(Number(p.lng)) <= 180 &&
      !(Math.abs(Number(p.lat)) < 0.01 && Math.abs(Number(p.lng)) < 0.01);
  }), 'visited customer history should include a valid visit GPS record');

  const fallbackProfile = await api.getCustomerProfileByMarker(fallbackCustomer.customerCode, fallbackCustomer.unit);
  assert.equal(fallbackProfile.history[0].visitCoordinates, null, 'latest visit is allowed to have no GPS');
  assert.ok(fallbackProfile.customer.latestGps, 'older valid visit GPS must remain the selected map/profile GPS');
  assert.equal(fallbackProfile.customer.latestGpsDate, expectedFallbackGpsVisit.visitDate);

  const unvisited = window.STEER_MOCK_DATA.customers.find(c => c.visitCount === 0);
  const unvisitedProfile = await api.getCustomerProfileByMarker(unvisited.customerCode, unvisited.unit);
  assert.equal(unvisitedProfile.unvisited, true);
  assert.equal(unvisitedProfile.historyCount, 0);
  assert.equal(unvisitedProfile.customer.latestGps, null);
  assert.ok(unvisitedProfile.customer.masterCoordinates);
  assert.ok(unvisitedProfile.customer.masterAddress);

  const noGpsWindow = { setTimeout: setTimeout };
  const noGpsContext = vm.createContext({ window: noGpsWindow, console: console, Map: Map, Set: Set, Date: Date, Promise: Promise, Number: Number, String: String, Array: Array, Object: Object, Math: Math });
  vm.runInContext(mockSource, noGpsContext, { filename: 'mock-data-no-gps.js' });
  const noGpsCustomer = noGpsWindow.STEER_MOCK_DATA.customers.find(c => c.visitCount === 0);
  noGpsCustomer.masterCoordinates = null;
  vm.runInContext(apiSource, noGpsContext, { filename: 'steer-api-no-gps.js' });
  const noGpsMap = await noGpsWindow.STEER_API.getMapSegmentData({ month: 'ALL' });
  const noGpsMarker = noGpsMap.markers.find(m => m.customerCode === noGpsCustomer.customerCode);
  assert.equal(noGpsMarker.lat, null);
  assert.equal(noGpsMarker.lng, null);
  assert.equal(noGpsMap.customersWithoutCoordinates, 1, 'customers without map coordinates must be tracked separately from invalid visit GPS');
  assert.equal(noGpsMap.totalCustomers, 1000, 'customers without GPS must remain in customer coverage');

  const duplicateWindow = { setTimeout: setTimeout };
  const duplicateContext = vm.createContext({ window: duplicateWindow, console: console, Map: Map, Set: Set, Date: Date, Promise: Promise, Number: Number, String: String, Array: Array, Object: Object, Math: Math });
  vm.runInContext(mockSource, duplicateContext, { filename: 'mock-data-duplicate.js' });
  const duplicateData = duplicateWindow.STEER_MOCK_DATA;
  const originalCustomer = duplicateData.customers.find(c => c.visitCount > 0);
  const originalVisit = duplicateData.visits.find(v => v.customerCode === originalCustomer.customerCode);
  duplicateData.customers.push(Object.assign({}, originalCustomer, { unit: 'DUPLICATE_UNIT' }));
  duplicateData.visits.push(Object.assign({}, originalVisit, {
    visitId: 'TEST-DUPLICATE-UNIT',
    unit: 'DUPLICATE_UNIT',
    visitDate: '2026-12-03',
    visitCoordinates: { lat: -6.2, lng: 106.8 }
  }));
  vm.runInContext(apiSource, duplicateContext, { filename: 'steer-api-duplicate.js' });
  const duplicateApi = duplicateWindow.STEER_API;
  const duplicateMap = await duplicateApi.getMapSegmentData({ month: 'ALL' });
  const originalMarker = duplicateMap.markers.find(m => m.customerCode === originalCustomer.customerCode && m.unit === originalCustomer.unit);
  const duplicateMarker = duplicateMap.markers.find(m => m.customerCode === originalCustomer.customerCode && m.unit === 'DUPLICATE_UNIT');
  assert.equal(originalMarker.visitCount, originalCustomer.visitCount);
  assert.equal(duplicateMarker.visitCount, 1, 'all-time map counts must be isolated by customer code + unit');
  const originalProfile = await duplicateApi.getCustomerProfileByMarker(originalCustomer.customerCode, originalCustomer.unit);
  const duplicateProfile = await duplicateApi.getCustomerProfileByMarker(originalCustomer.customerCode, 'DUPLICATE_UNIT');
  assert.equal(originalProfile.historyCount, originalCustomer.visitCount, 'customer history must be isolated by customer code + unit');
  assert.equal(duplicateProfile.historyCount, 1, 'duplicate customer code in another unit must not merge visit histories');
  await assert.rejects(
    duplicateApi.getCustomerProfileByMarker(originalCustomer.customerCode, ''),
    /Unit harus ditentukan/,
    'ambiguous code-only lookup must require unit'
  );

  assert.equal(html.includes('google.script'), false, 'frontend must not contain Google Apps Script calls');
  assert.ok(html.includes('Cakupan Kunjungan Customer'), 'coverage card must exist');
  assert.ok(html.includes('Ringkasan Hasil Kunjungan'), 'cross visit summary must be titled');
  assert.ok(html.includes("item.label === 'ALL' ? prefix : prefix + ' : ' + item.label"), 'ALL filter labels must omit the suffix');
  assert.ok(html.includes("value.trim().toLowerCase() === 'belum dikunjungi'"), 'acknowledgement filter must exclude unvisited customers');
  assert.ok(html.includes("value.trim().toLowerCase() === 'tidak diketahui'"), 'customer status filter must exclude unknown status');
  assert.ok(html.includes('visit-summary-grid'), 'coverage and summary must share a side-by-side grid');
  assert.ok(html.indexOf('./mock-data.js') < html.indexOf('./steer-api.js'), 'mock data must load before standalone API');
  const inlineScripts = html.split('<script>').slice(1).map(block => block.split('</script>')[0]);
  inlineScripts.forEach((source, index) => new Function(source));
  console.log('PASS standalone data/API smoke tests');
  console.log('PASS 1,000 customers / 500 visits / 350 visited / 650 unvisited');
  console.log('PASS latest valid visit GPS precedence, older-GPS fallback and master-coordinate fallback');
  console.log('PASS KPI, monthly map coverage, status/acknowledgement charts, summary matrix and drill-down filters');
  console.log('PASS visited and unvisited customer profiles');
  console.log('PASS customer identity isolated by customer code + unit');
  console.log('PASS customers without GPS remain in coverage but are omitted from the map');
  console.log('PASS no Google Apps Script frontend dependency and valid inline JavaScript');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
