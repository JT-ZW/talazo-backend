import test from 'node:test';
import assert from 'node:assert/strict';
import {farmerAge,farmerPortfolio} from '../src/lib/farmer-register.mjs';

test('age changes on the birthday and stays unknown for missing, invalid or future birth dates', () => {
 assert.equal(farmerAge('2000-11-29','2026-11-28'),25);
 assert.equal(farmerAge('2000-11-28','2026-11-28'),26);
 assert.equal(farmerAge(null,'2026-11-28'),null);
 assert.equal(farmerAge('2026-11-29','2026-11-28'),null);
 assert.equal(farmerAge('2025-02-29','2026-11-28'),null);
});

test('farmer totals exclude administrators and count only mapped active live fields once', () => {
 const users=[
  {user_id:'admin',plan:'paid'},
  {user_id:'paid',plan:'paid',status:'active'},
  {user_id:'legacy',status:'approved'},
  {user_id:'free',plan:'free',status:'active',gender:'female',reported_sqm:50000}
 ];
 /** @param {string} id @param {string} owner_id */
 const farm=(id,owner_id)=>({id,owner_id});
 /** @param {string} id @param {string} farm_id @param {number} area_sqm */
 const field=(id,farm_id,area_sqm)=>({id,farm_id,area_sqm});
 /** @param {string} zone_id @param {string} environment @param {string} status @param {string|null} provider_id */
 const record=(zone_id,environment,status,provider_id='remote')=>({zone_id,environment,status,provider_id});
 const portfolio=farmerPortfolio(users,['admin'],{
  talazo_farms:[farm('a','admin'),farm('b','paid'),farm('c','legacy')],
  talazo_zones:[field('admin','a',90000),field('live','b',12001),field('test','b',80000),field('paused','b',45000),field('unmapped','c',23000)],
  talazo_monitoring:[
   record('admin','live','active'),record('live','live','active'),record('live','test','active'),
   record('test','test','active'),record('paused','live','paused'),record('unmapped','live','active',null)
  ]
 });
 assert.equal(portfolio.total,3);
 assert.equal(portfolio.paid,1);
 assert.equal(portfolio.monitoredSqm,12001);
 assert.equal(portfolio.farmers[2].reportedSqm,50000);
 assert.equal(portfolio.farmers[2].age,null);
 assert.deepEqual(portfolio.farmers[0].farms[0].fields.map((/** @type {{id:string,monitoringStatus:string|null}} */ {id,monitoringStatus})=>[id,monitoringStatus]),[
  ['live','active'],['test',null],['paused','paused']
 ]);
 assert.deepEqual(portfolio.farmers.map(({id,plan,monitoredSqm})=>[id,plan,monitoredSqm]),[
  ['paid','paid',12001],['legacy','unassigned',0],['free','free',0]
 ]);
});
