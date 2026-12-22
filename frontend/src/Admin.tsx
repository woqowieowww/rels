import {useEffect,useState,type FormEvent} from 'react';
import {TripEditor} from './TripEditor';
import {Action,Stack,Notice} from './ui';
import {api,carriageKinds,categories,local,type City} from './domain';

interface Entry {id?:number; name?:string; number?:string; email?:string; timezone?:string; role?:string; active?:boolean;
 status?:string; departure?:string; entity?:string; entity_id?:number; action?:string; created_at?:string; actor_id?:number;
 city_id?:number; aliases?:string[]; category?:string; branded?:boolean; sale_mode?:string; kind?:string;
 service_class?:string; services?:string[]; seats_per_group?:number; minimum?:number}
const titles={stations:'Станции',cities:'Города',trains:'Поезда',trips:'Рейсы',layouts:'Компоновки',users:'Пользователи',audit:'Аудит'};
type Section=keyof typeof titles;
const statuses:Record<string,string>={published:'Опубликован',draft:'Черновик',cancelled:'Отменён'};
const roles:Record<string,string>={customer:'Пассажир',cashier:'Кассир',admin:'Администратор',viewer:'Аналитик'};
const call=<T,>(path:string,body?:unknown)=>api<T>('/admin/'+path,body);
const pageSize=14;

