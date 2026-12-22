import {useEffect, useMemo, useState} from 'react';
import {Typeahead} from '@astryxdesign/core/Typeahead';
import {Dialog} from '@astryxdesign/core/Dialog';
import {RailArtwork} from './RailArtwork';
import {Action, Notice, Stack} from './ui';
import {api, carriageKinds, categories, local, localOffset, money, type City, type Station, type Trip} from './domain';

interface Stop {seq:number; name:string; arrival:string; departure:string; timezone:string}
interface Place {id:string; label:string; description:string; aliases:string[]}
const normalize = (value:string) => value.toLocaleLowerCase('ru').replaceAll('ё','е').trim();
const minutes = (trip:Trip) => Math.round((Date.parse(trip.arrival)-Date.parse(trip.departure))/60000);
const prices = (trip:Trip) => trip.options.filter(option => option.available!==0 && option.price!==null).map(option => Number(option.price));
const minimum = (trip:Trip) => Math.min(...prices(trip));
const today = (timeZone?:string) => new Intl.DateTimeFormat('sv-SE',{timeZone}).format(new Date());
const tomorrow = () => {const day=new Date();day.setDate(day.getDate()+1);return new Intl.DateTimeFormat('sv-SE').format(day);};

export function SearchView({stations,cities,loadingPlaces,onChoose}:{stations:Station[];cities:City[];loadingPlaces:boolean;onChoose:(trip:Trip)=>void}) {
 const [origin,setOrigin]=useState<Place|null>(null),[destination,setDestination]=useState<Place|null>(null);
 const [day,setDay]=useState(tomorrow),[trips,setTrips]=useState<Trip[]>([]),[searched,setSearched]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[sort,setSort]=useState('early');
 const [stopTrip,setStopTrip]=useState<number|null>(null),[details,setDetails]=useState<Stop[]|null>(null),[detailError,setDetailError]=useState('');
 useEffect(()=>{
  if(stopTrip===null)return;
  let active=true;
  setDetails(null);setDetailError('');
  api<Stop[]>(`/trips/${stopTrip}`).then(stops=>{if(active)setDetails(stops);})
   .catch(err=>{if(active)setDetailError(err.message);});
  return()=>{active=false;};
 },[stopTrip]);
 const source=useMemo(()=>{
  const options:Place[]=[...cities.map(city=>({id:`city:${city.id}`,label:city.name,description:'Все станции города',aliases:city.aliases})),
   ...stations.map(station=>({id:`station:${station.id}`,label:station.name,description:station.city||'Станция',aliases:station.aliases||[]}))];
  const unique=[...new Map(options.map(option=>[normalize(`${option.label} ${option.description}`),option])).values()];
  return {bootstrap:()=>unique,search:(query:string)=>{
   const terms=normalize(query).split(/\s+/);
   return unique.filter(option=>terms.every(term=>normalize([option.label,option.description,...option.aliases].join(' ')).includes(term)));
  }};
 },[cities,stations]);
 const sorted=[...trips].sort((a,b)=>{
  if(sort==='fast')return minutes(a)-minutes(b);
  if(sort==='cheap')return (minimum(a)||0)-(minimum(b)||0)||Date.parse(a.departure)-Date.parse(b.departure);
  return (sort==='late'?-1:1)*(Date.parse(a.departure)-Date.parse(b.departure));
 });

 const originDays=stations.filter(station=>origin?.id===`station:${station.id}`||origin?.id===`city:${station.city_id}`)
  .map(station=>today(station.timezone));
 const earliestDay=originDays.sort()[0]||today();

 async function search(form:HTMLFormElement) {
  if(busy||loadingPlaces)return;
  setError('');
  if(!origin||!destination){setError('Выберите отправление и назначение из подсказок');return;}
  if(origin.id===destination.id){setError('Выберите разные пункты отправления и прибытия');return;}
  const [originType,originId]=origin.id.split(':'),[destinationType,destinationId]=destination.id.split(':');
  const params=new URLSearchParams({origin:originId,destination:destinationId,day,origin_city:String(originType==='city'),destination_city:String(destinationType==='city')});
  for(const [name,value] of new FormData(form))if(value)params.set(name,String(value));
  setBusy(true);
  try{setTrips(await api<Trip[]>(`/trips/search?${params}`));setSearched(true);}
  catch(e){setTrips([]);setSearched(false);setError((e as Error).message);}
  finally{setBusy(false);}
 }

 const renderPlace=(place:Place)=><Stack gap={0}><strong>{place.label}</strong><small className="muted">{place.description}</small></Stack>;
 return <Stack gap={3}>
  <h1>Поиск билетов</h1>
  {loadingPlaces&&<p role="status">Загружаем города и станции…</p>}
  <form className="search-panel search-controls" onSubmit={event=>{event.preventDefault();void search(event.currentTarget);}}>
   <Stack className="route-fields" vAlign="end" gap={2}>
    <Typeahead label="Откуда" placeholder="Город или станция" value={origin} onChange={setOrigin} searchSource={source} maxMenuItems={Math.max(10,cities.length+stations.length)} renderItem={renderPlace} isDisabled={loadingPlaces} hasEntriesOnFocus emptySearchText="Совпадений нет"/>
    <Action label="Поменять пункты местами" onClick={()=>{setOrigin(destination);setDestination(origin);}}>⇄</Action>
    <Typeahead label="Куда" placeholder="Город или станция" value={destination} onChange={setDestination} searchSource={source} maxMenuItems={Math.max(10,cities.length+stations.length)} renderItem={renderPlace} isDisabled={loadingPlaces} hasEntriesOnFocus emptySearchText="Совпадений нет"/>
    <label>Дата поездки<input required type="date" value={day} min={earliestDay} onChange={e=>setDay(e.target.value)}/></label>
    <Action type="submit" primary disabled={loadingPlaces} busy={busy}>Найти билеты</Action>
   </Stack>
   <Stack direction="horizontal" wrap="wrap" gap={2} vAlign="end" className="filters">
    <label>Категория<select name="category"><option value="">Все</option><option value="branded">Фирменный</option>{Object.entries(categories).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <label>Вагон<select name="kind"><option value="">Любой</option>{Object.entries(carriageKinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <label>Цена до, ₽<input name="max_price" type="number" min="0" step="0.01"/></label>
    <label>Отправление с<input name="departure_after" type="time"/></label>
    <label>Прибытие до<input name="arrival_before" type="time"/></label>
    <label>В пути до, мин<input name="max_minutes" type="number" min="1"/></label>
    <label>Полка<select name="position"><option value="">Любая</option><option value="lower">Нижняя</option><option value="upper">Верхняя</option></select></label>
    <label className="availability-field"><input name="available_only" type="checkbox" value="true"/>В продаже</label>
   </Stack>
  </form>
  {error&&<Notice error>{error}</Notice>}
  {busy&&<p role="status">Ищем рейсы и проверяем доступность…</p>}
  {searched&&!busy&&!sorted.length&&<Notice>Рейсов по заданным условиям нет. Измените дату или фильтры.</Notice>}
  {!busy&&!searched&&!error&&<RailArtwork/>}
  {sorted.length>0&&<Stack direction="horizontal" hAlign="between" vAlign="center" gap={2} wrap="wrap">
   <h2>Найдено рейсов: {sorted.length}</h2>
   <label className="sort-field">Сортировка<select value={sort} onChange={e=>setSort(e.target.value)}><option value="early">Сначала ранние</option><option value="late">Сначала поздние</option><option value="cheap">Сначала дешёвые</option><option value="fast">Сначала быстрые</option></select></label>
  </Stack>}
  {sorted.map(trip=><article key={`${trip.id}:${trip.from_seq}:${trip.to_seq}`} className="ticket train">
   <Stack className="ticket-body" gap={2}>
    <Stack direction="horizontal" hAlign="between" wrap="wrap" gap={2} vAlign="center">
     <Stack gap={0}><h3>{trip.number} {trip.name}</h3><small className="muted">{categories[trip.category]}{trip.branded?' · Фирменный':''}</small></Stack>
     <Action onClick={()=>setStopTrip(trip.id)}>Остановки</Action>
    </Stack>
    <Stack direction="horizontal" gap={3} vAlign="center" className="journey">
     <Stack gap={0}><strong className="journey-time">{local(trip.departure,trip.origin_timezone)}</strong><p>{trip.origin_name}</p>{trip.origin_timezone!==trip.destination_timezone&&<small className="muted">{localOffset(trip.departure,trip.origin_timezone)}</small>}</Stack>
     <Stack className="journey-line" gap={0}><small>{Math.floor(minutes(trip)/60)} ч {minutes(trip)%60} мин</small><hr/></Stack>
     <Stack gap={0}><strong className="journey-time">{local(trip.arrival,trip.destination_timezone)}</strong><p>{trip.destination_name}</p>{trip.origin_timezone!==trip.destination_timezone&&<small className="muted">{localOffset(trip.arrival,trip.destination_timezone)}</small>}</Stack>
    </Stack>
    <small className="muted">{trip.options.map(option=>`${carriageKinds[option.kind]||option.kind}${option.available===undefined?'':` (${option.available})`}`).join(' · ')}</small>
   </Stack>
   <Stack className="ticket-stub" gap={2} vAlign="center">
    {trip.on_sale?<><small>{trip.sale_mode==='numbered'?`Свободных мест: ${trip.available}`:'Билеты в продаже'}</small><strong className="price">{trip.sale_mode==='numbered'?'от ':''}{money(minimum(trip))}</strong><Action primary onClick={()=>onChoose(trip)}>{trip.sale_mode==='unassigned'?'Оформить билет':'Выбрать место'}</Action></>:<strong>Свободных мест нет</strong>}
   </Stack>
  </article>)}
  <Dialog aria-label="Остановки рейса" isOpen={stopTrip!==null} onOpenChange={open=>{if(!open)setStopTrip(null);}} padding={4}>
   <Stack gap={3}><h2>Остановки рейса</h2>{detailError?<Notice error>{detailError}</Notice>:details===null?<p role="status">Загружаем остановки…</p>:details.length?<ol className="stop-list">{details.map(stop=><li key={stop.seq}><strong>{stop.name}</strong><p>{local(stop.arrival,stop.timezone)} · {local(stop.departure,stop.timezone)}</p></li>)}</ol>:<Notice>Остановки недоступны.</Notice>}<Action onClick={()=>setStopTrip(null)}>Закрыть</Action></Stack>
  </Dialog>
 </Stack>;
}
