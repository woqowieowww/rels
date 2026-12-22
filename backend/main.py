import csv
import hashlib
import io
import json
import re
import secrets
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Annotated, Literal
from zoneinfo import ZoneInfo
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import FastAPI, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field, StringConstraints, model_validator
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from backend.db import engine, rows
from backend.rail_service import router as rail_router
from backend.ticket_pdf import render_ticket
from backend.security import LoginAttempts, configure_security

app = FastAPI(title='Рельс')
configure_security(app)
app.include_router(rail_router)
hasher = PasswordHasher()
login_attempts = LoginAttempts()

def csv_safe(value):
    """Не позволяет названиям станций и направлений интерпретироваться как формулы в CSV."""
    value=str(value)
    return "'"+value if value.lstrip().startswith(('=','+','-','@','\t','\r')) else value

@app.exception_handler(DBAPIError)
async def database_error(request, exc):
    code = getattr(exc.orig, 'sqlstate', '')
    message = 'Место уже занято. Выберите другое.' if code == '23P01' else str(exc.orig).split('\n')[0] if code=='P0001' else 'Запись уже существует.' if code=='23505' else 'Операция отклонена базой данных. Проверьте состояние брони и введённые данные.'
    return Response(json.dumps({'detail': message}, ensure_ascii=False), status_code=409 if code else 503, media_type='application/json')

def current(request: Request):
    """В базе хранится хеш токена; отключённая учётная запись теряет доступ сразу."""
    token = request.cookies.get('session', '')
    with engine.begin() as c:
        found = rows(c, 'SELECT u.id,u.name,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=:token AND s.expires_at>now() AND u.active', token=hashlib.sha256(token.encode()).hexdigest())
    if not found:
        raise HTTPException(401, 'Войдите в систему')
    return found[0]

def staff(user=Depends(current)):
    if user['role'] not in ('admin','viewer'):
        raise HTTPException(403, 'Недостаточно прав')
    return user


def customer(user=Depends(current)):
    if user['role'] != 'customer':
        raise HTTPException(403, 'Раздел доступен пассажирам')
    return user

class Credentials(BaseModel):
    email: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r'^[^\s@]+@[^\s@]+\.[^\s@]+$', max_length=254)]
    password: str = Field(min_length=8,max_length=128)


class Registration(Credentials):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)] = 'Пассажир'


def open_session(c, user_id: int, content: dict, *, secure=False) -> JSONResponse:
    """Выдаёт новый токен; флаг Secure включается при HTTPS и в обязательном HTTPS-режиме."""
    token = secrets.token_urlsafe(32)
    c.execute(text('INSERT INTO sessions(token,user_id) VALUES(:token,:uid)'),
              dict(token=hashlib.sha256(token.encode()).hexdigest(), uid=user_id))
    response = JSONResponse(content)
    response.set_cookie('session', token, httponly=True, secure=secure, samesite='strict', max_age=43200)
    return response

@app.get('/api/health')
def health():
    with engine.connect() as c:
        c.execute(text('SELECT 1'))
    return {'status':'ok'}

@app.post('/api/auth/register')
def register(body: Registration, request: Request):
    password_hash = hasher.hash(body.password)
    with engine.begin() as c:
        users = rows(c, """INSERT INTO users(email, name, password, role)
            VALUES(:email, :name, :password, 'customer') ON CONFLICT (email) DO NOTHING
            RETURNING id, name, role""", email=body.email.lower(), name=body.name, password=password_hash)
        if not users:
            raise HTTPException(409, 'Этот email уже зарегистрирован. Войдите в аккаунт.')
        user = users[0]
        return open_session(c, user['id'], {'message': 'Аккаунт создан.', 'user': user},
                            secure=app.state.https_only or request.url.scheme=='https')

