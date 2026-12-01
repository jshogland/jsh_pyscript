/* VGOV3.2 performance and responsiveness upgrade.
 * Bounded FEMS parallel downloads, compact cached historical hourly baseline,
 * nonblocking weather/hourly enrichment, responsive multi-year wind rose,
 * numerical memoization and explicit hourly field diagnostics.
 * All earlier tabs, downloads, PDF tools and local incident storage remain.
 */
'use strict';

const vg32SortedCache = new WeakMap();
const vg32FieldsCache = new WeakMap();
const vg32QuantileCache = new WeakMap();
let vg32Epoch = 0;
let vg32ActiveSignature = '';
let vg32HourlyJob = null;
let vg32HourlyStatus = '';
let vg32HourlyProgress = null;
let vg32ModelCache = null;
let vg32AutoRequested = '';
const vg32CompactYears = new Map();
let vg32WindJob = null;
const vg32Background = { jobs:new Map() };

function vg32SetStatus(msg){
  vg32HourlyStatus = msg;
  const target = $('hourlyStatus');
  if(target) target.textContent = msg;
}
function vg32Sorted(values){
  let result = vg32SortedCache.get(values);
  if(!result){result = values.filter(Number.isFinite).sort((a,b)=>a-b);vg32SortedCache.set(values,result)}
  return result;
}
function vg32LowerBound(a,x,strict){let lo=0,hi=a.length;while(lo<hi){const mid=(lo+hi)>>>1;if(a[mid]<x||(strict&&a[mid]===x))lo=mid+1;else hi=mid}return lo}
quantile = function(values, proportion){
  let inner=vg32QuantileCache.get(values);
  if(!inner){inner=new Map();vg32QuantileCache.set(values,inner)}
  if(inner.has(proportion))return inner.get(proportion);
  const z=vg32Sorted(values);if(!z.length)return null;
  const pos=(z.length-1)*proportion,lo=Math.floor(pos),hi=Math.ceil(pos);
  const out=z[lo]+(z[hi]-z[lo])*(pos-lo);inner.set(proportion,out);return out;
};
pctRank = function(values,x){
  if(!Number.isFinite(x)||!values||!values.length)return null;
  const sorted=vg32Sorted(values);
  return sorted.length?100*vg32LowerBound(sorted,x,true)/sorted.length:null;
};
fields = function(row, names){
  if(!row)return null;
  let lookup=vg32FieldsCache.get(row);
  if(!lookup){lookup={};for(const [key,value] of Object.entries(row))lookup[normal(key)]=value;vg32FieldsCache.set(row,lookup)}
  for(const n of names){const value=lookup[normal(n)];if(value!==undefined&&value!=='')return value}
  return null;
};

function vg32Signature(){return results?results.selected.map(s=>s.id).slice().sort().join('_')+'_'+results.fuel:''}
function vg32AnalysisSignature(selected,incident){return selected.map(s=>s.id).sort().join('_')+'_'+incident.fuel+'_'+incident.date}
function vg32TaskPanel(message,finished=false){
  let el=$('vg32BackgroundStatus');
  if(!el){
    el=document.createElement('div');el.id='vg32BackgroundStatus';el.className='vg32-background';
    el.setAttribute('role','status');el.setAttribute('aria-live','polite');document.body.appendChild(el);
  }
  if(!message){el.classList.add('hidden');return}
  el.classList.remove('hidden');
  el.innerHTML=`<span class="vg32-dot ${finished?'is-done':''}"></span><span>${safe(message)}</span>`;
}
async function vg32ApiProgress(kind,ids,fuel,date){
  const url=`/api/progress?kind=${encodeURIComponent(kind)}&stations=${encodeURIComponent(ids.join(','))}&fuel=${fuel}&date=${date}`;
  try{const r=await fetch(url,{cache:'no-store'});if(r.ok)return (await r.json()).progress}catch{}
  return {};
}
function vg32ClockProgress(kind,ids,fuel,date,onUpdate){
  let alive=true, busy=false;
  const update=async()=>{if(!alive||busy)return;busy=true;try{onUpdate(await vg32ApiProgress(kind,ids,fuel,date))}finally{busy=false}};
  void update();const timer=setInterval(update,950);
  return ()=>{alive=false;clearInterval(timer)};
}
function vg32Describe(p,fallback){
  if(!p?.total)return fallback;
  return `${p.phase||'Retrieving'}: ${p.completed||0}/${p.total} FEMS intervals (${p.cached||0} from cache, ${p.downloaded||0} newly downloaded)`;
}

