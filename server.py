import argparse
import calendar
import csv
from difflib import get_close_matches
from itertools import islice, chain
import hashlib
import io
import ipaddress
import json
import os
import re
import secrets
import sqlite3
import tempfile
import time
import unicodedata
from collections import defaultdict
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from string import Formatter
from threading import Lock, RLock
from urllib.error import URLError
from urllib.request import Request, urlopen
from zipfile import BadZipFile, ZipFile

import openpyxl
import segno
from cryptography.fernet import Fernet, InvalidToken
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from apscheduler.schedulers.background import BackgroundScheduler
from django_runtime import DjangoApplication, abort, g, has_request_context, jsonify, request, send_file, send_from_directory, session
from openpyxl.utils.exceptions import InvalidFileException
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.pdfgen import canvas
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer
from waitress import serve
from werkzeug.security import check_password_hash
from xml.sax.saxutils import escape
from xml.etree.ElementTree import ParseError


ROOT = Path(__file__).resolve().parent
VIETNAM = timezone(timedelta(hours=7))
TYPES = ('Máy tính', 'Máy chủ', 'Switch', 'Máy in', 'Điện thoại', 'Camera', 'DVR/NVR', 'Phần mềm', 'Tài khoản', 'Tên miền', 'Khác')
TYPE_CODES = dict(zip(TYPES, ('PC', 'SE', 'SW', 'PR', 'DT', 'CA', 'NV', 'PM', 'TK', 'TM', 'OT')))
TYPE_CODES.update({'Laptop': 'LA', 'Monitor': 'MO', 'Scanner': 'SC', 'Firewall': 'FI'})
INVENTORY_TYPES = {'Máy in đa chức năng': 'MF', 'Máy photocopy': 'PH', 'NAS': 'NA'}
TYPE_CODES.update(INVENTORY_TYPES)
COMPUTER_FIELDS = [('cpu', 'CPU', 'text'), ('ram', 'RAM (GB)', 'number'), ('storage', 'Ổ đĩa', 'text'),
                   ('os', 'Hệ điều hành', 'text'), ('hostname', 'Hostname', 'text')]
TYPE_FIELDS = {
    'Máy tính': COMPUTER_FIELDS, 'Laptop': COMPUTER_FIELDS,
    'Máy chủ': COMPUTER_FIELDS[:2] + [('os', 'Hệ điều hành', 'text'), ('disks', 'Số ổ cứng', 'number'), ('raid', 'RAID', 'text'), ('power', 'Số nguồn', 'number')],
    'NAS': [('os', 'Hệ điều hành', 'text')],
    'Máy in': [('ink', 'Loại mực', 'text'), ('pages', 'Số trang', 'number')],
    'Camera': [('channels', 'Số kênh', 'number'), ('diskGb', 'Dung lượng (GB)', 'number')],
    'DVR/NVR': [('channels', 'Số kênh', 'number'), ('diskGb', 'Dung lượng (GB)', 'number')]
}
DEFAULT_ASSET_CODE_FORMAT = 'DEMO-{LOẠI}-{YYYYMM}-{STT}'
CODE_PARTS = {'LOẠI', 'YYYYMM', 'STT'}
ASSET_CODE_PATTERN = re.compile(r'[A-Z0-9][A-Z0-9_.-]{0,63}')
DEADLINES = {'Phần mềm': 'Bản quyền', 'Tài khoản': 'Hạn tài khoản', 'Tên miền': 'Hạn tên miền'}
STATUSES = ('Sẵn sàng cấp lại', 'Đang dùng', 'Hỏng', 'Ngừng sử dụng', 'Đang sửa', 'Thất lạc')
DEADLINE_KINDS = ('Bảo hành', 'Bản quyền phần mềm', 'Tài khoản', 'Tên miền', 'Chứng chỉ SSL', 'Hợp đồng bảo trì')
COLUMNS = {
    'id': 'Mã tài sản', 'name': 'Tên tài sản', 'type': 'Loại', 'brand': 'Hãng',
    'model': 'Model', 'serial': 'Serial', 'ip': 'IP', 'mac': 'MAC',
    'location': 'Vị trí', 'department': 'Phòng ban', 'owner': 'Người sở hữu',
    'holder': 'Người đang giữ', 'assignedDate': 'Ngày cấp', 'purchase': 'Ngày mua',
    'months': 'Số tháng bảo hành', 'supplier': 'Nhà cung cấp', 'expiry': 'Ngày hết hạn',
    'service': 'Tên dịch vụ', 'username': 'Tên tài khoản', 'status': 'Tình trạng', 'note': 'Ghi chú',
    'legacyCode': 'Mã cũ', 'purchasePrice': 'Giá mua', 'depreciationYears': 'Số năm khấu hao',
    'quantity': 'Số lượng'
}


class InputError(Exception):
    pass


def today():
    return datetime.now(VIETNAM).date()


def validate_code_format(template):
    try:
        parts = [(field, spec, conversion) for _, field, spec, conversion in Formatter().parse(template)
                 if field is not None]
        if len(parts) != len(CODE_PARTS) or {field for field, _, _ in parts} != CODE_PARTS or any(
            spec or conversion for _, spec, conversion in parts
        ):
            raise ValueError
        example = template.format_map({'LOẠI': 'PC', 'YYYYMM': '202612', 'STT': '0001'})
        if len(example) > 56 or not ASSET_CODE_PATTERN.fullmatch(example):
            raise ValueError
    except ValueError as exc:
        raise ValueError('Mẫu mã cần chứa đúng một lần {LOẠI}, {YYYYMM}, {STT} và dùng chữ in hoa, số, dấu chấm, gạch ngang hoặc gạch dưới.') from exc


def normalized(value):
    return ''.join(c for c in unicodedata.normalize('NFD', str(value or '').lower().strip())
                   if not unicodedata.combining(c)).replace('đ', 'd')

def warehouse_name(value):
    return re.sub(r'(?<=\d)\s+(?=(?:gb|tb)\b)', '', ' '.join(normalized(value).split()))


def iso_date(value, label):
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    for pattern in ('%Y-%m-%d', '%d/%m/%Y'):
        try:
            return datetime.strptime(str(value), pattern).date().isoformat()
        except ValueError:
            pass
    raise InputError(f'{label} không hợp lệ. Dùng ngày dạng YYYY-MM-DD hoặc DD/MM/YYYY.')


def issue_history_fields(name, quantity, holder, day, department, note):
    name, holder, department, note = (str(value or '').strip() for value in (name, holder, department, note))
    issued_on = iso_date(day, 'Ngày cấp')
    if (not 1 <= len(name) <= 250 or not 1 <= len(holder) <= 200 or len(department) > 120 or len(note) > 1000
            or type(quantity) is not int or not 1 <= quantity <= 99999 or issued_on > today().isoformat()):
        raise InputError('Kiểm tra tên vật tư, người nhận, số lượng, ngày cấp, phòng ban hoặc ghi chú.')
    return name, quantity, holder, issued_on, department, note


def read_issue_history(path):
    workbook = openpyxl.load_workbook(path, read_only=True, data_only=True, keep_links=False)
    try:
        for sheet in workbook:
            for header in sheet.iter_rows(max_row=10, max_col=7):
                if [normalized(cell.value) for cell in header] == [
                    'stt', 'ten', 'so luong', 'nguoi nhan', 'ngay cap', 'phong ban', 'ghi chu'
                ]:
                    first_row = header[0].row + 1
                    break
            else:
                continue
            rows = []
            for number, values in enumerate(sheet.iter_rows(min_row=first_row, max_col=7, values_only=True), first_row):
                if not any(str(value or '').strip() for value in values):
                    continue
                sequence, name, quantity, holder, day, department, note = values
                issue_time = ''
                if isinstance(day, str):
                    timestamp = re.fullmatch(r'\s*(\d{1,2})h(\d{2})p,\s*(\d{1,2}/\d{1,2}/\d{4})\s*', day)
                    if timestamp:
                        hour, minute, day = timestamp.groups()
                        if int(hour) >= 24 or int(minute) >= 60:
                            raise InputError(f'Dòng {number}: Giờ cấp không hợp lệ.')
                        issue_time = f'{int(hour):02d}:{minute}'
                if isinstance(day, datetime) and day.time() != datetime.min.time():
                    issue_time = day.strftime('%H:%M')
                try:
                    fields = issue_history_fields(name, quantity, holder, day, department, note)
                    if type(sequence) is not int or sequence < 1:
                        raise InputError('STT phải là số nguyên dương.')
                except InputError as exc:
                    raise InputError(f'Dòng {number}: {exc}') from exc
                rows.append((number, sequence, *fields, issue_time))
            if rows:
                return rows
    finally:
        workbook.close()
    raise InputError('Không tìm thấy bảng cấp phát vật tư có dữ liệu trong Excel.')


def clean_asset(raw, asset_id=None, allowed_types=TYPES):
    values = {}
    for key, label in COLUMNS.items():
        value = raw.get(key, '')
        if value is None:
            value = ''
        if key in ('assignedDate', 'purchase', 'expiry') and value != '':
            value = iso_date(value, label)
        values[key] = str(value).strip()
        if len(values[key]) > (2000 if key == 'note' else 200):
            raise InputError(f'{label} quá dài.')
    values['id'] = asset_id or values['id'].upper()
    quantity = values['quantity'] or '1'
    if not re.fullmatch(r'[0-9]{1,5}', quantity) or int(quantity) < 1:
        raise InputError('Số lượng cần là số nguyên từ 1 đến 99.999.')
    values['quantity'] = int(quantity)
    if not ASSET_CODE_PATTERN.fullmatch(values['id']):
        raise InputError('Mã tài sản cần có 1–64 ký tự gồm chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.')
    if len(values['legacyCode']) > 64:
        raise InputError('Mã cũ tối đa 64 ký tự.')
    if values['purchasePrice'] and not re.fullmatch(r'[0-9]{1,13}',values['purchasePrice']):
        raise InputError('Giá mua cần là số nguyên VND không âm.')
    if values['depreciationYears'] and (not re.fullmatch(r'[0-9]{1,2}',values['depreciationYears']) or not 1<=int(values['depreciationYears'])<=50):
        raise InputError('Số năm khấu hao cần từ 1 đến 50.')
    if not values['name'] or values['type'] not in allowed_types:
        raise InputError('Cần nhập tên và chọn loại tài sản hợp lệ.')
    if values['type'] == 'Tài khoản' and not (values['service'] and values['username']):
        raise InputError('Hồ sơ tài khoản cần tên dịch vụ và tên tài khoản.')
    values['status'] = values['status'] or STATUSES[0]
    if values['status'] not in STATUSES:
        raise InputError('Tình trạng tài sản không hợp lệ.')
    if values['ip']:
        try:
            addresses = list(dict.fromkeys(str(ipaddress.ip_address(part)) for part in re.split(r'[\s,;]+', values['ip'])))
            if len(addresses) > 20:
                raise ValueError
            values['ip'] = '\n'.join(addresses)
        except ValueError as exc:
            raise InputError('Địa chỉ IP không hợp lệ.') from exc
    if values['mac'] and not re.fullmatch(r'(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}|[0-9a-fA-F]{12}', values['mac']):
        raise InputError('Địa chỉ MAC không hợp lệ.')
    months = values['months']
    if months and (not re.fullmatch(r'\d{1,3}', months) or not 1 <= int(months) <= 600):
        raise InputError('Số tháng bảo hành cần từ 1 đến 600.')
    if months and values['purchase'] and int(values['purchase'][:4]) > 9949:
        raise InputError('Ngày mua nằm ngoài khoảng tính bảo hành.')
    if values['type'] not in DEADLINES and bool(values['holder']) != bool(values['assignedDate']):
        raise InputError('Người đang giữ và ngày cấp cần được nhập cùng nhau.')
    if values['type'] not in DEADLINES and values['holder'] and values['status'] != 'Đang dùng':
        raise InputError('Thiết bị đang được giữ cần có tình trạng Đang dùng.')
    return values


def present(data, events=(), archived=False):
    asset = {**data, 'events': list(events), 'archived': archived}
    kind = DEADLINES.get(data['type'])
    if kind:
        asset['deadline'] = kind
    else:
        asset['expiry'] = ''
        if data['purchase'] and data['months']:
            purchase = date.fromisoformat(data['purchase'])
            month_index = purchase.year * 12 + purchase.month - 1 + int(data['months'])
            year, month = divmod(month_index, 12)
            month += 1
            asset['expiry'] = date(year, month, min(purchase.day, calendar.monthrange(year, month)[1])).isoformat()
    return asset


