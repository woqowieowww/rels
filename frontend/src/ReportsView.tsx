import {useState} from 'react';
import {Action,Stack,Notice} from './ui';
import {api,local,money} from './domain';

interface ReportRow {id?:number; booking_id?:number; created_at?:string; kind:string; operations:number; amount:string}
const titles:Record<string,string>={finance:'Доходы',directions:'Направления',occupancy:'Загрузка нумерованных мест',operations:'Реестр операций'};
const labels:Record<string,string>={SALE_SUCCESS:'Продажа',REFUND_SUCCESS:'Возврат'};
const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date());
const pageSize=18;
const kopecks=(amount:string)=>{
 const [rubles,part='']=String(amount).split('.');
 return BigInt(rubles)*100n+BigInt(part.padEnd(2,'0'));
};

export function ReportsView(){
 const [kind,setKind]=useState('finance'),[start,setStart]=useState(date.slice(0,7)+'-01'),[end,setEnd]=useState(date);
 const [operation,setOperation]=useState('');
 const [result,setResult]=useState<{kind:string;query:string;rows:ReportRow[]}|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[page,setPage]=useState(0);
 const operations=result?.kind==='operations',occupancy=result?.kind==='occupancy';
 const records=result?.rows??[];
 const pages=Math.max(1,Math.ceil(records.length/pageSize));
 const total=result?.kind==='finance'?records.reduce((sum,row)=>sum+(row.kind==='SALE_SUCCESS'?1n:-1n)*kopecks(row.amount),0n):0n;

 async function load(){
  const query=new URLSearchParams({start,end,kind});
  if(kind==='operations'&&operation)query.set('operation',operation);
  setBusy(true);setError('');setResult(null);setPage(0);
  try{setResult({query:query.toString(),kind,rows:await api<ReportRow[]>(`/reports?${query}`)});}
  catch(err){setError((err as Error).message);}
  finally{setBusy(false);}
 }

 return <Stack gap={3}>
  <h1>Отчёты</h1>
  <form className="panel" onSubmit={event=>{event.preventDefault();void load();}}>
   <Stack direction="horizontal" wrap="wrap" gap={2} vAlign="end">
    <label>Отчёт<select value={kind} onChange={event=>{setKind(event.target.value);setResult(null);}}>{Object.entries(titles).map(([key,title])=><option key={key} value={key}>{title}</option>)}</select></label>
    {kind==='operations'&&<label>Вид операции<select value={operation} onChange={event=>{setOperation(event.target.value);setResult(null);}}>
     <option value="">Все</option>{Object.entries(labels).map(([key,title])=><option key={key} value={key}>{title}</option>)}
    </select></label>}
    <label>С<input type="date" required value={start} max={end} onChange={event=>{setStart(event.target.value);setResult(null);}}/></label>
    <label>По<input type="date" required value={end} min={start} onChange={event=>{setEnd(event.target.value);setResult(null);}}/></label>
    <Action type="submit" primary busy={busy}>Сформировать</Action>
    {result&&<Action href={`/api/reports?${result.query}&export=true`}>Скачать CSV</Action>}
   </Stack>
  </form>
  <p className="muted">Даты отчёта по московскому времени.</p>
  {busy&&<p role="status">Формируем отчёт…</p>}
  {error&&<Notice error>{error}</Notice>}
  {result&&!records.length&&<Notice>За выбранный период записей нет.</Notice>}
  {result&&records.length>0&&<>
   <Stack className="table-scroll"><table>
    <caption>{titles[result.kind]}</caption>
    <thead><tr><th scope="col">{occupancy?'Участок':operations?'Операция':'Операция / направление'}</th>
     {operations?<><th scope="col">Заказ</th><th scope="col">Время</th></>:<th scope="col">{occupancy?'Продано':'Количество'}</th>}
     <th scope="col">{occupancy?'Вместимость':'Сумма'}</th>{occupancy&&<th scope="col">Загрузка</th>}</tr></thead>
    <tbody>{records.slice(page*pageSize,(page+1)*pageSize).map(row=><tr key={row.id??row.kind}>
     <th scope="row">{labels[row.kind]||row.kind}{row.id&&` № ${row.id}`}</th>
     {operations?<><td>{row.booking_id}</td><td>{local(row.created_at)}</td></>:<td>{row.operations}</td>}
     <td>{occupancy?row.amount:money(row.amount)}</td>{occupancy&&<td>{Number(row.amount)?`${(100*row.operations/Number(row.amount)).toFixed(1)}%`:'Нет мест'}</td>}
    </tr>)}</tbody>
   </table></Stack>
   {pages>1&&<Stack direction="horizontal" gap={2} vAlign="center"><Action disabled={page===0} onClick={()=>setPage(page-1)}>Назад</Action><p>{page+1} из {pages}</p><Action disabled={page+1===pages} onClick={()=>setPage(page+1)}>Дальше</Action></Stack>}
   {result.kind==='finance'&&<p className="net-income">Чистая выручка <strong>{money(Number(total)/100)}</strong></p>}
  </>}
 </Stack>;
}
