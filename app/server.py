"""Kids Health Log - minimal self-contained server (Python standard library + SQLite).

Author: chsanleo@gmail.com

All data lives in DATA_DIR: kids.db (SQLite) and attachments/.
The only outbound call is the optional medicine-leaflet lookup on cima.aemps.es (Spanish medicines
agency). It runs only when the user presses "Find in CIMA" and can be switched off in
config/settings.json ("leaflets" > "cima_lookup": false).
"""
import base64
import csv
import hmac
import io
import json
import mimetypes
import os
import re
import shutil
import sqlite3
import sys
import urllib.error
import urllib.request
from datetime import date, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlencode, urlparse

DATA_DIR = os.environ.get("DATA_DIR", os.path.join(os.path.dirname(__file__), "..", "data"))
STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
CONFIG_DEFAULTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config_defaults")
CONFIG_DIR = os.environ.get("CONFIG_DIR", os.path.join(os.path.dirname(__file__), "..", "config"))
APP_USER = os.environ.get("APP_USER", "family")
APP_PASSWORD = os.environ.get("APP_PASSWORD", "")
PORT = int(os.environ.get("PORT", "8080"))
SCHEMA_VERSION = 6
MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024
ATTACHMENT_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp",
                    "image/gif": ".gif", "application/pdf": ".pdf"}

EVENT_CATEGORIES = ("checkup|doctor_visit|emergency|illness|fever|stomach|respiratory|rash|injury|"
                    "tooth|allergy|milestone|medication|dental|vision|hearing|absence|other")
DOCUMENT_TYPES = "passport|id_card|visa|health_card|ehic|insurance|birth_certificate|other"
ALLERGENS = ("gluten|crustaceans|eggs|fish|peanuts|soybeans|milk|nuts|celery|mustard|sesame|"
             "sulphites|lupin|molluscs")
MEDICINE_FORMS = "syrup|drops|tablet|sachet|suppository|cream|spray|inhaler|solution|device|other"