/* Build main daily report as soon as NFDRS is available.  Weather and recent
 * hourly FEMS are independent and do not block opening the analysis tabs.
 * All intermediate results are genuinely labeled and incomplete weather is
 * never silently substituted or treated as a zero-precipitation observation. */
run = async function(){
  if(!Number.isFinite(activeIncident?.lat)||!Number.isFinite(activeIncident?.lon)){
    notify('Click the map to choose an incident location first.',true);return;
  }
  if(!activeIncident.selected.length){notify('Select at least one RAWS station.',true);return}
  if(activeIncident.date>maxForecastDate||activeIncident.date<'2005-01-01'){
    notify('Analysis date is outside the supported range.',true);return;
  }
  const selected=activeIncident.selected.map(id=>stationCatalog.find(s=>s.id===id)).filter(Boolean);
  if(!selected.length){notify('The selected RAWS station IDs are not available.',true);return}
  const range=feeReferenceRange(activeIncident,selected);
  if(range.start>range.end){notify('No shared historical years before this analysis date. Select different stations or a later date.',true);return}
  const incident={date:activeIncident.date,fuel:activeIncident.fuel,referenceStart:range.start,referenceEnd:range.end};
  const ids=selected.map(s=>s.id), signature=vg32AnalysisSignature(selected,incident);
  const epoch=++vg32Epoch;
  vg32ActiveSignature=signature;
  setLoading(true,'Fetching historical NFDRS','Weather and recent hourly observations will continue loading in the background.');
  const weatherPromise=fetchCsv('weather',ids,incident.fuel,incident.date).then(rows=>({rows})).catch(error=>({error}));
  // Fetch the selected-date observations even when the analysis is historical.
  // A cached FEMS historical POR year is reused by the backend when available.
  const loadHourly=true;
  const recentPromise=fetchCsv('hourly',ids,incident.fuel,incident.date).then(rows=>({rows})).catch(error=>({error}));
  const stopProgress=vg32ClockProgress('nfdr',ids,incident.fuel,incident.date,p=>{
    if(epoch!==vg32Epoch)return;
    $('loadingDetail').textContent=vg32Describe(p,'Retrieving NFDRS historical observations…');
  });
  try{
    const response=await Promise.all([fetch('/api/health',{cache:'no-store'}),fetch('/api/selftest',{cache:'no-store'})]);
    const [health,stationCheck]=await Promise.all(response.map(r=>r.json()));
    if(health.version!=='FEE 6.0'||stationCheck.version!=='FEE 6.0'||stationCheck.accepted!==true)
      throw Error('FEE 6.0 server is not running. Close the old .bat and start the new version.');
    const nfdr=await fetchCsv('nfdr',ids,incident.fuel,incident.date);
    if(epoch!==vg32Epoch)return;
    const nAgg=aggregate(nfdr,'nfdr',selected);
    if(!nAgg.valid)throw Error('FEMS station IDs did not match your selected RAWS.');
    const daily=joinDaily(nAgg,aggregate([],'weather',selected));
    if(!daily.some(d=>Number.isFinite(d.ERC)))throw Error('FEMS returned no complete group ERC observations. Try fewer RAWS.');
    results={daily,raw:{nfdr:nfdr.length,weather:0,hourly:0},hourly:[],hourlyRaw:[],selected,
      analysisDate:incident.date,fuel:incident.fuel,referenceStart:incident.referenceStart,referenceEnd:incident.referenceEnd,warnings:[],generated:new Date().toISOString(),
      _vg32NfdrRows:nfdr, _vg32WeatherLoading:true, _vg32HourlyLoading:loadHourly};
    processResults(results);activeTab='overview';openResults();
    setLoading(false);
    vg32TaskPanel('Historical NFDRS ready. Weather'+(loadHourly?' and hourly records':'')+' are loading in background.');
    const expected=results;
    const weatherStop=vg32ClockProgress('weather',ids,incident.fuel,incident.date,p=>{
      if(epoch===vg32Epoch&&results===expected&&expected._vg32WeatherLoading)
        vg32TaskPanel('Weather: '+vg32Describe(p,'retrieving daily weather observations…'));
    });
    void weatherPromise.then(data=>{
      weatherStop();if(epoch!==vg32Epoch||results!==expected)return;
      expected._vg32WeatherLoading=false;
      if(data.error){expected.warnings.push('Weather download: '+data.error.message);notify('Daily weather unavailable: '+data.error.message,true)}
      else{
        const wAgg=aggregate(data.rows,'weather',selected);
        expected.raw.weather=data.rows.length;
        expected.daily=joinDaily(nAgg,wAgg);
        processResults(expected);
        renderSummary();
        if($('resultsScreen')&&!$('resultsScreen').classList.contains('hidden'))showTab(activeTab);
      }
      vg32TaskPanel(expected._vg32HourlyLoading?'Weather ready. Selected-date hourly data still loading…':'Fire danger and weather ready.',!expected._vg32HourlyLoading);
      if(!expected._vg32HourlyLoading)setTimeout(()=>{if(epoch===vg32Epoch)vg32TaskPanel('')},3500);
    });
    void recentPromise.then(data=>{
      if(epoch!==vg32Epoch||results!==expected)return;
      expected._vg32HourlyLoading=false;
      if(data.error){expected._vg32HourlyError=data.error.message;expected.warnings.push('Selected-date hourly: '+data.error.message);console.warn(data.error);if(activeTab==='hourly'||activeTab==='dashboard')showTab(activeTab)}
      else{
        expected._vg32HourlyError=null;expected.hourlyRaw=data.rows;
        expected.raw.hourly=data.rows.length;
        const hAgg=aggregate(data.rows,'hourly',selected);
        expected.hourly=[...hAgg.rows.values()].sort((a,b)=>a.date.localeCompare(b.date));
        if(activeTab==='hourly'||activeTab==='dashboard')showTab(activeTab);
      }
      if(!expected._vg32WeatherLoading){vg32TaskPanel('Daily analysis and hourly refresh complete.',true);setTimeout(()=>{if(epoch===vg32Epoch)vg32TaskPanel('')},3500)}
    });
    // Give daily weather and the current five-day/seven-day NFDRS forecast
    // priority.  The optional large historical reference starts only once
    // those interactive products have finished or reported a data error.
    void Promise.allSettled([weatherPromise,recentPromise]).then(()=>{
      if(epoch===vg32Epoch&&results===expected)return vg32BackgroundReference(epoch,signature,ids,incident.fuel,incident.date);
    });
    notify('Fire danger ready. Weather and hourly records are updating in the background.');
  }catch(e){if(epoch===vg32Epoch){console.error(e);notify('Unable to build NFDRS analysis: '+e.message,true);setLoading(false)}}
  finally{stopProgress()}
};