@app.post('/api/auth/login')
def login(body: Credentials, request: Request):
    attempt_key = (request.client.host if request.client else '', body.email.lower())
    login_attempts.check(attempt_key)
    with engine.begin() as c:
        found=rows(c,'SELECT * FROM users WHERE email=:email AND active',email=body.email.lower())
        try:
            if not found or not hasher.verify(found[0]['password'],body.password):
                raise HTTPException(401,'Неверный логин или пароль')
        except VerificationError:
            raise HTTPException(401,'Неверный логин или пароль')
        response = open_session(c, found[0]['id'], {}, secure=app.state.https_only or request.url.scheme=='https')
    login_attempts.clear(attempt_key)
    return response

@app.get('/api/auth/me')
def me(user=Depends(current)):
    return user

@app.post('/api/auth/logout')
def logout(request: Request):
    with engine.begin() as c:
        c.execute(text('DELETE FROM sessions WHERE token=:t'),dict(t=hashlib.sha256(request.cookies.get('session','').encode()).hexdigest()))
    response=Response('{}',media_type='application/json'); response.delete_cookie('session'); return response

@app.get('/api/stations')
def stations():
    with engine.connect() as c:
        return rows(c, """SELECT s.*, c.name AS city FROM station_details s
            LEFT JOIN cities c ON c.id=s.city_id WHERE s.active ORDER BY s.name""")

class Passenger(BaseModel):
    name: str = Field(min_length=3,max_length=150)
    birth: date
    document: str = Field(min_length=6,max_length=30)
    document_type: Literal['passport_ru','birth_certificate','foreign'] = 'foreign'
    contact: EmailStr
    @model_validator(mode='after')
    def validate_passenger(self):
        if self.birth>date.today() or self.birth.year<1900:
            raise ValueError('Некорректная дата рождения')
        self.name = ' '.join(self.name.split())
        if len(self.name.split()) < 2:
            raise ValueError('Укажите фамилию и имя пассажира')
        patterns = {
            'passport_ru': r'[0-9]{10}',
            'birth_certificate': r'[IVXLCDM]{1,5}-?[А-ЯЁ]{2}[0-9]{6}',
            'foreign': r'[A-ZА-ЯЁ0-9][A-ZА-ЯЁ0-9-]{5,29}',
        }
        self.document = ''.join(self.document.upper().split()).replace('–', '-')
        if not re.fullmatch(patterns[self.document_type], self.document):
            raise ValueError('Номер не соответствует выбранному типу документа')
        return self

class Reservation(BaseModel):
    trip_id: int
    seat_id: int | None = None
    from_seq: int
    to_seq: int
    passenger: Passenger

def accessible(c, booking, user):
    """Чужой заказ скрывается за 404; кассиру и администратору доступен общий реестр."""
    found=rows(c,'''SELECT d.* FROM bookings b JOIN booking_details d ON d.id=b.id
                    WHERE b.id=:b FOR UPDATE OF b''',b=booking)
    if not found or (found[0]['owner_id']!=user['id'] and user['role'] not in ('cashier','admin')):
        raise HTTPException(404,'Билет не найден')
    if user['role']=='viewer':
        raise HTTPException(403,'Недостаточно прав')
    return found[0]

@app.post('/api/bookings')
def reserve(body: Reservation,user=Depends(current)):
    """Стоимость и доступность места определяет БД, а не поля запроса клиента."""
    if user['role'] not in ('customer','cashier','admin'):
        raise HTTPException(403,'Недостаточно прав')
    with engine.begin() as c:
        result=rows(c,'SELECT reserve_seat(:u,:t,:s,:f,:d,CAST(:p AS jsonb)) AS id',u=user['id'],t=body.trip_id,s=body.seat_id,f=body.from_seq,d=body.to_seq,p=body.passenger.model_dump_json())[0]
    return result