# Field types: text, date, time, num, int, enum:<a|b|c>.  (type, required)
RESOURCES = {
    "children": {
        "fields": {
            "name": ("text", True), "sex": ("enum:male|female", True),
            "birth_date": ("date", True), "color": ("text", False),
            "blood_type": ("text", False), "allergies": ("text", False), "notes": ("text", False),
            "health_card": ("text", False), "paediatrician": ("text", False), "health_centre": ("text", False),
        },
        "order": "birth_date, id",
    },
    "measurements": {
        "fields": {
            "child_id": ("int", True), "date": ("date", True), "weight_kg": ("num", False),
            "height_cm": ("num", False), "head_cm": ("num", False), "notes": ("text", False),
        },
        "order": "date, id",
    },
    "fever_readings": {
        "fields": {
            "child_id": ("int", True), "date": ("date", True), "time": ("time", True),
            "temperature_c": ("num", False), "medication": ("text", False),
            "dose": ("text", False), "notes": ("text", False),
        },
        "order": "date, time, id",
    },
    "vaccines": {
        "fields": {
            "child_id": ("int", True), "date": ("date", True), "vaccine": ("text", True),
            "dose": ("text", False), "status": ("enum:given|scheduled", True),
            "lot": ("text", False), "place": ("text", False), "notes": ("text", False),
        },
        "order": "date, id",
    },
    # Shown as "Events" in the UI. Table name kept for backward compatibility.
    "notes": {
        "fields": {
            "child_id": ("int", True), "date": ("date", True), "time": ("time", False),
            "end_date": ("date", False), "category": (f"enum:{EVENT_CATEGORIES}", True),
            "title": ("text", True), "text": ("text", False),
        },
        "order": "date, time, id",
    },
    # Named kits: home, car, grandparents... Every medicine or supply belongs to one.
    "kits": {
        "fields": {"name": ("text", True), "notes": ("text", False)},
        "order": "id",
    },
    "medicines": {
        "fields": {
            "name": ("text", True), "category": ("enum:medicine|supply", False), "kit_id": ("int", False),
            "active_ingredient": ("text", False),
            "form": (f"enum:{MEDICINE_FORMS}", False), "strength": ("text", False),
            "quantity": ("num", False), "unit": ("text", False),
            "expiry_date": ("date", False), "opened_date": ("date", False),
            "use_within_days": ("int", False), "location": ("text", False),
            "child_id": ("int", False), "kit_item": ("text", False), "notes": ("text", False),
        },
        "order": "expiry_date IS NULL, expiry_date, name, id",
    },
    "reminders": {
        "fields": {
            "title": ("text", True), "text": ("text", False), "child_id": ("int", False),
            "show_from": ("date", True), "show_time": ("time", False), "due_date": ("date", False),
            "repeat": ("enum:none|weekly|monthly|yearly", True), "done_at": ("date", False),
        },
        "order": "done_at IS NOT NULL, COALESCE(due_date, show_from), id",
    },
    "treatments": {
        "fields": {
            "child_id": ("int", True), "medicine": ("text", True), "medicine_id": ("int", False),
            "dose": ("text", False), "interval_hours": ("num", True), "start_date": ("date", True),
            "start_time": ("time", True), "duration_days": ("num", False), "reason": ("text", False),
            "stopped_on": ("date", False), "notes": ("text", False),
        },
        "order": "stopped_on IS NOT NULL, start_date DESC, id",
    },
    "treatment_doses": {
        "fields": {"treatment_id": ("int", True), "date": ("date", True), "time": ("time", True), "note": ("text", False)},
        "order": "date, time, id",
    },
    "foods": {
        "fields": {
            "child_id": ("int", True), "date": ("date", True), "food": ("text", True),
            "allergen": (f"enum:{ALLERGENS}", False),
            "reaction": ("enum:none|mild|moderate|severe", True), "reaction_notes": ("text", False),
            "notes": ("text", False),
        },
        "order": "date, id",
    },
    "documents": {
        "fields": {
            "child_id": ("int", False), "doc_type": (f"enum:{DOCUMENT_TYPES}", True), "holder": ("text", False),
            "number": ("text", False), "issued_on": ("date", False), "expiry_date": ("date", False),
            "issuer": ("text", False), "notes": ("text", False),
        },
        "order": "expiry_date IS NULL, expiry_date, id",
    },
    # Medicine leaflets (package inserts): a dose summary plus the leaflet PDF or photos as attachments.
    "leaflets": {
        "fields": {
            "name": ("text", True), "active_ingredient": ("text", False), "nregistro": ("text", False),
            "dosing": ("text", False), "notes": ("text", False), "source_url": ("text", False),
        },
        "order": "name COLLATE NOCASE, id",
    },
    # Automatic alerts (expired medicine, vaccine due...) hidden by the user until a date.
    "dismissals": {
        "fields": {"key": ("text", True), "until": ("date", True)},
        "order": "id",
    },
}
DATED_RESOURCES = ["measurements", "fever_readings", "vaccines", "notes", "foods"]
# Resources that can hold attachments (photos, PDFs).
CHILD_RESOURCES = ["measurements", "fever_readings", "vaccines", "notes", "medicines", "reminders",
                   "treatments", "foods", "documents", "leaflets"]

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS children (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, sex TEXT NOT NULL CHECK (sex IN ('male','female')),
    birth_date TEXT NOT NULL, color TEXT, blood_type TEXT, allergies TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS measurements (
    id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    date TEXT NOT NULL, weight_kg REAL, height_cm REAL, head_cm REAL, notes TEXT);
CREATE TABLE IF NOT EXISTS fever_readings (
    id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    date TEXT NOT NULL, time TEXT NOT NULL, temperature_c REAL, medication TEXT, dose TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS vaccines (
    id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    date TEXT NOT NULL, vaccine TEXT NOT NULL, dose TEXT, status TEXT NOT NULL DEFAULT 'given',
    lot TEXT, place TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    date TEXT NOT NULL, category TEXT NOT NULL, title TEXT NOT NULL, text TEXT);
CREATE TABLE IF NOT EXISTS kits (id INTEGER PRIMARY KEY, name TEXT NOT NULL, notes TEXT);
CREATE TABLE IF NOT EXISTS medicines (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, active_ingredient TEXT, form TEXT, strength TEXT,
    quantity REAL, unit TEXT, expiry_date TEXT, opened_date TEXT, use_within_days INTEGER,
    location TEXT, child_id INTEGER REFERENCES children(id) ON DELETE SET NULL, kit_item TEXT, notes TEXT,
    category TEXT NOT NULL DEFAULT 'medicine', kit_id INTEGER REFERENCES kits(id));
CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, text TEXT,
    child_id INTEGER REFERENCES children(id) ON DELETE SET NULL,
    show_from TEXT NOT NULL, due_date TEXT, repeat TEXT NOT NULL DEFAULT 'none', done_at TEXT);
CREATE TABLE IF NOT EXISTS treatments (
    id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    medicine TEXT NOT NULL, medicine_id INTEGER REFERENCES medicines(id) ON DELETE SET NULL, dose TEXT,
    interval_hours REAL NOT NULL, start_date TEXT NOT NULL, start_time TEXT NOT NULL, duration_days REAL,
    reason TEXT, stopped_on TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS treatment_doses (
    id INTEGER PRIMARY KEY, treatment_id INTEGER NOT NULL REFERENCES treatments(id) ON DELETE CASCADE,
    date TEXT NOT NULL, time TEXT NOT NULL, note TEXT);
CREATE TABLE IF NOT EXISTS foods (
    id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    date TEXT NOT NULL, food TEXT NOT NULL, allergen TEXT, reaction TEXT NOT NULL DEFAULT 'none',
    reaction_notes TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY, child_id INTEGER REFERENCES children(id) ON DELETE SET NULL,
    doc_type TEXT NOT NULL, holder TEXT, number TEXT, issued_on TEXT, expiry_date TEXT, issuer TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS leaflets (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, active_ingredient TEXT, nregistro TEXT,
    dosing TEXT, notes TEXT, source_url TEXT);
CREATE TABLE IF NOT EXISTS dismissals (id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, until TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attachments (
    id INTEGER PRIMARY KEY, resource TEXT NOT NULL, row_id INTEGER NOT NULL, filename TEXT NOT NULL,
    mime TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_meas_child ON measurements(child_id, date);
CREATE INDEX IF NOT EXISTS idx_fever_child ON fever_readings(child_id, date);
CREATE INDEX IF NOT EXISTS idx_vacc_child ON vaccines(child_id, date);
CREATE INDEX IF NOT EXISTS idx_notes_child ON notes(child_id, date);
CREATE INDEX IF NOT EXISTS idx_att_row ON attachments(resource, row_id);
"""

TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
# Accepted ways of typing a time: "9", "09", "9h", "9:5", "9:05", "905", "0905", "21.30". Missing minutes = 00.
TIME_LOOSE_RE = re.compile(r"^(\d{1,2})(?:\s*[:.h]\s*(\d{1,2})?)?$|^(\d{1,2})(\d{2})$")
SUPPLY_KIT_ITEMS = ("thermometer", "plasters", "gauze_tape", "saline")


def normalize_time(value):
    """Return HH:MM from a loosely typed time, or raise ValueError."""
    text = str(value).strip().lower()
    m = TIME_LOOSE_RE.match(text)
    if not m:
        raise ValueError(value)
    hours = int(m.group(1) if m.group(1) is not None else m.group(3))
    minutes = int(m.group(2) or 0) if m.group(1) is not None else int(m.group(4))
    if hours > 23 or minutes > 59:
        raise ValueError(value)
    return f"{hours:02d}:{minutes:02d}"


class ValidationError(Exception):
    pass


def db_path():
    return os.path.join(DATA_DIR, "kids.db")


def attachments_dir():
    return os.path.join(DATA_DIR, "attachments")


def connect():
    conn = sqlite3.connect(db_path(), timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def migrate(conn):
    """Bring an older database up to SCHEMA_VERSION without losing data."""
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(notes)")}
    if "time" not in cols:
        conn.execute("ALTER TABLE notes ADD COLUMN time TEXT")
    if "end_date" not in cols:
        conn.execute("ALTER TABLE notes ADD COLUMN end_date TEXT")
    rem_cols = {r["name"] for r in conn.execute("PRAGMA table_info(reminders)")}
    if "show_time" not in rem_cols:
        conn.execute("ALTER TABLE reminders ADD COLUMN show_time TEXT")
    child_cols = {r["name"] for r in conn.execute("PRAGMA table_info(children)")}
    for col in ("health_card", "paediatrician", "health_centre"):
        if col not in child_cols:
            conn.execute(f"ALTER TABLE children ADD COLUMN {col} TEXT")
    med_cols = {r["name"] for r in conn.execute("PRAGMA table_info(medicines)")}
    if "category" not in med_cols:
        conn.execute("ALTER TABLE medicines ADD COLUMN category TEXT NOT NULL DEFAULT 'medicine'")
        conn.execute(f"UPDATE medicines SET category = 'supply' WHERE form = 'device' OR kit_item IN "
                     f"({','.join('?' for _ in SUPPLY_KIT_ITEMS)})", SUPPLY_KIT_ITEMS)
    if "kit_id" not in med_cols:
        conn.execute("ALTER TABLE medicines ADD COLUMN kit_id INTEGER REFERENCES kits(id)")
    ensure_default_kit(conn)
    conn.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', ?)",
                 (str(SCHEMA_VERSION),))


def ensure_default_kit(conn):
    """There is always at least one kit; items without a kit go to the first one."""
    row = conn.execute("SELECT id FROM kits ORDER BY id LIMIT 1").fetchone()
    kit_id = row["id"] if row else conn.execute("INSERT INTO kits(name) VALUES ('Home')").lastrowid
    conn.execute("UPDATE medicines SET kit_id = ? WHERE kit_id IS NULL OR kit_id NOT IN (SELECT id FROM kits)", (kit_id,))
    return kit_id


# ---- records cannot be dated before the child was born --------------------------------------
CHILD_DATE_FIELDS = {
    "measurements": ["date"], "fever_readings": ["date"], "vaccines": ["date"],
    "notes": ["date", "end_date"], "foods": ["date"], "treatments": ["start_date"],
}


def check_birth_dates(conn, resource, row):
    """Raise ValidationError when a child's record is dated before the child's birth date."""
    if resource == "treatment_doses":
        t = conn.execute("SELECT child_id FROM treatments WHERE id = ?", (row.get("treatment_id"),)).fetchone()
        child_id, fields = (t["child_id"] if t else None), ["date"]
    elif resource in CHILD_DATE_FIELDS:
        child_id, fields = row.get("child_id"), CHILD_DATE_FIELDS[resource]
    elif resource == "children" and row.get("id") is not None:
        earliest = []
        for res, cols in CHILD_DATE_FIELDS.items():
            for col in cols:
                r = conn.execute(f"SELECT MIN({col}) AS d FROM {res} WHERE child_id = ?", (row["id"],)).fetchone()
                if r["d"]:
                    earliest.append(r["d"])
        r = conn.execute("SELECT MIN(d.date) AS d FROM treatment_doses d JOIN treatments t ON t.id = d.treatment_id "
                         "WHERE t.child_id = ?", (row["id"],)).fetchone()
        if r["d"]:
            earliest.append(r["d"])
        if earliest and min(earliest) < row["birth_date"]:
            raise ValidationError(f"There are records dated {min(earliest)}, before the new birth date "
                                  f"{row['birth_date']}. Correct those records first.")
        return
    else:
        return
    if child_id is None:
        return
    child = conn.execute("SELECT name, birth_date FROM children WHERE id = ?", (child_id,)).fetchone()
    if not child:
        return
    for col in fields:
        if row.get(col) and row[col] < child["birth_date"]:
            raise ValidationError(f"The date {row[col]} is before {child['name']}'s birth date ({child['birth_date']}).")


# ---- editable configuration (CONFIG_DIR/*.json) ------------------------------------------
def init_config():
    """Copy every default config file that is missing in CONFIG_DIR. Existing files are never overwritten."""
    os.makedirs(CONFIG_DIR, exist_ok=True)
    for name in sorted(os.listdir(CONFIG_DEFAULTS_DIR)):
        target = os.path.join(CONFIG_DIR, name)
        if name.endswith(".json") and not os.path.exists(target):
            shutil.copyfile(os.path.join(CONFIG_DEFAULTS_DIR, name), target)


def _read_json(path):
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, dict):
        raise ValueError("the file must contain a JSON object { ... }")
    return data


def load_config():
    """Merge the top-level keys of all config files. Keys starting with '_' are comments.

    A file that cannot be read falls back to its default copy and is reported in 'errors',
    so a typo never stops the app.
    """
    merged, errors, sources = {}, [], {}
    names = sorted(set(n for n in os.listdir(CONFIG_DEFAULTS_DIR) if n.endswith(".json")) |
                   set(n for n in (os.listdir(CONFIG_DIR) if os.path.isdir(CONFIG_DIR) else []) if n.endswith(".json")))
    for name in names:
        user_path = os.path.join(CONFIG_DIR, name)
        default_path = os.path.join(CONFIG_DEFAULTS_DIR, name)
        data = None
        if os.path.exists(user_path):
            try:
                data = _read_json(user_path)
            except json.JSONDecodeError as exc:
                errors.append({"file": name, "error": f"line {exc.lineno}, column {exc.colno}: {exc.msg}; using the default values"})
            except (OSError, ValueError, UnicodeDecodeError) as exc:
                errors.append({"file": name, "error": f"{exc}; using the default values"})
        if data is None and os.path.exists(default_path):
            data = _read_json(default_path)
        for key, value in (data or {}).items():
            if key.startswith("_"):
                continue
            if key in merged:
                errors.append({"file": name, "error": f"key '{key}' is already defined in {sources[key]}; ignored here"})
                continue
            merged[key], sources[key] = value, name
    return {"config": merged, "errors": errors, "files": names}


def protect_data_dir():
    """Write a .gitignore inside DATA_DIR so Git never picks up personal data, even without the root .gitignore."""
    path = os.path.join(DATA_DIR, ".gitignore")
    if not os.path.exists(path):
        with open(path, "w", encoding="utf-8") as fh:
            fh.write("# Personal health data: never commit anything in this folder.\n*\n")


def init_db():
    os.makedirs(attachments_dir(), exist_ok=True)
    protect_data_dir()
    with connect() as conn:
        conn.executescript(SCHEMA_SQL)
        migrate(conn)


def validate(resource, payload, partial=False):
    """Return a clean dict of column -> value, raising ValidationError on bad input."""
    if not isinstance(payload, dict):
        raise ValidationError("Body must be a JSON object")
    spec = RESOURCES[resource]["fields"]
    clean = {}
    for field, (ftype, required) in spec.items():
        if field not in payload:
            if required and not partial:
                raise ValidationError(f"Missing required field: {field}")
            continue
        value = payload[field]
        if value is None or (isinstance(value, str) and value.strip() == ""):
            if required:
                raise ValidationError(f"Field cannot be empty: {field}")
            clean[field] = None
            continue
        try:
            if ftype == "text":
                value = str(value).strip()[:4000]
            elif ftype == "date":
                value = date.fromisoformat(str(value)).isoformat()
            elif ftype == "time":
                value = normalize_time(value)
            elif ftype == "num":
                value = float(value)
                if value < 0 or value > 100000:
                    raise ValueError
            elif ftype == "int":
                value = int(value)
                if value < 0:
                    raise ValueError
            elif ftype.startswith("enum:"):
                if value not in ftype[5:].split("|"):
                    raise ValueError
        except (TypeError, ValueError):
            raise ValidationError(f"Invalid value for {field}: {payload[field]!r}")
        clean[field] = value
    if resource == "measurements" and not partial:
        if all(clean.get(k) is None for k in ("weight_kg", "height_cm", "head_cm")):
            raise ValidationError("At least one of weight_kg, height_cm, head_cm is required")
    if resource == "fever_readings" and not partial:
        if clean.get("temperature_c") is None and not clean.get("medication") and not clean.get("notes"):
            raise ValidationError("Add a temperature, a medication or a note")
    if clean.get("temperature_c") is not None and not 30 <= clean["temperature_c"] <= 45:
        raise ValidationError("temperature_c must be between 30 and 45")
    if resource == "notes" and clean.get("end_date") and clean.get("date") and clean["end_date"] < clean["date"]:
        raise ValidationError("end_date cannot be before date")
    if resource == "treatments" and clean.get("interval_hours") is not None and not 0.25 <= clean["interval_hours"] <= 168:
        raise ValidationError("interval_hours must be between 0.25 and 168")
    if resource == "documents" and clean.get("issued_on") and clean.get("expiry_date") and clean["expiry_date"] < clean["issued_on"]:
        raise ValidationError("expiry_date cannot be before issued_on")
    if resource == "reminders" and clean.get("due_date") and clean.get("show_from") and clean["due_date"] < clean["show_from"]:
        raise ValidationError("due_date cannot be before show_from")
    return clean


def rows_to_list(rows):
    return [dict(r) for r in rows]


def list_rows(conn, resource, query):
    sql = f"SELECT * FROM {resource}"
    where, args = [], []
    fields = RESOURCES[resource]["fields"]
    for key in ("child_id", "treatment_id"):
        if key in fields and key in query:
            where.append(f"{key} = ?")
            args.append(int(query[key][0]))
    if resource in DATED_RESOURCES:
        if "from" in query:
            where.append("COALESCE(end_date, date) >= ?" if resource == "notes" else "date >= ?")
            args.append(date.fromisoformat(query["from"][0]).isoformat())
        if "to" in query:
            where.append("date <= ?")
            args.append(date.fromisoformat(query["to"][0]).isoformat())
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY " + RESOURCES[resource]["order"]
    return rows_to_list(conn.execute(sql, args).fetchall())


def insert_row(conn, resource, clean, row_id=None):
    cols = list(clean.keys())
    values = [clean[c] for c in cols]
    if row_id is not None:
        cols, values = ["id"] + cols, [row_id] + values
    placeholders = ",".join("?" for _ in cols)
    cur = conn.execute(f"INSERT INTO {resource} ({','.join(cols)}) VALUES ({placeholders})", values)
    return cur.lastrowid


# ---- attachments ---------------------------------------------------------------------------
def attachment_file(att):
    return os.path.join(attachments_dir(), f"{att['id']}{ATTACHMENT_TYPES.get(att['mime'], '.bin')}")


def save_attachment(conn, resource, row_id, filename, mime, body, att_id=None):
    if resource not in CHILD_RESOURCES:
        raise ValidationError("Attachments are not allowed on this resource")
    if mime not in ATTACHMENT_TYPES:
        raise ValidationError("Only PNG, JPEG, WEBP, GIF images and PDF files are allowed")
    if not body or len(body) > MAX_ATTACHMENT_BYTES:
        raise ValidationError("File is empty or larger than 15 MB")
    if not conn.execute(f"SELECT 1 FROM {resource} WHERE id = ?", (row_id,)).fetchone():
        raise ValidationError("The record to attach to does not exist")
    name = re.sub(r"[^\w.\- ]", "_", os.path.basename(filename or "file"))[:120] or "file"
    created = datetime.now().isoformat(timespec="seconds")
    cols = "resource, row_id, filename, mime, size, created_at"
    vals = [resource, row_id, name, mime, len(body), created]
    if att_id is not None:
        cols, vals = "id, " + cols, [att_id] + vals
    cur = conn.execute(f"INSERT INTO attachments ({cols}) VALUES ({','.join('?' for _ in vals)})", vals)
    att = dict(conn.execute("SELECT * FROM attachments WHERE id = ?", (cur.lastrowid,)).fetchone())
    tmp = attachment_file(att) + ".tmp"
    with open(tmp, "wb") as fh:
        fh.write(body)
    os.replace(tmp, attachment_file(att))
    return att


def delete_attachment(conn, att):
    conn.execute("DELETE FROM attachments WHERE id = ?", (att["id"],))
    try:
        os.remove(attachment_file(att))
    except FileNotFoundError:
        pass


def cleanup_orphan_attachments(conn):
    """Remove attachments whose parent record no longer exists (e.g. after deleting a child)."""
    removed = 0
    for att in rows_to_list(conn.execute("SELECT * FROM attachments").fetchall()):
        if att["resource"] not in CHILD_RESOURCES or not conn.execute(
                f"SELECT 1 FROM {att['resource']} WHERE id = ?", (att["row_id"],)).fetchone():
            delete_attachment(conn, att)
            removed += 1
    return removed


# ---- rename a medicine everywhere (fix a typo once) --------------------------------------------
MEDICINE_NAME_COLUMNS = (("fever_readings", "medication"), ("treatments", "medicine"),
                         ("medicines", "name"), ("leaflets", "name"))


def rename_medicine(conn, payload):
    """Replace one exact medicine name by another in every table that stores it. Returns counts."""
    if not isinstance(payload, dict):
        raise ValidationError("Body must be a JSON object")
    old = str(payload.get("from") or "").strip()
    new = str(payload.get("to") or "").strip()[:4000]
    if not old or not new:
        raise ValidationError("Both the current name and the new name are needed")
    if old == new:
        raise ValidationError("The new name is the same as the current one")
    counts = {}
    for table, column in MEDICINE_NAME_COLUMNS:
        cur = conn.execute(f"UPDATE {table} SET {column} = ? WHERE TRIM({column}) = ?", (new, old))
        counts[table] = cur.rowcount
    if not any(counts.values()):
        raise ValidationError(f"No record uses the name {old!r}")
    return {"from": old, "to": new, "updated": counts}


# ---- medicine leaflets from CIMA (cima.aemps.es), only on user request -----------------------
CIMA_HOST = "cima.aemps.es"
CIMA_API = f"https://{CIMA_HOST}/cima/rest/"
CIMA_TIMEOUT_S = 20
CIMA_LEAFLET_DOC_TYPE = 2          # in CIMA "docs": 1 = summary of product characteristics, 2 = package leaflet
NREGISTRO_RE = re.compile(r"^[0-9A-Za-z][0-9A-Za-z/\-]{0,29}$")   # letters, digits, "/" and "-"; no dots


class CimaUnavailable(Exception):
    pass


class _SameHostRedirect(urllib.request.HTTPRedirectHandler):
    """Follow redirects only inside cima.aemps.es over HTTPS."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_cima_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def check_cima_url(url):
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname != CIMA_HOST:
        raise ValidationError(f"Refusing to download from outside {CIMA_HOST}: {url}")


def cima_enabled():
    settings = load_config()["config"].get("settings") or {}
    return bool((settings.get("leaflets") or {}).get("cima_lookup", True))


def cima_get(url, limit):
    """GET a CIMA URL and return the body. Raises CimaUnavailable on any network problem."""
    check_cima_url(url)
    opener = urllib.request.build_opener(_SameHostRedirect)
    req = urllib.request.Request(url, headers={"User-Agent": "kids-health-log", "Accept": "*/*"})
    try:
        with opener.open(req, timeout=CIMA_TIMEOUT_S) as resp:
            body = resp.read(limit + 1)
    except ValidationError:
        raise
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise CimaUnavailable(f"Could not reach {CIMA_HOST} ({exc}). Check the internet connection, "
                              "or download the leaflet yourself and attach it.") from exc
    if len(body) > limit:
        raise ValidationError(f"The file from {CIMA_HOST} is larger than {limit // (1024 * 1024)} MB")
    return body


def cima_summary(item):
    """Keep only what the app shows from one CIMA medicine record."""
    leaflet = next((d for d in item.get("docs") or [] if d.get("tipo") == CIMA_LEAFLET_DOC_TYPE), {})
    return {"nregistro": str(item.get("nregistro", "")), "name": item.get("nombre", ""),
            "holder": item.get("labtitular", ""), "marketed": bool(item.get("comerc")),
            "leaflet_pdf": leaflet.get("url"), "leaflet_html": leaflet.get("urlHtml")}


def cima_search(name):
    name = (name or "").strip()
    if len(name) < 3:
        raise ValidationError("Type at least 3 letters of the medicine name")
    body = cima_get(CIMA_API + "medicamentos?" + urlencode({"nombre": name}), 5 * 1024 * 1024)
    try:
        results = json.loads(body).get("resultados") or []
    except (json.JSONDecodeError, AttributeError) as exc:
        raise CimaUnavailable(f"Unexpected answer from {CIMA_HOST}") from exc
    found = [cima_summary(r) for r in results[:50]]
    found.sort(key=lambda r: (not r["marketed"], r["name"]))
    return {"query": name, "total": len(results), "results": found}


def cima_leaflet_pdf(nregistro):
    """Return (summary, pdf_bytes) for one CIMA registration number."""
    if not NREGISTRO_RE.match(nregistro or ""):
        raise ValidationError("Invalid CIMA registration number")
    body = cima_get(CIMA_API + "medicamento?" + urlencode({"nregistro": nregistro}), 5 * 1024 * 1024)
    try:
        summary = cima_summary(json.loads(body))
    except (json.JSONDecodeError, AttributeError) as exc:
        raise CimaUnavailable(f"Unexpected answer from {CIMA_HOST}") from exc
    if not summary["leaflet_pdf"]:
        raise ValidationError("CIMA has no leaflet PDF for this medicine")
    pdf = cima_get(summary["leaflet_pdf"], MAX_ATTACHMENT_BYTES)
    if not pdf.startswith(b"%PDF"):
        raise CimaUnavailable(f"{CIMA_HOST} did not return a PDF")
    return summary, pdf


# ---- backup --------------------------------------------------------------------------------
def export_all(conn, include_files=True):
    data = {"app": "kids-health-log", "schema_version": SCHEMA_VERSION,
            "exported_at": datetime.now().isoformat(timespec="seconds")}
    for resource in RESOURCES:
        data[resource] = rows_to_list(conn.execute(f"SELECT * FROM {resource} ORDER BY id").fetchall())
    atts = rows_to_list(conn.execute("SELECT * FROM attachments ORDER BY id").fetchall())
    if include_files:
        for att in atts:
            try:
                with open(attachment_file(att), "rb") as fh:
                    att["content_base64"] = base64.b64encode(fh.read()).decode("ascii")
            except FileNotFoundError:
                att["content_base64"] = None
    data["attachments"] = atts
    return data


def import_all(conn, data):
    """Replace all data with the content of a previous export. Runs in one transaction."""
    if not isinstance(data, dict) or data.get("app") != "kids-health-log":
        raise ValidationError("Not a kids-health-log export file")
    for att in rows_to_list(conn.execute("SELECT * FROM attachments").fetchall()):
        delete_attachment(conn, att)
    for resource in reversed(list(RESOURCES)):
        conn.execute(f"DELETE FROM {resource}")
    counts = {}
    for resource in RESOURCES:
        items = data.get(resource, [])   # older exports lack newer tables
        for item in items:
            if resource == "medicines" and not item.get("category"):   # backups older than kits/supplies
                item = {**item, "category": "supply" if item.get("form") == "device" or item.get("kit_item") in SUPPLY_KIT_ITEMS else "medicine"}
            insert_row(conn, resource, validate(resource, item), row_id=int(item["id"]))
        counts[resource] = len(items)
    restored = 0
    for att in data.get("attachments", []):
        if att.get("content_base64"):
            save_attachment(conn, att["resource"], int(att["row_id"]), att["filename"], att["mime"],
                            base64.b64decode(att["content_base64"]), att_id=int(att["id"]))
            restored += 1
    counts["attachments"] = restored
    ensure_default_kit(conn)
    return counts


class Handler(BaseHTTPRequestHandler):
    server_version = "KidsHealthLog/2.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.log_date_time_string(), fmt % args))

    # ---- helpers -------------------------------------------------------
    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_bytes(status, body, "application/json; charset=utf-8", no_store=True)

    def send_bytes(self, status, body, ctype, filename=None, inline=False, no_store=False):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        if no_store:
            self.send_header("Cache-Control", "no-store")
        if filename:
            disp = "inline" if inline else "attachment"
            self.send_header("Content-Disposition", f'{disp}; filename="{filename}"')
        self.end_headers()
        self.wfile.write(body)

    def read_body(self, limit):
        length = int(self.headers.get("Content-Length") or 0)
        if length > limit:
            raise ValidationError("Request too large")
        return self.rfile.read(length) if length else b""

    def read_json(self):
        raw = self.read_body(400 * 1024 * 1024)
        try:
            return json.loads(raw.decode("utf-8") or "null")
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ValidationError("Invalid JSON")

    def authorized(self):
        if not APP_PASSWORD:
            return True
        header = self.headers.get("Authorization", "")
        if not header.startswith("Basic "):
            return False
        try:
            user, _, password = base64.b64decode(header[6:]).decode("utf-8").partition(":")
        except Exception:
            return False
        return hmac.compare_digest(user, APP_USER) and hmac.compare_digest(password, APP_PASSWORD)

    def require_auth(self):
        self.send_response(401)
        self.send_header("WWW-Authenticate", 'Basic realm="Kids Health Log"')
        self.send_header("Content-Length", "0")
        self.end_headers()

    # ---- routing -------------------------------------------------------
    def handle_any(self, method):
        url = urlparse(self.path)
        if url.path == "/api/health" and method == "GET":
            return self.send_json(200, {"status": "ok"})   # no data, used by the Docker health check
        if not self.authorized():
            return self.require_auth()
        parts = [p for p in url.path.split("/") if p]
        try:
            if not parts or parts[0] != "api":
                if method != "GET":
                    return self.send_json(405, {"error": "Method not allowed"})
                return self.serve_static(url.path)
            return self.handle_api(method, parts[1:], parse_qs(url.query))
        except ValidationError as exc:
            return self.send_json(400, {"error": str(exc)})
        except sqlite3.IntegrityError as exc:
            return self.send_json(400, {"error": f"Database constraint failed: {exc}"})
        except ValueError as exc:
            return self.send_json(400, {"error": f"Bad request: {exc}"})

    def handle_attachments(self, method, parts, query):
        result, file_out = None, None
        conn = connect()
        try:
            with conn:
                if method == "GET" and not parts:
                    sql, args = "SELECT * FROM attachments", []
                    if "resource" in query:
                        sql += " WHERE resource = ?"
                        args.append(query["resource"][0])
                        if "row_id" in query:
                            sql += " AND row_id = ?"
                            args.append(int(query["row_id"][0]))
                    result = (200, rows_to_list(conn.execute(sql + " ORDER BY id", args).fetchall()))
                elif method == "POST" and not parts:
                    resource = query.get("resource", [""])[0]
                    row_id = int(query.get("row_id", ["0"])[0])
                    mime = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
                    filename = unquote(self.headers.get("X-Filename") or "file")
                    body = self.read_body(MAX_ATTACHMENT_BYTES)
                    result = (201, save_attachment(conn, resource, row_id, filename, mime, body))
                elif parts:
                    row = conn.execute("SELECT * FROM attachments WHERE id = ?", (int(parts[0]),)).fetchone()
                    if not row:
                        result = (404, {"error": "Not found"})
                    elif method == "GET" and parts[1:] == ["file"]:
                        att = dict(row)
                        try:
                            with open(attachment_file(att), "rb") as fh:
                                file_out = (fh.read(), att["mime"], att["filename"])
                        except FileNotFoundError:
                            result = (404, {"error": "File missing on disk"})
                    elif method == "DELETE" and len(parts) == 1:
                        delete_attachment(conn, dict(row))
                        result = (200, {"deleted": row["id"]})
        finally:
            conn.close()
        # Responses are sent only after the transaction above has been committed.
        if file_out:
            body, mime, name = file_out
            return self.send_bytes(200, body, mime, name, inline=True)
        if result:
            return self.send_json(*result)
        return self.send_json(405, {"error": "Method not allowed"})

    def handle_api(self, method, parts, query):
        if parts == ["health"]:
            return self.send_json(200, {"status": "ok"})
        if parts == ["config"] and method == "GET":
            return self.send_json(200, load_config())
        if parts and parts[0] == "attachments":
            return self.handle_attachments(method, parts[1:], query)
        if parts == ["rename_medicine"] and method == "POST":
            payload = self.read_json()
            conn = connect()
            try:
                with conn:
                    result = rename_medicine(conn, payload)
            finally:
                conn.close()
            return self.send_json(200, result)   # sent after the commit
        if parts == ["cima", "search"] and method == "GET":
            if not cima_enabled():
                raise ValidationError("CIMA lookup is switched off in config/settings.json")
            try:
                return self.send_json(200, cima_search(query.get("name", [""])[0]))
            except CimaUnavailable as exc:
                return self.send_json(502, {"error": str(exc)})
        if len(parts) == 3 and parts[0] == "leaflets" and parts[2] == "cima" and method == "POST":
            return self.leaflet_from_cima(int(parts[1]))
        if parts == ["export"] and method == "GET":
            with connect() as conn:
                data = export_all(conn)
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            name = f"kids-health-log-{date.today().isoformat()}.json"
            return self.send_bytes(200, body, "application/json", name)
        if parts == ["export.csv"] and method == "GET":
            resource = query.get("table", [""])[0]
            if resource not in RESOURCES:
                raise ValidationError("Unknown table")
            with connect() as conn:
                rows = list_rows(conn, resource, query)
            buf = io.StringIO()
            writer = csv.DictWriter(buf, fieldnames=["id"] + list(RESOURCES[resource]["fields"]), extrasaction="ignore")
            writer.writeheader()
            writer.writerows(rows)
            return self.send_bytes(200, buf.getvalue().encode("utf-8"), "text/csv; charset=utf-8", f"{resource}.csv")
        if parts == ["import"] and method == "POST":
            data = self.read_json()
            conn = connect()
            try:
                with conn:
                    counts = import_all(conn, data)
            finally:
                conn.close()
            return self.send_json(200, {"imported": counts})

        if not parts or parts[0] not in RESOURCES or len(parts) > 2:
            return self.send_json(404, {"error": "Not found"})
        resource = parts[0]
        row_id = int(parts[1]) if len(parts) == 2 else None

        result = self.resource_request(method, resource, row_id, query)
        return self.send_json(*result)   # sent only after the transaction is committed

    def leaflet_from_cima(self, leaflet_id):
        """Download the official leaflet PDF from CIMA and attach it to a leaflet record."""
        if not cima_enabled():
            raise ValidationError("CIMA lookup is switched off in config/settings.json")
        nregistro = str(self.read_json().get("nregistro", "")).strip()
        conn = connect()
        try:
            exists = conn.execute("SELECT 1 FROM leaflets WHERE id = ?", (leaflet_id,)).fetchone()
        finally:
            conn.close()
        if not exists:
            return self.send_json(404, {"error": "Not found"})
        try:
            summary, pdf = cima_leaflet_pdf(nregistro)   # network call made outside any transaction
        except CimaUnavailable as exc:
            return self.send_json(502, {"error": str(exc)})
        conn = connect()
        try:
            with conn:
                if not conn.execute("SELECT 1 FROM leaflets WHERE id = ?", (leaflet_id,)).fetchone():
                    return self.send_json(404, {"error": "Not found"})
                att = save_attachment(conn, "leaflets", leaflet_id, f"Leaflet {summary['name'][:80].replace('/', '-')} {nregistro.replace('/', '-')}.pdf",
                                      "application/pdf", pdf)
                conn.execute("UPDATE leaflets SET nregistro = COALESCE(NULLIF(nregistro, ''), ?), "
                             "source_url = COALESCE(NULLIF(source_url, ''), ?) WHERE id = ?",
                             (nregistro, summary["leaflet_html"] or summary["leaflet_pdf"], leaflet_id))
                leaflet = dict(conn.execute("SELECT * FROM leaflets WHERE id = ?", (leaflet_id,)).fetchone())
        finally:
            conn.close()
        return self.send_json(201, {"attachment": att, "leaflet": leaflet, "cima": summary})

    def resource_request(self, method, resource, row_id, query):
        conn = connect()
        try:
            with conn:
                if method == "GET" and row_id is None:
                    return 200, list_rows(conn, resource, query)
                if method == "GET":
                    row = conn.execute(f"SELECT * FROM {resource} WHERE id = ?", (row_id,)).fetchone()
                    return (200, dict(row)) if row else (404, {"error": "Not found"})
                if method == "POST" and row_id is None:
                    clean = validate(resource, self.read_json())
                    if resource == "medicines":
                        if not clean.get("category"):
                            supply = clean.get("form") == "device" or clean.get("kit_item") in SUPPLY_KIT_ITEMS
                            clean["category"] = "supply" if supply else "medicine"
                        if not clean.get("kit_id"):
                            clean["kit_id"] = ensure_default_kit(conn)
                    check_birth_dates(conn, resource, clean)
                    new_id = insert_row(conn, resource, clean)
                    return 201, dict(conn.execute(f"SELECT * FROM {resource} WHERE id = ?", (new_id,)).fetchone())
                if method == "PUT" and row_id is not None:
                    current = conn.execute(f"SELECT * FROM {resource} WHERE id = ?", (row_id,)).fetchone()
                    if not current:
                        return 404, {"error": "Not found"}
                    clean = validate(resource, self.read_json(), partial=True)
                    if not clean:
                        raise ValidationError("Nothing to update")
                    merged = {**dict(current), **clean}
                    validate(resource, merged)   # whole-row consistency checks
                    check_birth_dates(conn, resource, merged)
                    if resource == "medicines" and "category" in clean and clean["category"] is None:
                        clean["category"] = "medicine"
                    sets = ",".join(f"{c} = ?" for c in clean)
                    conn.execute(f"UPDATE {resource} SET {sets} WHERE id = ?", list(clean.values()) + [row_id])
                    return 200, dict(conn.execute(f"SELECT * FROM {resource} WHERE id = ?", (row_id,)).fetchone())
                if method == "DELETE" and row_id is not None:
                    if resource == "kits":
                        n = conn.execute("SELECT COUNT(*) AS n FROM medicines WHERE kit_id = ?", (row_id,)).fetchone()["n"]
                        if n:
                            raise ValidationError(f"This kit still has {n} item(s): move them to another kit or delete them first.")
                        if conn.execute("SELECT COUNT(*) AS n FROM kits").fetchone()["n"] <= 1:
                            raise ValidationError("At least one kit is needed.")
                    cur = conn.execute(f"DELETE FROM {resource} WHERE id = ?", (row_id,))
                    if cur.rowcount == 0:
                        return 404, {"error": "Not found"}
                    cleanup_orphan_attachments(conn)
                    return 200, {"deleted": row_id}
        finally:
            conn.close()
        return 405, {"error": "Method not allowed"}

    def serve_static(self, path):
        rel = "index.html" if path in ("", "/") else path.lstrip("/")
        full = os.path.realpath(os.path.join(STATIC_DIR, rel))
        if not full.startswith(STATIC_DIR + os.sep) or not os.path.isfile(full):
            return self.send_json(404, {"error": "Not found"})
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        with open(full, "rb") as fh:
            body = fh.read()
        return self.send_bytes(200, body, ctype, no_store=True)

    def do_GET(self):
        self.handle_any("GET")

    def do_POST(self):
        self.handle_any("POST")

    def do_PUT(self):
        self.handle_any("PUT")

    def do_DELETE(self):
        self.handle_any("DELETE")


def drop_privileges():
    """When started as root (Docker), give DATA_DIR to APP_UID/APP_GID and run as that user.

    Docker creates a missing bind-mounted ./data folder owned by root, which an unprivileged
    process could not write. Fixing ownership first and then dropping root avoids that.
    """
    if os.name != "posix" or os.geteuid() != 0 or not os.environ.get("APP_UID"):
        return
    uid, gid = int(os.environ["APP_UID"]), int(os.environ.get("APP_GID", os.environ["APP_UID"]))
    for folder in (DATA_DIR, CONFIG_DIR):
        os.makedirs(folder, exist_ok=True)
        for root, dirs, files in os.walk(folder):
            for name in [root] + [os.path.join(root, n) for n in dirs + files]:
                os.chown(name, uid, gid)
    os.setgroups([])
    os.setgid(gid)
    os.setuid(uid)


def main():
    drop_privileges()
    try:
        init_config()
        init_db()
    except (OSError, sqlite3.OperationalError) as exc:
        print(f"ERROR: cannot write to the data folder {DATA_DIR} or the config folder {CONFIG_DIR}: {exc}. "
              "Check that the folders exist and are writable (see RUNBOOK.md, Troubleshooting).", flush=True)
        sys.exit(1)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    auth = "enabled" if APP_PASSWORD else "disabled"
    print(f"Kids Health Log listening on :{PORT} (data={DATA_DIR}, config={CONFIG_DIR}, basic auth {auth})", flush=True)
    for err in load_config()["errors"]:
        print(f"CONFIG WARNING {err['file']}: {err['error']}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