function vg32CompactKey(ids,fuel,year){return ids.slice().sort().join('_')+'_'+fuel+'_'+year}
async function vg32FetchCompact(ids,fuel,year){
  const key=vg32CompactKey(ids,fuel,year);
  if(vg32CompactYears.has(key))return vg32CompactYears.get(key);
  const url=`/api/hourly-compact?stations=${encodeURIComponent(ids.join(','))}&fuel=${fuel}&date=${year}-01-01`;
  const response=await fetch(url,{cache:'no-store'});
  if(!response.ok){let error=`Historical hourly ${year} download failed (${response.status})`;
    try{error=(await response.json()).error||error}catch{}throw Error(error)}
  const payload=await response.json();
  if(!Array.isArray(payload.hours))throw Error('Server returned an invalid hourly-reference format.');
  const result={...payload,rows:payload.hours.map(x=>({timestamp:x[0],erc:x[1],bi:x[2],forecast:false}))};
  delete result.hours;
  vg32CompactYears.set(key,result);
  vg32ModelCache=null;
  return result;
}
function vg32CombinedReferenceRows(){
  if(!results)return[];
  const signature=vg32Signature()+'_',endYear=Math.min(results.climoEnd,+results.analysisDate.slice(0,4)-1),startYear=results.climoStart;
  const combined=[];
  for(const [key,value] of vg32CompactYears){
    if(key.startsWith(signature)&&+key.slice(signature.length)>=startYear&&+key.slice(signature.length)<=endYear)combined.push(...value.rows);
  }
  // Keep import/legacy CSV support; only the imported records require browser parsing.
  if(vg2HourlyPOR.length)combined.push(...vg2RawHourly(vg2HourlyPOR).filter(x=>!x.forecast && +x.timestamp.slice(0,4)>=startYear && +x.timestamp.slice(0,4)<=endYear));
  return combined;
}
vg2HourlyModel = function(){
  if(!results)return null;
  const key=vg32Signature()+'_'+results.climoStart+'_'+results.climoEnd+'_'+results.analysisDate.slice(0,4)+'_'+vg2HourlyPOR.length+'_'+
    [...vg32CompactYears.keys()].filter(k=>k.startsWith(vg32Signature()+'_')).sort().join(',');
  if(vg32ModelCache&&vg32ModelCache.key===key)return vg32ModelCache.model;
  const records=vg32CombinedReferenceRows().filter(x=>Number.isFinite(x.erc)&&Number.isFinite(x.bi));
  const model=vg3ReferenceFromRecords(records);
  vg32ModelCache={key,model};return model;
};

