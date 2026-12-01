/* VGOV3 production-pilot enhancements: historical hourly NFDRS reference downloads,
   multi-year wind climatology, immediate acreage entry, independent PDF exports.
   Requires only bundled Plotly and the original Python standard-library server.
*/
'use strict';

// Do not treat an external data failure as a successful calculated observation.
const vg3HourlyYearsLoaded = new Set();
const vg3WindYearCache = new Map();
let vg3AbortHourly = false, vg3AbortWind = false;

function vg3YearDropdown(id, selected, min=2006, max=+(results?.analysisDate?.slice(0,4) || today.slice(0,4))-1) {
  let html='';for(let y=min;y<=max;y++)html+=`<option value="${y}" ${y===selected?'selected':''}>${y}</option>`;
  return `<select id="${id}">${html}</select>`;
}
function vg3ErrorText(ex){return safe(String(ex?.message||ex))}
function vg3HourlyFetchStatus(msg){const node=$('hourlyStatus');if(node)node.textContent=msg}

// Parse one explicit historical FEMS calendar year, then combine only complete
// timestamp-level station groups. No daily data are ever used to calibrate hourly SFDI.
async function vg3LoadHourlyPOR(){
  const start=+$('hourlyStartYear').value, end=+$('hourlyEndYear').value;
  if(end<start){vg3HourlyFetchStatus('Select an ending year at or after the beginning year.');return}
  if(end-start>19){vg3HourlyFetchStatus('Select a historical interval of 20 years or fewer.');return}
  vg3AbortHourly=false;
  const btn=$('fetchHourlyPOR');if(btn)btn.disabled=true;
  const ids=results.selected.map(s=>s.id),fuel=results.fuel;
  const sig=ids.slice().sort().join('_')+'_'+fuel;
  let errors=[];
  for(let year=start;year<=end;year++){
    if(vg3AbortHourly)break;
    const key=sig+'_'+year;
    if(vg3HourlyYearsLoaded.has(key))continue;
    vg3HourlyFetchStatus(`Retrieving ${year} hourly ERC/BI from FEMS for ${ids.length} station(s). Downloading ~31 cached 12-day intervals may take several minutes on the first run. ${year-start+1} of ${end-start+1} years.`);
    try{
      const rows=await fetchCsv('hourly_por',ids,fuel,year+'-01-01');
      if(!rows.length)throw Error('FEMS returned no observations');
      vg2HourlyPOR.push(...rows);
      vg3HourlyYearsLoaded.add(key);
      // Calibrate progressively; do not call the tab-level renderer during fetch.
      if(vg3AbortHourly)break;
    }catch(ex){errors.push(`${year}: ${String(ex.message||ex)}`);if(/authoriz|forbidden|proxy|certif|403/i.test(String(ex)))break}
  }
  if(btn)btn.disabled=false;
  const model=vg2HourlyModel();
  vg2HourlyDraw();
  const suffix=errors.length?` Some years failed: ${errors.slice(0,3).join(' | ')}`:'';
  vg3HourlyFetchStatus(model?`Hourly SFDI calibrated from ${model.rows.toLocaleString()} complete station-group hours in ${model.years} historical years. ${suffix}`:
    `Insufficient complete historical hourly ERC/BI data for this exact station group (requires at least 500 hours over two prior years). ${suffix} Import FEMS CSVs or select other years/stations.`);
  vg3PdfButtons();
}

