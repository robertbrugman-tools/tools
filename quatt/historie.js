'use strict';
// Quatt: historie sinds 2023. Hoort bij index.html (GPL-3.0) en gebruikt de hulpfuncties die daar staan.
// ── Historie: dagcijfers die Quatt zelf bijhoudt, vanaf september 2023 (inclusief ketel en gas) ──
const H={dagen:[],tm:'',fout:'',klaar:false,vandaag:null,bereik:'12',maand:'',maat:'warmte',dag:'',uren:[],plots:{}};
const MND=['jan','feb','mrt','apr','mei','jun','jul','aug','sep','okt','nov','dec'],MNDL=['januari','februari','maart','april','mei','juni','juli','augustus','september','oktober','november','december'];
const isoNu=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Amsterdam'}),isoPlus=(d,n)=>{const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)};
const jaarTerug=d=>(Number(d.slice(0,4))-1)+d.slice(4),nlDag=d=>Number(d.slice(8))+' '+MNDL[d.slice(5,7)-1]+' '+d.slice(0,4),nlMaand=m=>MNDL[m.slice(5,7)-1]+' '+m.slice(0,4);
const dagenTussen=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/DAY)+1;
// Dagtotalen afgeleid uit de uren (Nederlandse kalenderdagen). Dagen met minder dan 23 uur of 20 buitentemperaturen vallen af.
function leidDagenAf(){
 const m=new Map(),nu=isoNu();for(const r of U.rijen){const d=AMS.format(r[0]*3600000).slice(0,10),x=m.get(d)||{d,n:0,hp:0,el:0,boiler:0,gas:0,t:[],i:[],s:[]};x.n++;x.hp+=r[1]/1000;x.el+=r[2]/1000;x.boiler+=r[3]/1000;x.gas+=r[4];if(r[5]!==null)x.t.push(r[5]);if(r[6]!==null)x.i.push(r[6]);if(r[7]!==null)x.s.push(r[7]);m.set(d,x);}
 const g=l=>l.length?Math.round(l.reduce((a,b)=>a+b,0)/l.length*100)/100:null,a=(v,n)=>Number(v.toFixed(n)),v=m.get(nu);
 H.vandaag=v?{ketel:v.boiler,gas:v.gas}:null;
 H.dagen=[...m.values()].filter(x=>x.d<nu&&x.n>=23&&x.t.length>=20).map(x=>({d:x.d,n:x.n,hp:a(x.hp,2),el:a(x.el,2),boiler:a(x.boiler,2),gas:a(x.gas,3),tout:g(x.t),troom:g(x.i),tset:g(x.s)}));
 H.klaar=H.dagen.length>0;H.tm=H.klaar?H.dagen[H.dagen.length-1].d:'';H.fout=H.klaar?'':'De historie wordt nog opgehaald door je NAS. Kijk over een paar minuten opnieuw.';
}
function hTotaal(van,tot){const p=H.dagen.filter(d=>d.d>=van&&d.d<=tot),s=k=>p.reduce((a,d)=>a+(d[k]||0),0);return{n:p.length,hp:s('hp'),boiler:s('boiler'),el:s('el'),gas:s('gas'),dekking:p.length/dagenTussen(van,tot)};}
function hTeken(){if(['historie','energy','hybrid'].includes(state.page))render();}
function hBereik(){
 const tot=H.tm;if(H.maand)return{van:H.maand+'-01',tot:[H.maand+'-31',tot].sort()[0],per:'dag',naam:nlMaand(H.maand)};
 if(H.bereik==='30')return{van:isoPlus(tot,-29),tot,per:'dag',naam:'Laatste 30 dagen'};
 if(H.bereik==='12'){const x=new Date(tot.slice(0,7)+'-15T12:00:00Z');x.setUTCMonth(x.getUTCMonth()-11);return{van:x.toISOString().slice(0,7)+'-01',tot,per:'maand',naam:'Laatste 12 maanden'};}
 return{van:H.dagen[0].d,tot,per:'maand',naam:'Sinds september 2023'};
}
function hVerschil(nu,toen,k,ok){if(!ok||!(toen[k]>0))return '';const p=(nu[k]/toen[k]-1)*100;return Math.abs(p)<.5?'Gelijk aan een jaar eerder':fmt(Math.abs(p),0)+'% '+(p>0?'meer':'minder')+' dan een jaar eerder';}
function ketelPaneel(){
 if(!H.klaar)return '<section class="panel" style="margin-top:13px">'+panelTitle('Ketelwarmte en gas',H.fout||'Wordt geladen…')+'</section>';
 const t=H.tm,g=isoPlus(t,-6),m=isoPlus(t,-29),j=isoPlus(t,-364),r=x=>'<strong>'+fmt(x.boiler,1)+' kWh · '+fmt(x.gas,1)+' m³</strong>',rij=(l,x)=>'<div class="mini-row"><span>'+l+'</span>'+r(x)+'</div>';
 return '<section class="panel" style="margin-top:13px">'+panelTitle('Ketelwarmte en gas','Door Quatt zelf bijgehouden. Dit staat los van de gekozen periode hierboven.')+'<div class="mini-list">'+(H.vandaag?rij('Vandaag tot nu',{boiler:H.vandaag.ketel,gas:H.vandaag.gas}):'')+rij('Laatste 7 dagen',hTotaal(g,t))+rij('Laatste 30 dagen',hTotaal(m,t))+rij('Laatste 365 dagen',hTotaal(j,t))+'</div></section>';
}
function historie(){
 if(!H.klaar)return '<section class="panel"><div class="empty">'+escapeHtml(H.fout||'Historie wordt geladen…')+'</div></section>';
 const b=hBereik(),nu=hTotaal(b.van,b.tot),toen=hTotaal(jaarTerug(b.van),jaarTerug(b.tot)),ok=H.bereik!=='0'||H.maand?toen.dekking>.9:false,er=electricRate(),gr=gasRate();
 const knop=(v,n)=>'<button class="button '+(!H.maand&&H.bereik===v?'primary':'')+'" data-bereik="'+v+'" aria-pressed="'+(!H.maand&&H.bereik===v)+'">'+n+'</button>';
 const euro=(x,t)=>finite(t)?'Ongeveer '+money(x*t)+' tegen het tarief van nu':'',noot=(...a)=>a.filter(Boolean).join('<br>');
 const cop=nu.el>0?nu.hp/nu.el:null,copT=ok&&toen.el>0?toen.hp/toen.el:null,maten=[['warmte','Warmte'],['stroom','Stroom'],['gas','Gas'],['cop','COP']];
 return (H.fout?'<div class="info warning">'+escapeHtml(H.fout)+'</div>':'')+
 '<div class="h-kop"><div><h2>'+b.naam+'</h2><small>'+nlDag(b.van)+' t/m '+nlDag(b.tot)+'</small></div><div class="h-knop">'+(H.maand?'<button class="button" id="hTerug">← Alle maanden</button>':'')+knop('30','30 dagen')+knop('12','12 maanden')+knop('0','Alles')+'</div></div>'+
 '<div class="grid four">'+metric('Warmte totaal',fmt(nu.hp+nu.boiler,0),'kWh',noot('Warmtepomp '+fmt(nu.hp,0)+' · ketel '+fmt(nu.boiler,0),hVerschil({x:nu.hp+nu.boiler},{x:toen.hp+toen.boiler},'x',ok)),C.heat)+
 metric('Stroom warmtepomp',fmt(nu.el,0),'kWh',noot(hVerschil(nu,toen,'el',ok),euro(nu.el,er)),C.input)+metric('Gas',fmt(nu.gas,nu.gas<100?1:0),'m³',noot(hVerschil(nu,toen,'gas',ok),euro(nu.gas,gr)),C.boiler)+
 metric('Gemiddelde COP',fmt(cop,2),'',noot('Warmte van de pomp / stroom',copT?'Een jaar eerder '+fmt(copT,2):''),C.cop)+'</div>'+
 '<section class="panel" style="margin-top:13px">'+panelTitle(b.per==='dag'?'Per dag':'Per maand',b.per==='dag'?'kWh · klik op een dag om die hieronder te bekijken':'kWh · klik op een maand om de dagen te zien')+'<div class="h-graf"><canvas id="hBalk" role="img" aria-label="Warmte en stroom per '+b.per+'"></canvas></div></section>'+
 '<div class="grid two" style="margin-top:13px"><section class="panel"><div class="h-kop">'+panelTitle('Jaren vergelijken','Dezelfde maand in elk jaar')+'<div class="h-knop">'+maten.map(([k,n])=>'<button class="button klein '+(H.maat===k?'primary':'')+'" data-maat="'+k+'" aria-pressed="'+(H.maat===k)+'">'+n+'</button>').join('')+'</div></div><div class="h-graf"><canvas id="hJaar" role="img" aria-label="Maanden per jaar vergeleken"></canvas></div></section>'+
 '<section class="panel">'+panelTitle('COP bij buitentemperatuur','Alle dagen sinds 2023 met verwarming, per 2 °C')+'<div class="h-graf"><canvas id="hCop" role="img" aria-label="COP per buitentemperatuur"></canvas></div></section></div>'+
 '<section class="panel" id="hDagPaneel" style="margin-top:13px"><div class="h-kop">'+panelTitle('Een dag terugkijken','Per uur')+'<div class="h-knop"><button class="button" id="hVorige" aria-label="Vorige dag">←</button><input type="date" id="hDag" aria-label="Kies een dag" min="2023-09-01" max="'+isoNu()+'" value="'+(H.dag||H.tm)+'"><button class="button" id="hVolgende" aria-label="Volgende dag">→</button></div></div><div id="hDagInfo" class="coverage" role="status"></div><div class="grid two"><div class="h-graf"><canvas id="hTemp" role="img" aria-label="Temperaturen per uur"></canvas></div><div class="h-graf"><canvas id="hUur" role="img" aria-label="Warmte en stroom per uur"></canvas></div></div></section>'+
 '<div class="info">Deze cijfers komen uit de historie van Quatt en lopen t/m '+nlDag(H.tm)+'. Je NAS vult ze elk half uur aan. De andere pagina’s gebruiken dezelfde bron per uur, en sinds 22 december 2026 de eigen metingen van je NAS.</div>';
}
function hPlot(id,type,labels,datasets,titel,extra={}){
 H.plots[id]?.destroy();const c=$(id);if(!c)return;
 const {klik,eenheid='',stapel,dec=1}=extra;
 H.plots[id]=new Chart(c,{type,data:{labels,datasets},options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},
  onClick:klik?(e,_,ch)=>{const p=ch.getElementsAtEventForMode(e,'index',{intersect:false},true);if(p.length)klik(p[0].index);}:undefined,onHover:klik?(e,p)=>{e.native.target.style.cursor=p.length?'pointer':'default';}:undefined,
  scales:{x:{stacked:!!stapel,grid:{display:false},ticks:{maxRotation:0,autoSkipPadding:12}},y:{stacked:!!stapel,title:{display:true,text:titel},grid:{color:'#e8edef'},beginAtZero:type==='bar'}},
  plugins:{legend:{display:datasets.length>1,position:'top',align:'start',labels:{usePointStyle:true,boxHeight:7,padding:14}},tooltip:{callbacks:{label:k=>(k.dataset.label?k.dataset.label+': ':'')+fmt(k.parsed.y,dec)+eenheid}}}}});
}
const hBar=(label,data,c,stack)=>({label,data,backgroundColor:c,stack,borderRadius:2,pointStyle:'circle',maxBarThickness:34}),hLijn=(label,data,c,x={})=>({label,data,borderColor:c,backgroundColor:c,borderWidth:2,pointRadius:0,tension:.25,pointStyle:'circle',...x});
function hNa(){
 if(state.page!=='historie'||!H.klaar)return;
 Chart.defaults.locale='nl-NL';Chart.defaults.color='#667680';Chart.defaults.font.size=11;
 const b=hBereik(),m=new Map();H.dagen.filter(d=>d.d>=b.van&&d.d<=b.tot).forEach(d=>{const k=b.per==='dag'?d.d:d.d.slice(0,7),x=m.get(k)||{hp:0,boiler:0,el:0};x.hp+=d.hp;x.boiler+=d.boiler;x.el+=d.el;m.set(k,x);});
 const k=[...m.keys()],v=[...m.values()];
 hPlot('hBalk','bar',k.map(x=>b.per==='dag'?Number(x.slice(8))+' '+MND[x.slice(5,7)-1]:MND[x.slice(5,7)-1]+' '+x.slice(2,4)),[hBar('Warmte warmtepomp',v.map(x=>x.hp),C.heat,'w'),hBar('Warmte ketel',v.map(x=>x.boiler),C.boiler,'w'),hBar('Stroom',v.map(x=>x.el),C.input,'s')],'kWh',{eenheid:' kWh',stapel:true,klik:i=>{if(b.per==='maand'){H.maand=k[i];render();}else{hDag(k[i]);$('hDagPaneel').scrollIntoView({behavior:'smooth',block:'start'});}}});
 const jaren=[...new Set(H.dagen.map(d=>d.d.slice(0,4)))],kl=['#a1aeb5','#417dbe','#8866ba','#168779','#db8746','#c95763'],e={warmte:' kWh',stroom:' kWh',gas:' m³',cop:''}[H.maat];
 hPlot('hJaar','bar',MND,jaren.map((j,i)=>hBar(j,MND.map((_,n)=>{const p=H.dagen.filter(d=>d.d.startsWith(j+'-'+String(n+1).padStart(2,'0'))),s=q=>p.reduce((a,d)=>a+d[q],0);if(!p.length)return null;return H.maat==='warmte'?s('hp')+s('boiler'):H.maat==='stroom'?s('el'):H.maat==='gas'?s('gas'):s('hp')>20?s('hp')/s('el'):null;}),kl[i%kl.length])),H.maat==='cop'?'COP':e.trim(),{eenheid:e,dec:H.maat==='cop'?2:1});
 const bins=[];for(let t=-10;t<18;t+=2){const p=H.dagen.filter(d=>d.hp>3&&d.el>0&&d.tout>=t&&d.tout<t+2);if(p.length>=3)bins.push([t+' tot '+(t+2)+'°',p.reduce((a,d)=>a+d.hp,0)/p.reduce((a,d)=>a+d.el,0)]);}
 hPlot('hCop','bar',bins.map(x=>x[0]),[hBar('COP',bins.map(x=>x[1]),C.cop)],'COP',{dec:2});
 $('main').querySelectorAll('[data-bereik]').forEach(x=>x.onclick=()=>{H.bereik=x.dataset.bereik;H.maand='';render();});
 $('main').querySelectorAll('[data-maat]').forEach(x=>x.onclick=()=>{H.maat=x.dataset.maat;render();});
 if($('hTerug'))$('hTerug').onclick=()=>{H.maand='';render();};
 $('hDag').onchange=q=>{if(q.target.value&&q.target.checkValidity())hDag(q.target.value);};$('hVorige').onclick=()=>hDag(isoPlus(H.dag,-1));$('hVolgende').onclick=()=>hDag(isoPlus(H.dag,1));
 hDag(H.dag||H.tm);
}
function hDag(d){
 if(d>isoNu()||d<'2023-09-01')return;H.dag=d;
 H.uren=U.rijen.filter(r=>AMS.format(r[0]*3600000).slice(0,10)===d).map(r=>({t:r[0]*3600000,warmte:r[1],stroom:r[2],ketel:r[3],gas:r[4],buiten:r[5],binnen:r[6],doel:r[7],water:r[8]}));hDagTeken();
}
function hDagTeken(){
 const u=H.uren,l=u.map(x=>new Date(x.t).toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Amsterdam'})),s=k=>u.reduce((a,x)=>a+(x[k]||0),0)/1000;
 $('hDag').value=H.dag;$('hVorige').disabled=H.dag<='2023-09-01';$('hVolgende').disabled=H.dag>=isoNu();
 $('hDagInfo').textContent=u.length?nlDag(H.dag)+' · warmtepomp '+fmt(s('warmte'))+' kWh · ketel '+fmt(s('ketel'))+' kWh · stroom '+fmt(s('stroom'))+' kWh. Waar de waterlijn ontbreekt, stond de warmtepomp stil.':'Geen gegevens voor deze dag.';
 hPlot('hTemp','line',l,[hLijn('Water',u.map(x=>x.water),C.out),hLijn('Binnen',u.map(x=>x.binnen),C.room),hLijn('Ingesteld',u.map(x=>x.doel),C.target,{borderDash:[5,4],stepped:true}),hLijn('Buiten',u.map(x=>x.buiten),C.in)],'°C',{eenheid:' °C'});
 hPlot('hUur','bar',l,[hBar('Warmte warmtepomp',u.map(x=>x.warmte/1000),C.heat,'w'),hBar('Warmte ketel',u.map(x=>(x.ketel||0)/1000),C.boiler,'w'),hBar('Stroom',u.map(x=>x.stroom/1000),C.input,'s')],'kWh per uur',{eenheid:' kWh',stapel:true,dec:2});
}
function hCsv(){
 const c=v=>v==null?'':typeof v==='number'?String(v).replace('.',','):v,k=[['Datum','d'],['Buiten °C','tout'],['Binnen °C','troom'],['Ingesteld °C','tset'],['Warmte warmtepomp kWh','hp'],['Warmte ketel kWh','boiler'],['Stroom kWh','el'],['Gas m³','gas']];
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+[k.map(x=>x[0]).join(';'),...H.dagen.map(d=>k.map(x=>c(d[x[1]])).join(';'))].join('\r\n')],{type:'text/csv'}));a.download='quatt-historie-'+H.tm+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);toast('Historie geëxporteerd.');
}
// ── Uurhistorie: vult alle periodes aan van voor (of tussen) de eigen metingen van de NAS ──
const U={rijen:[],fout:'',gemengd:false,nasVanaf:null};
const AMS=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam',dateStyle:'short',timeStyle:'medium'}),lokaalMs=t=>Date.parse(AMS.format(t).replace(' ','T')+'Z');
async function laadUren(){
 try{const vanaf=U.rijen.length?U.rijen[U.rijen.length-1][0]-48:0,nieuw=await rpc('quatt_uren_lees',{p_vanaf:vanaf});
  U.rijen=[...U.rijen.filter(r=>r[0]<vanaf),...(Array.isArray(nieuw)?nieuw:[])];U.fout=U.rijen.length?'':'Je NAS haalt ze op dit moment op.';leidDagenAf();hTeken();loadHistory();
 }catch(e){U.fout=e.message;if(!H.klaar)H.fout='Historie ophalen lukt niet. '+e.message;if(state.page!=='settings'&&!U.rijen.length)render();}
}
// r: [uur, warmte Wh, stroom Wh, ketel Wh, gas, buiten, binnen, ingesteld, water actief, aanvoer, retour, flow, gevraagd, ketelaanvoer, prijs]
function uurRijen(van,tot,vak,nas){
 const bezet=nas.map(r=>[r.firstTs,r.lastTs]).sort((a,b)=>a[0]-b[0]),HU=3600000;let b=0,bak=null;const uit=[],stap=Math.max(vak,HU);
 const sluit=()=>{if(!bak)return;const k=bak,g=n=>k.w[n]?k.s[n]/k.w[n]:null,r={bron:'q',segment:'q',t:k.van,firstTs:k.van,lastTs:k.tot,seconds:k.n*3600,count:k.n*360,starts:null,elecKwh:k.el,heatKwh:k.hp,totalKwh:null,activeInput:k.ai,activeHeat:k.ah,standby:k.st,cicCost:null,prijsKwh:k.pk,prijsKosten:k.pc,comfortable:k.co,comfortSeconds:k.cs,input:k.el*1000/k.n,heat:k.hp*1000/k.n,total:null};
  for(const m of Object.keys(MODE))r['mode_'+m]=k.m[m]||0;for(const n of['outside','indoor','roomSet','target','tin','tout','delta','flow','boilerSupply','activeOutside','activeTout','activeTarget','activeDelta','activeFlow'])r[n]=g(n);uit.push(r);bak=null;};
 const R=U.rijen;let i=0,hi=R.length;const u0=Math.ceil(van/HU);while(i<hi){const m=(i+hi)>>1;if(R[m][0]<u0)i=m+1;else hi=m;}
 for(;i<R.length;i++){const r=R[i],t=r[0]*HU,e=t+HU;if(e>tot)break;
  while(b<bezet.length&&bezet[b][1]<=t)b++;if(b<bezet.length&&bezet[b][0]<e){sluit();continue;}
  const id=stap===HU?r[0]:Math.floor(lokaalMs(t)/stap);if(bak&&(bak.id!==id||bak.tot!==t))sluit();
  if(!bak)bak={id,van:t,tot:t,n:0,el:0,hp:0,ai:0,ah:0,st:0,pk:0,pc:0,co:0,cs:0,m:{},s:{},w:{}};
  const k=bak,[,hp,el,ke,,bu,bi,se,wa,ao,re,fl,ge,ks,pr]=r,aan=hp>0,vol=aan&&R[i-1]?.[1]>0&&R[i+1]?.[1]>0,plus=(n,v)=>{if(finite(v)){k.s[n]=(k.s[n]||0)+v;k.w[n]=(k.w[n]||0)+1;}};
  k.tot=e;k.n++;k.el+=el/1000;k.hp+=hp/1000;if(aan){k.ai+=el/1000;k.ah+=hp/1000;}else k.st+=el/1000;
  if(finite(pr)){k.pk+=el/1000;k.pc+=el/1000*pr;}if(finite(bi)&&finite(se)){k.cs+=3600;if(Math.abs(bi-se)<=.3+1e-9)k.co+=3600;}
  const md=aan?(ke>0?'both':'hp'):ke>0?'gas':'off';k.m[md]=(k.m[md]||0)+1;
  plus('outside',bu);plus('indoor',bi);plus('roomSet',se);plus('tout',ao??wa);plus('tin',re);plus('flow',fl);plus('boilerSupply',ks);if(finite(ao)&&finite(re))plus('delta',ao-re);
  if(aan){plus('activeOutside',bu);plus('activeTout',wa??(vol?ao:null));}if(vol){plus('target',ge>15?ge:null);plus('activeTarget',ge>15?ge:null);plus('activeFlow',fl);if(finite(ao)&&finite(re))plus('activeDelta',ao-re);}
 }sluit();return uit;
}
function meng(nas,van,tot,vak){U.nasVanaf=nas.length?Math.min(...nas.map(r=>r.firstTs)):null;const q=uurRijen(van,tot,vak,nas);U.gemengd=q.length>0;return[...q,...nas].sort((a,b)=>a.firstTs-b.firstTs);}
function meetHint(){
 if(U.fout&&!U.rijen.length)return '<div class="info warning">De oudere cijfers zijn nu niet beschikbaar. '+escapeHtml(U.fout)+'</div>';
 if(!U.gemengd)return '';const v=state.page==='temps'&&state.rangeStart<Date.parse('2024-11-09')?' Retour, ΔT en flow zijn bewaard vanaf 9 november 2024.':state.page==='hybrid'?' Bij uurcijfers telt een uur mee zodra de warmtepomp of ketel in dat uur heeft gedraaid.':state.page==='curve'?' Verwarmingsstarts worden pas geteld sinds je NAS meet.':'';
 return '<div class="info">'+(U.nasVanaf?'Aangevuld met uurcijfers van Quatt en Home Assistant. Je NAS meet zelf sinds '+fullDate(U.nasVanaf)+'.':'Uurcijfers van Quatt en Home Assistant.')+v+'</div>';
}