vg3LoadHourlyPOR = async function(){
  if(vg32HourlyJob?.running){vg32SetStatus('An hourly reference download is already running.');return}
  const start=+$('hourlyStartYear')?.value,end=+$('hourlyEndYear')?.value;
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||end-start>29||start<results.climoStart||end>Math.min(results.climoEnd,+results.analysisDate.slice(0,4)-1)){
    vg32SetStatus('Select completed historical years inside the sidebar reference range.');return;
  }
  const ids=results.selected.map(s=>s.id),fuel=results.fuel,signature=vg32Signature();
  const job={running:true,cancel:false,done:0,total:end-start+1,errors:[],signature,progress:'',years:[]};
  vg32HourlyJob=job;vg3AbortHourly=false;
  const button=$('fetchHourlyPOR');if(button)button.disabled=true;
  const years=Array.from({length:job.total},(_,i)=>start+i);
  let next=0;
  const worker=async()=>{
    while(next<years.length&&!job.cancel&&!vg3AbortHourly){
      const year=years[next++];
      const stop=vg32ClockProgress('hourly_por',ids,fuel,`${year}-01-01`,p=>{
        if(vg32HourlyJob===job&&job.running){
          job.progress=`${year}: ${vg32Describe(p,'downloading FEMS historical hours…')}`;
          vg32SetStatus(`Historical SFDI download ${job.done}/${job.total} years complete. ${job.progress}`);
        }
      });
      try{
        const value=await vg32FetchCompact(ids,fuel,year);
        job.years.push(year);
        if(value.rows.length===0)job.errors.push(`${year}: no complete station-group ERC/BI hours (${value.counts.raw||0} raw rows)`);
      }catch(e){job.errors.push(`${year}: ${e.message||e}`);
        if(/authorization|forbidden|proxy|certificate|\b403\b|rate.limit/i.test(String(e)))job.cancel=true;
      }finally{stop();job.done++;if(results&&vg32Signature()===signature){
        vg32SetStatus(`Historical SFDI: ${job.done}/${job.total} years processed. ${job.errors.length} warning(s).`);
      }}
    }
  };
  await Promise.all(Array.from({length:Math.min(2,years.length)},worker));
  job.running=false;const active=results&&vg32Signature()===signature;
  if(active){
    vg32ModelCache=null;
    const model=vg2HourlyModel();
    const tail=job.errors.length?' First issues: '+job.errors.slice(0,2).join(' | '):'';
    vg32SetStatus(model?`SFDI calibrated using ${model.rows.toLocaleString()} complete hourly station-group records across ${model.years} years. ${job.done}/${job.total} years processed.${tail}`:
      `No valid hourly SFDI baseline yet. ${job.done}/${job.total} years processed. Needs at least 500 complete group hours across two prior years.${tail}`);
    if($('hourlyCharts')){vg2HourlyDraw();vg32SetStatus(vg32HourlyStatus);vg3PdfButtons()}
    if($('fetchHourlyPOR'))$('fetchHourlyPOR').disabled=false;
  }
};