// Mean-percentile rank with midranks for tied values, including plateaus;
// comparison grades consistently across observed and forecast data.
function vg3Rank(sorted,x){
  if(!sorted.length||!Number.isFinite(x))return null;
  const bound=(v,right)=>{let lo=0,hi=sorted.length;while(lo<hi){const m=(lo+hi)>>1;if(sorted[m]<v||(right&&sorted[m]===v))lo=m+1;else hi=m}return lo};
  const lower=bound(x,false),upper=bound(x,true);
  return 100*(lower+upper)/(2*sorted.length);
}
function vg3ReferenceFromRecords(rows){
 const good=rows.filter(x=>Number.isFinite(x.erc)&&Number.isFinite(x.bi));
 const ySet=new Set(good.map(x=>x.timestamp.slice(0,4)));
 if(good.length<500||ySet.size<2)return null;
 const erc=vg2Sorted(good.map(x=>x.erc)),bi=vg2Sorted(good.map(x=>x.bi));
 const prod=vg2Sorted(good.map(x=>vg3Rank(erc,x.erc)*vg3Rank(bi,x.bi)));
 return {rows:good.length,years:ySet.size,
  classify:(e,b)=>{if(!Number.isFinite(e)||!Number.isFinite(b))return null;
   const ep=vg3Rank(erc,e),bp=vg3Rank(bi,b),percentile=vg3Rank(prod,ep*bp);
   return {ercPct:ep,biPct:bp,productPct:percentile,level:percentile>97?'Severe':percentile>90?'Very High':percentile>80?'High':percentile>60?'Moderate':'Low'};
  }};
}
vg2HourlyModel=function(){
 const year=+results.analysisDate.slice(0,4);
 const rows=vg2RawHourly(vg2HourlyPOR).filter(x=>+x.timestamp.slice(0,4)<year&&!x.forecast&&Number.isFinite(x.erc)&&Number.isFinite(x.bi));
 return vg3ReferenceFromRecords(rows);
};

// Daily SFDI baseline consists only of paired daily observed ERC/BI values.
// Midranks handle repeated hourly values and produce mathematically consistent
// empirical sample ranks, using the same crosswalk concept as the daily matrix.
vg2SFDIReference=function(){
 const historical=results.climo.filter(d=>Number.isFinite(d.ERC)&&Number.isFinite(d.BI)&&d.type==='O');
 const erc=vg2Sorted(historical.map(d=>d.ERC)),bi=vg2Sorted(historical.map(d=>d.BI));
 const products=vg2Sorted(historical.map(d=>vg3Rank(erc,d.ERC)*vg3Rank(bi,d.BI)));
 return {referenceCount:products.length,classify:(e,b)=>{
   if(!Number.isFinite(e)||!Number.isFinite(b)||!products.length)return null;
   const ep=vg3Rank(erc,e),bp=vg3Rank(bi,b),rank=vg3Rank(products,ep*bp);
   return {ercPct:ep,biPct:bp,productPct:rank,level:rank>97?'Severe':rank>90?'Very High':rank>80?'High':rank>60?'Moderate':'Low'};
 }};
};

