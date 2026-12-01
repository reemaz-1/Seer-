'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {test} = require('node:test');
const {availableFreeWashes} = require(path.resolve(__dirname,'../payments/price_policy'));
const {normalizeIntent, buildOrder, intentHash} = require(path.resolve(__dirname,'./server_order_core'));
const approvedCatalog = require(path.resolve(__dirname,'../payments/approved_prices.json'));
function intent(opts={}) {return normalizeIntent({requestId:'stage6aaaaaaaaaaaaaaaa',vehicleId:'testVehicle',serviceCategoryId:'carwash',serviceOptionId:'washFull',pickupLocation:{lat:24.7136,lng:46.6753},useFreeWash:true,...opts},Date.now());}
const vehicle={brand:'Toyota',model:'Corolla',year:2020,color:'white',plateNumberArabic:'تست',plateNumberLatin:'TEST',bodyType:'standard'};
const providers=[{id:'p1',data:{status:'approved',isAvailable:true,currentLocation:{latitude:24.7136,longitude:46.6753},servicesOffered:{carwash:{options:[{id:'washFull',enabled:true}]}}}}];
test('reward math: five completed services unlock one free wash',()=>{assert.equal(availableFreeWashes({completedEligible:5,compensations:0,used:0}),1);assert.equal(availableFreeWashes({completedEligible:5,compensations:0,used:1}),0);});
test('reward math: admin complaint compensation adds a free wash',()=>{assert.equal(availableFreeWashes({completedEligible:0,compensations:1,used:0}),1);});
test('free wash must be backend verified before quote is zero',()=>{const i=intent();assert.throws(()=>buildOrder({uid:'customer1',intent:i,vehicle,customer:{},catalog:approvedCatalog,providers,nowMs:Date.now()}),{code:'FREE_WASH_NOT_VERIFIED'});const o=buildOrder({uid:'customer1',intent:i,vehicle,customer:{},catalog:approvedCatalog,providers,nowMs:Date.now(),verifiedFreeWash:true});assert.equal(o.price,0);assert.equal(o.usedFreeWash,true);});
test('scheduled order is server-priced and persists scheduledPending',()=>{const i=intent({useFreeWash:false,scheduledAt:new Date(Date.now()+3600000).toISOString()});const o=buildOrder({uid:'customer1',intent:i,vehicle,customer:{},catalog:approvedCatalog,providers,nowMs:Date.now()});assert.equal(o.status,'scheduledPending');assert.equal(o.price,50);});
test('idempotency fingerprint changes when free-wash flag changes',()=>{const i=intent(),j=intent({useFreeWash:false});assert.notEqual(intentHash('customer1',i),intentHash('customer1',j));});
