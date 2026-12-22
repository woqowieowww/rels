import {useState,useEffect,type FormEvent} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {InternationalizationProvider} from '@astryxdesign/core/i18n';
import ru from '@astryxdesign/core/locales/ru-RU.generated.js';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import {themes,defaultThemeSlug,themeModes} from './astryx-themes';
import './orange-line.css';
import './native-controls.css';
import {Action,Stack,Notice,RailMark} from './ui';
import {TextInput} from './TextField';
import {api,ApiError,type City,type Station,type Trip,type Seat,type Order} from './domain';
import {SearchView} from './SearchView';
import {RailArtwork} from './RailArtwork';
import {Checkout,type Passenger} from './Checkout';
import {TicketsView} from './TicketsView';
import {ReportsView} from './ReportsView';
import {Admin} from './Admin';
import {Routes} from './Routes';
import {Carriages} from './Carriages';

interface User{id:number;name:string;role:'customer'|'cashier'|'admin'|'viewer'}
type Page='search'|'orders'|'checkout'|'reports'|'admin'|'login'|'register';
const roles={customer:'Пассажир',cashier:'Кассир',admin:'Администратор',viewer:'Аналитик'};
const seatPath=(trip:Trip)=>`/trips/${trip.id}/seats?from_seq=${trip.from_seq}&to_seq=${trip.to_seq}`;

