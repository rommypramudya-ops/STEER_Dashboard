/* Standalone data API. GAS is intentionally not used. */
(function (global) {
  'use strict';

  const data = global.STEER_MOCK_DATA;
  if (!data || !Array.isArray(data.customers) || !Array.isArray(data.visits)) {
    throw new Error('STEER demo data is unavailable. Check that mock-data.js loads before steer-api.js.');
  }

  const customers = data.customers;
  const visits = data.visits;
  function customerKey(code, unit) {
    return JSON.stringify([String(unit || ''), String(code || '')]);
  }

  const customerByUnitCode = new Map();
  const customersByCode = new Map();
  const visitsByCustomer = new Map();
  const latestByCustomer = new Map();
  const latestValidGpsByCustomer = new Map();
  const allTimeVisitCounts = new Map();
  const months = Array.from(new Set(visits.map(function (visit) { return String(visit.visitDate || '').slice(0, 7); }))).filter(Boolean).sort();
  const units = Array.from(new Set(customers.map(function (customer) { return customer.unit; }))).filter(Boolean).sort();
  const STATUS = ['Active', 'Bad Debt'];
  const ACKNOWLEDGEMENT = ['Mengakui', 'Tidak Bertemu', 'Tidak Mengakui'];

  customers.forEach(function (customer) {
    customerByUnitCode.set(customerKey(customer.customerCode, customer.unit), customer);
    if (!customersByCode.has(customer.customerCode)) customersByCode.set(customer.customerCode, []);
    customersByCode.get(customer.customerCode).push(customer);
  });

  function isLaterVisit(candidate, current) {
    if (!current) return true;
    const dateCompare = String(candidate.visitDate || '').localeCompare(String(current.visitDate || ''));
    return dateCompare > 0 || (dateCompare === 0 && String(candidate.visitId || '').localeCompare(String(current.visitId || '')) > 0);
  }

  visits.forEach(function (visit) {
    const key = customerKey(visit.customerCode, visit.unit);
    if (!visitsByCustomer.has(key)) visitsByCustomer.set(key, []);
    visitsByCustomer.get(key).push(visit);
    allTimeVisitCounts.set(key, (allTimeVisitCounts.get(key) || 0) + 1);
    if (isLaterVisit(visit, latestByCustomer.get(key))) latestByCustomer.set(key, visit);
    if (validCoordinate(visit.visitCoordinates) && isLaterVisit(visit, latestValidGpsByCustomer.get(key))) {
      latestValidGpsByCustomer.set(key, visit);
    }
  });
  visitsByCustomer.forEach(function (rows) {
    rows.sort(function (a, b) {
      return String(b.visitDate).localeCompare(String(a.visitDate)) || String(b.visitId).localeCompare(String(a.visitId));
    });
  });

  function normalizeFilters(filters) {
    filters = filters || {};
    return {
      month: filters.month && filters.month !== 'ALL' ? String(filters.month) : 'ALL',
      unit: filters.unit && filters.unit !== 'ALL' ? String(filters.unit) : 'ALL',
      customerStatus: filters.customerStatus ? String(filters.customerStatus) : '',
      acknowledgement: filters.acknowledgement ? String(filters.acknowledgement) : ''
    };
  }

  function filterVisits(filters) {
    const f = normalizeFilters(filters);
    return visits.filter(function (visit) {
      if (f.month !== 'ALL' && String(visit.visitDate || '').slice(0, 7) !== f.month) return false;
      if (f.unit !== 'ALL' && visit.unit !== f.unit) return false;
      if (f.customerStatus && visit.customerStatus !== f.customerStatus) return false;
      if (f.acknowledgement && visit.acknowledgement !== f.acknowledgement) return false;
      return true;
    });
  }

  function validCoordinate(value) {
    return !!value && Number.isFinite(Number(value.lat)) && Number.isFinite(Number(value.lng)) &&
      Math.abs(Number(value.lat)) <= 90 && Math.abs(Number(value.lng)) <= 180 &&
      !(Math.abs(Number(value.lat)) < 0.01 && Math.abs(Number(value.lng)) < 0.01);
  }

  function distanceMeters(a, b) {
    if (!validCoordinate(a) || !validCoordinate(b)) return null;
    const toRad = function (value) { return value * Math.PI / 180; };
    const dLat = toRad(Number(b.lat) - Number(a.lat));
    const dLng = toRad(Number(b.lng) - Number(a.lng));
    const lat1 = toRad(Number(a.lat));
    const lat2 = toRad(Number(b.lat));
    const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
  }

  function defer(work) {
    return new Promise(function (resolve, reject) {
      window.setTimeout(function () {
        try { resolve(work()); } catch (error) { reject(error); }
      }, 0);
    });
  }

  function getDashboardBootstrap() {
    return defer(function () {
      return {
        meta: {
          spreadsheetName: 'Standalone Demo Dataset',
          sheetName: customers.length.toLocaleString('id-ID') + ' customers / ' + visits.length.toLocaleString('id-ID') + ' visits',
          headerRow: 1,
          cachedMonthlyFiles: months.length,
          lastSyncedAt: new Date().toISOString(),
          sync: null,
          mode: 'standalone-demo',
          apiVersion: '1.0.0'
        },
        options: {
          months: [{ value: 'ALL', label: 'Semua bulan' }].concat(months.map(function (month) { return { value: month, label: month }; })),
          units: ['ALL'].concat(units),
          colorBy: ['unit', 'acknowledgement', 'customerStatus']
        },
        filters: {
          map: { month: 'ALL', colorBy: 'unit' },
          chart: { month: 'ALL', unit: 'ALL' },
          visitSummary: { month: 'ALL' }
        }
      };
    });
  }

  function getMapSegmentData(filters) {
    return defer(function () {
      const f = normalizeFilters(filters);
      const scopedVisits = filterVisits({ month: f.month });
      const scopedCounts = new Map();
      const scopedLatest = new Map();
      scopedVisits.forEach(function (visit) {
        const key = customerKey(visit.customerCode, visit.unit);
        scopedCounts.set(key, (scopedCounts.get(key) || 0) + 1);
        const old = scopedLatest.get(key);
        if (isLaterVisit(visit, old)) scopedLatest.set(key, visit);
      });

      const markers = customers.map(function (customer) {
        const key = customerKey(customer.customerCode, customer.unit);
        const allTimeLatest = latestByCustomer.get(key) || null;
        const latestValidGps = latestValidGpsByCustomer.get(key) || null;
        const latestInScope = f.month === 'ALL' ? allTimeLatest : (scopedLatest.get(key) || null);
        const masterPosition = validCoordinate(customer.masterCoordinates) ? customer.masterCoordinates : null;
        const position = latestValidGps && validCoordinate(latestValidGps.visitCoordinates)
          ? latestValidGps.visitCoordinates
          : masterPosition;
        const visitedInScope = f.month === 'ALL' ? !!allTimeLatest : !!latestInScope;
        return {
          customerCode: customer.customerCode,
          customerName: customer.customerName,
          customerLookupKey: customer.customerCode,
          unit: customer.unit,
          lat: position ? Number(position.lat) : null,
          lng: position ? Number(position.lng) : null,
          masterCoordinates: customer.masterCoordinates,
          visitCoordinates: latestValidGps ? latestValidGps.visitCoordinates : null,
          coordinateSource: latestValidGps ? 'Visit GPS' : 'Customer Master Geocoding',
          acknowledgement: latestInScope ? latestInScope.acknowledgement : (visitedInScope ? customer.acknowledgement : 'Belum dikunjungi'),
          customerStatus: latestInScope ? latestInScope.customerStatus : customer.customerStatus,
          visitStatus: latestInScope ? latestInScope.visitStatus : 'Belum dikunjungi',
          visitCount: f.month === 'ALL' ? (allTimeVisitCounts.get(key) || 0) : (scopedCounts.get(key) || 0),
          latestVisitDate: latestInScope ? latestInScope.visitDate : '',
          isVisitedInFilter: visitedInScope
        };
      });

      const periodVisitedCustomers = scopedCounts.size;
      const periodTotalVisits = scopedVisits.length;
      const allTimeVisitedCustomers = new Set(allTimeVisitCounts.keys()).size;
      const allTimeTotalVisits = visits.length;
      // GPS KPIs count visit records only. Customer-master coordinates remain
      // map-position fallbacks and must never inflate visit-GPS quality totals.
      const validGpsVisits = scopedVisits.filter(function (visit) { return validCoordinate(visit.visitCoordinates); });
      const invalidGpsVisits = scopedVisits.filter(function (visit) { return !validCoordinate(visit.visitCoordinates); });
      return {
        markers: markers,
        totalCustomers: customers.length,
        uniqueCustomers: allTimeVisitedCustomers,
        visitedCustomers: allTimeVisitedCustomers,
        totalVisits: allTimeTotalVisits,
        period: {
          month: f.month,
          visitedCustomers: periodVisitedCustomers,
          totalVisits: periodTotalVisits
        },
        customersWithGps: validGpsVisits.length,
        customersWithoutGps: invalidGpsVisits.length,
        validGpsVisitCount: validGpsVisits.length,
        invalidGpsVisitCount: invalidGpsVisits.length,
        customersWithoutCoordinates: markers.filter(function (marker) {
          return !validCoordinate({ lat: marker.lat, lng: marker.lng });
        }).length,
        coverage: {
          totalCustomers: customers.length,
          visitedCustomers: allTimeVisitedCustomers,
          totalVisits: allTimeTotalVisits,
          remainingCustomers: Math.max(0, customers.length - allTimeVisitedCustomers),
          coveragePercent: customers.length ? Number((allTimeVisitedCustomers / customers.length * 100).toFixed(1)) : 0,
          unmatchedVisitedCustomers: 0,
          unitBreakdown: (function () {
            const result = {};
            const unitCodes = Array.from(new Set(customers.map(function (customer) {
              return String(customer.unit || '').trim();
            }).filter(Boolean))).sort();
            unitCodes.forEach(function (unitCode) {
              const unitCustomers = customers.filter(function (customer) { return customer.unit === unitCode; });
              const visited = unitCustomers.filter(function (customer) {
                return allTimeVisitCounts.has(customerKey(customer.customerCode, customer.unit));
              }).length;
              const total = unitCustomers.length;
              result[unitCode] = {
                visited: visited,
                total: total,
                remaining: Math.max(0, total - visited),
                coveragePercent: total ? Number((visited / total * 100).toFixed(1)) : 0
              };
            });
            return result;
          })()
        }
      };
    });
  }

  function getMonthlyVisitTrendSegmentData(filters) {
    return defer(function () {
      const f = normalizeFilters(filters);
      const scoped = visits.filter(function (visit) {
        if (f.month !== 'ALL' && String(visit.visitDate || '').slice(0, 7) !== f.month) return false;
        if (f.unit !== 'ALL' && visit.unit !== f.unit) return false;
        return true;
      });
      const labels = f.month === 'ALL' ? months.slice() : months.filter(function (month) { return month === f.month; });
      const buildSeries = function (dimension, categories) {
        return {
          datasets: categories.map(function (category) {
            return {
              label: category,
              data: labels.map(function (month) {
                return scoped.filter(function (visit) {
                  return String(visit.visitDate || '').slice(0, 7) === month && visit[dimension] === category;
                }).length;
              })
            };
          })
        };
      };
      return {
        labels: labels,
        status: buildSeries('customerStatus', STATUS),
        acknowledgement: buildSeries('acknowledgement', ACKNOWLEDGEMENT),
        scopeLabel: (f.unit === 'ALL' ? 'Semua unit' : f.unit) + ' · ' + (f.month === 'ALL' ? 'Seluruh periode' : f.month)
      };
    });
  }

  function getVisitMatrixSummarySegmentData(filters) {
    return defer(function () {
      const f = normalizeFilters(filters);
      const scoped = filterVisits({ month: f.month });
      const rows = units.map(function (unit) {
        const unitRows = scoped.filter(function (visit) { return visit.unit === unit; });
        const statuses = STATUS.map(function (status) {
          const statusRows = unitRows.filter(function (visit) { return visit.customerStatus === status; });
          const categoryCounts = {};
          ACKNOWLEDGEMENT.forEach(function (category) {
            categoryCounts[category] = statusRows.filter(function (visit) { return visit.acknowledgement === category; }).length;
          });
          return {
            status: status,
            categories: categoryCounts,
            total: statusRows.length
          };
        });
        return {
          unit: unit,
          statuses: statuses,
          total: unitRows.length
        };
      });
      return { categories: ACKNOWLEDGEMENT.slice(), units: rows };
    });
  }

  function getVisitSummaryCustomers(filters) {
    return defer(function () {
      const scoped = filterVisits(filters);
      const byCustomer = new Map();
      scoped.forEach(function (visit) {
        const customer = customerByUnitCode.get(customerKey(visit.customerCode, visit.unit));
        if (!customer) return;
        const key = customerKey(customer.customerCode, customer.unit);
        let item = byCustomer.get(key);
        if (!item) {
          item = {
            customerCode: customer.customerCode,
            customerName: customer.customerName,
            customerLookupKey: customer.customerCode,
            unit: customer.unit,
            visitCount: 0,
            latestVisitDate: ''
          };
          byCustomer.set(key, item);
        }
        item.visitCount++;
        if (!item.latestVisitDate || visit.visitDate > item.latestVisitDate) item.latestVisitDate = visit.visitDate;
      });
      const rows = Array.from(byCustomer.values()).sort(function (a, b) {
        return String(b.latestVisitDate).localeCompare(String(a.latestVisitDate)) ||
          String(a.customerCode).localeCompare(String(b.customerCode));
      });
      return {
        customers: rows,
        totalVisits: scoped.length,
        uniqueCustomers: rows.length
      };
    });
  }

  function getInvalidGpsVisitCustomers(filters) {
    return defer(function () {
      const f = normalizeFilters(filters);
      const scoped = visits.filter(function (visit) {
        return f.month === 'ALL' || String(visit.visitDate || '').slice(0, 7) === f.month;
      });
      const grouped = new Map();
      let totalInvalidGpsVisits = 0;
      scoped.forEach(function (visit) {
        if (validCoordinate(visit.visitCoordinates)) return;
        totalInvalidGpsVisits++;
        const key = customerKey(visit.customerCode, visit.unit);
        let item = grouped.get(key);
        if (!item) {
          item = {
            customerCode: visit.customerCode || '',
            customerName: visit.customerName || '(Nama tidak tersedia)',
            customerLookupKey: visit.customerCode || '',
            unit: visit.unit || '',
            invalidVisitCount: 0,
            visitCount: 0,
            latestInvalidVisitDate: '',
            latestVisitDate: ''
          };
          grouped.set(key, item);
        }
        item.invalidVisitCount++;
        item.visitCount++;
        if (!item.latestInvalidVisitDate || String(visit.visitDate || '') > item.latestInvalidVisitDate) {
          item.latestInvalidVisitDate = String(visit.visitDate || '');
          item.latestVisitDate = item.latestInvalidVisitDate;
        }
      });
      const customersWithInvalidGps = Array.from(grouped.values()).sort(function (a, b) {
        return b.invalidVisitCount - a.invalidVisitCount ||
          String(a.customerName).localeCompare(String(b.customerName), 'id', { sensitivity: 'base' });
      });
      return {
        totalInvalidGpsVisits: totalInvalidGpsVisits,
        uniqueCustomers: customersWithInvalidGps.length,
        customers: customersWithInvalidGps
      };
    });
  }

  function getCustomerProfileByMarker(customerCode, unit) {
    return defer(function () {
      const code = String(customerCode || '');
      let customer = null;
      if (unit) {
        customer = customerByUnitCode.get(customerKey(code, unit)) || null;
      } else {
        const matches = customersByCode.get(code) || [];
        if (matches.length > 1) throw new Error('Kode customer ditemukan pada beberapa unit. Unit harus ditentukan untuk membuka profil.');
        customer = matches[0] || null;
      }
      if (!customer) throw new Error('Pelanggan tidak ditemukan pada demo dataset.');
      const key = customerKey(customer.customerCode, customer.unit);
      const history = (visitsByCustomer.get(key) || []).slice();
      const latest = history[0] || null;
      const latestGpsVisit = latestValidGpsByCustomer.get(key) || null;
      let discrepancyVisitCount = 0;

      const shapedHistory = history.map(function (visit) {
        const distance = distanceMeters(visit.visitCoordinates, customer.masterCoordinates);
        const differences = [];
        if (distance !== null && distance > 50) {
          differences.push({
            field: 'Koordinat GPS',
            visitValue: Number(visit.visitCoordinates.lat).toFixed(6) + ', ' + Number(visit.visitCoordinates.lng).toFixed(6),
            masterValue: Number(customer.masterCoordinates.lat).toFixed(6) + ', ' + Number(customer.masterCoordinates.lng).toFixed(6),
            distanceMeters: distance
          });
          discrepancyVisitCount++;
        }
        return Object.assign({}, visit, {
          locationSource: 'Tag GPS',
          locationDifferences: differences
        });
      });

      const latestGps = latestGpsVisit && validCoordinate(latestGpsVisit.visitCoordinates) ? latestGpsVisit.visitCoordinates : null;
      const profileCustomer = Object.assign({}, customer, {
        acknowledgement: latest ? latest.acknowledgement : 'Belum dikunjungi',
        customerStatus: latest ? latest.customerStatus : customer.customerStatus,
        masterAddress: customer.masterAddress || customer.address || '',
        address: customer.address,
        latestVisitAddress: latest ? (latest.visitAddress || latest.address) : '',
        totalVisits: shapedHistory.length,
        latestVisitDate: latest ? latest.visitDate : '',
        latestGps: latestGps,
        latestGpsSource: latestGps ? 'Tag GPS' : '',
        latestGpsDate: latestGps ? latestGpsVisit.visitDate : '',
        discrepancyVisitCount: discrepancyVisitCount
      });

      return {
        customer: profileCustomer,
        history: shapedHistory,
        historyCount: shapedHistory.length,
        historyTruncated: false,
        totalVisits: shapedHistory.length,
        unvisited: shapedHistory.length === 0,
        profileSource: shapedHistory.length ? 'Visit History' : 'Customer Master'
      };
    });
  }

  async function refreshDashboardData() {
    return getDashboardBootstrap();
  }

  global.STEER_API = Object.freeze({
    version: '1.0.0',
    mode: 'standalone-demo',
    getDashboardBootstrap: getDashboardBootstrap,
    getMapSegmentData: getMapSegmentData,
    getMonthlyVisitTrendSegmentData: getMonthlyVisitTrendSegmentData,
    getVisitMatrixSummarySegmentData: getVisitMatrixSummarySegmentData,
    getVisitSummaryCustomers: getVisitSummaryCustomers,
    getInvalidGpsVisitCustomers: getInvalidGpsVisitCustomers,
    getCustomerProfileByMarker: getCustomerProfileByMarker,
    refreshDashboardData: refreshDashboardData,
    getDiagnostics: function () {
      return {
        customers: customers.length,
        visits: visits.length,
        visitedCustomers: new Set(Array.from(visitsByCustomer.keys())).size,
        unvisitedCustomers: customers.length - visitsByCustomer.size,
        months: months.slice(),
        units: units.slice()
      };
    }
  });
})(window);
