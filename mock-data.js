/* Deterministic, fictional STEER demo dataset. No real customer or company data. */
(function () {
  'use strict';
  const cities = [
    {city:'Jakarta Selatan',districts:['Kebayoran Baru','Tebet','Cilandak','Pasar Minggu'],lat:-6.25,lng:106.82,province:'DKI Jakarta'},
    {city:'Jakarta Timur',districts:['Cakung','Duren Sawit','Kramat Jati','Matraman'],lat:-6.21,lng:106.90,province:'DKI Jakarta'},
    {city:'Bekasi',districts:['Bekasi Barat','Rawalumbu','Jatiasih','Mustika Jaya'],lat:-6.27,lng:107.00,province:'Jawa Barat'},
    {city:'Tangerang',districts:['Cipondoh','Karawaci','Ciledug','Batuceper'],lat:-6.17,lng:106.63,province:'Banten'},
    {city:'Sidoarjo',districts:['Waru','Buduran','Candi','Taman'],lat:-7.45,lng:112.72,province:'Jawa Timur'},
    {city:'Surabaya',districts:['Rungkut','Wonokromo','Sukolilo','Gubeng'],lat:-7.27,lng:112.75,province:'Jawa Timur'},
    {city:'Bandung',districts:['Coblong','Sukajadi','Antapani','Buahbatu'],lat:-6.91,lng:107.61,province:'Jawa Barat'},
    {city:'Semarang',districts:['Banyumanik','Tembalang','Pedurungan','Ngaliyan'],lat:-6.99,lng:110.42,province:'Jawa Tengah'}
  ];
  const units=['FBLJ','FSDA','COFA','BREEDING'];
  const customers=[];
  const visits=[];
  const visitCounts=new Map();
  const latestDates=new Map();
  for(let i=1;i<=1000;i++){
    const region=cities[(i-1)%cities.length];
    const unit=units[(i-1)%units.length];
    const n=String(i).padStart(4,'0');
    const visited=i<=350;
    const customer={
      customerCode:'MOCK-'+n,
      customerName:'Pelanggan Demo '+n,
      unit,
      customerStatus: i%17===0?'Bad Debt':'Active',
      acknowledgement:visited?(i%9===0?'Tidak Mengakui':'Mengakui'):'Belum dikunjungi',
      address:'Jl. Contoh Niaga No. '+(i%180+1),
      district:region.districts[i%region.districts.length],
      city:region.city,
      province:region.province,
      postalCode:String(10000+(i*37)%89999),
      masterCoordinates:{lat:Number((region.lat+((i%31)-15)*0.0021).toFixed(6)),lng:Number((region.lng+((i%29)-14)*0.0024).toFixed(6))}
    };
    customers.push(customer);
  }
  for(let i=1;i<=500;i++){
    const customer=customers[(i*37-1)%350];
    const month=10+((i-1)%3);
    const day=1+((i*7)%27);
    const date=new Date(Date.UTC(2026,month-1,day));
    const visitDate=date.toISOString().slice(0,10);
    const visit={
      visitId:'DEMO-VST-'+String(i).padStart(4,'0'),
      customerCode:customer.customerCode,
      customerName:customer.customerName,
      unit:customer.unit,
      visitDate,
      acknowledgement:i%8===0?'Tidak Mengakui':'Mengakui',
      customerStatus:i%19===0?'Bad Debt':'Active',
      visitStatus:'Selesai',
      reason:i%8===0?'Meminta konfirmasi ulang':'Pelanggan mengakui tagihan',
      responsiblePosition:['Owner','Finance','Admin','Purchasing'][i%4],
      address:customer.address+', '+customer.district+', '+customer.city,
      visitCoordinates:{
        lat:Number((customer.masterCoordinates.lat+((i%11)-5)*0.00035).toFixed(6)),
        lng:Number((customer.masterCoordinates.lng+((i%13)-6)*0.00032).toFixed(6))
      },
      masterCoordinates:customer.masterCoordinates,
      notes:'Data fiktif untuk pengujian dashboard.'
    };
    visits.push(visit);
    visitCounts.set(customer.customerCode,(visitCounts.get(customer.customerCode)||0)+1);
    if(!latestDates.has(customer.customerCode)||visitDate>latestDates.get(customer.customerCode)) latestDates.set(customer.customerCode,visitDate);
  }
  customers.forEach(c=>{
    c.visitCount=visitCounts.get(c.customerCode)||0;
    c.latestVisitDate=latestDates.get(c.customerCode)||'';
  });
  const markers=customers.map(c=>({
    customerCode:c.customerCode,customerName:c.customerName,unit:c.unit,
    lat:c.masterCoordinates.lat,lng:c.masterCoordinates.lng,
    acknowledgement:c.visitCount?(c.acknowledgement==='Tidak Mengakui'?'Tidak Mengakui':'Mengakui'):'Belum dikunjungi',
    customerStatus:c.customerStatus,visitStatus:c.visitCount?'Dikunjungi':'Belum dikunjungi',
    visitCount:c.visitCount,latestVisitDate:c.latestVisitDate,
    coordinateSource:'Customer Master Geocoding',isVisitedInFilter:c.visitCount>0,
    customerLookupKey:c.customerCode
  }));
  const rows=units.map(unit=>{
    const subset=customers.filter(c=>c.unit===unit);
    const unitVisits=visits.filter(v=>v.unit===unit);
    return {unit,totalCustomers:subset.length,totalVisits:unitVisits.length,
      mengakui:unitVisits.filter(v=>v.acknowledgement==='Mengakui').length,
      tidakMengakui:unitVisits.filter(v=>v.acknowledgement==='Tidak Mengakui').length};
  });
  const labels=['2026-10','2026-11','2026-12'];
  const trend={labels,datasets:[
    {label:'Mengakui',data:labels.map(m=>visits.filter(v=>v.visitDate.slice(0,7)===m&&v.acknowledgement==='Mengakui').length)},
    {label:'Tidak Mengakui',data:labels.map(m=>visits.filter(v=>v.visitDate.slice(0,7)===m&&v.acknowledgement==='Tidak Mengakui').length)}
  ]};
  window.STEER_MOCK_DATA={
    customers,visits,markers,
    options:{months:[{value:'ALL',label:'Semua bulan'},...labels.map(m=>({value:m,label:m}))],units:['ALL',...units],colorBy:['acknowledgement','customerStatus']},
    mapSummary:{markers,totalCustomers:customers.length,visitedCustomers:customers.filter(c=>c.visitCount>0).length,
      customersWithoutGps:0,customersWithGps:customers.length,totalVisits:visits.length,
      acknowledgement:{mengakui:visits.filter(v=>v.acknowledgement==='Mengakui').length,
        tidakMengakui:visits.filter(v=>v.acknowledgement==='Tidak Mengakui').length,
        belumDikunjungi:customers.filter(c=>!c.visitCount).length},
      customerStatus:{active:customers.filter(c=>c.customerStatus==='Active').length,
        badDebt:customers.filter(c=>c.customerStatus==='Bad Debt').length,unknown:0}},
    trend,
    summary:{
      categories:['Mengakui','Tidak Bertemu','Tidak Mengakui'],
      units:units.map(unit=>{
        const unitCustomers=customers.filter(c=>c.unit===unit);
        const statuses=['Active','Bad Debt'].map(status=>{
          const group=unitCustomers.filter(c=>c.customerStatus===status);
          const groupVisits=visits.filter(v=>v.unit===unit&&v.customerStatus===status);
          const categories={
            'Mengakui':groupVisits.filter(v=>v.acknowledgement==='Mengakui').length,
            'Tidak Bertemu':0,
            'Tidak Mengakui':groupVisits.filter(v=>v.acknowledgement==='Tidak Mengakui').length
          };
          return {status,categories,total:Object.values(categories).reduce((a,b)=>a+b,0)};
        });
        return {unit,statuses,total:statuses.reduce((a,b)=>a+b.total,0)};
      })
    }
  };
})();