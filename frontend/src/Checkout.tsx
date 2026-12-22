import {useState} from 'react';
import {TextInput} from './TextField';
import {Action, Notice, Stack} from './ui';
import {SeatMap} from './SeatMap';
import {carriageKinds, categories, local, money, type Seat, type Trip} from './domain';

const today=()=>new Intl.DateTimeFormat('sv-SE').format(new Date());
const documents={passport_ru:'Паспорт РФ',birth_certificate:'Свидетельство о рождении',foreign:'Иностранный документ'};
const patterns={passport_ru:/^[0-9]{10}$/,birth_certificate:/^[IVXLCDM]{1,5}-?[А-ЯЁ]{2}[0-9]{6}$/,foreign:/^[A-ZА-ЯЁ0-9][A-ZА-ЯЁ0-9-]{5,29}$/};
const shortKinds:Record<string,string>={...carriageKinds,скоростной:'Скоростной',комфорт:'Комфорт'};
export type Passenger={name:string;birth:string;document:string;document_type:keyof typeof documents;contact:string};

export function Checkout({trip,seats,seat,onSelect,onBack,onLogin,onRegister,onReserve,role,busy}:{
 trip:Trip;seats:Seat[];seat:Seat|null;onSelect:(seat:Seat|null)=>void;onBack:()=>void;onLogin:()=>void;onRegister:()=>void;
 onReserve:(passenger:Passenger)=>void;role?:string;busy:boolean;
}) {
 const [car,setCar]=useState(seat?.car??seats.find(item=>item.available)?.car??seats[0]?.car);
 const [form,setForm]=useState({surname:'',givenName:'',patronymic:'',birth:'',document:'',document_type:'passport_ru' as Passenger['document_type'],contact:''});
 const [error,setError]=useState('');
 const unassigned=trip.sale_mode==='unassigned';
 const cars=[...new Map(seats.map(item=>[item.car,item])).values()];
 const active=seats.filter(item=>item.car===car);
 const choiceReady=unassigned||Boolean(seat);
 const price=unassigned?trip.options[0]?.price:seat?.price;
 const update=<K extends keyof typeof form>(key:K,value:(typeof form)[K])=>setForm(current=>({...current,[key]:value}));

 function submit(){
  const name=[form.surname,form.givenName,form.patronymic].map(value=>value.trim()).filter(Boolean).join(' ');
  const document=form.document.toUpperCase().replaceAll(/\s/g,'').replaceAll('–','-');
  if(!form.surname.trim()||!form.givenName.trim()||name.length>150){setError('Проверьте фамилию и имя пассажира');return;}
  if(!form.birth||form.birth>'9999-12-31'||form.birth<'1900-01-01'||form.birth>today()){setError('Проверьте дату рождения');return;}
  if(!patterns[form.document_type].test(document)){setError('Номер не соответствует выбранному типу документа');return;}
  setError('');onReserve({name,birth:form.birth,document,document_type:form.document_type,contact:form.contact});
 }

 return <Stack gap={3}>
  <Stack direction="horizontal" gap={2} vAlign="center" wrap="wrap"><Action onClick={onBack}>К результатам</Action><h1>{unassigned?'Оформление билета':'Вагон и место'}</h1></Stack>
  <section className={`checkout-grid${unassigned?' unassigned-checkout':''}`}>
   <Stack as="aside" className="panel" gap={3}>
    <h2>Поезд {trip.number}</h2><p className="muted">{trip.name} {categories[trip.category]}</p>
    <Stack gap={0}><strong>{trip.origin_name}</strong><p>{local(trip.departure,trip.origin_timezone)}</p></Stack>
    <Stack gap={0}><strong>{trip.destination_name}</strong><p>{local(trip.arrival,trip.destination_timezone)}</p></Stack>
    {!unassigned&&<nav className="car-tabs" aria-label="Вагоны">{cars.map(item=><Action key={item.car} pressed={car===item.car} onClick={()=>{setCar(item.car);onSelect(null);}}>{`${item.car} · ${shortKinds[item.kind]}`}</Action>)}</nav>}
   </Stack>
   {!unassigned&&<Stack as="section" className="panel carriage-panel" gap={2}>
    <h2>Вагон {car} · {carriageKinds[active[0]?.kind]}</h2>
    {active.length?<><p className="muted">{active[0].service_class}{active[0].services.length>0&&` · ${active[0].services.join(', ')}`}</p><SeatMap seats={active} selected={seat?.id} onSelect={onSelect}/></>:<Notice>Места для выбранного вагона недоступны.</Notice>}
   </Stack>}
   <Stack as="section" className="panel passenger-panel" gap={2}>
    <h2>{unassigned?'Билет без закреплённого места':seat?`Место ${seat.number} · ${seat.position}`:'Выберите место'}</h2>
    {choiceReady&&<>
     <strong className="price">{money(price)}</strong>
     {!role?<Stack direction="horizontal" wrap="wrap" gap={2}>
      <Action primary disabled={busy} onClick={onLogin}>Войти для оформления</Action>
      <Action disabled={busy} onClick={onRegister}>Создать аккаунт</Action>
     </Stack>:role==='viewer'?<Notice>Оформление доступно пассажиру, кассиру и администратору.</Notice>:
      <form onSubmit={event=>{event.preventDefault();submit();}}>
       <Stack gap={2}>
        <h3>Пассажир</h3>
        <Action disabled={busy} onClick={()=>{setForm({surname:'Учебный',givenName:'Пассажир',patronymic:'',birth:'2000-01-01',document:'DEMO000001',document_type:'foreign',contact:'demo@example.org'});setError('');}}>Заполнить учебные данные</Action>
        <p className="muted">Для показа используйте вымышленные данные. После бронирования подтвердите имитацию оплаты в списке заказов и скачайте билет PDF. Деньги не списываются.</p>
        <Stack className="passenger-grid" gap={2}>
         <TextInput label="Фамилия" value={form.surname} onChange={value=>update('surname',value)} isRequired/>
         <TextInput label="Имя" value={form.givenName} onChange={value=>update('givenName',value)} isRequired/>
         <TextInput label="Отчество (если есть)" value={form.patronymic} onChange={value=>update('patronymic',value)}/>
         <label>Дата рождения<input type="date" required min="1900-01-01" max={today()} value={form.birth} onChange={event=>update('birth',event.target.value)}/></label>
         <label className="passenger-wide">Тип документа<select value={form.document_type} onChange={event=>update('document_type',event.target.value as Passenger['document_type'])}>{Object.entries(documents).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
         <TextInput label="Номер документа" value={form.document} onChange={value=>update('document',value)} isRequired/>
         <TextInput label="Email" type="email" value={form.contact} onChange={value=>update('contact',value)} isRequired/>
        </Stack>
        {error&&<Notice error>{error}</Notice>}
        <Action primary type="submit" busy={busy}>Забронировать на 10 минут</Action>
       </Stack>
      </form>}
    </>}
   </Stack>
  </section>
 </Stack>;
}
