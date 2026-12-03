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
  vm.runInContext(apiSource, context, { filename: 'steer-api.js' });
  const api = window.STEER_API;
  assert.ok(api, 'STEER_API must be initialized');
  assert.equal(window.STEER_MOCK_DATA.customers.length, 1000, 'must generate 1,000 customers');
  assert.equal(window.STEER_MOCK_DATA.visits.length, 500, 'must generate 500 visits');

  const diagnostics = api.getDiagnostics();
  assert.equal(diagnostics.visitedCustomers, 350, '350 customers should have visits');
  assert.equal(diagnostics.unvisitedCustomers, 650, '650 customers should remain unvisited');

  const bootstrap = await api.getDashboardBootstrap();
  assert.equal(bootstrap.meta.mode, 'standalone-demo');
  assert.equal(bootstrap.options.units.length, 5, 'ALL plus four business units');

  const allMap = await api.getMapSegmentData({ month: 'ALL' });
  assert.equal(allMap.markers.length, 1000);
  assert.equal(allMap.coverage.totalCustomers, 1000);
  assert.equal(allMap.coverage.visitedCustomers, 350);
  assert.equal(allMap.totalVisits, 500);
  assert.equal(allMap.customersWithoutGps, 0);

  const latestByCustomer = new Map();
  window.STEER_MOCK_DATA.visits.forEach(function (visit) {
    const old = latestByCustomer.get(visit.customerCode);
    if (!old || visit.visitDate >= old.visitDate) latestByCustomer.set(visit.customerCode, visit);
  });
  allMap.markers.forEach(function (marker) {
    const latest = latestByCustomer.get(marker.customerCode);
    if (latest) {
      assert.equal(marker.coordinateSource, 'Visit GPS');
      assert.equal(marker.lat, latest.visitCoordinates.lat);
      assert.equal(marker.lng, latest.visitCoordinates.lng);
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
    assert.equal(monthMap.totalVisits, monthVisits.length, 'monthly map count must respect month filter');
    assert.equal(monthMap.coverage.visitedCustomers, monthUnique, 'monthly coverage must count unique visited customers');
    monthVisitTotal += monthMap.totalVisits;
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

  const visited = window.STEER_MOCK_DATA.customers.find(c => c.visitCount > 0);
  const visitedProfile = await api.getCustomerProfileByMarker(visited.customerCode, visited.unit);
  assert.equal(visitedProfile.unvisited, false);
  assert.equal(visitedProfile.historyCount, visited.visitCount);
  assert.ok(visitedProfile.customer.masterAddress);
  assert.ok(visitedProfile.customer.latestGps);
  assert.ok(visitedProfile.history[0].visitCoordinates);

  const unvisited = window.STEER_MOCK_DATA.customers.find(c => c.visitCount === 0);
  const unvisitedProfile = await api.getCustomerProfileByMarker(unvisited.customerCode, unvisited.unit);
  assert.equal(unvisitedProfile.unvisited, true);
  assert.equal(unvisitedProfile.historyCount, 0);
  assert.equal(unvisitedProfile.customer.latestGps, null);
  assert.ok(unvisitedProfile.customer.masterCoordinates);
  assert.ok(unvisitedProfile.customer.masterAddress);

  assert.equal(/google\\.script/.test(html), false, 'frontend must not contain Google Apps Script calls');
  assert.ok(html.indexOf('./mock-data.js') < html.indexOf('./steer-api.js'), 'mock data must load before standalone API');
  const inlineScripts = Array.from(html.matchAll(/<script>([\\s\\S]*?)<\\/script>/g)).map(match => match[1]);
  inlineScripts.forEach((source, index) => new Function(source));
  console.log('PASS standalone data/API smoke tests');
  console.log('PASS 1,000 customers / 500 visits / 350 visited / 650 unvisited');
  console.log('PASS latest visit GPS precedence and master-coordinate fallback');
  console.log('PASS KPI, monthly map coverage, status/acknowledgement charts, summary matrix and drill-down filters');
  console.log('PASS visited and unvisited customer profiles');
  console.log('PASS no Google Apps Script frontend dependency and valid inline JavaScript');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
