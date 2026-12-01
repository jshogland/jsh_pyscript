/* Fire Environment Explorer (FEE), FEE 6.0. Portable UI and analysis engine.
 * Data sources: Brad Pietruszka's 2026 v8 workbook FEMS CSV endpoint definitions.
 * The analytical outputs are an independently implemented pilot, not yet Excel parity-validated.
 */
'use strict';
const $ = id => document.getElementById(id);
const today = localISO(new Date());
const maxForecastDate = addDays(today,7);
const NFDR_FIELDS = ['ERC','BI','IC','SC','FM1','FM10','FM100','FM1000','KBDI','GSI','WoodyFM','HerbFM'];
const WEATHER_FIELDS = ['Tmin','Tmax','RHmin','RHmax','Precip','WindMax','GustMax','Solar','VPD','HDWI'];
const LABELS = {ERC:'Energy Release Component',BI:'Burning Index',IC:'Ignition Component',SC:'Spread Component',FM1:'1-hour fuel moisture',FM10:'10-hour fuel moisture',FM100:'100-hour fuel moisture',FM1000:'1,000-hour fuel moisture',KBDI:'Keetch–Byram Drought Index',GSI:'Growing Season Index',WoodyFM:'Live woody fuel moisture',HerbFM:'Live herbaceous fuel moisture',Tmin:'Minimum temperature',Tmax:'Maximum temperature',RHmin:'Minimum relative humidity',RHmax:'Maximum relative humidity',Precip:'24-hour precipitation',WindMax:'Maximum wind speed',GustMax:'Maximum wind gust',Solar:'Maximum solar radiation',VPD:'Mean vapor pressure deficit',HDWI:'Mean Hot-Dry-Windy Index'};
const UNIT = {Tmin:'°F',Tmax:'°F',RHmin:'%',RHmax:'%',Precip:'in',WindMax:'mph',GustMax:'mph',Solar:'W/m²',VPD:'kPa',HDWI:'Index',FM1:'%',FM10:'%',FM100:'%',FM1000:'%',WoodyFM:'%',HerbFM:'%'};
let stationCatalog = [], appState = {incidents:[],activeId:''}, activeIncident = null, map = null, incidentMarker=null, stationMarkers=[];
let nearbyStations=[], results=null, activeTab='overview', charts=[], saveTimer=null, toastTimer=null;

