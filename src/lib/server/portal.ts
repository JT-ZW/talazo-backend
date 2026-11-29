import {fail,redirect,error} from '@sveltejs/kit';
import type {RequestEvent} from '@sveltejs/kit';
import * as env from '$app/env/private';
import * as publicEnv from '$app/env/public';
import {identity,rpc,hectares,month,service,origin,provider,syncMonitoring,safeMessage} from './pilot';
import {supportCategories,supportStatuses} from '../support';
import {impactMetrics,isImpactMetric} from '../impact';
import {sensedMap} from '../satellite.mjs';
import {weatherPoint,weatherDays} from '../weather.mjs';
import {standardCrop} from '../crops.mjs';
import {insightPages,activeInsightZoneIds} from '../insight-pages.mjs';
import {matchesRegisteredBoundary,farmonaut} from './farmonaut.mjs';
import {checkLiveConnection,findRegisteredField,fieldDetails} from './live-connection.mjs';
import {imageDates,imageLayers} from '../imagery.mjs';
import {providerProduct} from './products';
import {createSupabase} from './supabase';
import {monitoringConfirmed} from './monitoring-confirmation.mjs';
import {applyFieldChange} from './field-changes';
import {farmerAge,farmerGenders,farmerPlans,farmerPortfolio} from '../farmer-register.mjs';
import {boundaryJSON,parseBoundary} from '../map-boundary.mjs';

// Fetch successive RLS-scoped pages in stable primary-key order. A silent
// 500-row limit made portfolio totals and admin queues incomplete at scale.
async function rows(client:ReturnType<typeof createSupabase>,table:string,keys=['id'],draftsOnly=false){
 const all:any[]=[];
 for(let offset=0;offset<50000;offset+=500){
  let query=client.from(table).select('*');if(draftsOnly)query=query.is('registered_user',null);for(const key of keys)query=query.order(key);
  const result=await query.range(offset,offset+499);
  if(result.error)error(503,'Farm data could not be loaded. Please retry or contact Talazo.');
  all.push(...(result.data||[]));if((result.data||[]).length<500)return all;
 }
 error(503,'This workspace needs a paginated portfolio view. Please contact Talazo.');
}

