'use strict';

// LOCAL-ONLY prototype: trusted tariff and provider matching when creating a
// paid order. Not used by the current Flutter client. Free-wash ledger is not
// implemented; reject reward redemption rather than charge for a free service.
const crypto = require('node:crypto');
const {quoteService} = require('../payments/price_policy');
const {directDistanceKm} = require('../payments/trusted_price_preflight');

class OrderCreationError extends Error {
  constructor(code) { super(code); this.name = 'OrderCreationError'; this.code = code; }
}
const fail = code => { throw new OrderCreationError(code); };
const isId = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,140}$/.test(s);
const isRequestId = s => typeof s === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(s);

const SERVICES = Object.freeze({
  battery: {label:'خدمة البطارية', opts:{activation:['تشغيل البطارية (اشتراك)','شحن'],replace:['تغيير البطارية','تبديل']}},
  fuel: {label:'التزويد بالوقود',opts:{petrol91:['بنزين 91 (أخضر)','٩١'],petrol95:['بنزين 95 (أحمر)','٩٥']}},
  tires: {label:'خدمة الإطارات',opts:{airInflate:['نفخ الإطار بالهواء','نفخ'],patch:['ترقيع الإطار','تصليح'],spareChange:['تغيير الإطار الاحتياطي','تبديل احتياطي'],newTire:['تغيير الإطار بإطار جديد','تركيب جديد']}},
  towing: {label:'خدمة السطحة',opts:{regular:['سطحة عادية','عادية'],hydraulic:['سطحة هيدروليكية','هيدروليك']}},
  carwash: {label:'غسيل السيارة',opts:{washExterior:['غسيل خارجي','خارجي'],washInterior:['غسيل داخلي','داخلي'],washFull:['غسيل داخلي وخارجي','داخلي وخارجي']}},
});
function point(raw, required = true) {
  if (raw == null && !required) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      Object.keys(raw).some(k => !['lat','lng'].includes(k))) fail('INVALID_LOCATION');
  const {lat,lng} = raw;
  if (typeof lat !== 'number' || typeof lng !== 'number' ||
      !Number.isFinite(lat) || !Number.isFinite(lng) ||
      lat < -90 || lat > 90 || lng < -180 || lng > 180) fail('INVALID_LOCATION');
  return {latitude:lat,longitude:lng};
}
function providerPoint(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const latitude = raw.latitude ?? raw.lat;
  const longitude = raw.longitude ?? raw.lng;
  if (typeof latitude !== 'number' || typeof longitude !== 'number' ||
      !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return {latitude,longitude};
}
function normalizeIntent(raw, nowMs) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('INVALID_REQUEST');
  const allowed=['requestId','vehicleId','serviceCategoryId','serviceOptionId',
    'pickupLocation','dropoffLocation','note','scheduledAt','useFreeWash'];
  if (Object.keys(raw).some(k=>!allowed.includes(k))) fail('UNTRUSTED_FIELD');
  if (!isRequestId(raw.requestId) || !isId(raw.vehicleId)) fail('INVALID_ID');
  const service = SERVICES[raw.serviceCategoryId];
  const opt = service?.opts[raw.serviceOptionId];
  if (!opt) fail('INVALID_SERVICE_OPTION');
  if (raw.useFreeWash !== undefined && typeof raw.useFreeWash !== 'boolean') fail('INVALID_REQUEST');
  if (raw.useFreeWash === true && raw.serviceCategoryId !== 'carwash') fail('FREE_WASH_ONLY');
  if (raw.note !== undefined && (typeof raw.note !== 'string' || raw.note.length > 500)) fail('INVALID_NOTE');
  const pickup = point(raw.pickupLocation);
  const dropoff = point(raw.dropoffLocation, false);
  if (raw.serviceCategoryId === 'towing' && !dropoff) fail('DROPOFF_REQUIRED');
  if (raw.serviceCategoryId !== 'towing' && dropoff) fail('UNEXPECTED_DROPOFF');
  let scheduledAtMs=null;
  if (raw.scheduledAt !== undefined && raw.scheduledAt !== null) {
    if (typeof raw.scheduledAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(raw.scheduledAt)) fail('INVALID_SCHEDULE');
    scheduledAtMs=Date.parse(raw.scheduledAt);
    if (!Number.isFinite(scheduledAtMs) || scheduledAtMs <= nowMs || scheduledAtMs > nowMs+48*3600000)
      fail('INVALID_SCHEDULE');
  }
  return {requestId:raw.requestId,vehicleId:raw.vehicleId,
    categoryId:raw.serviceCategoryId,optionId:raw.serviceOptionId,
    pickup,dropoff,note:(raw.note||'').trim(),scheduledAtMs,
    freeWashRequested:raw.useFreeWash === true};
}
function vehicleLabel(vehicle) {
  if (!vehicle || typeof vehicle !== 'object') fail('OWNED_VEHICLE_MISSING');
  if (typeof vehicle.brand !== 'string' || typeof vehicle.model !== 'string' ||
      !Number.isSafeInteger(vehicle.year) || typeof vehicle.color !== 'string' ||
      typeof vehicle.plateNumberArabic !== 'string' || typeof vehicle.plateNumberLatin !== 'string')
    fail('INVALID_VEHICLE_DATA');
  return `${vehicle.brand} ${vehicle.model} ${vehicle.year}`;
}
function priceForIntent(intent, vehicle, catalog, verifiedFreeWash = false) {
  const distanceKm=intent.categoryId==='towing'
    ? directDistanceKm(intent.pickup,intent.dropoff) : undefined;
  let quote;
  try {quote=quoteService({categoryId:intent.categoryId,optionId:intent.optionId,
    sizeId:vehicle.bodyType,distanceKm,freeWashVerified:verifiedFreeWash},catalog);}
  catch (e) {fail(e.code||'INVALID_CATALOG');}
  if (!Number.isSafeInteger(quote.amountHalalas) ||
      (verifiedFreeWash ? quote.amountHalalas !== 0 : quote.amountHalalas <= 0))
    fail('INVALID_AMOUNT');
  return quote.amountHalalas/100;
}
function offersOption(value,category,option) {
  if (!value || typeof value !== 'object') return false;
  const options=value[category]?.options;
  if (!Array.isArray(options)) return false;
  return category==='carwash'
    ? options.some(x=>x && x.enabled===true)
    : options.some(x=>x && x.id===option && x.enabled===true);
}
function selectProviders(providers,intent) {
  if (!Array.isArray(providers)) fail('PROVIDERS_REQUIRED');
  const nearby=[];
  for (const p of providers) {
    const d=p?.data;
    if (!isId(p?.id) || !d || d.status!=='approved' || d.isSuspended===true) continue;
    if (intent.scheduledAtMs===null && d.isAvailable!==true) continue;
    if (!offersOption(d.servicesOffered,intent.categoryId,intent.optionId)) continue;
    const loc=providerPoint(d.currentLocation);
    if (!loc) continue;
    const km=directDistanceKm(intent.pickup,loc);
    if (km<=5) nearby.push({id:p.id,km});
  }
  nearby.sort((a,b)=>a.km-b.km||a.id.localeCompare(b.id));
  if (nearby.length===0) fail('NO_NEARBY_PROVIDERS');
  if (nearby.length>300) fail('TOO_MANY_PROVIDERS');
  return nearby.map(p=>p.id);
}
function intentHash(uid,intent) {
  return crypto.createHash('sha256').update(JSON.stringify({uid,intent})).digest('hex');
}
function buildOrder({uid,intent,vehicle,customer,catalog,providers,nowMs,verifiedFreeWash=false}) {
  if (!isId(uid)) fail('INVALID_CUSTOMER');
  if (!customer || typeof customer!=='object') fail('CUSTOMER_NOT_FOUND');
  const title=vehicleLabel(vehicle);
  if (verifiedFreeWash !== (intent.freeWashRequested === true)) fail('FREE_WASH_NOT_VERIFIED');
  const price=priceForIntent(intent,vehicle,catalog,verifiedFreeWash);
  const candidates=selectProviders(providers,intent);
  const svc=SERVICES[intent.categoryId];
  const meta=svc.opts[intent.optionId];
  const sizeLabel=vehicle.bodyType==='large'?'دفع رباعي':vehicle.bodyType==='standard'?'سيدان':null;
  return {
    customerId:uid,
    customerName:[customer.firstName,customer.lastName].filter(x=>typeof x==='string').join(' ').trim(),
    customerPhone:typeof customer.phone==='string'?customer.phone:'',
    providerPhone:'',providerId:null,
    vehicleId:intent.vehicleId,vehicleTitle:title,vehicleColor:vehicle.color,
    vehiclePlateArabic:vehicle.plateNumberArabic,vehiclePlateLatin:vehicle.plateNumberLatin,
    serviceCategoryId:intent.categoryId,serviceCategoryLabel:svc.label,
    serviceOptionId:intent.optionId,
    serviceOptionLabel:intent.categoryId==='carwash'&&sizeLabel?`${meta[0]} - ${sizeLabel}`:meta[0],
    serviceBranch:meta[1],note:intent.note,price,
    ...(verifiedFreeWash?{usedFreeWash:true,freeWashClaimId:intent.requestId}:{}),
    status:intent.scheduledAtMs===null?'pending':'scheduledPending',
    pickupLocation:intent.pickup,dropoffLocation:intent.dropoff,
    candidateProviderIds:candidates,rejectedBy:[],
    requestHash:intentHash(uid,intent),
    ...(intent.scheduledAtMs===null?{expiresAtMs:nowMs+120000}:{scheduledAtMs:intent.scheduledAtMs}),
  };
}
module.exports={OrderCreationError,normalizeIntent,priceForIntent,offersOption,
  selectProviders,buildOrder,intentHash,point,providerPoint};
