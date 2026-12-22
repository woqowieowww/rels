import {useEffect,useState,type FormEvent} from 'react';
import {api,type Station} from './domain';
import {Action,Notice,Stack} from './ui';

interface Route {id:number;name:string;active:boolean}
interface RouteStop {station_id:number;km:number;arrival_minutes:number;departure_minutes:number}
interface RouteForm {id?:number;name:string;active:boolean;stops:RouteStop[]}
const blankStop=():RouteStop=>({station_id:0,km:0,arrival_minutes:0,departure_minutes:0});
const fields=[['km','Расстояние, км'],['arrival_minutes','Прибытие, мин'],['departure_minutes','Отправление, мин']] as const;

export function Routes(){
 const [routes,setRoutes]=useState<Route[]>([]),[stations,setStations]=useState<Station[]>([]),[trains,setTrains]=useState<{id:number;number:string;name:string}[]>([]);
 const [edit,setEdit]=useState<RouteForm|null>(null),[generation,setGeneration]=useState<Route|null>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[search,setSearch]=useState('');
 const call=<T,>(path:string,body?:unknown)=>api<T>(`/admin/${path}`,body);

 async function run(operation:()=>Promise<void>){
  setBusy(true);setError('');setNotice('');
  try{await operation();}
  catch(err){setError((err as Error).message);}
  finally{setBusy(false);}
 }

 async function loadRoutes(){setRoutes(await call<Route[]>('routes'));}

 useEffect(()=>{void run(async()=>{
  const [catalog,stationList,trainList]=await Promise.all([call<Route[]>('routes'),call<Station[]>('stations'),call<typeof trains>('trains')]);
  setRoutes(catalog);setStations(stationList);setTrains(trainList);
 });},[]);

 function updateStop(index:number,update:Partial<RouteStop>){
  setEdit(current=>current?{...current,stops:current.stops.map((stop,i)=>i===index?{...stop,...update}:stop)}:null);
 }

 function saveRoute(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  void run(async()=>{await call('routes',edit);setEdit(null);await loadRoutes();setNotice('Маршрут сохранён.');});
 }

 function generateTrip(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!generation)return;
  const data=new FormData(event.currentTarget);
  const sale_mode=data.get('sale_mode');
  void run(async()=>{
   const trip=await call<{id:number}>(`routes/${generation.id}/generate`,{
    train_id:Number(data.get('train')),start:data.get('start'),status:data.get('status'),sale_mode,
    ...(sale_mode==='unassigned'?{cars:[]}:{}),
   });
   setGeneration(null);setNotice(`Рейс № ${trip.id} создан. Управление расписанием и составом доступно в разделе «Рейсы».`);
  });
 }

 const visible=routes.filter(route=>route.name.toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru')));
 return <section><Stack gap={2}>
  <h1>Шаблоны маршрутов</h1>
  <Stack direction="horizontal" wrap="wrap" vAlign="end" gap={2} className="filters">
   <label>Маршрут<input type="search" value={search} onChange={event=>setSearch(event.target.value)}/></label>
   <Action primary disabled={busy} onClick={()=>{setGeneration(null);setEdit({name:'',active:true,stops:[blankStop(),blankStop()]});}}>Создать маршрут</Action>
  </Stack>
  {error&&<Notice error>{error}</Notice>}{notice&&<Notice>{notice}</Notice>}{busy&&<p role="status">Обновляем маршруты…</p>}
  {edit&&<form className="panel" onSubmit={saveRoute}>
   <label>Название маршрута<input required value={edit.name} onChange={event=>setEdit({...edit,name:event.target.value})}/></label>
   <p className="muted">Время указывается в минутах от начала маршрута. Для использованного шаблона создайте новую версию.</p>
   {edit.stops.map((stop,i)=><fieldset key={i}>
    <legend>Остановка {i+1}</legend>
    <label>Станция<select required value={stop.station_id||''} onChange={event=>updateStop(i,{station_id:Number(event.target.value)})}>
     <option value="">Выберите станцию</option>{stations.map(station=><option key={station.id} value={station.id}>{station.name}</option>)}
    </select></label>
    {fields.map(([key,title])=><label key={key}>{title}<input type="number" required min={0} value={stop[key]} onChange={event=>updateStop(i,{[key]:Number(event.target.value)})}/></label>)}
    <Action disabled={edit.stops.length<=2} onClick={()=>setEdit({...edit,stops:edit.stops.filter((_,index)=>index!==i)})}>Убрать остановку</Action>
   </fieldset>)}
   <Stack direction="horizontal" wrap="wrap" gap={2}><Action disabled={edit.stops.length>=100} onClick={()=>setEdit({...edit,stops:[...edit.stops,blankStop()]})}>Добавить остановку</Action><Action primary type="submit" busy={busy}>Сохранить маршрут</Action><Action onClick={()=>setEdit(null)}>Закрыть</Action></Stack>
  </form>}
  {generation&&<form className="panel" onSubmit={generateTrip}>
   <h2>Рейс по маршруту {generation.name}</h2>
   <Stack direction="horizontal" wrap="wrap" vAlign="end" gap={2} className="filters">
    <label>Поезд<select name="train" required><option value="">Выберите поезд</option>{trains.map(train=><option key={train.id} value={train.id}>{train.number} {train.name}</option>)}</select></label>
    <label>Начало с часовым поясом<input name="start" required placeholder="2026-12-01T09:00:00+03:00"/></label>
    <label>Статус<select name="status"><option value="draft">Черновик</option><option value="published">Опубликован</option></select></label>
    <label>Режим продажи<select name="sale_mode"><option value="numbered">С закреплённым местом</option><option value="unassigned">Без закреплённого места</option></select></label>
    <Action primary type="submit" busy={busy}>Создать рейс</Action><Action onClick={()=>setGeneration(null)}>Закрыть</Action>
   </Stack>
  </form>}
  {!busy&&!visible.length&&<Notice>Подходящих шаблонов нет.</Notice>}
  {visible.map(route=><article key={route.id}>
   <h3>{route.name}</h3><p className="muted">{route.active?'Активен':'Архив'}</p>
   <Action disabled={busy} onClick={()=>void run(async()=>{setGeneration(null);setEdit(await call<RouteForm>(`routes/${route.id}`));})}>Остановки</Action>
   {route.active&&<><Action disabled={busy} onClick={()=>{setEdit(null);setGeneration(route);}}>Создать рейс</Action>
    <Action disabled={busy} onClick={()=>{if(confirm('Архивировать шаблон? Уже созданные рейсы сохранятся.'))void run(async()=>{await call(`routes/${route.id}/archive`,{});await loadRoutes();});}}>Архивировать</Action></>}
  </article>)}
 </Stack></section>;
}
