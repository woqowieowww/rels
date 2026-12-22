from datetime import datetime,timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy import text
from backend.db import engine, rows


def insert_car_seats(c, trip, number, kind, count):
    if kind is not None:
        c.execute(text('INSERT INTO trip_carriages(trip_id,car,layout_kind) VALUES(:trip,:car,:kind)'),
                  dict(trip=trip,car=number,kind=kind))
    c.execute(text('''INSERT INTO seats(trip_id,car,number)
        SELECT :trip,:car,n FROM generate_series(1,:count) n'''),dict(trip=trip,car=number,count=count))


def create_router(current):
    router=APIRouter(prefix='/api/admin')

    def admin(user=Depends(current)):
        if user['role']!='admin':
            raise HTTPException(403,'Требуется роль администратора')
        return user

    def audit(c,entity,identifier,user):
        c.execute(text("INSERT INTO audit(entity,entity_id,action,actor_id) VALUES(:e,:id,'ADMIN_UPDATE',:actor)"),dict(e=entity,id=identifier,actor=user['id']))

    @router.get('/stations')
    def stations(user=Depends(admin)):
        with engine.connect() as c:
            return rows(c,'SELECT * FROM station_details ORDER BY id')

    @router.get('/cities')
    def cities(user=Depends(admin)):
        with engine.connect() as c:
            return rows(c,'SELECT * FROM city_details ORDER BY name')

    @router.post('/cities')
    def save_city(body: City,user=Depends(admin)):
        with engine.begin() as c:
            query = ('UPDATE cities SET name=:name WHERE id=:id' if body.id
                     else 'INSERT INTO cities(name) VALUES(:name)')
            result = rows(c, query+' RETURNING id', **body.model_dump())
            if not result:
                raise HTTPException(404,'Город не найден')
            params = dict(id=result[0]['id'], aliases=body.aliases)
            c.execute(text('DELETE FROM city_aliases WHERE city_id=:id'),params)
            c.execute(text('INSERT INTO city_aliases SELECT :id,unnest(CAST(:aliases AS text[])) ON CONFLICT DO NOTHING'),params)
            audit(c,'cities',result[0]['id'],user)
            return result[0]

    @router.post('/stations')
    def station(body: Station,user=Depends(admin)):
        try:
            ZoneInfo(body.timezone)
        except (ZoneInfoNotFoundError, ValueError):
            raise HTTPException(422,'Неизвестная временная зона')
        with engine.begin() as c:
            if body.id:
                result=rows(c,'UPDATE stations SET name=:name,timezone=:timezone,active=:active,city_id=:city_id WHERE id=:id RETURNING id',**body.model_dump())
            else:
                result=rows(c,'INSERT INTO stations(name,timezone,active,city_id) VALUES(:name,:timezone,:active,:city_id) RETURNING id',**body.model_dump())
            if not result:
                raise HTTPException(404,'Станция не найдена')
            params = dict(id=result[0]['id'], aliases=body.aliases)
            c.execute(text('DELETE FROM station_aliases WHERE station_id=:id'),params)
            c.execute(text('INSERT INTO station_aliases SELECT :id,unnest(CAST(:aliases AS text[])) ON CONFLICT DO NOTHING'),params)
            audit(c,'stations',result[0]['id'],user)
        return result[0]

    @router.get('/trains')
    def trains(user=Depends(admin)):
        with engine.connect() as c:
            return rows(c,'SELECT * FROM trains ORDER BY id')

    @router.post('/trains')
    def train(body: Train,user=Depends(admin)):
        with engine.begin() as c:
            if body.id:
                result=rows(c,'UPDATE trains SET number=:number,name=:name,category=:category,branded=:branded WHERE id=:id RETURNING id',**body.model_dump())
            else:
                result=rows(c,'INSERT INTO trains(number,name,category,branded) VALUES(:number,:name,:category,:branded) RETURNING id',**body.model_dump())
            if not result:
                raise HTTPException(404,'Поезд не найден')
            audit(c,'trains',result[0]['id'],user)
        return result[0]

    @router.get('/users')
    def users(user=Depends(admin)):
        with engine.connect() as c:
            return rows(c,'SELECT id,email,name,role,active FROM users ORDER BY id')

    @router.post('/users/{identifier}')
    def update_user(identifier: int,body: UserUpdate,user=Depends(admin)):
        if identifier==user['id'] and (body.role!='admin' or not body.active):
            raise HTTPException(409,'Нельзя лишить себя административного доступа')
        with engine.begin() as c:
            result=rows(c,'UPDATE users SET role=:role,active=:active WHERE id=:id RETURNING id',id=identifier,**body.model_dump())
            if not result:
                raise HTTPException(404,'Пользователь не найден')
            audit(c,'users',identifier,user)
        return result[0]

    @router.get('/audit')
    def journal(user=Depends(admin)):
        with engine.connect() as c:
            return rows(c,'SELECT * FROM audit ORDER BY id DESC LIMIT 200')

    @router.get('/layouts')
    def layouts(user=Depends(admin)):
        with engine.connect() as c:
            return rows(c,'''SELECT l.*,t.boarding,t.per_km,t.minimum FROM layout_details l
                JOIN tariffs t USING(kind) ORDER BY kind''')

    @router.get('/trips')
    def trips(user=Depends(admin)):
        with engine.connect() as c:
            return rows(c,"SELECT t.*,n.number,n.name,(SELECT min(departure) FROM stops s WHERE s.trip_id=t.id) AS departure FROM trips t JOIN trains n ON n.id=t.train_id ORDER BY t.id DESC")

    @router.get('/routes')
    def routes(user=Depends(admin)):
        with engine.connect() as c:
            return rows(c,'SELECT * FROM routes ORDER BY id')

    @router.get('/routes/{identifier}')
    def route_details(identifier: int,user=Depends(admin)):
        with engine.connect() as c:
            route=rows(c,'SELECT * FROM routes WHERE id=:id',id=identifier)
            if not route:
                raise HTTPException(404,'Маршрут не найден')
            return {**route[0],'stops':rows(c,'SELECT * FROM route_stops WHERE route_id=:id ORDER BY seq',id=identifier)}

    @router.post('/routes')
    def save_route(body: RouteCreate,user=Depends(admin)):
        with engine.begin() as c:
            if body.id:
                route=rows(c,'SELECT id FROM routes WHERE id=:id FOR UPDATE',id=body.id)
                if not route:
                    raise HTTPException(404,'Маршрут не найден')
                if rows(c,'SELECT id FROM trips WHERE route_id=:id LIMIT 1',id=body.id):
                    raise HTTPException(409,'Маршрут использован рейсом. Создайте новую версию.')
                identifier=body.id
                c.execute(text('UPDATE routes SET name=:name,active=:active WHERE id=:id'),dict(name=body.name,active=body.active,id=identifier))
                c.execute(text('DELETE FROM route_stops WHERE route_id=:id'),dict(id=identifier))
            else:
                identifier=rows(c,'INSERT INTO routes(name,active) VALUES(:name,:active) RETURNING id',name=body.name,active=body.active)[0]['id']
            for seq,stop in enumerate(body.stops,1):
                c.execute(text('INSERT INTO route_stops(route_id,seq,station_id,km,arrival_minutes,departure_minutes) VALUES(:id,:seq,:station_id,:km,:arrival_minutes,:departure_minutes)'),dict(id=identifier,seq=seq,**stop.model_dump()))
            audit(c,'routes',identifier,user)
        return {'id':identifier}

    @router.post('/routes/{identifier}/archive')
    def archive_route(identifier: int,user=Depends(admin)):
        with engine.begin() as c:
            result=rows(c,'UPDATE routes SET active=false WHERE id=:id RETURNING id',id=identifier)
            if not result:
                raise HTTPException(404,'Маршрут не найден')
            audit(c,'routes',identifier,user)
        return result[0]

    @router.post('/routes/{identifier}/generate')
    def generate_trip(identifier: int,body: GenerateTrip,user=Depends(admin)):
        with engine.begin() as c:
            route=rows(c,'SELECT id FROM routes WHERE id=:id AND active FOR SHARE',id=identifier)
            if not route:
                raise HTTPException(409,'Маршрут недоступен')
            stops=rows(c,'SELECT * FROM route_stops WHERE route_id=:id ORDER BY seq',id=identifier)
            trip=rows(c,'INSERT INTO trips(train_id,route_id,status,sale_mode) VALUES(:train,:route,:status,:mode) RETURNING id',train=body.train_id,route=identifier,status=body.status,mode=body.sale_mode)[0]['id']
            for s in stops:
                try:
                    arrival = body.start + timedelta(minutes=s['arrival_minutes'])
                    departure = body.start + timedelta(minutes=s['departure_minutes'])
                except OverflowError as error:
                    raise HTTPException(422,'Начало рейса и длительность маршрута выходят за допустимый диапазон дат') from error
                c.execute(text('INSERT INTO stops(trip_id,seq,station_id,arrival,departure,km) VALUES(:trip,:seq,:station,:arrival,:departure,:km)'),dict(trip=trip,seq=s['seq'],station=s['station_id'],arrival=arrival,departure=departure,km=s['km']))
            for car in body.cars:
                insert_car_seats(c,trip,car.number,car.kind,car.count)
            audit(c,'trips',trip,user)
        return {'id':trip}

    @router.post('/trips')
    def create_trip(body: TripCreate,user=Depends(admin)):
        with engine.begin() as c:
            identifier=rows(c,'INSERT INTO trips(train_id,status,sale_mode) VALUES(:t,:status,:mode) RETURNING id',t=body.train_id,status=body.status,mode=body.sale_mode)[0]['id']
            for seq,stop in enumerate(body.stops,1):
                c.execute(text('INSERT INTO stops(trip_id,seq,station_id,arrival,departure,km) VALUES(:t,:seq,:station_id,:arrival,:departure,:km)'),dict(t=identifier,seq=seq,**stop.model_dump()))
            for car in body.cars:
                insert_car_seats(c,identifier,car.number,car.kind,car.count)
            audit(c,'trips',identifier,user)
        return {'id':identifier}

    @router.get('/trips/{identifier}')
    def trip_details(identifier: int,user=Depends(admin)):
        with engine.connect() as c:
            trip=rows(c,'SELECT t.*,EXISTS(SELECT 1 FROM bookings WHERE trip_id=t.id) AS has_bookings FROM trips t WHERE id=:id',id=identifier)
            if not trip:
                raise HTTPException(404,'Рейс не найден')
            return {**trip[0],'stops':rows(c,'SELECT * FROM stops WHERE trip_id=:id ORDER BY seq',id=identifier),'cars':rows(c,'SELECT car AS number,kind,count(*) AS count FROM seat_details WHERE trip_id=:id GROUP BY car,kind ORDER BY car',id=identifier)}

    @router.post('/trips/{identifier}/publish')
    def publish(identifier: int,user=Depends(admin)):
        with engine.begin() as c:
            result=rows(c,"UPDATE trips SET status='published' WHERE id=:id AND status='draft' RETURNING id",id=identifier)
            if not result:
                raise HTTPException(409,'Опубликовать можно только черновик')
            audit(c,'trips',identifier,user)
        return result[0]

    @router.post('/trips/{identifier}/replace')
    def replace(identifier: int,body: TripCreate,user=Depends(admin)):
        with engine.begin() as c:
            if not rows(c,'SELECT id FROM trips WHERE id=:id FOR UPDATE',id=identifier):
                raise HTTPException(404,'Рейс не найден')
            if rows(c,'SELECT id FROM bookings WHERE trip_id=:id LIMIT 1',id=identifier):
                raise HTTPException(409,'Рейс имеет историю заказов. Создайте новый рейс.')
            c.execute(text('DELETE FROM stops WHERE trip_id=:id'),dict(id=identifier))
            c.execute(text('DELETE FROM seats WHERE trip_id=:id'),dict(id=identifier))
            c.execute(text('DELETE FROM trip_carriages WHERE trip_id=:id'),dict(id=identifier))
            c.execute(text('UPDATE trips SET train_id=:train,status=:status,sale_mode=:mode WHERE id=:id'),dict(train=body.train_id,status=body.status,mode=body.sale_mode,id=identifier))
            for seq,stop in enumerate(body.stops,1):
                c.execute(text('INSERT INTO stops(trip_id,seq,station_id,arrival,departure,km) VALUES(:id,:seq,:station_id,:arrival,:departure,:km)'),dict(id=identifier,seq=seq,**stop.model_dump()))
            for car in body.cars:
                insert_car_seats(c,identifier,car.number,car.kind,car.count)
            audit(c,'trips',identifier,user)
        return {'id':identifier}

    @router.post('/trips/{identifier}/cancel')
    def cancel_trip(identifier: int,user=Depends(admin)):
        with engine.begin() as c:
            trip=rows(c,'SELECT id FROM trips WHERE id=:id FOR UPDATE',id=identifier)
            if not trip:
                raise HTTPException(404,'Рейс не найден')
            c.execute(text('SELECT expire_holds()'))
            if rows(c,"SELECT id FROM bookings WHERE trip_id=:id AND status IN ('held','paid') LIMIT 1",id=identifier):
                raise HTTPException(409,'Сначала закройте действующие брони и верните билеты. Массовая компенсация не реализована.')
            c.execute(text("UPDATE trips SET status='cancelled' WHERE id=:id"),dict(id=identifier))
            audit(c,'trips',identifier,user)
        return {'id':identifier}

    @router.get('/carriages')
    def carriages(user=Depends(admin)):
        with engine.connect() as c:
            return rows(c,'SELECT * FROM carriages ORDER BY id')

    @router.post('/carriages')
    def save_carriage(body: Carriage,user=Depends(admin)):
        with engine.begin() as c:
            if body.id:
                result=rows(c,'UPDATE carriages SET inventory_number=:inventory_number,kind=:kind,capacity=:capacity,active=:active WHERE id=:id RETURNING id',**body.model_dump())
            else:
                result=rows(c,'INSERT INTO carriages(inventory_number,kind,capacity,active) VALUES(:inventory_number,:kind,:capacity,:active) RETURNING id',**body.model_dump())
            if not result:
                raise HTTPException(404,'Вагон не найден')
            audit(c,'carriages',result[0]['id'],user)
        return result[0]

    @router.post('/trips/{identifier}/assign-carriage')
    def assign_carriage(identifier: int,body: Assignment,user=Depends(admin)):
        with engine.begin() as c:
            trip=rows(c,'SELECT id,status,sale_mode FROM trips WHERE id=:id FOR UPDATE',id=identifier)
            if not trip:
                raise HTTPException(404,'Рейс не найден')
            if trip[0]['status']=='cancelled' or trip[0]['sale_mode']!='numbered':
                raise HTTPException(409,'Назначение вагона доступно только неотменённому рейсу с местами')
            if rows(c,'SELECT id FROM bookings WHERE trip_id=:id LIMIT 1',id=identifier):
                raise HTTPException(409,'Состав с историей заказов не изменяется')
            stock=rows(c,'SELECT * FROM carriages WHERE id=:id AND active FOR UPDATE',id=body.carriage_id)
            if not stock:
                raise HTTPException(409,'Вагон отсутствует или архивирован')
            if rows(c,"SELECT a.trip_id FROM trip_carriages a JOIN trips t ON t.id=a.trip_id WHERE a.carriage_id=:stock AND a.trip_id<>:trip AND t.status<>'cancelled' AND tstzrange((SELECT min(arrival) FROM stops WHERE trip_id=a.trip_id),(SELECT max(departure) FROM stops WHERE trip_id=a.trip_id),'[]') && tstzrange((SELECT min(arrival) FROM stops WHERE trip_id=:trip),(SELECT max(departure) FROM stops WHERE trip_id=:trip),'[]')",stock=body.carriage_id,trip=identifier):
                raise HTTPException(409,'Вагон назначен на пересекающийся по времени рейс')
            c.execute(text('DELETE FROM seats WHERE trip_id=:trip AND car=:car'),dict(trip=identifier,car=body.number))
            c.execute(text('INSERT INTO trip_carriages(trip_id,car,carriage_id) VALUES(:trip,:car,:stock) ON CONFLICT(trip_id,car) DO UPDATE SET carriage_id=excluded.carriage_id,layout_kind=NULL'),dict(trip=identifier,car=body.number,stock=body.carriage_id))
            insert_car_seats(c,identifier,body.number,None,stock[0]['capacity'])
            audit(c,'trips',identifier,user)
        return {'id':identifier}

    return router