// A continuous, actual-observation product percentile trace, with forecast
// in a separate color. Background bands are category thresholds, not invented data.
vg2HourlyDraw=function(){
 disposeCharts();
 const ref=vg2HourlyModel(),values=vg2RawHourly(results.hourlyRaw).filter(x=>Number.isFinite(x.erc)&&Number.isFinite(x.bi));
 if(!values.length){$('hourlyCharts').innerHTML='<div class="hint-box">No paired hourly ERC and BI observations were available for the selected analysis date and complete station group. The historical SFDI reference may be ready, but a matching observation or forecast is still required to classify that date.</div>';return}
 const daily=vg2SFDIReference(),all=values.map(x=>({...x,daily:daily.classify(x.erc,x.bi),hourly:ref?.classify(x.erc,x.bi)}));
 $('hourlyCharts').innerHTML=`<div class="chart-wrap tall"><div id="hourlyPercentileChart"></div></div>${ref?'<div class="chart-wrap tall"><div id="hourlySFDIChart"></div></div>':''}<h3>Hourly observation/forecast crosswalk</h3><div class="table-scroll"><table class="data-table"><thead><tr><th>UTC hour</th><th>Type</th><th>ERC</th><th>BI</th><th>Hourly ERC percentile</th><th>Hourly BI percentile</th><th>Hourly SFDI product percentile</th><th>SFDI class</th></tr></thead><tbody>${all.slice(-240).reverse().map(v=>`<tr><td>${safe(v.timestamp)}</td><td>${v.forecast?'Forecast':'Observed'}</td><td>${show(v.erc,1)}</td><td>${show(v.bi,1)}</td><td>${show(v.hourly?.ercPct,0)}</td><td>${show(v.hourly?.biPct,0)}</td><td>${show(v.hourly?.productPct,1)}</td><td>${v.hourly?`<span class="sfdi-chip" style="background:${VG2_COLORS[v.hourly.level]};color:#13202a">${v.hourly.level}</span>`:'Not calibrated'}</td></tr>`).join('')}</tbody></table></div>`;
 const observed=all.filter(x=>!x.forecast),forecast=all.filter(x=>x.forecast);
 const tr=(a,key,label,color,dash)=>({type:'scatter',mode:'lines',name:label,x:a.map(v=>v.timestamp),y:a.map(v=>v[key]?.productPct),line:{color,width:2.5,dash:dash?'dash':'solid'},connectgaps:false});
 vg2Plot('hourlyPercentileChart',[
 {type:'scatter',mode:'lines',name:'ERC percentile against daily POR (context only)',x:all.map(x=>x.timestamp),y:all.map(x=>x.daily?.ercPct),line:{color:'#ef895c',width:1.7}},
 {type:'scatter',mode:'lines',name:'BI percentile against daily POR (context only)',x:all.map(x=>x.timestamp),y:all.map(x=>x.daily?.biPct),line:{color:'#5fc1c5',width:1.7}}
 ],{title:{text:'Raw hourly ERC/BI compared with DAILY historic reference (not hourly SFDI)',font:{size:12}},xaxis:{type:'date'},yaxis:{range:[0,100],ticksuffix:'%',gridcolor:'#304355'},margin:{t:52,l:60,r:20,b:85}});
 if(ref){
  const bands=[[0,60,'#3e9dca'],[60,80,'#4dcb8f'],[80,90,'#f3dd58'],[90,97,'#f2a343'],[97,100,'#e95249']];
  const shapes=bands.map(([a,b,color])=>({type:'rect',xref:'paper',yref:'y',x0:0,x1:1,y0:a,y1:b,fillcolor:color,opacity:.15,line:{width:0}}));
  const f=forecast.length&&observed.length?[observed.at(-1),...forecast]:forecast;
  vg2Plot('hourlySFDIChart',[tr(observed,'hourly','SFDI observed','#ff874c',false),tr(f,'hourly','SFDI forecast','#f7d179',true)],{
    title:{text:`True hourly SFDI · ${ref.rows.toLocaleString()} POR hours, ${ref.years} complete/partial years`,font:{size:12}},
    xaxis:{type:'date'},yaxis:{range:[0,100],ticksuffix:'%',gridcolor:'#304355'},shapes,
    margin:{t:52,l:60,r:20,b:85}});
 }
};

const vg3OldTabHourly=tabHourly;
tabHourly=function(){
 vg3OldTabHourly();
 const min=results.climoStart,max=Math.min(results.climoEnd,+results.analysisDate.slice(0,4)-1,+today.slice(0,4)-1);
 const start=Math.max(min,max-2),end=max;
 const html=`<div class="hint-box vg3-data-loader"><strong>Build hourly SFDI historical reference automatically from FEMS</strong><div class="field-row"><label>FROM YEAR</label>${vg3YearDropdown('hourlyStartYear',start,min,max)}<label>THROUGH YEAR</label>${vg3YearDropdown('hourlyEndYear',end,min,max)}<button class="action-button" id="fetchHourlyPOR">Download historical hours &amp; calculate SFDI</button><button class="action-button outline" id="stopHourlyPOR">Stop after active years</button></div><div class="small-note">Downloads actual hourly ERC and BI for the selected RAWS and fuel model, up to two years in parallel, with a global limit of four FEMS requests. 12-day chunks are cached locally. The app remains usable while downloading. Only completed years within the sidebar reference range and prior to the analysis year are used. If FEMS restricts historical data, use the CSV import below.</div></div>`;
 $('tabContent').querySelector('.content-card')?.insertAdjacentHTML('afterbegin',html);
 $('fetchHourlyPOR')?.addEventListener('click',vg3LoadHourlyPOR);
 $('stopHourlyPOR')?.addEventListener('click',()=>{vg3AbortHourly=true;vg3HourlyFetchStatus('Stopping after the current requested year completes.')});
 // Original UI says imports are session-only; that is deliberate. Local cache
 // for automatic downloads is persisted by the Python backend.
 vg3PdfButtons();
};

