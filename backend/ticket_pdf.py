from datetime import datetime
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape
from zoneinfo import ZoneInfo

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def render_ticket(booking):
    """Печатает сохранённые реквизиты билета; пользовательский текст экранируется перед вёрсткой."""
    font = next((path for path in (
        Path('C:/Windows/Fonts/arial.ttf'),
        Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'),
    ) if path.is_file()), None)
    if font is None:
        raise FileNotFoundError('Не найден шрифт для русского PDF')
    pdfmetrics.registerFont(TTFont('RailTicket', str(font)))
    snapshot = booking['snapshot'] or {}
    accent = colors.HexColor('#a63e15')
    ink = colors.HexColor('#222b30')
    muted = colors.HexColor('#53605c')
    line = colors.HexColor('#e7e4df')
    paper = colors.HexColor('#fff9f2')

    def paragraph(value, size=12, color=ink):
        return Paragraph(escape(str(value or '')), ParagraphStyle('rail',fontName='RailTicket',fontSize=size,
                         leading=size*1.25,textColor=color,splitLongWords=True))

    def local(key, zone):
        value = snapshot.get(key)
        if value:
            return datetime.fromisoformat(value).astimezone(ZoneInfo(snapshot.get(zone, 'Europe/Moscow'))).strftime('%d.%m.%Y   %H:%M')
        return 'Время не указано'

    out = BytesIO()
    doc = SimpleDocTemplate(out, pagesize=A4, leftMargin=48, rightMargin=48, topMargin=42,
                            bottomMargin=42, title=f"Рельс. Заказ № {booking['id']}")
    width = doc.width - 12
    header = Table([[paragraph('РЕЛЬС', 24, accent), paragraph(f"Заказ № {booking['id']}", 14)]], [width*.6,width*.4])
    header.setStyle(TableStyle([('LINEBELOW',(0,0),(-1,-1),2,accent),('BOTTOMPADDING',(0,0),(-1,-1),12)]))
    route = Table([[
        [paragraph('ОТПРАВЛЕНИЕ',10,muted),Spacer(1,7),paragraph(snapshot.get('origin'),19),Spacer(1,6),paragraph(local('departure','origin_timezone'),14)],
        [paragraph('ПРИБЫТИЕ',10,muted),Spacer(1,7),paragraph(snapshot.get('destination'),19),Spacer(1,6),paragraph(local('arrival','destination_timezone'),14)],
    ]], [width/2,width/2])
    route.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,-1),paper),('VALIGN',(0,0),(-1,-1),'TOP'),
                               ('TOPPADDING',(0,0),(-1,-1),12),('BOTTOMPADDING',(0,0),(-1,-1),12)]))
    place = 'Без закреплённого места' if booking['seat_id'] is None else f"Вагон {snapshot.get('car', '')} · Место {snapshot.get('number', '')}"
    train = ' '.join(filter(None, (snapshot.get('train'),snapshot.get('train_name'))))
    service = ' · '.join(filter(None, (snapshot.get('kind'),snapshot.get('service_class'))))
    items = [
        ('Поезд',train), ('Размещение',f'{place} · {service}' if service else place),
        ('Пассажир',booking['passenger'].get('name')), ('Стоимость',f"{booking['amount']:.2f} ₽"),
        ('Статус','Оплачен' if booking['status']=='paid' else 'Возвращён'),
    ]
    fields = Table([[paragraph(label,11,muted),paragraph(value)] for label,value in items], [width*.3,width*.7])
    fields.setStyle(TableStyle([('LINEBELOW',(0,0),(-1,-1),.5,line),('VALIGN',(0,0),(-1,-1),'TOP'),
                                ('TOPPADDING',(0,0),(-1,-1),8),('BOTTOMPADDING',(0,0),(-1,-1),8)]))
    doc.build([header,Spacer(1,16),route,Spacer(1,14),fields,Spacer(1,14),
               paragraph('Внутренний документ системы «Рельс». Для проезда недействителен.',10,muted)])
    return out.getvalue()
