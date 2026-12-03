'use strict';
const $ = id => document.getElementById(id);
const months = 'янв фев мар апр май июн июл авг сен окт ноя дек'.split(' ');
const colors = ['#3158c8','#087e77'];
const num = new Intl.NumberFormat('ru', {maximumFractionDigits:1});
const pnum = new Intl.NumberFormat('ru', {minimumFractionDigits:1, maximumFractionDigits:1});
let atlas, fullYears = true;
let catalogue = {}, data, requestId = 0, expanded = false;
const years = () => ['base','target'].map(id=>$(id).value ? Number($(id).value) : null);
const period = (s,e) => s===1 && e===12 ? 'Полный год' : s===e ? months[s-1] : months[s-1]+' – '+months[e-1];
const label = mode => mode==='months' ? 'По месяцам' : period(...mode.split('-').map(Number));
const approx = p => p.precision !== 'чел.';
const fmt = p => (p.precision.includes('более')?'более ':approx(p)?'≈ ':'')+num.format(p.value);
const signed = (n, f=num) => (n>0?'+':'')+f.format(n);
function change(row, percent) {
  const n = percent ? row.pct : row.diff;
  if(n===null) return '—';
  return (row.totals.some(approx)?'≈ ':'')+signed(n, percent?pnum:num)+(percent?'%':' пасс.');
}
function options(id, values, selected, names=String) {
  $(id).replaceChildren(...values.map(v=>new Option(names(v),v)));
  if(values.map(String).includes(String(selected))) $(id).value=selected;
}
function monthList(ms){
  if(!ms.length) return 'нет';
  return ms.length>1 && ms.at(-1)-ms[0]+1===ms.length ? period(ms[0],ms.at(-1)) : ms.map(m=>months[m-1]).join(', ');
}
function setYears(preserve=false,previous=preserve?years():[]){
  const available=fullYears?atlas.years:groupView()?[...new Set(atlas.airports.flatMap(a=>catalogue[a.name]??[]))].sort((a,b)=>a-b):catalogue[$('airport').value]??[];
  let choices=available;
  if(!fullYears){
    const fallback=available.length<2 ? atlas.airports.flatMap(a=>catalogue[a.name]??[]) : [];
    choices=[...new Set([...available,...fallback,...previous.filter(y=>y!==null)])].sort((a,b)=>a-b);
  }
  const base=previous[0]??available.at(-2)??available[0]??choices[0];
  const target=previous[1]??(available.length>1?available.at(-1):choices.find(y=>y!==base));
  const name=y=>String(y)+(!fullYears&&!available.includes(y)?' · нет данных':'');
  options('base',choices,base,name);options('target',choices,target,name);
  for(const id of ['base','target'])$(id).disabled=choices.length<2;
}
function svg(tag, attrs, content) {
  const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs)) n.setAttribute(k,v);
  if(content!==undefined)n.textContent=content;
  return n;
}
function chart(){
  if(!data?.selected)return;
  const box=$('chart');box.replaceChildren();
  $('chartDetail').textContent='';
  if(data.mode!=='months'){
    const max=Math.max(1,...data.selected.totals.map(p=>p.value));
    data.selected.totals.forEach((p,i)=>{
      const line=document.createElement('div'),bar=document.createElement('i'),year=document.createElement('b');
      line.className='singlebar'; year.textContent=years()[i];bar.style.background=colors[i];bar.style.width=p.value/max*100+'%';
      line.append(year,bar);box.append(line);
    });return;
  }
  const w=Math.max(275,box.clientWidth),h=210,left=48,right=w-16,bottom=180;
  const plot=svg('svg',{viewBox:'0 0 '+w+' '+h,role:'group','aria-label':'Пассажиры по сопоставимым месяцам'});
  const max=Math.max(1,...data.points.flat().map(p=>p.value));
  const x=m=>left+(right-left)*(m-1)/11,y=v=>bottom-(bottom-15)*v/max;
  for(let i=0;i<=4;i++){
    const v=max*i/4,py=y(v);
    plot.append(svg('line',{x1:left,x2:right,y1:py,y2:py,stroke:'#dde6f1'}),svg('text',{x:left-5,y:py+4,'text-anchor':'end','font-size':11,fill:'#53657d'},new Intl.NumberFormat('ru',{notation:'compact',maximumFractionDigits:1}).format(v)));
  }
  months.forEach((m,i)=>{if(w>450||i%2===0)plot.append(svg('text',{x:x(i+1),y:202,'text-anchor':'middle','font-size':12,fill:'#53657d'},m));});
  data.points.forEach((rows,i)=>{
    let prev=null;
    for(const p of rows){
      if(prev && prev.start===p.start-1)plot.append(svg('line',{x1:x(prev.start),y1:y(prev.value),x2:x(p.start),y2:y(p.value),stroke:colors[i],'stroke-width':2.6}));
      const tip=months[p.start-1]+' '+p.year+' · '+fmt(p)+' пасс.';
      const dot=svg('circle',{cx:x(p.start),cy:y(p.value),r:4,fill:colors[i],stroke:'white',tabindex:0,class:'chart-point','aria-label':tip});
      dot.append(svg('title',{},tip));for(const ev of ['focus','click','pointerenter'])dot.addEventListener(ev,()=>{$('chartDetail').textContent=tip;});
      plot.append(dot);prev=p;
    }
  });box.append(plot);
}
const ALL=':all', CUSTOM=':custom';
const groupView=()=>[ALL,CUSTOM].includes($('airport').value);
const checked=new Set();
function selectedNames(){
  return $('airport').value===CUSTOM ? [...checked] : atlas.airports.map(a=>a.name);
}
function initPicker(names){
  for(const name of names){
    const box=document.createElement('input'), text=document.createElement('label');
    box.type='checkbox';box.value=name;
    box.onchange=()=>{
      if(box.checked)checked.add(name);else checked.delete(name);
      if(data?.overview)renderGroup($('mode').value);
    };
    text.append(box,name);$('checks').append(text);
  }
}
let sortOrder='1-desc';
function updateHeaders(){
  for(const button of document.querySelectorAll('.sort-head')){
    const column=button.dataset.column;
    const [active,direction]=sortOrder.split('-');
    const th=button.closest('th');
    if(active===column)th.setAttribute('aria-sort',direction==='asc'?'ascending':'descending');
    else th.removeAttribute('aria-sort');
    const next=nextSort(column).endsWith('-asc')?'по возрастанию':'по убыванию';
    button.title=button.textContent.trim()+' · сортировать '+next;
    button.setAttribute('aria-label',button.title);
  }
}
function nextSort(column){
  const ascending=sortOrder.startsWith(column+'-')?sortOrder.endsWith('-desc'):column==='name';
  return column+(ascending?'-asc':'-desc');
}
function visibleRows(){
  const query=$('search').value.toLocaleLowerCase('ru').trim();
  const [column,direction]=sortOrder.split('-');
  const list=data.ranking.filter(r=>r.name.toLocaleLowerCase('ru').includes(query));
  return list.sort((a,b)=>{
    const alpha=a.name.localeCompare(b.name,'ru');
    if(column==='name')return direction==='asc'?alpha:-alpha;
    const left=column==='pct'?a.pct:a.totals[column]?.value;
    const right=column==='pct'?b.pct:b.totals[column]?.value;
    if(left==null||right==null)return Number(left==null)-Number(right==null)||alpha;
    return (left-right)*(direction==='asc'?1:-1)||alpha;
  });
}
function renderGroup(preferred){
  const names=selectedNames(),ys=years(),series=data.overview;
  const periods=new Set(['1-12']);
  for(const name of names)for(const year of ys)
    for(const key of Object.keys(series[name][year]))periods.add(key);
  const ordered=[...periods].sort((a,b)=>{
    if(a===b)return 0;
    if(a==='1-12'||b==='1-12')return a==='1-12'?-1:1;
    const [as,ae]=a.split('-').map(Number),[bs,be]=b.split('-').map(Number);
    return as-bs||ae-be;
  });
  options('mode',ordered,periods.has(preferred)?preferred:'1-12',label);
  const mode=$('mode').value;
  data.mode=mode;
  data.ranking=names.map(name=>{
    const totals=ys.map(y=>series[name][y][mode]??null);
    let pct=null;
    if(totals.every(p=>p&&!p.precision.includes('более'))&&totals[0].value)
      pct=100*(totals[1].value-totals[0].value)/totals[0].value;
    return {name,totals,pct};
  });
  $('mode').disabled=!names.length;
  $('rating').hidden=false;$('rank0').textContent=ys[0];$('rank1').textContent=ys[1];
  $('rankScope').textContent=label(mode)+' · аэропортов: '+names.length+' · с данными за оба года: '+data.ranking.filter(r=>r.totals.every(Boolean)).length;
  $('status').textContent=names.length?'':'Отметьте аэропорты для сравнения.';

  ranking();
}

