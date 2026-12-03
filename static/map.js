'use strict';
const el=id=>document.getElementById(id);
const months='Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь'.split(' ');
const format=new Intl.NumberFormat('ru');
const ns='http://www.w3.org/2000/svg';
let atlas;
function select(id, entries){
  el(id).replaceChildren(...entries.map(([value,label])=>new Option(label,value)));
}
function valueLabel(row){
  if(row.value===null)return 'Нет данных';
  const prefix=row.precision.includes('более')?'более ':row.precision!=='чел.'?'≈ ':'';
  return prefix+format.format(row.value);
}
function resetLayer(){
  const flights=el('layer').value==='flights';
  const years=flights?[...new Set(atlas.flights.map(r=>r.year))]:atlas.years;
  select('year',years.map(y=>[y,y]).reverse());
  el('year').disabled=!years.length;
  const periods=[[0,'Весь год']];
  if(!flights)months.forEach((name,i)=>periods.push([i+1,name]));
  select('periodSelect',periods);el('periodSelect').disabled=!years.length;render();
}
const camera={x:500,y:200,zoom:1};
function updateCamera(){
  const w=1000/camera.zoom,h=400/camera.zoom;
  camera.x=Math.max(w/2,Math.min(1000-w/2,camera.x));
  camera.y=Math.max(h/2,Math.min(400-h/2,camera.y));
  el('geo').setAttribute('viewBox',[camera.x-w/2,camera.y-h/2,w,h].join(' '));
  const symbolScale=1/Math.pow(camera.zoom,.8);
  for(const label of el('cities').children){
    const {cx,cy}=label.dataset;
    label.setAttribute('transform','translate('+cx+' '+cy+') scale('+symbolScale+') translate('+(-cx)+' '+(-cy)+')');
  }
  for(const pin of el('pins').children)pin.setAttribute('r',pin.dataset.radius*symbolScale);
  el('zoomRange').value=Math.round(camera.zoom*100);
  el('zoomLevel').textContent=Math.round(camera.zoom*100)+' %';
  el('zoomIn').disabled=camera.zoom>=8;el('zoomOut').disabled=camera.zoom<=1;
}
function zoomBy(step){
  camera.zoom=Math.max(1,Math.min(8,Math.round(camera.zoom*10+step)/10));updateCamera();
}
function enableMapNavigation(){
  const geo=el('geo');
  el('zoomIn').onclick=()=>zoomBy(1);el('zoomOut').onclick=()=>zoomBy(-1);
  el('homeMap').onclick=()=>{camera.zoom=1;updateCamera();};
  el('zoomRange').oninput=e=>{camera.zoom=+e.target.value/100;updateCamera();};
  let drag=null;
  geo.onpointerdown=e=>{
    if(camera.zoom===1||e.button!==0)return;
    drag={x:e.clientX,y:e.clientY,cx:camera.x,cy:camera.y};
  };
  geo.onpointermove=e=>{
    if(!drag)return;
    if(!e.buttons){drag=null;return;}
    if(!geo.hasPointerCapture(e.pointerId)){
      if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4)return;
      geo.setPointerCapture(e.pointerId);
    }
    const scale=geo.getScreenCTM().a;
    camera.x=drag.cx-(e.clientX-drag.x)/scale;camera.y=drag.cy-(e.clientY-drag.y)/scale;updateCamera();
  };
  geo.onpointerup=geo.onpointercancel=geo.onlostpointercapture=()=>{drag=null;};
  geo.onkeydown=e=>{
    const shift=70/camera.zoom;
    if(e.key==='ArrowLeft')camera.x-=shift;
    else if(e.key==='ArrowRight')camera.x+=shift;
    else if(e.key==='ArrowUp')camera.y-=shift;
    else if(e.key==='ArrowDown')camera.y+=shift;
    else if(e.key==='+'||e.key==='=')zoomBy(1);
    else if(e.key==='-')zoomBy(-1);
    else return;
    e.preventDefault();updateCamera();
  };
  updateCamera();
}
const labelOffsets={KGD:[-8,-4],LED:[8,0],SVO:[12,-6],KRR:[-10,-2],AER:[-10,5],
  MRV:[-8,17],MCX:[10,8],KUF:[-10,-6],UFA:[-8,14],SVX:[9,-11],TJM:[9,14],
  SGC:[10,-4],OVB:[-10,13],KJA:[8,-13],IKT:[-8,15],HTA:[12,5],KHV:[12,-5],VVO:[12,5]};