export async function loadPortal(event:RequestEvent,admin=false) {
 const auth=await identity(event,admin);
 const allowed=admin?['overview','users','quota','requests','operations','crops','impact','support']:['overview','farms','satellite','weather','analysis','account',...insightPages.map(([id])=>id)];
 if(!allowed.includes(event.params.section||'')) error(404,'Page not found');
 const queries=['talazo_farms','talazo_zones','talazo_monitoring','talazo_observations','talazo_periods','talazo_allocations','talazo_weather','talazo_field_activities','talazo_crop_catalog'];
 const keys:Record<string,string[]>={talazo_observations:['monitoring_id'],talazo_periods:['period'],talazo_allocations:['period','user_id'],talazo_weather:['zone_id','environment'],talazo_crop_catalog:['code']};
 const results=await Promise.all(queries.map(t=>rows(auth.client,t,keys[t]||['id'])));
 const tables=Object.fromEntries(queries.map((t,i)=>[t,results[i]]));
 const users=auth.isAdmin?await rows(auth.client,'talazo_accounts',['user_id']):[];
 let farmerRegisterAvailable=false,farmerDrafts:any[]=[];
 let portfolio=farmerPortfolio([],[],tables);
 if(admin&&['users','impact'].includes(event.params.section||'')){
  const admins=await auth.client.rpc('talazo_farmer_admin_ids');
  farmerRegisterAvailable=!admins.error;
  if(admins.error&&!['PGRST202','42883'].includes(admins.error.code))error(503,'The farmer register could not be loaded.');
  if(farmerRegisterAvailable){
   portfolio=farmerPortfolio(users,admins.data||[],tables);
   if(event.params.section==='users')farmerDrafts=await rows(auth.client,'talazo_farmer_drafts',['id'],true);
  }
 }
 let impactEntries:any[]=[];
 let impactAvailable=true;
 if(admin&&event.params.section==='impact'){
  const probe=await auth.client.from('talazo_impact_entries').select('id').limit(1);
  if(probe.error?.code==='PGRST205'||probe.error?.code==='42P01')impactAvailable=false;
  else if(probe.error)error(503,'Impact records could not be loaded.');
  else impactEntries=await rows(auth.client,'talazo_impact_entries');
 }
 let supportAvailable=true,supportRequests:any[]=[];
 if((!admin&&event.params.section==='account')||(admin&&event.params.section==='support')){
  let probe=auth.client.from('talazo_support_requests').select('id');
  if(!admin)probe=probe.eq('requester',auth.user.id);
  const result=await probe.limit(1);
  if(result.error?.code==='PGRST205'||result.error?.code==='42P01')supportAvailable=false;
  else if(result.error)error(503,'Support requests could not be loaded.');
  else if(admin)supportRequests=await rows(auth.client,'talazo_support_requests');
  else{
   const own=await auth.client.from('talazo_support_requests').select('*').eq('requester',auth.user.id).order('created_at',{ascending:false}).limit(100);
   if(own.error)error(503,'Support requests could not be loaded.');
   supportRequests=own.data||[];
  }
 }
 const events=admin?await auth.client.from('talazo_events').select('*').order('created_at',{ascending:false}).limit(30):null;
 const insightZoneIds=activeInsightZoneIds(tables.talazo_farms,tables.talazo_zones,tables.talazo_monitoring,provider().environment);
 const providerFields=admin?await rows(auth.client,'talazo_provider_fields',['provider_id']):[];
 const providerStatus=admin?await auth.client.from('talazo_provider_sync').select('checked_at,error').eq('id',true).maybeSingle():null;
 const jobs=admin?await rows(auth.client,'talazo_jobs',['name']):[];
 const changes=(await rows(auth.client,'talazo_field_changes')).filter(c=>tables.talazo_monitoring.some((m:any)=>m.id===c.monitoring_id&&m.environment===provider().environment));
 const alerts=await rows(auth.client,'talazo_alerts');
 const historyRequests=await rows(auth.client,'talazo_history_requests');
 const alertPreference=await auth.client.from('talazo_alert_preferences').select('enabled,ndvi_drop').eq('user_id',auth.user.id).maybeSingle();
 return {admin,isAdmin:auth.isAdmin,section:event.params.section,name:auth.account?.name||'Talazo administrator',userId:auth.user.id,insightZoneIds,farmerRegisterAvailable,farmerDrafts,portfolio,
  tables,users,jobs,changes,alerts,historyRequests,supportAvailable,supportRequests,accountEmail:!admin&&event.params.section==='account'?auth.user.email:null,accountStatus:auth.account?.status,impactEntries,impactAvailable,alertPreference:alertPreference.data,providerFields,providerStatus:providerStatus?.data||null,events:events?.data||[],period:month(),environment:provider().environment,initialZone:event.url.searchParams.get('field')||'',
  liveRegistrationIssue:tables.talazo_monitoring.some((m:any)=>m.environment==='live'&&m.status==='uncertain'),
  emailReady:Boolean(env.RESEND_API_KEY&&env.INVITATION_FROM),providerConfigured:Boolean(env.FARMONAUT_API_KEY),mapsConfigured:Boolean(publicEnv.PUBLIC_GOOGLE_MAPS_API_KEY)};
}
async function sendInvitation(email:string,link:string,name:string) {
 if(!env.RESEND_API_KEY||!env.INVITATION_FROM) throw new Error('Email delivery is not configured. Use the generated access link.');
 const response=await fetch('https://api.resend.com/emails',{
  method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},
  body:JSON.stringify({from:env.INVITATION_FROM,to:[email],subject:'Your Talazo farm dashboard is ready',text:`Hello ${name},\n\nYour Talazo account has been approved. Activate your account and set your password:\n${link}\n\nYou can then set up your farm and request satellite monitoring. If the link expires, contact Talazo for a new one.`}),signal:AbortSignal.timeout(20000)
 });
 if(!response.ok) throw new Error('Email delivery failed. The account remains approved; generate a new link to retry.');
}
function farmerDemographics(gender:unknown,dateOfBirth:unknown,reportedArea:unknown){
 if(typeof gender!=='string'||(gender&&!Object.hasOwn(farmerGenders,gender)))throw new Error('Select Male or Female.');
 if(typeof dateOfBirth!=='string'||(dateOfBirth&&farmerAge(dateOfBirth)===null))throw new Error('Enter a valid date of birth on or before today.');
 if(typeof reportedArea!=='string')throw new Error('Enter reported area in hectares.');
 const reportedSqm=reportedArea.trim()?hectares(reportedArea.trim()):null;
 if(reportedSqm===0)throw new Error('Reported area must be greater than zero.');
 return {gender,dateOfBirth,reportedSqm};
}

async function farmerRegistrationInput(event:RequestEvent){
 const form=await event.request.formData();
 const id=String(form.get('id')||'');
 const input=String(form.get('payload')||'');
 if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||new TextEncoder().encode(input).length>200000)
  throw new Error('The registration is invalid or the field boundaries are too large.');
 const raw=JSON.parse(input);
 function field(value:unknown,max:number){
  if(typeof value!=='string'||value.length>max)throw new Error('Review the length of the registration details.');
  return value.trim();
 }
 if(!raw||!['full','invite'].includes(raw.mode)||!Object.hasOwn(farmerPlans,raw.plan)||!Array.isArray(raw.fields)||raw.fields.length>20)
  throw new Error('Choose a registration type and plan, and enter up to 20 fields.');
 const fields=(raw.fields as Record<string,unknown>[]).map(item=>({
  name:field(item?.name,120),crop:field(item?.crop,120),sowing:field(item?.sowing,10),
  notes:field(item?.notes,2000),boundary:field(item?.boundary,50000)
 }));
 const demographics=farmerDemographics(raw.gender??'',raw.dateOfBirth??'',raw.reportedArea??'');
 const payload={
  ...demographics,reportedArea:demographics.reportedSqm===null?'':String(demographics.reportedSqm/10000),
  mode:raw.mode,plan:raw.plan,name:field(raw.name,120),email:field(raw.email,254).toLowerCase(),
  phone:field(raw.phone,60),community:field(raw.community,120),
  farm:field(raw.farm,120),district:field(raw.district,120),fields:raw.mode==='full'?fields:[]
 };
 return {id,payload};
}

