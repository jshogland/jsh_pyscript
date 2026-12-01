/* Current WFIGS interagency perimeters, queried from the official NIFC public ArcGIS service.
 * Uses current live features in the visible map extent; these are NOT daily historical polygons.
 * Incidents and their geometries are never written to the local workspace.
 */
'use strict';
const NIFC_URL='https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query';
function initNifc(map){
  const toggle=document.getElementById('showNifc');
  const status=document.getElementById('nifcStatus');
  const refresh=document.getElementById('refreshNifc');
  let timer=null,controller=null,generation=0,lastKey='',lastLoad=0;
  const htmlSafe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const dateLabel=v=>{const t=Number(v);const d=Number.isFinite(t)&&t>0?new Date(t):new Date(v);return Number.isFinite(d.getTime())?d.toLocaleString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC',hour:'2-digit',minute:'2-digit',timeZoneName:'short'}):'Not reported'};
  const acreage=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v).toLocaleString('en-US',{maximumFractionDigits:0}):'Not reported';
  function popupFor(feature){
    const p=feature.properties||{};
    const name=p.poly_IncidentName||p.attr_IncidentName||'Unnamed fire';
    const updated=p.poly_PolygonDateTime||p.poly_DateCurrent||p.attr_ModifiedOnDateTime_dt;
    const acres=p.poly_GISAcres??p.poly_Acres_AutoCalc??p.attr_IncidentSize;
    const contained=Number(p.attr_PercentContained);
    const containment=(p.attr_PercentContained!==null&&p.attr_PercentContained!==undefined&&p.attr_PercentContained!==''&&Number.isFinite(contained))?'<div><b>Contained:</b> '+htmlSafe(contained.toFixed(0))+'%</div>':'';
    return `<strong class="fire-popup-name">${htmlSafe(name)}</strong><div><b>State:</b> ${htmlSafe(p.attr_POOState||'Not reported')}</div><div><b>Mapped acres:</b> ${htmlSafe(acreage(acres))}</div><div><b>Perimeter date:</b> ${htmlSafe(dateLabel(updated))}</div>${containment}<div class="fire-popup-note">NIFC WFIGS current perimeters · map updates depend on agency reporting</div>`;
  }
  map.on('fireclick',({feature,latlng})=>{map.showPopupAt(latlng,popupFor(feature));});
  function schedule(immediate=false){
    clearTimeout(timer);
    if(!toggle.checked)return;
    timer=setTimeout(()=>load(immediate),immediate?0:450);
  }
  async function load(force=false){
    if(!toggle.checked)return;
    const b=map.getBounds();
    const key=[b.west,b.south,b.east,b.north].map(v=>v.toFixed(2)).join(',')+'|'+map.zoom;
    if(!force&&key===lastKey&&Date.now()-lastLoad<300000)return;
    if(controller)controller.abort();
    controller=new AbortController();const mine=++generation;
    status.textContent='Loading NIFC perimeters…';
    const query=new URLSearchParams({
      where:"attr_IncidentTypeCategory = 'WF'",
      geometry:`${b.west},${b.south},${b.east},${b.north}`,
      geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',
      outFields:'poly_IncidentName,attr_IncidentName,attr_IncidentTypeCategory,poly_GISAcres,poly_Acres_AutoCalc,attr_IncidentSize,poly_PolygonDateTime,poly_DateCurrent,attr_ModifiedOnDateTime_dt,attr_PercentContained,attr_POOState',
      outSR:'4326',returnGeometry:'true',geometryPrecision:'5',
      maxAllowableOffset:String(Math.max(0.00003,Math.min(0.03,Math.abs(b.east-b.west)/1600))),
      resultRecordCount:'700',f:'geojson'
    });
    try{
      const response=await fetch(NIFC_URL+'?'+query.toString(),{signal:controller.signal,cache:'no-store'});
      if(!response.ok)throw Error('HTTP '+response.status);
      const data=await response.json();
      if(data.error)throw Error(data.error.message||'NIFC service error');
      if(!Array.isArray(data.features))throw Error('NIFC returned an unexpected response');
      if(mine!==generation||!toggle.checked)return;
      const features=data.features.filter(f=>f&&f.geometry&&['Polygon','MultiPolygon'].includes(f.geometry.type));
      map.setFireFeatures(features);
      lastKey=key;lastLoad=Date.now();
      status.textContent=features.length===700?'700+ mapped perimeters. Zoom in for more.':`${features.length} mapped fire perimeter${features.length===1?'':'s'} in view`;
    }catch(e){
      if(e.name==='AbortError'||mine!==generation)return;
      status.textContent='NIFC unavailable. Refresh to retry.';
      map.setFireFeatures([]);
      console.warn('NIFC perimeter request failed:',e);
    }
  }
  toggle.addEventListener('change',()=>{
    clearTimeout(timer);if(controller)controller.abort();generation++;
    if(!toggle.checked){map.setFireFeatures([]);status.textContent='Perimeters hidden';}
    else schedule(true);
  });
  refresh.addEventListener('click',()=>{lastKey='';schedule(true)});
  map.on('moveend',()=>schedule());
  schedule(true);
}