function localISO(d){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
function utcD(s){return new Date(String(s).slice(0,10)+'T12:00:00Z')}
function addDays(s,n){const d=utcD(s);d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
function isoDate(raw){const v=String(raw||'').trim();if(/^\d{4}-\d\d-\d\d/.test(v))return v.slice(0,10);const d=new Date(v);return Number.isFinite(d.getTime())?d.toISOString().slice(0,10):null}
function niceDate(s){if(!s)return 'No date';const d=utcD(s);return d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})}
function shortDate(s){return s?s.slice(5,7)+'/'+s.slice(8,10):''}
function safe(v){return String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]))}
function num(v){if(v===null||v===undefined||String(v).trim()==='')return null;const n=Number(String(v).replace(/,/g,''));return Number.isFinite(n)?n:null}
function show(v,d=1){return v===null||v===undefined||!Number.isFinite(v)?'—':Number(v).toLocaleString('en-US',{minimumFractionDigits:0,maximumFractionDigits:d})}
function normal(s){return String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'')}
function daysBetween(a,b){return Math.round((utcD(b)-utcD(a))/86400000)}
function quantile(a,p){const z=a.filter(Number.isFinite).sort((a,b)=>a-b);if(!z.length)return null;const pos=(z.length-1)*p;const lo=Math.floor(pos),hi=Math.ceil(pos);return z[lo]+(z[hi]-z[lo])*(pos-lo)}
function pctRank(a,x){const z=a.filter(Number.isFinite);return z.length&&Number.isFinite(x)?100*(z.filter(n=>n<=x).length/z.length):null}
function pearson(x,y){if(x.length<4||x.length!==y.length)return null;const n=x.length,sx=x.reduce((a,b)=>a+b,0)/n,sy=y.reduce((a,b)=>a+b,0)/n;let a=0,b=0,c=0;for(let i=0;i<n;i++){const dx=x[i]-sx,dy=y[i]-sy;a+=dx*dy;b+=dx*dx;c+=dy*dy}return b>0&&c>0?a/Math.sqrt(b*c):null}
function distKm(lat1,lon1,lat2,lon2){const r=Math.PI/180,a=(lat2-lat1)*r,b=(lon2-lon1)*r,x=Math.sin(a/2)**2+Math.cos(lat1*r)*Math.cos(lat2*r)*Math.sin(b/2)**2;return 12742*Math.asin(Math.min(1,Math.sqrt(x)))}
function fields(r,keys){for(const k of keys){if(r[k]!==undefined&&r[k]!=='')return r[k];const hit=Object.keys(r).find(h=>normal(h)===normal(k));if(hit&&r[hit]!=='')return r[hit]}return null}
function setLoading(visible,title,detail){$('loadingOverlay').classList.toggle('hidden',!visible);if(title)$('loadingTitle').textContent=title;if(detail)$('loadingDetail').textContent=detail}
function notify(msg,isError=false){const t=$('toast');t.textContent=msg;t.className='toast'+(isError?' error':'');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.add('hidden'),6500)}
function saveSoon(){if(!activeIncident)return;clearTimeout(saveTimer);$('saveStatus').textContent='Saving locally…';saveTimer=setTimeout(async()=>{try{let txt=JSON.stringify(appState);txt=txt.replace(/[\u007f-\uffff]/g,ch=>'\\u'+ch.charCodeAt(0).toString(16).padStart(4,'0'));const response=await fetch('/api/state',{method:'POST',headers:{'Content-Type':'application/json'},body:txt});if(!response.ok)throw Error('Save failed');$('saveStatus').textContent='✓ Saved on this computer'}catch(e){$('saveStatus').textContent='⚠ Could not save incident';notify(e.message,true)}},350)}
function invalidateResults(){results=null;const button=$('viewResults');if(button)button.disabled=true}
function newInc(){return{id:'incident-'+Date.now()+'-'+Math.floor(Math.random()*10000),name:'',lat:null,lon:null,date:today,fuel:'Z',selected:[],acres:[]}}
function deleteCurrentIncident(){if(!activeIncident)return;if(!confirm('Delete this incident and its saved acreage?'))return;clearTimeout(saveTimer);appState.incidents=appState.incidents.filter(i=>i.id!==activeIncident.id);if(!appState.incidents.length)appState.incidents=[newInc()];appState.activeId=appState.incidents[0].id;results=null;$('viewResults').disabled=true;setActive(appState.activeId);openMap();saveSoon();}
function createIncident(){invalidateResults();const a=newInc();appState.incidents.push(a);appState.activeId=a.id;setActive(a.id);saveSoon();openMap()}
function setActive(id){let incident=appState.incidents.find(x=>x.id===id);if(!incident){incident=newInc();appState.incidents.push(incident);appState.activeId=incident.id}activeIncident=incident;appState.activeId=incident.id;renderIncidentPicker();$('incidentName').value=incident.name||'';$('analysisDate').value=incident.date||today;$('fuelModel').value=incident.fuel||'Z';updateDateNote();renderPosition();saveSoon()}
function renderIncidentPicker(){$('incidentPicker').innerHTML=appState.incidents.map((i,idx)=>`<option value="${safe(i.id)}" ${i.id===appState.activeId?'selected':''}>${safe(i.name||'Untitled incident '+(idx+1))}</option>`).join('')}
async function init(){try{
  $('analysisDate').min='2005-01-01';$('analysisDate').max=maxForecastDate;
  const [health, stationCheck, st, saved]=await Promise.all([fetch('/api/health',{cache:'no-store'}).then(x=>x.json()),fetch('/api/selftest',{cache:'no-store'}).then(x=>x.json()),fetch('/api/stations').then(x=>x.json()),fetch('/api/state').then(x=>x.json())]);
  if(stationCheck.version!=='FEE 6.0'||stationCheck.accepted!==true||stationCheck.station!=='20503')throw Error('This server did not pass the station 20503 check. Close all old Start.bat windows and relaunch FEE 6.0.');
  if(health.version!=='FEE 6.0')throw Error('Connected to an old Explorer server ('+(health.version||'unknown')+'). Close old Start.bat windows and reopen FEE 6.0.');
  $('serverVersion').innerHTML='<span class="green-dot"></span> FEE 6.0 · server '+String(health.port||'ready');
  stationCatalog=st.filter(s=>Number.isFinite(+s.lat)&&Number.isFinite(+s.lon));
  if(saved&&Array.isArray(saved.incidents))appState=saved;
  if(!appState.incidents.length){const first=newInc();appState.incidents=[first];appState.activeId=first.id}
  bindEvents();setActive(appState.activeId||appState.incidents[0].id);initMap();
}catch(e){console.error(e);notify('App startup failed: '+e.message,true)}}
function bindEvents(){
 $('incidentPicker').addEventListener('change',e=>{invalidateResults();setActive(e.target.value);openMap()});
 $('newIncident').addEventListener('click',createIncident);
 $('deleteIncident').addEventListener('click',deleteCurrentIncident);
 $('incidentName').addEventListener('input',e=>{activeIncident.name=e.target.value;renderIncidentPicker();saveSoon()});
 $('analysisDate').addEventListener('change',e=>{if(!e.target.value)return;if(e.target.value>maxForecastDate){e.target.value=maxForecastDate;notify('Forecast dates are limited to the next seven days.',true)}activeIncident.date=e.target.value;invalidateResults();updateDateNote();saveSoon()});
 $('fuelModel').addEventListener('change',e=>{activeIncident.fuel=e.target.value;invalidateResults();saveSoon()});
 $('clearStations').addEventListener('click',()=>{activeIncident.selected=[];invalidateResults();refreshStations();saveSoon()});
 $('runButton').addEventListener('click',run);
 $('viewMap').addEventListener('click',openMap);$('viewResults').addEventListener('click',()=>{if(results)openResults()});
 $('changeLocation').addEventListener('click',openMap);$('printReport').addEventListener('click',()=>window.print());
 $('tabNav').addEventListener('click',e=>{const t=e.target.closest('[data-tab]');if(t)showTab(t.dataset.tab)});
}
function updateDateNote(){const d=$('analysisDate').value||today;const gap=daysBetween(today,d);$('dateNote').textContent=gap<0?`Historical analysis (${niceDate(d)}). Past forecasts cannot be reconstructed; available observations and climatology will be shown.`:gap>0?`Forecast analysis +${gap} day${gap>1?'s':''}. Current available FEMS forecasts will be used; day 7 may be incomplete.`:'Current observations and the available seven-day forecast are included automatically.'}
function initMap(){if(typeof L==='undefined'){$('mapHint').innerHTML='<div><strong>Map library unavailable</strong><span>Connect to the internet and reopen the app.</span></div>';return}map=L.map('map',{zoomControl:false}).setView([39.0,-107.2],5);L.control.zoom({position:'bottomleft'}).addTo(map);L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap contributors',maxZoom:17}).addTo(map);map.on('click',e=>{activeIncident.lat=Number(e.latlng.lat.toFixed(5));activeIncident.lon=Number(e.latlng.lng.toFixed(5));invalidateResults();renderPosition();saveSoon()});renderPosition();if(typeof initNifc==='function')initNifc(map);setTimeout(()=>map.invalidateSize(),200)}
function renderPosition(){const a=activeIncident;if(!a)return;const has=Number.isFinite(a.lat)&&Number.isFinite(a.lon);$('latitudeDisplay').textContent=has?a.lat.toFixed(4)+'°':'Not selected';$('longitudeDisplay').textContent=has?a.lon.toFixed(4)+'°':'Not selected';$('mapHint').classList.toggle('hidden',has);if(map){if(incidentMarker){map.removeLayer(incidentMarker);incidentMarker=null}if(has){const ico=L.divIcon({html:'<div class="custom-pin"></div>',iconSize:[22,22],iconAnchor:[11,11],className:''});incidentMarker=L.marker([a.lat,a.lon],{icon:ico}).addTo(map).bindPopup('<b>Selected incident</b><div>'+a.lat.toFixed(4)+', '+a.lon.toFixed(4)+'</div>');map.setView([a.lat,a.lon],8)}}refreshStations()}
function refreshStations(){if(!activeIncident)return;const a=activeIncident;const has=Number.isFinite(a.lat)&&Number.isFinite(a.lon);
  nearbyStations=has?stationCatalog.map(s=>({...s,km:distKm(a.lat,a.lon,+s.lat,+s.lon)})).sort((x,y)=>x.km-y.km):[];
  let visible=nearbyStations.filter(s=>s.km<=250).slice(0,40);
  if(visible.length<10)visible=nearbyStations.slice(0,Math.max(20,visible.length));
  const activeIds=new Set(a.selected||[]);for(const s of nearbyStations){if(activeIds.has(s.id)&&!visible.some(v=>v.id===s.id))visible.push(s)}
  $('stationCount').textContent=(a.selected||[]).length+' of 10 selected';
  if(!has){$('stationList').innerHTML='<div class="empty-station">Click anywhere on the map. Available RAWS stations will appear here.</div>';}
  else{$('stationList').innerHTML=visible.map(s=>`<label class="station-row"><input type="checkbox" data-station="${s.id}" ${activeIds.has(s.id)?'checked':''} /><div class="station-row-text"><span class="station-row-title">${safe(s.name)}</span><span class="station-row-meta">${safe(s.state)} · ${show(s.km,0)} km away · ${safe(s.id)}${s.periodStart?' · since '+s.periodStart.slice(0,4):''}</span></div></label>`).join('');
    $('stationList').querySelectorAll('input').forEach(el=>el.addEventListener('change',e=>toggleStation(e.target.dataset.station,e.target.checked)));}
  $('stationWarning').textContent=has&&visible.length?`Station locations from the reference RAWS catalog. Verify station suitability and record completeness.`:'';
  updateMapStations(visible)
}
function toggleStation(id,checked){if(!activeIncident)return;const set=new Set(activeIncident.selected||[]);if(checked&&set.size>=10&&!set.has(id)){notify('Up to 10 RAWS stations can be selected.',true);refreshStations();return}if(checked)set.add(id);else set.delete(id);activeIncident.selected=Array.from(set);invalidateResults();refreshStations();saveSoon()}
function updateMapStations(stations){if(!map)return;stationMarkers.forEach(m=>map.removeLayer(m));stationMarkers=[];for(const s of stations){const isSel=activeIncident.selected.includes(s.id);const html=`<div class="station-pin${isSel?' selected':''}"></div>`;const ico=L.divIcon({html,iconSize:[15,15],iconAnchor:[7,7],className:''});const m=L.marker([s.lat,s.lon],{icon:ico}).bindPopup(`<strong>${safe(s.name)}</strong><br>${safe(s.state)} · ${show(s.km,0)} km<br>RAWS ${safe(s.id)}<br><small>Click marker to select/deselect</small>`).addTo(map);m.on('click',()=>toggleStation(s.id,!activeIncident.selected.includes(s.id)));stationMarkers.push(m)}}
function openMap(){$('mapScreen').classList.remove('hidden');$('resultsScreen').classList.add('hidden');$('viewMap').classList.add('active');$('viewResults').classList.remove('active');$('pageHeading').textContent='Incident explorer';if(map)setTimeout(()=>map.invalidateSize(),120)}
function openResults(){$('mapScreen').classList.add('hidden');$('resultsScreen').classList.remove('hidden');$('viewMap').classList.remove('active');$('viewResults').classList.add('active');$('viewResults').disabled=false;$('pageHeading').textContent='Incident analysis';renderSummary();showTab(activeTab)}

function csvParse(text){const out=[],row=[];let v='',quote=false;const t=text.replace(/^\uFEFF/,'');for(let i=0;i<t.length;i++){const c=t[i];if(c==='"'){if(quote&&t[i+1]==='"'){v+='"';i++}else quote=!quote}else if(!quote&&(c===','||c==='\n'||c==='\r')){row.push(v);v='';if(c!==','){if(c==='\r'&&t[i+1]==='\n')i++;if(row.some(x=>x!==''))out.push([...row]);row.length=0}}else v+=c}if(v!==''||row.length){row.push(v);out.push(row)}if(!out.length)return[];const headers=out.shift();return out.map(vals=>{const r={};headers.forEach((h,i)=>r[h.trim()]=vals[i]??'');return r})}
function normalRow(row,type){const field=(...names)=>fields(row,names);const isN=type==='nfdr',isW=type==='weather';const station=String(field('StationName','stationName')||'').trim();const stationId=String(field('StationId','stationId','station_id')||'').trim().replace(/\.0$/,'');const date=isoDate(field(isW?'Date':'ObservationTime','observationTime'));if(!date||!(station||stationId))return null;const rawType=String(field(isW?'ObservationType':'NFDRType','nfdrType')||'O').toUpperCase();let vals={};if(isN)vals={ERC:num(field('ERC','energyReleaseComponent')),BI:num(field('BI','burningIndex')),IC:num(field('IC','ignitionComponent')),SC:num(field('SC','spreadComponent')),FM1:num(field('1HrFM','oneHR_TL_FuelMoisture')),FM10:num(field('10HrFM','tenHR_TL_FuelMoisture')),FM100:num(field('100HrFM','hundredHR_TL_FuelMoisture')),FM1000:num(field('1000HrFM','thousandHR_TL_FuelMoisture')),KBDI:num(field('KBDI','kbdi')),GSI:num(field('GSI','gsi')),WoodyFM:num(field('WoodyFM','woodyLFI_fuelMoisture')),HerbFM:num(field('HerbFM','herbaceousLFI_fuelMoisture'))};
  else if(isW)vals={Tmin:num(field('TemperatureMin(F)')),Tmax:num(field('TemperatureMax(F)')),RHmin:num(field('RelativeHumidityMin(%)')),RHmax:num(field('RelativeHumidityMax(%)')),Precip:num(field('Precipitation24hr(in)')),WindMax:num(field('WindSpeedMax(mph)')),GustMax:num(field('GustSpeedMax(mph)')),Solar:num(field('MaxSolarRadiation(W/m2)')),VPD:num(field('MeanVPD(kPa)','MeanVPD')),HDWI:num(field('MeanHDWI','HDWI'))};
  else vals={ERC:num(field('energyReleaseComponent','ERC')),BI:num(field('burningIndex','BI'))};
  return{station:normal(station),stationId:normal(stationId),originalStation:station||stationId,date,time:String(field('observationTime','ObservationTime')||''),type:rawType,values:vals}
}
function pickPreferred(prev,cur){if(!prev)return cur;const score=r=>(r.type==='O'?3:r.type==='F'?2:1);return score(cur)>score(prev)?cur:prev}
function aggregate(rawRows,kind,selected){const byDate=new Map(),aliases=new Map();for(const s of selected){aliases.set(normal(s.name),s.id);aliases.set(normal(s.id),s.id)}let valid=0;const seenNames=new Set();for(const r of rawRows){const x=normalRow(r,kind);if(!x)continue;seenNames.add(x.originalStation);const match=aliases.get(x.stationId)||aliases.get(x.station);if(!match)continue;valid++;if(!byDate.has(x.date))byDate.set(x.date,new Map());const day=byDate.get(x.date);day.set(match,pickPreferred(day.get(match),x))}const out=new Map();const fieldsToUse=kind==='nfdr'?NFDR_FIELDS:kind==='weather'?WEATHER_FIELDS:['ERC','BI'];for(const [date,stations] of byDate){if(stations.size!==selected.length)continue;const rows=Array.from(stations.values());const r={date,type:rows.every(row=>row.type==='F')?'F':rows.some(row=>row.type==='F')?'Mixed':'O',stations:rows.length};let provided=0;for(const f of fieldsToUse){const vals=rows.map(x=>x.values[f]).filter(Number.isFinite);r[f]=vals.length===selected.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;if(r[f]!==null)provided++}if(provided)out.set(date,r)}return{rows:out,valid,availableNames:Array.from(seenNames).slice(0,20)}}
function joinDaily(nfdr,weather){const days=new Map();for(const [d,r] of nfdr.rows)days.set(d,{...r});for(const [d,r] of weather.rows){const old=days.get(d);if(old)days.set(d,{...old,...Object.fromEntries(WEATHER_FIELDS.map(k=>[k,r[k]])),weatherType:r.type});else days.set(d,{...r})}return Array.from(days.values()).sort((a,b)=>a.date.localeCompare(b.date))}
async function fetchCsv(kind,ids,fuel,date){const url=`/api/data?kind=${encodeURIComponent(kind)}&stations=${encodeURIComponent(ids.join(','))}&fuel=${encodeURIComponent(fuel)}&date=${encodeURIComponent(date)}`;const res=await fetch(url);if(!res.ok){let error='FEMS CSV download failed ('+res.status+')';try{const obj=await res.json();error=obj.error||error}catch{}if(error.includes('Unknown station identifier'))error='OLD APP DETECTED: A previous Explorer server is handling RUN. Close its Start.bat window, then open http://127.0.0.1:8766/ from FEE 6.0.';throw Error(error)}const txt=await res.text();if(txt.trim().startsWith('<'))throw Error('FEMS returned an HTML page instead of CSV');return csvParse(txt)}
async function run(){if(!Number.isFinite(activeIncident.lat)||!Number.isFinite(activeIncident.lon)){notify('Click the map to choose an incident location first.',true);return}if(!activeIncident.selected.length){notify('Select at least one nearby RAWS station.',true);return}if(activeIncident.date>maxForecastDate){notify('Date must be within the next seven days.',true);return}if(activeIncident.date<'2006-01-01'){notify('Choose 2006 or later so a historical reference period is available.',true);return}
  const selected=activeIncident.selected.map(id=>stationCatalog.find(s=>s.id===id)).filter(Boolean);
  setLoading(true,'Retrieving FEMS data','Historical downloads can take several minutes. FEMS requests run directly without an API key.');
  try{const [healthResponse,stationResponse]=await Promise.all([fetch('/api/health',{cache:'no-store'}),fetch('/api/selftest',{cache:'no-store'})]);const [health,stationCheck]=await Promise.all([healthResponse.json(),stationResponse.json()]);if(health.version!=='FEE 6.0'||stationCheck.version!=='FEE 6.0'||stationCheck.accepted!==true)throw Error('Connected to an outdated or unverified Explorer server. Close all previous Start.bat windows and reopen FEE 6.0 at http://127.0.0.1:8766/.');
    await new Promise(resolve=>setTimeout(resolve,100));const ids=selected.map(s=>s.id);
    const nfdr=await fetchCsv('nfdr',ids,activeIncident.fuel,activeIncident.date);
    setLoading(true,'Processing historical fire danger',`${nfdr.length.toLocaleString()} NFDRS rows received. Retrieving weather summaries…`);
    const wx=await fetchCsv('weather',ids,activeIncident.fuel,activeIncident.date);
    setLoading(true,'Building climatology',`${wx.length.toLocaleString()} weather rows received. Aggregating stations and computing percentiles…`);
    let hourly=[],hourlyWarning='';
    const doHourly=daysBetween(today,activeIncident.date)>=-5;
    if(doHourly){try{hourly=await fetchCsv('hourly',ids,activeIncident.fuel,activeIncident.date)}catch(e){hourlyWarning=e.message;console.warn('Hourly data unavailable:',e)}}
    const nAgg=aggregate(nfdr,'nfdr',selected),wAgg=aggregate(wx,'weather',selected),hAgg=aggregate(hourly,'hourly',selected);
    const daily=joinDaily(nAgg,wAgg);
    if(nAgg.valid===0)throw Error(`No FEMS station IDs or names matched the selected RAWS. FEMS returned ${nAgg.availableNames.slice(0,6).join(', ')}. Selected: ${selected.map(s=>s.name).join(', ')}`);
    if(!daily.some(d=>Number.isFinite(d.ERC)))throw Error('FEMS supplied no complete ERC days across these stations. Select fewer stations or choose stations with overlapping records.');
    results={daily,raw:{nfdr:nfdr.length,weather:wx.length,hourly:hourly.length},hourly:Array.from(hAgg.rows.values()).sort((a,b)=>a.date.localeCompare(b.date)),hourlyRaw:hourly,selected,analysisDate:activeIncident.date,fuel:activeIncident.fuel,warnings:[hourlyWarning].filter(Boolean),generated:new Date().toISOString()};
    processResults(results);activeTab='overview';openResults();notify('Analysis built from the FEMS CSV files.');
  }catch(e){console.error(e);notify('Unable to complete analysis: '+e.message,true)}finally{setLoading(false)}}
function processResults(r){const refYear=Number(r.analysisDate.slice(0,4));r.climoStart=r.referenceStart??2005;r.climoEnd=r.referenceEnd??refYear-1;const base=r.daily.filter(x=>{const y=+x.date.slice(0,4);return y>=r.climoStart&&y<=r.climoEnd&&x.date<=r.analysisDate&&x.date<=today&&x.type==='O'});r.climo=base;const metrics=[...NFDR_FIELDS,...WEATHER_FIELDS];r.distributions={};for(const f of metrics)r.distributions[f]=base.filter(x=>!WEATHER_FIELDS.includes(f)||!['F','Mixed'].includes(x.weatherType)).map(x=>x[f]).filter(Number.isFinite);
  r.current=r.daily.find(x=>x.date===r.analysisDate)||null;
  r.dayValues={};for(const f of metrics){const byDay=new Map();for(const d of base){if(!Number.isFinite(d[f])||(WEATHER_FIELDS.includes(f)&&['F','Mixed'].includes(d.weatherType)))continue;const key=d.date.slice(5);if(!byDay.has(key))byDay.set(key,[]);byDay.get(key).push(d[f])}r.dayValues[f]=byDay}
  r.yearCount=new Set(base.filter(d=>Number.isFinite(d.ERC)).map(d=>d.date.slice(0,4))).size;
  r.currentPct=r.current&&Number.isFinite(r.current.ERC)?pctRank(r.distributions.ERC,r.current.ERC):null;
  r.currentBiPct=r.current&&Number.isFinite(r.current.BI)?pctRank(r.distributions.BI,r.current.BI):null;
  r.currentDayPct=r.current&&Number.isFinite(r.current.ERC)?pctRank(r.dayValues.ERC.get(r.analysisDate.slice(5))||[],r.current.ERC):null;
  r.shortPeriod=r.yearCount<15;
}
function renderSummary(){const r=results,a=activeIncident;$('reportTitle').textContent=a.name||'Untitled incident';$('reportContext').textContent=`${niceDate(r.analysisDate)}  ·  ${r.selected.length} RAWS station${r.selected.length===1?'':'s'}  ·  NFDRS model ${r.fuel}  ·  Live FEMS CSV`;
  $('dataNotice').className='notice-banner';$('dataNotice').textContent=`FEMS CSV data · ${show(r.raw.nfdr,0)} daily NFDRS rows and ${show(r.raw.weather,0)} weather rows · ${r.yearCount} historical ERC years available (${r.climoStart}–${r.climoEnd}). ${r.warnings.length?'Hourly: '+r.warnings[0]:''}`;
  const current=r.current;const cards=[['Current ERC',current?.ERC,'NFDRS index · '+niceDate(r.analysisDate)],['ERC percentile',r.currentPct,'Rank across selected historical reference values','%'],['Current BI',current?.BI,'NFDRS burning index'],['Historical years',r.yearCount,'Shared complete records']];
  $('metricsGrid').innerHTML=cards.map(([title,val,desc,suffix])=>`<div class="metric-card"><div class="metric-title">${safe(title)}</div><div class="metric-number">${show(val,title==='Historical years'?0:1)}${suffix&&Number.isFinite(val)?suffix:''}</div><div class="metric-desc">${safe(desc)}</div></div>`).join('');
}
function disposeCharts(){for(const c of charts)try{c.destroy()}catch{}charts=[]}
function chart(id,type,labels,datasets,opts={}){
  const node=$(id);if(!node)return;
  if(!window.Plotly){node.innerHTML='<p>Chart library could not load.</p>';return}
  const traces=datasets.map(d=>({type:'scatter',mode:'lines',name:d.label,x:labels,y:d.data,connectgaps:false,line:{color:d.borderColor||'#176c70',width:d.borderWidth||2,dash:d.borderDash?'dash':'solid',shape:d.stepped?'hv':'linear'},fill:d.fill?'tozeroy':'none',fillcolor:d.backgroundColor||'rgba(229,107,61,.12)',hovertemplate:'%{x}<br>%{y:.2f}<extra>%{fullData.name}</extra>'}));
  const yBounds=opts.scales?.y||{};
  const layout={paper_bgcolor:'rgba(0,0,0,0)',plot_bgcolor:'rgba(0,0,0,0)',font:{family:'DM Sans, Segoe UI, sans-serif',size:11,color:'#b2c5d3'},margin:{t:12,l:52,r:18,b:75},showlegend:true,legend:{orientation:'h',x:0,y:-.20,font:{size:10,color:'#a7b8c9'}},hovermode:'x unified',xaxis:{showgrid:false,zeroline:false,automargin:true,nticks:13,tickfont:{size:10}},yaxis:{showgrid:true,gridcolor:'#304355',zeroline:false,automargin:true,tickfont:{size:10},...(Number.isFinite(yBounds.min)&&Number.isFinite(yBounds.max)?{range:[yBounds.min,yBounds.max]}:{})}};
  (window.vg5ScreenPlot||Plotly.newPlot.bind(Plotly))(node,traces,layout,{responsive:true,displayModeBar:false,scrollZoom:false}).catch(e=>{node.textContent='Chart failed: '+e.message});
  charts.push({destroy:()=>{try{Plotly.purge(node)}catch{}}});
}
function commonSeries(key,days,anchor,windowBefore=45,windowAfter=7){const start=addDays(anchor,-windowBefore),end=addDays(anchor,windowAfter),mapd=new Map(days.map(d=>[d.date,d]));const labels=[],obs=[],forecast=[],p10=[],p50=[],p90=[],p97=[];for(let date=start;date<=end;date=addDays(date,1)){const d=mapd.get(date),n=d?.[key]??null,quant=(p)=>quantile(results.dayValues[key].get(date.slice(5))||[],p);labels.push(shortDate(date));obs.push(d?.type==='O'?n:null);forecast.push(d?.type==='F'||d?.type==='Mixed'?n:null);p10.push(quant(.1));p50.push(quant(.5));p90.push(quant(.9));p97.push(quant(.97))}return{labels,obs,forecast,p10,p50,p90,p97}}
function plotHistory(canvasId,key,before=45,after=7){const s=commonSeries(key,results.daily,results.analysisDate,before,after);chart(canvasId,'line',s.labels,[{label:'Observed',data:s.obs,borderColor:'#e56b3d',backgroundColor:'#e56b3d',tension:.15,borderWidth:2.6,pointRadius:0,spanGaps:false},{label:'Forecast',data:s.forecast,borderColor:'#ea9c61',borderDash:[5,4],tension:.15,borderWidth:2.4,pointRadius:0},{label:'Historical median (calendar day)',data:s.p50,borderColor:'#1d7470',borderWidth:1.8,pointRadius:0,tension:.2},{label:'Historical 90th (calendar day)',data:s.p90,borderColor:'#a5bbc1',borderDash:[5,3],borderWidth:1.5,pointRadius:0},{label:'Historical 97th (calendar day)',data:s.p97,borderColor:'#cad5d7',borderDash:[2,3],borderWidth:1.1,pointRadius:0}]);}
function tabFrame(title,subtitle,inside){return `<div class="content-card"><h2>${title}</h2><p>${subtitle}</p>${inside}</div>`}
function showTab(tab){if(!results)return;activeTab=tab;disposeCharts();$('tabNav').querySelectorAll('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));if(tab==='overview')tabOverview();else if(tab==='climatology')tabClimatology();else if(tab==='weather')tabWeather();else if(tab==='products')tabProducts();else if(tab==='hourly')tabHourly();else if(tab==='term')tabTerm();else if(tab==='growth')tabGrowth();else tabExport()}
function tabOverview(){const r=results,current=r.current;const metric=Number.isFinite(current?.ERC)?`ERC ${show(current.ERC,1)} corresponds to approximately the ${show(r.currentPct,0)}th percentile of the entire historical calendar-year ERC distribution.`:`No complete ERC observation/forecast was found on ${niceDate(r.analysisDate)} for all selected stations.`;
  $('tabContent').innerHTML=`<div class="content-columns"><div>${tabFrame('ERC in historical context','Current observations and available forecasts against historical calendar-day percentile lines.',`<div class="chart-wrap tall"><div id="overviewERC"></div></div>`)}</div><div>${tabFrame('At a glance','Interpretation of the selected date and the shared station group.',`<div class="hint-box"><strong>Energy Release Component</strong><br>${metric}</div><h3>Weather summary</h3><div class="table-scroll"><table class="data-table"><tbody>${[['Max temperature',current?.Tmax,'°F'],['Minimum relative humidity',current?.RHmin,'%'],['Maximum wind',current?.WindMax,'mph'],['Daily precipitation',current?.Precip,'in'],['10-hour fuel moisture',current?.FM10,'%'],['Burning Index',current?.BI,'']].map(([n,v,u])=>`<tr><td>${n}</td><td>${show(v,2)} ${u}</td></tr>`).join('')}</tbody></table></div><div class="hint-box">Values are equal-weight station averages on days with complete station coverage. A missing value is reported rather than substituted or invented.</div>`)}</div></div>`;plotHistory('overviewERC','ERC')}
function tabClimatology(){const r=results;const options=NFDR_FIELDS.map(k=>`<option value="${k}">${LABELS[k]}</option>`).join('');$('tabContent').innerHTML=tabFrame('Historical climatology','Compare the selected year against calendar-day distributions and full-year historical percentiles.',`<div class="field-row"><label for="climoMetric">VARIABLE</label><select id="climoMetric">${options}</select><span class="inline-pill">${r.climoStart}–${r.climoEnd} baseline · ${r.yearCount} years</span></div><div class="chart-wrap tall"><div id="climoChart"></div></div><h3>Full-calendar-year distribution</h3><div id="climoStats"></div><div class="hint-box">The reference workbook distinguishes between full-calendar-year NFDRS percentiles and daily seasonal climatology. This pilot shows both, calculated separately. Historical missing days and incomplete station groups are excluded.</div>`);const render=()=>{disposeCharts();const k=$('climoMetric').value;plotHistory('climoChart',k,90,35);const distribution=r.distributions[k];$('climoStats').innerHTML=`<div class="table-scroll"><table class="data-table"><thead><tr><th>Variable</th><th>Min</th><th>10th</th><th>Median</th><th>90th</th><th>97th</th><th>Max</th><th>N days</th></tr></thead><tbody><tr><td>${LABELS[k]}</td>${[quantile(distribution,0),quantile(distribution,.1),quantile(distribution,.5),quantile(distribution,.9),quantile(distribution,.97),quantile(distribution,1)].map(v=>`<td>${show(v,1)}</td>`).join('')}<td>${show(distribution.length,0)}</td></tr></tbody></table></div>`};$('climoMetric').addEventListener('change',render);render()}
function tabWeather(){const opts=WEATHER_FIELDS.concat(['FM1','FM10','FM100','FM1000','KBDI','GSI','WoodyFM','HerbFM','IC','SC']).map(k=>`<option value="${k}">${LABELS[k]}</option>`).join('');$('tabContent').innerHTML=tabFrame('Weather and fuel moisture','Explore observed and available forecast weather with historical seasonal baselines.',`<div class="field-row"><label for="weatherMetric">VARIABLE</label><select id="weatherMetric">${opts}</select><span id="weatherUnit" class="inline-pill">°F</span></div><div class="chart-wrap tall"><div id="weatherChart"></div></div><div class="hint-box">Daily station mean of the listed FEMS variable. See source CSV for original station-specific values. Forecasted maxima and minima near day 7 can be incomplete, as noted by the reference guide.</div>`);$('weatherMetric').value='Tmax';function update(){disposeCharts();const k=$('weatherMetric').value;$('weatherUnit').textContent=UNIT[k]||'Index';plotHistory('weatherChart',k)}$('weatherMetric').addEventListener('change',update);update()}
/* HDWI HOTFIX: Grid-point products do not exist at arbitrary incident coordinates.
 * The official USDA selector is the authoritative source for plot URLs. We may
 * try the old filenames after snapping to the 0.5-degree grid, but MUST NOT
 * label them official/working unless the image actually loads. A true link
 * copied from USDA's "Go" action can always be supplied and stored locally.
 */
const HDWI_SITE='https://hdwindex.fs2c.usda.gov/index.html';
const HDWI_ROOT='https://hdwindex.fs2c.usda.gov/';
function hdwiGridPoint(){
  const lat=Number.isFinite(activeIncident?.lat)?activeIncident.lat:37;
  const lon=Number.isFinite(activeIncident?.lon)?activeIncident.lon:-108.5;
  return {lat:(Math.round(lat*2)/2).toFixed(1),lon:(Math.round(lon*2)/2).toFixed(1)};
}
function hdwiProductDefinitions(){
  const {lat,lon}=hdwiGridPoint();
  return [
    {key:'hdwi-climo',title:'HDWI climatology',detail:'30-year CFSR climatology',guess:`${HDWI_ROOT}CLIMO/CLIMO_${lat}_${lon}.png`},
    {key:'hdwi-archive',title:'HDWI 30-day archive',detail:'GEFS daily maximum HDWI archive',guess:`${HDWI_ROOT}HDW_ARCHplots/HDW_ARCH_${lat}_${lon}.png`},
    {key:'hdwi-gefs',title:'HDWI analysis & forecast',detail:'GEFS recent analysis and ensemble forecast',guess:`${HDWI_ROOT}HDW_GEFSplots/HDW_GEFS_${lat}_${lon}.png`}
  ];
}
function hdwiStorageKey(product){
  const {lat,lon}=hdwiGridPoint();
  return `firewx-vgov321-hdwi:${product}:${lat}:${lon}`;
}
function hdwiValidatedImageURL(raw){
  try{
    const parsed=new URL(String(raw||'').trim());
    if(parsed.protocol!=='https:'||parsed.hostname!=='hdwindex.fs2c.usda.gov'||!(/\.(png|gif|jpe?g|webp)$/i).test(parsed.pathname))return null;
    return parsed.href;
  }catch{return null}
}
function hdwiGetSaved(product){
  try{return hdwiValidatedImageURL(window.localStorage.getItem(hdwiStorageKey(product)))}catch{return null}
}
function hdwiSave(product,url){
  try{window.localStorage.setItem(hdwiStorageKey(product),url);return true}catch{return false}
}
function hdwiClear(product){
  try{window.localStorage.removeItem(hdwiStorageKey(product))}catch{}
}
function hdwiCardsHTML(selected=null){
  const {lat,lon}=hdwiGridPoint();
  return `<section class="hdwi-section" aria-label="USDA HDWI plots">
    <div class="hdwi-header"><div><h3>USDA Hot-Dry-Windy Index</h3>
    <p>The nearest 0.5° grid point to the incident is <strong>${safe(lat)}°, ${safe(lon)}°</strong>. The USDA image selector controls the official image names.</p></div>
    <a class="action-button hdwi-open" target="_blank" rel="noopener noreferrer" href="${HDWI_SITE}">Open official HDWI plots</a></div>
    <div class="product-grid">${hdwiProductDefinitions().filter(p=>!selected||selected.has(p.key)).map(p=>`<article class="product-card hdwi-card" data-hdwi-key="${safe(p.key)}">
      <div class="product-head"><div><h3>${safe(p.title)}</h3><p>${safe(p.detail)} near ${safe(lat)}°, ${safe(lon)}°</p></div>
      <span class="product-status loading" id="status-${safe(p.key)}">Checking live image…</span></div>
      <a class="hdwi-image-anchor hidden" data-hdwi-link="${safe(p.key)}" href="${HDWI_SITE}" target="_blank" rel="noopener noreferrer" title="View current USDA image">
        <img class="product-image hdwi-image" id="hdwi-image-${safe(p.key)}" alt="${safe(p.title)} from USDA" /></a>
      <div class="hdwi-placeholder" id="hdwi-placeholder-${safe(p.key)}">The app has not confirmed a working direct image address for this plot. Use the <a href="${HDWI_SITE}" target="_blank" rel="noopener noreferrer">USDA HDWI selector</a> to open the current image.</div>
      <div class="hdwi-paste"><label for="hdwi-url-${safe(p.key)}">Official image URL (optional)</label>
      <div class="hdwi-paste-row"><input id="hdwi-url-${safe(p.key)}" data-hdwi-input="${safe(p.key)}" type="url" placeholder="Paste the image URL from USDA's Go button" autocomplete="off" spellcheck="false" />
      <button class="action-button" type="button" data-hdwi-apply="${safe(p.key)}">Display</button>
      <button class="action-button outline" type="button" data-hdwi-reset="${safe(p.key)}">Clear</button></div>
      <div class="small-note">Once a valid image loads, its link is saved for this grid point on this browser. If USDA changes the file path, select and paste the new image URL.</div></div>
    </article>`).join('')}</div>
    <details class="hdwi-site"><summary>Use the official USDA HDWI selector inside this tab</summary>
      <p>Choose the product and the nearest half-degree latitude/longitude above, then click <strong>Go!</strong>. If the site blocks embedded viewing, use the Open official HDWI plots button.</p>
      <iframe title="Official USDA HDWI interactive plot selector" loading="lazy" referrerpolicy="no-referrer" src="${HDWI_SITE}"></iframe>
    </details>
  </section>`;
}
/* Suppress missing-image placeholders and do not link users to non-existent
 * S3 object keys. Only expose an image after its onload event succeeds. */
function hdwiLoadImage(key,url,{remember=false,refresh=false}={}){
  const validated=hdwiValidatedImageURL(url);
  if(!validated)return Promise.resolve(false);
  const image=$('hdwi-image-'+key),link=document.querySelector(`[data-hdwi-link="${key}"]`);
  const placeholder=$('hdwi-placeholder-'+key),status=$('status-'+key);
  if(!image||!link||!status)return Promise.resolve(false);
  return new Promise(resolve=>{
    const probe=new Image();
    let finished=false;
    const finish=ok=>{
      if(finished)return;finished=true;
      probe.onload=probe.onerror=null;
      if(ok){
        image.src=validated+(refresh?(validated.includes('?')?'&':'?')+'refresh='+Date.now():'');
        link.href=validated;link.classList.remove('hidden');placeholder.classList.add('hidden');
        status.textContent='Live USDA image';status.className='product-status live';
        if(remember)hdwiSave(key,validated);
      }
      resolve(ok);
    };
    probe.onload=()=>finish(true);
    probe.onerror=()=>finish(false);
    probe.src=validated+(refresh?(validated.includes('?')?'&':'?')+'refresh='+Date.now():'');
  });
}
let hdwiLoadEpoch=0;
async function hdwiActivate(refresh=false){
  const epoch=++hdwiLoadEpoch;
  for(const p of hdwiProductDefinitions()){
    const status=$('status-'+p.key),link=document.querySelector(`[data-hdwi-link="${p.key}"]`);
    const input=$('hdwi-url-'+p.key),placeholder=$('hdwi-placeholder-'+p.key);
    if(!status||!input||!link||!placeholder)continue;
    const stored=hdwiGetSaved(p.key);input.value=stored||'';
    status.textContent='Checking live image…';status.className='product-status loading';
    link.classList.add('hidden');placeholder.classList.remove('hidden');
    // Do not synthesize alternative filenames after a failed fetch. Without
    // a verified URL the authoritative USDA selector is the supported path.
    const ok=await hdwiLoadImage(p.key,stored||p.guess,{refresh});
    if(epoch!==hdwiLoadEpoch)return;
    if(!ok){status.textContent=stored?'Saved link no longer works':'Select on USDA site';status.className='product-status unavailable'}
  }
}
function hdwiBindControls(){
  $('tabContent').querySelectorAll('[data-hdwi-apply]').forEach(button=>button.addEventListener('click',async()=>{
    const key=button.dataset.hdwiApply,input=$('hdwi-url-'+key),url=hdwiValidatedImageURL(input.value);
    if(!url){notify('Paste a direct USDA HDWI image URL ending in .png, .gif, .jpg or .webp.',true);return}
    const status=$('status-'+key);status.textContent='Checking image…';status.className='product-status loading';
    const ok=await hdwiLoadImage(key,url,{remember:true,refresh:true});
    if(!ok){status.textContent='Image URL did not load';status.className='product-status unavailable';notify('USDA did not return a valid image. Open it on the official site and copy the image address.',true)}
  }));
  $('tabContent').querySelectorAll('[data-hdwi-reset]').forEach(button=>button.addEventListener('click',()=>{
    hdwiClear(button.dataset.hdwiReset);const key=button.dataset.hdwiReset;const input=$('hdwi-url-'+key);if(input)input.value='';
    hdwiActivate(true);
  }));
}
function productState(){const first=results?.selected?.[0]||nearbyStations?.[0];return /^[A-Z]{2}$/.test(String(first?.state||'').toUpperCase())?String(first.state).toUpperCase():''}
function productDefinitions(){const state=productState();return[
  {key:'cpc-610-temp',title:'6–10 day temperature outlook',detail:'Probability outlook for the contiguous U.S.',live:'https://www.cpc.ncep.noaa.gov/products/predictions/610day/610temp.new.gif',source:'NOAA Climate Prediction Center'},
  {key:'cpc-610-precip',title:'6–10 day precipitation outlook',detail:'Probability outlook for the contiguous U.S.',live:'https://www.cpc.ncep.noaa.gov/products/predictions/610day/610prcp.new.gif',source:'NOAA Climate Prediction Center'},
  {key:'cpc-814-temp',title:'8–14 day temperature outlook',detail:'Probability outlook for the contiguous U.S.',live:'https://www.cpc.ncep.noaa.gov/products/predictions/814day/814temp.new.gif',source:'NOAA Climate Prediction Center'},
  {key:'cpc-814-precip',title:'8–14 day precipitation outlook',detail:'Probability outlook for the contiguous U.S.',live:'https://www.cpc.ncep.noaa.gov/products/predictions/814day/814prcp.new.gif',source:'NOAA Climate Prediction Center'},
  {key:'wpc-qpf',title:'Days 1–7 quantitative precipitation',detail:'168-hour accumulated QPF',live:'https://www.wpc.ncep.noaa.gov/qpf/p168i.gif',source:'NOAA Weather Prediction Center'},
  {key:'drought',title:state?`${state} drought monitor`:'U.S. drought monitor',detail:'Current weekly drought classification',live:`https://droughtmonitor.unl.edu/Data/png/current/current_${state||'conus'}_text.png`,source:'U.S. Drought Monitor'},
  {key:'spc-fire',title:'Day 1 fire weather outlook',detail:'Current categorical fire-weather outlook',live:'https://www.spc.noaa.gov/products/fire_wx/day1fireotlk_print.png',source:'NOAA Storm Prediction Center'}
]}
function activateProductImages(refresh=false){
  $('tabContent').querySelectorAll('.product-image[data-live]').forEach(img=>{
    const status=$('status-'+img.dataset.key);
    status.textContent='Loading official product…';status.className='product-status loading';
    img.onerror=()=>{status.textContent='Image unavailable · open source';status.className='product-status unavailable';img.onerror=null;img.removeAttribute('src')};
    img.onload=()=>{status.textContent='Live official product';status.className='product-status live'};
    const separator=img.dataset.live.includes('?')?'&':'?';
    img.src=img.dataset.live+(refresh?separator+'refresh='+Date.now():'');
  });
  void hdwiActivate(refresh);
}
function tabProducts(selected=null){const products=productDefinitions().filter(p=>!selected||selected.has(p.key));$('tabContent').innerHTML=tabFrame('Weather outlook graphics','Live official weather products, including HDWI access at the nearest half-degree grid point.',`<div class="hint-box"><strong>HDWI FIX 2 ACTIVE:</strong> USDA HDWI plots use the closest 0.5° grid coordinate. If an image is not served, use the official plot selector below. This version uses a separate local server on port 8766.</div><div class="product-toolbar"><div class="hint-box"><strong>Live versus historical:</strong> these website graphics are current products and are not reconstructed for a past analysis date. Missing direct HDWI images use the USDA official interactive selector instead of dead 404 links.</div><button class="action-button" id="refreshProducts" type="button">Retry live graphics</button></div>${!selected||hdwiProductDefinitions().some(p=>selected.has(p.key))?hdwiCardsHTML(selected):''}<div class="product-grid">${products.map(p=>`<article class="product-card"><div class="product-head"><div><h3>${safe(p.title)}</h3><p>${safe(p.detail)}</p></div><span id="status-${safe(p.key)}" class="product-status loading">Loading official product…</span></div><a href="${safe(p.live)}" target="_blank" rel="noopener noreferrer" title="Open current source image"><img class="product-image" data-key="${safe(p.key)}" data-live="${safe(p.live)}" alt="${safe(p.title)}" /></a><div class="product-source">${safe(p.source)} · <a href="${safe(p.live)}" target="_blank" rel="noopener noreferrer">open current image ↗</a></div></article>`).join('')}</div>`);$('refreshProducts').addEventListener('click',()=>activateProductImages(true));hdwiBindControls();activateProductImages(false)}
function computeHourly(){const r=results,aliases=new Map(),group=new Map();for(const s of r.selected){aliases.set(normal(s.name),s.id);aliases.set(normal(s.id),s.id)}for(const raw of r.hourlyRaw){const row=normalRow(raw,'hourly');if(!row)continue;const match=aliases.get(row.stationId)||aliases.get(row.station);if(!match)continue;const t=row.time.slice(0,16);if(!t)continue;if(!group.has(t))group.set(t,new Map());group.get(t).set(match,pickPreferred(group.get(t).get(match),row))}const out=[];for(const [timestamp,rows] of group){if(rows.size!==r.selected.length)continue;const avg=k=>{const n=Array.from(rows.values()).map(v=>v.values[k]);return n.every(Number.isFinite)?n.reduce((a,b)=>a+b,0)/n.length:null};const erc=avg('ERC'),bi=avg('BI');out.push({timestamp,erc,bi,ercPct:pctRank(r.distributions.ERC,erc),biPct:pctRank(r.distributions.BI,bi),forecast:Array.from(rows.values()).some(x=>x.type==='F')})}return out.sort((a,b)=>a.timestamp.localeCompare(b.timestamp))}
function tabHourly(){const hr=computeHourly();if(!hr.length){$('tabContent').innerHTML=tabFrame('Hourly ERC and BI',`No complete hourly observations were available for the selected ${results.selected.length}-station group.`, `<div class="hint-box">Current FEMS hourly downloads use a five-day lookback and seven-day forecast window. Historical forecasts cannot be recreated from the present-day endpoint.${results.warnings.length?' '+safe(results.warnings[0]):''}</div>`);return}
  $('tabContent').innerHTML=tabFrame('Hourly fire danger context','Past five days and next seven days where available, using annual ERC and BI percentiles.',`<div class="chart-wrap tall"><div id="hourlyChart"></div></div><div class="hint-box">The spreadsheet’s Severe Fire Danger Index (SFDI) uses a percentile crosswalk. V1 deliberately does not invent that crosswalk. The two percentile lines below are real computations, but should not be interpreted as certified SFDI categories.</div><div class="table-scroll" style="margin-top:20px"><table class="data-table"><thead><tr><th>UTC timestamp</th><th>Observation / forecast</th><th>ERC</th><th>ERC percentile</th><th>BI</th><th>BI percentile</th></tr></thead><tbody>${hr.slice(-100).reverse().map(h=>`<tr><td>${safe(h.timestamp)}</td><td>${h.forecast?'Forecast':'Observation'}</td><td>${show(h.erc)}</td><td>${show(h.ercPct,0)}%</td><td>${show(h.bi)}</td><td>${show(h.biPct,0)}%</td></tr>`).join('')}</tbody></table></div>`);
  const thin=hr.filter((_,i)=>i%Math.max(1,Math.floor(hr.length/180))===0);chart('hourlyChart','line',thin.map(h=>h.timestamp.slice(5,16)),[{label:'Hourly ERC percentile',data:thin.map(h=>h.ercPct),borderColor:'#e56b3d',pointRadius:0,tension:.1,borderWidth:2},{label:'Hourly BI percentile',data:thin.map(h=>h.biPct),borderColor:'#176c70',pointRadius:0,tension:.1,borderWidth:2}],{scales:{y:{min:0,max:100,ticks:{color:'#8da0a4'},grid:{color:'#eaf0ef'}},x:{ticks:{color:'#8da0a4',maxTicksLimit:14},grid:{display:false}}}})}
function termination(threshold){const r=results,limit=quantile(r.distributions.ERC,threshold/100);const years=new Map();for(const day of r.climo){if(!Number.isFinite(day.ERC))continue;const year=day.date.slice(0,4);if(!years.has(year))years.set(year,[]);years.get(year).push(day)}const rec=[];for(const [year,rows] of Array.from(years.entries()).sort()){const exceed=rows.filter(x=>x.ERC>=limit).map(x=>x.date).sort();let term=null;if(exceed.length){const last=exceed[exceed.length-1];if(last.slice(5)!=='12-31')term=addDays(last,1)}rec.push({year,term,last:exceed.at(-1)||null})}return{limit,rec}}
function tabTerm(){$('tabContent').innerHTML=tabFrame('Seasonal ERC termination','Historical dates after which ERC no longer exceeds a chosen full-calendar-year threshold within that year.',`<div class="field-row"><label for="termThreshold">ERC PERCENTILE THRESHOLD</label><select id="termThreshold">${[50,60,70,80,90,97,99].map(x=>`<option value="${x}" ${x===90?'selected':''}>${x}th percentile</option>`).join('')}</select><span id="termSummary" class="inline-pill"></span></div><div class="chart-wrap"><div id="termChart"></div></div><h3>Historical termination by year</h3><div id="termTable"></div><div class="hint-box">Reference terminology: the termination date is the first date after the last annual threshold exceedance, not a fire containment forecast. Calendar-year boundaries make this unreliable for some year-spanning or bimodal fire seasons.</div>`);const redraw=()=>{disposeCharts();const t=+ $('termThreshold').value,{limit,rec}=termination(t);const valid=rec.filter(x=>x.term),sorted=valid.map(x=>x.term.slice(5)).sort();$('termSummary').textContent=`ERC ${t}th threshold ≈ ${show(limit,1)} · ${valid.length}/${rec.length} years with a derived term`;
  $('termTable').innerHTML=`<div class="table-scroll"><table class="data-table"><thead><tr><th>Year</th><th>Last day ERC exceeded threshold</th><th>Derived termination date</th></tr></thead><tbody>${rec.map(x=>`<tr><td>${x.year}</td><td>${x.last?x.last.slice(5):'Never exceeded'}</td><td>${x.term?x.term.slice(5):'Not observed / boundary'}</td></tr>`).join('')}</tbody></table></div>`;
  const labels=[],prob=[];for(let i=0;i<365;i+=4){const d=addDays('2025-01-01',i).slice(5);labels.push(d);prob.push(rec.length?100*sorted.filter(x=>x<=d).length/rec.length:0)}chart('termChart','line',labels,[{label:'Observed historical cumulative termination (%)',data:prob,borderColor:'#e56b3d',backgroundColor:'#ffebdd',fill:true,borderWidth:2.5,pointRadius:0,stepped:true}],{scales:{y:{min:0,max:100,ticks:{color:'#8da0a4'},grid:{color:'#eaf0ef'}},x:{ticks:{maxTicksLimit:12,color:'#8da0a4'},grid:{display:false}}}})}; $('termThreshold').addEventListener('change',redraw);redraw()}
function tabGrowth(){const a=activeIncident;const rows=(a.acres||[]).slice().sort((x,y)=>x.date.localeCompare(y.date));const addEmpty=rows.length?addDays(rows[rows.length-1].date,1):a.date;const pairs=rows.map((row,i)=>({date:row.date,acres:num(row.acres),growth:i>0&&Number.isFinite(num(rows[i-1].acres))&&Number.isFinite(num(row.acres))?Math.max(0,num(row.acres)-num(rows[i-1].acres)):null}));const m=new Map(results.daily.map(d=>[d.date,d]));const candidates=Object.keys(LABELS).map(key=>{const x=[],y=[];for(const d of pairs){const value=m.get(d.date)?.[key];if(Number.isFinite(d.growth)&&Number.isFinite(value)&&d.date<=today){x.push(value);y.push(d.growth)}}return{key,n:x.length,r:pearson(x,y)}}).filter(x=>Number.isFinite(x.r)).sort((a,b)=>Math.abs(b.r)-Math.abs(a.r)).slice(0,8);
  $('tabContent').innerHTML=tabFrame('Incident fire growth','Enter total incident acreage by day, for this incident. This table is saved automatically on your computer.',`<div class="field-row"><button class="action-button" type="button" id="addAcres">+ Add daily acreage</button><span class="small-note">Daily growth is calculated as the change in total acreage, not entered directly.</span></div><div class="table-scroll"><table class="data-table"><thead><tr><th>Date</th><th>Total incident size (acres)</th><th>Calculated growth (acres/day)</th><th></th></tr></thead><tbody>${pairs.length?pairs.map((r,i)=>`<tr><td><input class="acreage-date" type="date" value="${safe(r.date)}" data-acre-date="${i}" /></td><td><input class="acreage-input" type="number" min="0" step="any" value="${r.acres??''}" data-acre-value="${i}" /></td><td>${show(r.growth,1)}</td><td><button class="link-btn" data-acre-remove="${i}" type="button">Remove</button></td></tr>`).join(''):'<tr><td colspan="4">No acreage entered. Click “Add daily acreage” to begin.</td></tr>'}</tbody></table></div><h3>Exploratory correlations with daily growth</h3>${candidates.length?`<div class="table-scroll"><table class="data-table"><thead><tr><th>Rank</th><th>FEMS variable</th><th>Pearson r</th><th>Paired days</th></tr></thead><tbody>${candidates.map((c,i)=>`<tr><td>${i+1}</td><td>${safe(LABELS[c.key])}</td><td>${show(c.r,3)}</td><td>${c.n}</td></tr>`).join('')}</tbody></table></div>`:'<div class="hint-box">Enter at least five dated total-acreage values corresponding to FEMS observations to explore fire growth correlations. Days without complete station data are excluded.</div>'}<div class="hint-box">These are descriptive contemporaneous correlations, not evidence of causality or a calibrated growth model. V1 does not yet reproduce the reference workbook’s watchout-factor thresholds exactly. Negative acreage increments are flagged by the interface as zero growth for descriptive plots; verify your daily totals.</div>`);
  $('addAcres').addEventListener('click',()=>{const d=addEmpty;activeIncident.acres.push({date:d,acres:''});saveSoon();tabGrowth()});$('tabContent').querySelectorAll('[data-acre-date]').forEach(inp=>inp.addEventListener('change',e=>{const i=+e.target.dataset.acreDate;activeIncident.acres.sort((x,y)=>x.date.localeCompare(y.date));if(activeIncident.acres[i])activeIncident.acres[i].date=e.target.value;saveSoon();tabGrowth()}));$('tabContent').querySelectorAll('[data-acre-value]').forEach(inp=>inp.addEventListener('change',e=>{const i=+e.target.dataset.acreValue;activeIncident.acres.sort((x,y)=>x.date.localeCompare(y.date));if(activeIncident.acres[i])activeIncident.acres[i].acres=e.target.value;saveSoon();tabGrowth()}));$('tabContent').querySelectorAll('[data-acre-remove]').forEach(inp=>inp.addEventListener('click',e=>{activeIncident.acres.sort((x,y)=>x.date.localeCompare(y.date));activeIncident.acres.splice(+e.target.dataset.acreRemove,1);saveSoon();tabGrowth()}))}
function csvEscape(v){const s=String(v??'');return /[,"\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s}
function downloadText(fileName,txt,mime){const b=new Blob([txt],{type:mime}),url=URL.createObjectURL(b),a=document.createElement('a');a.href=url;a.download=fileName;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
function tabExport(){const r=results;$('tabContent').innerHTML=tabFrame('Data provenance and exports','Download the raw consolidated daily series, filtered historical reference, FRISK-style matrix, or print the report. The raw series retains excluded historical years for provenance and incident growth. FRISK includes historical years and the analysis year, observed values through the selected date only. Missing and forecast days remain blank.',`<div class="field-row"><button class="action-button" id="exportDaily">Download raw daily CSV</button><button class="action-button outline" id="exportReference">Download reference CSV</button><label for="friskVariable">FRISK variable</label><select id="friskVariable">${NFDR_FIELDS.map(k=>`<option value="${k}">${safe(LABELS[k])}</option>`).join('')}</select><button class="action-button outline" id="exportFrisk">Download FRISK matrix</button><button class="action-button outline" id="exportAcres">Download incident acreage</button></div><div class="table-scroll"><table class="data-table"><thead><tr><th>Date</th><th>ERC</th><th>BI</th><th>10hr FM</th><th>Min RH</th><th>Max temp</th><th>Wind max</th><th>Type</th></tr></thead><tbody>${r.daily.filter(d=>d.date>=addDays(r.analysisDate,-8)&&d.date<=addDays(r.analysisDate,8)).map(d=>`<tr><td>${d.date}</td>${['ERC','BI','FM10','RHmin','Tmax','WindMax'].map(k=>`<td>${show(d[k],1)}</td>`).join('')}<td>${safe(d.type)}</td></tr>`).join('')}</tbody></table></div><div class="hint-box"><strong>Source:</strong> Public FEMS CSV endpoints. <strong>Station metadata:</strong> bundled RAWS reference catalog. <strong>Incident and acreage:</strong> stored locally per Windows user in this app’s isolated workspace. <strong>Analysis:</strong> independently implemented and not certified for spreadsheet parity.</div>`);
  $('exportDaily').addEventListener('click',()=>{const keys=['date','type',...NFDR_FIELDS,...WEATHER_FIELDS];downloadText('fems_daily_'+r.analysisDate+'.csv',keys.join(',')+'\r\n'+r.daily.map(d=>keys.map(k=>csvEscape(d[k])).join(',')).join('\r\n'),'text/csv')});
  $('exportReference').addEventListener('click',()=>{const keys=['date','type','weatherType',...NFDR_FIELDS,...WEATHER_FIELDS];downloadText('fems_reference_'+r.climoStart+'_'+r.climoEnd+'.csv',keys.join(',')+'\r\n'+r.climo.map(d=>keys.map(k=>csvEscape(d[k])).join(',')).join('\r\n'),'text/csv')});
  $('exportFrisk').addEventListener('click',()=>{const k=$('friskVariable').value,year=r.analysisDate.slice(0,4),observed=r.daily.filter(d=>d.type==='O'&&d.date<=r.analysisDate&&d.date<=today&&d.date.slice(0,4)===year),yr=[...new Set([...r.climo.map(d=>d.date.slice(0,4)),year])].sort(),byDate=new Map([...r.climo,...observed].map(d=>[d.date,d]));const lines=[['Day',...yr].join(',')];for(let i=0;i<366;i++){const day=addDays('2024-01-01',i).slice(5);lines.push([day,...yr.map(y=>byDate.get(y+'-'+day)?.[k]??'')].join(','))}downloadText(k+'_FRISK_'+r.fuel+'.csv',lines.join('\r\n'),'text/csv')});
  $('exportAcres').addEventListener('click',()=>{downloadText('incident_acres.csv','Date,Total acres\r\n'+(activeIncident.acres||[]).map(d=>`${csvEscape(d.date)},${csvEscape(d.acres)}`).join('\r\n'),'text/csv')})}

if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>init());else setTimeout(()=>init(),0);