/* Autoload a minimal two-year reference only after the primary NFDRS report
 * opens. This happens on real historical records and persists on server disk.
 * Users can still choose any longer interval explicitly in Hourly Conditions. */
async function vg32BackgroundReference(epoch,signature,ids,fuel,date){
  const last=Math.min(results.climoEnd,+date.slice(0,4)-1,+today.slice(0,4)-1);
  const years=[last-1,last].filter(y=>y>=results.climoStart);
  if(years.length<2)return;
  const refkey=vg32CompactKey(ids,fuel,last)+'_background';
  if(vg32AutoRequested===refkey)return;
  vg32AutoRequested=refkey;
  await Promise.allSettled(years.map(async year=>{
    try{return await vg32FetchCompact(ids,fuel,year)}catch(e){console.warn('Optional background hourly reference:',year,e.message)}
  }));
  if(epoch===vg32Epoch&&results&&vg32AnalysisSignature(results.selected,{date:results.analysisDate,fuel:results.fuel})===signature){
    vg32ModelCache=null;
    const model=vg2HourlyModel();
    vg32HourlyStatus=model?`Background hourly SFDI baseline available (${model.years} years, ${model.rows.toLocaleString()} hours).`:
      'Background hourly SFDI download ended; use the historical year selector for more reference data.';
    if(activeTab==='hourly'){vg2HourlyDraw();vg32SetStatus(vg32HourlyStatus);vg3PdfButtons()}else if(activeTab==='dashboard'&&results&&!$('resultsScreen').classList.contains('hidden'))showTab('dashboard')
  }
}

/* Multi-year wind can use independent month downloads. Three JS workers keep
 * the browser responsive while the backend limits outbound FEMS requests to 4.
 * Cancel stops scheduling further months (ongoing requests may finish). */