let showAllContributions=false;
function contributions(movers,total){
  const box=$('contributions'),button=$('allContributions');
  const ordered=[...movers].sort((a,b)=>Math.abs(b.diff)-Math.abs(a.diff)||a.name.localeCompare(b.name,'ru'));
  const max=Math.abs(ordered[0]?.diff)||1;
  box.replaceChildren();
  for(const row of showAllContributions?ordered:ordered.slice(0,5)){
    const line=document.createElement('div'),name=document.createElement('button');
    const scale=document.createElement('span'),bar=document.createElement('i'),value=document.createElement('span');
    line.className='contribution';name.className='airport-link';name.textContent=row.name;
    name.onclick=()=>openAirport(row.name,data.mode==='1-12'?'months':data.mode);
    scale.className='contribution-scale';scale.setAttribute('aria-hidden','true');
    bar.className=row.diff<0?'loss':'gain';bar.style.width=(50*Math.abs(row.diff)/max)+'%';
    value.textContent=change(row,false);
    if(total.diff!==0){
      const prefix=total.totals.some(approx)?'≈ ':'';
      value.textContent+=' · '+prefix+pnum.format(100*row.diff/total.diff)+' %';
    }
    scale.append(bar);line.append(name,scale,value);box.append(line);
  }
  if(ordered.length){
    const note=document.createElement('small');
    note.textContent=total.diff?'Доля = изменение аэропорта / суммарное изменение выборки × 100 %.':'Суммарное изменение равно нулю. Доля не определена.';
    box.append(note);
  }
  button.hidden=ordered.length<=5;button.setAttribute('aria-expanded',String(showAllContributions));
  button.textContent=showAllContributions?'Свернуть вклады':'Показать все вклады ('+ordered.length+')';
}
let currentDraft='';
function groupSummary(rows){
  const paired=rows.filter(r=>r.totals.every(Boolean));
  const measured=paired.filter(r=>r.totals.every(p=>!p.precision.includes('более')));
  const ys=years();
  $('groupScope').textContent=label(data.mode)+' · в расчёте '+measured.length+' из '+rows.length+
    ' аэропортов · без пары: '+(rows.length-paired.length)+' · с нижней границей: '+(paired.length-measured.length);
  const sums=ys.map((year,i)=>{
    $('groupYear'+i).textContent='Пассажиры · '+year;
    const total={value:0,precision:'чел.'};
    for(const row of measured){
      total.value+=row.totals[i].value;
      if(approx(row.totals[i]))total.precision='округлено';
    }
    $('groupValue'+i).textContent=measured.length?fmt(total):'—';
    return total;
  });
  const diff=sums[1].value-sums[0].value;
  const combined={totals:sums,diff,pct:sums[0].value?100*diff/sums[0].value:null};
  $('groupDelta').textContent=measured.length?change(combined,false)+' · '+change(combined,true):'—';
  const movers=measured.map(r=>({...r,diff:r.totals[1].value-r.totals[0].value}))
    .sort((a,b)=>b.diff-a.diff||a.name.localeCompare(b.name,'ru'));
  const facts=[label(data.mode)+', '+ys[0]+' и '+ys[1]+' годы. В расчёт вошли '+measured.length+' из '+rows.length+' аэропортов текущего среза.'];
  if(measured.length){
    facts.push('Пассажиропоток: '+fmt(sums[0])+' и '+fmt(sums[1])+' пасс. соответственно. Изменение: '+change(combined,false)+
      (combined.pct===null?' (процент не определён при нулевой базе).':' ('+change(combined,true)+').'));
  }
  if(rows.length>paired.length)facts.push('Без пары наблюдений: '+(rows.length-paired.length)+'.');
  if(paired.length>measured.length)facts.push('Пар с нижней границей: '+(paired.length-measured.length)+'.');
  const leader=movers[0];
  if(leader?.diff>0)facts.push('Наибольший прирост: '+leader.name+', '+change(leader,false)+'.');
  const draft=facts.join(' ');
  if(draft!==currentDraft && $('briefText').value)$('briefStatus').textContent='Проверьте текст перед копированием: параметры среза изменились.';
  currentDraft=draft;
  contributions(movers,combined);
  const messages=[];
  for(const [title,row] of [['Наибольший прирост',movers[0]],['Наибольшее снижение',movers.at(-1)]]){
    if(row && (title==='Наибольший прирост'?row.diff>0:row.diff<0))
      messages.push(title+' — '+row.name+' ('+change(row,false)+')');
  }
  $('groupDrivers').textContent=messages.join('. ') || (measured.length?'Пассажиропоток сопоставимых аэропортов не изменился.':'Для оценки изменения нужны числовые значения за оба года.');
}
function ranking(){
  updateHeaders();
  const list=visibleRows(), group=Boolean(data.overview);
  const max=group?Math.max(1,...list.flatMap(row=>row.totals.map(p=>p?.value??0))):1;
  $('groupSummary').hidden=!group;
  if(group){$('download').disabled=!list.length;groupSummary(list);}
  $('rows').replaceChildren();
  for(const r of group||expanded?list:list.slice(0,10)){
    const row=$('rows').insertRow(), button=document.createElement('button');button.className='airport-link';button.textContent=r.name;
    button.onclick=()=>openAirport(r.name,data.mode);row.insertCell().append(button);
    r.totals.forEach((p,i)=>{
      const cell=row.insertCell();cell.textContent=p?fmt(p):'Нет данных';
      if(group&&p){
        const bar=document.createElement('span');bar.className='group-bar';
        bar.style.background=colors[i];bar.style.width=100*p.value/max+'%';cell.append(bar);
      }
    });
    const deltaCell=row.insertCell();deltaCell.textContent=change(r,true);
    if(r.pct>0)deltaCell.className='delta-positive';
    if(r.pct<0)deltaCell.className='delta-negative';
  }
  if(!list.length){const cell=$('rows').insertRow().insertCell();cell.colSpan=4;cell.textContent='Совпадений нет';}
  $('more').hidden=group||list.length<=10;$('more').textContent=expanded?'Свернуть':'Показать все';
}
const bookmarkKey='aeropotok.view.v1';
function initBookmarks(open){
  const prefix='aeropotok.bookmark.';
  function records(){
    const result=[];
    for(const key of Object.keys(localStorage)){
      if(key!==bookmarkKey&&!key.startsWith(prefix))continue;
      const raw=JSON.parse(localStorage.getItem(key));
      const item=key===bookmarkKey?{name:'Мой сохранённый срез',view:raw}:raw;
      if(item?.name&&typeof item.view?.full==='boolean')result.push({key,...item});
    }
    return result.sort((a,b)=>a.name.localeCompare(b.name,'ru'));
  }
  function action(label,handler){
    const button=document.createElement('button');button.type='button';button.textContent=label;
    button.onclick=()=>{try{handler();}catch{message('Не удалось изменить сохранённые срезы.');}};
    return button;
  }
  function message(text){$('viewMessage').textContent=text;}
  function write(key,name,view){
    name=name.trim();
    if(!name||name.length>80){message('Введите название длиной от 1 до 80 символов.');return false;}
    if(records().some(r=>r.key!==key&&r.name.localeCompare(name,'ru',{sensitivity:'base'})===0)){
      message('Это название уже занято.');return false;
    }
    const target=key&&key!==bookmarkKey?key:prefix+crypto.randomUUID();
    localStorage.setItem(target,JSON.stringify({name,view}));
    if(key===bookmarkKey)localStorage.removeItem(key);
    renderList();return true;
  }
  function renderList(){
    const list=$('viewList');list.replaceChildren();
    const items=records();$('viewCount').textContent='('+items.length+')';
    if(!items.length)list.textContent='Сохранённых срезов пока нет.';
    for(const item of items){
      const row=document.createElement('div');row.className='saved-row';
      const load=action(item.name,()=>{open(item.view);message('Открыт срез «'+item.name+'».');});
      load.title='Открыть срез «'+item.name+'»';
      const rename=action('Переименовать',()=>{
        const name=prompt('Новое название среза',item.name);
        if(name!==null&&write(item.key,name,item.view))message('Срез переименован.');
      });
      const remove=action('Удалить',()=>{
        if(confirm('Удалить срез «'+item.name+'»?')){
          localStorage.removeItem(item.key);renderList();message('Срез удалён.');
        }
      });
      row.append(load,rename,remove);list.append(row);
    }
  }
  $('viewForm').onsubmit=event=>{
    event.preventDefault();
    if($('saveView').disabled)return;
    try{
      if(write(null,$('viewName').value,snapshot())){
        $('viewName').value='';message('Срез сохранён.');
      }
    }catch{message('Браузер не разрешил сохранить срез.');}
  };
  function reload(){
    try{renderList();}catch{message('Сохранённые срезы недоступны.');}
  }
  window.addEventListener('storage',reload);reload();
}

