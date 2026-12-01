/* Standalone PDF writer. Saves a binary PDF with one JPEG-backed rasterized
   page for each chart/table segment. No CDN, Microsoft Office, browser print
   dialog, PowerShell, third-party PDF libraries or Python packages required. */
'use strict';
const VG3_PDF_W=1496,VG3_PDF_H=1058;
function vg3PdfFilename(s){return String(s||'figure').replace(/[^a-z0-9_-]+/gi,'_').slice(0,70)}
function vg3Page(title,subtitle='',light=true){
 const c=document.createElement('canvas');c.width=VG3_PDF_W;c.height=VG3_PDF_H;const ctx=c.getContext('2d');
 ctx.fillStyle=light?'#ffffff':'#112438';ctx.fillRect(0,0,c.width,c.height);
 ctx.fillStyle=light?'#14283a':'#ffffff';ctx.font='bold 32px Arial';ctx.fillText(String(title).slice(0,95),48,60);
 ctx.font='18px Arial';ctx.fillStyle=light?'#506070':'#b2c3d4';ctx.fillText(String(subtitle).slice(0,165),48,91);
 ctx.strokeStyle=light?'#d4e0e9':'#476077';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(48,106);ctx.lineTo(c.width-48,106);ctx.stroke();
 return{canvas:c,ctx};
}
function vg3JpegPage(canvas){return {url:canvas.toDataURL('image/jpeg',.83),width:canvas.width,height:canvas.height}}
function vg3DrawWrapped(ctx,s,x,y,w,maxLines=2){
 const text=String(s??'').trim().replace(/\s+/g,' '),words=text.split(' ');if(!text){return}
 let line='',i=0;for(const word of words){let candidate=line?line+' '+word:word;
  if(ctx.measureText(candidate).width>w&&line){ctx.fillText(line,x,y+i*20,w);i++;line=word;if(i>=maxLines)break}else line=candidate}
 if(i<maxLines&&line)ctx.fillText(line,x,y+i*20,w)
}
function vg3TableGrid(table,title){
 const dom=Array.from(table.querySelectorAll('tr')).map(tr=>Array.from(tr.querySelectorAll('th,td'))),all=dom.map(row=>row.map(x=>x.innerText?.trim()||x.textContent?.trim()||''));
 if(!all.length)return[];
 const hasHeader=!!dom[0][0]?.matches('th'),header=hasHeader?all[0]:null,n=Math.max(...all.map(r=>r.length)),matrix=table.classList.contains('matrix-table'),pct=table.classList.contains('percentile-table'),maxColumns=matrix?23:pct?14:n>12?9:Math.min(n,14),out=[],data=hasHeader?all.slice(1):all;
 const rowLimit=matrix?25:pct?30:23;
 for(let col=1;col<Math.max(n,2);col+=Math.max(1,maxColumns-1)){
  const slice=n<=maxColumns?Array.from({length:n},(_,i)=>i):[0,...Array.from({length:Math.min(maxColumns-1,n-col)},(_,i)=>i+col)];
  for(let rs=0;rs<Math.max(data.length,1);rs+=rowLimit){
   const rows=data.slice(rs,rs+rowLimit),{canvas,ctx}=vg3Page(title,`${results.analysisDate} · ${results.selected.length} RAWS · columns ${slice[0]+1}–${slice.at(-1)+1} of ${n} · rows ${rs+1}–${rs+rows.length}`);
   const left=38,right=canvas.width-38,top=142,h=matrix?38:pct?28:36,w=right-left,col0=slice.length===1?w:w*(matrix?.14:pct?.13:.22),each=slice.length>1?(w-col0)/(slice.length-1):0;
   const grid=header?[header,...rows]:rows;
   for(let i=0;i<grid.length;i++){
    const row=grid[i],isHeader=!!header&&i===0;let x=left;
    for(let j=0;j<slice.length;j++){
     const colIndex=slice[j],cw=j===0?col0:each,cell=dom[isHeader?0:rs+i][colIndex];
     ctx.fillStyle=isHeader?'#dce9f2':i%2?'#f4f8fb':'#ffffff';ctx.fillRect(x,top+i*h,cw,h);
     const colored=cell?.querySelector('.sfdi-chip')||cell;
     if(colored?.style.background){ctx.fillStyle=getComputedStyle(colored).backgroundColor;ctx.fillRect(x,top+i*h,cw,h)}
     ctx.strokeStyle='#b8c8d3';ctx.lineWidth=1;ctx.strokeRect(x,top+i*h,cw,h);
     ctx.fillStyle='#182d41';ctx.font=isHeader?'bold 15px Arial':matrix?'13px Arial':'15px Arial';
     if(matrix)ctx.fillText(row[colIndex]??'',x+3,top+i*h+23,cw-6);else vg3DrawWrapped(ctx,row[colIndex]??'',x+3,top+i*h+(pct?19:23),cw-6,1);x+=cw;
    }
   }
   out.push(vg3JpegPage(canvas));
  }
  if(n<=maxColumns)break;
 }
 return out;
}
function vg3ImageFromURL(url){return new Promise((resolve,reject)=>{
 const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error('Chart image conversion failed'));img.src=url;
 })}
