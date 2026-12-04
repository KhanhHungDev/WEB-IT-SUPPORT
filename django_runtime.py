"""Django HTTP runtime for the existing Web IT Support service handlers."""

import json
import logging
import mimetypes
import secrets
from contextvars import ContextVar
from pathlib import Path

import django
from django.conf import settings
from django.core import signing
from django.core.exceptions import SuspiciousOperation
from django.core.handlers.wsgi import WSGIRequest
from django.http import FileResponse, HttpResponseNotAllowed, JsonResponse
from django.urls import Resolver404, path, resolve


if not settings.configured:
    settings.configure(
        SECRET_KEY=secrets.token_urlsafe(48),
        ALLOWED_HOSTS=['*'],
        USE_I18N=False,
        DATA_UPLOAD_MAX_MEMORY_SIZE=10 * 1024 * 1024,
        FILE_UPLOAD_MAX_MEMORY_SIZE=10 * 1024 * 1024,
        DEFAULT_CHARSET='utf-8',
    )
    django.setup()


_request = ContextVar('web_it_request')
_session = ContextVar('web_it_demo_session')
_state = ContextVar('web_it_state')
COOKIE = 'web_it_demo_session'


class Proxy:
    def __init__(self, binding):
        object.__setattr__(self, '_binding', binding)

    def __getattr__(self, name):
        return getattr(self._binding.get(), name)

    def __setattr__(self, name, value):
        setattr(self._binding.get(), name, value)

    def __getitem__(self, key):
        return self._binding.get()[key]

    def __setitem__(self, key, value):
        self._binding.get()[key] = value


class RequestState(dict):
    def __getattr__(self, name):
        try:
            return self[name]
        except KeyError as exc:
            raise AttributeError(name) from exc

    def __setattr__(self, name, value):
        self[name] = value


class RequestSession(dict):
    @property
    def permanent(self):
        return self.get('_permanent', False)

    @permanent.setter
    def permanent(self, value):
        self['_permanent'] = bool(value)


class Query:
    def __init__(self, query):
        self.query = query

    def get(self, key, default=None, type=None):
        result = self.query.get(key, default)
        if type is None or result is None:
            return result
        try:
            return type(result)
        except (ValueError, TypeError):
            return default


class RequestAdapter:
    def __init__(self, request):
        self.raw = request
        self.method = request.method
        self.path = request.path_info
        self.headers = request.headers
        self.remote_addr = request.META.get('REMOTE_ADDR')

    @property
    def args(self):
        return Query(self.raw.GET)

    @property
    def files(self):
        return self.raw.FILES

    @property
    def form(self):
        return self.raw.POST

    @property
    def is_json(self):
        return (self.raw.content_type or '') == 'application/json'

    @property
    def host_url(self):
        return f'{self.raw.scheme}://{self.raw.get_host()}/'

    def get_json(self, silent=False):
        if not self.is_json:
            return None
        try:
            return json.loads(self.raw.body)
        except (ValueError, UnicodeError):
            if not silent:
                abort(400)
            return None


request = Proxy(_request)
session = Proxy(_session)
g = Proxy(_state)


def has_request_context():
    return _request.get(None) is not None


class HttpError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(str(code))


def abort(code):
    raise HttpError(code)


def jsonify(data=None, **payload):
    return JsonResponse(payload if data is None else data, json_dumps_params={'ensure_ascii': False, 'allow_nan': False})


def send_file(file, mimetype=None, download_name=None, as_attachment=False):
    return FileResponse(file, as_attachment=as_attachment, filename=download_name or '', content_type=mimetype)


def send_from_directory(directory, filename, max_age=None, as_attachment=False):
    root = Path(directory).resolve()
    target = (root / filename).resolve()
    if root not in target.parents or not target.is_file():
        abort(404)
    content_type = {'.webmanifest': 'application/manifest+json', '.js': 'application/javascript',
                    '.css': 'text/css', '.woff2': 'font/woff2'}.get(target.suffix, mimetypes.guess_type(target)[0])
    result = send_file(target.open('rb'), content_type, target.name, as_attachment)
    if max_age is not None:
        result.headers['Cache-Control'] = f'public, max-age={max_age}, must-revalidate'
    return result


