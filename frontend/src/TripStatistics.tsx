import {useState, type FormEvent} from 'react';
import {api, money} from './domain';
import {Action, Notice, Stack} from './ui';

interface Statistics {
 tickets: number;
 refunds: number;
 sales_amount: string;
 refund_amount: string;
 net_amount: string;
 directions: {origin_id: number; destination_id: number; origin: string; destination: string; tickets: number}[];
}

export function TripStatistics() {
 const [today] = useState(() => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Moscow'}).format(new Date()));
 const [start, setStart] = useState(today.slice(0, 7) + '-01');
 const [end, setEnd] = useState(today);
 const [result, setResult] = useState<Statistics | null>(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');

 async function load(event: FormEvent) {
  event.preventDefault();
  setBusy(true);
  setError('');
  setResult(null);
  try {
   const query = new URLSearchParams({start, end});
   setResult(await api<Statistics>(`/bookings/statistics?${query}`));
  } catch (err) {
   setError((err as Error).message);
  } finally {
   setBusy(false);
  }
 }

 const totals = result && [
  ['Куплено билетов', result.tickets],
  ['Возвращено билетов', result.refunds],
  ['Оплачено', money(result.sales_amount)],
  ['Возвращено', money(result.refund_amount)],
  ['Расходы с учётом возвратов', money(result.net_amount)],
 ];

 return <Stack as="section" className="panel" gap={3} aria-label="Статистика поездок">
  <form onSubmit={load}>
   <Stack direction="horizontal" wrap="wrap" gap={2} vAlign="end">
    <label>С<input type="date" required value={start} max={end} disabled={busy} onChange={event => {setStart(event.target.value); setResult(null); setError('');}}/></label>
    <label>По<input type="date" required value={end} min={start} disabled={busy} onChange={event => {setEnd(event.target.value); setResult(null); setError('');}}/></label>
    <Action type="submit" primary busy={busy}>Сформировать</Action>
   </Stack>
  </form>
  <p className="muted">Покупки и возвраты учитываются по дате операции, по московскому времени.</p>
  {busy && <p role="status">Загружаем статистику…</p>}
  {error && <Notice error>{error}</Notice>}
  {result && !result.tickets && !result.refunds && <Notice>За этот период покупок и возвратов нет.</Notice>}
  {result && totals && (result.tickets > 0 || result.refunds > 0) && <>
   <table>
    <caption>Покупки и возвраты</caption>
    <tbody>{totals.map(([label, value]) => <tr key={label}><th scope="row">{label}</th><td>{value}</td></tr>)}</tbody>
   </table>
   {result.directions.length > 0 && <table>
    <caption>Топ направлений по числу покупок</caption>
    <thead><tr><th scope="col">Направление</th><th scope="col">Билеты</th></tr></thead>
    <tbody>{result.directions.map(direction => <tr key={`${direction.origin_id}-${direction.destination_id}`}>
     <th scope="row" style={{overflowWrap: 'anywhere'}}>{direction.origin} → {direction.destination}</th><td>{direction.tickets}</td>
    </tr>)}</tbody>
   </table>}
  </>}
 </Stack>;
}