function App(){
 const [user,setUser]=useState<User|null>(null),[page,setPage]=useState<Page>('search'),[adminArea,setAdminArea]=useState('directories');
 const [stations,setStations]=useState<Station[]>([]),[cities,setCities]=useState<City[]>([]),[orders,setOrders]=useState<Order[]>([]);
 const [loadingPlaces,setLoadingPlaces]=useState(true);
 const [trip,setTrip]=useState<Trip|null>(null),[seats,setSeats]=useState<Seat[]>([]),[seat,setSeat]=useState<Seat|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[now,setNow]=useState(Date.now());
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[repeat,setRepeat]=useState(''),[name,setName]=useState('');
 const [returnToCheckout,setReturnToCheckout]=useState(false);

 async function loadPlaces(){
  setLoadingPlaces(true);
  try{
   const [stationList,cityList]=await Promise.all([api<Station[]>('/stations'),api<City[]>('/cities')]);
   setStations(stationList);setCities(cityList);
  }finally{setLoadingPlaces(false);}
 }

 useEffect(()=>{
  loadPlaces().catch(err=>setError(`Не удалось загрузить справочник. ${err.message}`));
  api<User>('/auth/me').then(setUser).catch(()=>{});
 },[]);

 useEffect(()=>{
  if(page!=='orders')return;
  setNow(Date.now());
  const timer=setInterval(()=>setNow(Date.now()),1000);
  return()=>clearInterval(timer);
 },[page]);

 function navigate(next:Page,resumeCheckout=false){setPage(next);setError('');setNotice('');setReturnToCheckout(resumeCheckout);window.scrollTo(0,0);}

 function navigateAuth(next:'login'|'register'){
  navigate(next,page==='checkout'||returnToCheckout);
  setPassword('');setRepeat('');
 }

 async function run(operation:()=>Promise<void>){
  if(busy)return;
  setBusy(true);setError('');setNotice('');
  try{await operation();}
  catch(err){
   setError((err as Error).message);
   if(err instanceof ApiError&&err.status===401){
    setUser(null);
    if(page!=='login'&&page!=='register'){setReturnToCheckout(page==='checkout');setPage('login');}
   }
   else if(page==='checkout'&&trip?.sale_mode==='numbered'&&err instanceof ApiError&&err.status===409){
    try{const fresh=await api<Seat[]>(seatPath(trip));setSeats(fresh);setSeat(current=>fresh.find(item=>item.id===current?.id&&item.available)??null);}
    catch{setError(`${err.message} Вернитесь к результатам, чтобы обновить доступность.`);}
   }
  }finally{setBusy(false);}
 }

 async function loadOrders(){setOrders(await api<Order[]>('/bookings'));setPage('orders');}

 async function quickLogin(role:User['role']){
  await run(async()=>{
   await api('/auth/login',{email:`${role}@demo.local`,password:'DemoRail2026!'});
   const profile=await api<User>('/auth/me');
   setUser(profile);setOrders([]);setPassword('');setRepeat('');setName('');
   const resume=returnToCheckout&&trip&&profile.role!=='viewer';
   navigate(resume?'checkout':profile.role==='viewer'?'reports':profile.role==='admin'?'admin':'search');
   setNotice(`Учебный вход: ${roles[profile.role]}.`);
  });
 }

 async function choose(selected:Trip){
  await run(async()=>{
   const available=selected.sale_mode==='numbered'?await api<Seat[]>(seatPath(selected)):[];
   setTrip(selected);setSeats(available);setSeat(null);navigate('checkout');
  });
 }

 async function reserve(passenger:Passenger){
  if(!trip)return;
  await run(async()=>{
   const result=await api<{id:number}>('/bookings',{trip_id:trip.id,seat_id:seat?.id??null,from_seq:trip.from_seq,to_seq:trip.to_seq,passenger});
   navigate('orders');
   setNotice(`Заказ № ${result.id} забронирован на 10 минут.`);
   await loadOrders();
  });
 }

 async function authenticate(event:FormEvent){
  event.preventDefault();
  await run(async()=>{
   if(password.length<8)throw Error('Пароль должен содержать не менее 8 символов');
   const credentials={email:email.trim(),password};
   let profile:User;
   if(page==='register'){
    if(!name.trim())throw Error('Укажите имя профиля');
    if(password!==repeat)throw Error('Пароли не совпадают');
    const registration=await api<{user:User}>('/auth/register',{...credentials,name:name.trim()});
    profile=registration.user;
   }else{
    await api('/auth/login',credentials);
    profile=await api<User>('/auth/me');
   }
   const resumeCheckout=returnToCheckout&&trip;
   setUser(profile);
   navigate(resumeCheckout?'checkout':'search');
   setPassword('');setRepeat('');setName('');
   if(page==='register'&&!resumeCheckout)setNotice('Аккаунт создан.');
  });
 }

 return <>
  <header className="app-header">
   <a className="brand" href="#search" onClick={event=>{event.preventDefault();navigate('search');}} aria-label="Рельс, поиск билетов"><RailMark/><strong>Рельс</strong></a>
   <nav aria-label="Основная навигация">
    <Action pressed={page==='search'} onClick={()=>navigate('search')}>Поиск</Action>
    {user&&user.role!=='viewer'&&<Action pressed={page==='orders'} onClick={()=>void run(loadOrders)}>{user.role==='customer'?'Мои билеты':'Реестр заказов'}</Action>}
    {user&&['admin','viewer'].includes(user.role)&&<Action pressed={page==='reports'} onClick={()=>navigate('reports')}>Отчёты</Action>}
    {user?.role==='admin'&&<Action pressed={page==='admin'} onClick={()=>navigate('admin')}>Администрирование</Action>}
   </nav>
   <Stack direction="horizontal" gap={2} wrap="wrap" vAlign="center">
    {user?<><Stack gap={0}><strong>{user.name}</strong>{user.name!==roles[user.role]&&<small className="muted">{roles[user.role]}</small>}</Stack><Action onClick={()=>void run(async()=>{await api('/auth/logout',{});setUser(null);setOrders([]);setEmail('');setPassword('');setTrip(null);navigate('search');})}>Выйти</Action></>:<><Action disabled={busy} onClick={()=>navigateAuth('login')}>Войти</Action><Action disabled={busy} onClick={()=>navigateAuth('register')}>Регистрация</Action></>}
   </Stack>
  </header>
  <main className="app-main" id="search">
   {!user&&<Stack as="section" className="panel" gap={2}>
    <h2>Быстрый учебный вход</h2>
    <p>Выберите роль. Программа войдёт в соответствующий демонстрационный аккаунт.</p>
    <Stack direction="horizontal" gap={2} wrap="wrap">
     {(Object.keys(roles) as User['role'][]).map(role=><Action key={role} disabled={busy} onClick={()=>void quickLogin(role)}>{roles[role]}</Action>)}
    </Stack>
   </Stack>}
   {(busy||error||notice)&&<Stack gap={2} className="app-messages">
    {busy&&<p role="status">Выполняем запрос…</p>}
    {error&&<Notice error>{error}</Notice>}
    {error&&!stations.length&&<Action onClick={()=>void run(loadPlaces)}>Обновить справочник</Action>}
    {notice&&<Notice>{notice}</Notice>}
   </Stack>}
   <section hidden={page!=='search'}><SearchView stations={stations} cities={cities} loadingPlaces={loadingPlaces} onChoose={choose}/></section>
   {(page==='login'||page==='register')&&<Stack className="auth-layout">
    <form key={page} className="auth-form panel" onSubmit={authenticate}>
     <Stack gap={3}>
      <h1>{page==='login'?'Вход':'Регистрация'}</h1>
      {page==='register'&&<TextInput label="Имя профиля" htmlName="name" autoComplete="name" value={name} onChange={setName} isRequired/>}
      <TextInput label="Email" type="email" htmlName="email" value={email} onChange={setEmail} autoComplete="email" isRequired/>
      <TextInput label="Пароль" type="password" htmlName="password" value={password} onChange={setPassword} autoComplete={page==='login'?'current-password':'new-password'} description="Не менее 8 символов" isRequired/>
      {page==='register'&&<TextInput label="Повтор пароля" type="password" htmlName="password_confirmation" autoComplete="new-password" value={repeat} onChange={setRepeat} isRequired/>}
      <Stack direction="horizontal" gap={2} wrap="wrap">
       <Action primary type="submit" busy={busy}>{page==='login'?'Войти':'Создать аккаунт'}</Action>
       <Action disabled={busy} onClick={()=>navigateAuth(page==='login'?'register':'login')}>{page==='login'?'Создать аккаунт':'Войти в аккаунт'}</Action>
       <Action disabled={busy} onClick={()=>navigate(returnToCheckout?'checkout':'search')}>Вернуться</Action>
      </Stack>
     </Stack>
    </form>
    <RailArtwork/>
   </Stack>}
   {page==='checkout'&&trip&&<Checkout trip={trip} seats={seats} seat={seat} onSelect={setSeat} onBack={()=>navigate('search')} onLogin={()=>navigateAuth('login')} onRegister={()=>navigateAuth('register')} onReserve={reserve} role={user?.role} busy={busy}/>}
   {page==='orders'&&<TicketsView orders={orders} now={now} busy={busy} cashier={user?.role!=='customer'} onRefresh={()=>void run(loadOrders)} onAction={(id,action)=>run(async()=>{await api(`/bookings/${id}/${action}`,{});await loadOrders();setNotice('Статус заказа обновлён.');})} onReviewChange={(id,review)=>setOrders(previous=>previous.map(order=>order.id===id?{...order,review}:order))}/>}
   {page==='reports'&&<ReportsView/>}
   {page==='admin'&&user?.role==='admin'&&<Stack gap={2} className="workspace">
    <nav aria-label="Разделы управления"><Action pressed={adminArea==='directories'} onClick={()=>setAdminArea('directories')}>Справочники и рейсы</Action><Action pressed={adminArea==='routes'} onClick={()=>setAdminArea('routes')}>Маршруты</Action><Action pressed={adminArea==='carriages'} onClick={()=>setAdminArea('carriages')}>Вагоны</Action></nav>
    <section hidden={adminArea!=='directories'}><Admin/></section><section hidden={adminArea!=='routes'}><Routes/></section><section hidden={adminArea!=='carriages'}><Carriages/></section>
   </Stack>}
  </main>
 </>;
}

createRoot(document.getElementById('root')!).render(<InternationalizationProvider locale="ru-RU" messages={{'ru-RU':ru}}><Theme theme={themes[defaultThemeSlug]} mode={themeModes[defaultThemeSlug]??'light'}><App/></Theme></InternationalizationProvider>);