export function Admin(){
 const [tab,setTab]=useState<Section>('stations'),[data,setData]=useState<Entry[]>([]),[cityList,setCityList]=useState<City[]>([]);
 const [editing,setEditing]=useState<Entry|null>(null),[tripEdit,setTripEdit]=useState<number|null|undefined>();
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[query,setQuery]=useState('');
 const [sort,setSort]=useState('default'),[page,setPage]=useState(0);
 const editable=tab==='cities'||tab==='stations'||tab==='trains';

 useEffect(()=>{
  let current=true;
  setData([]);setError('');setBusy(true);
  Promise.all([call<Entry[]>(tab),tab==='stations'?call<City[]>('cities'):Promise.resolve([])])
   .then(([entries,cities])=>{if(current){setData(entries);setCityList(cities);}})
   .catch(err=>{if(current)setError(err.message);})
   .finally(()=>{if(current)setBusy(false);});
  return()=>{current=false;};
 },[tab]);

 async function run(operation:()=>Promise<void>){
  setBusy(true);setError('');
  try{await operation();setData(await call<Entry[]>(tab));}
  catch(err){setError((err as Error).message);}
  finally{setBusy(false);}
 }

 function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const form=Object.fromEntries(new FormData(event.currentTarget));
  const aliases=String(form.aliases??'').split(',').map(alias=>alias.trim()).filter(Boolean);
  void run(async()=>{
   await call(tab,{id:editing?.id||undefined,name:form.name,aliases,number:form.number,category:form.category,
    timezone:form.timezone,city_id:form.city_id?Number(form.city_id):null,active:form.active==='on',branded:form.branded==='on'});
   setEditing(null);
  });
 }

 const label=(row:Entry)=>tab==='audit'?`${row.entity} № ${row.entity_id} · ${row.action}`:row.name||row.number||carriageKinds[row.kind||'']||'';
 function details(row:Entry){
  if(tab==='stations')return [cityList.find(city=>city.id===row.city_id)?.name,row.timezone,row.active?'Активна':'Архив'].filter(Boolean).join(' · ');
  if(tab==='cities')return row.aliases?.join(', ');
  if(tab==='trains')return `${row.number} · ${categories[row.category||'passenger']}${row.branded?' · Фирменный':''}`;
  if(tab==='trips')return `${local(row.departure)} · ${statuses[row.status||'']} · ${row.sale_mode==='unassigned'?'Без места':'Места по номерам'}`;
  if(tab==='audit')return `${local(row.created_at)} · ${row.actor_id?`сотрудник ${row.actor_id}`:'система'}`;
  if(tab==='layouts')return `${row.service_class} · ${row.seats_per_group} места в ряду или отсеке · ${row.services?.join(', ')||'Без дополнительных услуг'}`;
  return `${roles[row.role||'']} · ${row.active?'Активен':'Заблокирован'}`;
 }

 const term=query.trim().toLocaleLowerCase('ru');
 const filtered=data.filter(row=>[row.id,label(row),row.email,details(row)].join(' ').toLocaleLowerCase('ru').includes(term));
 if(sort==='name')filtered.sort((left,right)=>label(left).localeCompare(label(right),'ru'));
 if(sort==='id')filtered.sort((left,right)=>(right.id??0)-(left.id??0));
 const pages=Math.max(1,Math.ceil(filtered.length/pageSize));
 const current=Math.min(page,pages-1);
 const canAct=editable||tab==='trips'||tab==='users';

 return <Stack gap={2}>
  <h1>Администрирование</h1>
  <nav aria-label="Справочники">{Object.entries(titles).map(([key,title])=><Action key={key} pressed={tab===key} onClick={()=>{setTab(key as Section);setTripEdit(undefined);setEditing(null);setPage(0);setQuery('');setSort('default');}}>{title}</Action>)}</nav>
  <Stack direction="horizontal" gap={2} wrap="wrap" vAlign="end" className="filters">
   <label>Поиск<input type="search" value={query} onChange={event=>{setQuery(event.target.value);setPage(0);}}/></label>
   <label>Сортировка<select value={sort} onChange={event=>{setSort(event.target.value);setPage(0);}}><option value="default">По умолчанию</option><option value="name">По названию</option>{tab!=='layouts'&&<option value="id">Сначала новые</option>}</select></label>
   {editable&&<Action primary disabled={busy} onClick={()=>setEditing({id:0,active:true,timezone:'Europe/Moscow'})}>Создать</Action>}
   {tab==='trips'&&<Action primary disabled={busy} onClick={()=>setTripEdit(null)}>Создать рейс</Action>}
  </Stack>
  {busy&&<p role="status">Загружаем данные…</p>}{error&&<Notice error>{error}</Notice>}
  {tab==='trips'&&tripEdit!==undefined&&<TripEditor key={tripEdit??'new'} id={tripEdit??undefined} onClose={()=>{setTripEdit(undefined);void run(async()=>{});}}/>}
  {editing&&<form className="panel search" key={`${tab}:${editing.id}`} onSubmit={save}>
   <label>{tab==='trains'?'Название (если есть)':'Название'}<input name="name" required={tab!=='trains'} defaultValue={editing.name||''}/></label>
   {tab!=='trains'&&<label>Другие названия через запятую<input name="aliases" defaultValue={editing.aliases?.join(', ')}/></label>}
   {tab==='stations'&&<>
    <label>Город<select name="city_id" defaultValue={editing.city_id||''}><option value="">Не указан</option>{cityList.map(city=><option key={city.id} value={city.id}>{city.name}</option>)}</select></label>
    <label>Часовой пояс<input name="timezone" required defaultValue={editing.timezone}/></label>
    <label>Активна<input name="active" type="checkbox" defaultChecked={editing.active}/></label>
   </>}
   {tab==='trains'&&<>
    <label>Номер поезда<input name="number" required defaultValue={editing.number||''}/></label>
    <label>Категория<select name="category" defaultValue={editing.category||'passenger'}>{Object.entries(categories).map(([key,title])=><option key={key} value={key}>{title}</option>)}</select></label>
    <label>Фирменный<input name="branded" type="checkbox" defaultChecked={editing.branded}/></label>
   </>}
   <Action type="submit" primary busy={busy}>Сохранить</Action><Action onClick={()=>setEditing(null)}>Отменить</Action>
  </form>}
  {!busy&&!filtered.length&&<Notice>Записей по заданным условиям нет.</Notice>}
  {filtered.length>0&&<Stack className="table-scroll"><table>
   <caption>{titles[tab]} · {filtered.length}</caption><thead><tr>{tab!=='layouts'&&<th scope="col">№</th>}<th scope="col">Наименование</th><th scope="col">Параметры</th>{canAct&&<th scope="col">Действия</th>}</tr></thead>
   <tbody>{filtered.slice(current*pageSize,(current+1)*pageSize).map(row=><tr key={row.id??row.kind}>
    {tab!=='layouts'&&<td>{row.id}</td>}<th scope="row">{label(row)}{row.email&&<p className="muted">{row.email}</p>}</th><td>{details(row)}</td>
    {canAct&&<td>
     {editable&&<Action disabled={busy} onClick={()=>setEditing(row)}>Редактировать</Action>}
     {tab==='trips'&&<Stack direction="horizontal" wrap="wrap" gap={2}><Action onClick={()=>setTripEdit(row.id)}>Маршрут и состав</Action>
      {row.status==='published'&&<Action disabled={busy} onClick={()=>{if(confirm('Отменить рейс? Действующие билеты и брони блокируют отмену.'))void run(async()=>{await call(`trips/${row.id}/cancel`,{});});}}>Отменить рейс</Action>}
     </Stack>}
     {tab==='users'&&<form className="user-access" onSubmit={event=>{event.preventDefault();const fields=new FormData(event.currentTarget);if(confirm('Изменить роль и доступ пользователя?'))void run(async()=>{await call(`users/${row.id}`,{role:fields.get('role'),active:fields.get('active')==='on'});});}}>
      <label>Роль<select name="role" defaultValue={row.role}>{Object.entries(roles).map(([key,title])=><option key={key} value={key}>{title}</option>)}</select></label><label>Активен<input type="checkbox" name="active" defaultChecked={row.active}/></label><Action type="submit" busy={busy}>Сохранить доступ</Action>
     </form>}
    </td>}
   </tr>)}</tbody>
  </table></Stack>}
  {pages>1&&<Stack direction="horizontal" gap={2} vAlign="center"><Action disabled={current===0} onClick={()=>setPage(current-1)}>Назад</Action><p>{current+1} из {pages}</p><Action disabled={current+1===pages} onClick={()=>setPage(current+1)}>Дальше</Action></Stack>}
 </Stack>;
}