// Wind climatology across user-selected YEARS, station group, calendar MONTHS.
// All FEMS records are observed hourly values, not forecasts; the raw record
// count and coverage are displayed so users can detect incomplete periods.
const vg3OldTabWeather=tabWeather;
tabWeather=function(){
 vg3OldTabWeather();
 const now=+results.analysisDate.slice(0,4),min=results.climoStart,max=results.climoEnd;
 const s=Math.max(min,max-4),e=max;
 const ctrls=`<div class="vg3-wind-range"><div class="field-row"><label>PERIOD FROM</label>${vg3YearDropdown('vg3WindStart',s,min,max)}<label>TO</label>${vg3YearDropdown('vg3WindEnd',e,min,max)}<label>MONTH FILTER</label><select id="vg3WindSeason"><option value="selected">Selected month above (across years)</option><option value="all">All 12 months (all-year wind rose)</option><option value="winter">Winter (Dec–Feb)</option><option value="spring">Spring (Mar–May)</option><option value="summer">Summer (Jun–Aug)</option><option value="fall">Fall (Sep–Nov)</option></select></div><div class="field-row"><button type="button" class="action-button" id="vg3WindFull">Generate multi-year wind rose</button><button type="button" class="action-button outline" id="vg3WindStop">Stop after active months</button><span class="small-note">Up to the entire available period of record. Up to three months download concurrently and are cached; long periods can still take time.</span></div></div>`;
 $('loadWindRose')?.closest('.field-row')?.insertAdjacentHTML('afterend',ctrls);
 $('vg3WindFull')?.addEventListener('click',vg3LoadWindPOR);
 $('vg3WindStop')?.addEventListener('click',()=>{vg3AbortWind=true;const n=$('windStatus');if(n)n.textContent+=' Stopping after the current monthly fetch.'});
 vg3PdfButtons();
};
async function vg3LoadWindPOR(){
 const start=+$('vg3WindStart').value,end=+$('vg3WindEnd').value;
 if(end<start){$('windStatus').textContent='Select an ending year after or equal to the starting year.';return}
 const mode=$('vg3WindSeason').value,m=+$('windMonth').value;
 const monthSet=mode==='selected'?[m]:mode==='all'?[1,2,3,4,5,6,7,8,9,10,11,12]:
 mode==='winter'?[12,1,2]:mode==='spring'?[3,4,5]:mode==='summer'?[6,7,8]:[9,10,11];
 const requests=[];for(let y=start;y<=end;y++)for(const month of monthSet){if(y===+today.slice(0,4)&&month>+today.slice(5,7))continue;requests.push(`${y}-${String(month).padStart(2,'0')}-01`)}
 if(!requests.length){$('windStatus').textContent='No eligible past calendar months selected.';return}
 const button=$('vg3WindFull');button.disabled=true;vg3AbortWind=false;
 const rows=[],errors=[],ids=results.selected.map(s=>s.id),key=ids.slice().sort().join('_');
 const qa={raw:0,valid:0,directional:0,calmNoDirection:0,forecast:0,missingSpeed:0,missingDirection:0,invalidSpeed:0,invalidDirection:0,stationMismatch:0,columns:[]};
 for(let i=0;i<requests.length&&!vg3AbortWind;i++){
  const d=requests[i],cacheKey=key+'_'+d;
  $('windStatus').textContent=`Fetching real FEMS wind history: ${d.slice(0,7)}, ${i+1}/${requests.length} months. ${rows.length.toLocaleString()} records accumulated. First-time retrieval may be slow.`;
  try{
   let data=vg3WindYearCache.get(cacheKey)||vg2WindCache.get(cacheKey);
   if(!data){data=await fetchCsv('wind',ids,results.fuel,d);vg3WindYearCache.set(cacheKey,data)}
   const audit=vg2WindAudit(data); rows.push(...audit.values);
   for(const k of ['raw','valid','directional','calmNoDirection','forecast','missingSpeed','missingDirection','invalidSpeed','invalidDirection','stationMismatch'])qa[k]+=audit[k];
   if(!qa.columns.length&&audit.columns.length)qa.columns=audit.columns;
  }catch(ex){errors.push(`${d.slice(0,7)}: ${ex.message||ex}`);if(/authoriz|forbidden|certif|proxy|403/i.test(String(ex)))break}
 }
 button.disabled=false;
 const n=rows.length;if(n)vg2RenderWindRose(rows);
 else $('windRoseChart').textContent='No valid hourly wind speed/direction records; no synthetic rose was generated.';
 const detail=vg2WindDiagnostic(qa);
 $('windStatus').textContent=`${detail.numbers} from ${start}–${end}, ${mode==='selected'?'month '+m:mode}. ${requests.length} months requested, ${errors.length} failed.${vg3AbortWind?' Stopped early.':''} ${detail.reasons}. ${errors.length?errors.slice(0,2).join(' | '):''}`;
 if(!n&&qa.raw)$('windRoseChart').innerHTML+=`<p class="small-note">${safe(detail.columns)}</p>`;
 vg3PdfButtons();
}