class DjangoApplication:
    def __init__(self):
        self.config = {}
        self.logger = logging.getLogger('web_it_support')
        self.routes = {}
        self.urlconf = None
        self.before = []
        self.after = []
        self.errors = {}

    def route(self, rule, methods=('GET',)):
        def register(handler):
            entries = self.routes.setdefault(rule.lstrip('/'), {})
            for method in methods:
                entries[method] = handler
            self.urlconf = None
            return handler
        return register

    def get(self, rule):
        return self.route(rule)

    def post(self, rule):
        return self.route(rule, ('POST',))

    def put(self, rule):
        return self.route(rule, ('PUT',))

    def before_request(self, handler):
        self.before.append(handler)
        return handler

    def after_request(self, handler):
        self.after.append(handler)
        return handler

    def errorhandler(self, error):
        def register(handler):
            self.errors[error] = handler
            return handler
        return register

    def _resolve(self, raw):
        if self.urlconf is None:
            self.urlconf = tuple(path(rule, self._view(methods)) for rule, methods in sorted(
                self.routes.items(), key=lambda item: ('<path:' in item[0], item[0].count('<'), -len(item[0]))
            ))
        try:
            match = resolve(raw.path_info, urlconf=self.urlconf)
        except Resolver404:
            abort(404)
        return match.func(raw, **match.kwargs)

    @staticmethod
    def _view(methods):
        def view(raw, **arguments):
            name = 'GET' if raw.method == 'HEAD' and 'GET' in methods else raw.method
            if name not in methods:
                return HttpResponseNotAllowed(list(methods))
            return methods[name](**arguments)
        return view

    @staticmethod
    def _response(result):
        if isinstance(result, tuple):
            reply, status = result
            reply.status_code = status
            return reply
        return result

    def __call__(self, environ, start_response):
        raw = WSGIRequest(environ)
        adapter = RequestAdapter(raw)
        lifetime = int(self.config['PERMANENT_SESSION_LIFETIME'].total_seconds())
        secure = self.config.get('SESSION_COOKIE_SECURE', False)
        signer = signing.TimestampSigner(key=self.secret_key, salt='web-it-support.session')
        value = raw.COOKIES.get(COOKIE, '')
        try:
            previous = signer.unsign_object(value, max_age=lifetime) if value else {}
        except (signing.BadSignature, ValueError):
            previous = {}
        active = RequestSession(previous)
        bindings = (_request.set(adapter), _session.set(active), _state.set(RequestState()))
        try:
            try:
                size = raw.META.get('CONTENT_LENGTH')
                maximum = self.config['MAX_RESTORE_LENGTH'] if adapter.path == '/api/settings/restore' else self.config['MAX_CONTENT_LENGTH']
                if size and int(size) > maximum:
                    abort(413)
                for handler in self.before:
                    handler()
                output = self._response(self._resolve(raw))
            except (HttpError, SuspiciousOperation) as error:
                code = error.code if isinstance(error, HttpError) else 400
                handler = self.errors.get(code)
                output = self._response(handler(error)) if handler else (jsonify(error='Yêu cầu không hợp lệ.'))
                output.status_code = code
            except Exception as error:
                handler = next((handler for kind, handler in self.errors.items() if isinstance(kind, type) and isinstance(error, kind)), None)
                if handler:
                    output = self._response(handler(error))
                else:
                    self.logger.exception('Unhandled application error')
                    output = jsonify(error='Máy chủ chưa xử lý được yêu cầu.')
                    output.status_code = 500
            for handler in self.after:
                output = handler(output)
            if active != previous:
                output.set_cookie(COOKIE, signer.sign_object(dict(active), compress=True),
                                  max_age=lifetime if active.permanent else None, httponly=True, secure=secure, samesite='Lax')
        finally:
            _request.reset(bindings[0])
            _session.reset(bindings[1])
            _state.reset(bindings[2])
        headers = [*output.items(), *(('Set-Cookie', morsel.OutputString()) for morsel in output.cookies.values())]
        start_response(f'{output.status_code} {output.reason_phrase}', headers)
        if raw.method == 'HEAD':
            output.close()
            return []
        return output

    def test_client(self):
        from werkzeug.test import Client

        class LocalClient(Client):
            def open(self, *args, **kwargs):
                kwargs.setdefault('environ_overrides', {}).setdefault('REMOTE_ADDR', '127.0.0.1')
                return super().open(*args, **kwargs)

        return LocalClient(self)
