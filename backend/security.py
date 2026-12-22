import os
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit

from fastapi import HTTPException
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.responses import JSONResponse


def origin(value):
    """Сравнивает источники с учётом стандартного порта, без доверия к заголовкам прокси."""
    try:
        parts = urlsplit(value)
        if parts.scheme not in ('http', 'https') or not parts.hostname or parts.username or parts.password:
            return None
        port = parts.port if parts.port is not None else (443 if parts.scheme == 'https' else 80)
        return parts.scheme, parts.hostname.lower(), port
    except ValueError:
        return None


class RequestSecurityMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, https_only=False):
        super().__init__(app)
        self.https_only = https_only

    async def dispatch(self, request, call_next):
        """Отклоняет чужой источник до выполнения API и запрещает кеширование личных данных."""
        if self.https_only and request.url.scheme != 'https':
            response = JSONResponse({'detail': 'Для этого сервера требуется HTTPS'}, status_code=400)
        elif request.method not in ('GET', 'HEAD', 'OPTIONS') and self.foreign_request(request):
            response = JSONResponse({'detail': 'Запрос с другого сайта запрещён'}, status_code=403)
        else:
            response = await call_next(request)
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['X-Frame-Options'] = 'DENY'
        response.headers['Referrer-Policy'] = 'same-origin'
        if request.url.path.startswith('/api/'):
            response.headers['Cache-Control'] = 'no-store'
        if self.https_only and request.url.scheme == 'https':
            response.headers['Strict-Transport-Security'] = 'max-age=31536000'
        if request.url.path in ('/', '/index.html'):
            response.headers['Content-Security-Policy'] = (
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                "img-src 'self' data:; font-src 'self' data:; connect-src 'self'; "
                "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
            )
        return response

    @staticmethod
    def foreign_request(request):
        """Проверяет браузерные заголовки; клиент без них по-прежнему обязан пройти авторизацию."""
        if request.headers.get('sec-fetch-site') == 'cross-site':
            return True
        source = request.headers.get('origin')
        if source is None:
            source = request.headers.get('referer')
        return source is not None and (origin(source) is None or origin(source) != origin(str(request.url)))


def configure_security(app, *, allowed_hosts=None, https_only=None):
    """По умолчанию разрешает локальные имена; сетевой адрес и HTTPS задаются при запуске."""
    if allowed_hosts is None:
        allowed_hosts = [host.strip() for host in os.getenv('RAIL_ALLOWED_HOSTS', '127.0.0.1,localhost').split(',') if host.strip()]
    if not allowed_hosts or any('*' in host for host in allowed_hosts):
        raise ValueError('RAIL_ALLOWED_HOSTS должен содержать конкретные имена сервера без *')
    if https_only is None:
        setting = os.getenv('RAIL_HTTPS_ONLY', '0')
        if setting not in ('0', '1'):
            raise ValueError('RAIL_HTTPS_ONLY должен быть равен 0 или 1')
        https_only = setting == '1'
    app.state.https_only = https_only
    app.add_middleware(RequestSecurityMiddleware, https_only=https_only)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts, www_redirect=False)


class LoginAttempts:
    """Ограничивает попытки для пары адреса и аккаунта в пределах одного процесса."""

    def __init__(self, limit=5, window=60, capacity=1024):
        self.limit, self.window, self.capacity = limit, window, capacity
        self.attempts = {}
        self.lock = Lock()

    def check(self, key):
        """Учитывает попытку до проверки пароля, чтобы параллельные запросы тоже попадали в лимит."""
        now = monotonic()
        with self.lock:
            self.attempts = {key: value for key, value in self.attempts.items() if value[0] > now}
            until, count = self.attempts.get(key, (now + self.window, 0))
            if count >= self.limit or key not in self.attempts and len(self.attempts) >= self.capacity:
                raise HTTPException(429, 'Слишком много попыток входа. Повторите позже.',
                                    headers={'Retry-After': str(max(1, int(until - now) + 1))})
            self.attempts[key] = (until, count + 1)

    def clear(self, key):
        with self.lock:
            self.attempts.pop(key, None)