vg3LoadWindPOR = async function(){
  if(vg32WindJob?.running&&vg32WindJob.scope===feeWindScope()){const n=$('windStatus');if(n)n.textContent='A wind-rose request is already running.';return}
  const start=+$('vg3WindStart').value,end=+$('vg3WindEnd').value;
  if(end<start||start<results.climoStart||end>results.climoEnd){$('windStatus').textContent='Choose years within the sidebar reference range.';return}
  const mode=$('vg3WindSeason').value,month=+$('windMonth').value;
  const months=mode==='selected'?[month]:mode==='all'?[1,2,3,4,5,6,7,8,9,10,11,12]:
    mode==='winter'?[12,1,2]:mode==='spring'?[3,4,5]:mode==='summer'?[6,7,8]:[9,10,11];
  const dates=[];for(let y=start;y<=end;y++)for(const m of months){
    if(y>+today.slice(0,4)||(y===+today.slice(0,4)&&m>+today.slice(5,7)))continue;
    const d=`${y}-${String(m).padStart(2,'0')}-01`;if(d<=results.analysisDate)dates.push(d);
  }
  if(!dates.length){$('windStatus').textContent='No past months selected.';return}
  if(vg32WindJob?.running)vg32WindJob.cancel=true;
  ++feeWindSingleSequence;
  const ids=results.selected.map(s=>s.id),fuel=results.fuel,signature=vg32Signature();
  const job={running:true,cancel:false,done:0,total:dates.length,failures:[],parts:[],signature,scope:feeWindScope()};
  vg32WindJob=job;vg3AbortWind=false;const button=$('vg3WindFull');if(button)button.disabled=true;
  let next=0;
  const worker=async()=>{
    while(next<dates.length&&!job.cancel&&!vg3AbortWind){
      const d=dates[next++],key=ids.slice().sort().join('_')+'_'+d;
      try{
        let data=vg3WindYearCache.get(key)||vg2WindCache.get(key);
        if(!data){data=await fetchCsv('wind',ids,fuel,d);vg3WindYearCache.set(key,data)}
        if(job.scope===feeWindScope()&&signature===vg32Signature())job.parts.push(vg2WindAudit(data));else job.cancel=true;
      }catch(e){job.failures.push(`${d.slice(0,7)}: ${e.message||e}`);
        if(/authorization|forbidden|certificate|\b403\b|rate.limit/i.test(String(e)))job.cancel=true;
      }finally{job.done++;const n=$('windStatus');if(n&&signature===vg32Signature()&&job.scope===feeWindScope())
        n.textContent=`Multi-year wind rose: ${job.done}/${job.total} months processed in background. ${job.failures.length} failed. You may use other tabs while it loads.`;
      }
    }
  };
  await Promise.all(Array.from({length:Math.min(3,dates.length)},worker));
  job.running=false;if(vg32WindJob!==job||signature!==vg32Signature()||job.scope!==feeWindScope())return;
  const qa={raw:0,valid:0,directional:0,calmNoDirection:0,forecast:0,missingSpeed:0,missingDirection:0,invalidSpeed:0,invalidDirection:0,stationMismatch:0,columns:[]};
  const values=[];
  for(const audit of job.parts){
    values.push(...audit.values);
    for(const k of ['raw','valid','directional','calmNoDirection','forecast','missingSpeed','missingDirection','invalidSpeed','invalidDirection','stationMismatch'])qa[k]+=audit[k];
    if(!qa.columns.length)qa.columns=audit.columns;
  }
  const detail=vg2WindDiagnostic(qa);
  job.completedResult={values,qa,message:`${detail.numbers}; ${job.done}/${job.total} months processed, ${job.failures.length} failed.${(job.cancel||vg3AbortWind)?' Stopped early.':''} ${detail.reasons}.${job.failures.length?' '+job.failures.slice(0,2).join(' | '):''}`};
  if($('windRoseChart')){
    if(values.length)vg2RenderWindRose(values);
    else $('windRoseChart').textContent='No valid observed hourly wind pairs were returned. See diagnostics.';
    $('windStatus').textContent=job.completedResult.message;
    if($('vg3WindFull'))$('vg3WindFull').disabled=false;
    vg3PdfButtons();
  }
};

/* Preserve historical SFDI chart availability even if the independent recent
 * hourly endpoint yields zero usable rows, and explain precise data quality. */
