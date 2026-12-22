export interface City{id:number;name:string;aliases:string[]}
export interface Station{id:number;name:string;timezone:string;active:boolean;city_id?:number;city?:string;aliases?:string[]}
export interface Seat{id:number;trip_id:number;car:number;number:number;kind:string;position:string;price:string;available:boolean;state:'free'|'held'|'occupied'|'restricted';service_class:string;services:string[];geometry:'rows'|'berths'|'side_berths';seats_per_group:number}
export interface Trip{id:number;number:string;name:string;from_seq:number;to_seq:number;departure:string;arrival:string;origin_timezone:string;destination_timezone:string;available:number|null;options:{kind:string;price:string;available?:number}[];origin_name:string;destination_name:string;category:string;branded:boolean;sale_mode:'numbered'|'unassigned';on_sale:boolean}
export interface Snapshot{origin?:string;destination?:string;departure?:string;arrival?:string;origin_timezone?:string;destination_timezone?:string;train?:string;car?:number;number?:number;kind?:string;service_class?:string}
export interface TripReview{rating:number;comment:string}
export interface Order{id:number;amount:string;status:string;car:number|null;number:number|null;seat_id:number|null;expires_at:string;passenger:{name?:string};snapshot:Snapshot;review?:TripReview|null}
export const categories:Record<string,string>={passenger:'Пассажирский',fast:'Скорый',express:'Скоростной',high_speed:'Высокоскоростной',commuter:'Электричка',commuter_express:'Пригородный экспресс',regional:'Региональный экспресс'};
export const carriageKinds:Record<string,string>={сидячий:'Сидячий',общий:'Общий',плацкарт:'Плацкарт',купе:'Купе',СВ:'СВ',люкс:'Люкс',скоростной:'Скоростной сидячий',комфорт:'Повышенный комфорт',unassigned:'Без закреплённого места'};
export const money=(value:unknown)=>Number(value).toLocaleString('ru-RU',{style:'currency',currency:'RUB'});
export const local=(value?:string,zone='Europe/Moscow')=>value?new Date(value).toLocaleString('ru-RU',{timeZone:zone,day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}):'Время не указано';
export const localOffset=(value:string,zone:string)=>new Intl.DateTimeFormat('ru-RU',{timeZone:zone,timeZoneName:'shortOffset'}).formatToParts(new Date(value)).find(part=>part.type==='timeZoneName')?.value;
export class ApiError extends Error{constructor(public status:number,message:string){super(message);}}
export async function api<T=unknown>(path:string,body?:unknown,method=body===undefined?'GET':'POST'):Promise<T>{
 const response=await fetch('/api'+path,{credentials:'same-origin',method,...(body!==undefined?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 const data=await response.json();
 if(!response.ok){
  const issue=Array.isArray(data.detail)?data.detail[0]?.msg:undefined;
  throw new ApiError(response.status,typeof data.detail==='string'?data.detail:issue?.replace(/^Value error, /,'')||'Проверьте заполнение полей');
 }
 return data;
}