// Correct dangerous reversed red/green gradients. High ERC/BI and growth:
// higher values = red. High RH/fuel moisture/precipitation: higher = green.
vg2Cell=function(value,min=0,max=100,inverse=false){
 if(!Number.isFinite(value))return '<td class="matrix-empty">—</td>';
 const v=Math.max(0,Math.min(1,(value-min)/(max-min||1)));
 const hue=(inverse?v:1-v)*115;
 return `<td class="matrix-valued" style="background:hsl(${hue} 78% 43% / 36%)">${show(value,1)}</td>`;
};

// Add explicit N-day change and growth rate. Do not mislabel multi-day
// observation intervals as daily acres of growth.
const vg3OriginalMatrix=vg2Matrix;
vg2Matrix=function(){
 vg3OriginalMatrix();
 const rows=$('tabContent').querySelectorAll('.matrix-table tbody tr');
 const dates=Array.from($('tabContent').querySelectorAll('.matrix-table thead th')).slice(1).map(x=>x.textContent);
 const growthRow=rows[1],pairs=new Map(vg2GrowthPairs().map(x=>[x.date,x]));
 if(growthRow){growthRow.firstElementChild.textContent='Acreage change (ac, interval)';
  for(let i=1;i<growthRow.children.length;i++){
   const cell=growthRow.children[i],full=results.daily.find(x=>shortDate(x.date)===dates[i-1]&&x.date>=addDays(results.analysisDate,-35)&&x.date<=addDays(results.analysisDate,7));
   const pair=full?pairs.get(full.date):null;
   if(pair&&Number.isFinite(pair.growth)&&pair.days>1){cell.textContent=show(pair.growth,1)+` (${pair.days} d)`;cell.title='Total interval growth, not 24-hour growth';}
  }
 }
 const banner=$('tabContent').querySelector('.hint-box:last-child');if(banner)banner.insertAdjacentHTML('beforeend','<p><strong>Color meaning:</strong> red = higher fire danger; green = lower danger. Fuel moisture, relative humidity, and precipitation use inverse danger scales. Interval growth is not converted to daily observations.</p>');
 vg3PdfButtons();
};