@app.get('/api/bookings')
def bookings(user=Depends(current)):
    if user['role']=='viewer':
        raise HTTPException(403,'Недостаточно прав')
    with engine.begin() as c:
        c.execute(text('SELECT expire_holds()'))
        records = rows(c,"""SELECT b.*, (b.snapshot->>'car')::int AS car,
            (b.snapshot->>'number')::int AS number,b.snapshot->>'kind' AS kind,
            CASE WHEN r.booking_id IS NOT NULL THEN jsonb_build_object('rating',r.rating,'comment',r.comment) END AS review
            FROM booking_details b LEFT JOIN trip_reviews r ON r.booking_id=b.id AND :customer
            WHERE b.owner_id=:u OR :staff ORDER BY b.id DESC""",u=user['id'],
            staff=user['role'] in ('cashier','admin'),customer=user['role']=='customer')
        return [{**record,'amount':str(record['amount'])} for record in records]


def report_period(start: date, end: date):
    """Включает весь последний день по Москве через исключающую верхнюю границу периода."""
    if start > end:
        raise HTTPException(422, 'Начало периода позже окончания')
    if end == date.max:
        raise HTTPException(422, 'Укажите более раннюю дату окончания')
    zone = ZoneInfo('Europe/Moscow')
    return datetime.combine(start, time.min, zone), datetime.combine(end + timedelta(days=1), time.min, zone)


@app.get('/api/bookings/statistics')
def trip_statistics(start: date, end: date, user=Depends(customer)):
    from_time, to_time = report_period(start, end)
    with engine.connect() as c:
        totals = rows(c, 'SELECT * FROM passenger_trip_stats(:owner, :start, :end)',
                      owner=user['id'], start=from_time, end=to_time)[0]
    return {**totals, **{key: str(totals[key]) for key in ('sales_amount', 'refund_amount', 'net_amount')}}


class TripReview(BaseModel):
    rating: int = Field(strict=True, ge=1, le=10)
    comment: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] = ''


@app.put('/api/bookings/{booking}/review')
def save_review(booking: int, body: TripReview, user=Depends(customer)) -> TripReview:
    with engine.begin() as c:
        accessible(c, booking, user)
        c.execute(text('CALL save_trip_review(:booking, CAST(:rating AS smallint), :comment)'),
                  dict(booking=booking, **body.model_dump()))
    return body


@app.delete('/api/bookings/{booking}/review')
def delete_review(booking: int, user=Depends(customer)) -> dict[str, None]:
    with engine.begin() as c:
        accessible(c, booking, user)
        c.execute(text('DELETE FROM trip_reviews WHERE booking_id=:booking'), dict(booking=booking))
    return {'review': None}

@app.post('/api/bookings/{booking}/{action}')
def action(booking: int,action: str,user=Depends(current)):
    if action not in ('pay','fail','refund','cancel'):
        raise HTTPException(404)
    with engine.begin() as c:
        record = accessible(c,booking,user)
        if action=='cancel':
            if record['status'] not in ('held','cancelled'):
                raise HTTPException(409,'Отменить можно только действующее бронирование')
            c.execute(text("UPDATE bookings SET status='cancelled' WHERE id=:b AND status='held'"),dict(b=booking))
        elif action=='refund':
            c.execute(text('SELECT refund_ticket(:b)'),dict(b=booking))
        else:
            c.execute(text('SELECT checkout_demo(:b,:success)'),dict(b=booking,success=action=='pay'))
    return {'message':'Операция выполнена'}

@app.get('/api/bookings/{booking}/pdf')
def pdf(booking: int,user=Depends(current)):
    with engine.begin() as c:
        b=accessible(c,booking,user)
    if b['status'] not in ('paid','refunded'):
        raise HTTPException(409,'Билет ещё не оплачен')
    try:
        content = render_ticket(b)
    except FileNotFoundError as error:
        raise HTTPException(503, str(error)) from error
    return Response(content,media_type='application/pdf',headers={'Content-Disposition':f'attachment; filename=ticket-{booking}.pdf'})

