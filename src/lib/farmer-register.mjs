import {todayISO,validDate} from './calendar.mjs';

export const farmerPlans = { unassigned: 'Unassigned', free: 'Free', paid: 'Paid' };
export const farmerGenders = { male: 'Male', female: 'Female' };

/** @param {string|null} birth */
export function farmerAge(birth, today=todayISO()) {
 if(!birth||!validDate(birth)||birth>today||birth.startsWith('0000'))return null;
 return Number(today.slice(0,4))-Number(birth.slice(0,4))-Number(today.slice(5)<birth.slice(5));
}

/** @param {any[]} users @param {string[]} admins @param {Record<string,any[]>} tables */
export function farmerPortfolio(users, admins, tables) {
 const today=todayISO();
 const adminIds = new Set(admins);
 const liveFields = new Map(tables.talazo_monitoring.filter(record => record.environment === 'live').map(record => [record.zone_id,record]));
 const fieldsByFarm = Map.groupBy(tables.talazo_zones, field => field.farm_id);
 const farmsByOwner = Map.groupBy(tables.talazo_farms, farm => farm.owner_id);
 const farmers = users.filter(user => !adminIds.has(user.user_id)).map(user => {
  const farms = (farmsByOwner.get(user.user_id) || []).map(farm => ({
   ...farm, fields: (fieldsByFarm.get(farm.id) || []).map(field => {
    const monitoring=liveFields.get(field.id);
    return {
     id:field.id,name:field.name,crop:field.crop_name,area:Number(field.area_sqm),
     monitoringId:monitoring?.id??null,monitoringStatus:monitoring?.status??null,active:monitoring?.status==='active'&&Boolean(monitoring.provider_id)
    };
   })
  }));
  const fields = farms.flatMap(farm => farm.fields);
  return {
   id: user.user_id, name: user.name, email: user.email, phone: user.phone || '', community: user.community || '',
   status: user.status, plan: user.plan || 'unassigned', registeredAt: user.created_at, farms,
   gender: user.gender ?? null, dateOfBirth: user.date_of_birth ?? null, age: farmerAge(user.date_of_birth,today),
   reportedSqm: user.reported_sqm == null ? null : Number(user.reported_sqm),
   fieldCount: fields.length, monitoredSqm: fields.reduce((area, field) => area + (field.active ? field.area : 0), 0)
  };
 });
 return {
  farmers, total: farmers.length, paid: farmers.filter(farmer => farmer.plan === 'paid').length,
  monitoredSqm: farmers.reduce((area, farmer) => area + farmer.monitoredSqm, 0)
 };
}