async function registerMonitoring(client:ReturnType<typeof createSupabase>,id:string){
 const p=provider();
 if(!env.FARMONAUT_API_KEY)throw new Error('Configure the Farmonaut key first.');
 const db=service();
 const current=await client.from('talazo_monitoring').select('environment').eq('id',id).single();
 if(!current.data||current.data.environment!==p.environment)throw new Error('Request does not match the configured environment.');
 const claimed=await rpc(client,'talazo_claim',{p_id:id,p_period:month()});
 const z=claimed.zone;
 let value;let candidateId:string|undefined;
 try{
  const ring=z.boundary.coordinates[0];
  // Farmonaut test creation returns placeholder text, not a FieldID. Test reads
  // accept a sample ID; it is never a real mapping and cannot enter live mode.
  if(p.testing)value={FieldID:'1'};
  else if(claimed.monitoring.status==='paused'&&claimed.monitoring.provider_id){
   const resumed=await p.call('resumeFieldMonitoring',{FieldID:claimed.monitoring.provider_id});
   if(!monitoringConfirmed(resumed,'resumed'))throw new Error('Resume confirmation requires reconciliation.');
   value={FieldID:claimed.monitoring.provider_id};
  }else{
   const farm=await client.from('talazo_farms').select('name,district').eq('id',z.farm_id).single();
   if(farm.error||!farm.data)throw new Error('Farm details could not be loaded.');
   value=await p.call('submitField',{CropCode:z.crop_code,FieldName:fieldDetails(z,farm.data).FieldDescription,Points:ring.slice(0,-1),...(z.sowing_date?{SowingDate:String(Math.floor(Date.parse(z.sowing_date+'T00:00:00Z')/1000))}:{})});
  }
  if(!value?.FieldID)throw new Error('Registration response needs reconciliation.');
  candidateId=String(value.FieldID);
  if(!p.testing){
   const verified=await p.call('getFarmerData',{FieldID:candidateId});
   if(!matchesRegisteredBoundary(verified,candidateId,ring.slice(0,-1)))throw new Error('Provider did not confirm the registered boundary.');
  }
  const saved=await db.from('talazo_monitoring').update({provider_id:String(value.FieldID),status:'awaiting'}).eq('id',id);
  if(saved.error)throw new Error('Registration storage needs reconciliation.');
 }catch{
  await db.from('talazo_monitoring').update({status:'uncertain',...(candidateId?{provider_id:candidateId}:{}),error:'Registration needs administrator reconciliation. The provider must confirm the field identifier and boundary. Do not resubmit blindly.'}).eq('id',id);
  throw new Error('Registration is uncertain. Capacity stays reserved until reconciled.');
 }
 await syncMonitoring(id);
 return {message:p.testing?'Sample preview enabled. No field was registered with Farmonaut. All observations are samples.':'Field registered and synchronization started.'};
}