@app.get('/api/reports')
def reports(start: date,end: date,export: bool=False,kind: str='finance',
            operation: Literal['SALE_SUCCESS','REFUND_SUCCESS'] | None = None,user=Depends(staff)):
    from_time, to_time = report_period(start, end)
    queries={
        'finance':"""SELECT kind,count(*) AS operations,sum(amount) AS amount FROM payment_details
            WHERE created_at>=:start AND created_at<:end GROUP BY kind ORDER BY kind DESC""",
        'directions':"""SELECT i.origin || ' → ' || i.destination AS kind,
            count(*) AS operations,sum(b.amount) AS amount
            FROM payments p JOIN bookings b ON b.id=p.booking_id
            JOIN ticket_prints i ON i.booking_id=b.id
            WHERE p.kind='SALE_SUCCESS' AND p.created_at>=:start AND p.created_at<:end
            GROUP BY 1 ORDER BY operations DESC,kind""",
        'operations':"""SELECT p.id,b.id AS booking_id,p.kind,p.created_at,1 AS operations,b.amount
            FROM payments p JOIN bookings b ON b.id=p.booking_id
            WHERE p.created_at>=:start AND p.created_at<:end
              AND (CAST(:operation AS text) IS NULL OR p.kind=:operation)
            ORDER BY p.created_at DESC,p.id DESC""",
        'occupancy':"""SELECT 'Рейс ' || t.id || ' · ' || sa.name || ' → ' || sz.name AS kind,
            (SELECT count(*) FROM bookings b WHERE b.trip_id=t.id AND b.car IS NOT NULL
                AND b.status='paid' AND b.from_seq<=a.seq AND b.to_seq>=z.seq) AS operations,
            (SELECT count(*) FROM seats s WHERE s.trip_id=t.id) AS amount
            FROM trips t JOIN stops a ON a.trip_id=t.id JOIN stops z ON z.trip_id=t.id AND z.seq=a.seq+1
            JOIN stations sa ON sa.id=a.station_id JOIN stations sz ON sz.id=z.station_id
            WHERE t.sale_mode='numbered' AND t.status='published' AND a.departure>=:start AND a.departure<:end
            ORDER BY t.id,a.seq"""
    }
    if kind not in queries:
        raise HTTPException(422,'Неизвестный отчёт')
    with engine.connect() as c:
        data=rows(c,queries[kind],start=from_time,end=to_time,operation=operation)
    if export:
        output=io.StringIO()
        writer=csv.writer(output)
        names = {'SALE_SUCCESS':'Продажа','REFUND_SUCCESS':'Возврат'}
        if kind=='operations':
            writer.writerow(['№ операции','№ заказа','Операция','Время','Сумма, ₽'])
            writer.writerows((r['id'],r['booking_id'],names[r['kind']],r['created_at'],r['amount']) for r in data)
        else:
            writer.writerow(['Участок','Продано мест','Всего мест'] if kind=='occupancy' else ['Операция / направление','Количество','Сумма, ₽'])
            writer.writerows((csv_safe(names.get(r['kind'],r['kind'])),r['operations'],r['amount']) for r in data)
        return Response('\ufeff'+output.getvalue(),media_type='text/csv',headers={'Content-Disposition':'attachment; filename=report.csv'})
    return [{**record,'amount':str(record['amount'])} for record in data]

@app.get('/api/trips/{trip}')
def trip_detail(trip: int):
    with engine.connect() as c:
        return rows(c,'SELECT s.*,st.name,st.timezone FROM stops s JOIN stations st ON st.id=s.station_id JOIN trips t ON t.id=s.trip_id WHERE s.trip_id=:t AND t.status=\'published\' ORDER BY seq',t=trip)

from backend.admin import create_router
app.include_router(create_router(current))

frontend_dist = Path(__file__).resolve().parents[1] / 'frontend' / 'dist'
if frontend_dist.is_dir():
    app.mount('/',StaticFiles(directory=frontend_dist,html=True),name='frontend')
