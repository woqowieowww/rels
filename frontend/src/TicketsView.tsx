import {useState} from 'react';
import {Action,Stack,Confirm,Notice} from './ui';
import {money,local,type Order,type TripReview} from './domain';
import {TripStatistics} from './TripStatistics';
import {TripReviewEditor} from './TripReviewEditor';

const statuses:Record<string,string>={held:'Забронирован',paid:'Оплачен',refunded:'Возвращён',expired:'Бронь истекла',cancelled:'Отменён',failed:'Отказ оплаты'};
const pageSize=12;

export function TicketsView({orders,now,busy,cashier,onAction,onRefresh,onReviewChange}:{orders:Order[];now:number;busy:boolean;cashier:boolean;onAction:(id:number,action:string)=>Promise<void>;onRefresh:()=>void;onReviewChange:(id:number,review:TripReview|null)=>void}) {
 const [filter,setFilter]=useState('all'),[query,setQuery]=useState(''),[page,setPage]=useState(0);
 const [confirmation,setConfirmation]=useState<{action:'pay'|'refund';order:Order}|null>(null);
 const [showStatistics,setShowStatistics]=useState(false);
 const [reviewOrder,setReviewOrder]=useState<Order|null>(null);
 const [reviewNotice,setReviewNotice]=useState('');
 const statusOf=(order:Order)=>order.status==='held'&&Date.parse(order.expires_at)<=now?'expired':order.status;
 const visible=orders.filter(order=>{
  const term=query.trim().toLocaleLowerCase('ru');
  const matches=!term||String(order.id)===term||order.passenger.name?.toLocaleLowerCase('ru').includes(term);
  const status=statusOf(order);
  const upcoming=Date.parse(order.snapshot?.departure||'')>now;
  return matches&&(filter==='all'||filter===status||status==='paid'&&(filter==='upcoming'&&upcoming||filter==='past'&&!upcoming));
 });
 const pages=Math.max(1,Math.ceil(visible.length/pageSize));
 const current=Math.min(page,pages-1);
 const pay=confirmation?.action==='pay';
 return <Stack gap={3}>
  <Stack direction="horizontal" wrap="wrap" gap={2} hAlign="between" vAlign="center">
   <h1>{cashier?'Реестр заказов':'Мои билеты'}</h1>
   {!cashier&&<Action expanded={showStatistics} onClick={()=>setShowStatistics(!showStatistics)}>Статистика поездок</Action>}
  </Stack>
  {!cashier&&showStatistics&&<TripStatistics/>}
  {reviewNotice&&<Notice>{reviewNotice}</Notice>}
  <Stack direction="horizontal" wrap="wrap" gap={2} vAlign="end" className="filters order-filters">
   <label>Номер заказа или ФИО<input type="search" value={query} onChange={event=>{setQuery(event.target.value);setPage(0);}}/></label>
   <label>Статус<select value={filter} onChange={event=>{setFilter(event.target.value);setPage(0);}}>
    <option value="all">Все заказы</option><option value="upcoming">Предстоящие</option><option value="past">Прошедшие</option>
    <option value="refunded">Возвращённые</option><option value="held">Действующие брони</option><option value="expired">Истёкшие</option><option value="cancelled">Отменённые</option><option value="failed">Отказ оплаты</option>
   </select></label>
   <Action busy={busy} onClick={onRefresh}>Обновить</Action>
  </Stack>
  {!visible.length&&<Notice>По выбранным условиям заказов нет.</Notice>}
  {visible.slice(current*pageSize,(current+1)*pageSize).map(order=>{
   const trip=order.snapshot||{};
   const status=statusOf(order);
   const remaining=Math.max(0,Math.ceil((Date.parse(order.expires_at)-now)/1000));
   return <article key={order.id} className={`ticket order-ticket status-${status}`}>
    <Stack className="ticket-body" gap={2}>
     <Stack direction="horizontal" wrap="wrap" gap={2} hAlign="between"><p>Заказ № {order.id}</p><strong className="order-status">{statuses[status]}</strong></Stack>
     <h2>{trip.origin} <i className="route-arrow">→</i> {trip.destination}</h2>
     <p>{local(trip.departure,trip.origin_timezone)} → {local(trip.arrival,trip.destination_timezone)}</p>
     <p className="muted">Поезд {trip.train} · {order.number===null?'Без закреплённого места':`Вагон ${order.car}, место ${order.number}`}</p>
     <details><summary>Подробности</summary><p>{order.passenger.name||'Пассажир не указан'}{trip.service_class&&` · ${trip.service_class}`}</p></details>
     {order.review&&<p>Ваша оценка: {order.review.rating} из 10</p>}
     {status==='held'&&<p className="hold-time" role="timer">Оплатите в течение {Math.floor(remaining/60)}:{String(remaining%60).padStart(2,'0')}</p>}
    </Stack>
    <Stack className="ticket-stub" gap={2} vAlign="center">
     <strong className="price">{money(order.amount)}</strong>
     {status==='held'&&<><Action primary disabled={busy} onClick={()=>setConfirmation({action:'pay',order})}>Оплатить</Action><Action disabled={busy} onClick={()=>void onAction(order.id,'cancel')}>Отменить бронь</Action></>}
     {['paid','refunded'].includes(status)&&<Action href={`/api/bookings/${order.id}/pdf`}>Скачать PDF</Action>}
     {status==='paid'&&Date.parse(trip.departure||'')>now&&<Action disabled={busy} onClick={()=>setConfirmation({action:'refund',order})}>Вернуть билет</Action>}
     {!cashier&&status==='paid'&&Date.parse(trip.arrival||'')<=now&&<Action disabled={busy} onClick={()=>{setReviewNotice('');setReviewOrder(order);}}>{order.review?'Изменить отзыв':'Оценить поездку'}</Action>}
    </Stack>
   </article>;
  })}
  {pages>1&&<Stack direction="horizontal" gap={2} vAlign="center">
   <Action disabled={current===0} onClick={()=>setPage(current-1)}>Назад</Action><p>{current+1} из {pages}</p><Action disabled={current+1===pages} onClick={()=>setPage(current+1)}>Дальше</Action>
  </Stack>}
  <Confirm isOpen={Boolean(confirmation)} title={pay?'Подтвердить оплату?':'Вернуть билет?'} confirmLabel={pay?'Подтвердить оплату':'Подтвердить возврат'} busy={busy} onClose={()=>setConfirmation(null)} onConfirm={()=>{
   if(confirmation){setConfirmation(null);void onAction(confirmation.order.id,confirmation.action);}
  }}>
   <p>Заказ № {confirmation?.order.id} · {money(confirmation?.order.amount??0)}</p>
   <p>{pay?'Оплата проводится в режиме имитации. Деньги со счёта не списываются.':'Возврат отмечается в системе без банковского перевода.'}</p>
  </Confirm>
  {reviewOrder&&<TripReviewEditor order={reviewOrder} onClose={()=>setReviewOrder(null)} onChange={review=>{
   onReviewChange(reviewOrder.id,review);
   setReviewOrder(null);
   setReviewNotice(review?`Отзыв о поездке по билету № ${reviewOrder.id} сохранён.`:'Отзыв удалён.');
  }}/>}
 </Stack>;
}
