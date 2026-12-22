import {Stack} from './ui';
import {money,type Seat} from './domain';

const statuses={free:'Свободно',held:'В брони',occupied:'Занято',restricted:'Недоступно'};

export function SeatMap({seats,selected,onSelect}:{seats:Seat[];selected?:number;onSelect:(seat:Seat)=>void}) {
 const layout=seats[0];
 if(!layout)return null;
 const groupSize=layout.seats_per_group;
 const isSeated=layout.geometry==='rows';
 const hasSide=layout.geometry==='side_berths';
 const mainSeats=hasSide?seats.filter(seat=>seat.number<=36):seats;
 const groupCount=Math.ceil(Math.max(0,...mainSeats.map(seat=>seat.number))/groupSize);
 const byNumber=new Map(seats.map(seat=>[seat.number,seat]));
 const button=(number:number)=>{
  const seat=byNumber.get(number);
  if(!seat)return null;
  return <button type="button" className="seat" data-state={seat.state} key={seat.id}
   title={`${seat.position} · ${money(seat.price)}`}
   aria-label={`Место ${seat.number}, ${seat.position}, ${statuses[seat.state]}`}
   disabled={!seat.available} aria-pressed={selected===seat.id} onClick={()=>onSelect(seat)}>
   <strong>{seat.number}</strong>{!seat.available&&<small>{statuses[seat.state]}</small>}
  </button>;
 };
 return <Stack className="carriage" gap={2}>
  <p className="seat-legend">Свободно · В брони · Занято · Недоступно · Выбрано</p>
  <Stack className={isSeated?'seat-plan seated-plan':'seat-plan berth-plan'}>
   {Array.from({length:groupCount},(_,index)=>{
    const numbers=Array.from({length:groupSize},(_,position)=>index*groupSize+position+1);
    const order=!isSeated&&groupSize===4?[numbers[1],numbers[3],numbers[0],numbers[2]]:numbers;
    return <section key={index} className="seat-group" aria-label={`${isSeated?'Ряд':'Отсек'} ${index+1}`}>
     {!isSeated&&<small className="muted">{layout.kind==='плацкарт'?'Отсек':'Купе'} {index+1}</small>}
     <Stack className={isSeated?'chair-row':'berths'} direction="horizontal" gap={1}>{order.map(button)}</Stack>
     {hasSide&&<Stack className="side-berths" direction="horizontal" gap={1}>{[37+index*2,38+index*2].map(button)}</Stack>}
    </section>;
   })}
  </Stack>
 </Stack>;
}
