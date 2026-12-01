'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeIntent,priceForIntent,selectProviders,buildOrder,intentHash}=require('./server_order_core');
const catalog=require('../payments/approved_prices.json');
const now=Date.parse('2026-12-01T18:00:00Z');
const vehicle={brand:'Toyota',model:'Camry',year:2022,color:'White',plateNumberArabic:'123 ABC',plateNumberLatin:'123 ABC',bodyType:'standard'};
const customer={firstName:'Demo',lastName:'Customer',phone:'0500000000'};
const requestId='safe-request-id-1234567890';
const point=(lat,lng)=>({lat,lng});
const make=(extra={})=>({requestId,vehicleId:'vehicle123',serviceCategoryId:'battery',
  serviceOptionId:'activation',pickupLocation:point(24.7136,46.6753),...extra});
const offered=(category='battery',option='activation')=>({status:'approved',isAvailable:true,
  currentLocation:{latitude:24.714,longitude:46.676},
  servicesOffered:{[category]:{options:[{id:option,enabled:true}]}}});
const providers=[{id:'provider123',data:offered()}];
function order(raw=make(),v=vehicle,c=catalog,ps=providers){
  return buildOrder({uid:'customer123',intent:normalizeIntent(raw,now),vehicle:v,customer,
    catalog:c,providers:ps,nowMs:now});
}
test('server replaces customer price with approved 70 SAR',()=>{
  const o=order(); assert.equal(o.price,70);assert.equal(o.status,'pending');
  assert.deepEqual(o.candidateProviderIds,['provider123']);
});
test('cannot submit client-supplied price or provider ids',()=>{
  for (const key of ['price','amount','finalPrice','customerId','candidateProviderIds','usedFreeWash','providerId'])
    assert.throws(()=>normalizeIntent(make({[key]:1}),now),{code:'UNTRUSTED_FIELD'});
});
test('must provide unique request id and owned vehicle id',()=>{
  assert.throws(()=>normalizeIntent(make({requestId:'x'}),now),{code:'INVALID_ID'});
  assert.throws(()=>normalizeIntent(make({vehicleId:'bad/path'}),now),{code:'INVALID_ID'});
});
test('free wash requires verified entitlement from the trusted server',()=>{
  const raw=make({serviceCategoryId:'carwash',serviceOptionId:'washFull',useFreeWash:true});
  const intent=normalizeIntent(raw,now);
  const cp=[{id:'washProvider',data:offered('carwash','washExterior')}];
  assert.throws(()=>buildOrder({uid:'customer123',intent,vehicle,customer,catalog,
    providers:cp,nowMs:now}),{code:'FREE_WASH_NOT_VERIFIED'});
});
test('wash price uses vehicle record size not request value',()=>{
  const carwash=make({serviceCategoryId:'carwash',serviceOptionId:'washFull'});
  const cp=[{id:'washProvider',data:offered('carwash','washExterior')}];
  assert.equal(order(carwash,{...vehicle,bodyType:'standard'},catalog,cp).price,50);
  assert.equal(order(carwash,{...vehicle,bodyType:'large'},catalog,cp).price,60);
  assert.throws(()=>order(carwash,{...vehicle,bodyType:null},catalog,cp),{code:'VEHICLE_SIZE_REQUIRED'});
});
test('towing is priced using recomputed straight line in riyals',()=>{
  const intent=normalizeIntent(make({serviceCategoryId:'towing',serviceOptionId:'regular',
    dropoffLocation:point(24.8136,46.7753)}),now);
  const quote=priceForIntent(intent,vehicle,catalog);
  assert.ok(quote>150&&quote<300);
  const cp=[{id:'towProvider',data:offered('towing','regular')}];
  const o=order(make({serviceCategoryId:'towing',serviceOptionId:'regular',
    dropoffLocation:point(24.8136,46.7753)}),vehicle,catalog,cp);
  assert.equal(o.price,quote);
});
test('reject invalid category/option combination',()=>{
  assert.throws(()=>normalizeIntent(make({serviceCategoryId:'fuel',serviceOptionId:'activation'}),now),
    {code:'INVALID_SERVICE_OPTION'});
});
test('reject absent destination, unexpected destination and invalid coordinate',()=>{
  assert.throws(()=>normalizeIntent(make({serviceCategoryId:'towing',serviceOptionId:'regular'}),now),
    {code:'DROPOFF_REQUIRED'});
  assert.throws(()=>normalizeIntent(make({dropoffLocation:point(24,46)}),now),{code:'UNEXPECTED_DROPOFF'});
  assert.throws(()=>normalizeIntent(make({pickupLocation:point(91,0)}),now),{code:'INVALID_LOCATION'});
});
test('matches only approved, available, compatible providers within 5km',()=>{
  const intent=normalizeIntent(make(),now);
  const items=[...providers,{id:'far',data:{...offered(),currentLocation:{latitude:25,longitude:46}}},
    {id:'offline',data:{...offered(),isAvailable:false}},
    {id:'suspended',data:{...offered(),isSuspended:true}},
    {id:'wrong',data:offered('fuel','petrol91')}];
  assert.deepEqual(selectProviders(items,intent),['provider123']);
  assert.throws(()=>selectProviders(items.filter(x=>x.id!=='provider123'),intent),{code:'NO_NEARBY_PROVIDERS'});
});
test('scheduled request preserves scheduledPending and includes unavailable providers',()=>{
  const raw=make({scheduledAt:'2026-12-02T11:00:00Z'});
  const ps=[{id:'offline',data:{...offered(),isAvailable:false}}];
  const o=order(raw,vehicle,catalog,ps);
  assert.equal(o.status,'scheduledPending');
  assert.equal(o.scheduledAtMs,Date.parse(raw.scheduledAt));
  assert.equal(o.expiresAtMs,undefined);
  assert.deepEqual(o.candidateProviderIds,['offline']);
});
test('reject unsafe schedule and missing catalogue',()=>{
  assert.throws(()=>normalizeIntent(make({scheduledAt:'2026-11-01T00:00:00Z'}),now),{code:'INVALID_SCHEDULE'});
  assert.throws(()=>order(make(),vehicle,{byOption:{}},providers),{code:'PRICE_CATALOG_INCOMPLETE'});
});
test('stable request hash for same customer and intent, different for changed content',()=>{
  const first=normalizeIntent(make(),now);
  const again=normalizeIntent(make(),now+1000);
  assert.equal(intentHash('customer123',first),intentHash('customer123',again));
  assert.notEqual(intentHash('customer123',first),intentHash('different',again));
});