class City(BaseModel):
    id: int | None = None
    name: Annotated[str, StringConstraints(strip_whitespace=True,min_length=2,max_length=100)]
    aliases: list[Annotated[str, StringConstraints(strip_whitespace=True,min_length=1,max_length=100)]] = Field(default_factory=list,max_length=20)


class Station(City):
    timezone: str='Europe/Moscow'
    active: bool=True
    city_id: int | None = None

class Carriage(BaseModel):
    id: int|None=None
    inventory_number: Annotated[str, StringConstraints(strip_whitespace=True,min_length=3,max_length=50)]
    kind: Literal['сидячий','плацкарт','купе']
    capacity: int=Field(ge=1,le=80)
    active: bool=True
    @model_validator(mode='after')
    def capacity_matches(self):
        Car(number=1,kind=self.kind,count=self.capacity)
        return self

class Assignment(BaseModel):
    carriage_id: int
    number: int=Field(ge=1,le=30)

class Train(BaseModel):
    id: int|None=None
    number: Annotated[str, StringConstraints(strip_whitespace=True,min_length=1,max_length=20)]
    name: Annotated[str, StringConstraints(strip_whitespace=True,max_length=100)] = ''
    category: Literal['passenger','fast','express','high_speed','commuter','commuter_express','regional']='passenger'
    branded: bool=False

