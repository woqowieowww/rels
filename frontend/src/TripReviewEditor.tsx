import {useState, type FormEvent} from 'react';
import {Dialog} from '@astryxdesign/core/Dialog';
import {TextArea} from '@astryxdesign/core/TextArea';
import {api, type Order, type TripReview} from './domain';
import {Action, Notice, Stack} from './ui';

export function TripReviewEditor({order, onClose, onChange}: {
 order: Order;
 onClose: () => void;
 onChange: (review: TripReview | null) => void;
}) {
 const [rating, setRating] = useState(order.review?.rating.toString() ?? '');
 const [comment, setComment] = useState(order.review?.comment ?? '');
 const [confirmDelete, setConfirmDelete] = useState(false);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const title = order.review ? 'Изменить отзыв' : 'Оценить поездку';
 const path = `/bookings/${order.id}/review`;

 async function save(event: FormEvent) {
  event.preventDefault();
  setBusy(true);
  setError('');
  try {
   onChange(await api<TripReview>(path, {rating: Number(rating), comment}, 'PUT'));
  } catch (err) {
   setError((err as Error).message);
   setBusy(false);
  }
 }

 async function remove() {
  setBusy(true);
  setError('');
  try {
   await api(path, undefined, 'DELETE');
   onChange(null);
  } catch (err) {
   setError((err as Error).message);
   setBusy(false);
  }
 }

 return <Dialog aria-label={title} isOpen onOpenChange={open => {if (!open && !busy) onClose();}} purpose="form" padding={4}>
  <Stack gap={3}>
   <h2>{title}</h2>
   <p style={{overflowWrap: 'anywhere'}}>Заказ № {order.id} · {order.snapshot?.origin} → {order.snapshot?.destination}</p>
   {error && <Notice error>{error}</Notice>}
   {busy && <p role="status">{confirmDelete ? 'Удаляем отзыв…' : 'Сохраняем отзыв…'}</p>}
   {confirmDelete ? <Stack gap={2}>
    <p>Удалить оценку и текст отзыва?</p>
    <Stack direction="horizontal" wrap="wrap" gap={2}>
     <Action primary busy={busy} onClick={() => void remove()}>Удалить</Action>
     <Action disabled={busy} onClick={() => {setConfirmDelete(false); setError('');}}>Назад</Action>
    </Stack>
   </Stack> : <form onSubmit={save}>
    <Stack gap={3}>
     <label>Оценка от 1 до 10<select value={rating} required disabled={busy} onChange={event => setRating(event.target.value)}>
      <option value="">Выберите оценку</option>
      {Array.from({length: 10}, (_, index) => index + 1).map(value => <option key={value} value={value}>{value}</option>)}
     </select></label>
     <TextArea label="Комментарий (необязательно)" value={comment} onChange={setComment} htmlMaxLength={1000} isDisabled={busy}/>
     <Stack direction="horizontal" wrap="wrap" gap={2}>
      <Action type="submit" primary busy={busy}>Сохранить</Action>
      <Action disabled={busy} onClick={onClose}>Отменить</Action>
      {order.review && <Action disabled={busy} onClick={() => {setConfirmDelete(true); setError('');}}>Удалить отзыв</Action>}
     </Stack>
    </Stack>
   </form>}
  </Stack>
 </Dialog>;
}
