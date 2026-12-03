/* Deterministic fictional dataset for standalone STEER development. */
(function () {
  'use strict';

  const regions = [
    { city: 'Jakarta Selatan', districts: ['Kebayoran Baru', 'Tebet', 'Cilandak', 'Pasar Minggu'], lat: -6.25, lng: 106.82, province: 'DKI Jakarta' },
    { city: 'Jakarta Timur', districts: ['Cakung', 'Duren Sawit', 'Kramat Jati', 'Matraman'], lat: -6.21, lng: 106.90, province: 'DKI Jakarta' },
    { city: 'Bekasi', districts: ['Bekasi Barat', 'Rawalumbu', 'Jatiasih', 'Mustika Jaya'], lat: -6.27, lng: 107.00, province: 'Jawa Barat' },
    { city: 'Tangerang', districts: ['Cipondoh', 'Karawaci', 'Ciledug', 'Batuceper'], lat: -6.17, lng: 106.63, province: 'Banten' },
    { city: 'Sidoarjo', districts: ['Waru', 'Buduran', 'Candi', 'Taman'], lat: -7.45, lng: 112.72, province: 'Jawa Timur' },
    { city: 'Surabaya', districts: ['Rungkut', 'Wonokromo', 'Sukolilo', 'Gubeng'], lat: -7.27, lng: 112.75, province: 'Jawa Timur' },
    { city: 'Bandung', districts: ['Coblong', 'Sukajadi', 'Antapani', 'Buahbatu'], lat: -6.91, lng: 107.61, province: 'Jawa Barat' },
    { city: 'Semarang', districts: ['Banyumanik', 'Tembalang', 'Pedurungan', 'Ngaliyan'], lat: -6.99, lng: 110.42, province: 'Jawa Tengah' }
  ];
  const units = ['FBLJ', 'FSDA', 'COFA', 'BREEDING'];
  const monthLabels = Array.from({ length: 12 }, function (_, index) { return '2026-' + String(index + 1).padStart(2, '0'); });
  // Uneven monthly volume to resemble a more natural operational visit pattern.
  const monthlyVisitCounts = [18, 22, 28, 31, 35, 38, 42, 46, 51, 58, 64, 67];
  const monthByVisitIndex = [];
  monthlyVisitCounts.forEach(function (count, monthIndex) {
    for (let n = 0; n < count; n++) monthByVisitIndex.push(monthIndex + 1);
  });
  const customers = [];
  const visits = [];
  const latestByCustomer = new Map();
  const visitCountByCustomer = new Map();

  function coordinate(lat, lng) {
    return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
  }

  for (let i = 1; i <= 1000; i++) {
    const region = regions[(i - 1) % regions.length];
    const unit = units[(i - 1) % units.length];
    const number = String(i).padStart(4, '0');
    const address = 'Jl. Contoh Niaga No. ' + ((i % 180) + 1);
    customers.push({
      customerCode: 'MOCK-' + number,
      customerName: 'Pelanggan Demo ' + number,
      unit: unit,
      customerStatus: i % 17 === 0 ? 'Bad Debt' : 'Active',
      acknowledgement: 'Belum dikunjungi',
      address: address,
      masterAddress: [address, region.districts[i % region.districts.length], region.city, region.province, String(10000 + (i * 37) % 89999)].join(', '),
      district: region.districts[i % region.districts.length],
      city: region.city,
      province: region.province,
      postalCode: String(10000 + (i * 37) % 89999),
      masterCoordinates: coordinate(
        region.lat + ((i % 31) - 15) * 0.0021,
        region.lng + ((i % 29) - 14) * 0.0024
      )
    });
  }

  for (let i = 1; i <= 500; i++) {
    const customer = customers[((i * 37) - 1) % 350];
    const month = monthByVisitIndex[i - 1];
    // Spread visits across the calendar days without concentrating on month-end.
    const day = 1 + ((i * 11 + month * 7) % 27);
    const date = new Date(Date.UTC(2026, month - 1, day));
    const visitDate = date.toISOString().slice(0, 10);
    const regionName = [customer.district, customer.city, customer.province].filter(Boolean).join(', ');
    const visit = {
      visitId: 'DEMO-VST-' + String(i).padStart(4, '0'),
      customerCode: customer.customerCode,
      customerName: customer.customerName,
      unit: customer.unit,
      visitDate: visitDate,
      acknowledgement: i % 8 === 0 ? 'Tidak Mengakui' : 'Mengakui',
      customerStatus: i % 19 === 0 ? 'Bad Debt' : 'Active',
      visitStatus: 'Selesai',
      reason: i % 8 === 0 ? 'Meminta konfirmasi ulang' : 'Pelanggan mengakui tagihan',
      responsiblePosition: ['Owner', 'Finance', 'Admin', 'Purchasing'][i % 4],
      createdBy: ['Sales Executive', 'Collection Officer', 'Supervisor'][i % 3],
      address: customer.masterAddress,
      visitAddress: customer.masterAddress,
      masterAddress: customer.masterAddress,
      // Deterministic invalid-GPS samples let the standalone dashboard exercise
      // the same visit-GPS quality KPIs as the GAS version.
      visitCoordinates: i % 23 === 0
        ? null
        : (i % 127 === 0 ? { lat: 0, lng: 0 } : coordinate(
            customer.masterCoordinates.lat + ((i % 11) - 5) * 0.00035,
            customer.masterCoordinates.lng + ((i % 13) - 6) * 0.00032
          )),
      masterCoordinates: customer.masterCoordinates,
      receivable: 15000000 + ((i * 7919) % 85000000),
      notes: 'Data fiktif untuk pengujian dashboard.'
    };
    visits.push(visit);
    visitCountByCustomer.set(customer.customerCode, (visitCountByCustomer.get(customer.customerCode) || 0) + 1);
    const previous = latestByCustomer.get(customer.customerCode);
    if (!previous || visitDate >= previous.visitDate) latestByCustomer.set(customer.customerCode, visit);
  }

  customers.forEach(function (customer) {
    const latest = latestByCustomer.get(customer.customerCode) || null;
    customer.visitCount = visitCountByCustomer.get(customer.customerCode) || 0;
    customer.latestVisitDate = latest ? latest.visitDate : '';
    customer.acknowledgement = latest ? latest.acknowledgement : 'Belum dikunjungi';
    customer.latestGps = latest ? latest.visitCoordinates : null;
  });

  const markers = customers.map(function (customer) {
    const latest = latestByCustomer.get(customer.customerCode) || null;
    const position = latest && latest.visitCoordinates ? latest.visitCoordinates : customer.masterCoordinates;
    return {
      customerCode: customer.customerCode,
      customerName: customer.customerName,
      unit: customer.unit,
      lat: position.lat,
      lng: position.lng,
      masterCoordinates: customer.masterCoordinates,
      visitCoordinates: latest ? latest.visitCoordinates : null,
      acknowledgement: latest ? latest.acknowledgement : 'Belum dikunjungi',
      customerStatus: latest ? latest.customerStatus : customer.customerStatus,
      visitStatus: latest ? latest.visitStatus : 'Belum dikunjungi',
      visitCount: customer.visitCount,
      latestVisitDate: customer.latestVisitDate,
      coordinateSource: latest ? 'Visit GPS' : 'Customer Master Geocoding',
      isVisitedInFilter: customer.visitCount > 0,
      customerLookupKey: customer.customerCode
    };
  });

  window.STEER_MOCK_DATA = {
    generatedAt: '2026-12-03T00:00:00.000Z',
    customers: customers,
    visits: visits,
    markers: markers,
    options: {
      months: [{ value: 'ALL', label: 'Semua bulan' }].concat(monthLabels.map(function (month) {
        return { value: month, label: month };
      })),
      units: ['ALL'].concat(units),
      colorBy: ['unit', 'acknowledgement', 'customerStatus']
    }
  };
})();