// Six-observation fix: immediate paste-and-run workflow in addition to the
// existing individually editable persistent rows. Duplicate dates replace old
// values; blank and invalid rows raise explicit errors instead of being ignored.
const vg3OldTabGrowth=tabGrowth;
tabGrowth=function(){
 vg3OldTabGrowth();
 const section=$('tabContent').querySelector('.content-card');if(!section)return;
 const pairs=vg2GrowthPairs();
 const extra=`<div class="vg3-growth-import"><h3>Enter multiple fire acreage observations</h3><p class="small-note">Paste one date and cumulative acreage per row. Format: YYYY-MM-DD, acres. Click Calculate and save. Existing dates are updated; new dates are added.</p><textarea id="vg3AcreageCsv" rows="5" placeholder="2026-07-01, 150\n2026-07-02, 240\n2026-07-03, 380"></textarea><div class="field-row"><button class="action-button" id="vg3AcreageApply">Calculate &amp; save observations</button><button class="action-button outline" id="vg3AcreageRecalc">Recalculate existing entries</button><span class="inline-pill">${pairs.filter(x=>Number.isFinite(x.growth)).length} calculated intervals · ${pairs.filter(x=>Number.isFinite(x.growth)&&x.days===1).length} daily changes</span></div><div class="small-note" id="vg3AcreageStatus">Acreage persists in the incident workspace when the browser closes.</div></div>`;
 section.insertAdjacentHTML('afterbegin',extra);
 $('vg3AcreageApply')?.addEventListener('click',()=>{
   const lines=$('vg3AcreageCsv').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
   if(!lines.length){$('vg3AcreageStatus').textContent='Enter at least one dated acreage observation.';return}
   const parsed=[];for(let i=0;i<lines.length;i++){
    const m=lines[i].match(/^\s*(\d{4}-\d{2}-\d{2})\s*[,;\t ]+\s*([0-9]+(?:\.[0-9]+)?)\s*$/);
    if(!m||!Number.isFinite(Date.parse(m[1]))){$('vg3AcreageStatus').textContent=`Row ${i+1} invalid. Expected YYYY-MM-DD, acres. Nothing saved.`;return}
    parsed.push({date:m[1],acres:String(+m[2])});
   }
   const map=new Map((activeIncident.acres||[]).map(o=>[o.date,o]));for(const o of parsed)map.set(o.date,o);
   activeIncident.acres=[...map.values()].sort((a,b)=>a.date.localeCompare(b.date));saveSoon();tabGrowth();
   $('vg3AcreageStatus').textContent=`Saved ${parsed.length} observations. ${vg2GrowthPairs().filter(x=>Number.isFinite(x.growth)).length} intervals calculated.`;
  });
 $('vg3AcreageRecalc')?.addEventListener('click',()=>tabGrowth());
 vg3PdfButtons();
};

// PDF export buttons are appended to every analysis chart/table after it renders.
// The embedded PDF writer exports actual PDF bytes without PowerShell, server
// dependencies, Microsoft Office, browser print drivers, or online JS CDNs.
const vg3PreviousShowTab=showTab;
showTab=function(tab){vg3PreviousShowTab(tab);setTimeout(vg3PdfButtons,90)};
const vg3OldOverview=tabOverview;
tabOverview=function(){vg3OldOverview();vg3PdfButtons()};
const vg3OldClimo=tabClimatology;
tabClimatology=function(){vg3OldClimo();vg3PdfButtons()};
const vg3OldTerm=tabTerm;
tabTerm=function(){vg3OldTerm();vg3PdfButtons()};
const vg3OldPercentiles=tabPercentiles;
tabPercentiles=function(){vg3OldPercentiles();vg3PdfButtons()};

function vg3PdfButtons(){
 const main=$('tabContent');if(!main||!results)return;
 for(const wrap of main.querySelectorAll('.chart-wrap')){
  const plot=wrap.querySelector('.js-plotly-plot');if(!plot||!plot.id||wrap.querySelector('.vg3-pdf-chart'))continue;
  const b=document.createElement('button');b.className='vg3-pdf-btn vg3-pdf-chart';b.textContent='Download chart PDF';b.title='Download this single chart as a PDF';
  b.addEventListener('click',()=>vg3ExportPlotPDF(plot.id));wrap.insertBefore(b,wrap.firstChild);
 }
 for(const wrap of main.querySelectorAll('.table-scroll')){
  const table=wrap.querySelector('table');if(!table||wrap.querySelector('.vg3-pdf-table'))continue;
  const b=document.createElement('button');b.className='vg3-pdf-btn vg3-pdf-table';b.textContent='Download table PDF';b.title='Download this table as a PDF';
  b.addEventListener('click',()=>vg3ExportTablePDF(table));wrap.insertBefore(b,wrap.firstChild);
 }
}

const vg3OldExport=tabExport;
tabExport=function(){vg3OldExport();const node=$('exportExtra');if(node){node.insertAdjacentHTML('afterbegin',`<div class="field-row"><button id="vg3DownloadFullPdf" class="action-button">Download COMPLETE PDF report</button><span class="small-note">Creates a real multipage PDF containing report charts and tables, without the Print dialog.</span></div>`);$('vg3DownloadFullPdf').addEventListener('click',vg3ExportFullReport)}vg3PdfButtons()};

const vg3OldInit=init;
init=async function(){await vg3OldInit();
 const top=$('printReport');if(top){const replacement=top.cloneNode(true);replacement.textContent='Download PDF report';top.replaceWith(replacement);replacement.addEventListener('click',vg3ExportFullReport)}
};

