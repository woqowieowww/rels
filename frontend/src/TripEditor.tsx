import {useEffect,useState} from 'react';
import {api,carriageKinds,type Station} from './domain';
import {Action,Notice,Stack} from './ui';

interface Stop{station_id:number;arrival:string;departure:string;km:number}
interface Car{number:number;kind:string;count:number}
interface TripForm{train_id:number;status:string;sale_mode:string;stops:Stop[];cars:Car[];has_bookings?:boolean}
const capacity:Record<string,number>={сидячий:48,общий:48,плацкарт:54,купе:36,СВ:18,люкс:12,скоростной:60,комфорт:39};
const newStop=():Stop=>({station_id:0,arrival:'',departure:'',km:0});
const newCar=(number:number):Car=>({number,kind:'сидячий',count:48});

export function TripEditor({id,onClose}:{id?:number;onClose:()=>void}){
 const [stations,setStations]=useState<Station[]>([]),[trains,setTrains]=useState<{id:number;number:string;name:string}[]>([]);
 const [form,setForm]=useState<TripForm>({train_id:0,status:'draft',sale_mode:'numbered',stops:[newStop(),newStop()],cars:[newCar(1)]});
 const [busy,setBusy]=useState(true),[error,setError]=useState('');
 useEffect(()=>{
  let current=true;
  setBusy(true);setError('');
  Promise.all([api<Station[]>('/admin/stations'),api<typeof trains>('/admin/trains'),id?api<TripForm>(`/admin/trips/${id}`):Promise.resolve(null)])
   .then(([stationList,trainList,trip])=>{if(current){setStations(stationList);setTrains(trainList);if(trip)setForm(trip);}})
   .catch(err=>{if(current)setError(err.message);})
   .finally(()=>{if(current)setBusy(false);});
  return()=>{current=false;};
 },[id]);
 const readOnly=form.has_bookings||form.status==='cancelled';
 const change=(values:Partial<TripForm>)=>setForm(current=>({...current,...values}));
 const updateStop=(index:number,values:Partial<Stop>)=>change({stops:form.stops.map((stop,i)=>i===index?{...stop,...values}:stop)});
 const updateCar=(index:number,values:Partial<Car>)=>change({cars:form.cars.map((car,i)=>i===index?{...car,...values}:car)});
 async function save(){
  setBusy(true);setError('');
  try{await api(`/admin/trips${id?`/${id}/replace`:''}`,{...form,cars:form.sale_mode==='numbered'?form.cars:[]});onClose();}
  catch(err){setError((err as Error).message);}
  finally{setBusy(false);}
 }
 return <section className="panel">
  <Stack gap={2}>
   <h2>{id?'Маршрут и состав':'Новый рейс'}</h2>
   {readOnly&&<Notice>{form.has_bookings?'Расписание и состав сохранены для истории заказов.':'Рейс отменён.'}</Notice>}
   {error&&<Notice error>{error}</Notice>}
   {busy&&<p role="status">Загружаем данные рейса…</p>}
   <form onSubmit={event=>{event.preventDefault();void save();}}>
    <fieldset disabled={busy||readOnly}>
     <legend>Рейс</legend>
     <label>Поезд<select required value={form.train_id||''} onChange={event=>change({train_id:Number(event.target.value)})}>
      <option value="">Выберите поезд</option>{trains.map(train=><option key={train.id} value={train.id}>{train.number} {train.name}</option>)}
     </select></label>
     <label>Статус<select value={form.status} onChange={event=>change({status:event.target.value})}><option value="draft">Черновик</option><option value="published">Опубликован</option>{form.status==='cancelled'&&<option value="cancelled">Отменён</option>}</select></label>
     <label>Режим продажи<select value={form.sale_mode} onChange={event=>change({sale_mode:event.target.value,cars:form.cars.length?form.cars:[newCar(1)]})}><option value="numbered">С закреплённым местом</option><option value="unassigned">Без закреплённого места</option></select></label>
    </fieldset>
    <h3>Остановки</h3><p className="muted">Укажите дату, время и смещение от UTC. Пример формата 2026-12-01T09:00:00+03:00.</p>
    {form.stops.map((stop,i)=><fieldset key={i} disabled={busy||readOnly}>
     <legend>Остановка {i+1}</legend>
     <label>Станция<select required value={stop.station_id||''} onChange={event=>updateStop(i,{station_id:Number(event.target.value)})}>
      <option value="">Выберите станцию</option>{stations.map(station=><option key={station.id} value={station.id}>{station.name}</option>)}
     </select></label>
     <label>Прибытие<input required value={stop.arrival} onChange={event=>updateStop(i,{arrival:event.target.value})}/></label>
     <label>Отправление<input required value={stop.departure} onChange={event=>updateStop(i,{departure:event.target.value})}/></label>
     <label>Расстояние, км<input type="number" min={0} required value={stop.km} onChange={event=>updateStop(i,{km:Number(event.target.value)})}/></label>
     {!readOnly&&<Action disabled={form.stops.length<=2} onClick={()=>change({stops:form.stops.filter((_,index)=>index!==i)})}>Удалить остановку</Action>}
    </fieldset>)}
    {!readOnly&&<Action disabled={busy||form.stops.length>=100} onClick={()=>change({stops:[...form.stops,newStop()]})}>Добавить остановку</Action>}
    {form.sale_mode==='numbered'&&<>
     <h3>Состав</h3>
     {form.cars.map((car,i)=><fieldset key={i} disabled={busy||readOnly}>
      <legend>Вагон {car.number}</legend>
      <label>Номер<input type="number" required min={1} max={30} value={car.number} onChange={event=>updateCar(i,{number:Number(event.target.value)})}/></label>
      <label>Тип вагона<select value={car.kind} onChange={event=>updateCar(i,{kind:event.target.value,count:capacity[event.target.value]})}>{Object.keys(capacity).map(kind=><option key={kind} value={kind}>{carriageKinds[kind]}</option>)}</select></label>
      <label>Мест<input type="number" min={1} max={80} required value={car.count} onChange={event=>updateCar(i,{count:Number(event.target.value)})}/></label>
      {!readOnly&&<Action disabled={form.cars.length<=1} onClick={()=>change({cars:form.cars.filter((_,index)=>index!==i)})}>Удалить вагон</Action>}
     </fieldset>)}
     {!readOnly&&<Action disabled={busy||form.cars.length>=30} onClick={()=>{
      const number=Array.from({length:30},(_,i)=>i+1).find(candidate=>!form.cars.some(car=>car.number===candidate));
      if(number)change({cars:[...form.cars,newCar(number)]});
     }}>Добавить вагон</Action>}
    </>}
    <Stack direction="horizontal" gap={2} wrap="wrap" className="admin-form-actions">
     {!readOnly&&<Action type="submit" primary busy={busy}>Сохранить рейс</Action>}<Action onClick={onClose}>Закрыть</Action>
    </Stack>
   </form>
  </Stack>
 </section>;
}