def create_app(data_dir=None, public_url=None, asset_code_format=DEFAULT_ASSET_CODE_FORMAT):
    validate_code_format(asset_code_format)
    data_dir = Path(data_dir or ROOT / 'demo-instance')
    data_dir.mkdir(parents=True, exist_ok=True)
    database = data_dir / 'assets.sqlite3'
    app = DjangoApplication()
    database_gate = RLock()

    def snapshot_database(reason):
        stamp = datetime.now(VIETNAM).strftime('%Y%m%d_%H%M%S_%f')
        destination = data_dir / f'backup_{stamp}_{reason}.sqlite3'
        target = sqlite3.connect(destination)
        try:
            with db() as source:
                source.backup(target)
            if target.execute('PRAGMA quick_check').fetchone()!=('ok',):
                raise InputError('Bản sao lưu SQLite chưa qua kiểm tra toàn vẹn.')
        finally:
            target.close()
        return destination.name

    @contextmanager
    def db(write=False, local_actor='admin'):
        with database_gate:
            conn = sqlite3.connect(database, timeout=10)
            conn.row_factory = sqlite3.Row
            conn.create_function('audit_actor', 0, lambda: (getattr(g, 'username', None) or 'admin') if has_request_context() else local_actor)
            conn.execute('PRAGMA foreign_keys=ON')
            try:
                if write:
                    conn.execute('BEGIN IMMEDIATE')
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    if database.is_file():
        with db() as conn:
            migration_pending = not conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='warehouse_issues'").fetchone()
            migration_pending = migration_pending or not any(row['name']=='item_quantity' for row in conn.execute('PRAGMA table_info(handovers)'))
        if migration_pending:
            snapshot_database('kho_it')

    with db() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, data TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS handovers (
                id INTEGER PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES assets(id),
                holder TEXT NOT NULL, outgoing TEXT NOT NULL, incoming TEXT,
                UNIQUE(id, asset_id)
            );
        """)
        if not any(column['name'] == 'voided' for column in conn.execute('PRAGMA table_info(handovers)')):
            conn.execute('ALTER TABLE handovers ADD COLUMN voided INTEGER NOT NULL DEFAULT 0')
        conn.executescript("""
            DROP INDEX IF EXISTS one_open;
            CREATE UNIQUE INDEX IF NOT EXISTS one_active_handover ON handovers(asset_id)
                WHERE incoming IS NULL AND voided=0;
        """)
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS locations (
                id INTEGER PRIMARY KEY, name TEXT NOT NULL,
                parent_id INTEGER REFERENCES locations(id),
                CHECK(length(name) BETWEEN 1 AND 120)
            );
            CREATE UNIQUE INDEX IF NOT EXISTS location_sibling_name
                ON locations(COALESCE(parent_id,0), name COLLATE NOCASE);
            CREATE TABLE IF NOT EXISTS audit_log (
                id INTEGER PRIMARY KEY, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                actor TEXT NOT NULL DEFAULT 'admin', object_type TEXT NOT NULL,
                object_id TEXT NOT NULL, action TEXT NOT NULL, old_data TEXT, new_data TEXT
            );
            CREATE TABLE IF NOT EXISTS asset_types (
                id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                code TEXT NOT NULL UNIQUE, icon TEXT NOT NULL DEFAULT '', fields TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS asset_documents (
                id INTEGER PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES assets(id),
                name TEXT NOT NULL, mime TEXT NOT NULL, content BLOB NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS asset_incidents (
                id INTEGER PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES assets(id),
                title TEXT NOT NULL, description TEXT NOT NULL, status TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS stocktakes (
                id INTEGER PRIMARY KEY, name TEXT NOT NULL, day TEXT NOT NULL,
                scope TEXT NOT NULL, expected TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS stocktake_scans (
                id INTEGER PRIMARY KEY, stocktake_id INTEGER NOT NULL REFERENCES stocktakes(id),
                code TEXT NOT NULL, UNIQUE(stocktake_id,code)
            );
            CREATE TABLE IF NOT EXISTS ip_networks (
                id INTEGER PRIMARY KEY, name TEXT NOT NULL, cidr TEXT NOT NULL UNIQUE
            );
            CREATE TABLE IF NOT EXISTS ip_reservations (
                id INTEGER PRIMARY KEY, network_id INTEGER NOT NULL REFERENCES ip_networks(id),
                address TEXT NOT NULL, note TEXT NOT NULL, UNIQUE(network_id,address)
            );
            CREATE TABLE IF NOT EXISTS deadline_records (
                id INTEGER PRIMARY KEY, asset_id TEXT REFERENCES assets(id),
                title TEXT NOT NULL, kind TEXT NOT NULL, started TEXT NOT NULL, expires TEXT NOT NULL,
                supplier TEXT NOT NULL, cost INTEGER, note TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0,
                deleted INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS deadline_renewals (
                id INTEGER PRIMARY KEY, deadline_id INTEGER NOT NULL REFERENCES deadline_records(id),
                previous TEXT NOT NULL, expires TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS deadline_documents (
                id INTEGER PRIMARY KEY, deadline_id INTEGER NOT NULL REFERENCES deadline_records(id),
                name TEXT NOT NULL, content BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS suppliers (
                id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                contact TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS public_settings (id TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS accounts (
                username TEXT PRIMARY KEY, display_name TEXT NOT NULL, role TEXT NOT NULL,
                password TEXT NOT NULL, locked INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS agent_nodes (
                id INTEGER PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
                state TEXT NOT NULL DEFAULT 'pending', asset_id TEXT REFERENCES assets(id),
                last_seen TEXT, telemetry TEXT
            );
            CREATE TABLE IF NOT EXISTS import_runs (
                id INTEGER PRIMARY KEY, files TEXT NOT NULL, actor TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, undone INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS label_history (
                id INTEGER PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES assets(id),
                printed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS employees (
                id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                department TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS credential_vault (
                id INTEGER PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL,
                account TEXT NOT NULL, encrypted BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS stock_products (
                id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                quantity INTEGER NOT NULL CHECK(quantity>=0)
            );
            CREATE TABLE IF NOT EXISTS stock_issues (
                id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES stock_products(id),
                holder TEXT NOT NULL, quantity INTEGER NOT NULL, returned INTEGER NOT NULL DEFAULT 0,
                issued_on TEXT NOT NULL, returned_on TEXT,
                CHECK(returned BETWEEN 0 AND quantity)
            );
            CREATE TABLE IF NOT EXISTS warehouse_issues (
                id INTEGER PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES assets(id),
                holder TEXT NOT NULL, department TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0),
                returned INTEGER NOT NULL DEFAULT 0 CHECK(returned BETWEEN 0 AND quantity),
                issued_on TEXT NOT NULL, returned_on TEXT, return_condition TEXT NOT NULL DEFAULT '',
                actor TEXT NOT NULL, note TEXT NOT NULL, voided INTEGER NOT NULL DEFAULT 0,
                legacy_id INTEGER UNIQUE
            );
            CREATE TABLE IF NOT EXISTS imported_issue_history (
                id INTEGER PRIMARY KEY, batch TEXT NOT NULL, source_row INTEGER NOT NULL, sequence INTEGER NOT NULL,
                name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0), holder TEXT NOT NULL,
                issued_on TEXT NOT NULL, department TEXT NOT NULL, note TEXT NOT NULL,
                issue_time TEXT NOT NULL, voided INTEGER NOT NULL DEFAULT 0, UNIQUE(batch, source_row)
            );
            CREATE TABLE IF NOT EXISTS option_values (
                category TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(category,value)
            );
        """)
        if not conn.execute('SELECT 1 FROM asset_types LIMIT 1').fetchone():
            conn.executemany('INSERT INTO asset_types(name,code,fields) VALUES (?,?,?)', (
                (name, code, json.dumps([dict(key=key, label=label, kind=kind, required=False, choices=[])
                                         for key, label, kind in TYPE_FIELDS.get(name, [])], ensure_ascii=False))
                for name, code in TYPE_CODES.items()
            ))
        codes = {row[0] for row in conn.execute('SELECT code FROM asset_types')}
        for name, default_code in INVENTORY_TYPES.items():
            if conn.execute('SELECT 1 FROM asset_types WHERE name=?', (name,)).fetchone():
                continue
            code = default_code
            suffix = 2
            while code in codes:
                code = f'{default_code}{suffix}'
                suffix += 1
            codes.add(code)
            fields_for_type = [dict(key=key, label=label, kind=kind, required=False, choices=[])
                               for key, label, kind in TYPE_FIELDS.get(name, [])]
            conn.execute('INSERT INTO asset_types(name,code,fields) VALUES (?,?,?)',
                         (name, code, json.dumps(fields_for_type, ensure_ascii=False)))
        conn.execute("CREATE INDEX IF NOT EXISTS asset_type_lookup ON assets(json_extract(data,'$.type'))")
        conn.execute("CREATE INDEX IF NOT EXISTS asset_serial_lookup ON assets(lower(trim(json_extract(data,'$.serial'))))")
        conn.execute("CREATE INDEX IF NOT EXISTS audit_object_lookup ON audit_log(object_id,id)")
        additions={'handovers':{'department':"TEXT NOT NULL DEFAULT ''",'item_quantity':"INTEGER NOT NULL DEFAULT 0",
                     'item_name':"TEXT NOT NULL DEFAULT ''",'item_type':"TEXT NOT NULL DEFAULT ''",
                     'item_serial':"TEXT NOT NULL DEFAULT ''"},
                   'stock_products':{'department':"TEXT NOT NULL DEFAULT ''",'note':"TEXT NOT NULL DEFAULT ''",'archived':'INTEGER NOT NULL DEFAULT 0'},
                   'stock_issues':{'department':"TEXT NOT NULL DEFAULT ''",'note':"TEXT NOT NULL DEFAULT ''",'voided':'INTEGER NOT NULL DEFAULT 0'}}
        for table,columns in additions.items():
            current={row['name'] for row in conn.execute(f'PRAGMA table_info({table})')}
            for column,definition in columns.items():
                if column not in current:
                    conn.execute(f'ALTER TABLE {table} ADD COLUMN {column} {definition}')
        audit_fields = {
            'assets': "json_object('id', {row}.id, 'asset', json({row}.data), 'archived', {row}.archived)",
            'locations': "json_object('name', {row}.name, 'parent_id', {row}.parent_id)",
            'handovers': "json_object('asset_id', {row}.asset_id, 'holder', {row}.holder, 'department', {row}.department, 'outgoing', json({row}.outgoing), 'incoming', json({row}.incoming), 'voided', {row}.voided)",
            'asset_types': "json_object('name', {row}.name, 'code', {row}.code, 'icon', {row}.icon, 'fields', json({row}.fields))",
            'asset_documents': "json_object('asset_id', {row}.asset_id, 'name', {row}.name, 'mime', {row}.mime)",
            'asset_incidents': "json_object('asset_id', {row}.asset_id, 'title', {row}.title, 'description', {row}.description, 'status', {row}.status)",
            'stocktakes': "json_object('name', {row}.name, 'scope', {row}.scope, 'day', {row}.day, 'closed', {row}.closed)",
            'stocktake_scans': "json_object('stocktake_id', {row}.stocktake_id, 'code', {row}.code)",
            'ip_networks': "json_object('name', {row}.name, 'cidr', {row}.cidr)",
            'ip_reservations': "json_object('network_id', {row}.network_id, 'address', {row}.address, 'note', {row}.note)",
            'deadline_records': "json_object('asset_id', {row}.asset_id, 'title', {row}.title, 'kind', {row}.kind, 'started', {row}.started, 'expires', {row}.expires, 'supplier', {row}.supplier, 'cost', {row}.cost, 'note', {row}.note, 'handled', {row}.handled, 'deleted', {row}.deleted)",
            'deadline_renewals': "json_object('deadline_id', {row}.deadline_id, 'previous', {row}.previous, 'expires', {row}.expires)",
            'deadline_documents': "json_object('deadline_id', {row}.deadline_id, 'name', {row}.name)",
            'suppliers': "json_object('name', {row}.name, 'contact', {row}.contact, 'phone', {row}.phone, 'email', {row}.email)",
            'public_settings': "json_object('value', {row}.value)",
            'agent_nodes': "json_object('name', {row}.name, 'state', {row}.state, 'asset_id', {row}.asset_id, 'last_seen', {row}.last_seen)",
            'import_runs': "json_object('actor', {row}.actor, 'undone', {row}.undone)",
            'label_history': "json_object('asset_id', {row}.asset_id, 'printed_at', {row}.printed_at)",
            'stock_products': "json_object('name', {row}.name, 'quantity', {row}.quantity, 'department', {row}.department, 'note', {row}.note, 'archived', {row}.archived)",
            'stock_issues': "json_object('product_id', {row}.product_id, 'holder', {row}.holder, 'quantity', {row}.quantity, 'returned', {row}.returned, 'department', {row}.department, 'note', {row}.note, 'voided', {row}.voided)",
            'warehouse_issues': "json_object('asset_id', {row}.asset_id, 'holder', {row}.holder, 'department', {row}.department, 'quantity', {row}.quantity, 'returned', {row}.returned, 'actor', {row}.actor, 'issued_on', {row}.issued_on, 'returned_on', {row}.returned_on, 'return_condition', {row}.return_condition, 'note', {row}.note, 'voided', {row}.voided)",
            'imported_issue_history': "json_object('name', {row}.name, 'holder', {row}.holder, 'department', {row}.department, 'quantity', {row}.quantity, 'issued_on', {row}.issued_on, 'note', {row}.note, 'issue_time', {row}.issue_time, 'voided', {row}.voided)",
            'employees': "json_object('name', {row}.name, 'department', {row}.department, 'active', {row}.active)",
        }
        for table, snapshot in audit_fields.items():
            for action in ('insert', 'update', 'delete'):
                row = 'OLD' if action == 'delete' else 'NEW'
                old = 'NULL' if action == 'insert' else snapshot.format(row='OLD')
                new = 'NULL' if action == 'delete' else snapshot.format(row='NEW')
                trigger = f'audit_{table}_{action}'
                old_trigger = conn.execute("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?", (trigger,)).fetchone()
                if old_trigger and ('audit_actor()' not in old_trigger[0] or (table in additions and "'department'" not in old_trigger[0])):
                    conn.execute(f'DROP TRIGGER {trigger}')
                conn.execute(f"""
                    CREATE TRIGGER IF NOT EXISTS {trigger}
                    AFTER {action} ON {table} BEGIN
                        INSERT INTO audit_log(actor,object_type,object_id,action,old_data,new_data)
                        VALUES (audit_actor(), '{table}', {row}.id, '{action}', {old}, {new});
                    END
                """)
    with db(True) as conn:
        conn.execute("INSERT OR IGNORE INTO settings VALUES ('secret', ?)", (secrets.token_hex(32),))
        app.secret_key = conn.execute("SELECT value FROM settings WHERE key='secret'").fetchone()[0]
    app.config.update(MAX_CONTENT_LENGTH=10 * 1024 * 1024, MAX_RESTORE_LENGTH=256 * 1024 * 1024,
                      SESSION_COOKIE_HTTPONLY=True,
                      SESSION_COOKIE_SAMESITE='Lax', SESSION_COOKIE_SECURE=bool(public_url),
                      PERMANENT_SESSION_LIFETIME=timedelta(hours=8))
    attempts = {}
    attempt_lock = Lock()
    passwords = PasswordHasher(memory_cost=32768, time_cost=3, parallelism=2)
    dummy_hash = passwords.hash(secrets.token_urlsafe(24))

    @app.after_request
    def response_headers(response):
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Referrer-Policy'] = 'no-referrer'
        response.headers['Content-Security-Policy'] = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        if request.path.startswith('/api/'):
            response.headers['Cache-Control'] = 'no-store'
        return response

    @app.before_request
    def authorize():
        if not request.path.startswith('/api/'):
            return
        if request.path == '/api/agent/report' or any(
            request.path == path or request.path.startswith(path + '/')
            for path in ('/api/agents', '/api/locations', '/api/suppliers')
        ):
            abort(404)
        g.username = session.get('username') or ('admin' if session.get('admin') else None)
        g.role = 'admin' if g.username == 'admin' else None
        g.display_name = 'admin' if g.username == 'admin' else None
        if g.username and g.username != 'admin':
            with db() as conn:
                user = conn.execute('SELECT role,display_name,locked,version FROM accounts WHERE username=?', (g.username,)).fetchone()
            if not user or user['locked'] or user['version'] != session.get('account_version'):
                session.clear()
                g.username = None
            else:
                g.role, g.display_name = user['role'], user['display_name']
        public_paths = ('/api/session', '/api/login', '/api/setup')
        if request.path not in public_paths and not g.username:
            abort(401)
        if request.method not in ('GET', 'HEAD') and (
            not session.get('csrf') or not secrets.compare_digest(session['csrf'], request.headers.get('X-CSRF-Token', ''))
        ):
            abort(403)
        admin_paths = ('/api/accounts', '/api/settings', '/api/audit', '/api/agents')
        if g.role != 'admin' and any(request.path == path or request.path.startswith(path + '/') for path in admin_paths):
            abort(403)
        if g.role in ('viewer', 'tech') and request.method not in ('GET', 'HEAD') and request.path not in (*public_paths, '/api/logout'):
            if g.role == 'viewer' or request.method == 'DELETE' or request.path.startswith('/api/types'):
                abort(403)
            body = request.get_json(silent=True) if request.is_json else None
            if request.path == '/api/assets/bulk' and isinstance(body, dict) and body.get('action') == 'archive':
                abort(403)

    @app.errorhandler(InputError)
    def validation(error):
        return jsonify(error=str(error)), 400

    @app.errorhandler(401)
    @app.errorhandler(403)
    @app.errorhandler(404)
    @app.errorhandler(409)
    @app.errorhandler(413)
    @app.errorhandler(429)
    def render_error(error):
        messages = {401: 'Phiên đăng nhập đã hết. Hãy đăng nhập lại.', 403: 'Yêu cầu không được phép.',
                    404: 'Không tìm thấy hồ sơ.', 409: 'Dữ liệu đã thay đổi. Hãy kiểm tra lại.',
                    413: 'Tệp vượt giới hạn tải lên.', 429: 'Quá nhiều lần thử. Hãy đợi rồi đăng nhập lại.'}
        return jsonify(error=messages[error.code]), error.code

    @app.get('/')
    def index():
        return send_from_directory(ROOT / 'prototype', 'index.html', max_age=0)

    @app.get('/<path:filename>')
    def static(filename):
        if filename not in {'app.js', 'style.css', 'icon-192.png', 'manifest.webmanifest', 'worker.js', 'icon-512.png', 'vendor/react.js', 'vendor/react-dom.js',
                            'fonts/manrope-latin-wght-normal.woff2', 'fonts/manrope-vietnamese-wght-normal.woff2',
                            'fonts/inter-variable.ttf'}:
            abort(404)
        return send_from_directory(ROOT / 'prototype', filename, max_age=86400 if filename == 'icon-192.png' else 0)

    def session_info():
        with db() as conn:
            exists = conn.execute("SELECT 1 FROM settings WHERE key='password'").fetchone()
        return jsonify(authenticated=bool(g.get('username')), needsSetup=not exists and not public_url,
                       username=g.get('username'), role=g.get('role'), displayName=g.get('display_name'),
                       csrf=session.setdefault('csrf', secrets.token_urlsafe(32)))

    app.get('/api/session')(session_info)

    def sign_in(username='admin', role='admin', display_name='admin', version=None):
        session.clear()
        session.permanent = True
        session['username'] = username
        session['account_version'] = version
        g.username, g.role, g.display_name = username, role, display_name
        return session_info()

    def read_locations(conn):
        nodes = {row['id']: dict(row) for row in conn.execute('SELECT * FROM locations ORDER BY name,id')}
        for node in nodes.values():
            chain = [node]
            current = node
            while current['parent_id'] is not None:
                current = nodes[current['parent_id']]
                chain.append(current)
            node['path'] = ' / '.join(part['name'] for part in reversed(chain))
            node['ancestors'] = [part['id'] for part in chain[1:]]
            node['directCount'] = node['totalCount'] = 0
        return nodes

    def asset_types(conn):
        return [{**dict(row), 'fields': json.loads(row['fields'])}
                for row in conn.execute('SELECT * FROM asset_types ORDER BY id')]

    def validate_asset(conn, raw, asset_id=None, previous=None):
        available = {item['name']: item for item in asset_types(conn)}
        asset = clean_asset(raw, asset_id, available)
        if asset['serial']:
            duplicate = conn.execute("""
                SELECT 1 FROM assets WHERE id<>? AND
                  lower(trim(json_extract(data,'$.serial'))) = lower(?) LIMIT 1
            """, (asset['id'], asset['serial'])).fetchone()
            if duplicate and (previous is None or previous.get('serial', '').casefold() != asset['serial'].casefold()):
                raise InputError('Serial đã có trong danh mục.')
        provided = raw.get('specs', {})
        if not isinstance(provided, dict):
            raise InputError('Thông số thiết bị không hợp lệ.')
        specs = {}
        for field in available[asset['type']]['fields']:
            value = provided.get(field['key'], '')
            if value in ('', None):
                if field['required']:
                    raise InputError(f"Cần nhập {field['label']}.")
                continue
            if field['kind'] == 'number':
                try:
                    value = float(value)
                    if not -1e15 <= value <= 1e15:
                        raise ValueError
                except (ValueError, TypeError) as exc:
                    raise InputError(f"{field['label']} cần là số.") from exc
            elif field['kind'] == 'date':
                value = iso_date(value, field['label'])
            elif field['kind'] == 'select' and value not in field['choices']:
                raise InputError(f"{field['label']} cần chọn giá trị có trong danh sách.")
            elif field['kind'] == 'bool' and value not in ('true', 'false'):
                raise InputError(f"{field['label']} cần chọn Có hoặc Không.")
            elif not isinstance(value, str) or len(value) > 500:
                raise InputError(f"{field['label']} không hợp lệ.")
            specs[field['key']] = value
        if previous and previous['type'] == asset['type']:
            active_keys = {item['key'] for item in available[asset['type']]['fields']}
            specs = {**{key: value for key, value in previous.get('specs', {}).items() if key not in active_keys}, **specs}
        asset['specs'] = specs
        imported_holder=raw.get('importedHolder') or (previous or {}).get('importedHolder')
        if imported_holder:
            asset['importedHolder']=str(imported_holder)[:200]
        if (previous or {}).get('source') == 'Excel' or raw.get('source') == 'Excel':
            asset['source'] = 'Excel'
        if previous and 'diskWarning' in previous:
            asset['diskWarning'] = previous['diskWarning']
        if previous and 'excelOrder' in previous:
            asset['excelOrder'] = previous['excelOrder']
            asset['excelNumber'] = previous.get('excelNumber')
        if previous and previous.get('sampleMarked'):
            asset['sampleMarked']=True
        for key in ('warehouseImport','warehouseLegacyId','received','stockLot','damagedQuantity','repairQuantity'):
            if previous and key in previous:
                asset[key]=previous[key]
        for key in ('unit','statusLabel'):
            value=str(raw.get(key,(previous or {}).get(key,'')) or '').strip()
            if len(value)>120:
                raise InputError('Đơn vị tính và nhãn tình trạng tối đa 120 ký tự.')
            if value:
                asset[key]=value
        return asset

    @app.route('/api/types', methods=['GET', 'POST'])
    @app.route('/api/types/<int:type_id>', methods=['PUT', 'DELETE'])
    def manage_types(type_id=None):
        if request.method == 'GET':
            with db() as conn:
                return jsonify(types=asset_types(conn))
        with db(True) as conn:
            old = conn.execute('SELECT * FROM asset_types WHERE id=?', (type_id,)).fetchone() if type_id is not None else None
            if type_id is not None and old is None:
                abort(404)
            if request.method == 'DELETE':
                if old['name'] in DEADLINES or old['name'] in INVENTORY_TYPES:
                    raise InputError('Loại hệ thống này cần được giữ.')
                rows = conn.execute("SELECT id,data FROM assets WHERE json_extract(data,'$.type')=?",(old['name'],)).fetchall()
                if rows:
                    replacement = request.args.get('replacement','')
                    target = next((item for item in asset_types(conn) if item['name']==replacement and item['id']!=type_id),None)
                    if not target or replacement in DEADLINES:
                        raise InputError(f'Có {len(rows)} tài sản đang dùng loại này. Chọn loại tài sản để gộp.')
                    for row in rows:
                        data = json.loads(row['data'])
                        candidate = {**data,'type':replacement,'quantity':max(data.get('quantity',1),1)}
                        validate_asset(conn,candidate,row['id'],data)
                        data['type']=replacement
                        write_asset(conn,data)
                conn.execute('DELETE FROM asset_types WHERE id=?', (type_id,))
                return jsonify(id=type_id)
            body = json_body()
            name, code, icon = (str(body.get(key, '')).strip() for key in ('name', 'code', 'icon'))
            code = code.upper()
            if not 1 <= len(name) <= 100 or not re.fullmatch(r'[A-Z0-9]{2,6}', code) or len(icon) > 12:
                raise InputError('Nhập tên loại và ký hiệu gồm 2–6 chữ hoặc số.')
            if old and old['name'] in DEADLINES and name != old['name']:
                raise InputError('Tên loại hệ thống này liên kết với chức năng vòng đời.')
            fields = body.get('fields', [])
            if not isinstance(fields, list) or len(fields) > 30:
                raise InputError('Mỗi loại hỗ trợ tối đa 30 trường riêng.')
            cleaned = []
            used = set()
            for field in fields:
                if not isinstance(field, dict):
                    raise InputError('Định nghĩa trường không hợp lệ.')
                key, label, kind = (str(field.get(value, '')).strip() for value in ('key', 'label', 'kind'))
                choices = field.get('choices', [])
                if not re.fullmatch(r'[a-z][a-zA-Z0-9_]{0,29}', key) or key in used or not 1 <= len(label) <= 100 or kind not in ('text', 'number', 'date', 'select', 'bool'):
                    raise InputError('Kiểm tra khóa, tên và kiểu trường. Khóa không được trùng.')
                if kind == 'select' and (not isinstance(choices, list) or not 1 <= len(choices) <= 40 or any(
                    not isinstance(choice, str) or not 1 <= len(choice.strip()) <= 80 for choice in choices
                )):
                    raise InputError(f'{label} cần 1–40 lựa chọn hợp lệ.')
                used.add(key)
                cleaned.append(dict(key=key, label=label, kind=kind, required=field.get('required') is True,
                                    choices=list(dict.fromkeys(choice.strip() for choice in choices)) if kind == 'select' else []))
            record = (name, code, icon, json.dumps(cleaned, ensure_ascii=False))
            try:
                if old:
                    conn.execute('UPDATE asset_types SET name=?,code=?,icon=?,fields=? WHERE id=?', (*record, type_id))
                else:
                    type_id = conn.execute('INSERT INTO asset_types(name,code,icon,fields) VALUES (?,?,?,?)', record).lastrowid
            except sqlite3.IntegrityError as exc:
                raise InputError('Tên loại hoặc ký hiệu đã tồn tại.') from exc
            if old and old['name'] != name:
                conn.execute("UPDATE assets SET data=json_set(data,'$.type',?) WHERE json_extract(data,'$.type')=?", (name, old['name']))
        return jsonify(id=type_id)

    def attach_location(conn, asset, raw):
        selected = raw.get('locationId')
        if selected in (None, ''):
            return
        if not isinstance(selected, int) or isinstance(selected, bool):
            raise InputError('Vị trí đã chọn không hợp lệ.')
        node = read_locations(conn).get(selected)
        if node is None:
            raise InputError('Vị trí đã chọn không còn tồn tại.')
        asset.update(locationId=selected, location='')

    def present_locations(nodes, rows):
        by_path = {normalized(node['path']): node for node in nodes.values()}
        for row in rows:
            if row['archived']:
                continue
            asset = json.loads(row['data'])
            node = nodes.get(asset.get('locationId')) if asset.get('locationId') else by_path.get(normalized(asset.get('location')))
            if node:
                node['directCount'] += 1
                node['totalCount'] += 1
                for parent in node['ancestors']:
                    nodes[parent]['totalCount'] += 1
        return list(nodes.values())

    @app.get('/api/locations')
    def get_locations():
        with db() as conn:
            conn.execute('BEGIN')
            nodes = read_locations(conn)
            rows = conn.execute('SELECT data,archived FROM assets').fetchall()
        return jsonify(locations=present_locations(nodes, rows))

    @app.post('/api/locations')
    @app.route('/api/locations/<int:node_id>', methods=['PUT', 'DELETE'])
    def change_location(node_id=None):
        with db(True) as conn:
            nodes = read_locations(conn)
            if node_id is not None and node_id not in nodes:
                abort(404)
            if request.method == 'DELETE':
                if any(node['parent_id'] == node_id for node in nodes.values()):
                    raise InputError('Hãy chuyển hoặc xóa các vị trí con trước.')
                for row in conn.execute('SELECT data FROM assets'):
                    asset = json.loads(row['data'])
                    if asset.get('locationId') == node_id or (
                        not asset.get('locationId') and normalized(asset.get('location')) == normalized(nodes[node_id]['path'])
                    ):
                        raise InputError('Vị trí đang gắn với tài sản. Hãy chuyển tài sản trước khi xóa.')
                conn.execute('DELETE FROM locations WHERE id=?', (node_id,))
                return jsonify(id=node_id)
            body = json_body()
            name = body.get('name')
            parent = body.get('parentId')
            if not isinstance(name, str) or not 1 <= len(name.strip()) <= 120 or '/' in name:
                raise InputError('Tên vị trí cần 1–120 ký tự và không chứa dấu /.')
            name = name.strip()
            if parent is not None and (
                not isinstance(parent, int) or isinstance(parent, bool) or parent not in nodes
                or parent == node_id or node_id in nodes[parent]['ancestors']
            ):
                raise InputError('Không thể chuyển vị trí vào chính nó hoặc vào một vị trí con.')
            if any(node['id'] != node_id and node['parent_id'] == parent and
                   node['name'].casefold() == name.casefold() for node in nodes.values()):
                raise InputError('Tên vị trí đã có trong cùng cấp.')
            if node_id is None:
                node_id = conn.execute('INSERT INTO locations(name,parent_id) VALUES (?,?)', (name, parent)).lastrowid
            else:
                conn.execute('UPDATE locations SET name=?,parent_id=? WHERE id=?', (name, parent, node_id))
        return jsonify(id=node_id)

    def handover(conn, asset_id, holder, day, condition='', accessories='', note='', department=''):
        outgoing = json.dumps([day, condition, accessories, note], ensure_ascii=False)
        if not department:
            person = conn.execute('SELECT department FROM employees WHERE name=? COLLATE NOCASE',(holder,)).fetchone()
            department = person[0] if person else ''
        record = conn.execute('SELECT data FROM assets WHERE id=?',(asset_id,)).fetchone()
        item = json.loads(record['data']) if record else {}
        return conn.execute('''INSERT INTO handovers(asset_id,holder,outgoing,department,item_quantity,item_name,item_type,item_serial)
                               VALUES (?,?,?,?,?,?,?,?)''',
                            (asset_id,holder,outgoing,department,item.get('quantity',1),item.get('name',''),
                             item.get('type',''),item.get('serial',''))).lastrowid

    def insert(conn, raw, excel_order=None, excel_number=None):
        asset = validate_asset(conn, raw)
        if excel_order is not None:
            asset['excelOrder'] = excel_order
            asset['excelNumber'] = excel_number
        attach_location(conn, asset, raw)
        conn.execute('INSERT INTO assets(id,data) VALUES (?,?)', (asset['id'], json.dumps(asset, ensure_ascii=False)))
        if asset['type'] not in DEADLINES and asset['holder']:
            handover(conn, asset['id'], asset['holder'], asset['assignedDate'])
        return asset['id']

    def next_asset_code(conn, asset_type):
        row = conn.execute('SELECT code FROM asset_types WHERE name=?', (asset_type,)).fetchone() if isinstance(asset_type, str) else None
        type_code = row[0] if row else None
        if not type_code:
            raise InputError('Chọn loại tài sản hợp lệ.')
        month = today().strftime('%Y%m')
        marker = '!SEQ!'
        template = current_settings(conn)['codeFormat'].format_map({'LOẠI': type_code, 'YYYYMM': month, 'STT': marker})
        prefix, suffix = template.split(marker)
        key = 'asset-sequence:' + template
        row = conn.execute('SELECT value FROM settings WHERE key=?', (key,)).fetchone()
        sequence = int(row[0]) if row else 0
        # Excel and earlier versions can supply IDs outside the counter.
        existing_ids = conn.execute('SELECT id FROM assets WHERE id >= ? AND id < ?', (prefix, prefix + '\uffff'))
        pattern = re.compile(re.escape(prefix) + r'([0-9]{4,})' + re.escape(suffix))
        for existing in existing_ids:
            match = pattern.fullmatch(existing[0])
            if match:
                sequence = max(sequence, int(match[1]))
        sequence += 1
        code = f'{prefix}{sequence:04d}{suffix}'
        if not ASSET_CODE_PATTERN.fullmatch(code):
            raise InputError('Dãy mã tài sản đã vượt giới hạn của mẫu đang dùng.')
        conn.execute('INSERT OR REPLACE INTO settings VALUES (?,?)', (key, str(sequence)))
        return code

    def seed(conn):
        now = today()
        base = now - timedelta(days=150)
        examples = [
            ('DEMO-01', 'Máy chủ mẫu 01', 'Máy chủ', 'Hạ tầng', '192.0.2.21', 'Đội IT mẫu', ''),
            ('DEMO-02', 'Máy tính mẫu 01', 'Máy tính', 'Kế toán', '192.0.2.32', 'Nhân viên mẫu', 'Cần nâng cấp'),
            ('DEMO-03', 'Máy in mẫu 01', 'Máy in', 'Hành chính', '192.0.2.63', '', ''),
        ]
        if not conn.execute('SELECT 1 FROM assets WHERE id=?', ('DEMO-04',)).fetchone():
            warehouse_asset(conn, dict(id='DEMO-04', name='Cáp mạng mẫu', type='Khác', kind='lot',
                                       quantity=24, department='Kho mẫu', note='Dữ liệu minh họa'))

        deadline_title = 'Chứng chỉ mẫu cho demo.example'
        if not conn.execute('SELECT 1 FROM deadline_records WHERE title=?', (deadline_title,)).fetchone():
            conn.execute(
                '''INSERT INTO deadline_records(title,kind,started,expires,supplier,cost,note)
                   VALUES (?,?,?,?,?,?,?)''',
                (deadline_title, 'Chứng chỉ SSL', base.isoformat(),
                 (now + timedelta(days=12)).isoformat(), 'Nhà cung cấp mẫu', None, 'Dữ liệu minh họa'),
            )

        for index, (asset_id, name, kind, department, ip, holder, note) in enumerate(examples):
            if conn.execute('SELECT 1 FROM assets WHERE id=?', (asset_id,)).fetchone():
                continue
            expiry = now + timedelta(days=[7, 15, -8][index])
            previous_year = expiry.year - 1
            purchase = expiry.replace(year=previous_year, day=min(expiry.day, calendar.monthrange(previous_year, expiry.month)[1]))
            insert(conn, dict(id=asset_id, name=name, type=kind, department=department, ip=ip, holder=holder,
                              note=note, assignedDate=base if holder and kind not in DEADLINES else '',
                              purchase=purchase, months=12, expiry=expiry,
                              status=STATUSES[1] if holder else STATUSES[0]))
            if asset_id == 'DEMO-03':
                record = handover(conn, asset_id, 'Phòng Hành chính mẫu', (now - timedelta(days=50)).isoformat(),
                                  'Hoạt động tốt', 'Cáp nguồn')
                conn.execute('UPDATE handovers SET incoming=? WHERE id=?',
                             (json.dumps([(now - timedelta(days=14)).isoformat(), STATUSES[0], 'Cáp nguồn', ''], ensure_ascii=False), record))

    def add_samples():
        with db(True) as conn:
            seed(conn)

    app.config['ADD_SAMPLES'] = add_samples

    def json_body():
        raw = request.get_json(silent=True)
        if not isinstance(raw, dict):
            raise InputError('Dữ liệu gửi lên không hợp lệ.')
        return raw

    @app.post('/api/setup')
    def setup():
        if public_url or request.remote_addr not in ('127.0.0.1', '::1'):
            abort(403)
        body = json_body()
        password = body.get('password')
        if not isinstance(password, str) or not 12 <= len(password) <= 128:
            raise InputError('Mật khẩu cần từ 12 đến 128 ký tự.')
        password_hash = passwords.hash(password)
        with db(True) as conn:
            if conn.execute("SELECT 1 FROM settings WHERE key='password'").fetchone():
                abort(409)
            conn.execute("INSERT INTO settings VALUES ('password', ?)", (password_hash,))
            if body.get('demo', True) is True:
                seed(conn)
        return sign_in()

    @app.post('/api/login')
    def login():
        body = json_body()
        password = body.get('password')
        username = str(body.get('username', '')).strip().lower()[:64]
        with db() as conn:
            if username == 'admin':
                row = conn.execute("SELECT value AS password FROM settings WHERE key='password'").fetchone()
            else:
                row = conn.execute('SELECT * FROM accounts WHERE username=?', (username,)).fetchone()
        key = username if row else '<unknown>'
        with attempt_lock:
            now = time.monotonic()
            recent = [stamp for stamp in attempts.get(key, []) if now - stamp < 60]
            if len(recent) >= 5:
                abort(429)
            attempts[key] = recent + [now]
        hashed = row['password'] if row else dummy_hash
        accepted = False
        if isinstance(password, str) and 1 <= len(password) <= 128:
            try:
                accepted = passwords.verify(hashed, password) if hashed.startswith('$argon2') else check_password_hash(hashed, password)
            except VerificationError:
                pass
        if not accepted or not row or (username != 'admin' and row['locked']):
            return jsonify(error='Tài khoản hoặc mật khẩu chưa đúng.'), 400
        with attempt_lock:
            attempts.pop(key, None)
        with db(True) as conn:
            if username == 'admin' and not hashed.startswith('$argon2'):
                conn.execute("UPDATE settings SET value=? WHERE key='password' AND value=?", (passwords.hash(password), hashed))
            conn.execute("INSERT INTO audit_log(actor,object_type,object_id,action) VALUES (?,'accounts',?,'login')", (username, username))
        return sign_in() if username == 'admin' else sign_in(username, row['role'], row['display_name'], row['version'])

    @app.post('/api/logout')
    def logout():
        session.clear()
        g.username = g.role = g.display_name = None
        return session_info()

    @app.route('/api/accounts', methods=['GET', 'POST'])
    @app.route('/api/accounts/<username>',methods=['PUT','DELETE'])
    def accounts(username=None):
        if request.method == 'GET':
            with db() as conn:
                entries = [dict(item) for item in conn.execute('SELECT username,display_name,role,locked FROM accounts ORDER BY username')]
            return jsonify(items=[dict(username='admin',display_name='admin',role='admin',locked=False), *entries])
        if request.method == 'DELETE':
            if username in ('admin',g.username):
                raise InputError('Tài khoản quản trị gốc và tài khoản đang đăng nhập cần được giữ.')
            with database_gate:
                snapshot_database('xoa_tai_khoan')
                with db(True) as conn:
                    if not conn.execute('DELETE FROM accounts WHERE username=?',(username,)).rowcount:
                        abort(404)
                    conn.execute("INSERT INTO audit_log(actor,object_type,object_id,action) VALUES (?,'accounts',?,'delete')",
                                 (g.username,username))
            return jsonify(saved=True)
        body = json_body()
        create = username is None
        username = username or str(body.get('username', '')).strip().lower()
        name = str(body.get('displayName', '')).strip()
        role = body.get('role')
        password = body.get('password', '')
        if username == 'admin' or not re.fullmatch(r'[a-z0-9][a-z0-9_.-]{2,39}', username) or not 1 <= len(name) <= 100 or role not in ('admin', 'tech', 'viewer'):
            raise InputError('Kiểm tra tên đăng nhập, tên hiển thị và vai trò.')
        if not isinstance(password, str) or (password and not 12 <= len(password) <= 128) or (create and not password):
            raise InputError('Mật khẩu cần từ 12 đến 128 ký tự.')
        with db(True) as conn:
            old = conn.execute('SELECT * FROM accounts WHERE username=?', (username,)).fetchone()
            if create and old:
                raise InputError('Tên đăng nhập đã tồn tại.')
            if not create and not old:
                abort(404)
            hashed = passwords.hash(password) if password else old['password']
            locked = body.get('locked') is True
            if create:
                conn.execute('INSERT INTO accounts(username,display_name,role,password,locked) VALUES (?,?,?,?,?)',(username,name,role,hashed,locked))
            else:
                conn.execute('UPDATE accounts SET display_name=?,role=?,password=?,locked=?,version=version+1 WHERE username=?',
                             (name,role,hashed,locked,username))
            previous = {key: old[key] for key in ('display_name','role','locked')} if old else None
            after = {'display_name':name,'role':role,'locked':locked,'password_changed':bool(password)}
            conn.execute('INSERT INTO audit_log(actor,object_type,object_id,action,old_data,new_data) VALUES (?,?,?,?,?,?)',
                         (g.username,'accounts',username,'insert' if create else 'update',json.dumps(previous) if previous else None,json.dumps(after)))
        return jsonify(username=username)

    def get_asset(conn, asset_id):
        row = conn.execute('SELECT * FROM assets WHERE id=?', (asset_id,)).fetchone()
        if not row:
            abort(404)
        return row, json.loads(row['data'])

    def events_for(conn, asset_id=None):
        if asset_id:
            rows = conn.execute('SELECT * FROM handovers WHERE asset_id=? ORDER BY id DESC', (asset_id,))
        else:
            rows = conn.execute('SELECT * FROM handovers ORDER BY id DESC')
        grouped = {}
        for row in rows:
            history = grouped.setdefault(row['asset_id'], [])
            for key, label in (('incoming', 'Đã thu hồi'), ('outgoing', 'Đã cấp phát')):
                if row[key]:
                    day, condition, accessories, note = json.loads(row[key])
                    history.append([day, row['holder'], label, accessories, note, condition, row['id'], bool(row['voided'])])
        return grouped

    def write_asset(conn, asset):
        conn.execute('UPDATE assets SET data=? WHERE id=?', (json.dumps(asset, ensure_ascii=False), asset['id']))

    def return_device(conn, asset, current, day, condition, accessories='', note=''):
        if condition not in (STATUSES[0], STATUSES[2], 'Đang sửa'):
            raise InputError('Chọn tình trạng hợp lệ khi thu hồi.')
        if current:
            if day < json.loads(current['outgoing'])[0]:
                raise InputError('Ngày trả phải từ ngày giao trở đi.')
            record_id = current['id']
        elif asset.get('importedHolder') and asset['status'] == STATUSES[1]:
            record_id = handover(conn, asset['id'], asset['importedHolder'], day,
                                 note='Người sử dụng nhập từ Excel. Ngày cấp ban đầu chưa được ghi nhận.')
        else:
            raise InputError('Thiết bị hiện không có người sử dụng để thu hồi.')
        conn.execute('UPDATE handovers SET incoming=? WHERE id=?',
                     (json.dumps([day, condition, accessories, note], ensure_ascii=False), record_id))
        asset.update(holder='', assignedDate='', status=condition)
        asset.pop('importedHolder', None)
        write_asset(conn, asset)

    def warehouse_asset(conn, body, previous=None):
        quantity = body.get('quantity', 1)
        serial = str(body.get('serial') or '').strip()
        lot = body.get('kind', 'lot') == 'lot'
        if type(quantity) is not int or not 0 <= quantity <= 99999 or (not lot and quantity != 1) or (lot and serial):
            raise InputError('Vật tư dùng số lượng 0–99.999. Thiết bị theo mã có số lượng 1 và có thể nhập serial.')
        if previous and bool(previous.get('stockLot')) != lot:
            raise InputError('Loại theo dõi của bản ghi đang có cần được giữ để bảo toàn lịch sử.')
        received = iso_date(body['received'], 'Ngày nhập') if body.get('received') else (previous or {}).get('received', today().isoformat())
        if received > today().isoformat():
            raise InputError('Ngày nhập kho không được ở tương lai.')
        code = previous['id'] if previous else str(body.get('id') or '').strip().upper() or next_asset_code(conn, body.get('type'))
        values = {**(previous or {}), **body, 'id': code, 'quantity':max(quantity,1), 'status':body.get('status') or STATUSES[0]}
        if lot and values['status'] != STATUSES[0]:
            raise InputError('Vật tư theo số lượng sử dụng tình trạng Sẵn sàng cấp lại.')
        if not lot and values['status'] not in (STATUSES[0], STATUSES[2], 'Đang sửa'):
            raise InputError('Chọn tình trạng trong kho, đang sửa hoặc hỏng.')
        asset = validate_asset(conn, values, code, previous)
        attach_location(conn,asset,values)
        if not is_warehouse_type(asset['type']):
            raise InputError('Chọn loại thiết bị hoặc vật tư.')
        asset.update(quantity=quantity, stockLot=lot, received=received)
        if previous:
            write_asset(conn, asset)
        else:
            if conn.execute('SELECT 1 FROM assets WHERE id=?', (code,)).fetchone():
                raise InputError('Mã tài sản đã tồn tại.')
            conn.execute('INSERT INTO assets(id,data) VALUES (?,?)', (code,json.dumps(asset,ensure_ascii=False)))
        return asset

    def is_warehouse_type(kind):
        return kind not in DEADLINES

    @app.route('/api/warehouse/items', methods=['POST'])
    @app.route('/api/warehouse/items/<asset_id>', methods=['PUT'])
    def warehouse_items(asset_id=None):
        with db(True) as conn:
            previous = None
            if asset_id is not None:
                row, previous = get_asset(conn, asset_id)
                if row['archived'] or previous.get('holder') or (previous.get('importedHolder') and previous['status'] == STATUSES[1]):
                    raise InputError('Thiết bị cần ở trong kho trước khi sửa tại đây.')
            asset = warehouse_asset(conn, json_body(), previous)
        return jsonify(id=asset['id'])

    def warehouse_movement(conn, body, returning=False):
        quantity = body.get('quantity')
        if type(quantity) is not int or not 1 <= quantity <= 99999:
            raise InputError('Số lượng phải là số nguyên dương.')
        day = iso_date(body.get('date') or today().isoformat(), 'Ngày giao nhận')
        if day > today().isoformat():
            raise InputError('Ngày giao nhận không được ở tương lai.')
        note = str(body.get('note') or '').strip()
        if len(note) > 500:
            raise InputError('Ghi chú tối đa 500 ký tự.')
        if returning:
            issue = conn.execute('SELECT * FROM warehouse_issues WHERE id=? AND voided=0', (body.get('issueId'),)).fetchone()
            if not issue or quantity > issue['quantity']-issue['returned']:
                raise InputError('Số lượng thu hồi vượt phần đang cấp.')
            if day < max(issue['issued_on'], issue['returned_on'] or ''):
                raise InputError('Ngày thu hồi cần từ ngày giao hoặc lần trả gần nhất trở đi.')
            condition = body.get('condition', 'Tốt')
            if condition not in ('Tốt','Hỏng','Cần sửa'):
                raise InputError('Chọn tình trạng khi trả.')
            row, asset = get_asset(conn, issue['asset_id'])
            if row['archived']:
                raise InputError('Mặt hàng đã lưu trữ.')
            if condition == 'Tốt':
                asset['quantity'] += quantity
            else:
                field = 'damagedQuantity' if condition == 'Hỏng' else 'repairQuantity'
                asset[field] = asset.get(field,0) + quantity
            conn.execute('UPDATE warehouse_issues SET returned=returned+?,returned_on=?,return_condition=? WHERE id=?',
                         (quantity,day,condition,issue['id']))
        else:
            row, asset = get_asset(conn, str(body.get('assetId') or ''))
            if row['archived'] or not asset.get('stockLot') or quantity > asset['quantity']:
                raise InputError('Mặt hàng không khả dụng hoặc số lượng trong kho không đủ.')
            holder = str(body.get('holder') or '').strip()
            department = str(body.get('department') or '').strip()
            if not holder or len(holder)>200 or len(department)>120:
                raise InputError('Nhập người nhận và kiểm tra phòng ban.')
            if not department:
                employee = conn.execute('SELECT department FROM employees WHERE name=? COLLATE NOCASE',(holder,)).fetchone()
                department = employee[0] if employee else ''
            conn.execute('INSERT INTO warehouse_issues(asset_id,holder,department,quantity,issued_on,actor,note) VALUES (?,?,?,?,?,?,?)',
                         (asset['id'],holder,department,quantity,day,g.username,note))
            asset['quantity'] -= quantity
        write_asset(conn,asset)

    def assign_device(conn, asset, holder, day, condition, accessories='', note='', department=''):
        asset_id=asset['id']
        if (conn.execute('SELECT 1 FROM handovers WHERE asset_id=? AND incoming IS NULL AND voided=0',(asset_id,)).fetchone()
            or asset['status'] in STATUSES[2:] or (asset.get('importedHolder') and asset['status']==STATUSES[1])
            or asset['type'] in DEADLINES or asset.get('stockLot')):
            raise InputError(f'{asset_id} đang được sử dụng hoặc chưa sẵn sàng cấp.')
        if not holder or len(holder)>200 or len(department)>120 or condition not in ('Hoạt động tốt','Đã qua sử dụng'):
            raise InputError('Nhập người nhận, phòng ban và tình trạng khi giao.')
        previous=conn.execute('SELECT incoming FROM handovers WHERE asset_id=? AND voided=0 ORDER BY id DESC LIMIT 1',(asset_id,)).fetchone()
        if previous and previous['incoming'] and day<json.loads(previous['incoming'])[0]:
            raise InputError('Ngày giao phải từ ngày thu hồi gần nhất trở đi.')
        handover(conn,asset_id,holder,day,condition,accessories,note,department)
        asset.update(holder=holder,assignedDate=day,status=STATUSES[1])
        write_asset(conn,asset)

    @app.post('/api/warehouse/bulk')
    def warehouse_bulk():
        body=json_body()
        ids=selected_ids(body)
        action=body.get('action')
        if action not in ('assign','archive'):
            raise InputError('Chọn thao tác cấp phát hoặc lưu trữ.')
        if action=='archive' and g.role!='admin':
            abort(403)
        day=iso_date(body.get('date') or today().isoformat(),'Ngày cấp')
        note=str(body.get('note') or '').strip()
        if day>today().isoformat() or len(note)>500:
            raise InputError('Kiểm tra ngày cấp và ghi chú.')
        with db(True) as conn:
            for asset_id in ids:
                row,asset=get_asset(conn,asset_id)
                if row['archived'] or asset['type'] in DEADLINES or asset.get('holder') or (
                    asset.get('importedHolder') and asset['status']==STATUSES[1]):
                    raise InputError(f'{asset_id} hiện không khả dụng trong kho.')
                if action=='archive':
                    if conn.execute('SELECT 1 FROM warehouse_issues WHERE asset_id=? AND voided=0 AND returned<quantity',(asset_id,)).fetchone():
                        raise InputError(f'{asset_id} còn số lượng đang cấp.')
                    conn.execute('UPDATE assets SET archived=1 WHERE id=?',(asset_id,))
                elif asset.get('stockLot'):
                    warehouse_movement(conn,{**body,'assetId':asset_id})
                else:
                    if asset['status']!=STATUSES[0] or body.get('quantity',1)!=1:
                        raise InputError(f'{asset_id} chỉ cấp được khi sẵn sàng và số lượng bằng 1.')
                    assign_device(conn,asset,str(body.get('holder') or '').strip(),day,'Hoạt động tốt',note=note,
                                  department=str(body.get('department') or '').strip())
        return jsonify(saved=True)

    @app.post('/api/warehouse/issue')
    @app.post('/api/warehouse/return')
    def warehouse_issue():
        body = json_body()
        with db(True) as conn:
            warehouse_movement(conn,body,request.path.endswith('/return'))
        return jsonify(saved=True)

    def stock_workbook():
        upload = request.files.get('file')
        if not upload or not upload.name.lower().endswith('.xlsx'):
            raise InputError('Chọn tệp Kho IT định dạng .xlsx.')
        source = io.BytesIO(upload.read())
        try:
            with ZipFile(source) as archive:
                if sum(item.file_size for item in archive.infolist()) > 25 * 1024 * 1024:
                    raise InputError('Tệp Excel sau giải nén vượt quá 25 MB.')
            book = openpyxl.load_workbook(source,read_only=True,data_only=True,keep_links=False)
            try:
                records = []
                for sheet in book:
                    header = None
                    for number, cells in enumerate(sheet.iter_rows(max_col=40,values_only=True),1):
                        if number > 5000:
                            raise InputError('Mỗi sheet Kho IT chỉ hỗ trợ tối đa 5.000 dòng.')
                        if not header:
                            labels = {warehouse_name(value):index for index,value in enumerate(cells) if value is not None}
                            name = next((labels[key] for key in ('ten','ten vat tu','ten thiet bi','ten tai san') if key in labels),None)
                            if name is not None and 'so luong' in labels:
                                header = (name,labels)
                            continue
                        if not any(value is not None for value in cells):
                            continue
                        name, labels = header
                        def cell(*keys):
                            index = next((labels[key] for key in keys if key in labels),None)
                            return cells[index] if index is not None else None
                        item = str(cells[name] or '').strip()
                        code, serial = str(cell('ma vat tu','ma tai san','ma') or '').strip(),str(cell('serial','so serial') or '').strip()
                        quantity = cell('so luong')
                        warranty = cell('thoi gian bao hanh','bao hanh')
                        notes = '\n'.join(str(value).strip() for value in (cell('ghi chu'),f'Bảo hành: {warranty}' if warranty else None) if value)
                        records.append(dict(row=f'{sheet.title}!{number}',name=' '.join(item.split()),quantity=quantity,
                                            id=code.upper(),serial=serial,type=str(cell('loai','loai tai san') or 'Khác').strip(),
                                            kind='device' if code or serial else 'lot', department=str(cell('phong ban') or '').strip(),
                                            purchase=cell('ngay mua'),note=notes))
                if not records:
                    raise InputError('Không tìm thấy bảng có cột Tên và Số lượng.')
                return records
            finally:
                book.close()
        except (BadZipFile, InvalidFileException, ValueError, KeyError, OSError, ParseError) as exc:
            raise InputError('Không đọc được tệp Excel Kho IT.') from exc

    @app.post('/api/warehouse/import')
    def warehouse_import():
        mode = request.form.get('mode')
        if mode not in ('preview','commit'):
            raise InputError('Chọn xem trước hoặc xác nhận nhập.')
        try:
            choices = json.loads(request.form.get('choices','{}'))
        except ValueError as exc:
            raise InputError('Phân loại dòng không hợp lệ.') from exc
        if not isinstance(choices,dict) or any(not isinstance(value,dict) or
            any(key not in ('kind','type') or not isinstance(option,str) for key,option in value.items()) for value in choices.values()):
            raise InputError('Phân loại dòng không hợp lệ.')
        reconcile = request.form.get('reconcile')=='1'
        if reconcile and g.role!='admin':
            abort(403)
        rows = stock_workbook()
        combined = {}
        for row in rows:
            overrides = {**choices.get('*',{}),**choices.get(row['row'],{})}
            row['kind'] = overrides.get('kind') or row['kind']
            row['type'] = overrides.get('type') or row['type']
            if row['kind']=='lot' and not row['id'] and not row['serial'] and type(row['quantity']) is int and row['quantity']>=0:
                key = (warehouse_name(row['name']),normalized(row['type']))
                first = combined.setdefault(key,row)
                if first is not row:
                    first['quantity'] += row['quantity']
                    first['note'] = '\n'.join(filter(None,(first['note'],row['note'])))
                    row['merged'] = first['row']
        with db(mode=='commit') as conn:
            available = {item['name'] for item in asset_types(conn)}
            current = [(row['id'],json.loads(row['data']),bool(row['archived'])) for row in conn.execute('SELECT * FROM assets ORDER BY id')]
            ids = {code for code,_,_ in current}
            serials = {normalized(item.get('serial')) for _,item,_ in current if item.get('serial')}
            lots = defaultdict(list)
            for _,item,archived in current:
                if item.get('stockLot') or item.get('warehouseImport'):
                    lots[(warehouse_name(item['name']),normalized(item['type']))].append((item,archived))
            legacy = {warehouse_name(row['name']) for row in conn.execute('SELECT name FROM stock_products WHERE archived=0')}
            version = hashlib.sha256(json.dumps([rows,current,sorted(legacy),reconcile,sorted(available)],
                                               ensure_ascii=False,default=str,sort_keys=True).encode()).hexdigest()
            if mode=='commit' and request.form.get('version')!=version:
                raise InputError('Tệp, phân loại hoặc dữ liệu kho đã thay đổi. Hãy xem trước lại.')
            seen = set()
            summary = dict(added=0, updated=0, skipped=0)
            for row in rows:
                kind = row['kind']
                unique = ('id',row['id']) if row['id'] else ('serial',normalized(row['serial'])) if row['serial'] else ('name',warehouse_name(row['name']),normalized(row['type']))
                candidates = lots.get(unique[1:],[]) if unique[0]=='name' else []
                target = candidates[0][0] if (reconcile and kind=='lot' and len(candidates)==1 and not candidates[0][1]
                                              and candidates[0][0].get('stockLot')) else None
                reason = ''
                if row.get('merged'):
                    reason = 'Đã gộp số lượng và ghi chú vào ' + row['merged'] + '.'
                elif kind not in ('lot','device') or row['type'] not in available or not is_warehouse_type(row['type']):
                    reason = 'Loại tài sản hoặc cách theo dõi chưa hợp lệ.'
                elif (not row['name'] or len(row['name'])>200 or type(row['quantity']) is not int or not 0<=row['quantity']<=99999
                      or (kind=='device' and row['quantity']!=1) or (kind=='lot' and row['serial'])
                      or (row['id'] and not ASSET_CODE_PATTERN.fullmatch(row['id'])) or len(row['serial'])>200
                      or len(row['department'])>120 or len(row['note'])>2000):
                    reason = 'Kiểm tra tên, mã, serial và số lượng của dòng.'
                elif target and target['quantity']==row['quantity']:
                    reason = 'Số lượng đã khớp.'
                elif unique in seen or row['id'] in ids or normalized(row['serial']) in serials or candidates and not target:
                    reason = 'Đã có trong danh mục hoặc trùng dòng trong tệp.'
                elif warehouse_name(row['name']) in legacy:
                    reason = 'Đã có ở kho cũ. Dùng Chuyển loại để giữ lịch sử.'
                else:
                    try:
                        supplied = {**row,'id':row['id'] or 'PREVIEW','quantity':max(row['quantity'],1)}
                        validate_asset(conn,supplied)
                    except InputError as exc:
                        reason = str(exc)
                if reason:
                    summary['skipped'] += 1
                else:
                    seen.add(unique)
                    if row['id']:
                        ids.add(row['id'])
                    if row['serial']:
                        serials.add(normalized(row['serial']))
                    summary['updated' if target else 'added'] += 1
                    if target:
                        row['previousQuantity'] = target['quantity']
                        if mode=='commit':
                            target['quantity'] = row['quantity']
                            write_asset(conn,target)
                    elif mode=='commit':
                        asset = warehouse_asset(conn,row)
                        asset['warehouseImport'] = True
                        write_asset(conn,asset)
                row['reason'] = reason
        return jsonify(rows=rows,version=version,**summary)

    @app.route('/api/warehouse/convert',methods=['GET','POST'])
    def warehouse_convert():
        if g.role != 'admin':
            abort(403)
        def candidates(conn):
            return [dict(row) for row in conn.execute('SELECT id,name,quantity,department,note FROM stock_products WHERE archived=0 ORDER BY id')]
        def fingerprint(items):
            return hashlib.sha256(json.dumps(items,ensure_ascii=False,sort_keys=True).encode()).hexdigest()
        if request.method=='GET':
            with db() as conn:
                items=candidates(conn)
                return jsonify(items=items,version=fingerprint(items))
        body = json_body()
        ids = body.get('ids')
        if body.get('confirm') is not True or not isinstance(ids,list) or not 1<=len(ids)<=500 or any(type(item) is not int for item in ids):
            raise InputError('Chọn các dòng đã xem trước và xác nhận chuyển loại.')
        with database_gate:
            backup = snapshot_database('chuyen_kho')
            with db(True) as conn:
                if body.get('version')!=fingerprint(candidates(conn)):
                    raise InputError('Kho cũ đã thay đổi. Hãy xem trước lại trước khi chuyển.')
                moved = 0
                for item_id in dict.fromkeys(ids):
                    item = conn.execute('SELECT * FROM stock_products WHERE id=? AND archived=0',(item_id,)).fetchone()
                    if not item:
                        continue
                    if conn.execute("SELECT 1 FROM assets WHERE json_extract(data,'$.warehouseLegacyId')=?",(item_id,)).fetchone():
                        continue
                    asset = warehouse_asset(conn,{**dict(item),'id':'','type':'Khác','kind':'lot'})
                    asset['warehouseLegacyId'] = item_id
                    asset['warehouseImport'] = True
                    write_asset(conn,asset)
                    conn.execute('''INSERT INTO warehouse_issues(asset_id,holder,department,quantity,returned,issued_on,returned_on,actor,note,voided,legacy_id)
                        SELECT ?,holder,department,quantity,returned,issued_on,returned_on,
                        COALESCE((SELECT actor FROM audit_log WHERE object_type='stock_issues' AND object_id=CAST(stock_issues.id AS TEXT)
                                  AND action='insert' ORDER BY id LIMIT 1),''),
                        note,voided,id FROM stock_issues WHERE product_id=? AND quantity>0''',(asset['id'],item_id))
                    conn.execute('UPDATE stock_products SET archived=1 WHERE id=?',(item_id,))
                    moved += 1
        return jsonify(moved=moved,backup=backup)

    def import_issue_history(rows):
        batch = hashlib.sha256(json.dumps(rows, ensure_ascii=False).encode('utf-8')).hexdigest()
        with database_gate:
            with db() as conn:
                if conn.execute('SELECT 1 FROM imported_issue_history WHERE batch=?', (batch,)).fetchone():
                    return dict(added=0, units=0)
            backup = snapshot_database('lich_su_cap_phat')
            with db(True, local_actor='Nhập Excel tại máy chủ') as conn:
                cursor = conn.executemany('''INSERT OR IGNORE INTO imported_issue_history
                    (batch, source_row, sequence, name, quantity, holder, issued_on, department, note, issue_time)
                    VALUES (?,?,?,?,?,?,?,?,?,?)''', ((batch, *row) for row in rows))
                return dict(added=cursor.rowcount, units=sum(row[3] for row in rows) if cursor.rowcount else 0, backup=backup)

    app.config['IMPORT_ISSUE_HISTORY'] = import_issue_history

    @app.route('/api/warehouse/history/imported/<int:record_id>', methods=['PUT','DELETE'])
    def edit_imported_issue(record_id):
        with db(True) as conn:
            record = conn.execute('SELECT * FROM imported_issue_history WHERE id=? AND voided=0', (record_id,)).fetchone()
            if not record:
                abort(404)
            if request.method == 'DELETE':
                conn.execute('UPDATE imported_issue_history SET voided=1 WHERE id=?', (record_id,))
            else:
                body = json_body()
                fields = issue_history_fields(body.get('name'), body.get('quantity'), body.get('holder'),
                                              body.get('date'), body.get('department'), body.get('note'))
                conn.execute('''UPDATE imported_issue_history SET name=?,quantity=?,holder=?,issued_on=?,
                    department=?,note=? WHERE id=?''', (*fields, record_id))
        return jsonify(saved=True)

    @app.get('/api/warehouse/history')
    def warehouse_history():
        with db() as conn:
            people = dict(conn.execute('SELECT name,department FROM employees'))
            history = []
            for row in conn.execute("""SELECT i.*, a.data FROM warehouse_issues i JOIN assets a ON a.id=i.asset_id"""):
                data = dict(row)
                item = json.loads(data.pop('data'))
                history.append({**data,'key':f"kho-{row['id']}",'source':'warehouse','name':item['name'],
                                'type':item['type'],'code':item['serial'] or item['id']})
            for row in conn.execute("""SELECT i.*,p.name FROM stock_issues i JOIN stock_products p ON p.id=i.product_id
                WHERE NOT EXISTS(SELECT 1 FROM warehouse_issues w WHERE w.legacy_id=i.id)"""):
                history.append({**dict(row),'key':f"cu-{row['id']}",'source':'legacy','type':'Vật tư',
                                'code':'','actor':''})
            for row in conn.execute("""SELECT h.*,a.data,
                (SELECT actor FROM audit_log WHERE object_type='handovers' AND object_id=CAST(h.id AS TEXT)
                 AND action='insert' ORDER BY id LIMIT 1) AS actor
                FROM handovers h JOIN assets a ON a.id=h.asset_id"""):
                item = json.loads(row['data'])
                outgoing = json.loads(row['outgoing'])
                incoming = json.loads(row['incoming']) if row['incoming'] else None
                quantity = row['item_quantity'] or item.get('quantity',1)
                history.append(dict(key=f"thiet-bi-{row['id']}",source='device',id=row['id'],asset_id=row['asset_id'],
                    name=row['item_name'] or item['name'],code=row['item_serial'] or item['serial'] or item['id'],
                    type=row['item_type'] or item['type'],quantity=quantity,
                    returned=quantity if incoming else 0,holder=row['holder'],
                    department=row['department'] or people.get(row['holder'],item.get('department','')),
                    issued_on=outgoing[0],returned_on=incoming[0] if incoming else '',actor=row['actor'] or '',
                    note=outgoing[3],accessories=outgoing[2],voided=row['voided']))
            imported = [dict(row, key=f"excel-{row['id']}", source='excel', type='Vật tư', code='', returned=0,
                             returned_on='', actor='')
                        for row in conn.execute('''SELECT id,sequence,name,quantity,holder,issued_on,department,note,issue_time,voided
                                                 FROM imported_issue_history ORDER BY id''')]
        history.sort(key=lambda item:(item['issued_on'],item['key']),reverse=True)
        history = imported + history
        if request.args.get('format')=='xlsx':
            try:
                filters=json.loads(request.args.get('filters','{}'))
            except ValueError as exc:
                raise InputError('Bộ lọc xuất Excel không hợp lệ.') from exc
            if not isinstance(filters,dict):
                raise InputError('Bộ lọc xuất Excel không hợp lệ.')
            selections={}
            for key in ('department','holder','type','status'):
                values=filters.get(key,[])
                if not isinstance(values,list) or len(values)>100 or any(not isinstance(value,str) for value in values):
                    raise InputError('Bộ lọc xuất Excel không hợp lệ.')
                selections[key]=set(values)
            start=iso_date(filters['from'],'Từ ngày') if filters.get('from') else ''
            end=iso_date(filters['to'],'Đến ngày') if filters.get('to') else '9999-12-31'
            query=filters.get('query','')
            if not isinstance(query,str) or len(query)>200:
                raise InputError('Từ khóa xuất Excel không hợp lệ.')
            needle=normalized(query)
            def locale_day(day):
                return '/'.join(reversed(day.split('-'))) if day else ''
            rows=[]
            for item in history:
                status=('Đã hủy' if item['voided'] else 'Đã ghi lịch sử' if item['source']=='excel' else 'Đã thu hồi' if item['returned']==item['quantity'] else
                        'Đã trả một phần' if item['returned'] else 'Đang sử dụng')
                if (any(selections[key] and item[key] not in selections[key] for key in ('department','holder','type'))
                    or selections['status'] and status not in selections['status'] or not start<=item['issued_on']<=end):
                    continue
                if needle and needle not in normalized(' '.join(str(item.get(key) or '') for key in
                                                         ('name','code','holder','department','note'))):
                    continue
                issue_date = ' '.join(filter(None, (locale_day(item['issued_on']), item.get('issue_time'))))
                values = (item['name'],item['code'],item['type'],item['quantity'],item['holder'],item['department'],
                          issue_date,locale_day(item.get('returned_on')),status,item['actor'],item['note'])
                rows.append((*values,item.get('sequence')) if imported else values)
            headings = ['Thiết bị / vật tư','Mã / serial','Loại','Số lượng','Người nhận','Phòng ban',
                        'Ngày cấp phát','Ngày thu hồi','Trạng thái','Người thực hiện','Ghi chú']
            if imported:
                headings.append('STT Excel')
            return excel_download(headings,rows,'danh-sach-cap-phat-vat-tu-it.xlsx')
        return jsonify(items=history)

    @app.get('/api/warehouse/suggestions')
    def warehouse_suggestions():
        query=warehouse_name(request.args.get('q','')[:160])
        with db() as conn:
            matches=[]
            rows=conn.execute("""SELECT json_extract(data,'$.name') AS name, id,
                 json_extract(data,'$.serial') AS serial, json_extract(data,'$.type') AS type
                 FROM assets WHERE archived=0 AND (
                 json_extract(data,'$.stockLot')=1 OR
                 (json_extract(data,'$.status') IN ('Sẵn sàng cấp lại','Hỏng','Đang sửa')
                    AND COALESCE(json_extract(data,'$.holder'),'')=''))
                 UNION ALL SELECT name,'','', 'Vật tư kho cũ' FROM stock_products WHERE archived=0 ORDER BY name""")
            for row in rows:
                if query in warehouse_name(' '.join(str(value or '') for value in row)):
                    matches.append(dict(row))
                    if len(matches)>=12:
                        break
        return jsonify(items=matches)

    @app.route('/api/warehouse/issues/<int:issue_id>',methods=['PUT','DELETE'])
    def warehouse_change_issue(issue_id):
        with db(True) as conn:
            issue = conn.execute('SELECT * FROM warehouse_issues WHERE id=? AND voided=0',(issue_id,)).fetchone()
            if not issue:
                abort(404)
            row,asset = get_asset(conn,issue['asset_id'])
            if row['archived']:
                raise InputError('Mặt hàng đã lưu trữ.')
            if request.method=='DELETE':
                asset['quantity'] += issue['quantity']-issue['returned']
                conn.execute('UPDATE warehouse_issues SET voided=1 WHERE id=?',(issue_id,))
            else:
                body = json_body()
                holder,department,note = (str(body.get(key) or '').strip() for key in ('holder','department','note'))
                quantity = body.get('quantity')
                day = iso_date(body.get('date'),'Ngày cấp')
                if (not holder or len(holder)>200 or len(department)>120 or len(note)>500 or type(quantity) is not int
                    or not max(1,issue['returned'])<=quantity<=99999 or day>today().isoformat()
                    or issue['returned_on'] and day>issue['returned_on']):
                    raise InputError('Kiểm tra người nhận, ngày cấp và số lượng.')
                delta = quantity-issue['quantity']
                if delta>asset['quantity']:
                    raise InputError('Số lượng trong kho không đủ.')
                asset['quantity']-=delta
                conn.execute('UPDATE warehouse_issues SET holder=?,department=?,note=?,quantity=?,issued_on=? WHERE id=?',
                             (holder,department,note,quantity,day,issue_id))
            write_asset(conn,asset)
        return jsonify(saved=True)

    def selected_ids(raw):
        ids = raw.get('ids')
        if not isinstance(ids, list) or not 1 <= len(ids) <= 250 or any(not isinstance(item, str) for item in ids):
            raise InputError('Chọn từ 1 đến 250 tài sản.')
        return list(dict.fromkeys(ids))

    @app.route('/api/settings/cleanup',methods=['GET','POST'])
    def cleanup_data():
        if request.method=='GET':
            with db() as conn:
                candidates = []
                for row in conn.execute('SELECT * FROM assets ORDER BY id'):
                    asset = json.loads(row['data'])
                    flagged = asset.get('sampleMarked') is True
                    sample = row['id'].startswith('DEMO-') or normalized(asset['name']) in ('111','pc-ketoan-03','dell poweredge r550')
                    if flagged or sample or request.args.get('all')=='1':
                        candidates.append(dict(id=row['id'],name=asset['name'],reason='Đã đánh dấu' if flagged else
                            'Nghi là dữ liệu mẫu' if sample else 'Được chọn thủ công',archived=bool(row['archived'])))
            return jsonify(items=candidates)
        body = json_body()
        ids = selected_ids(body)
        if body.get('confirm')!='XOA':
            raise InputError('Nhập XOA để xác nhận xóa vĩnh viễn.')
        return jsonify(purge_assets(ids, reset_counter=body.get('resetCounter') is True))

    def purge_assets(ids, reset_counter=False, samples_only=False):
        with database_gate:
            backup = snapshot_database('don_du_lieu')
            with db(True, local_actor='Dọn mẫu tại máy chủ') as conn:
                counts = {}
                def run(table,sql,args):
                    count=conn.execute(sql,args).rowcount
                    counts[table] = counts.get(table,0)+count
                for asset_id in ids:
                    row = conn.execute('SELECT data FROM assets WHERE id=?', (asset_id,)).fetchone()
                    if row is None and not samples_only:
                        abort(404)
                    asset = json.loads(row['data']) if row is not None else {}
                    if samples_only and not (asset_id in ('DEMO-01','DEMO-02','DEMO-03')
                                             or asset.get('sampleMarked') is True or asset.get('name') == '111'):
                        raise InputError(f'{asset_id} không có dấu hiệu là hồ sơ mẫu đã biết.')
                    for table in ('deadline_renewals','deadline_documents'):
                        run(table,f'DELETE FROM {table} WHERE deadline_id IN (SELECT id FROM deadline_records WHERE asset_id=?)',(asset_id,))
                    for table in ('handovers','warehouse_issues','asset_documents','asset_incidents','deadline_records','label_history'):
                        run(table,f'DELETE FROM {table} WHERE asset_id=?',(asset_id,))
                    run('stocktake_scans','DELETE FROM stocktake_scans WHERE code=?',(asset_id,))
                    run('agent_nodes','UPDATE agent_nodes SET asset_id=NULL WHERE asset_id=?',(asset_id,))
                    legacy_id = asset.get('warehouseLegacyId')
                    if legacy_id:
                        run('stock_issues','DELETE FROM stock_issues WHERE product_id=?',(legacy_id,))
                        run('stock_products','DELETE FROM stock_products WHERE id=? AND archived=1',(legacy_id,))
                    run('assets','DELETE FROM assets WHERE id=?',(asset_id,))
                    audit_change = 'DELETE FROM audit_log' if samples_only else 'UPDATE audit_log SET old_data=NULL,new_data=NULL'
                    run('audit_log',f"""{audit_change} WHERE
                        (object_type='assets' AND object_id=?) OR
                        (object_type IN ('handovers','warehouse_issues','asset_documents','asset_incidents','deadline_records','label_history')
                         AND (json_extract(old_data,'$.asset_id')=? OR json_extract(new_data,'$.asset_id')=?))""",
                        (asset_id,asset_id,asset_id))
                remove = set(ids)
                for row in conn.execute('SELECT id,expected FROM stocktakes').fetchall():
                    items=json.loads(row['expected'])
                    keep=[item for item in items if item not in remove]
                    if len(keep)!=len(items):
                        conn.execute('UPDATE stocktakes SET expected=? WHERE id=?',(json.dumps(keep),row['id']))
                for row in conn.execute('SELECT id,files FROM import_runs').fetchall():
                    items=json.loads(row['files'])
                    keep=[item for item in items if item[0] not in remove]
                    if len(keep)!=len(items):
                        conn.execute('UPDATE import_runs SET files=? WHERE id=?',(json.dumps(keep,ensure_ascii=False),row['id']))
                if reset_counter:
                    run('settings',"DELETE FROM settings WHERE key LIKE 'asset-sequence:%'",())
                    conn.execute("INSERT INTO audit_log(actor,object_type,object_id,action) VALUES (?,'settings','asset-sequence','delete')",(g.username,))
                if conn.execute('PRAGMA foreign_key_check').fetchone():
                    raise InputError('Phát hiện liên kết dữ liệu chưa hợp lệ. Thao tác đã được hoàn tác.')
                if samples_only:
                    conn.execute("""INSERT INTO audit_log(actor,object_type,object_id,action,new_data)
                                    VALUES (audit_actor(),'settings','sample-assets','delete',?)""",
                                 (json.dumps(counts),))
        return dict(counts=counts,backup=backup)

    app.config['PURGE_SAMPLE_ASSETS'] = lambda ids: purge_assets(ids, samples_only=True)

    @app.put('/api/settings/cleanup/mark')
    def mark_sample():
        body=json_body()
        asset_id=str(body.get('id') or '')
        if type(body.get('marked')) is not bool:
            raise InputError('Chọn đánh dấu hoặc bỏ đánh dấu hồ sơ.')
        with db(True) as conn:
            _,asset=get_asset(conn,asset_id)
            if body['marked']:
                asset['sampleMarked']=True
            else:
                asset.pop('sampleMarked',None)
            write_asset(conn,asset)
        return jsonify(saved=True)

    option_fields = {'department':'$.department','brand':'$.brand','os':'$.specs.os','unit':'$.unit',
                     'location':'$.location','statusLabel':'$.statusLabel'}
    option_lengths = {'brand':200,'os':500,'location':200}

    def option_usage(conn, key, value, replacement=None):
        path=option_fields[key]
        statements=[('assets','json_extract(data,?)=?',(path,value))]
        if key=='department':
            statements.extend((table,'department=?',(value,)) for table in
                ('employees','handovers','stock_products','stock_issues','warehouse_issues'))
        total=0
        for table,where,args in statements:
            total+=conn.execute(f'SELECT COUNT(*) FROM {table} WHERE {where}',args).fetchone()[0]
            if replacement:
                setter,params = ('data=json_set(data,?,?)',(path,replacement)) if table=='assets' else ('department=?',(replacement,))
                conn.execute(f'UPDATE {table} SET {setter} WHERE {where}',(*params,*args))
        return total

    @app.route('/api/options',methods=['GET','POST','PUT','DELETE'])
    def options_catalog():
        if request.method=='GET':
            with db() as conn:
                items={}
                for key,path in option_fields.items():
                    current = {row[0] for row in conn.execute('SELECT value FROM option_values WHERE category=?',(key,))}
                    current.update(row[0] for row in conn.execute('SELECT DISTINCT json_extract(data,?) FROM assets',(path,)) if row[0])
                    if key=='department':
                        current.update(row[0] for row in conn.execute('SELECT DISTINCT department FROM employees') if row[0])
                    items[key]=[dict(value=value,used=option_usage(conn,key,value) if g.role=='admin' else None)
                                for value in sorted(current,key=normalized)]
                return jsonify(items=items,statuses=list(STATUSES))
        if g.role!='admin':
            abort(403)
        body=json_body()
        key,value,new=(str(body.get(field) or '').strip() for field in ('category','value','replacement'))
        maximum=option_lengths.get(key,120)
        if key not in option_fields or not 1<=len(value)<=maximum or len(new)>maximum or new==value:
            raise InputError('Kiểm tra danh mục và giá trị.')
        with db(True) as conn:
            if request.method=='POST':
                conn.execute('INSERT OR IGNORE INTO option_values VALUES (?,?)',(key,value))
            else:
                used=option_usage(conn,key,value)
                if used and not new:
                    raise InputError(f'Có {used} bản ghi đang dùng. Chọn giá trị để gộp.')
                if request.method=='PUT' and not new:
                    raise InputError('Nhập tên mới.')
                if new:
                    conn.execute('INSERT OR IGNORE INTO option_values VALUES (?,?)',(key,new))
                    option_usage(conn,key,value,new)
                conn.execute('DELETE FROM option_values WHERE category=? AND value=?',(key,value))
            conn.execute('INSERT INTO audit_log(actor,object_type,object_id,action) VALUES (?,?,?,?)',
                         (g.username,'option_values',key+':'+value,{'POST':'insert','PUT':'update','DELETE':'delete'}[request.method]))
        return jsonify(saved=True)

    @app.post('/api/assets/bulk')
    def bulk_assets():
        body = json_body()
        ids = selected_ids(body)
        action = body.get('action')
        if action not in ('status', 'location', 'assign', 'archive'):
            raise InputError('Thao tác hàng loạt không hợp lệ.')
        with db(True) as conn:
            for asset_id in ids:
                row, asset = get_asset(conn, asset_id)
                if row['archived'] or asset.get('stockLot'):
                    raise InputError(f'{asset_id} đã lưu trữ.')
                open_row = conn.execute('SELECT 1 FROM handovers WHERE asset_id=? AND incoming IS NULL AND voided=0', (asset_id,)).fetchone()
                if action == 'location':
                    asset.pop('locationId', None)
                    asset['location'] = ''
                    attach_location(conn, asset, body)
                elif action == 'archive':
                    if open_row:
                        raise InputError(f'Hãy thu hồi {asset_id} trước khi lưu trữ.')
                    conn.execute('UPDATE assets SET archived=1 WHERE id=?', (asset_id,))
                    continue
                elif action == 'status':
                    status = body.get('status')
                    if status not in STATUSES or (open_row and status != STATUSES[1]):
                        raise InputError(f'Trạng thái không phù hợp với {asset_id}.')
                    asset['status'] = status
                else:
                    day = iso_date(body.get('date'), 'Ngày giao')
                    condition = body.get('condition')
                    holder, accessories, note = (str(body.get(key, '')).strip() for key in ('holder', 'accessories', 'note'))
                    previous = conn.execute('SELECT incoming FROM handovers WHERE asset_id=? AND voided=0 ORDER BY id DESC LIMIT 1', (asset_id,)).fetchone()
                    if open_row or asset['type'] in DEADLINES or asset['status'] in STATUSES[2:] or not holder or (
                        len(holder) > 200 or len(accessories) > 500 or len(note) > 2000 or day > today().isoformat()
                        or condition not in ('Hoạt động tốt', 'Đã qua sử dụng')
                        or (previous and previous['incoming'] and day < json.loads(previous['incoming'])[0])
                    ):
                        raise InputError(f'Không thể cấp phát {asset_id}. Kiểm tra người giữ, ngày và tình trạng.')
                    handover(conn, asset_id, holder, day, condition, accessories, note)
                    asset.update(holder=holder, assignedDate=day, status=STATUSES[1])
                write_asset(conn, asset)
        return jsonify(updated=len(ids))

    @app.get('/api/audit')
    def read_audit():
        page = request.args.get('page', 1, type=int)
        code = request.args.get('code', '').strip()[:64]
        action = request.args.get('action', '').strip()[:20]
        actor = request.args.get('actor','').strip()[:100]
        start = request.args.get('from','')
        end = request.args.get('to','')
        start = iso_date(start,'Từ ngày') if start else ''
        end = iso_date(end,'Đến ngày') if end else ''
        where = """WHERE (?='' OR instr(lower(object_id), lower(?)) > 0) AND (?='' OR action=?)
                   AND (?='' OR actor=?) AND (?='' OR date(created_at,'+7 hours')>=?)
                   AND (?='' OR date(created_at,'+7 hours')<=?)"""
        args = (code, code, action, action, actor, actor, start, start, end, end)
        with db() as conn:
            if request.args.get('format')=='xlsx':
                records=conn.execute(f'SELECT * FROM audit_log {where} ORDER BY id DESC LIMIT 10000',args).fetchall()
                return excel_download(['UTC','Người dùng','Đối tượng','Mã','Thao tác','Trước','Sau'],
                    ([row[key] for key in ('created_at','actor','object_type','object_id','action','old_data','new_data')] for row in records),
                    'nhat-ky-it.xlsx')
            rows = conn.execute(f'SELECT * FROM audit_log {where} ORDER BY id DESC LIMIT 51 OFFSET ?',
                                (*args, max(0, min(page - 1, 10000)) * 50)).fetchall()
        return jsonify(items=[dict(row) for row in rows[:50]], more=len(rows) > 50)

    def excel_download(headings, rows, filename):
        book = openpyxl.Workbook()
        sheet = book.active
        sheet.freeze_panes = 'A2'
        sheet.append(headings)
        for cell in sheet[1]:
            cell.font = openpyxl.styles.Font(bold=True, color='FFFFFF')
            cell.fill = openpyxl.styles.PatternFill('solid', fgColor='0B7A4E')
        for row in rows:
            sheet.append(row)
            for cell in sheet[sheet.max_row]:
                if cell.data_type == 'f':
                    cell.data_type = 's'
        sheet.auto_filter.ref = sheet.dimensions
        for column in sheet.columns:
            sheet.column_dimensions[column[0].column_letter].width = min(48, max(15, max(len(str(cell.value or '')) for cell in column) + 2))
        output = io.BytesIO()
        book.save(output)
        output.seek(0)
        return send_file(output, download_name=filename, as_attachment=True)

    def stocktake_result(conn, row):
        record = {**dict(row), 'expected': json.loads(row['expected']), 'scope': json.loads(row['scope'])}
        scans = [item['code'] for item in conn.execute('SELECT code FROM stocktake_scans WHERE stocktake_id=? ORDER BY id', (row['id'],))]
        scanned = set(scans)
        expected = record['expected']
        return {**record, 'matched': [code for code in expected if code in scanned],
                'missing': [code for code in expected if code not in scanned], 'extra': [code for code in scans if code not in expected]}

    @app.route('/api/stocktakes', methods=['GET', 'POST'])
    @app.route('/api/stocktakes/<int:round_id>', methods=['GET', 'PUT'])
    def stocktake(round_id=None):
        if request.method == 'GET':
            with db() as conn:
                if round_id is not None:
                    row = conn.execute('SELECT * FROM stocktakes WHERE id=?', (round_id,)).fetchone()
                    if not row:
                        abort(404)
                    return jsonify(stocktake_result(conn, row))
                page = max(1, min(10000, request.args.get('page', 1, type=int)))
                rows = conn.execute("""SELECT id,name,day,closed,json_array_length(expected) AS total,
                    (SELECT count(*) FROM stocktake_scans WHERE stocktake_id=stocktakes.id) AS scanned
                    FROM stocktakes ORDER BY id DESC LIMIT 51 OFFSET ?""", ((page-1)*50,)).fetchall()
                return jsonify(items=[dict(row) for row in rows[:50]], more=len(rows)>50)
        payload = json_body()
        with db(True) as conn:
            if round_id is not None:
                row = conn.execute('SELECT * FROM stocktakes WHERE id=?', (round_id,)).fetchone()
                if not row:
                    abort(404)
                if row['closed']:
                    abort(409)
                if payload.get('close') is True:
                    conn.execute('UPDATE stocktakes SET closed=1 WHERE id=?', (round_id,))
                else:
                    value = str(payload.get('code', '')).strip().upper()
                    if not 1 <= len(value) <= 64 or any(ord(char) < 32 for char in value):
                        raise InputError('Nhập mã thiết bị hợp lệ.')
                    matches = conn.execute("""SELECT id FROM assets WHERE id=? OR
                        upper(json_extract(data,'$.legacyCode'))=? ORDER BY id=? DESC LIMIT 2""", (value, value, value)).fetchall()
                    if matches and (len(matches) == 1 or matches[0][0] == value):
                        value = matches[0][0]
                    elif matches:
                        raise InputError('Mã cũ trùng nhiều hồ sơ. Hãy dùng mã chính.')
                    conn.execute('INSERT OR IGNORE INTO stocktake_scans(stocktake_id,code) VALUES (?,?)', (round_id,value))
                return jsonify(stocktake_result(conn, conn.execute('SELECT * FROM stocktakes WHERE id=?', (round_id,)).fetchone()))
            name = str(payload.get('name','')).strip()
            if not 1 <= len(name) <= 120:
                raise InputError('Nhập tên đợt kiểm kê.')
            day = iso_date(payload.get('day'), 'Ngày kiểm kê')
            node_id, kind = payload.get('locationId'), payload.get('type')
            nodes = read_locations(conn)
            if node_id is not None and (not isinstance(node_id, int) or node_id not in nodes):
                raise InputError('Phạm vi vị trí không hợp lệ.')
            if kind and not any(item['name'] == kind for item in asset_types(conn)):
                raise InputError('Phạm vi loại không hợp lệ.')
            expected = []
            for row in conn.execute('SELECT id,data FROM assets WHERE archived=0 ORDER BY id'):
                item = json.loads(row['data'])
                node = nodes.get(item.get('locationId'))
                if not item.get('stockLot') and item['type'] not in DEADLINES and (not kind or kind == item['type']) and (
                    node_id is None or (node and (node_id == node['id'] or node_id in node['ancestors']))
                ):
                    expected.append(row['id'])
            scope = json.dumps({'locationId': node_id, 'type': kind})
            result = conn.execute('INSERT INTO stocktakes(name,day,scope,expected) VALUES (?,?,?,?)',
                                  (name, day, scope, json.dumps(expected))).lastrowid
        return jsonify(id=result), 201

    @app.get('/api/stocktakes/<int:round_id>/excel')
    def stocktake_excel(round_id):
        with db() as conn:
            row = conn.execute('SELECT * FROM stocktakes WHERE id=?', (round_id,)).fetchone()
            if not row:
                abort(404)
            result = stocktake_result(conn, row)
        return excel_download(['Nhóm', 'Mã tài sản'], [
            (label, code) for key, label in (('matched','Khớp'),('missing','Thiếu'),('extra','Ngoài phạm vi'))
            for code in result[key]
        ], 'kiem-ke.xlsx')

    @app.get('/api/mobile-qr')
    def mobile_qr():
        output = io.BytesIO()
        segno.make_qr(public_url or request.host_url).save(output, kind='svg', scale=5)
        output.seek(0)
        return send_file(output, mimetype='image/svg+xml')

    @app.route('/api/suppliers', methods=['GET','POST'])
    @app.route('/api/suppliers/<int:supplier_id>', methods=['PUT','DELETE'])
    def suppliers(supplier_id=None):
        with db(request.method != 'GET') as conn:
            if request.method=='GET':
                return jsonify(items=[dict(row) for row in conn.execute('SELECT * FROM suppliers ORDER BY name,id')])
            previous=conn.execute('SELECT * FROM suppliers WHERE id=?',(supplier_id,)).fetchone() if supplier_id else None
            if supplier_id and not previous:
                abort(404)
            if request.method=='DELETE':
                if (conn.execute("SELECT 1 FROM assets WHERE json_extract(data,'$.supplier')=?",(previous['name'],)).fetchone()
                    or conn.execute('SELECT 1 FROM deadline_records WHERE supplier=? AND deleted=0',(previous['name'],)).fetchone()):
                    raise InputError('Nhà cung cấp còn được dùng trong tài sản hoặc mốc hạn.')
                conn.execute('DELETE FROM suppliers WHERE id=?',(supplier_id,))
            else:
                body=json_body()
                name,contact,phone,email=(str(body.get(key,'')).strip() for key in ('name','contact','phone','email'))
                if not 1<=len(name)<=200 or any(len(value)>200 for value in (contact,phone,email)) or (email and not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+',email)):
                    raise InputError('Kiểm tra tên và thông tin liên hệ của nhà cung cấp.')
                try:
                    if previous:
                        conn.execute('UPDATE suppliers SET name=?,contact=?,phone=?,email=? WHERE id=?',(name,contact,phone,email,supplier_id))
                        if previous['name']!=name:
                            conn.execute("UPDATE assets SET data=json_set(data,'$.supplier',?) WHERE json_extract(data,'$.supplier')=?",(name,previous['name']))
                            conn.execute('UPDATE deadline_records SET supplier=? WHERE supplier=?',(name,previous['name']))
                    else:
                        supplier_id=conn.execute('INSERT INTO suppliers(name,contact,phone,email) VALUES (?,?,?,?)',(name,contact,phone,email)).lastrowid
                except sqlite3.IntegrityError as exc:
                    raise InputError('Nhà cung cấp này đã tồn tại.') from exc
        return jsonify(id=supplier_id)

    @app.route('/api/employees',methods=['GET','POST'])
    @app.route('/api/employees/<int:employee_id>',methods=['PUT','DELETE'])
    def employees(employee_id=None):
        with db(request.method!='GET') as conn:
            if request.method=='GET':
                return jsonify(items=[dict(row) for row in conn.execute('SELECT * FROM employees ORDER BY name,id')])
            if employee_id is not None and not conn.execute('SELECT 1 FROM employees WHERE id=?',(employee_id,)).fetchone():
                abort(404)
            if request.method=='DELETE':
                conn.execute('UPDATE employees SET active=0 WHERE id=?',(employee_id,))
            else:
                body=json_body()
                name,department=(str(body.get(key,'')).strip() for key in ('name','department'))
                if not 1<=len(name)<=200 or len(department)>120:
                    raise InputError('Kiểm tra tên nhân viên và phòng ban.')
                active=int(body.get('active',True) is True)
                try:
                    if employee_id is None:
                        employee_id=conn.execute('INSERT INTO employees(name,department,active) VALUES (?,?,?)',
                                                 (name,department,active)).lastrowid
                    else:
                        conn.execute('UPDATE employees SET name=?,department=?,active=? WHERE id=?',(name,department,active,employee_id))
                except sqlite3.IntegrityError as exc:
                    raise InputError('Tên nhân viên đã có trong danh mục.') from exc
        return jsonify(id=employee_id)

    def current_settings(conn):
        row=conn.execute("SELECT value FROM public_settings WHERE id='organization'").fetchone()
        return {'company':'IT Support Demo','codeFormat':asset_code_format,'reminderDays':[30,15,7],
                'dailyBackup':True, **(json.loads(row[0]) if row else {})}

    @app.put('/api/settings/menu')
    def save_menu():
        items=json_body().get('items')
        if not isinstance(items,list) or len(items)>50:
            raise InputError('Danh sách menu không hợp lệ.')
        clean=[]
        seen=set()
        for item in items:
            if not isinstance(item,dict):
                raise InputError('Mục menu không hợp lệ.')
            route,label=item.get('route'),item.get('label')
            if not isinstance(route,str) or not re.fullmatch(r'#[a-z0-9-]+',route) or route in seen or not isinstance(label,str) or not 1<=len(label.strip())<=80:
                raise InputError('Kiểm tra tên, đường dẫn và mục bị trùng.')
            clean.append({'route':route,'label':label.strip()})
            seen.add(route)
        with db(True) as conn:
            conn.execute("INSERT OR REPLACE INTO public_settings(id,value) VALUES ('menu',?)",(json.dumps(clean,ensure_ascii=False),))
        return jsonify(items=clean)

    @app.route('/api/settings/sections',methods=['GET','PUT'])
    def page_sections():
        with db(request.method=='PUT') as conn:
            if request.method=='GET':
                row=conn.execute("SELECT value FROM public_settings WHERE id='page-sections'").fetchone()
                return jsonify(items=json.loads(row[0]) if row else [])
            items=json_body().get('items')
            if not isinstance(items,list) or len(items)>80:
                raise InputError('Danh sách khối không hợp lệ.')
            for item in items:
                if not isinstance(item,dict) or not re.fullmatch(r'#[a-z0-9-]+',str(item.get('page',''))) or not all(
                    isinstance(item.get(key),str) and len(item[key])<=limit for key,limit in [('title',100),('text',1500)]
                ) or not item['title'].strip():
                    raise InputError('Kiểm tra trang, tiêu đề và nội dung.')
            conn.execute("INSERT OR REPLACE INTO public_settings(id,value) VALUES ('page-sections',?)",(json.dumps(items,ensure_ascii=False),))
        return jsonify(items=items)

    def vault_cipher():
        path=data_dir/'vault.key'
        with database_gate:
            if not path.exists():
                with path.open('xb') as output:
                    output.write(Fernet.generate_key())
            return Fernet(path.read_bytes())

    @app.route('/api/settings/vault',methods=['GET','POST'])
    @app.route('/api/settings/vault/<int:item_id>',methods=['GET','PUT','DELETE'])
    def credential_vault(item_id=None):
        with db(request.method!='GET') as conn:
            old=conn.execute('SELECT * FROM credential_vault WHERE id=?',(item_id,)).fetchone() if item_id else None
            if item_id and not old:
                abort(404)
            if request.method=='GET':
                if old:
                    try:
                        return jsonify(password=vault_cipher().decrypt(old['encrypted']).decode())
                    except InvalidToken as exc:
                        raise InputError('Không giải mã được. Kiểm tra khóa vault.key của bản sao.') from exc
                return jsonify(items=[dict(row) for row in conn.execute('SELECT id,title,category,account FROM credential_vault ORDER BY title')])
            if request.method=='DELETE':
                conn.execute('DELETE FROM credential_vault WHERE id=?',(item_id,))
            else:
                body=json_body()
                title,category,account=(str(body.get(k,'')).strip() for k in ('title','category','account'))
                password=body.get('password','')
                if not 1<=len(title)<=150 or not 1<=len(category)<=80 or len(account)>200 or not isinstance(password,str) or len(password)>1000 or (not old and not password):
                    raise InputError('Cần nhập tên, nhóm và mật khẩu hợp lệ.')
                encrypted=vault_cipher().encrypt(password.encode()) if password else old['encrypted']
                if old:
                    conn.execute('UPDATE credential_vault SET title=?,category=?,account=?,encrypted=? WHERE id=?',(title,category,account,encrypted,item_id))
                else:
                    item_id=conn.execute('INSERT INTO credential_vault(title,category,account,encrypted) VALUES (?,?,?,?)',(title,category,account,encrypted)).lastrowid
            conn.execute("INSERT INTO audit_log(actor,object_type,object_id,action) VALUES (?,'vault',?,?)",(g.username,item_id,{'POST':'insert','PUT':'update','DELETE':'delete'}[request.method]))
        return jsonify(id=item_id)

    def telegram_config(conn):
        row=conn.execute("SELECT value FROM settings WHERE key='telegram'").fetchone()
        return json.loads(row[0]) if row else {'enabled':False,'token':'','chat':''}

    def send_telegram(config, text):
        payload=json.dumps({'chat_id':config['chat'],'text':text},ensure_ascii=False).encode('utf-8')
        message=Request('https://api.telegram.org/bot'+config['token']+'/sendMessage',data=payload,
                        headers={'Content-Type':'application/json'},method='POST')
        try:
            with urlopen(message,timeout=15) as response:
                if not json.load(response).get('ok'):
                    raise InputError('Telegram không xác nhận nhận tin.')
        except (URLError, TimeoutError, ValueError, OSError) as exc:
            raise InputError('Không gửi được Telegram. Kiểm tra cấu hình và kết nối.') from exc

    def send_deadlines(force=False):
        day=today()
        with db() as conn:
            config=telegram_config(conn)
            if not config['token'] or not config['chat'] or (not force and not config['enabled']):
                if force:
                    raise InputError('Cần cấu hình bot và chat Telegram trước.')
                return False
            if not force and conn.execute("SELECT 1 FROM settings WHERE key='telegram-last' AND value=?",(day.isoformat(),)).fetchone():
                return False
            windows=set(current_settings(conn)['reminderDays'])
            targets=[]
            for row in conn.execute('SELECT id,data FROM assets WHERE archived=0'):
                asset=present(json.loads(row['data']))
                if asset['expiry']:
                    targets.append((asset['id'],date.fromisoformat(asset['expiry'])))
            for row in conn.execute('SELECT id,asset_id,expires FROM deadline_records WHERE deleted=0 AND handled=0'):
                targets.append((row['asset_id'] or f"HAN-{row['id']}",date.fromisoformat(row['expires'])))
        lines=[]
        for code, expiry in targets:
            days=(expiry-day).days
            if days<=0 or days in windows:
                lines.append(f'{code}: ' + (f'quá hạn {-days} ngày' if days<0 else f'còn {days} ngày'))
        if not lines:
            if force:
                send_telegram(config,'IT Support Demo: không có mốc đến hạn cần nhắc hôm nay.')
            return False
        summary='\n'.join(lines[:45])
        if len(lines)>45:
            summary+=f'\nCòn {len(lines)-45} mốc. Xem danh mục trên IT Support Demo.'
        send_telegram(config,'IT Support Demo · Nhắc hạn\n'+summary)
        with db(True) as conn:
            conn.execute("INSERT OR REPLACE INTO settings VALUES ('telegram-last',?)",(day.isoformat(),))
            conn.execute("INSERT INTO audit_log(actor,object_type,object_id,action,new_data) VALUES (?,?,?,'send',?)",
                         (getattr(g,'username',None) if has_request_context() else 'system','settings','telegram',json.dumps({'count':len(lines)})))
        return True

    @app.route('/api/settings/telegram',methods=['GET','PUT'])
    def telegram_settings():
        with db(request.method=='PUT') as conn:
            config=telegram_config(conn)
            if request.method=='PUT':
                payload=json_body()
                token=str(payload.get('token','')).strip() or config['token']
                chat=str(payload.get('chat','')).strip()
                enabled=payload.get('enabled') is True
                if (token and not re.fullmatch(r'[0-9]{5,20}:[A-Za-z0-9_-]{20,100}',token)) or (
                    chat and not re.fullmatch(r'(?:-?[0-9]{3,22}|@[A-Za-z0-9_]{3,40})',chat)
                ) or (enabled and (not token or not chat)):
                    raise InputError('Kiểm tra bot token, chat ID và trạng thái bật gửi.')
                config={'enabled':enabled,'token':token,'chat':chat}
                conn.execute("INSERT OR REPLACE INTO settings VALUES ('telegram',?)",(json.dumps(config),))
                conn.execute("INSERT INTO audit_log(actor,object_type,object_id,action,new_data) VALUES (?,?,?,'update',?)",
                             (g.username,'settings','telegram',json.dumps({'enabled':enabled,'configured':bool(token and chat)})))
            return jsonify(enabled=config['enabled'],chat=config['chat'],configured=bool(config['token'] and config['chat']))

    @app.post('/api/settings/telegram/test')
    def telegram_test():
        with db() as conn:
            config=telegram_config(conn)
        if not config['token'] or not config['chat']:
            raise InputError('Cần lưu bot và chat Telegram trước.')
        send_telegram(config,'IT Support Demo: tin nhắn kiểm tra cấu hình.')
        return jsonify(sent=True)

    @app.post('/api/settings/telegram/remind')
    def telegram_remind():
        return jsonify(sent=send_deadlines(force=True))

    @app.route('/api/agents', methods=['GET','POST'])
    @app.put('/api/agents/<int:node_id>')
    def agents(node_id=None):
        if request.method == 'GET':
            with db() as conn:
                rows=conn.execute('SELECT id,name,state,asset_id,last_seen,telemetry FROM agent_nodes ORDER BY id DESC LIMIT 50').fetchall()
                assets=[dict(row) for row in conn.execute("SELECT id,json_extract(data,'$.name') AS name,json_extract(data,'$.serial') AS serial,json_extract(data,'$.mac') AS mac FROM assets WHERE archived=0")]
            now=datetime.now(timezone.utc)
            answer=[]
            for row in rows:
                telemetry=json.loads(row['telemetry']) if row['telemetry'] else {}
                serial=normalized(telemetry.get('serial'))
                mac=re.sub(r'[^0-9a-f]','',str(telemetry.get('mac','')).lower())
                candidates=[item['id'] for item in assets if serial and normalized(item['serial'])==serial]
                if not candidates:
                    candidates=[item['id'] for item in assets if mac and re.sub(r'[^0-9a-f]','',str(item['mac'] or '').lower())==mac]
                active=bool(row['last_seen'] and now-datetime.fromisoformat(row['last_seen']) < timedelta(hours=1))
                answer.append({**dict(row),'telemetry':telemetry,'active':active,'suggested':candidates[0] if len(candidates)==1 else None})
            return jsonify(items=answer)
        body=json_body()
        with db(True) as conn:
            if node_id is None:
                name=str(body.get('name','')).strip()
                if not 1<=len(name)<=100:
                    raise InputError('Nhập tên máy hoặc tên nhóm cấp token.')
                token=secrets.token_urlsafe(32)
                node_id=conn.execute('INSERT INTO agent_nodes(name,token_hash) VALUES (?,?)',
                    (name,hashlib.sha256(token.encode()).hexdigest())).lastrowid
                return jsonify(id=node_id,token=token),201
            row=conn.execute('SELECT * FROM agent_nodes WHERE id=?',(node_id,)).fetchone()
            if not row:
                abort(404)
            action=body.get('action')
            if action=='revoke':
                conn.execute("UPDATE agent_nodes SET state='revoked' WHERE id=?",(node_id,))
            elif action=='link' and row['state']!='revoked':
                asset_id=body.get('assetId')
                asset,fields=get_asset(conn,asset_id)
                if asset['archived'] or fields['type'] in DEADLINES:
                    raise InputError('Chọn hồ sơ thiết bị đang quản lý.')
                if conn.execute("SELECT 1 FROM agent_nodes WHERE asset_id=? AND state='linked' AND id<>?",(asset_id,node_id)).fetchone():
                    raise InputError('Thiết bị đã gắn với một agent khác.')
                conn.execute("UPDATE agent_nodes SET state='linked',asset_id=? WHERE id=?",(asset_id,node_id))
            else:
                raise InputError('Thao tác agent không hợp lệ.')
        return jsonify(id=node_id)

    @app.post('/api/agent/report')
    def receive_agent():
        abort(404)

    def receive_agent_record():
        authorization=request.headers.get('Authorization','')
        if not re.fullmatch(r'Bearer [A-Za-z0-9_-]{43}',authorization):
            abort(401)
        hashed=hashlib.sha256(authorization[7:].encode()).hexdigest()
        with db(True) as conn:
            row=conn.execute("SELECT * FROM agent_nodes WHERE token_hash=? AND state<>'revoked'",(hashed,)).fetchone()
            if not row:
                abort(401)
            if row['last_seen'] and datetime.now(timezone.utc)-datetime.fromisoformat(row['last_seen'])<timedelta(seconds=45):
                abort(429)
            body=json_body()
            report={}
            for field in ('hostname','serial','mac','os','cpu','storage','lastBoot'):
                value=body.get(field,'')
                if isinstance(value,str) and 0<len(value)<=240:
                    report[field]=value
            for field in ('ram','diskFreePercent'):
                value=body.get(field)
                if isinstance(value,(int,float)) and not isinstance(value,bool) and 0<=value<=(100 if field=='diskFreePercent' else 100000):
                    report[field]=value
            raw_ips=body.get('ips',[])
            if not isinstance(raw_ips,list) or len(raw_ips)>20:
                raise InputError('Danh sách IP của agent không hợp lệ.')
            try:
                report['ips']=list(dict.fromkeys(str(ipaddress.ip_address(value)) for value in raw_ips))
            except ValueError as exc:
                raise InputError('Agent gửi IP không hợp lệ.') from exc
            software=body.get('software',[])
            if not isinstance(software,list) or len(software)>400 or any(not isinstance(value,str) or len(value)>200 for value in software):
                raise InputError('Danh sách phần mềm không hợp lệ.')
            report['software']=software
            if not report.get('hostname'):
                raise InputError('Agent cần gửi hostname.')
            g.username='agent:' + str(row['id'])
            conn.execute('UPDATE agent_nodes SET last_seen=?,telemetry=? WHERE id=?',
                         (datetime.now(timezone.utc).isoformat(),json.dumps(report,ensure_ascii=False),row['id']))
            if row['state']=='linked':
                asset, fields=get_asset(conn,row['asset_id'])
                if not asset['archived']:
                    specs=fields.setdefault('specs',{})
                    for key in ('hostname','os','cpu','storage','ram'):
                        if key in report:
                            specs[key]=report[key]
                    fields['diskWarning']=report.get('diskFreePercent',100)<10
                    if report['ips'] and len('\n'.join(report['ips']))<=200:
                        fields['ip']='\n'.join(report['ips'])
                    write_asset(conn,fields)
        return jsonify(state=row['state'])

    @app.route('/api/settings', methods=['GET','PUT'])
    def organization_settings():
        if request.method=='GET':
            with db() as conn:
                return jsonify(current_settings(conn))
        body=json_body()
        company=str(body.get('company','')).strip()
        pattern=body.get('codeFormat', '')
        days=body.get('reminderDays', [])
        if not 1<=len(company)<=100 or not isinstance(pattern,str) or not isinstance(days,list) or not 1<=len(days)<=10 or any(
            not isinstance(day,int) or isinstance(day,bool) or not 1<=day<=365 for day in days
        ):
            raise InputError('Kiểm tra tên công ty và các mốc nhắc hạn.')
        try:
            validate_code_format(pattern)
        except ValueError as exc:
            raise InputError(str(exc)) from exc
        values={'company':company,'codeFormat':pattern,'reminderDays':sorted(set(days),reverse=True),
                'dailyBackup':body.get('dailyBackup',True) is True}
        with db(True) as conn:
            conn.execute("INSERT INTO public_settings(id,value) VALUES ('organization',?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
                         (json.dumps(values,ensure_ascii=False),))
        return jsonify(values)

    @app.get('/api/settings/backup')
    def download_backup():
        with tempfile.TemporaryDirectory(dir=data_dir) as folder:
            destination=Path(folder)/'backup.sqlite3'
            target=sqlite3.connect(destination)
            try:
                with db() as source:
                    source.backup(target)
            finally:
                target.close()
            content=io.BytesIO(destination.read_bytes())
        return send_file(content,download_name=f'web-it-support-{today()}.sqlite3',as_attachment=True)

    @app.post('/api/settings/restore')
    def restore_backup():
        if g.username != 'admin' or request.form.get('confirm') != 'KHOI PHUC':
            raise InputError('Tài khoản admin cần nhập KHOI PHUC để xác nhận.')
        uploaded=request.files.get('file')
        if not uploaded or uploaded.read(16)!=b'SQLite format 3\0':
            raise InputError('Chọn bản sao SQLite do hệ thống tạo.')
        uploaded.seek(0)
        with tempfile.TemporaryDirectory(dir=data_dir) as folder:
            candidate=Path(folder)/'candidate.sqlite3'
            with candidate.open('wb') as output:
                for chunk in uploaded.chunks():
                    output.write(chunk)
            incoming=sqlite3.connect(candidate.as_uri()+'?mode=ro&immutable=1',uri=True)
            try:
                incoming.execute('PRAGMA trusted_schema=OFF')
                with database_gate, db() as current:
                    schema=lambda connection: {tuple(row) for row in connection.execute(
                        "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")}
                    if schema(incoming)!=schema(current):
                        raise InputError('Bản sao cần được tạo bởi phiên bản web hiện tại.')
                    if incoming.execute('PRAGMA quick_check').fetchone()[0]!='ok' or incoming.execute('PRAGMA foreign_key_check').fetchone():
                        raise InputError('Bản sao SQLite bị lỗi hoặc thiếu dữ liệu liên kết.')
                    credentials=current.execute("SELECT value FROM settings WHERE key='password'").fetchone()
                    if not credentials:
                        raise InputError('Cần thiết lập mật khẩu admin trước khi khôi phục.')
                    staging=current.execute('SELECT count(*) FROM assets').fetchone()[0]
                    safety=data_dir/'before-restore'
                    safety.mkdir(exist_ok=True)
                    saved=safety/f"web-it-support-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%f')}.sqlite3"
                    rollback=sqlite3.connect(saved)
                    try:
                        current.backup(rollback)
                    finally:
                        rollback.close()
                    incoming.backup(current)
                    new_secret=secrets.token_hex(32)
                    current.execute("INSERT OR REPLACE INTO settings VALUES ('password',?)",(credentials[0],))
                    current.execute("INSERT OR REPLACE INTO settings VALUES ('secret',?)",(new_secret,))
                    current.execute("DELETE FROM settings WHERE key IN ('telegram','telegram-last')")
                    current.execute("UPDATE agent_nodes SET state='revoked' WHERE state<>'revoked'")
                    current.execute("INSERT INTO audit_log(actor,object_type,object_id,action,new_data) VALUES ('admin','settings','backup','restore',?)",
                                    (json.dumps({'backup_before':saved.name,'previous_asset_count':staging}),))
                    current.commit()
                    app.secret_key=new_secret
            except sqlite3.DatabaseError as exc:
                raise InputError('Không thể đọc bản sao SQLite hợp lệ.') from exc
            finally:
                incoming.close()
        session.clear()
        return jsonify(restored=True,backupBefore=saved.name)

    def nightly_job():
        refresh_reminders()
        with db() as conn:
            enabled=current_settings(conn)['dailyBackup']
        if enabled:
            folder=data_dir/'backups'
            folder.mkdir(exist_ok=True)
            destination=folder/f'web-it-support-{today()}.sqlite3'
            with tempfile.TemporaryDirectory(dir=folder) as working:
                temporary=Path(working)/'backup.sqlite3'
                target=sqlite3.connect(temporary)
                try:
                    with db() as source:
                        source.backup(target)
                finally:
                    target.close()
                os.replace(temporary,destination)
            files=sorted((item for item in folder.iterdir()
                         if item.is_file() and not item.is_symlink() and re.fullmatch(r'web-it-support-\d{4}-\d{2}-\d{2}\.sqlite3',item.name)),
                         reverse=True)
            for old in files[14:]:
                old.unlink()
        try:
            send_deadlines()
        except InputError as error:
            app.logger.warning('%s',error)

    app.config['NIGHTLY_JOB'] = nightly_job

    @app.route('/api/networks', methods=['GET','POST'])
    @app.route('/api/networks/<int:network_id>', methods=['GET','PUT','DELETE'])
    def networks(network_id=None):
        if request.method == 'POST':
            payload = json_body()
            name = str(payload.get('name','')).strip()
            try:
                subnet = ipaddress.ip_network(payload.get('cidr',''))
                if not isinstance(subnet,ipaddress.IPv4Network) or not 20 <= subnet.prefixlen <= 30:
                    raise ValueError
            except ValueError as exc:
                raise InputError('Nhập mạng IPv4 từ /20 đến /30, ví dụ 192.0.2.0/24.') from exc
            if not 1 <= len(name) <= 120:
                raise InputError('Nhập tên mạng.')
            with db(True) as conn:
                if any(subnet.overlaps(ipaddress.ip_network(row[0])) for row in conn.execute('SELECT cidr FROM ip_networks')):
                    raise InputError('Dải mạng trùng hoặc chồng lấn mạng đã đăng ký.')
                return jsonify(id=conn.execute('INSERT INTO ip_networks(name,cidr) VALUES (?,?)',(name,str(subnet))).lastrowid),201
        with db(request.method != 'GET') as conn:
            if network_id is None:
                return jsonify(items=[dict(row) for row in conn.execute('SELECT * FROM ip_networks ORDER BY name,id')])
            row = conn.execute('SELECT * FROM ip_networks WHERE id=?',(network_id,)).fetchone()
            if not row:
                abort(404)
            subnet = ipaddress.ip_network(row['cidr'])
            if request.method in ('PUT','DELETE'):
                payload = json_body()
                try:
                    address = ipaddress.ip_address(payload.get('ip',''))
                    if address not in subnet or address in (subnet.network_address,subnet.broadcast_address):
                        raise ValueError
                except ValueError as exc:
                    raise InputError('Địa chỉ không nằm trong dải IP có thể cấp.') from exc
                if request.method == 'DELETE':
                    conn.execute('DELETE FROM ip_reservations WHERE network_id=? AND address=?',(network_id,str(address)))
                else:
                    note = str(payload.get('note','')).strip()
                    if len(note)>500:
                        raise InputError('Ghi chú tối đa 500 ký tự.')
                    conn.execute('''INSERT INTO ip_reservations(network_id,address,note) VALUES (?,?,?)
                        ON CONFLICT(network_id,address) DO UPDATE SET note=excluded.note''',(network_id,str(address),note))
                return jsonify(ip=str(address))
            used = {}
            for record in conn.execute('SELECT id,data FROM assets WHERE archived=0'):
                asset = json.loads(record['data'])
                for address in re.split(r'[\s,;]+', asset.get('ip','').strip()):
                    if address:
                        used.setdefault(address, []).append({'id':record['id'], 'name':asset['name']})
            reserved = {item['address']:item['note'] for item in conn.execute('SELECT address,note FROM ip_reservations WHERE network_id=?',(network_id,))}
            entries = []
            for address in map(str,subnet.hosts()):
                linked = used.get(address,[])
                entries.append(dict(ip=address, assets=linked, reserved=address in reserved, note=reserved.get(address,'')))
            page=max(1,min(100,request.args.get('page',1,type=int)))
            return jsonify(network=dict(row),items=entries[(page-1)*50:page*50],total=len(entries),
                           occupied=sum(bool(item['assets'] or item['reserved']) for item in entries),
                           available=next((item['ip'] for item in entries if not item['assets'] and not item['reserved']),None))

    @app.get('/api/reports')
    def reports():
        kind=request.args.get('kind','assets')
        start,end=request.args.get('from',''),request.args.get('to','')
        if start:
            start=iso_date(start,'Từ ngày')
        if end:
            end=iso_date(end,'Đến ngày')
        if start and end and start>end:
            raise InputError('Khoảng thời gian không hợp lệ.')
        def in_range(value):
            return (not start or value>=start) and (not end or value<=end)
        rows=[]
        with db() as conn:
            if kind=='stocktake':
                headings=['Đợt','Ngày','Khớp','Thiếu','Ngoài phạm vi']
                for record in conn.execute('SELECT * FROM stocktakes ORDER BY id DESC'):
                    if in_range(record['day']):
                        result=stocktake_result(conn,record)
                        rows.append([record['name'],record['day'],*[len(result[key]) for key in ('matched','missing','extra')]])
            elif kind=='handovers':
                headings=['Mã','Ngày','Người nhận','Thao tác','Tình trạng']
                for asset_id,events in events_for(conn).items():
                    rows.extend([asset_id,event[0],event[1],event[2],event[5]] for event in events if not event[7] and in_range(event[0]))
            elif kind in ('assets','warranty','ram','missing'):
                headings=['Mã','Tên','Loại','Trạng thái','Vị trí','Serial','IP','RAM (GB)','Ổ đĩa','Hết hạn']
                locations=read_locations(conn)
                type_filter=request.args.get('type','')
                status_filter=request.args.get('status','')
                location_filter=request.args.get('location', type=int)
                threshold=request.args.get('ram',8.0,type=float)
                for record in conn.execute('SELECT data FROM assets WHERE archived=0 ORDER BY id'):
                    item=present(json.loads(record['data']))
                    node=locations.get(item.get('locationId'))
                    path=node['path'] if node else item['location']
                    ram=item.get('specs',{}).get('ram')
                    if (type_filter and item['type']!=type_filter) or (status_filter and item['status']!=status_filter) or (
                        location_filter and (not node or location_filter not in [node['id'],*node['ancestors']])
                    ):
                        continue
                    if kind=='warranty' and (not item['expiry'] or not in_range(item['expiry']) or (
                        not start and not end and not 0 <= (date.fromisoformat(item['expiry'])-today()).days <=30
                    )):
                        continue
                    if kind=='ram' and (not isinstance(ram,(int,float)) or ram>=threshold):
                        continue
                    if kind=='missing' and item['serial'] and item['ip'] and path:
                        continue
                    if kind!='warranty' and (start or end) and not in_range(item.get('purchase','')):
                        continue
                    rows.append([item['id'],item['name'],item['type'],item['status'],path,item['serial'],item['ip'],ram,
                                 item.get('specs',{}).get('storage'),item['expiry']])
            else:
                raise InputError('Chọn loại báo cáo hợp lệ.')
        if request.args.get('format')=='xlsx':
            return excel_download(headings,rows,'bao-cao-it.xlsx')
        page=max(1,min(10000,request.args.get('page',1,type=int)))
        return jsonify(headings=headings,rows=rows[(page-1)*50:page*50],total=len(rows))

    @app.route('/api/deadlines', methods=['GET', 'POST'])
    @app.route('/api/deadlines/<int:record_id>', methods=['PUT','DELETE'])
    def deadline_records(record_id=None):
        if request.method=='GET':
            start_text=request.args.get('query','').strip()[:200]
            kind=request.args.get('kind','')
            window=request.args.get('window','',type=str)
            day=today()
            page=max(1,min(10000,request.args.get('page',1,type=int)))
            with db() as conn:
                rows=conn.execute('''SELECT r.*,json_extract(a.data,'$.name') AS asset_name
                    FROM deadline_records r LEFT JOIN assets a ON r.asset_id=a.id
                    WHERE r.deleted=0 ORDER BY r.expires,r.id''').fetchall()
                renewals={}
                for item in conn.execute('SELECT * FROM deadline_renewals ORDER BY id DESC'):
                    renewals.setdefault(item['deadline_id'],[]).append(dict(item))
                documents={}
                for item in conn.execute('SELECT id,deadline_id,name FROM deadline_documents ORDER BY id'):
                    documents.setdefault(item['deadline_id'],[]).append(dict(item))
            records=[]
            for row in rows:
                days=(date.fromisoformat(row['expires'])-day).days
                if kind and row['kind']!=kind:
                    continue
                if start_text and normalized(start_text) not in normalized(' '.join(str(row[key] or '') for key in ('title','asset_name','asset_id','supplier'))):
                    continue
                if window=='overdue' and (days>=0 or row['handled']):
                    continue
                if window in ('7','15','30','60','90') and (not 0<=days<=int(window) or row['handled']):
                    continue
                records.append({**dict(row),'remaining':days,'renewals':renewals.get(row['id'],[]),'documents':documents.get(row['id'],[])})
            return jsonify(items=records[(page-1)*50:page*50],total=len(records))
        with db(True) as conn:
            old=conn.execute('SELECT * FROM deadline_records WHERE id=? AND deleted=0',(record_id,)).fetchone() if record_id else None
            if record_id and not old:
                abort(404)
            if request.method=='DELETE':
                conn.execute('UPDATE deadline_records SET deleted=1 WHERE id=?',(record_id,))
                return jsonify(id=record_id)
            body=json_body()
            if old and body.get('operation')=='renew':
                expires=iso_date(body.get('expires'),'Ngày hết hạn mới')
                if expires<=old['expires'] or expires<today().isoformat():
                    raise InputError('Ngày gia hạn phải sau ngày hết hạn cũ và không nằm trong quá khứ.')
                conn.execute('INSERT INTO deadline_renewals(deadline_id,previous,expires) VALUES (?,?,?)',(record_id,old['expires'],expires))
                conn.execute('UPDATE deadline_records SET expires=?,handled=0 WHERE id=?',(expires,record_id))
                return jsonify(id=record_id)
            title,kind,supplier,note=(str(body.get(key,'')).strip() for key in ('title','kind','supplier','note'))
            asset_id=body.get('assetId') or None
            if asset_id:
                asset,_=get_asset(conn,asset_id)
                if asset['archived'] and (not old or old['asset_id']!=asset_id):
                    raise InputError('Tài sản liên quan đã lưu trữ.')
            if not 1<=len(title)<=200 or kind not in DEADLINE_KINDS or len(supplier)>200 or len(note)>2000:
                raise InputError('Kiểm tra tên, loại hạn, nhà cung cấp và ghi chú.')
            started=iso_date(body['started'],'Ngày bắt đầu') if body.get('started') else ''
            expires=iso_date(body.get('expires'),'Ngày hết hạn')
            if started and started>expires:
                raise InputError('Ngày bắt đầu không được sau ngày hết hạn.')
            cost=None
            if body.get('cost') not in (None,''):
                value=str(body['cost'])
                if not re.fullmatch(r'[0-9]{1,13}',value):
                    raise InputError('Chi phí là số nguyên không âm.')
                cost=int(value)
            values=(asset_id,title,kind,started,expires,supplier,cost,note,int(body.get('handled') in (True,'yes')))
            if old:
                conn.execute('UPDATE deadline_records SET asset_id=?,title=?,kind=?,started=?,expires=?,supplier=?,cost=?,note=?,handled=? WHERE id=?',(*values,record_id))
            else:
                record_id=conn.execute('INSERT INTO deadline_records(asset_id,title,kind,started,expires,supplier,cost,note,handled) VALUES (?,?,?,?,?,?,?,?,?)',values).lastrowid
        return jsonify(id=record_id)

    @app.post('/api/deadlines/<int:record_id>/documents')
    @app.route('/api/deadlines/<int:record_id>/documents/<int:doc_id>', methods=['GET','DELETE'])
    def deadline_document(record_id,doc_id=None):
        with db(request.method!='GET') as conn:
            if not conn.execute('SELECT 1 FROM deadline_records WHERE id=? AND deleted=0',(record_id,)).fetchone():
                abort(404)
            if request.method=='POST':
                upload=request.files.get('file')
                if not upload:
                    raise InputError('Chọn hợp đồng PDF.')
                content=upload.read()
                name=re.split(r'[/\\]',upload.name)[-1][:180]
                if not content.startswith(b'%PDF-') or not name or any(ord(char)<32 for char in name):
                    raise InputError('Chỉ hỗ trợ tài liệu PDF.')
                doc_id=conn.execute('INSERT INTO deadline_documents(deadline_id,name,content) VALUES (?,?,?)',(record_id,name,content)).lastrowid
                return jsonify(id=doc_id),201
            row=conn.execute('SELECT * FROM deadline_documents WHERE id=? AND deadline_id=?',(doc_id,record_id)).fetchone()
            if not row:
                abort(404)
            if request.method=='DELETE':
                conn.execute('DELETE FROM deadline_documents WHERE id=?',(doc_id,))
                return jsonify(id=doc_id)
        return send_file(io.BytesIO(row['content']),mimetype='application/pdf',download_name=row['name'],as_attachment=True)

    @app.get('/api/assets/<asset_id>/extras')
    def asset_extras(asset_id):
        with db() as conn:
            get_asset(conn, asset_id)
            documents = conn.execute('SELECT id,name,mime,created_at FROM asset_documents WHERE asset_id=? ORDER BY id DESC', (asset_id,))
            incidents = conn.execute('SELECT id,title,description,status,created_at FROM asset_incidents WHERE asset_id=? ORDER BY id DESC', (asset_id,))
            timeline = conn.execute("""
                SELECT * FROM audit_log WHERE (object_type='assets' AND object_id=?)
                 OR (object_type IN ('handovers','asset_documents','asset_incidents') AND
                   (json_extract(new_data,'$.asset_id')=? OR json_extract(old_data,'$.asset_id')=?))
                ORDER BY id DESC LIMIT 50
            """, (asset_id, asset_id, asset_id))
            return jsonify(documents=[dict(item) for item in documents], incidents=[dict(item) for item in incidents],
                           timeline=[dict(item) for item in timeline])

    @app.post('/api/assets/<asset_id>/documents')
    def add_document(asset_id):
        file = request.files.get('file')
        if not file:
            raise InputError('Hãy chọn ảnh hoặc PDF.')
        content = file.read()
        if content.startswith(b'%PDF-'):
            mime = 'application/pdf'
        elif content.startswith(b'\x89PNG\r\n\x1a\n'):
            mime = 'image/png'
        elif content.startswith(b'\xff\xd8\xff'):
            mime = 'image/jpeg'
        else:
            raise InputError('Hỗ trợ PDF, PNG và JPEG.')
        name = re.split(r'[/\\]', file.name or '')[-1][:180]
        if not name or any(ord(char) < 32 for char in name):
            raise InputError('Tên tài liệu không hợp lệ.')
        with db(True) as conn:
            row, _ = get_asset(conn, asset_id)
            if row['archived']:
                abort(409)
            doc_id = conn.execute('INSERT INTO asset_documents(asset_id,name,mime,content) VALUES (?,?,?,?)',
                                  (asset_id, name, mime, content)).lastrowid
        return jsonify(id=doc_id), 201

    @app.route('/api/assets/<asset_id>/documents/<int:doc_id>', methods=['GET', 'DELETE'])
    def asset_document(asset_id, doc_id):
        with db(request.method == 'DELETE') as conn:
            asset, _ = get_asset(conn, asset_id)
            row = conn.execute('SELECT * FROM asset_documents WHERE id=? AND asset_id=?', (doc_id, asset_id)).fetchone()
            if not row:
                abort(404)
            if request.method == 'DELETE':
                if asset['archived']:
                    abort(409)
                conn.execute('DELETE FROM asset_documents WHERE id=?', (doc_id,))
                return jsonify(id=doc_id)
        return send_file(io.BytesIO(row['content']), mimetype=row['mime'], as_attachment=True, download_name=row['name'])

    @app.post('/api/assets/<asset_id>/incidents')
    @app.put('/api/assets/<asset_id>/incidents/<int:incident_id>')
    def incident(asset_id, incident_id=None):
        body = json_body()
        title, description, status = (str(body.get(key, '')).strip() for key in ('title', 'description', 'status'))
        if not 1 <= len(title) <= 200 or len(description) > 2000 or status not in ('Đang xử lý', 'Đã xử lý'):
            raise InputError('Kiểm tra tên sự cố, ghi chú và trạng thái.')
        with db(True) as conn:
            row, _ = get_asset(conn, asset_id)
            if row['archived']:
                abort(409)
            if incident_id is None:
                incident_id = conn.execute('INSERT INTO asset_incidents(asset_id,title,description,status) VALUES (?,?,?,?)',
                    (asset_id, title, description, status)).lastrowid
            elif not conn.execute('UPDATE asset_incidents SET title=?,description=?,status=? WHERE id=? AND asset_id=?',
                                  (title, description, status, incident_id, asset_id)).rowcount:
                abort(404)
        return jsonify(id=incident_id)

    def document_font():
        paths = (Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts/arial.ttf',
                 Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'))
        font = next((path for path in paths if path.is_file()), None)
        if font:
            pdfmetrics.registerFont(TTFont('DocumentFont', str(font)))
        return font

    @app.get('/api/labels/printed')
    def printed_labels():
        with db() as conn:
            return jsonify(ids=[row[0] for row in conn.execute('SELECT DISTINCT asset_id FROM label_history')])

    @app.post('/api/labels')
    def label_pdf():
        body = json_body()
        ids = selected_ids(body)
        layout = body.get('layout', 'a4')
        layouts = {'a4': (A4, 3, 8), 'a4-dense': (A4, 5, 13), 'single': ((50 * 72 / 25.4, 30 * 72 / 25.4), 1, 1),
                   'material': (A4, 2, 6)}
        if layout not in layouts:
            raise InputError('Khổ tem không hợp lệ.')
        if not document_font():
            raise InputError('Máy chủ cần phông Arial hoặc DejaVu Sans.')
        with db() as conn:
            if body.get('skipPrinted') is True:
                printed={row[0] for row in conn.execute('SELECT DISTINCT asset_id FROM label_history')}
                ids=[asset_id for asset_id in ids if asset_id not in printed]
            assets = [get_asset(conn, asset_id) for asset_id in ids]
            company = current_settings(conn)['company']
            departments=dict(conn.execute('SELECT name,department FROM employees'))
        if not ids:
            raise InputError('Tất cả tài sản đã chọn từng được tạo tem.')
        page_size, columns, rows = layouts[layout]
        margin = 0 if layout == 'single' else 12
        width = (page_size[0] - 2 * margin) / columns
        height = (page_size[1] - 2 * margin) / rows
        output = io.BytesIO()
        document = canvas.Canvas(output, pagesize=page_size)
        for index, (row, asset) in enumerate(assets):
            if row['archived'] or asset['type'] in DEADLINES:
                raise InputError(f"{asset['id']} không có tem thiết bị.")
            slot = index % (columns * rows)
            if index and not slot:
                document.showPage()
            left = margin + (slot % columns) * width
            bottom = page_size[1] - margin - (slot // columns + 1) * height
            graphic = io.BytesIO()
            segno.make_qr(asset['id']).save(graphic, kind='png', scale=4)
            size = min(height - 8, width * .42)
            document.rect(left, bottom, width, height)
            if layout == 'material':
                document.setFont('DocumentFont',10)
                document.drawCentredString(left+width/2,bottom+height-17,company[:45])
                document.drawCentredString(left+width/2,bottom+height-32,'TEM QUẢN LÝ TÀI SẢN IT')
                item=present(asset)
                department=departments.get(asset['holder']) or asset['department']
                labels=(f"Mã CCDC: {asset['id']}",f"Bộ phận sử dụng: {department or '—'}",
                        f"Ngày cấp: {asset['assignedDate'] or '—'}",f"Hạn BH: {item['expiry'] or '—'}",
                        f"Ngày bảo trì: {str(body.get('maintenance',''))[:20] or '—'}")
                document.setFont('DocumentFont',9)
                for line,text in enumerate(labels):
                    document.drawString(left+12,bottom+height-50-line*15,text[:61])
                continue
            document.drawImage(ImageReader(graphic), left + 2, bottom + (height-size)/2, size, size)
            text_x = left + size + 4
            available = width - size - 7
            document.setFont('DocumentFont', 6.5)
            lines = simpleSplit(asset['name'][:70], 'DocumentFont', 6.5, available)[:2]
            document.drawString(text_x, bottom + height * .72, simpleSplit(company, 'DocumentFont', 6.5, available)[0])
            document.setFont('DocumentFont', min(8, available * 8 / max(8, pdfmetrics.stringWidth(asset['id'], 'DocumentFont', 8))))
            document.drawString(text_x, bottom + height * .53, asset['id'])
            document.setFont('DocumentFont', 6.5)
            for line_index, line in enumerate(lines):
                document.drawString(text_x, bottom + height * .35 - line_index * 8, line)
        document.save()
        with db(True) as conn:
            conn.executemany('INSERT INTO label_history(asset_id) VALUES (?)', ((asset_id,) for asset_id in ids))
        output.seek(0)
        return send_file(output, as_attachment=True, download_name='tem-tai-san.pdf')

    @app.get('/api/assets')
    def list_assets():
        with db() as conn:
            conn.execute('BEGIN')
            events = events_for(conn)
            rows = conn.execute('SELECT * FROM assets ORDER BY archived,id').fetchall()
            nodes = read_locations(conn)
            type_catalog = asset_types(conn)
            public = current_settings(conn)
            supplier_names = [row[0] for row in conn.execute('SELECT name FROM suppliers ORDER BY name')]
            employee_names = [row[0] for row in conn.execute('SELECT name FROM employees WHERE active=1 ORDER BY name')]
            departments = dict(conn.execute('SELECT name,department FROM employees'))
            menu = conn.execute("SELECT value FROM public_settings WHERE id='menu'").fetchone()
            sections=conn.execute("SELECT value FROM public_settings WHERE id='page-sections'").fetchone()
            stock_summary=[dict(row) for row in conn.execute('SELECT id,name,quantity,department,note FROM stock_products WHERE archived=0')]
            reminder = conn.execute("SELECT value FROM settings WHERE key='reminders'").fetchone()
            stocktake = conn.execute('SELECT * FROM stocktakes ORDER BY id DESC LIMIT 1').fetchone()
            latest_stocktake = None
            if stocktake:
                result = stocktake_result(conn, stocktake)
                latest_stocktake = {key: result[key] for key in ('id','name','day','closed')}
                latest_stocktake.update(matched=len(result['matched']), total=len(result['expected']))
        assets = [present(json.loads(row['data']), events.get(row['id'], []), bool(row['archived'])) for row in rows]
        for asset in assets:
            latest = [entry for entry in asset['events'] if not entry[7]]
            outgoing = next((entry for entry in latest if entry[2]=='Đã cấp phát'),None)
            incoming = next((entry for entry in latest if entry[2]=='Đã thu hồi'),None)
            asset['receivedDate'] = outgoing[0] if outgoing else asset.get('assignedDate','')
            asset['returnedDate'] = incoming[0] if incoming and latest[0][2]=='Đã thu hồi' else ''
            holder = asset.get('holder') or (outgoing[1] if outgoing else '')
            asset['holderDepartment'] = departments.get(holder) or asset.get('department','')
            node = nodes.get(asset.get('locationId'))
            if node:
                asset['location'] = node['path']
                asset['locationAncestors'] = node['ancestors']
        return jsonify(today=today().isoformat(), assets=assets,
                       lastReview=json.loads(reminder[0])['date'] if reminder else None,
                       assetCodeFormat=public['codeFormat'], locations=present_locations(nodes, rows), types=type_catalog,
                       latestStocktake=latest_stocktake, supplierNames=supplier_names, company=public['company'],
                       reminderDays=public['reminderDays'], dailyBackup=public['dailyBackup'], employeeNames=employee_names,
                       employeeDepartments={name:departments.get(name,'') for name in employee_names},
                       warehouseV2=True,menu=json.loads(menu[0]) if menu else None,
                       sections=json.loads(sections[0]) if sections else [],stockProducts=stock_summary)

    @app.post('/api/assets')
    def add_asset():
        raw = json_body()
        try:
            with db(True) as conn:
                code = next_asset_code(conn, raw.get('type'))
                asset_id = insert(conn, {**raw, 'id': code,
                                        'legacyCode': raw.get('legacyCode') or raw.get('id', '')})
        except sqlite3.IntegrityError as exc:
            raise InputError('Mã tài sản đã tồn tại.') from exc
        return jsonify(id=asset_id), 201

    @app.route('/api/assets/<asset_id>', methods=['PUT', 'DELETE'])
    def change_asset(asset_id):
        with db(True) as conn:
            row, old = get_asset(conn, asset_id)
            if row['archived']:
                abort(409)
            if old.get('stockLot') and request.method != 'DELETE':
                raise InputError('Sửa vật tư theo số lượng trong Kho IT.')
            open_row = conn.execute('SELECT * FROM handovers WHERE asset_id=? AND incoming IS NULL AND voided=0', (asset_id,)).fetchone()
            imported_assignment = old.get('importedHolder') and old['status'] == STATUSES[1] and old['type'] not in DEADLINES
            if request.method == 'DELETE':
                if old.get('stockLot') and conn.execute(
                    'SELECT 1 FROM warehouse_issues WHERE asset_id=? AND voided=0 AND returned<quantity',(asset_id,)).fetchone():
                    raise InputError('Thu hồi số lượng đang cấp trước khi lưu trữ mặt hàng.')
                if open_row or imported_assignment:
                    if request.args.get('thu-hoi') != '1' or g.role != 'admin':
                        raise InputError('Hãy thu hồi thiết bị trước khi xóa.')
                    return_device(conn, old, open_row, today().isoformat(), STATUSES[0], note='Thu hồi khi lưu trữ hồ sơ.')
                conn.execute('UPDATE assets SET archived=1 WHERE id=?', (asset_id,))
                return jsonify(archived=True)
            body = json_body()
            if (open_row or imported_assignment) and any(body.get(key, old[key]) != old[key] for key in ('holder', 'assignedDate', 'status', 'type')):
                raise InputError('Dùng thao tác thu hồi để cập nhật lượt bàn giao đang mở.')
            asset = validate_asset(conn, {**old, **body}, asset_id, old)
            attach_location(conn, asset, {'locationId': old.get('locationId'), **body})
            if not open_row and asset['type'] not in DEADLINES and asset['holder']:
                raise InputError('Dùng chức năng Cấp phát để ghi nhận người giữ thiết bị.')
            write_asset(conn, asset)
        return jsonify(id=asset_id)

    @app.post('/api/assets/<asset_id>/handover')
    def transfer(asset_id):
        body = json_body()
        day = iso_date(body.get('date'), 'Ngày giao nhận')
        operation = body.get('operation')
        condition = str(body.get('condition', '')).strip()
        accessories = str(body.get('accessories', '')).strip()
        note = str(body.get('note', '')).strip()
        if len(accessories) > 500 or len(note) > 2000 or day > today().isoformat():
            raise InputError('Kiểm tra lại ngày, phụ kiện hoặc độ dài ghi chú.')
        with db(True) as conn:
            row, asset = get_asset(conn, asset_id)
            if row['archived'] or asset['type'] in DEADLINES or asset.get('stockLot'):
                abort(409)
            current = conn.execute('SELECT * FROM handovers WHERE asset_id=? AND incoming IS NULL AND voided=0', (asset_id,)).fetchone()
            if operation == 'return':
                return_device(conn, asset, current, day, condition, accessories, note)
                return jsonify(id=asset_id)
            elif operation == 'assign':
                assign_device(conn,asset,str(body.get('holder') or '').strip(),day,condition,accessories,note,
                              str(body.get('department') or '').strip())
            else:
                raise InputError('Thao tác giao nhận không hợp lệ.')
        return jsonify(id=asset_id)

    @app.route('/api/assets/<asset_id>/handover/<int:record_id>', methods=['PUT', 'DELETE'])
    def correct_handover(asset_id, record_id):
        with db(True) as conn:
            asset_row, asset = get_asset(conn, asset_id)
            row = conn.execute('SELECT * FROM handovers WHERE asset_id=? AND id=?', (asset_id, record_id)).fetchone()
            if not row:
                abort(404)
            if row['voided'] or asset_row['archived']:
                abort(409)
            if request.method == 'DELETE':
                conn.execute('UPDATE handovers SET voided=1 WHERE id=?', (record_id,))
                if not row['incoming']:
                    asset.update(holder='', assignedDate='', status=STATUSES[0])
                    write_asset(conn, asset)
                return jsonify(id=asset_id)
            payload = json_body()
            stage = payload.get('stage')
            if stage not in ('outgoing', 'incoming') or not row[stage]:
                raise InputError('Không tìm thấy mốc giao nhận cần sửa.')
            holder = str(payload.get('holder', '')).strip()
            accessories = str(payload.get('accessories', '')).strip()
            note = str(payload.get('note', '')).strip()
            if not holder or len(holder) > 200 or len(accessories) > 500 or len(note) > 2000:
                raise InputError('Kiểm tra tên người nhận, phụ kiện và ghi chú.')
            day, condition, _, _ = json.loads(row[stage])
            if payload.get('date'):
                day=iso_date(payload['date'],'Ngày giao nhận')
                if day>today().isoformat() or (stage=='outgoing' and row['incoming'] and day>json.loads(row['incoming'])[0]) or (
                    stage=='incoming' and day<json.loads(row['outgoing'])[0]):
                    raise InputError('Ngày giao nhận phải đúng thứ tự và không ở tương lai.')
            department=str(payload.get('department',row['department']) or '').strip()
            if len(department)>120:
                raise InputError('Phòng ban tối đa 120 ký tự.')
            details = json.dumps([day, condition, accessories, note], ensure_ascii=False)
            if stage == 'outgoing':
                conn.execute('UPDATE handovers SET outgoing=?, holder=?, department=? WHERE id=?',(details,holder,department,record_id))
            else:
                conn.execute('UPDATE handovers SET incoming=?, holder=? WHERE id=?', (details, holder, record_id))
            if not row['incoming']:
                asset['holder'] = holder
                if stage=='outgoing':
                    asset['assignedDate']=day
                write_asset(conn, asset)
        return jsonify(id=asset_id)

    @app.route('/api/assets/<asset_id>/deadline', methods=['PUT', 'DELETE'])
    def change_deadline(asset_id):
        with db(True) as conn:
            row, asset = get_asset(conn, asset_id)
            if row['archived']:
                abort(409)
            if asset.get('stockLot'):
                raise InputError('Sửa bảo hành mặt hàng theo số lượng tại Kho IT.')
            if request.method == 'DELETE':
                asset.update(expiry='', months='')
            else:
                values = json_body()
                if asset['type'] in DEADLINES:
                    asset['expiry'] = iso_date(values.get('expiry'), 'Ngày hết hạn')
                else:
                    asset.update(purchase=values.get('purchase'), months=values.get('months'))
            updated = {**asset, **clean_asset(asset, asset_id, {item['name'] for item in asset_types(conn)})}
            attach_location(conn, updated, asset)
            if request.method == 'PUT' and not present(updated)['expiry']:
                raise InputError('Cần nhập ngày mua và số tháng bảo hành.')
            write_asset(conn, updated)
        return jsonify(id=asset_id)

    @app.get('/api/excel-template')
    def excel_template():
        workbook = openpyxl.Workbook()
        workbook.active.title = 'Danh mục tài sản'
        workbook.active.append(list(COLUMNS.values()))
        workbook.active.freeze_panes = 'A2'
        output = io.BytesIO()
        workbook.save(output)
        output.seek(0)
        return send_file(output, download_name='mau-tai-san.xlsx', as_attachment=True)

    @app.route('/api/stock',methods=['GET','POST'])
    @app.post('/api/stock/issue')
    @app.post('/api/stock/return')
    def stock():
        if request.method=='GET':
            with db() as conn:
                return jsonify(products=[dict(row) for row in conn.execute('SELECT * FROM stock_products WHERE archived=0 ORDER BY name')],
                    issues=[dict(row) for row in conn.execute('SELECT i.*,p.name FROM stock_issues i JOIN stock_products p ON p.id=i.product_id ORDER BY i.id DESC')])
        body=json_body()
        quantity=body.get('quantity')
        if not isinstance(quantity,int) or isinstance(quantity,bool) or not 1<=quantity<=100000:
            raise InputError('Số lượng phải là số nguyên dương, tối đa 100.000.')
        with db(True) as conn:
            if request.path=='/api/stock':
                name=str(body.get('name','')).strip()
                if not 1<=len(name)<=160:
                    raise InputError('Hãy nhập tên mặt hàng.')
                if conn.execute("""SELECT 1 FROM stock_products p JOIN assets a
                    ON json_extract(a.data,'$.warehouseLegacyId')=p.id WHERE p.name=? COLLATE NOCASE""",(name,)).fetchone():
                    raise InputError('Mặt hàng đã được chuyển. Thao tác tại Thiết bị trong kho.')
                conn.execute('''INSERT INTO stock_products(name,quantity,department,note) VALUES (?,?,?,?)
                    ON CONFLICT(name) DO UPDATE SET quantity=CASE WHEN archived THEN excluded.quantity ELSE quantity+excluded.quantity END,
                    department=COALESCE(NULLIF(excluded.department,''),department),note=COALESCE(NULLIF(excluded.note,''),note),archived=0''',
                             (name,quantity,str(body.get('department',''))[:120],str(body.get('note',''))[:500]))
            elif request.path.endswith('/issue'):
                product_id,holder=body.get('productId'),str(body.get('holder','')).strip()
                if not isinstance(product_id,int) or not 1<=len(holder)<=200:
                    raise InputError('Chọn mặt hàng và nhập người nhận.')
                if not conn.execute('UPDATE stock_products SET quantity=quantity-? WHERE id=? AND quantity>=? AND archived=0',(quantity,product_id,quantity)).rowcount:
                    raise InputError('Số lượng trong kho không đủ.')
                day=iso_date(body['date'],'Ngày cấp') if body.get('date') else today().isoformat()
                if day>today().isoformat():
                    raise InputError('Ngày cấp không được ở tương lai.')
                department=str(body.get('department','')).strip()
                if not department:
                    employee=conn.execute('SELECT department FROM employees WHERE name=? COLLATE NOCASE',(holder,)).fetchone()
                    department=employee[0] if employee else ''
                conn.execute('INSERT INTO stock_issues(product_id,holder,quantity,issued_on,department,note) VALUES (?,?,?,?,?,?)',(product_id,holder,quantity,day,department[:120],str(body.get('note',''))[:500]))
            else:
                issue_id=body.get('issueId')
                if not isinstance(issue_id,int):
                    raise InputError('Chọn lượt cấp.')
                issue=conn.execute('SELECT * FROM stock_issues WHERE id=?',(issue_id,)).fetchone()
                if not issue or issue['voided'] or issue['returned']+quantity>issue['quantity']:
                    raise InputError('Số lượng trả vượt số lượng còn đang cấp.')
                if conn.execute('SELECT 1 FROM warehouse_issues WHERE legacy_id=?',(issue_id,)).fetchone():
                    raise InputError('Lượt cấp đã chuyển sang danh sách kho mới.')
                conn.execute('UPDATE stock_issues SET returned=returned+?,returned_on=? WHERE id=?',(quantity,today().isoformat(),issue_id))
                conn.execute('UPDATE stock_products SET quantity=quantity+? WHERE id=?',(quantity,issue['product_id']))
        return jsonify(saved=True)

    @app.route('/api/stock/products/<int:item_id>',methods=['PUT','DELETE'])
    @app.route('/api/stock/issues/<int:item_id>',methods=['PUT','DELETE'])
    def change_stock(item_id):
        issue='/issues/' in request.path
        table='stock_issues' if issue else 'stock_products'
        with db(True) as conn:
            row=conn.execute(f'SELECT * FROM {table} WHERE id=?',(item_id,)).fetchone()
            if not row or row['voided' if issue else 'archived']:
                abort(404)
            if issue and conn.execute('SELECT 1 FROM warehouse_issues WHERE legacy_id=?',(item_id,)).fetchone():
                raise InputError('Lượt cấp đã chuyển sang danh sách kho mới.')
            if request.method=='DELETE':
                if issue:
                    conn.execute('UPDATE stock_products SET quantity=quantity+? WHERE id=?',(row['quantity']-row['returned'],row['product_id']))
                    conn.execute('UPDATE stock_issues SET voided=1 WHERE id=?',(item_id,))
                else:
                    if conn.execute('SELECT 1 FROM stock_issues WHERE product_id=? AND voided=0 AND returned<quantity',(item_id,)).fetchone():
                        raise InputError('Thu hồi các lượt đang cấp trước khi xóa mặt hàng.')
                    conn.execute('UPDATE stock_products SET archived=1 WHERE id=?',(item_id,))
            else:
                body=json_body()
                department,note=str(body.get('department',''))[:120],str(body.get('note',''))[:500]
                title=str(body.get('holder' if issue else 'name','')).strip()
                quantity=body.get('quantity')
                if not title or len(title)>160 or type(quantity) is not int or not 0<=quantity<=100000:
                    raise InputError('Kiểm tra tên và số lượng.')
                if issue:
                    day=iso_date(body.get('date'),'Ngày cấp')
                    delta=quantity-row['quantity']
                    if quantity<max(1,row['returned']) or day>today().isoformat() or (row['returned_on'] and day>row['returned_on']):
                        raise InputError('Kiểm tra ngày cấp và số lượng đã thu hồi.')
                    if not conn.execute('UPDATE stock_products SET quantity=quantity-? WHERE id=? AND quantity>=?',(delta,row['product_id'],delta)).rowcount:
                        raise InputError('Số lượng trong kho không đủ.')
                    conn.execute('UPDATE stock_issues SET holder=?,quantity=?,issued_on=?,department=?,note=? WHERE id=?',(title,quantity,day,department,note,item_id))
                else:
                    try:
                        conn.execute('UPDATE stock_products SET name=?,quantity=?,department=?,note=? WHERE id=?',(title,quantity,department,note,item_id))
                    except sqlite3.IntegrityError as exc:
                        raise InputError('Tên mặt hàng đã tồn tại.') from exc
        return jsonify(saved=True)

    @app.post('/api/import')
    def import_assets():
        upload = request.files.get('file')
        if not upload or not upload.name.lower().endswith(('.xlsx', '.csv')):
            raise InputError('Vui lòng chọn tệp Excel .xlsx hoặc CSV UTF-8.')
        mode = request.form.get('mode', 'commit')
        if mode not in ('inspect', 'preview', 'commit', 'table'):
            raise InputError('Bước nhập không hợp lệ.')
        policy=request.form.get('policy','skip')
        if policy not in ('skip','update','new'):
            raise InputError('Chọn cách xử lý dòng trùng.')
        source = io.BytesIO(upload.read())
        workbook = None
        try:
            if upload.name.lower().endswith('.csv'):
                content = source.getvalue().decode('utf-8-sig')
                rows = csv.reader(io.StringIO(content, newline=''))
                sheets = ['CSV']
                sheet_name = 'CSV'
            else:
                with ZipFile(source) as archive:
                    if sum(entry.file_size for entry in archive.infolist()) > 50 * 1024 * 1024:
                        raise InputError('Nội dung Excel sau giải nén vượt giới hạn 50 MB.')
                workbook = openpyxl.load_workbook(source, read_only=True, data_only=True, keep_links=False)
                sheets = workbook.sheetnames
                sheet_name = request.form.get('sheet') or workbook.active.title
                sheet = workbook[sheet_name]
                if (sheet.max_column or 0) > 200:
                    raise InputError('Trang tính không hợp lệ hoặc có quá nhiều cột.')
                rows = sheet.iter_rows(values_only=True)
        except (BadZipFile, InvalidFileException, KeyError, ValueError, ParseError, OSError, csv.Error) as exc:
            if workbook:
                workbook.close()
            raise InputError('Không đọc được tệp hoặc trang tính đã chọn.') from exc
        aliases = {normalized(label): key for key, label in COLUMNS.items()}
        aliases.update({normalized(key): key for key in COLUMNS})
        aliases.update({'loai tai san': 'type', 'dia chi ip': 'ip', 'nguoi dung': 'holder',
                        'trang thai': 'status', 'ten thiet bi': 'name', 'ten may':'name',
                        'mac address':'mac','nha san xuat':'brand','nguoi su dung':'holder','ma ccdc':'id',
                        'he dieu hanh':'os','cau hinh':'cpu','ram':'ram'})
        fields={**COLUMNS,'os':'Hệ điều hành','cpu':'CPU / Cấu hình','ram':'RAM (GB)'}
        def header_score(row):
            return len({aliases.get(normalized(value)) for value in row} - {None})
        imported = 0
        problems = []
        examples = []
        notes = []
        suggestions = []
        changes = []
        run_id = None
        try:
            start=list(islice(rows,100))
            if not start:
                raise InputError('Trang tính trống.')
            if any(normalized(value)=='kho vat tu it' for row in start[:10] for value in row):
                raise InputError('Tệp Kho IT cần nhập tại Kho IT → Nhập Excel / Chuyển loại.')
            best=next((i for i,row in enumerate(start) if header_score(row)>=3 and
                       any(aliases.get(normalized(value))=='name' for value in row)),
                      max(range(len(start)),key=lambda i:header_score(start[i])))
            try:
                index=int(request.form.get('headerRow') or (best+1 if header_score(start[best])>=2 else 1))-1
            except ValueError as exc:
                raise InputError('Số dòng tiêu đề không hợp lệ.') from exc
            if not 0<=index<len(start):
                raise InputError('Chọn hàng tiêu đề trong 100 dòng đầu.')
            labels=list(start[index])
            inventory_sheet = workbook is not None and normalized(start[0][0]).startswith('tat ca vat tu it')
            used_width=max((position+1 for row in start[index:] for position,value in enumerate(row) if value not in ('',None)),default=0)
            while len(labels)>used_width and labels[-1] in ('',None):
                labels.pop()
            labels.extend([None]*max(0,used_width-len(labels)))
            rows=chain(start[index+1:],rows)
            if len(labels) > 200:
                raise InputError('Trang tính có quá nhiều cột.')
            headers = [aliases.get(normalized(value)) for value in labels]
            seen_headers=set()
            for column,key in enumerate(headers):
                if key in seen_headers:
                    headers[column]=None
                elif key:
                    seen_headers.add(key)
            grouped=index>0 or normalized(labels[0] if labels else '')=='stt'
            section=''
            if grouped:
                for preceding in reversed(start[:index]):
                    label=str(preceding[0] or '').strip() if preceding else ''
                    if label and not normalized(label).startswith(('tong','tat ca')):
                        section=re.split(r'\s+[—–-]\s+|\|',label,maxsplit=1)[0].strip()
                        break
            def records():
                nonlocal section
                pending_group = ''
                for number,row in enumerate(rows,index+2):
                    if number>10001:
                        raise InputError('Mỗi lần nhập tối đa 10.000 dòng.')
                    if not any(value not in (None,'') for value in row):
                        continue
                    if header_score(row)>=3 and ('name' in {aliases.get(normalized(value)) for value in row}):
                        if inventory_sheet and pending_group:
                            section = pending_group
                            pending_group = ''
                        continue
                    if inventory_sheet:
                        description = str(row[0] or '').strip()
                        key = normalized(description)
                        if re.search(r'may in\s*:', key):
                            for part in re.split(r'\s*\|\s*', re.sub(r'^.*?:\s*', '', description, count=1)):
                                match = re.fullmatch(r'\s*(.+?)\s*[×x]\s*(\d+)\s*', part)
                                if not match:
                                    problems.append(dict(row=number, id='', kind='invalid', reason='Không đọc được tên hoặc số lượng: ' + part))
                                    continue
                                name = re.sub(r'^máy in\s+', '', match[1], flags=re.I)
                                name = re.sub(r'\bcannon\b', 'Canon', name, flags=re.I)
                                model_key = normalized(name)
                                kind = ('Máy photocopy' if 'photo' in model_key else
                                        'Scanner' if 'scan' in model_key else
                                        'Máy in đa chức năng' if re.search(r'dcp|mf3010', model_key) else 'Máy in')
                                yield number, row, section, dict(name=name, type=kind, model=name, quantity=match[2], status='Đang dùng')
                            continue
                        if not re.fullmatch(r'\d+(?:\.0+|\.)?', description):
                            if key.startswith('may luu kho'):
                                section = 'Máy lưu kho'
                            elif not description and len(row) > 1 and row[1]:
                                yield number, row, section, None
                            elif description and not key.startswith('tong') and not re.fullmatch(r'[^ ]+ da doi.*', key):
                                pending_group = re.split(r'\s+[—–-]\s+|\|', description, maxsplit=1)[0].strip()
                            continue
                        yield number, row, section, None
                        continue
                    if grouped and normalized(labels[0] if labels else '')=='stt' and not re.fullmatch(r'\d+(?:\.0+|\.)?',str(row[0] or '').strip()):
                        description=str(row[0] or '').strip()
                        if description and not normalized(description).startswith(('tong','may in','may photo','may scan')):
                            section=re.split(r'\s+[—–-]\s+|\|',description,maxsplit=1)[0].strip()
                        continue
                    yield number,row,section,None
            if mode == 'table':
                sample=[]
                for _,row,_,extra in records():
                    if extra:
                        continue
                    sample.append([str(value)[:1000] if value is not None else '' for value in row[:len(labels)]])
                return jsonify(headers=[str(value or '')[:200] for value in labels],rows=sample,headerRow=index+1)
            if mode == 'inspect':
                return jsonify(sheets=sheets, sheet=sheet_name, headers=[str(value or '')[:200] for value in labels],
                               defaults=headers, fields=fields, headerRow=index+1, groupedInventory=inventory_sheet)
            if request.form.get('mapping'):
                headers = json.loads(request.form['mapping'])
                if not isinstance(headers, list) or len(headers) != len(labels) or any(
                    value is not None and (not isinstance(value, str) or value not in fields) for value in headers
                ):
                    raise InputError('Ánh xạ cột không hợp lệ.')
            mapped = [key for key in headers if key]
            if 'name' not in mapped or len(mapped) != len(set(mapped)):
                raise InputError('Hãy ghép cột Tên tài sản. Mỗi trường chỉ được ghép một cột.')
            with db(mode == 'commit') as conn:
                existing = {row['id']: row for row in conn.execute('SELECT * FROM assets')}
                serial_index = {}
                identity_index = {}
                def identities(asset):
                    name = normalized(asset.get('name'))
                    mac = re.sub(r'[^a-f0-9]', '', str(asset.get('mac') or '').lower())
                    group = normalized(asset.get('department'))
                    peripheral = asset.get('type') in ('Máy in', 'Máy in đa chức năng', 'Scanner', 'Máy photocopy')
                    return {(group if peripheral else '', name)} | ({('mac', mac)} if mac else set())
                for old_row in existing.values():
                    old_asset = json.loads(old_row['data'])
                    old_serial = old_asset.get('serial','').casefold()
                    if inventory_sheet:
                        for identity in identities(old_asset):
                            identity_index.setdefault(identity, set()).add(old_row['id'])
                    if old_serial:
                        serial_index.setdefault(old_serial, []).append(old_row['id'])
                seen = set()
                people = {normalized(row[0]): row[0] for row in conn.execute('SELECT name FROM employees WHERE active=1')}
                seen_serial = set()
                seen_identities = {}
                updated_targets = set()
                for order, (number, values, group, extra) in enumerate(records(), 1):
                    if number > 10001:
                        raise InputError('Mỗi lần nhập tối đa 10.000 dòng.')
                    if all(value is None or value == '' for value in values):
                        continue
                    source_values = values
                    if inventory_sheet and not extra and normalized(group).startswith('may luu kho') and len(values) > 6:
                        if str(values[1] or '').isdigit() and re.fullmatch(r'\d+(?:\.\d+){3}', str(values[3] or '')):
                            source_values = (values[0], *values[2:])
                            notes.append(dict(row=number, reason='Đã căn lại các cột bị lệch trong dòng máy lưu kho.'))
                    raw = extra or {key: value for key, value in zip(headers, source_values) if key}
                    if inventory_sheet:
                        name_key = normalized(raw.get('name'))
                        group_key = normalized(group)
                        if not extra and normalized(raw.get('type')).endswith('du lieu'):
                            notes.append(dict(row=number, reason='Dòng “Chứa dữ liệu” được nhận diện là ghi chú.'))
                            continue
                        if not name_key:
                            problems.append(dict(row=number, id='', kind='invalid', reason='Dòng có STT nhưng thiếu tên thiết bị.'))
                            continue
                        raw['department'] = group
                        if extra:
                            slug = re.sub(r'[^A-Z0-9]+', '-', normalized(group + ' ' + raw['name']).upper()).strip('-')
                            raw['id'] = 'VT-' + slug[:48] + '-' + hashlib.sha256(slug.encode()).hexdigest()[:8].upper()
                        elif 'server' in group_key or 'nas ' in group_key:
                            raw['type'] = 'NAS' if 'nas' in name_key or 'synology' in name_key else 'Máy chủ'
                            if raw['type'] == 'NAS' and str(raw.get('brand') or '').startswith('DSM '):
                                raw['os'], raw['brand'] = raw['brand'], 'Synology'
                        elif 'laptop' in group_key:
                            raw['type'] = 'Laptop'
                        else:
                            raw['type'] = 'Máy tính'
                        if group_key.startswith('may luu kho'):
                            raw['status'] = 'Ngừng sử dụng'
                        if not raw.get('status'):
                            raw['status'] = 'Đang dùng'
                        mac_value = str(raw.get('mac') or '').strip()
                        if mac_value and not re.fullmatch(r'(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}|[0-9a-fA-F]{12}', mac_value):
                            raw['note'] = '\n'.join(filter(None, (raw.get('note'), 'Nội dung cột MAC trong Excel: ' + mac_value)))
                            raw['mac'] = ''
                            notes.append(dict(row=number, reason='Nội dung cột MAC được giữ trong ghi chú vì sai định dạng MAC.'))
                    if not raw.get('id'):
                        raw['id']=re.sub(r'[^A-Z0-9_.-]','-',str(raw.get('name') or '').strip().upper())[:64]
                    kind=normalized(raw.get('type'))
                    if kind in ('','thiet bi','💻 thiet bi','pc','desktop','laptop'):
                        raw['type']='Laptop' if 'laptop' in normalized(group+' '+str(raw.get('name') or '')+' '+kind) else 'Máy tính'
                    if group and normalized(group)!='laptop' and not raw.get('department'):
                        raw['department']=group[:120]
                    status=normalized(raw.get('status'))
                    if 'hoat dong' in status:
                        raw['status']='Đang dùng'
                    if raw.get('holder') and not raw.get('assignedDate'):
                        raw['importedHolder']=raw.pop('holder')
                    specs={key:str(raw[key]).strip() for key in ('cpu','os') if raw.get(key)}
                    ram=re.fullmatch(r'\s*(\d+(?:[.,]\d+)?)\s*(?:GB)?\s*',str(raw.get('ram') or ''),re.I)
                    if ram:
                        specs['ram']=ram[1].replace(',','.')
                    if specs:
                        raw['specs']=specs
                    asset_id = str(raw.get('id') or '').strip().upper()
                    holder = normalized(raw.get('holder'))
                    if holder and people and holder not in people and len(suggestions)<100:
                        nearest=get_close_matches(holder,people, n=1, cutoff=.58)
                        if nearest:
                            suggestions.append({'row':number,'holder':str(raw['holder']),'suggestion':people[nearest[0]]})
                    serial = str(raw.get('serial') or '').strip().casefold()
                    reason = []
                    repeated = (asset_id and asset_id in seen) or (serial and serial in seen_serial)
                    if asset_id and asset_id in seen:
                        reason.append('Trùng mã trong tệp.')
                    if asset_id in existing:
                        reason.append('Mã đã có trong danh mục.')
                    if serial and serial in seen_serial:
                        reason.append('Trùng serial trong tệp.')
                    serial_matches=serial_index.get(serial, [])
                    if serial_matches:
                        reason.append('Serial đã có trong danh mục.')
                    if asset_id:
                        seen.add(asset_id)
                    if serial:
                        seen_serial.add(serial)
                    identity_matches = set().union(*(identity_index.get(key, set()) for key in identities(raw))) if inventory_sheet else set()
                    if identity_matches:
                        reason.append('Trùng tên thiết bị hoặc MAC với: ' + ', '.join(sorted(identity_matches)))
                    if inventory_sheet:
                        current_identities = identities(raw)
                        prior_rows = {seen_identities[key] for key in current_identities if key in seen_identities}
                        if prior_rows:
                            repeated = True
                            reason.append('Trùng tên thiết bị hoặc MAC với dòng: ' + ', '.join(map(str, sorted(prior_rows))))
                        for key in current_identities:
                            seen_identities.setdefault(key, number)
                    targets=set(serial_matches) | identity_matches | ({asset_id} if asset_id in existing else set())
                    target=existing.get(next(iter(targets))) if len(targets)==1 else None
                    if target and json.loads(target['data']).get('stockLot'):
                        problems.append(dict(row=number,id=asset_id,kind='duplicate',reason='Đối chiếu dòng vật tư theo số lượng tại Kho IT.'))
                        continue
                    can_update=bool(not inventory_sheet and policy=='update' and target and not target['archived'])
                    can_create=bool(not inventory_sheet and policy=='new' and asset_id in existing and not serial_matches)
                    if can_update and target['id'] in updated_targets:
                        repeated = True
                        reason.append('Tài sản đã được xử lý ở một dòng trước.')
                    if reason and (repeated or not (can_update or can_create)):
                        problems.append(dict(row=number, id=asset_id, kind='duplicate', reason=' '.join(reason)))
                        continue
                    try:
                        if can_update:
                            previous=json.loads(target['data'])
                            forbidden=('type','status','holder','assignedDate')
                            values={**previous, **{key:value for key,value in raw.items() if key not in forbidden and key != 'id'},
                                    'source':'Excel'}
                            if previous.get('locationId'):
                                values['location']=''
                            asset=validate_asset(conn,values,target['id'],previous)
                            attach_location(conn,asset,values)
                            if mode=='commit':
                                before=conn.execute('SELECT data FROM assets WHERE id=?',(target['id'],)).fetchone()[0]
                                write_asset(conn,asset)
                                changes.append((target['id'],before,conn.execute('SELECT data FROM assets WHERE id=?',(target['id'],)).fetchone()[0]))
                            updated_targets.add(target['id'])
                        elif can_create:
                            if mode=='preview':
                                validate_asset(conn,{**raw,'legacyCode':raw.get('legacyCode') or asset_id})
                            else:
                                generated=next_asset_code(conn,raw.get('type'))
                                created=insert(conn,{**raw,'id':generated,'legacyCode':raw.get('legacyCode') or asset_id,'source':'Excel'})
                                changes.append((created,None,conn.execute('SELECT data FROM assets WHERE id=?',(created,)).fetchone()[0]))
                            asset_id=generated if mode=='commit' else asset_id
                        elif mode == 'preview':
                            validate_asset(conn, raw)
                        else:
                            created=insert(conn, {**raw, 'source': 'Excel'}, order if inventory_sheet else None,
                                           None if extra or not inventory_sheet or not values[0] else int(float(values[0])))
                            changes.append((created,None,conn.execute('SELECT data FROM assets WHERE id=?',(created,)).fetchone()[0]))
                    except InputError as exc:
                        problems.append(dict(row=number, id=asset_id, kind='invalid', reason=str(exc)))
                    else:
                        imported += 1
                        if inventory_sheet or len(examples) < 10:
                            examples.append(dict(row=number, id=asset_id, name=str(raw.get('name') or ''),
                                                 department=group, type=raw.get('type'), status=raw.get('status'),
                                                 model=raw.get('model'), quantity=int(raw.get('quantity') or 1)))
                if changes:
                    run_id=conn.execute('INSERT INTO import_runs(files,actor) VALUES (?,?)',
                        (json.dumps(changes,ensure_ascii=False),g.username)).lastrowid
        except (BadZipFile, ParseError, ValueError, csv.Error) as exc:
            raise InputError('Nội dung trang tính Excel không đọc được.') from exc
        finally:
            if workbook:
                workbook.close()
        return jsonify(imported=imported, issues=problems, examples=examples, runId=run_id, suggestions=suggestions, notes=notes)

    @app.post('/api/import/<int:run_id>/undo')
    def undo_import(run_id):
        if g.role != 'admin':
            abort(403)
        with db(True) as conn:
            run=conn.execute('SELECT * FROM import_runs WHERE id=?',(run_id,)).fetchone()
            if not run:
                abort(404)
            if run['undone'] or datetime.now(timezone.utc)-datetime.fromisoformat(run['created_at']).replace(tzinfo=timezone.utc)>timedelta(hours=24):
                raise InputError('Lượt nhập đã hoàn tác hoặc quá 24 giờ.')
            changes=json.loads(run['files'])
            for asset_id,before,after in changes:
                row,_=get_asset(conn,asset_id)
                if row['archived'] or row['data']!=after:
                    raise InputError(f'{asset_id} đã thay đổi sau khi nhập.')
                if before is None and conn.execute('SELECT 1 FROM handovers WHERE asset_id=? LIMIT 1',(asset_id,)).fetchone():
                    raise InputError(f'{asset_id} có giao nhận. Không thể hoàn tác lượt nhập.')
                if before and json.loads(before).get('locationId') and not conn.execute('SELECT 1 FROM locations WHERE id=?',
                    (json.loads(before)['locationId'],)).fetchone():
                    raise InputError('Vị trí cũ của tài sản không còn tồn tại.')
            for asset_id,before,_ in reversed(changes):
                if before:
                    conn.execute('UPDATE assets SET data=? WHERE id=?',(before,asset_id))
                else:
                    conn.execute('UPDATE assets SET archived=1 WHERE id=?',(asset_id,))
            conn.execute('UPDATE import_runs SET undone=1 WHERE id=?',(run_id,))
        return jsonify(id=run_id)

    @app.get('/api/assets/<asset_id>/qr')
    def qr(asset_id):
        with db() as conn:
            row, asset = get_asset(conn, asset_id)
            if asset['type'] in DEADLINES or row['archived']:
                abort(404)
        base = public_url or request.host_url
        output = io.BytesIO()
        segno.make_qr(base.rstrip('/') + '/#tai-san/' + asset_id).save(output, kind='svg', scale=5)
        output.seek(0)
        return send_file(output, mimetype='image/svg+xml')

    @app.get('/api/assets/<asset_id>/handover/<int:record_id>/pdf')
    def pdf(asset_id, record_id):
        with db() as conn:
            _, asset = get_asset(conn, asset_id)
            row = conn.execute('SELECT * FROM handovers WHERE id=? AND asset_id=?', (record_id, asset_id)).fetchone()
        if not row:
            abort(404)
        font_paths = (Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts/arial.ttf',
                      Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'))
        font = next((path for path in font_paths if path.is_file()), None)
        if font is None:
            return jsonify(error='Máy chủ cần phông Arial hoặc DejaVu Sans để xuất PDF tiếng Việt.'), 503
        pdfmetrics.registerFont(TTFont('DocumentFont', str(font)))
        style = ParagraphStyle('Document', fontName='DocumentFont', fontSize=11, leading=17)
        heading = ParagraphStyle('Title', parent=style, fontSize=17, leading=23)
        story = [Paragraph('BIÊN BẢN BÀN GIAO THIẾT BỊ', heading), Spacer(1, 14)]
        rows = [('Mã tài sản', asset_id), ('Thiết bị', asset['name']), ('Người nhận', row['holder'])]
        if row['voided']:
            rows.insert(0, ('Trạng thái', 'Đã hủy'))
        for column, label in (('outgoing', 'giao'), ('incoming', 'trả')):
            if row[column]:
                day, condition, accessories, note = json.loads(row[column])
                rows.extend([(f'Ngày {label}', day), (f'Tình trạng khi {label}', condition),
                             (f'Phụ kiện khi {label}', accessories), (f'Ghi chú khi {label}', note)])
        story.extend(Paragraph(escape(f'{label}: {value or "—"}').replace('\n', '<br/>'), style) for label, value in rows)
        story.extend([Spacer(1, 28), Paragraph('Người bàn giao                                    Người nhận', style)])
        output = io.BytesIO()
        SimpleDocTemplate(output, pagesize=A4).build(story)
        output.seek(0)
        return send_file(output, download_name=f'{asset_id}-bien-ban-{record_id}.pdf', as_attachment=True)

    def refresh_reminders():
        now = today()
        with db(True) as conn:
            rows = conn.execute('SELECT data FROM assets WHERE archived=0')
            counts = {str(limit): 0 for limit in current_settings(conn)['reminderDays']}
            for row in rows:
                expiry = present(json.loads(row['data']))['expiry']
                if expiry:
                    days = (date.fromisoformat(expiry) - now).days
                    for limit in counts:
                        counts[limit] += 0 <= days <= int(limit)
            for row in conn.execute('SELECT expires FROM deadline_records WHERE deleted=0 AND handled=0'):
                days=(date.fromisoformat(row['expires'])-now).days
                for limit in counts:
                    counts[limit] += 0 <= days <= int(limit)
            conn.execute("INSERT OR REPLACE INTO settings VALUES ('reminders', ?)",
                         (json.dumps({'date': now.isoformat(), 'counts': counts}),))

    return app, refresh_reminders


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8091)
    parser.add_argument('--public-url', help='Địa chỉ HTTPS khi triển khai sau reverse proxy.')
    parser.add_argument('--add-samples', action='store_true', help='Thêm ba hồ sơ giả nếu các mã mẫu chưa có.')
    parser.add_argument('--import-issue-history', type=Path, metavar='XLSX',
                        help='Nhập lịch sử cấp phát Excel trên máy chủ, giữ nguyên tồn kho.')
    parser.add_argument('--purge-sample-assets', nargs='+', metavar='MÃ',
                        help='Sao lưu rồi xóa vĩnh viễn các mã hồ sơ mẫu đã xác nhận.')
    parser.add_argument('--asset-code-format', default=DEFAULT_ASSET_CODE_FORMAT,
                        help='Mẫu mã mới với các biến {LOẠI}, {YYYYMM}, {STT}.')
    args = parser.parse_args()
    if args.public_url and not re.fullmatch(r'https://[A-Za-z0-9.-]+(?::\d+)?/?', args.public_url):
        parser.error('--public-url cần là địa chỉ HTTPS ở thư mục gốc.')
    try:
        if sum(bool(option) for option in (args.import_issue_history, args.add_samples, args.purge_sample_assets)) > 1:
            parser.error('Chỉ chọn một thao tác bảo trì mỗi lần.')
        rows = read_issue_history(args.import_issue_history) if args.import_issue_history else None
        app, refresh = create_app(public_url=args.public_url, asset_code_format=args.asset_code_format)
    except (ValueError, InputError, OSError, BadZipFile, InvalidFileException) as exc:
        parser.error(str(exc))
    if rows is not None:
        print(json.dumps(app.config['IMPORT_ISSUE_HISTORY'](rows)))
        raise SystemExit(0)
    if args.purge_sample_assets:
        try:
            print(json.dumps(app.config['PURGE_SAMPLE_ASSETS'](list(dict.fromkeys(args.purge_sample_assets)))))
        except InputError as exc:
            parser.error(str(exc))
        raise SystemExit(0)
    if args.add_samples:
        app.config['ADD_SAMPLES']()
        refresh()
        raise SystemExit(0)
    refresh()
    scheduler = BackgroundScheduler(timezone=VIETNAM)
    scheduler.add_job(app.config['NIGHTLY_JOB'], 'cron', hour=0, minute=5)
    scheduler.start()
    print(f'IT Support Demo: http://127.0.0.1:{args.port}', flush=True)
    serve(app, host='127.0.0.1', port=args.port)