async function vg4ChartImage(node){
 const tmp=document.createElement('div');tmp.style.cssText='position:fixed;left:-20000px;top:0;width:1430px;height:840px';document.body.append(tmp);
 try{const layout=JSON.parse(JSON.stringify(node._workspaceSource?.layout||node.layout||{}));delete layout.width;delete layout.height;
 const font={size:21,color:'#e2eaf2'};layout.font={...layout.font,...font};layout.paper_bgcolor='#15283d';layout.plot_bgcolor='#15283d';layout.autosize=false;
 layout.margin={...layout.margin,l:105,r:55,t:75,b:175};layout.legend={...layout.legend,font:{size:18,color:'#e2eaf2'},orientation:'h',y:-.20};
 if(layout.title)layout.title={...(typeof layout.title==='string'?{text:layout.title}:layout.title),font:{size:24,color:'#e2eaf2'}};
 for(const k of Object.keys(layout).filter(k=>/^[xy]axis[0-9]*$/.test(k))){const a=layout[k];a.tickfont={size:19,color:'#e2eaf2'};a.automargin=true;if(a.title)a.title={...(typeof a.title==='string'?{text:a.title}:a.title),font:{size:23,color:'#e2eaf2'}};}
 if(['overviewERC','climoChart','weatherChart'].includes(node.id)){const key=node.id==='overviewERC'?'ERC':node.id==='climoChart'?($('climoMetric')?.value||(typeof vg5Prefs!=='undefined'?vg5Prefs.fire:null)):($('weatherMetric')?.value||(typeof vg5Prefs!=='undefined'?vg5Prefs.weather:null));layout.xaxis={...layout.xaxis,title:{text:'Calendar date',font:{size:23}}};layout.yaxis={...layout.yaxis,title:{text:(LABELS[key]||key||'Value')+(UNIT[key]?' ('+UNIT[key]+')':''),font:{size:23}}};}
 const raw=node._workspaceSource?.traces;const visible=node.data.map((t,i)=>({trace:raw?.[i]||t,visible:t.visible})).filter(t=>t.visible!=='legendonly'&&t.visible!==false).map(t=>({...t.trace,visible:true}));await Plotly.newPlot(tmp,visible,layout,{staticPlot:true});return await Plotly.toImage(tmp,{format:'png',width:1430,height:840,scale:1.5});
 }finally{Plotly.purge(tmp);tmp.remove()}
}
async function vg3ChartPage(node,title){
 if(!node||!window.Plotly||!node.data)throw Error('Chart has not finished rendering');
 const png=await vg4ChartImage(node);
 const img=await vg3ImageFromURL(png);
 const {canvas,ctx}=vg3Page(title,`${results.analysisDate} · ${results.selected.length} selected RAWS · FEMS observed and available forecast`,false);
 ctx.fillStyle='#15283d';ctx.fillRect(48,128,canvas.width-96,835);
 ctx.drawImage(img,52,130,canvas.width-104,825);
 ctx.fillStyle='#a5b5c4';ctx.font='14px Arial';ctx.fillText('Fire Environment Explorer FEE 6.0 · Research pilot; verify values with reference FEMS reports before operational use.',52,1018);
 return vg3JpegPage(canvas);
}
function vg3PdfCover(){const {canvas,ctx}=vg3Page('FIRE ENVIRONMENT EXPLORER | FEE 6.0','Complete fire environment report');
 ctx.fillStyle='#182c3d';ctx.font='bold 30px Arial';ctx.fillText(String(activeIncident.name||'Untitled incident'),65,235);
 const lines=[`Analysis date: ${results.analysisDate}`,`Historical reference: ${results.climoStart}–${results.climoEnd}`,`Stations: ${results.selected.map(s=>s.name||s.id).join(', ')}`,`NFDRS fuel model: ${results.fuel}`,`Generated: ${new Date().toLocaleString()}`,'Source: FEMS historical observations and available forecasts',
 'Caution: Independent analytical pilot, not yet validated against the reference Excel workbook.',
 'Hourly SFDI tables are optional; charts remain included. Rasterized PDF pages.',
 'Remote hosted weather imagery is included only when browser permissions permit.'];
 ctx.font='23px Arial';lines.forEach((v,i)=>vg3DrawWrapped(ctx,v,65,330+i*66,1350,2));return vg3JpegPage(canvas)}
