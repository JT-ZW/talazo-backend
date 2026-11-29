<script lang="ts">
 import {onMount,tick} from 'svelte';
 import {enhance} from '$app/forms';
 import {feedbackForm} from './feedback';
 import {farmerAge,farmerGenders,farmerPlans} from './farmer-register.mjs';
 import {csv} from './csv.mjs';
 import BoundaryMap from './BoundaryMap.svelte';
 import {todayISO} from './calendar.mjs';

 let {data,form}:{data:any,form?:any}=$props();
 const emptyField=()=>({name:'',crop:'',sowing:'',boundary:'',notes:''});
 const empty=()=>({mode:'full',name:'',email:'',phone:'',community:'',plan:'unassigned',gender:'',dateOfBirth:'',reportedArea:'',farm:'',district:'',fields:[emptyField()]});
 let draft=$state(empty()), draftId=$state(''), step=$state(0), fieldIndex=$state(0), issue=$state('');
 let search=$state(''), plan=$state(''), access=$state(''), selectedId=$state('');
 let addingFarm=$state(false);
 let wizard:HTMLDialogElement, details:HTMLDialogElement;
 let wizardBody:HTMLDivElement;
 let busy=$state(false), previousForm=$state.raw<any>();
 let ready=$state(false);
 onMount(()=>{ready=true;});
 let portfolio=$derived(data.portfolio);
 let farmers=$derived(portfolio.farmers as any[]);
 let demographics=$derived(farmers.reduce((counts,farmer)=>{
  if(farmer.gender==='male')counts.male++;
  else if(farmer.gender==='female')counts.female++;
  else counts.unrecorded++;
  if(farmer.age!==null)counts.ageRecorded++;
  return counts;
 },{male:0,female:0,unrecorded:0,ageRecorded:0}));
 let selected=$derived(farmers.find(farmer=>farmer.id===selectedId));
 let field=$derived(draft.fields[fieldIndex]);
 let steps=$derived(draft.mode==='invite'?['Farmer','Review']:['Farmer','Farm','Fields','Review']);
 let visible=$derived(farmers.filter(farmer=>
  (!plan||farmer.plan===plan)&&(!access||farmer.status===access)&&
  [farmer.name,farmer.email,farmer.community,...farmer.farms.map((farm:any)=>farm.name)].join(' ').toLowerCase().includes(search.trim().toLowerCase())));
 const hectares=(area:number)=>new Intl.NumberFormat('en',{maximumFractionDigits:4}).format(area/10000);
 const date=(value:string)=>new Intl.DateTimeFormat('en',{dateStyle:'medium',timeZone:'Africa/Harare'}).format(new Date(value));
 const planLabel=(value:string)=>farmerPlans[value as keyof typeof farmerPlans]||farmerPlans.unassigned;
 const genderLabel=(value:string|null)=>farmerGenders[value as keyof typeof farmerGenders]||'Not recorded';
 let report=$derived(csv([
  ['Farmer','Email','Community','Plan','Account access','Farms','Fields','Active live monitoring (ha)','Registered on','Gender','Age at export','Reported farm area (ha)'],
  ...farmers.map(farmer=>[farmer.name,farmer.email,farmer.community,planLabel(farmer.plan),farmer.status,farmer.farms.length,farmer.fieldCount,farmer.monitoredSqm/10000,farmer.registeredAt,genderLabel(farmer.gender),farmer.age,farmer.reportedSqm===null?'':farmer.reportedSqm/10000]),
  [portfolio.total+' registered farmers','','',portfolio.paid+' paid','',farmers.reduce((sum,farmer)=>sum+farmer.farms.length,0),farmers.reduce((sum,farmer)=>sum+farmer.fieldCount,0),portfolio.monitoredSqm/10000,'','','','']
 ]));
 const save=feedbackForm({onBusy:value=>{if(value)previousForm=form;busy=value;},onSuccess:()=>wizard.close()});
 const manage=feedbackForm({onBusy:value=>busy=value});
 const startMonitoring=feedbackForm({pending:'Starting live monitoring',onBusy:value=>{if(value)previousForm=form;busy=value;}});
 const refreshMonitoring=feedbackForm({pending:'Refreshing observations',onBusy:value=>{if(value)previousForm=form;busy=value;}});
 const monitoringLabels:Record<string,string>={requested:'Setup requested',registering:'Registration in progress',awaiting:'Awaiting live observations',active:'Provider mapping needs review',paused:'Monitoring paused',uncertain:'Provider verification needed',error:'Monitoring needs review'};
 const addFarm=feedbackForm({onBusy:value=>busy=value,onSuccess:()=>addingFarm=false});
 const invite=feedbackForm({onBusy:value=>busy=value,onSuccess:()=>details.close()});

 function openDraft(mode:string, saved?:any){
  draftId=saved?.id||crypto.randomUUID();
  draft=saved?{...empty(),...JSON.parse(JSON.stringify(saved.payload))}:{...empty(),mode};
  if(!draft.fields.length)draft.fields.push(emptyField());
  step=0;fieldIndex=0;issue='';
  previousForm=form;
  wizard.showModal();
 }
 async function openFarmer(id:string){
  selectedId=id;
  addingFarm=false;
  previousForm=form;
  await tick();
  details.showModal();
 }
 async function move(next:number){
  if(next>step){
   const inputs=wizardBody.querySelectorAll<HTMLInputElement>('input, select, textarea');
   for(const input of inputs)if(!input.reportValidity())return;
   if(steps[step]==='Fields'){
    const missing=draft.fields.findIndex(item=>!item.name.trim()||!item.crop.trim()||!item.boundary.trim());
    if(missing>=0){
     fieldIndex=missing;
     issue='Enter a name, crop and boundary for every field.';
     return;
    }
   }
  }
  issue='';
  step=next;
  await tick();
  wizardBody.querySelector<HTMLElement>('h3')?.focus();
 }