function vg32RecentAudit(){
  if(!results)return '';
  const raw=results.hourlyRaw||[],selected=results.selected||[];
  const sample=raw[0]||{},headers=Object.keys(sample);
  const counts={timestamp:0,station:0,erc:0,bi:0,paired:0,forecast:0};
  const aliases=new Set(selected.flatMap(s=>[normal(s.id),normal(s.name)]));
  for(const row of raw){
    const stamp=fields(row,['ObservationTime','DateTime','observation_time']);
    if(!stamp){counts.timestamp++;continue}
    const id=normal(fields(row,['StationId','StationID','StationName']));
    if(!aliases.has(id)){counts.station++;continue}
    const erc=num(fields(row,['ERC','energyReleaseComponent']));
    const bi=num(fields(row,['BI','burningIndex']));
    if(!Number.isFinite(erc))counts.erc++;
    if(!Number.isFinite(bi))counts.bi++;
    if(Number.isFinite(erc)&&Number.isFinite(bi))counts.paired++;
    if(/^(F|FORECAST)$/i.test(String(fields(row,['NFDRType','ObservationType'])||'')))counts.forecast++;
  }
  return `${raw.length.toLocaleString()} selected-date hourly CSV rows, ${counts.paired.toLocaleString()} paired station records, ${counts.station} unmatched stations, ${counts.timestamp} missing times, ${counts.erc} missing ERC, ${counts.bi} missing BI, ${counts.forecast} forecast records. `+
    (daysBetween(today,results.analysisDate)<-5?'Historical analysis, so forecasts are unavailable. ':'Current/recent analysis; forecasts are shown only if returned by FEMS. ')+
    (raw.length ? `FEMS columns: ${headers.slice(0,18).join(', ')}.` : (results._vg32HourlyError ? 'FEMS hourly request failed: '+results._vg32HourlyError : 'No selected-date hourly rows downloaded; check station coverage.'));
}
const vg32OldHourlyTab = tabHourly;
tabHourly = function(){
  vg32OldHourlyTab();
  const container=$('tabContent')?.querySelector('.content-card');
  if(container){
    const el=document.createElement('div');el.className='hint-box vg32-diagnostics';
    el.innerHTML='<strong>Current-hourly feed diagnostics</strong><p>'+safe(vg32RecentAudit())+'</p>'+
      '<div class="field-row"><button class="action-button outline" id="vg32RefreshHour">Retry selected-date hourly data in background</button></div>';
    container.appendChild(el);
    $('vg32RefreshHour')?.addEventListener('click',async()=>{
      const r=results,epoch=vg32Epoch,ids=r.selected.map(s=>s.id);
      const btn=$('vg32RefreshHour');btn.disabled=true;
      vg32SetStatus('Refreshing selected-date hourly ERC/BI from FEMS in background…');
      try{const rows=await fetchCsv('hourly',ids,r.fuel,r.analysisDate);
        if(epoch===vg32Epoch&&results===r){r._vg32HourlyError=null;r.hourlyRaw=rows;r.raw.hourly=rows.length;if(activeTab==='hourly'||activeTab==='dashboard')showTab(activeTab);vg32SetStatus(`Refreshed ${rows.length} selected-date hourly records. ${vg32RecentAudit()}`)}
      }catch(e){if(epoch===vg32Epoch&&results===r){r._vg32HourlyError=e.message;if(activeTab==='hourly'||activeTab==='dashboard')showTab(activeTab)}vg32SetStatus('Selected-date hourly refresh failed: '+e.message)}
      finally{if($('vg32RefreshHour'))$('vg32RefreshHour').disabled=false}
    });
  }
  if(vg32HourlyStatus)vg32SetStatus(vg32HourlyStatus);
  if(vg32HourlyJob?.running){const btn=$('fetchHourlyPOR');if(btn)btn.disabled=true}
};

/* Keep the app responsive: neither FEMS retrieval nor a print/export operation
 * requires reentering the setup information.  Existing print/CSV/PDF code is untouched. */

// Navigating to another tab never discards a completed multi-month wind rose.
const vg32OldWeatherTab=tabWeather;
tabWeather=function(){
  vg32OldWeatherTab();
  const job=vg32WindJob;
  if(job&&job.signature===vg32Signature()&&job.scope===feeWindScope()){
    if(job.running){
      if($('windStatus'))$('windStatus').textContent=`Multi-year wind download ${job.done}/${job.total} months completed in background. You can use other tabs while it finishes.`;
      if($('vg3WindFull'))$('vg3WindFull').disabled=true;
    }else if(job.completedResult){
      const r=job.completedResult;
      if(r.values.length)vg2RenderWindRose(r.values);
      else $('windRoseChart').textContent='No valid observed wind pairs were returned; review diagnostics.';
      if($('windStatus'))$('windStatus').textContent=r.message;
      vg3PdfButtons();
    }
  }
};