let previousGroup=null;
function snapshot(){
  return {airport:$('airport').value,full:fullYears,years:years(),mode:data?.mode,
    names:[...checked],query:$('search').value,sort:sortOrder,all:showAllContributions};
}
function openAirport(name,mode){
  if(groupView())previousGroup=snapshot();
  $('backView').hidden=!previousGroup;
  $('airport').value=name;setYears(true);refresh(mode);
  $('overview').scrollIntoView();
}
function clearReturn(){
  previousGroup=null;$('backView').hidden=true;
}
function sourceURL(value){
  if(typeof value!=='string'||!/^https?:\/\//i.test(value.trim()))return '';
  try{
    const url=new URL(value.trim());
    return ['http:','https:'].includes(url.protocol)&&url.hostname&&!url.username&&!url.password ? url.href : '';
  }catch{return '';}
}
function entry(parent, description, url){
  const p=document.createElement('p');p.className='entry';p.textContent=description;
  const href=sourceURL(url);
  if(href){const a=document.createElement('a');a.href=href;a.target='_blank';a.rel='noopener noreferrer';a.textContent=new URL(href).hostname;p.append(a);}
  $(parent).append(p);
}
function render(){
  const ys=years(), selected=data.selected;
  $('results').hidden=!selected;$('rating').hidden=!selected;
  options('mode',data.options,data.mode,label);$('mode').disabled=!data.mode;
  $('unmatched').hidden=Boolean(selected);
  if(!selected){
    $('availableRows').replaceChildren();
    for(const r of data.available.flat())entry('availableRows',r.year+' · '+period(r.start,r.end)+' · '+fmt(r)+' пасс.',r.url);
    if(!data.available.flat().length)$('availableRows').textContent='За выбранные годы наблюдений для этого аэропорта нет.';
    $('status').textContent='У выбранных лет нет общего опубликованного периода. Выберите другую пару лет, период или аэропорт.';return;}
  $('status').textContent='';
  const caption=data.mode==='months'?monthList(data.months):label(data.mode);
  document.querySelectorAll('.period').forEach(el=>el.textContent=caption);
  $('legend').replaceChildren();
  ys.forEach((y,i)=>{
    $('label'+i).textContent='Пассажиры · '+y;$('rank'+i).textContent=y;$('value'+i).textContent=fmt(selected.totals[i]);
    const key=document.createElement('span');key.className='key';key.style.setProperty('--series',colors[i]);key.textContent=y;$('legend').append(key);
  });
  $('percent').textContent=change(selected,true);$('diff').textContent=selected.diff===null?'Источник указывает нижнюю границу':change(selected,false)+(selected.pct===null?' · нулевая база':'');
  $('chartTitle').textContent=$('airport').value;$('scope').textContent=data.mode==='months'?'Сопоставлено месяцев: '+data.months.length+' из 12':'Пассажиры за период · '+caption;
  $('basis').textContent='Расчёт карточек: '+data.basis.toLowerCase()+' · '+caption;
  $('rankScope').textContent=caption+' · аэропортов с данными за оба года: '+data.ranking.length;
  $('formula').replaceChildren();
  selected.totals.forEach((p,i)=>{
    entry('formula',ys[i]+' · '+caption+' · '+fmt(p)+' пасс.',p.url);
    if(!p.year)for(const item of data.points[i])entry('formula',period(item.start,item.end)+' · '+fmt(item),item.url);
  });
  const [left,right]=selected.totals;
  if(selected.diff===null)entry('formula','Одна из публикаций задаёт нижнюю границу. Точное изменение определить нельзя.');
  else {
    entry('formula',num.format(right.value)+' − '+num.format(left.value)+' = '+change(selected,false));
    entry('formula',left.value ? num.format(selected.diff)+' / '+num.format(left.value)+' × 100 = '+change(selected,true) : 'Процент не определён при нулевой базе.');
  }
  const comparable=data.mode==='months' ? data.points[0].map((p,i)=>[p,data.points[1][i]]).filter(pair=>pair.every(p=>!p.precision.includes('более'))) : [];
  $('insight').hidden=comparable.length<2;
  if(comparable.length>=2){
    const [a,b]=comparable.reduce((best,next)=>Math.abs(next[1].value-next[0].value)>Math.abs(best[1].value-best[0].value)?next:best);
    $('insight').textContent='Наибольшее изменение среди месяцев с числовой оценкой: '+months[a.start-1]+' · '+change({totals:[a,b],diff:b.value-a.value},false);
  }
  $('monthlyDetail').hidden=data.mode!=='months';
  $('monthlyRows').replaceChildren();
  if(data.mode==='months'){
    ys.forEach((year,i)=>{$('my'+i).textContent=year;});
    months.forEach((name,i)=>{
      const row=$('monthlyRows').insertRow();row.insertCell().textContent=name;
      const pair=data.available.map(items=>items.find(p=>p.start===i+1 && p.end===i+1));
      for(const p of pair)row.insertCell().textContent=p?fmt(p):'Нет данных';
      let diff='—';
      if(pair.every(p=>p && !p.precision.includes('более'))){
        diff=change({totals:pair,diff:pair[1].value-pair[0].value},false);
      }
      row.insertCell().textContent=diff;
    });
  }
  chart();ranking();$('download').disabled=false;
}
async function refresh(mode=''){
  const id=++requestId,[base,target]=years();$('saveView').disabled=true;$('viewMessage').textContent='';$('results').hidden=true;$('download').disabled=true;$('mode').disabled=true;$('status').textContent='Загрузка…';
  $('rating').hidden=true;$('picker').hidden=$('airport').value!==CUSTOM;

  data=null;$('unmatched').hidden=true;
  if(fullYears&&atlas.years.length<2){
    options('mode',[]);
    $('status').textContent='Для сравнения нужны два года с 12 месяцами у каждого из 20 аэропортов. Перейдите в «Все доступные периоды», чтобы сравнить архивные данные.';
    return;
  }
  if(base===null||target===null||base===target){
    options('mode',[]);
    $('status').textContent='Для сравнения нужны данные за два разных года. В архиве пока недостаточно лет.';
    return;
  }
  try{
    const group=groupView();
    const res=await fetch((group?'/api/overview?':'/api/compare?')+new URLSearchParams({airport:$('airport').value,base,target,mode,sample:20}));
    const json=await res.json();if(id!==requestId)return;if(!res.ok)throw Error(json.error);expanded=false;
    if(group){data={overview:json};renderGroup(mode);}else{data=json;render();}
    $('saveView').disabled=false;
  }catch(e){if(id===requestId)$('status').textContent=e.message;}
}
function download(){
  if($('download').disabled)return;
  if(data?.overview){
    const [start,end]=data.mode.split('-');
    const rows=[['Аэропорт','Год','С месяца','По месяц','Пассажиры','Точность','Источники']];
    for(const r of visibleRows())r.totals.forEach((p,i)=>rows.push([r.name,years()[i],start,end,p?.value??'',p?.precision??'Нет данных',p?.urls.map(sourceURL).filter(Boolean).join(' | ')??'']));
    saveCSV(rows);return;
  }
  if(!data?.selected)return;
  const airport=$('airport').value,ys=years();
  const rows=[['Аэропорт','Год','С месяца','По месяц','Пассажиры','Точность','Источник','Показатель','Месяцы']];
  data.points.flat().forEach(p=>rows.push([airport,p.year,p.start,p.end,p.value,p.precision,sourceURL(p.url),'График','']));
  const contiguous=data.months.length>0&&data.months.at(-1)-data.months[0]+1===data.months.length;
  data.selected.totals.forEach((p,i)=>rows.push([airport,ys[i],p.start??(contiguous?data.months[0]:''),p.end??(contiguous?data.months.at(-1):''),p.value,p.precision,sourceURL(p.url),data.basis,p.start===undefined?data.months.join(', '):'']));
  saveCSV(rows);
}
function saveCSV(rows){
  const csv=rows.map(r=>r.map(s=>'"'+String(s).replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"').join(';')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='aeropotok-'+years().join('-')+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function reset(){
  clearReturn();showAllContributions=false;checked.clear();for(const box of $('checks').querySelectorAll('input'))box.checked=false;
  sortOrder='1-desc';
  $('airport').value=ALL;$('search').value='';$('full').click();
}
async function init(){
  try{
    const responses=await Promise.all(['/api/catalogue','/api/atlas'].map(path=>fetch(path)));
    if(responses.some(r=>!r.ok))throw Error('Ошибка загрузки справочника');
    [catalogue,atlas]=await Promise.all(responses.map(r=>r.json()));
    const names=atlas.airports.map(a=>a.name).sort((a,b)=>a.localeCompare(b,'ru'));
    options('airport',[ALL,CUSTOM,...names],ALL,v=>v===ALL?'Все аэропорты':v===CUSTOM?'Выбрать несколько…':v);initPicker(names);
    function scope(full,saved=null){
      fullYears=full;
      $('full').setAttribute('aria-pressed',String(full));$('archive').setAttribute('aria-pressed',String(!full));
      const archiveYears=[...new Set(atlas.airports.flatMap(a=>catalogue[a.name]??[]))].sort((a,b)=>a-b);
      $('sampleInfo').textContent=full ? (atlas.years.length>=2?'Все 12 месяцев у каждого из 20 аэропортов · '+atlas.years.join(', '):'Недостаточно полных лет для сравнения · доступно: '+(atlas.years.join(', ')||'нет')) : 'Та же выборка · доступные месяцы и итоги'+(archiveYears.length?' за '+archiveYears.join(', ')+' годы':': наблюдений пока нет');
      if(saved){
        const airport=saved.airport;
        $('airport').value=[ALL,CUSTOM,...names].includes(airport)?airport:ALL;
        checked.clear();
        for(const box of $('checks').querySelectorAll('input')){
          box.checked=Array.isArray(saved.names)&&saved.names.includes(box.value);
          if(box.checked)checked.add(box.value);
        }
        $('search').value=saved.query||'';showAllContributions=saved.all===true;
        const validYears=full?atlas.years:archiveYears;
        const pair=saved.years;
        setYears(false,Array.isArray(pair)&&pair.length===2&&pair[0]!==pair[1]&&pair.every(y=>validYears.includes(y))?pair:[]);
        const order={az:'name-asc',za:'name-desc'}[saved.sort]||saved.sort;
        sortOrder=/^(name|0|1|pct)-(asc|desc)$/.test(order)?order:'1-desc';
        refresh(saved.mode);
      }else{setYears();refresh();}
    }
    $('full').onclick=()=>scope(true);$('archive').onclick=()=>scope(false);
    $('backView').onclick=()=>{
      const view=previousGroup;clearReturn();
      if(view)scope(view.full,view);
    };
    initBookmarks(view=>{clearReturn();scope(view.full,view);});
    const params=new URLSearchParams(location.search);
    if(params.has('mode'))scope(false,{airport:params.get('airport')||ALL,names:params.getAll('name'),years:[+params.get('base'),+params.get('target')],mode:params.get('mode')});
    else scope(true);
    $('matrixLink').onclick=()=>{
      const [base,target]=years(),params=new URLSearchParams({base,target,airport:$('airport').value});
      if(groupView()&&data?.ranking){
        params.set('airport',CUSTOM);
        visibleRows().forEach(r=>params.append('name',r.name));
      }
      $('matrixLink').href='coverage.html?'+params;
    };
  }catch(e){$('status').textContent=e.message;return;}
  for(const button of document.querySelectorAll('.sort-head')){
    button.onclick=()=>{sortOrder=nextSort(button.dataset.column);ranking();};
  }
  $('buildBrief').onclick=()=>{
    if($('briefText').value&&$('briefText').value!==$('briefText').defaultValue&&!confirm('Заменить отредактированный текст текущими показателями?'))return;
    $('briefText').defaultValue=currentDraft;$('briefText').value=currentDraft;$('briefStatus').textContent='';
  };
  $('copyBrief').onclick=async()=>{
    if(!$('briefText').value)return;
    try{await navigator.clipboard.writeText($('briefText').value);$('briefStatus').textContent='Текст скопирован.';}
    catch{$('briefText').select();$('briefStatus').textContent='Текст выделен для копирования.';}
  };
  $('allContributions').onclick=()=>{showAllContributions=!showAllContributions;ranking();};
  $('airport').onchange=()=>{clearReturn();const mode=data?.mode??'';setYears(true);refresh(mode);};
  for(const id of ['base','target'])$(id).onchange=()=>{if(years()[0]===years()[1]){const other=$(id==='base'?'target':'base'),option=[...other.options].find(o=>o.value!==$(id).value);if(option)other.value=option.value;}refresh();};
  $('mode').onchange=()=>data?.overview?renderGroup($('mode').value):refresh($('mode').value);$('reset').onclick=reset;$('search').oninput=()=>{if(data?.ranking)ranking();};$('more').onclick=()=>{expanded=!expanded;ranking();};$('download').onclick=download;
  new ResizeObserver(()=>{if(data?.selected)chart();}).observe($('chart').parentElement);
}
init();