class UserUpdate(BaseModel):
    role: Literal['customer','cashier','admin','viewer']
    active: bool

class Stop(BaseModel):
    station_id: int
    arrival: datetime
    departure: datetime
    km: int=Field(ge=0)

class Car(BaseModel):
    number: int=Field(ge=1,le=30)
    kind: Literal['сидячий','плацкарт','купе','общий','СВ','люкс','скоростной','комфорт']
    count: int=Field(ge=1,le=80)
    @model_validator(mode='after')
    def capacity(self):
        fixed = {'плацкарт':54,'купе':36,'СВ':18,'люкс':12}
        if self.kind in fixed and self.count!=fixed[self.kind]:
            raise ValueError(f'В вагоне «{self.kind}» должно быть {fixed[self.kind]} мест')
        group = 3 if self.kind=='комфорт' else 4
        if self.kind not in fixed and self.count%group:
            raise ValueError(f'Вместимость должна быть кратна {group}')
        return self

class TripComposition(BaseModel):
    train_id: int
    status: Literal['draft','published']='draft'
    sale_mode: Literal['numbered','unassigned']='numbered'
    cars: list[Car]=Field(default_factory=lambda:[Car(number=1,kind='сидячий',count=48)],max_length=30)

    @model_validator(mode='after')
    def composition(self):
        if (self.sale_mode=='numbered')!=bool(self.cars):
            raise ValueError('Состав с нумерованными местами нужен только для продажи с местом')
        if len({c.number for c in self.cars})!=len(self.cars):
            raise ValueError('Номера вагонов не должны повторяться')
        return self