// Precipitation is also a climatology chart: honor the same median/mean
// preference and historical-year overlay as the ERC/BI and weather charts.
const vg3PlotOriginal=vg2Plot;
vg2Plot=function(id,traces,layout={}){
 if(id==='annualPrecip' && results && vg2Pref('center','median')==='mean'){
  const fullYears=vg2PrecipByYear().filter(y=>y.year<+results.analysisDate.slice(0,4)&&y.observed>=330);
  const mdays=vg2FullDaySeries(2024).map(x=>x.slice(5));
  const hist=fullYears.map(y=>{const m=new Map(y.records.map(r=>[r.date.slice(5),Math.max(0,r.Precip)]));let total=0;return mdays.map(md=>(total+=m.get(md)||0,total))});
  const i=traces.findIndex(t=>t.name==='Historical median');if(i>=0&&hist.length)traces[i]={...traces[i],name:'Historical mean (average)',y:mdays.map((_,j)=>vg2Mean(hist.map(v=>v[j])))};
 }
 return vg3PlotOriginal(id,traces,layout)
};
// Exclude rejected quality flags or data from a different NFDRS fuel model.
// The original grouping then still requires every selected station at the UTC hour.
const vg3OriginalRawHourly=vg2RawHourly;
vg2RawHourly=function(raw){
 const chosen=String(results.fuel).toUpperCase();
 return vg3OriginalRawHourly(raw.filter(r=>{
  const fm=String(fields(r,['fuelModelType','FuelModel','fuelModel'])||'').trim().toUpperCase();
  const qa=String(fields(r,['NFDRQAFlag','nfdrQaFlag','qualityCode','QualityCode'])??'').trim();
  return (!fm||fm===chosen)&&(!qa||qa==='0');
 }))
};
// Reference files and new FEMS downloads are reevaluated without refreshing the tab.
const vg3OriginalHourlyDraw=vg2HourlyDraw;
vg2HourlyDraw=function(){vg3OriginalHourlyDraw();setTimeout(vg3PdfButtons,110)};

// Version 4: calendar-day percentile envelope, distinct from annual thresholds.
function vg4DailyPercentiles(key){
 const year=+results.analysisDate.slice(0,4),dates=vg2FullDaySeries(year),x=dates.map(d=>d.slice(5)),s=vg2Series(key,true),by=results.dayValues[key];
 const vals=p=>x.map(d=>quantile(by?.get(d)||[],p));
 const levels=[[0,'Minimum',null],[.1,'10th','rgba(102,120,135,.65)'],[.3,'30th','rgba(155,168,178,.55)'],[.7,'70th','rgba(215,224,232,.55)'],[.9,'90th','rgba(155,168,178,.55)'],[1,'Maximum','rgba(102,120,135,.65)']];
 const traces=levels.map(([p,name,fill],i)=>({type:'scatter',mode:'lines',x,y:vals(p),name,line:{color:'#a7b6c3',width:0.8},...(i?{fill:'tonexty',fillcolor:fill}:{}),connectgaps:false}));
 traces.push({type:'scatter',mode:'lines',x,y:vals(.5),name:'Median',line:{color:'#4ad39b',dash:'dash',width:2}}, {type:'scatter',mode:'lines',x,y:x.map(d=>vg2Mean(by?.get(d)||[])),name:'Mean',line:{color:'#f0f2f5',width:1.8}}, {type:'scatter',mode:'lines',x,y:s.obs,name:year+' observed',line:{color:'#ff694b',width:3}}, {type:'scatter',mode:'lines',x,y:s.forecast,name:year+' forecast',line:{color:'#c48aff',width:3}});
 if(s.year)traces.push({type:'scatter',mode:'lines',x,y:s.overlay,name:s.year+' observed overlay',line:{color:'#63c9ef',width:1.8}});
 vg2Plot('dailyPercentileChart',traces,{title:{text:'Daily '+LABELS[key]+' percentiles',font:{size:15}},xaxis:{type:'category',nticks:13,title:'Calendar date'},yaxis:{title:LABELS[key]+(UNIT[key]?' ('+UNIT[key]+')':''),gridcolor:'#304355'},margin:{t:45,l:70,r:20,b:105}});
}