/** Form actions remain server-side, use SvelteKit same-origin checks, and never trust a submitted provider ID. */
export const portalActions={
 saveFarmerDraft:async(event:RequestEvent)=>{
  const {client}=await identity(event,true);
  try{
   const {id,payload}=await farmerRegistrationInput(event);
   await rpc(client,'talazo_save_farmer_draft',{p_id:id,p_payload:payload});
   return {message:'Farmer draft saved.'};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 registerFarmer:async(event:RequestEvent)=>{
  const {client}=await identity(event,true);
  try{
   const {id,payload}=await farmerRegistrationInput(event);
   const {email,name}=payload;
   if(!name||!/^\S+@[^\s@]+\.\S+$/.test(email)||email.split('@').length!==2)throw new Error('Enter a farmer name and valid email address.');
   if(!payload.gender)throw new Error('Select the farmer’s gender.');
   const fields=payload.fields.map(field=>{
    if(!field.name||!field.crop||!field.boundary)throw new Error('Enter a name, crop and boundary for every field.');
    let boundary;
    try{boundary=JSON.parse(boundaryJSON(parseBoundary(field.boundary)));}catch{throw new Error('Each field needs a closed GeoJSON boundary with 3 to 500 corners.');}
    return {...field,boundary,cropCode:standardCrop(field.crop).code};
   });
   if(payload.mode==='full'&&(!payload.farm||!fields.length))throw new Error('Add a farm and at least one field, or invite the farmer to complete setup.');
   const existing=await client.from('talazo_accounts').select('user_id,status').eq('email',email).maybeSingle();
   if(existing.error)throw new Error('Could not check the farmer register.');
   if(existing.data){
    const draft=await client.from('talazo_farmer_drafts').select('registered_user').eq('id',id).maybeSingle();
    if(draft.data?.registered_user===existing.data.user_id)
     return {message:'This farmer is already registered. Open their record to generate a fresh access link.'};
    throw new Error('This farmer is already registered. Open their record to manage access.');
   }
   const db=service();
   const options={redirectTo:origin()+'/activate',data:{display_name:name}};
   let type:'invite'|'magiclink'='invite';
   let generated=await db.auth.admin.generateLink({type,email,options});
   if(['email_exists','user_already_exists'].includes(generated.error?.code||'')){
    type='magiclink';
    generated=await db.auth.admin.generateLink({type,email,options});
   }
   if(generated.error||!generated.data?.user||!generated.data.properties?.hashed_token)
    throw new Error('Could not prepare farmer access. Check Supabase Auth and try again.');
   await rpc(client,'talazo_register_farmer',{p_id:id,p_user:generated.data.user.id,p_payload:{...payload,fields}});
   const invitation=origin()+'/auth/confirm?token_hash='+encodeURIComponent(generated.data.properties.hashed_token)+'&type='+type;
   return {message:'Farmer registered and active. Share the private link to let them set up access.',invitation};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 farmerPlan:async(event:RequestEvent)=>{
  const {client}=await identity(event,true);
  const form=await event.request.formData();
  try{
   if(!Object.hasOwn(farmerPlans,String(form.get('plan'))))throw new Error('Choose a valid farmer plan.');
   await rpc(client,'talazo_farmer_plan',{p_user:form.get('user'),p_plan:form.get('plan')});
   return {message:'Farmer plan updated.'};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 farmerDemographics:async(event:RequestEvent)=>{
  const {client}=await identity(event,true);
  const form=await event.request.formData();
  try{
   const info=farmerDemographics(form.get('gender'),form.get('dateOfBirth'),form.get('reportedArea'));
   await rpc(client,'talazo_farmer_demographics',{
    p_user:form.get('user'),p_gender:info.gender||null,p_birth:info.dateOfBirth||null,p_reported_sqm:info.reportedSqm
   });
   return {message:'Farmer details updated.'};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 supportRequest:async(event:RequestEvent)=>{
  const {client}=await identity(event);
  const form=await event.request.formData();
  const category=String(form.get('category')||''),subject=String(form.get('subject')||'').trim(),message=String(form.get('message')||'').trim();
  if(!Object.hasOwn(supportCategories,category)||!subject||subject.length>120||!message||message.length>2000)
   return fail(400,{message:'Choose a category and enter a subject and message.'});
  const result=await client.from('talazo_support_requests').insert({category,subject,message});
  if(result.error)return fail(503,{message:'The support request could not be saved. Please retry or contact your Talazo coordinator.'});
  return {message:'Support request sent to the Talazo team.'};
 },
 supportReply:async(event:RequestEvent)=>{
  const {client}=await identity(event,true);
  const form=await event.request.formData();
  const id=String(form.get('request')||''),status=String(form.get('status')||''),reply=String(form.get('reply')||'').trim();
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)||!Object.hasOwn(supportStatuses,status)||reply.length>2000)
   return fail(400,{message:'Choose a valid status and enter up to 2,000 characters for the response.'});
  const result=await client.from('talazo_support_requests').update({status,reply}).eq('id',id).select('id').maybeSingle();
  if(result.error||!result.data)return fail(503,{message:'The support update could not be saved.'});
  return {message:'Support request updated.'};
 },
 impactEntry:async(event:RequestEvent)=>{
  const {client}=await identity(event,true);
  const form=await event.request.formData();
  const metric=String(form.get('metric')||'');
  const period=String(form.get('period')||'')+'-01';
  const input=String(form.get('value')||'').trim();
  const value=Number(input),evidence=String(form.get('evidence')||'').trim();
  if(!isImpactMetric(metric)||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(period)||period>month()||
   !input||!Number.isFinite(value)||value<0||value>impactMetrics[metric].max||
   ('whole' in impactMetrics[metric]&&!Number.isInteger(value))||!evidence||evidence.length>2000)
   return fail(400,{message:'Enter a valid metric, reporting month, value and evidence note.'});
  const result=await client.from('talazo_impact_entries').insert({metric,period,value,evidence});
  if(result.error)return fail(503,{message:'The impact update could not be saved. Check that the impact database migration is applied.'});
  return {message:'Impact update recorded.'};
 },
 alertPreferences:async(event:RequestEvent)=>{const a=await identity(event);const f=await event.request.formData();try{await rpc(a.client,'talazo_set_alert_preferences',{p_enabled:f.get('enabled')==='true',p_threshold:Number(f.get('threshold'))});return {message:'In-app alert preferences saved.'};}catch(e){return fail(400,{message:safeMessage(e)});}},
 acknowledgeAlert:async(event:RequestEvent)=>{const a=await identity(event);const f=await event.request.formData();try{await rpc(a.client,'talazo_acknowledge_alert',{p_id:f.get('alert')});return {message:'Alert marked reviewed.'};}catch(e){return fail(400,{message:safeMessage(e)});}},
 requestHistory:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();let claimed:string|undefined;
  try{if(f.get('confirmed')!=='true')throw Error('Confirm the provider history allowance before requesting processing.');const p=provider(),id=String(f.get('monitoring')),day=String(f.get('date'));
   const monitoring=await a.client.from('talazo_monitoring').select('*').eq('id',id).single();const m=monitoring.data;if(!m||m.environment!==p.environment||m.status!=='active')throw Error('Active field required.');
   const obs=await a.client.from('talazo_observations').select('data').eq('monitoring_id',id).single();if(imageDates(obs.data?.data?.products?.getSensedDays?.value).includes(day.replaceAll('-','')))throw Error('That date is already available; select it in the imagery timeline.');
   claimed=await rpc(a.client,'talazo_claim_history',{p_monitoring:id,p_date:day});
   const result=await p.call('requestPreviousSatelliteData',{FieldID:m.provider_id,RequestedDate:day.replaceAll('-','')});if(typeof result!=='string'||!/request|success|process|minute/i.test(result))throw Error('Provider confirmation was not recognized.');
   const saved=await service().from('talazo_history_requests').update({state:'processing'}).eq('id',claimed);if(saved.error)throw Error('History confirmation could not be saved.');
   return {message:'Historical processing requested. Dates become selectable after the provider supplies them.'};
  }catch(e){if(claimed)await service().from('talazo_history_requests').update({state:'uncertain'}).eq('id',claimed);return fail(400,{message:claimed?'Historical request outcome needs verification. Do not resubmit the same request.':safeMessage(e)});}
 },
 requestChange:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();
  try{const m=await a.client.from('talazo_monitoring').select('id').eq('id',String(f.get('monitoring'))).eq('environment',provider().environment).single();if(!m.data)throw Error('Field access in the current environment required.');const crop=standardCrop(String(f.get('crop')||''));await rpc(a.client,'talazo_request_change',{p_monitoring:m.data.id,p_crop:crop.code,p_name:crop.entered,p_sowing:f.get('sowing')||null,p_boundary:f.get('boundary')?JSON.parse(String(f.get('boundary'))):null});return {message:'Field change submitted for Talazo review. Current monitoring remains unchanged until approval.'};}catch(e){return fail(400,{message:safeMessage(e)});}
 },
 cancelChange:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();try{await rpc(a.client,'talazo_cancel_change',{p_id:f.get('change')});return {message:'Pending change cancelled.'};}catch(e){return fail(400,{message:safeMessage(e)});}
 },
 approveChange:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  try{const found=await a.client.from('talazo_field_changes').select('id,talazo_monitoring(environment)').eq('id',String(f.get('change'))).single();if((found.data?.talazo_monitoring as any)?.environment!==provider().environment)throw Error('Change belongs to another provider environment.');const change=await rpc(a.client,'talazo_claim_change',{p_id:f.get('change')});await applyFieldChange(change);return {message:'Provider field change verified and saved. Old season data is archived; fresh monitoring will load next.'};}catch(e){return fail(400,{message:safeMessage(e)});}
 },
 reconcileChange:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  try{const result=await a.client.from('talazo_field_changes').select('*,talazo_monitoring(provider_id,environment)').eq('id',String(f.get('change'))).single();const c=result.data;if(!c||!['applying','uncertain'].includes(c.state))throw Error('Only unresolved field changes can be verified.');await applyFieldChange({...c,lease:c.lease_id,...c.talazo_monitoring},true);return {message:'Provider read-back verified. The approved field change is complete.'};}catch(e){return fail(400,{message:safeMessage(e)});}
 },
 importProvider:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  try{
   if(provider().testing)throw Error('Import is available only in live mode.');
   const id=String(f.get('provider_id')||'');
   const mapped=await a.client.from('talazo_monitoring').select('id').eq('environment','live').eq('provider_id',id).maybeSingle();
   if(mapped.data)throw Error('This provider field is already connected. Use its review action instead.');
   const result=await rpc(a.client,'talazo_apply_provider_field',{p_provider_id:id,p_farm:String(f.get('farm')||''),p_name:String(f.get('name')||'')||null});
   let message='Existing Farmonaut field imported and assigned. No new paid field was created.';
   try{await syncMonitoring(result.monitoring);}catch{message+=' Observations will load when the provider is ready; check the monitoring status.';}
   return {message};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 acceptProvider:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  try{
   if(provider().testing)throw Error('Provider reconciliation requires live mode.');
   const result=await rpc(a.client,'talazo_apply_provider_field',{p_provider_id:String(f.get('provider_id')||''),p_accept_boundary:true});
   let message='Provider changes applied after boundary, ownership and hectare checks.';
   try{await syncMonitoring(result.monitoring);}catch{message+=' Monitoring needs review or is waiting for provider data.';}
   return {message};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 connection:async(event:RequestEvent)=>{
  await identity(event,true);
  const checks=await checkLiveConnection(farmonaut({key:env.FARMONAUT_API_KEY||'',testMode:'false'}));
  const result={message:checks.every(c=>c.ok)?'Production account and field-list requests succeeded. Field imagery still requires a verified mapping and observation date.':'Production connection has an issue. Review the endpoint results below.',connectionChecks:checks,connectionCheckedAt:new Date().toISOString()};
  return checks.every(c=>c.ok)?result:fail(503,result);
 },
 discover:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  try{
   const id=String(f.get('monitoring')||'');
   const record=await a.client.from('talazo_monitoring').select('*,talazo_zones(id,boundary)').eq('id',id).single();
   if(!record.data||record.data.environment!=='live'||record.data.status!=='uncertain')throw new Error('Only uncertain live registrations can be reconciled here.');
   const providerId=await findRegisteredField(farmonaut({key:env.FARMONAUT_API_KEY||'',testMode:'false'}),record.data.talazo_zones as any);
   const saved=await service().from('talazo_monitoring').update({provider_id:providerId,status:'awaiting',error:null}).eq('id',id).eq('status','uncertain').select('id');
   if(saved.error||!saved.data?.length)throw new Error('The mapping changed. Reload before reconciling.');
   await service().from('talazo_events').insert({actor:a.user.id,action:'live_field_reconciled',resource:id});
   if(provider().environment==='live')await syncMonitoring(id);
   return {message:'Existing Farmonaut field verified and connected. No duplicate registration was submitted.'};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 details:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  try{
   const id=String(f.get('monitoring')||'');const p=provider();
   const record=await a.client.from('talazo_monitoring').select('*,talazo_zones(id,name,boundary,talazo_farms(name,district))').eq('id',id).single();
   const m=record.data;const z=m?.talazo_zones as any;
   if(!m?.provider_id||m.environment!==p.environment||!['active','awaiting'].includes(m.status))throw new Error('A connected field is required.');
   if(p.testing)throw new Error('Sample fields cannot change Farmonaut account details.');
   const metadata=await p.call('getFarmerData',{FieldID:m.provider_id});
   if(!matchesRegisteredBoundary(metadata,m.provider_id,z.boundary.coordinates[0].slice(0,-1)))throw new Error('The provider boundary could not be verified. No details were changed.');
   const result=await p.call('change_field_data',{FieldID:m.provider_id,...fieldDetails(z,z.talazo_farms)});
   if(result?.data!=='changed successfully')throw new Error('Farmonaut did not confirm the details update. Check your account before retrying.');
   await service().from('talazo_events').insert({actor:a.user.id,action:'provider_details_updated',resource:id});
   return {message:'Farm and field name and district synchronized to Farmonaut.'};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 signout:async(event:RequestEvent)=>{
  const {error}=await createSupabase(event.cookies).auth.signOut();
  if(error)return fail(503,{message:'Sign-out could not be completed. Please try again.'});
  redirect(303,'/login');
 },
 quota:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  try{await rpc(a.client,'talazo_set_quota',{p_period:String(f.get('period'))+'-01',p_sqm:hectares(f.get('hectares'))});return {message:'Monthly quota saved.'};}catch(e){return fail(400,{message:safeMessage(e)});}
 },
 allocation:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  try{await rpc(a.client,'talazo_allocate',{p_period:String(f.get('period'))+'-01',p_user:f.get('user'),p_sqm:hectares(f.get('hectares'))});return {message:'Farmer allocation saved.'};}catch(e){return fail(400,{message:safeMessage(e)});}
 },
 invite:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  const email=String(f.get('email')||'').trim().toLowerCase();const name=String(f.get('name')||'').trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!name||name.length>120)return fail(400,{message:'Enter a valid email and farmer name.'});
  try{
   const db=service();
   const existing=await a.client.from('talazo_accounts').select('user_id,status').eq('email',email).maybeSingle();
   if(existing.error) throw new Error('Could not check existing approvals.');
   if(existing.data?.status==='suspended')throw new Error('Reactivate this farmer before creating a new access link.');
   if(f.get('delivery')==='supabase'){
    if(existing.data){
     const sent=await db.auth.resetPasswordForEmail(email,{redirectTo:origin()+'/auth/landing'});
     if(sent.error)throw new Error('Supabase could not send the access email. Check email delivery settings and rate limits.');
    }else{
     const sent=await db.auth.admin.inviteUserByEmail(email,{redirectTo:origin()+'/auth/landing',data:{display_name:name}});
     if(sent.error||!sent.data.user)throw new Error('Invitation could not be sent. Check Supabase email delivery or generate a private access link instead.');
     await rpc(a.client,'talazo_approve',{p_user:sent.data.user.id,p_email:email,p_name:name});
    }
    return {message:'Access email requested through Supabase. Delivery depends on your configured email service; the farmer must activate their account.'};
   }
   const type=existing.data?'magiclink':'invite';
   const generated=await db.auth.admin.generateLink({type,email,options:{redirectTo:origin()+'/activate'}});
   if(generated.error||!generated.data?.user||!generated.data.properties?.hashed_token)throw new Error('Could not generate the invitation. Check the identity in Supabase and retry.');
   await rpc(a.client,'talazo_approve',{p_user:generated.data.user.id,p_email:email,p_name:name});
   const link=origin()+'/auth/confirm?token_hash='+encodeURIComponent(generated.data.properties.hashed_token)+'&type='+type;
   if(f.get('delivery')==='email')await sendInvitation(email,link,name);
   return {message:f.get('delivery')==='email'?'Farmer approved and invitation sent.':'Farmer approved. Share this private, single-use access link with the farmer.',invitation:f.get('delivery')==='email'?null:link};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 status:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  try{await rpc(a.client,'talazo_account_status',{p_user:f.get('user'),p_status:f.get('status')});return {message:'Account status updated.'};}catch(e){return fail(400,{message:safeMessage(e)});}
 },
 farm:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();
  try{
   const owner=a.isAdmin?String(f.get('owner')||a.user.id):a.user.id;
   if(a.isAdmin&&owner===a.user.id&&!a.account)await rpc(a.client,'talazo_approve',{p_user:a.user.id,p_email:a.user.email,p_name:'Talazo administrator'});
   const farmId=await rpc(a.client,'talazo_add_farm',{p_owner:owner,p_name:String(f.get('name')||''),p_district:String(f.get('district')||'')});return {message:'Farm saved. Add its first field below.',savedFarm:farmId};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 editFarm:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();
  try{
   await rpc(a.client,'talazo_edit_farm',{p_farm:f.get('farm'),p_name:f.get('name'),p_district:f.get('district')});
   return {message:'Farm details updated.'};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 deleteFarm:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();
  try{await rpc(a.client,'talazo_delete_farm',{p_farm:f.get('farm')});return {message:'Farm deleted.'};}
  catch(e){return fail(400,{message:safeMessage(e)});}
 },
 editZoneNotes:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();
  try{
   await rpc(a.client,'talazo_edit_zone_notes',{p_zone:f.get('zone'),p_notes:f.get('notes')});
   return {message:'Field notes updated.'};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 deleteZone:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();
  try{await rpc(a.client,'talazo_delete_zone',{p_zone:f.get('zone')});return {message:'Field deleted.'};}
  catch(e){return fail(400,{message:safeMessage(e)});}
 },
 zone:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();
  try{
   const boundary=JSON.parse(String(f.get('boundary')||''));
   if(JSON.stringify(boundary).length>50000)throw new Error('Boundary is too complex.');
   const crop=standardCrop(f.get('crop_name'));
   const id=await rpc(a.client,'talazo_add_zone',{p_farm:f.get('farm'),p_name:String(f.get('name')||''),p_boundary:boundary,p_crop:crop.code,p_crop_name:crop.entered,p_sowing:f.get('sowing')||null,p_notes:String(f.get('notes')||'')});
   const field=await a.client.from('talazo_zones').select('area_sqm,crop_code,talazo_farms(owner_id)').eq('id',id).single();
   const owner=(field.data?.talazo_farms as any)?.owner_id;
   const allowance=await a.client.from('talazo_allocations').select('sqm').eq('user_id',owner).eq('period',month()).maybeSingle();
   const farms=await a.client.from('talazo_farms').select('id').eq('owner_id',owner);
   const areas=await a.client.from('talazo_zones').select('area_sqm').in('farm_id',(farms.data||[]).map(f=>f.id));
   const total=(areas.data||[]).reduce((sum,z)=>sum+Number(z.area_sqm),0);
   const warning=total>Number(allowance.data?.sqm||0)?' Your total mapped land exceeds this farmer’s monitoring allocation. Additional hectares need Talazo approval before all fields can be monitored.':'';
   return {message:`Field saved: ${(Number(field.data?.area_sqm)/10000).toFixed(4)} ha.${warning}${field.data?.crop_code==='999'?' The crop name was saved for administrator classification.':''}`};
  }catch(e){return fail(400,{message:e instanceof SyntaxError?'Draw a boundary or enter valid GeoJSON.':safeMessage(e)});}
 },
 classify:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  try{await rpc(a.client,'talazo_classify_crop',{p_zone:f.get('zone'),p_code:f.get('code')});return {message:'Crop standardized. The farmer’s original wording is preserved.'};}
  catch(e){return fail(400,{message:safeMessage(e)});}
 },
 reconcile:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();
  try{
   const id=String(f.get('monitoring')||''),providerId=String(f.get('provider_id')||'').trim();
   if(!/^[A-Za-z0-9_-]{1,120}$/.test(providerId))throw new Error('Enter the field ID from your Farmonaut account.');
   const record=await a.client.from('talazo_monitoring').select('*,talazo_zones(boundary)').eq('id',id).single();
   if(!record.data||record.data.environment!=='live'||record.data.status!=='uncertain')throw new Error('Only uncertain live registrations can be reconciled here.');
   const p=farmonaut({key:env.FARMONAUT_API_KEY||'',testMode:'false'});
   const metadata=await p.call('getFarmerData',{FieldID:providerId});
   if(!matchesRegisteredBoundary(metadata,providerId,(record.data.talazo_zones as any).boundary.coordinates[0].slice(0,-1)))throw new Error('Farmonaut did not confirm that this ID matches the saved boundary. No mapping was changed.');
   const saved=await service().from('talazo_monitoring').update({provider_id:providerId,status:'awaiting',error:null}).eq('id',id).eq('status','uncertain').select('id');
   if(saved.error||!saved.data?.length)throw new Error('The mapping could not be saved. It may already be assigned or its status changed.');
   if(provider().environment==='live')await syncMonitoring(id);
   return {message:provider().environment==='live'?'Live field verified and synchronization started.':'Live field verified. Set FARMONAUT_TEST_MODE=false in the server configuration to use live monitoring.'};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 request:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();
  try{await rpc(a.client,'talazo_request',{p_zone:f.get('zone'),p_environment:provider().environment});return {message:'Monitoring requested. Talazo will review your allocation.'};}catch(e){return fail(400,{message:safeMessage(e)});}
 },
 weather:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();
  try{
   const zone=await a.client.from('talazo_zones').select('id,boundary').eq('id',String(f.get('zone'))).single();
   if(!zone.data)throw new Error('Field access required.');
   const p=provider();
   const cached=await a.client.from('talazo_weather').select('fetched_at').eq('zone_id',zone.data.id).eq('environment',p.environment).maybeSingle();
   if(cached.data&&Date.now()-Date.parse(cached.data.fetched_at)<15*60*1000)return {message:'Using the forecast retrieved in the last 15 minutes.'};
   const value=await p.call('getForecastWeatherFromLatLong',{...weatherPoint(zone.data.boundary),DataFormat:'normal'});
   if(!weatherDays(value).length)throw new Error('The provider did not return a usable daily forecast.');
   const saved=await service().from('talazo_weather').upsert({zone_id:zone.data.id,environment:p.environment,data:value,fetched_at:new Date().toISOString()});
   if(saved.error)throw new Error('Could not save the forecast.');
   return {message:p.testing?'Sample forecast loaded. It is not the weather at your field.':'Field forecast updated.'};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 activity:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();
  try{await rpc(a.client,'talazo_log_activity',{p_zone:f.get('zone'),p_date:f.get('date'),p_kind:f.get('kind'),p_notes:String(f.get('notes')||''),p_batch:String(f.get('batch')||'')});return {message:'Field activity recorded in your traceability register.'};}
  catch(e){return fail(400,{message:safeMessage(e)});}
 },
 startLiveMonitoring:async(event:RequestEvent)=>{
  const {client}=await identity(event,true);
  const form=await event.request.formData();
  try{
   if(provider().environment!=='live'||!env.FARMONAUT_API_KEY)throw new Error('Configure Farmonaut in live mode before starting live monitoring.');
   const zone=String(form.get('zone')||'');
   const field=await client.from('talazo_zones').select('id').eq('id',zone).maybeSingle();
   if(field.error||!field.data)throw new Error('Mapped field not found.');
   await rpc(client,'talazo_request',{p_zone:zone,p_environment:'live'});
   const record=await client.from('talazo_monitoring').select('id,status').eq('zone_id',zone).eq('environment','live').single();
   if(record.error||!record.data)throw new Error('Could not load the live monitoring request.');
   if(!['requested','paused'].includes(record.data.status))throw new Error('Live monitoring already has a record for this field. Review it in Monitoring requests.');
   return await registerMonitoring(client,record.data.id);
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 register:async(event:RequestEvent)=>{
  const {client}=await identity(event,true);
  const form=await event.request.formData();
  try{return await registerMonitoring(client,String(form.get('monitoring')||''));}
  catch(e){return fail(400,{message:safeMessage(e)});}
 },
 sync:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();const id=String(f.get('monitoring'));
  try{
   const row=await a.client.from('talazo_monitoring').select('last_sync').eq('id',id).single();
   if(row.data?.last_sync&&Date.now()-Date.parse(row.data.last_sync)<60000)throw new Error('Wait one minute before refreshing again.');
   await syncMonitoring(id);return {message:'Observations refreshed.'};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 pause:async(event:RequestEvent)=>{
  const a=await identity(event,true);const f=await event.request.formData();const id=String(f.get('monitoring'));
  try{
   const p=provider();const db=service();
   const row=await a.client.from('talazo_monitoring').select('*').eq('id',id).single();
   if(!row.data||row.data.environment!==p.environment||!['active','awaiting'].includes(row.data.status))throw new Error('This monitoring record cannot be paused.');
   if(!p.testing){
    const result=await p.call('pauseFieldMonitoring',{FieldID:row.data.provider_id});
    if(!monitoringConfirmed(result,'paused'))throw new Error('Pause confirmation needs reconciliation; capacity has not been released.');
   }
   const saved=await db.from('talazo_monitoring').update({status:'paused'}).eq('id',id).in('status',['active','awaiting']).select('id');
   if(saved.error||!saved.data?.length)throw new Error('Pause state changed. Please review before changing allocations.');
   await db.from('talazo_events').insert({actor:a.user.id,action:'monitoring_paused',resource:id});
   return {message:'Monitoring paused. You may now reduce the farmer allocation if no other committed fields require it.'};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 },
 report:async(event:RequestEvent)=>{
  const a=await identity(event);const f=await event.request.formData();
  try{
   const p=provider();const id=String(f.get('monitoring'));const date=String(f.get('date'));const kind=String(f.get('kind'));
   const record=await a.client.from('talazo_monitoring').select('*').eq('id',id).single();
   if(!record.data?.provider_id||record.data.environment!==p.environment||record.data.status!=='active')throw new Error('Active monitoring is required for reports.');
   const obs=await a.client.from('talazo_observations').select('data').eq('monitoring_id',id).single();
   const endpoint=kind==='pdf'?'getFieldReport':kind==='image'?'getFieldImage':kind==='geotiff'?'generate_geotif_file':kind==='advisory'?'getAdvisoryReport':kind==='recommendations'?'askJeevnAPI':null;
   if(!endpoint)throw new Error('Unsupported report.');
   const layer=String(f.get('layer')||'ndvi');if(!imageLayers.some(([id])=>id===layer))throw new Error('Unsupported layer.');
   const radar=['image','geotiff'].includes(kind)&&['rvi','rsm'].includes(layer);
   const days=imageDates(obs.data?.data?.products?.[radar?'getSARDays':'getSensedDays']?.value,radar);
   if(!/^\d{8}$/.test(date)||!days.includes(date))throw new Error('Choose an available observation date for this sensor.');
   if(kind==='image'||kind==='recommendations'){
    const output=await providerProduct(a.client,record.data,date,kind==='image'?'image:'+layer:'advisory');
    if(output.state!=='ready')throw new Error(output.error||'This product is processing. Please retry shortly.');
    return {message:'Provider output retrieved for the selected observation.',assetMonitoring:id,assetDate:date,...(kind==='image'?{asset:output.value.url,assetKind:kind,assetLayer:layer}:{recommendations:output.value.value.advisory,advisoryProduct:output.value})};
   }
   const value=await p.call(endpoint,kind==='advisory'?{Fields:{[record.data.provider_id]:[date]}}:{FieldID:record.data.provider_id,SensedDay:date,Language:'en',ImageType:layer});
   const link=value?.url||value?.URL||value?.jeevnAiReporturl;
   if(typeof link!=='string'||new URL(link).protocol!=='https:')throw new Error('Provider did not return a secure asset link.');
   return {message:p.testing?'Sample output generated.':'Your report is ready.',asset:link,assetKind:kind,assetLayer:layer,assetMonitoring:id,assetDate:date};
  }catch(e){return fail(400,{message:safeMessage(e)});}
 }
};
