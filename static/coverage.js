'use strict';
const $=id=>document.getElementById(id);
const months='Янв Фев Мар Апр Май Июн Июл Авг Сен Окт Ноя Дек'.split(' ');
const number=new Intl.NumberFormat('ru');
const params=new URLSearchParams(location.search);
let names=[],subset=[],series={},supplement={},requestId=0;
const years=()=>[+$('base').value,+$('target').value];
function selected(){
  if($('airport').value===':custom')return subset;
  return $('airport').value===':all'?names:[$('airport').value];
}
function period(key){
  const [a,b]=key.split('-').map(Number);
  if(a===b)return months[a-1];
  return a===1&&b===12?'Полный год':months[a-1]+' – '+months[b-1];
}
function value(row){
  const prefix=row.precision.includes('более')?'более ':row.precision==='чел.'?'':'≈ ';
  return prefix+number.format(row.value)+' пасс.';
}
function compareLink(key,title){
  const args=new URLSearchParams({base:$('base').value,target:$('target').value,airport:$('airport').value,mode:key});
  if($('airport').value===':custom')subset.forEach(name=>args.append('name',name));
  const link=document.createElement('a');link.href='index.html?'+args;link.textContent=title;
  link.title='Открыть сравнение за период';return link;
}
function sourceLine(parent,text,urls){
  const p=document.createElement('p');p.textContent=text+' ';
  for(const url of urls){
    try{
      const u=new URL(url);
      if(!['https:','http:'].includes(u.protocol)||u.username||u.password)continue;
      const a=document.createElement('a');a.href=u.href;a.textContent=u.hostname;a.target='_blank';a.rel='noopener noreferrer';p.append(a,' ');
    }catch{}
  }
  parent.append(p);
}
function draw(){
  const list=selected(),ys=years(),grid=$('grid'),refs=$('references');
  grid.replaceChildren();refs.replaceChildren();$('intervals').replaceChildren();
  const head=grid.createTHead().insertRow(),body=grid.createTBody(),counts=Array(12).fill(0),intervals=new Map();
  function heading(row,title){const th=document.createElement('th');th.textContent=title;row.append(th);return th;}
  heading(head,'Аэропорт');heading(head,'Год');
  for(const name of list){
    const pair=ys.map(y=>series[name][y]),details=document.createElement('details'),summary=document.createElement('summary');
    summary.textContent=name;details.append(summary);refs.append(details);
    ys.forEach((y,i)=>{
      const tr=body.insertRow();if(!i)heading(tr,name).rowSpan=2;
      heading(tr,String(y));
      months.forEach((month,j)=>{
        const key=(j+1)+'-'+(j+1),point=pair[i][key],cell=tr.insertCell(),sq=document.createElement('span');
        sq.className='sq '+(point?'yes':'no');sq.textContent=point?'✓':'−';
        sq.title=name+' · '+month+' '+y+' · '+(point?value(point):'Нет данных в наборе');
        sq.setAttribute('aria-label',sq.title);cell.append(sq);
        if(!i&&point&&pair[1][key])counts[j]++;
      });
      for(const [key,p] of Object.entries(pair[i])){
        if(p.calculated)continue;
        sourceLine(details,y+' · '+period(key)+' · '+value(p),p.urls);
        const [a,b]=key.split('-');
        if(a!==b){
          if(!intervals.has(key))intervals.set(key,0);
          if(!i&&pair[1][key]&&!pair[1][key].calculated)intervals.set(key,intervals.get(key)+1);
        }
      }
    });
    for(const r of supplement.alternatives.filter(r=>r.airport===name))
      sourceLine(details,'Альтернативная публикация · '+r.year+' · '+period(r.month_start+'-'+r.month_end)+' · '+value({value:+r.passengers,precision:r.precision})+' · '+r.note,[r.source_url]);
    for(const r of supplement.milestones.filter(r=>r.airport===name))
      sourceLine(details,r.publication_date+' · Достигнута отметка '+number.format(r.passengers_threshold)+' пасс.',[r.source_url]);
    if(details.children.length===1)details.append('Публикаций за выбранные годы в наборе нет.');
  }
  months.forEach((m,i)=>{
    const th=heading(head,'');const key=(i+1)+'-'+(i+1);
    if(list.some(n=>ys.some(y=>series[n][y][key])))th.append(compareLink(key,m));else th.append(m);
    const count=document.createElement('small');count.textContent=counts[i]+' из '+list.length;th.append(count);
  });
  for(const [key,count] of intervals)$('intervals').append(compareLink(key,period(key)+' · '+count+' из '+list.length));
  if(!intervals.size)$('intervals').textContent='В наборе нет опубликованных итогов за несколько месяцев для этого выбора.';
  $('status').textContent=list.length?'':'Аэропорты не выбраны.';
}
async function json(url){const r=await fetch(url);if(!r.ok)throw Error();return r.json();}
async function load(){
  const id=++requestId,args=new URLSearchParams({base:$('base').value,target:$('target').value});
  for(const key of ['grid','references','intervals'])$(key).replaceChildren();
  series={};$('status').textContent='Загрузка…';
  try{
    const values=await Promise.all([json('/api/overview?'+args),json('/api/publications?'+args)]);
    if(id!==requestId)return;
    [series,supplement]=values;draw();
  }catch{if(id===requestId)$('status').textContent='Не удалось загрузить публикации.';}
}
async function init(){
  const [catalogue,atlas]=await Promise.all([json('/api/catalogue'),json('/api/atlas')]);
  names=atlas.airports.map(a=>a.name).sort((a,b)=>a.localeCompare(b,'ru'));
  subset=names.filter(n=>params.getAll('name').includes(n));
  const scope=params.get('airport');
  $('airport').add(new Option('Все аэропорты',':all'));
  if(scope===':custom'&&subset.length<names.length)$('airport').add(new Option('Выбранная группа ('+subset.length+')',':custom'));
  for(const n of names)$('airport').add(new Option(n,n));
  if([...$('airport').options].some(o=>o.value===scope))$('airport').value=scope;
  const choices=[...new Set(names.flatMap(n=>catalogue[n]||[]))].sort((a,b)=>a-b);
  if(choices.length<2){$('status').textContent='Для сравнения нужны два года.';return;}
  for(const [i,key] of ['base','target'].entries()){
    for(const y of choices)$(key).add(new Option(y,y));
    $(key).value=choices.includes(+params.get(key))?params.get(key):choices.at(i-2);
    $(key).onchange=()=>{
      if(years()[0]===years()[1])$(i?'base':'target').value=choices.find(y=>y!==+$(key).value);
      load();
    };
  }
  if(years()[0]===years()[1])$('base').value=choices.find(y=>y!==+$('target').value);
  $('airport').onchange=()=>{if(Object.keys(series).length)draw();};load();
}
init().catch(()=>{$('status').textContent='Не удалось загрузить справочник.';});