</script>

{#if !data.farmerRegisterAvailable}
 <p class="p-feedback" role="status">Apply the farmer register database migration to enable registration, plan updates and reports.</p>
{:else}
 <section class="p-card farmer-register">
  <header class="register-header">
   <div><h2>Farmer register</h2><p>Manage farmer access, plans, farms and fields.</p></div>
   <div class="register-actions">
    <button class="p-button" type="button" disabled={!ready} onclick={()=>openDraft('full')}>Register farmer</button>
    <button class="p-button subtle" type="button" disabled={!ready} onclick={()=>openDraft('invite')}>Invite to complete setup</button>
   </div>
  </header>
  <dl class="register-totals">
   <div><dt>Registered farmers</dt><dd>{portfolio.total}</dd></div>
   <div><dt>Farmers on a paid plan</dt><dd>{portfolio.paid}</dd></div>
   <div><dt>Active live monitoring</dt><dd>{hectares(portfolio.monitoredSqm)} <small>ha</small></dd></div>
  </dl>
  <p class="p-caption demographic-summary"><strong>Registered farmer demographics</strong> · {demographics.female} female · {demographics.male} male · {demographics.unrecorded} gender unrecorded · {demographics.ageRecorded} with age recorded</p>
  <div class="register-filters">
   <label class="p-field">Search farmers<input type="search" placeholder="Name, email, community or farm" bind:value={search}/></label>
   <label class="p-field">Plan<select bind:value={plan}><option value="">All plans</option>{#each Object.entries(farmerPlans) as [key,label]}<option value={key}>{label}</option>{/each}</select></label>
   <label class="p-field">Account access<select bind:value={access}><option value="">All statuses</option><option value="active">Active</option><option value="approved">Approved</option><option value="suspended">Suspended</option></select></label>
   <a class="p-button subtle" download={'talazo-farmer-register-'+todayISO()+'.csv'} href={'data:text/csv;charset=utf-8,'+encodeURIComponent(report)}>Export all farmers</a>
  </div>
  <div class="p-table"><table>
   <thead><tr><th>Farmer</th><th>Community</th><th>Gender and age</th><th>Plan</th><th>Account access</th><th>Farm setup</th><th>Live hectares</th></tr></thead>
   <tbody>
    {#each visible as farmer (farmer.id)}
     <tr>
      <td><button type="button" class="farmer-name" disabled={!ready} onclick={()=>void openFarmer(farmer.id)}>{farmer.name}</button><small>{farmer.email}</small></td>
      <td>{farmer.community||'—'}</td><td>{genderLabel(farmer.gender)}<small>{farmer.age===null?'Age unrecorded':farmer.age+' years'}</small></td><td><span class="p-pill">{planLabel(farmer.plan)}</span></td>
      <td class="access-status">{farmer.status}</td>
      <td>{farmer.farms.length} farms / {farmer.fieldCount} fields{#if farmer.reportedSqm!==null}<small>{hectares(farmer.reportedSqm)} ha reported</small>{/if}{#if !farmer.fieldCount}<small>Field setup pending</small>{/if}</td>
      <td>{hectares(farmer.monitoredSqm)}</td>
     </tr>
    {:else}
     <tr><td colspan="7">{farmers.length?'No farmers match these filters.':'No farmers registered yet.'}</td></tr>
    {/each}
   </tbody>
  </table></div>
 </section>

 {#if data.farmerDrafts.length}
  <section class="p-card farmer-drafts"><h2>Registration drafts</h2><p>Resume a saved registration when the remaining details are available.</p>
   {#each data.farmerDrafts as saved (saved.id)}
    <div class="draft-row"><div><strong>{saved.payload.name||saved.payload.email||'Untitled registration'}</strong><small>{planLabel(saved.payload.plan)} plan{saved.payload.reportedArea?' · '+saved.payload.reportedArea+' ha reported':''} · Saved {date(saved.updated_at)}</small></div>
     <button class="p-button subtle" type="button" disabled={!ready} onclick={()=>openDraft(saved.payload.mode,saved)}>Resume draft</button>
    </div>
   {/each}
  </section>
 {/if}
{/if}

<dialog bind:this={wizard} class="register-dialog p-card" aria-labelledby="registration-title" oncancel={event=>{if(busy)event.preventDefault();}}>
 <header class="register-header"><h2 id="registration-title">{draft.mode==='invite'?'Invite a farmer':'Register a farmer'}</h2><button type="button" class="p-button subtle" onclick={()=>wizard.close()} disabled={busy}>Close</button></header>
 <ol class="register-steps" aria-label="Registration steps">
  {#each steps as label,i}<li aria-current={i===step?'step':undefined} class:current={i===step}>{i+1}. {label}</li>{/each}
 </ol>
 <form method="POST" action="?/registerFarmer" use:enhance={save}>
  <input type="hidden" name="id" value={draftId}/><input type="hidden" name="payload" value={JSON.stringify(draft)}/>
  <div bind:this={wizardBody}>
   {#if steps[step]==='Farmer'}
    <h3 tabindex="-1">Farmer details</h3>
    <div class="register-grid">
     <label class="p-field">Full name<input required maxlength="120" autocomplete="name" bind:value={draft.name}/></label>
     <label class="p-field">Email address<input required maxlength="254" type="email" autocomplete="email" bind:value={draft.email}/></label>
     <label class="p-field">Phone <small>Optional</small><input type="tel" maxlength="60" autocomplete="tel" bind:value={draft.phone}/></label>
     <label class="p-field">Community <small>Optional</small><input maxlength="120" bind:value={draft.community}/></label>
     <label class="p-field">Gender<select required bind:value={draft.gender}><option value="">Select gender</option>{#each Object.entries(farmerGenders) as [key,label]}<option value={key}>{label}</option>{/each}</select></label>
     <label class="p-field">Date of birth <small>{draft.dateOfBirth&&farmerAge(draft.dateOfBirth)!==null?farmerAge(draft.dateOfBirth)+' years old':'Optional'}</small><input type="date" min="0001-01-01" max={todayISO()} bind:value={draft.dateOfBirth}/></label>
     <label class="p-field">Plan<select bind:value={draft.plan}>{#each Object.entries(farmerPlans) as [key,label]}<option value={key}>{label}</option>{/each}</select></label>
     <label class="p-field">Reported farm area (ha) <small>Optional · before field mapping</small><input type="number" min="0.0001" max="10000000" step="0.0001" bind:value={() => draft.reportedArea===''?undefined:Number(draft.reportedArea), value => draft.reportedArea=value===undefined?'':String(value)}/></label>
    </div>
   {:else if steps[step]==='Farm'}
    <h3 tabindex="-1">Farm details</h3>
    <div class="register-grid">
     <label class="p-field">Farm name<input required maxlength="120" bind:value={draft.farm}/></label>
     <label class="p-field">District <small>Optional</small><input maxlength="120" bind:value={draft.district}/></label>
    </div>
   {:else if steps[step]==='Fields' && field}
    <h3 tabindex="-1">Field details</h3>
    <div class="register-actions">
     <label class="p-field">Field<select bind:value={fieldIndex}>{#each draft.fields as item,i}<option value={i}>{item.name||'Field '+(i+1)}</option>{/each}</select></label>
     <button class="p-button subtle" type="button" disabled={draft.fields.length>=20} onclick={()=>{draft.fields.push(emptyField());fieldIndex=draft.fields.length-1;}}>Add another field</button>
     {#if draft.fields.length>1}<button class="p-button subtle" type="button" onclick={()=>{draft.fields.splice(fieldIndex,1);fieldIndex=Math.max(0,fieldIndex-1);}}>Remove field</button>{/if}
    </div>
    {#key field}
     <div class="register-grid">
      <label class="p-field">Field name<input required maxlength="120" bind:value={field.name}/></label>
      <label class="p-field">Crop<input required maxlength="120" bind:value={field.crop}/></label>
      <label class="p-field">Actual planting date <small>Optional</small><input type="date" max={todayISO()} bind:value={field.sowing}/></label>
      <label class="p-field">Field notes <small>Optional</small><textarea maxlength="2000" rows="2" bind:value={field.notes}></textarea></label>
     </div>
     <BoundaryMap bind:value={field.boundary}/>
     <details><summary>Enter GeoJSON coordinates</summary><label class="p-field">GeoJSON Polygon (longitude, latitude)<textarea rows="4" maxlength="50000" bind:value={field.boundary}></textarea></label></details>
    {/key}
   {:else}
    <h3 tabindex="-1">Review registration</h3>
    <p><strong>{draft.name}</strong> · {draft.email} · {planLabel(draft.plan)} plan</p>
    <p>{genderLabel(draft.gender)}{draft.dateOfBirth?' · '+farmerAge(draft.dateOfBirth)+' years old':''}{draft.reportedArea?' · '+draft.reportedArea+' ha reported':''}</p>
    {#if draft.mode==='full'}
     <p>{draft.farm}{draft.district?' · '+draft.district:''}</p>
     <ul>{#each draft.fields as item}<li>{item.name} · {item.crop}</li>{/each}</ul>
    {:else}
     <p>The farmer will complete farm and field setup in their workspace.</p>
    {/if}
    <p>Registration makes the farmer active and generates a private activation link for you to share.</p>
   {/if}
  </div>
  {#if issue}<p class="p-error" role="alert">{issue}</p>{/if}
  {#if form&&form!==previousForm&&form.message}<p class="p-feedback" role="status">{form.message}</p>{/if}
  <footer class="register-actions">
   {#if step>0}<button class="p-button subtle" type="button" disabled={busy} onclick={()=>void move(step-1)}>Back</button>{/if}
   <button class="p-button subtle" type="submit" formaction="?/saveFarmerDraft" formnovalidate disabled={busy}>Save draft</button>
   {#if step===steps.length-1}
    <button class="p-button" type="submit" disabled={busy}>Register and create link</button>
   {:else}
    <button class="p-button" type="button" disabled={busy} onclick={()=>void move(step+1)}>Continue</button>
   {/if}
  </footer>
 </form>
</dialog>

<dialog bind:this={details} class="register-dialog farmer-detail p-card" aria-labelledby="farmer-details" oncancel={event=>{if(busy)event.preventDefault();}}>
 {#if selected}
  <header class="register-header detail-heading">
   <div><h2 id="farmer-details">{selected.name}</h2><p>{[selected.email,selected.phone,selected.community].filter(Boolean).join(' · ')}</p></div>
   <button type="button" class="p-button subtle" onclick={()=>details.close()} disabled={busy}>Close</button>
  </header>
  <dl class="detail-metrics">
   <div><dt>Account access</dt><dd><span class="detail-status" class:positive={selected.status==='active'}>{selected.status}</span></dd></div>
   <div><dt>Registered</dt><dd>{date(selected.registeredAt)}</dd></div>
   <div><dt>Active live monitoring</dt><dd>{hectares(selected.monitoredSqm)} <small>ha</small></dd></div>
  </dl>
  <section class="detail-section" aria-labelledby="detail-farms">
  <div class="detail-section-heading"><h3 id="detail-farms">Farms and fields</h3>{#if !addingFarm}<button class="p-button subtle" type="button" onclick={()=>addingFarm=true} disabled={busy}>Add farm</button>{/if}</div>
  {#each selected.farms as farm (farm.id)}
   <article class="detail-farm"><div class="detail-farm-heading"><strong>{farm.name}</strong>{#if farm.district}<small>{farm.district}</small>{/if}</div>
    {#each farm.fields as item (item.id)}
     <div class="detail-field">
      <div><strong>{item.name}</strong><small>{item.crop} · {hectares(item.area)} ha mapped</small></div>
      <div class="detail-field-actions">
       <span class="detail-status" class:positive={item.active} class:pending={['requested','registering','awaiting'].includes(item.monitoringStatus)}>{item.active?'Active live monitoring':monitoringLabels[item.monitoringStatus]||'Live monitoring not started'}</span>
     {#if !item.monitoringStatus||['requested','paused'].includes(item.monitoringStatus)}
      <form method="POST" action="?/startLiveMonitoring" use:enhance={startMonitoring} class="field-monitoring-action">
       <input type="hidden" name="zone" value={item.id}/>
       <button class="p-button subtle" disabled={busy||selected.status==='suspended'||!data.providerConfigured||data.environment!=='live'}>{item.monitoringStatus==='paused'?'Resume live monitoring':'Start live monitoring'}</button>
      </form>
      {#if !data.providerConfigured||data.environment!=='live'}<small>Farmonaut must be configured in live mode.</small>{/if}
     {:else if item.monitoringStatus==='awaiting'&&item.monitoringId&&data.environment==='live'}
      <form method="POST" action="?/sync" use:enhance={refreshMonitoring} class="field-monitoring-action">
       <input type="hidden" name="monitoring" value={item.monitoringId}/>
       <button class="p-button subtle" disabled={busy||selected.status==='suspended'}>Refresh observations</button>
      </form>
     {:else if !item.active}
      <a class="detail-review" href="/admin/requests">Review monitoring requests <span aria-hidden="true">&nearr;</span></a>
     {/if}
     </div></div>
    {:else}<p class="detail-empty">Field setup pending.</p>{/each}
   </article>
  {:else}<p class="detail-empty">Farm setup pending.</p>{/each}
  {#if addingFarm}
   <form method="POST" action="?/farm" use:enhance={addFarm} class="register-actions">
    <input type="hidden" name="owner" value={selected.id}/>
    <label class="p-field">Farm name<input name="name" required maxlength="120"/></label>
    <label class="p-field">District<input name="district" maxlength="120"/></label>
    <button class="p-button" disabled={busy}>Save farm</button>
    <button class="p-button subtle" type="button" onclick={()=>addingFarm=false} disabled={busy}>Cancel</button>
   </form>
  {/if}
  </section>
  {#if form&&form!==previousForm&&form.message}<p class="p-feedback" role="status">{form.message}</p>{/if}
  <section class="detail-section" aria-labelledby="detail-settings">
   <h3 id="detail-settings">Farmer settings</h3>
  <form method="POST" action="?/farmerPlan" use:enhance={manage} class="register-actions detail-plan">
   <input type="hidden" name="user" value={selected.id}/>
   {#key selected.id+selected.plan}
    <label class="p-field">Farmer plan<select name="plan" value={selected.plan}>{#each Object.entries(farmerPlans) as [key,label]}<option value={key}>{label}</option>{/each}</select></label>
   {/key}
   <button class="p-button subtle" disabled={busy}>Update plan</button>
  </form>
  <p class="p-caption">Record the farmer’s confirmed plan. Paid counts are based on this selection.</p>
  <details class="detail-demographics">
   <summary>Edit demographics and reported area</summary>
   {#key selected.id+':'+selected.gender+':'+selected.dateOfBirth+':'+selected.reportedSqm}
    <form method="POST" action="?/farmerDemographics" use:enhance={manage}>
     <input type="hidden" name="user" value={selected.id}/>
     <div class="register-grid">
      <label class="p-field">Gender<select name="gender" value={selected.gender||''}><option value="">Not recorded</option>{#each Object.entries(farmerGenders) as [key,label]}<option value={key}>{label}</option>{/each}</select></label>
      <label class="p-field">Date of birth <small>{selected.age===null?'Optional':selected.age+' years old'}</small><input name="dateOfBirth" type="date" min="0001-01-01" max={todayISO()} value={selected.dateOfBirth||''}/></label>
      <label class="p-field">Reported farm area (ha) <small>Optional · before field mapping</small><input name="reportedArea" type="number" min="0.0001" max="10000000" step="0.0001" value={selected.reportedSqm===null?'':selected.reportedSqm/10000}/></label>
     </div>
     <button class="p-button subtle" disabled={busy}>Save farmer details</button>
    </form>
   {/key}
  </details>
  </section>
  <div class="register-actions detail-account-actions">
   <form method="POST" action="?/status" use:enhance={manage}>
    <input type="hidden" name="user" value={selected.id}/><input type="hidden" name="status" value={selected.status==='suspended'?'active':'suspended'}/>
    <button class="p-button subtle" disabled={busy}>{selected.status==='suspended'?'Reactivate access':'Suspend access'}</button>
   </form>
   {#if selected.status!=='suspended'}
    <form method="POST" action="?/invite" use:enhance={invite}>
     <input type="hidden" name="name" value={selected.name}/><input type="hidden" name="email" value={selected.email}/><input type="hidden" name="delivery" value="link"/>
     <button class="p-button subtle" disabled={busy}>Generate new access link</button>
    </form>
   {/if}
  </div>
 {/if}
</dialog>

<style>
 .register-header,.register-actions,.draft-row{display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap}
 .register-header{align-items:flex-start;height:auto;padding:0;border:0;background:transparent}
 .register-header h2{margin:0}
 .register-header p{margin:.25rem 0 0}
 .register-actions{justify-content:flex-start;align-items:end}
 .register-totals{display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:1rem;margin:1.5rem 0;padding:1rem;background:#eaf0e4;border-radius:.65rem}
 .register-totals dt{font-size:.85rem;margin:0}
 .register-totals dd{margin:0;font-weight:700;font-size:1.45rem}
 .register-totals dd small{font-size:.9rem}
 .demographic-summary{margin-top:-.65rem}
 .register-filters,.register-grid{display:grid;grid-template-columns:minmax(12rem,2fr) repeat(2,minmax(8rem,1fr)) auto;align-items:end;gap:.75rem;margin:1rem 0}
 .register-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
 .register-grid .p-field,.register-filters .p-field{margin:0}
 .farmer-name{border:0;padding:0;background:none;color:inherit;font:inherit;font-weight:700;text-decoration:underline;text-underline-offset:.2em;cursor:pointer;text-align:left}
 .access-status{text-transform:capitalize}
 .draft-row{padding:.75rem 0;border-top:1px solid #d7e0ce}
 .draft-row small{display:block}
 .field-monitoring-action{margin:.45rem 0}
 .register-dialog{width:min(760px,calc(100% - 1.5rem));max-height:calc(100dvh - 1.5rem);overflow:auto;margin:auto;color:inherit}
 .register-dialog::backdrop{background:#102a23a8}
 .register-steps{display:flex;flex-wrap:wrap;gap:.5rem 1.25rem;padding:0;list-style:none;margin:1rem 0}
 .register-steps .current{font-weight:700;text-decoration:underline;text-underline-offset:.25em}
 .register-dialog footer{margin-top:1rem}
 .register-dialog h3{margin-top:1rem}
 .farmer-detail{width:min(800px,calc(100% - 1.5rem));padding:clamp(1rem,3vw,2rem);scrollbar-color:#a8b89e transparent}
 .detail-heading{flex-wrap:nowrap}
 .detail-heading>div{min-width:0;overflow-wrap:anywhere}
 .detail-heading h2{font-size:clamp(1.45rem,3vw,2rem)}
 .detail-heading p,.detail-farm small,.detail-empty{color:#536850}
 .detail-heading button{flex:none}
 .detail-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:1.25rem 0 0;background:#eaf0e4;border:1px solid #d7e2d0;border-radius:.75rem}
 .detail-metrics div{padding:.75rem 1rem;min-width:0}
 .detail-metrics div+div{border-left:1px solid #d7e2d0}
 .detail-metrics dt{margin:0;text-transform:none}
 .detail-metrics dd{margin:.25rem 0 0;font-weight:700;font-size:1.05rem}
 .detail-section{margin-top:1.25rem}
 .detail-section h3{margin:0 0 .65rem}
 .detail-section-heading,.detail-field{display:flex;align-items:center;justify-content:space-between;gap:.75rem}
 .detail-section-heading{margin-bottom:.6rem}
 .detail-section-heading h3{margin:0}
 .detail-farm{overflow:hidden;border:1px solid #d6e1cf;border-radius:.75rem;background:#fffef9}
 .detail-farm+.detail-farm{margin-top:.65rem}
 .detail-farm-heading,.detail-field{padding:.7rem .85rem}
 .detail-farm-heading{background:#eff3e9}
 .detail-farm small{display:block;font-size:.8rem;line-height:1.45}
 .detail-field{border-top:1px solid #dce5d6}
 .detail-field>div{min-width:0;overflow-wrap:anywhere}
 .detail-field-actions{display:grid;justify-items:end;gap:.3rem}
 .detail-status{display:inline-block;border-radius:1rem;background:#edf0e9;color:#43583e;padding:.2rem .6rem;font-size:.77rem;font-weight:700;line-height:1.4}
 .detail-status.positive{background:#d9ebd8;color:#235231}
 .detail-status.pending{background:#f6ebce;color:#684b12}
 .detail-metrics .detail-status{text-transform:capitalize}
 .detail-review{font-size:.8rem;font-weight:650;text-decoration:underline;text-underline-offset:.18em}
 .detail-empty{margin:.6rem .85rem;font-size:.88rem}
 .detail-plan{gap:.65rem}
 .detail-plan .p-field{margin:0;flex:1;max-width:14rem}
 .detail-demographics{border:1px solid #d7e2d0;border-radius:.65rem;padding:.65rem .85rem;background:#f0f4eb}
 .detail-demographics summary{font-weight:650;font-size:.88rem}
 .detail-account-actions{border-top:1px solid #d7e2d0;margin-top:1.25rem;padding-top:.85rem}
 .farmer-detail .p-feedback{margin:.7rem 0}
 @media(max-width:520px){
  .detail-metrics div{padding:.55rem}
  .detail-metrics dt{font-size:.69rem}
  .detail-metrics dd{font-size:.88rem}
  .detail-field{display:grid}
  .detail-field-actions{justify-items:start}
 }
 @media(max-width:960px){.register-filters{grid-template-columns:repeat(2,minmax(0,1fr))}}
 @media(max-width:520px){.register-filters,.register-grid{grid-template-columns:minmax(0,1fr)}}
</style>
