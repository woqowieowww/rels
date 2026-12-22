import {useEffect, useState, type FormEvent} from 'react';
import {api} from './domain';

type CarriageKind = 'сидячий' | 'плацкарт' | 'купе';
interface Carriage {
 id: number;
 inventory_number: string;
 kind: CarriageKind;
 capacity: number;
 active: boolean;
}
type CarriageForm = Omit<Carriage, 'id'> & {id?: number};
interface TripSummary {
 id: number;
 number: string;
 departure: string | null;
 status: 'draft' | 'published' | 'cancelled';
 sale_mode: 'numbered' | 'unassigned';
}
const capacities: Record<CarriageKind, number> = {сидячий: 48, плацкарт: 54, купе: 36};

export function Carriages() {
 const [carriages, setCarriages] = useState<Carriage[]>([]);
 const [trips, setTrips] = useState<TripSummary[]>([]);
 const [edit, setEdit] = useState<CarriageForm | null>(null);
 const [error, setError] = useState('');
 const [busy, setBusy] = useState(false);
 const [note, setNote] = useState('');

 async function run(operation: () => Promise<void>) {
  if (busy) return;
  setBusy(true);
  setError('');
  setNote('');
  try { await operation(); }
  catch (err) { setError((err as Error).message); }
  finally { setBusy(false); }
 }

 async function load() {
  const [stock, schedule] = await Promise.all([
   api<Carriage[]>('/admin/carriages'), api<TripSummary[]>('/admin/trips'),
  ]);
  setCarriages(stock);
  setTrips(schedule);
 }

 useEffect(() => { void run(load); }, []);

 function update(values: Partial<CarriageForm>) {
  setEdit(current => current ? {...current, ...values} : null);
 }

 function save(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (!edit) return;
  void run(async () => {
   await api('/admin/carriages', edit);
   setEdit(null);
   await load();
  });
 }

 function assign(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const fields = new FormData(event.currentTarget);
  if (!confirm('Заменить места выбранного вагона в рейсе?')) return;
  void run(async () => {
   await api(`/admin/trips/${Number(fields.get('trip'))}/assign-carriage`, {
    carriage_id: Number(fields.get('stock')), number: Number(fields.get('number')),
   });
   setNote('Вагон назначен, места сформированы');
  });
 }

 const eligibleTrips = trips.filter(trip => trip.status !== 'cancelled' && trip.sale_mode === 'numbered');
 return <section>
  <h2>Физические вагоны</h2>
  <p>Назначение заменяет места выбранного номера вагона. Любая история заказов блокирует изменение состава. Один физический вагон не назначается на пересекающиеся по времени рейсы.</p>
  {error && <p role="alert" className="error">{error}</p>}
  {note && <p role="status">{note}</p>}
  {busy && <p role="status">Обновляем список вагонов…</p>}
  <button disabled={busy} onClick={() => setEdit({inventory_number: '', kind: 'сидячий', capacity: 48, active: true})}>Создать физический вагон</button>
  {edit && <form className="search" aria-label="Физический вагон" onSubmit={save}>
   <label>Инвентарный номер<input required disabled={busy} value={edit.inventory_number} onChange={event => update({inventory_number: event.target.value})}/></label>
   <label>Тип вагона<select disabled={busy} value={edit.kind} onChange={event => {
    const kind = event.target.value as CarriageKind;
    update({kind, capacity: capacities[kind]});
   }}>{(Object.keys(capacities) as CarriageKind[]).map(kind => <option key={kind}>{kind}</option>)}</select></label>
   <label>Вместимость<input required disabled={busy} type="number" min={1} max={80} value={edit.capacity} onChange={event => update({capacity: Number(event.target.value)})}/></label>
   <label>Активен<input disabled={busy} type="checkbox" checked={edit.active} onChange={event => update({active: event.target.checked})}/></label>
   <button disabled={busy}>Сохранить вагон</button>
   <button disabled={busy} type="button" onClick={() => setEdit(null)}>Отменить</button>
  </form>}
  <form className="search" aria-label="Назначение вагона" onSubmit={assign}>
   <label>Рейс<select required disabled={busy} name="trip">
    <option value="">Выберите рейс</option>
    {eligibleTrips.map(trip => <option key={trip.id} value={trip.id}>#{trip.id} · {trip.number} · {trip.departure}</option>)}
   </select></label>
   <label>Физический вагон<select required disabled={busy} name="stock">
    <option value="">Выберите вагон</option>
    {carriages.filter(carriage => carriage.active).map(carriage => <option key={carriage.id} value={carriage.id}>{carriage.inventory_number} · {carriage.kind}</option>)}
   </select></label>
   <label>Номер в составе<input disabled={busy} type="number" required name="number" min={1} max={30}/></label>
   <button disabled={busy}>Назначить вагон</button>
  </form>
  {carriages.map(carriage => <article key={carriage.id}>
   <h3>{carriage.inventory_number} · {carriage.kind} · {carriage.capacity} мест</h3>
   <p>{carriage.active ? 'Активен' : 'Архив'}</p>
   <button disabled={busy} onClick={() => setEdit(carriage)}>Редактировать вагон</button>
  </article>)}
  {!busy && !carriages.length && <p>Физических вагонов пока нет. Создайте вагон и назначьте его на рейс без заказов.</p>}
 </section>;
}