function drawCity(row){
  if(row.code==='DME'||row.code==='VKO')return;
  const [x,y]=row.xy,[dx,dy]=labelOffsets[row.code]||[10,-6];
  const label=document.createElementNS(ns,'text');
  label.dataset.cx=x;label.dataset.cy=y;label.textContent=row.name.split(' (')[0];label.setAttribute('x',x+dx);label.setAttribute('y',y+dy);
  label.setAttribute('text-anchor',dx<0?'end':'start');el('cities').append(label);
}
function drawPin(row,max,show){
  const point=document.createElementNS(ns,'circle');
  const known=row.value!==null, t=known?Math.sqrt(row.value/Math.max(max,1)):0;
  const [x,y]=row.xy;
  const attrs={cx:x,cy:y,r:known?5+8*t:3.3,fill:known?'hsl('+(43-36*t)+' 88% '+(69-31*t)+'%)':'#f6fafc',
    stroke:known?'#613b26':'#788da0','stroke-width':known?1.3:1,tabindex:0,role:'button','aria-label':row.name+' · '+show};
  for(const [k,v] of Object.entries(attrs))point.setAttribute(k,v);
  point.dataset.radius=attrs.r;
  const tip=document.createElementNS(ns,'title');tip.textContent=attrs['aria-label'];point.append(tip);
  const highlight=()=>{el('readout').textContent=attrs['aria-label'];};
  for(const ev of ['click','focus','pointerenter'])point.addEventListener(ev,highlight);
  point.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();highlight();}};
  el('pins').append(point);
}
function render(){
  const flights=el('layer').value==='flights',year=el('year').value,month=+el('periodSelect').value;
  const unit=flights?'Вылеты':'Пассажиры';
  const rows=atlas.airports.map(a=>{
    if(flights){
      const r=atlas.flights.find(f=>f.code===a.code&&f.year===year);
      return {...a,value:r?+r.departures:null,precision:'чел.',urls:r?[r.source_url]:[]};
    }
    const values=atlas.monthly[a.name]?.[year];
    const points=values?(month?[values[month]]:Object.values(values)):[];
    const precision=points.some(p=>p.precision.includes('более'))?'более':
      points.some(p=>p.precision!=='чел.')?'округлено':'чел.';
    return {...a,value:points.length?points.reduce((sum,p)=>sum+p.value,0):null,precision,
      urls:[...new Set(points.map(p=>p.url).filter(Boolean))]};
  }).sort((a,b)=>(b.value??-1)-(a.value??-1));
  const max=Math.max(0,...rows.map(r=>r.value??0));
  el('unit').textContent=unit;el('heading').textContent=(flights?'Самолётовылеты':'Пассажиропоток')+' · '+(year?(month?months[month-1]+' ':'')+year:'нет полного периода');
  el('scope').textContent=year?'Данные опубликованы для '+rows.filter(r=>r.value!==null).length+' из '+rows.length+' аэропортов'+(flights?' · вылеты за весь год':month?'':' · сумма 12 месяцев'):
    'Нет полного года для выбранного слоя. Выберите другой показатель или дополните набор данных.';
  el('pins').replaceChildren();el('cities').replaceChildren();el('mapRows').replaceChildren();el('readout').textContent='Выберите точку на карте или название в таблице.';
  rows.forEach(r=>{
    const show=r.value===null?'Нет данных':valueLabel(r)+' · '+unit.toLowerCase();
    drawPin(r,max,show);drawCity(r);
    const tr=el('mapRows').insertRow(),button=document.createElement('button');
    button.className='airport-link';button.textContent=r.name;button.onclick=()=>{camera.zoom=4;[camera.x,camera.y]=r.xy;updateCamera();el('readout').textContent=r.name+' · '+show;el('geo').scrollIntoView({block:'center'});};
    tr.insertCell().append(button);tr.insertCell().textContent=valueLabel(r);
    const cell=tr.insertCell();
    for(const url of r.urls){
      let source;
      try{source=new URL(url);}catch{continue;}
      if(!['http:','https:'].includes(source.protocol))continue;
      const link=document.createElement('a');link.href=source.href;link.target='_blank';link.rel='noopener noreferrer';
      link.textContent=r.urls.length>1?'Источник '+(cell.childElementCount+1):'Источник';cell.append(link,document.createTextNode(' '));
    }
    if(!cell.childElementCount)cell.textContent=r.value===null?'—':'Источник не указан';
  });
  updateCamera();
}
async function init(){
  try{
    const response=await fetch('/api/atlas');if(!response.ok)throw Error();atlas=await response.json();enableMapNavigation();resetLayer();
    el('layer').onchange=resetLayer;el('year').onchange=render;el('periodSelect').onchange=render;
  }catch{el('scope').textContent='Не удалось загрузить карту. Обновите страницу.';}
}
init();