class TripCreate(TripComposition):
    cars: list[Car]=Field(default_factory=lambda:[Car(number=1,kind='сидячий',count=48),Car(number=2,kind='плацкарт',count=54),Car(number=3,kind='купе',count=36)],max_length=30)
    stops: list[Stop]=Field(min_length=2,max_length=100)

    @model_validator(mode='after')
    def chronology(self):
        if len({s.station_id for s in self.stops})!=len(self.stops):
            raise ValueError('Станции не должны повторяться')
        for i,s in enumerate(self.stops):
            if s.arrival.tzinfo is None or s.departure.tzinfo is None or s.departure<s.arrival:
                raise ValueError('Укажите время с часовым поясом; отправление не раньше прибытия')
            if i and (s.arrival<=self.stops[i-1].departure or s.km<=self.stops[i-1].km):
                raise ValueError('Время и расстояние должны возрастать')
        return self

class RouteStop(BaseModel):
    station_id: int
    km: int=Field(ge=0)
    arrival_minutes: int=Field(ge=0)
    departure_minutes: int=Field(ge=0)

class RouteCreate(BaseModel):
    id: int|None=None
    name: Annotated[str, StringConstraints(strip_whitespace=True,min_length=3,max_length=150)]
    active: bool=True
    stops: list[RouteStop]=Field(min_length=2,max_length=100)
    @model_validator(mode='after')
    def ordered(self):
        if len({s.station_id for s in self.stops})!=len(self.stops):
            raise ValueError('Станции не должны повторяться')
        for i,s in enumerate(self.stops):
            if s.departure_minutes<s.arrival_minutes:
                raise ValueError('Отправление должно быть не раньше прибытия')
            if i and (s.km<=self.stops[i-1].km or s.arrival_minutes<=self.stops[i-1].departure_minutes):
                raise ValueError('Расстояние и время должны возрастать')
        return self

class GenerateTrip(TripComposition):
    start: datetime
    @model_validator(mode='after')
    def validate_start(self):
        if self.start.tzinfo is None:
            raise ValueError('Укажите часовой пояс')
        return self