function vg3AsciiBytes(s){return new TextEncoder().encode(s)}
function vg3DataBytes(url){const b=atob(url.split(',')[1]);const a=new Uint8Array(b.length);for(let i=0;i<b.length;i++)a[i]=b.charCodeAt(i);return a}
function vg3PdfEncode(pages){
 // PDF 1.4: each raster page uses JPEG DCT stream. All offsets refer to raw
 // byte positions, so multi-byte image data never corrupts the cross-reference.
 if(!pages.length)throw Error('No chart/table pages to export');
 const objects=[],encoder=new TextEncoder();
 const add=(chunks)=>{objects.push(Array.isArray(chunks)?chunks:[vg3AsciiBytes(chunks)]);return objects.length};
 const catalog=add(''),pagesId=add('');const pageIds=[];
 for(const page of pages){
  const jpeg=vg3DataBytes(page.url),imageId=objects.length+3,contId=imageId-1,pageId=imageId-2;
  const content='q 842 0 0 595 0 0 cm /I1 Do Q\n';
  pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /I1 ${imageId} 0 R >> >> /Contents ${contId} 0 R >>`));
  add(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
  add([vg3AsciiBytes(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),jpeg,vg3AsciiBytes('\nendstream')]);
 }
 objects[catalog-1]=[vg3AsciiBytes(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`)];
 objects[pagesId-1]=[vg3AsciiBytes(`<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map(n=>n+' 0 R').join(' ')}] >>`)];
 const chunks=[vg3AsciiBytes('%PDF-1.4\n%FEE 6.0\n')],offsets=[0];let pos=chunks[0].length;
 const push=(a)=>{chunks.push(a);pos+=a.length};
 for(let i=0;i<objects.length;i++){
  offsets.push(pos);push(vg3AsciiBytes(`${i+1} 0 obj\n`));
  for(const part of objects[i])push(part);
  push(vg3AsciiBytes('\nendobj\n'));
 }
 const xref=pos;push(vg3AsciiBytes(`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`));
 for(let i=1;i<offsets.length;i++)push(vg3AsciiBytes(String(offsets[i]).padStart(10,'0')+' 00000 n \n'));
 push(vg3AsciiBytes(`trailer\n<< /Size ${objects.length+1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
 return new Blob(chunks,{type:'application/pdf'});
}
function vg3DownloadPdf(pages,name){const blob=vg3PdfEncode(pages),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=vg3PdfFilename(name)+'.pdf';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),15000)}
function vg3PdfTitle(node){const heading=node.closest('.content-card')?.querySelector('h2');return heading?.textContent?.trim()||node.id||'Fire danger report'}
async function vg3ExportPlotPDF(id){const node=$(id);try{const page=await vg3ChartPage(node,vg3PdfTitle(node));vg3DownloadPdf([page],`FEE 6.0_${id}_${results.analysisDate}`);notify('Chart PDF downloaded.')}catch(e){notify('Chart PDF failed: '+e.message,true)}}
function vg3ExportTablePDF(node){try{vg3DownloadPdf(vg3TableGrid(node,vg3PdfTitle(node)),`FEE 6.0_table_${results.analysisDate}`);notify('Table PDF downloaded.')}catch(e){notify('Table PDF failed: '+e.message,true)}}
async function vg3ExportFullReport(){
 if(!results){notify('Run an analysis before exporting a report.',true);return}
 if(vg4ReportRunning)return;vg4ReportRunning=true;
 const includeHourly=!!$('vg4IncludeHourly')?.checked;const combined=new Set();
 const old=activeTab,pages=[vg3PdfCover()],sections=['overview','climatology','weather','products','hourly','term','percentiles','matrix','growth','export'];
 const top=$('printReport'),btn=$('vg3DownloadFullPdf');if(top)top.disabled=true;if(btn)btn.disabled=true;
 try{
  for(let i=0;i<sections.length;i++){
   const tab=sections[i];if(top)top.textContent=`Preparing report ${i+1}/${sections.length}`;
   showTab(tab);
   for(let retry=0;retry<30;retry++){
    await new Promise(r=>setTimeout(r,100));
    const plots=[...$('tabContent').querySelectorAll('.chart-wrap > .js-plotly-plot')];
    if(plots.every(p=>p.data)||retry>=28)break;
   }
   const main=$('tabContent');
   for(const node of main.querySelectorAll('.js-plotly-plot')){
    try{const table=['overviewERC','climoChart'].includes(node.id)?main.querySelector('table'):null;pages.push(await (table?vg4ChartWithTable(node,`${tab}: ${vg3PdfTitle(node)}`,table):vg3ChartPage(node,`${tab}: ${vg3PdfTitle(node)}`)));if(table)combined.add(table)}catch(e){console.warn('Skipping chart PDF page:',tab,node.id,e.message)}
   }
   for(const table of main.querySelectorAll('table')){if(tab==='hourly'&&!includeHourly&&table.closest('#hourlyCharts'))continue; if(combined.has(table))continue;pages.push(...vg3TableGrid(table,`${tab}: ${vg3PdfTitle(table)}`));}
   // Weather graphics are fetched from external sites whose cross-origin policy
   // may forbid re-encoding. Include them where allowed, never a false image.
   if(tab==='products'){
    for(const img of main.querySelectorAll('img')){
     if(!img.complete||!img.naturalWidth)continue;
     try{const {canvas,ctx}=vg3Page('External weather graphic','Loaded image from source site');
      ctx.drawImage(img,48,130,canvas.width-96,800);pages.push(vg3JpegPage(canvas))}catch(e){console.warn('External graphic not available for PDF due to browser origin restrictions')}
    }
   }
  }
  showTab(old);
  vg3DownloadPdf(pages,`FEE 6.0_Full_Report_${results.analysisDate}`);
  notify(`Full report PDF downloaded (${pages.length} pages).`);
 }catch(e){try{showTab(old)}catch{}notify('Full report PDF failed: '+e.message,true)}
 finally{vg4ReportRunning=false;if(top){top.disabled=false;top.textContent='Download PDF report'}const n=$('vg3DownloadFullPdf');if(n)n.disabled=false}
}

let vg4ReportRunning=false;
async function vg4ChartWithTable(node,title,table){
 if(!table)return vg3ChartPage(node,title);
 const img=await vg3ImageFromURL(await vg4ChartImage(node)),{canvas,ctx}=vg3Page(title,`${results.analysisDate} · ${results.selected.length} RAWS`,false);
 ctx.fillStyle='#15283d';ctx.fillRect(45,120,canvas.width-90,900);ctx.drawImage(img,50,120,canvas.width-100,690);
 const rows=[...table.querySelectorAll('tr')].map(tr=>[...tr.querySelectorAll('th,td')].map(td=>td.textContent.trim()));
 ctx.fillStyle='#e2eaf2';ctx.font='19px Arial';
 if(rows.length>3&&rows.every(r=>r.length===2)){rows.forEach((r,i)=>{const x=65+(i%3)*470,y=850+Math.floor(i/3)*48;ctx.fillText(r[0]+': '+r[1],x,y,450)})}
 else{const n=Math.max(...rows.map(r=>r.length)),w=(canvas.width-120)/n;rows.forEach((r,i)=>r.forEach((v,j)=>{ctx.fillText(v,60+j*w,850+i*36,w-8)}))}
 return vg3JpegPage(canvas);
}
