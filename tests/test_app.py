"""End-to-end tests for the Kids Health Log server (standard library only).

Author: chsanleo@gmail.com
"""
import base64
import io
import json
import os
import sys
import tempfile
import threading
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp()
os.environ["DATA_DIR"] = TMP
os.environ["CONFIG_DIR"] = os.path.join(TMP, "config")
os.environ["PORT"] = "0"
sys.path.insert(0, os.path.join(ROOT, "app"))
import server  # noqa: E402

server.init_config()
server.init_db()
httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
threading.Thread(target=httpd.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{httpd.server_address[1]}"
AUTH = None
results = []


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    if AUTH:
        req.add_header("Authorization", "Basic " + base64.b64encode(AUTH.encode()).decode())
    try:
        with urllib.request.urlopen(req) as res:
            raw = res.read()
            ctype = res.headers.get("Content-Type", "")
            return res.status, json.loads(raw) if "json" in ctype else raw
    except urllib.error.HTTPError as err:
        raw = err.read()
        try:
            return err.code, json.loads(raw)
        except json.JSONDecodeError:
            return err.code, raw


def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (f" -> {detail}" if not cond and detail else ""))


# children
s, a = call("POST", "/api/children", {"name": "Ana", "sex": "female", "birth_date": "2023-03-10"})
check("create child", s == 201 and a["id"] == 1, a)
s, b = call("POST", "/api/children", {"name": "Leo", "sex": "male", "birth_date": "2025-06-01"})
check("create second child", s == 201, b)
s, e = call("POST", "/api/children", {"name": "X", "sex": "other", "birth_date": "2025-01-01"})
check("reject invalid sex", s == 400, e)
s, e = call("POST", "/api/children", {"name": "X", "sex": "male", "birth_date": "2025-02-30"})
check("reject invalid date", s == 400, e)

# measurements
s, m = call("POST", "/api/measurements", {"child_id": 1, "date": "2024-03-10", "weight_kg": 9.1, "height_cm": 74.0})
check("create measurement", s == 201 and m["weight_kg"] == 9.1, m)
s, e = call("POST", "/api/measurements", {"child_id": 1, "date": "2024-03-10"})
check("reject empty measurement", s == 400, e)
s, e = call("POST", "/api/measurements", {"child_id": 99, "date": "2024-03-10", "weight_kg": 3})
check("reject unknown child (foreign key)", s == 400, e)
s, m2 = call("PUT", f"/api/measurements/{m['id']}", {"weight_kg": 9.25})
check("update measurement", s == 200 and m2["weight_kg"] == 9.25 and m2["height_cm"] == 74.0, m2)

# fever readings
for t, temp, med, dose in [("08:00", 38.6, "Paracetamol", "5 ml"), ("11:30", 38.1, "", ""), ("14:05", 38.9, "Ibuprofen", "4 ml")]:
    s, f = call("POST", "/api/fever_readings", {"child_id": 2, "date": "2026-12-14", "time": t,
                                                 "temperature_c": temp, "medication": med, "dose": dose})
    check(f"create fever reading {t}", s == 201, f)
s, e = call("POST", "/api/fever_readings", {"child_id": 2, "date": "2026-12-14", "time": "25:00", "temperature_c": 38})
check("reject invalid time", s == 400, e)
s, e = call("POST", "/api/fever_readings", {"child_id": 2, "date": "2026-12-14", "time": "10:00", "temperature_c": 380})
check("reject implausible temperature", s == 400, e)
s, lst = call("GET", "/api/fever_readings?child_id=2&from=2026-12-14&to=2026-12-14")
check("list fever readings sorted by time", s == 200 and [r["time"] for r in lst] == ["08:00", "11:30", "14:05"], lst)

# vaccines and notes
s, v = call("POST", "/api/vaccines", {"child_id": 2, "date": "2026-02-01", "vaccine": "Hexavalent", "dose": "3rd", "status": "scheduled"})
check("create scheduled vaccine", s == 201 and v["status"] == "scheduled", v)
s, n = call("POST", "/api/notes", {"child_id": 1, "date": "2026-11-02", "category": "checkup", "title": "3 y check-up", "text": "All fine"})
check("create note", s == 201, n)

# export / import round trip
s, dump = call("GET", "/api/export")
check("export", s == 200 and len(dump["fever_readings"]) == 3 and len(dump["children"]) == 2, dump.keys())
s, csv_body = call("GET", "/api/export.csv?table=fever_readings")
check("csv export", s == 200 and csv_body.decode().splitlines()[0].startswith("id,child_id,date,time"), csv_body[:80])
call("DELETE", "/api/children/1")
s, after = call("GET", "/api/measurements")
check("cascade delete child records", s == 200 and after == [], after)
s, imp = call("POST", "/api/import", dump)
check("import restores", s == 200 and imp["imported"]["measurements"] == 1, imp)
s, again = call("GET", "/api/export")
same = all(dump[k] == again[k] for k in server.RESOURCES)
check("round trip identical", same)
s, e = call("POST", "/api/import", {"foo": 1})
check("reject foreign import", s == 400, e)

# static files and path traversal
s, body = call("GET", "/")
check("serve index", s == 200 and b"Kids Health Log" in body)
s, body = call("GET", "/who_lms.json")
check("serve WHO data", s == 200 and "tables" in body)
s, body = call("GET", "/../server.py")
check("block path traversal", s == 404)
s, body = call("GET", "/%2e%2e/server.py")
check("block encoded path traversal", s == 404)

# events (table "notes") with time and end_date
s, ev = call("POST", "/api/notes", {"child_id": 2, "date": "2026-12-10", "end_date": "2026-12-12", "time": "09:30",
                                     "category": "stomach", "title": "Tummy ache", "text": "Vomited twice"})
check("create multi-day event", s == 201 and ev["end_date"] == "2026-12-12" and ev["time"] == "09:30", ev)
s, e = call("POST", "/api/notes", {"child_id": 2, "date": "2026-12-10", "end_date": "2026-12-01", "category": "illness", "title": "x"})
check("reject end_date before date", s == 400, e)
s, e = call("PUT", f"/api/notes/{ev['id']}", {"date": "2026-12-20"})
check("reject PUT that breaks date order", s == 400, e)
s, e = call("POST", "/api/notes", {"child_id": 2, "date": "2026-12-10", "category": "party", "title": "x"})
check("reject unknown event category", s == 400, e)
s, lst = call("GET", "/api/notes?child_id=2&from=2026-12-11&to=2026-12-31")
check("range query finds event spanning into range", any(r["id"] == ev["id"] for r in lst), lst)

# medicines
s, med = call("POST", "/api/medicines", {"name": "Apiretal", "active_ingredient": "paracetamol", "form": "drops",
                                          "strength": "100 mg/ml", "quantity": 1, "unit": "bottle",
                                          "expiry_date": "2027-05-31", "opened_date": "2026-12-01",
                                          "use_within_days": 180, "child_id": 2, "kit_item": "antipyretic"})
check("create medicine", s == 201 and med["kit_item"] == "antipyretic", med)
s, med2 = call("POST", "/api/medicines", {"name": "Tiritas", "form": "device", "kit_item": "plasters"})
check("create medicine without child or expiry", s == 201 and med2["child_id"] is None, med2)
s, e = call("POST", "/api/medicines", {"name": "X", "form": "potion"})
check("reject unknown medicine form", s == 400, e)
s, meds = call("GET", "/api/medicines")
check("medicines sorted by expiry, undated last", [m["name"] for m in meds] == ["Apiretal", "Tiritas"], meds)

# attachments
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")


def upload(resource, row_id, body, mime, name="shot.png"):
    req = urllib.request.Request(f"{BASE}/api/attachments?resource={resource}&row_id={row_id}", data=body, method="POST")
    req.add_header("Content-Type", mime)
    req.add_header("X-Filename", name)
    try:
        with urllib.request.urlopen(req) as res:
            return res.status, json.loads(res.read())
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read())


s, att = upload("vaccines", v["id"], PNG, "image/png", "card%20photo.png")
check("upload image to vaccine", s == 201 and att["size"] == len(PNG) and att["filename"] == "card photo.png", att)
s, e = upload("vaccines", v["id"], b"MZ\x90\x00", "application/x-msdownload", "x.exe")
check("reject non-image attachment", s == 400, e)
s, e = upload("vaccines", 9999, PNG, "image/png")
check("reject attachment to missing record", s == 400, e)
s, e = upload("children", 2, PNG, "image/png")
check("reject attachment on children", s == 400, e)
s, body = call("GET", f"/api/attachments/{att['id']}/file")
check("download attachment bytes", s == 200 and body == PNG)
s, att_med = upload("medicines", med["id"], PNG, "image/png", "box.png")
check("upload image to medicine", s == 201, att_med)
s, lst = call("GET", f"/api/attachments?resource=vaccines&row_id={v['id']}")
check("list attachments per record", s == 200 and len(lst) == 1, lst)

# export with files, wipe, import
s, dump2 = call("GET", "/api/export")
check("export includes attachments with content", len(dump2["attachments"]) == 2 and dump2["attachments"][0]["content_base64"], dump2["attachments"])
s, _ = call("DELETE", f"/api/vaccines/{v['id']}")
s, lst = call("GET", "/api/attachments")
check("deleting record removes its attachment", s == 200 and len(lst) == 1, lst)
check("attachment file removed from disk", not os.path.exists(os.path.join(TMP, "attachments", f"{att['id']}.png")))
s, _ = call("DELETE", "/api/children/2")
s, meds = call("GET", "/api/medicines")
check("deleting child keeps medicine, clears owner", s == 200 and all(m["child_id"] is None for m in meds) and len(meds) == 2, meds)
s, imp = call("POST", "/api/import", dump2)
check("import restores records and files", s == 200 and imp["imported"]["attachments"] == 2, imp)
s, body = call("GET", f"/api/attachments/{att['id']}/file")
check("restored attachment readable", s == 200 and body == PNG)
s, again = call("GET", "/api/export")
check("round trip with attachments identical", all(dump2[k] == again[k] for k in list(server.RESOURCES) + ["attachments"]))
s, old = call("POST", "/api/import", dump)
check("old export without medicines still imports", s == 200 and old["imported"]["medicines"] == 0, old)

# reminders and dismissals
s, rem = call("POST", "/api/reminders", {"title": "Book CVI appointment", "show_from": "2026-12-20", "due_date": "2027-01-10",
                                          "repeat": "none", "child_id": 1, "text": "China trip"})
check("create reminder", s == 201 and rem["done_at"] is None, rem)
s, e = call("POST", "/api/reminders", {"title": "x", "show_from": "2027-01-10", "due_date": "2027-01-01", "repeat": "none"})
check("reject due_date before show_from", s == 400, e)
s, e = call("POST", "/api/reminders", {"title": "x", "show_from": "2027-01-10", "repeat": "daily"})
check("reject unknown repeat", s == 400, e)
s, rem2 = call("PUT", f"/api/reminders/{rem['id']}", {"done_at": "2026-12-21"})
check("mark reminder done", s == 200 and rem2["done_at"] == "2026-12-21", rem2)
s, d1 = call("POST", "/api/dismissals", {"key": "med-expired-1-2026-11-30", "until": "2027-01-14"})
check("create dismissal", s == 201, d1)
s, e = call("POST", "/api/dismissals", {"key": "med-expired-1-2026-11-30", "until": "2027-02-14"})
check("dismissal key is unique", s == 400, e)
s, ch = call("PUT", "/api/children/1", {"health_card": "SIP 12345678", "paediatrician": "Dr. X", "health_centre": "CS Y"})
check("child health card fields", s == 200 and ch["health_card"] == "SIP 12345678", ch)
s, dump3 = call("GET", "/api/export")
s, imp3 = call("POST", "/api/import", dump3)
check("backup includes reminders and dismissals", imp3["imported"]["reminders"] == 1 and imp3["imported"]["dismissals"] == 1, imp3)

# treatments, doses, foods, documents, timed reminders
s, tr = call("POST", "/api/treatments", {"child_id": 1, "medicine": "Amoxicillin", "dose": "5 ml", "interval_hours": 8,
                                         "start_date": "2026-12-14", "start_time": "08:00", "duration_days": 7, "reason": "Otitis"})
check("create treatment", s == 201 and tr["interval_hours"] == 8, tr)
s, e = call("POST", "/api/treatments", {"child_id": 1, "medicine": "X", "interval_hours": 0, "start_date": "2026-12-14", "start_time": "08:00"})
check("reject zero interval", s == 400, e)
s, d1 = call("POST", "/api/treatment_doses", {"treatment_id": tr["id"], "date": "2026-12-14", "time": "08:05"})
s2, d2 = call("POST", "/api/treatment_doses", {"treatment_id": tr["id"], "date": "2026-12-14", "time": "16:10", "note": "spat a bit"})
check("log treatment doses", s == 201 and s2 == 201, (d1, d2))
s, e = call("POST", "/api/treatment_doses", {"treatment_id": 999, "date": "2026-12-14", "time": "16:10"})
check("reject dose for missing treatment", s == 400, e)
s, lst = call("GET", f"/api/treatment_doses?treatment_id={tr['id']}")
check("list doses by treatment", s == 200 and len(lst) == 2, lst)
s, f = call("POST", "/api/foods", {"child_id": 1, "date": "2024-01-10", "food": "Egg (well cooked)", "allergen": "eggs", "reaction": "mild", "reaction_notes": "Red cheeks"})
check("create food with allergen and reaction", s == 201 and f["allergen"] == "eggs", f)
s, e = call("POST", "/api/foods", {"child_id": 1, "date": "2024-01-10", "food": "X", "allergen": "chocolate", "reaction": "none"})
check("reject allergen outside EU list", s == 400, e)
s, doc = call("POST", "/api/documents", {"child_id": 1, "doc_type": "passport", "number": "PAA123456", "issued_on": "2024-05-01", "expiry_date": "2026-05-01"})
check("create document", s == 201, doc)
s, e = call("POST", "/api/documents", {"doc_type": "visa", "issued_on": "2026-05-01", "expiry_date": "2026-01-01"})
check("reject expiry before issue", s == 400, e)
s, rt = call("POST", "/api/reminders", {"title": "Give vitamin D", "show_from": "2026-12-15", "show_time": "20:00", "repeat": "none"})
check("reminder with time", s == 201 and rt["show_time"] == "20:00", rt)
s, ev = call("POST", "/api/notes", {"child_id": 1, "date": "2026-12-01", "end_date": "2026-12-03", "category": "absence", "title": "Nursery absence"})
check("absence and new event categories", s == 201, ev)
s, dump4 = call("GET", "/api/export")
s, imp4 = call("POST", "/api/import", dump4)
check("backup round trip with new tables", s == 200 and imp4["imported"]["treatment_doses"] == 2 and imp4["imported"]["foods"] == 1 and imp4["imported"]["documents"] == 1, imp4)
s, _ = call("DELETE", f"/api/treatments/{tr['id']}")
s, lst = call("GET", "/api/treatment_doses")
check("deleting treatment deletes its doses", lst == [], lst)

# migration of a version-1 database
import sqlite3  # noqa: E402
old_dir = tempfile.mkdtemp()
con = sqlite3.connect(os.path.join(old_dir, "kids.db"))
con.executescript("""CREATE TABLE children (id INTEGER PRIMARY KEY, name TEXT NOT NULL, sex TEXT NOT NULL,
  birth_date TEXT NOT NULL, color TEXT, blood_type TEXT, allergies TEXT, notes TEXT);
CREATE TABLE notes (id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL, date TEXT NOT NULL,
  category TEXT NOT NULL, title TEXT NOT NULL, text TEXT);
INSERT INTO children VALUES (1,'Old','male','2024-01-01',NULL,NULL,NULL,NULL);
INSERT INTO notes VALUES (1,1,'2025-01-01','checkup','Old note','kept');""")
con.commit()
con.close()
saved_dir = server.DATA_DIR
server.DATA_DIR = old_dir
server.init_db()
con = sqlite3.connect(os.path.join(old_dir, "kids.db"))
cols = [r[1] for r in con.execute("PRAGMA table_info(notes)")]
kept = con.execute("SELECT title FROM notes").fetchone()[0]
tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
con.close()
server.DATA_DIR = saved_dir
check("migration adds time and end_date", "time" in cols and "end_date" in cols, cols)
# migration of a version-4 database that already has medicines
v4_dir = tempfile.mkdtemp()
con = sqlite3.connect(os.path.join(v4_dir, "kids.db"))
con.executescript("""CREATE TABLE medicines (id INTEGER PRIMARY KEY, name TEXT NOT NULL, active_ingredient TEXT, form TEXT,
  strength TEXT, quantity REAL, unit TEXT, expiry_date TEXT, opened_date TEXT, use_within_days INTEGER, location TEXT,
  child_id INTEGER, kit_item TEXT, notes TEXT);
INSERT INTO medicines(id, name, form, kit_item) VALUES (1, 'Thermometer', 'device', 'thermometer'),
  (2, 'Plasters', NULL, 'plasters'), (3, 'Apiretal', 'drops', 'antipyretic');""")
con.commit()
con.close()
server.DATA_DIR = v4_dir
server.init_db()
con = sqlite3.connect(os.path.join(v4_dir, "kids.db"))
cats = dict(con.execute("SELECT name, category FROM medicines").fetchall())
kit_ids = {r[0] for r in con.execute("SELECT kit_id FROM medicines")}
kit_names = [r[0] for r in con.execute("SELECT name FROM kits")]
con.close()
server.DATA_DIR = saved_dir
check("v4 migration splits supplies from medicines", cats == {"Thermometer": "supply", "Plasters": "supply", "Apiretal": "medicine"}, cats)
check("v4 migration puts items in a 'Home' kit", kit_names == ["Home"] and len(kit_ids) == 1 and None not in kit_ids, (kit_names, kit_ids))
check("migration keeps old data and adds new tables", kept == "Old note" and {"medicines", "attachments", "reminders", "dismissals", "treatments", "foods", "documents", "kits"} <= tables, tables)

check("data folder protected by its own .gitignore", open(os.path.join(TMP, ".gitignore")).read().strip().endswith("*"))

# kits, supplies, birth-date limits, loose times
s, kits = call("GET", "/api/kits")
check("a default kit exists", s == 200 and len(kits) >= 1, kits)
s, car = call("POST", "/api/kits", {"name": "Car", "notes": "Boot"})
check("create second kit", s == 201, car)
s, sup = call("POST", "/api/medicines", {"name": "Plasters", "category": "supply", "kit_id": car["id"], "kit_item": "plasters"})
check("create supply in car kit", s == 201 and sup["category"] == "supply" and sup["kit_id"] == car["id"], sup)
s, med = call("POST", "/api/medicines", {"name": "Paracetamol 100 mg/ml"})
s, sal = call("POST", "/api/medicines", {"name": "Saline vials", "kit_item": "saline"})
check("item without type but linked to a supply kit item is a supply", s == 201 and sal["category"] == "supply", sal)
call("DELETE", f"/api/medicines/{sal['id']}")
check("medicine defaults: category medicine, first kit", s == 201 and med["category"] == "medicine" and med["kit_id"] == kits[0]["id"], med)
s, e = call("DELETE", f"/api/kits/{car['id']}")
check("cannot delete a kit that has items", s == 400, e)
call("DELETE", f"/api/medicines/{sup['id']}")
s, _ = call("DELETE", f"/api/kits/{car['id']}")
check("delete empty kit", s == 200)
s, e = call("DELETE", f"/api/kits/{kits[0]['id']}")
check("cannot delete the last kit", s == 400, e)
s, kid = call("POST", "/api/children", {"name": "Baby", "sex": "female", "birth_date": "2026-06-10"})
s, e = call("POST", "/api/fever_readings", {"child_id": kid["id"], "date": "2026-06-09", "time": "10:00", "temperature_c": 38})
check("reject fever before birth", s == 400 and "birth" in e["error"], e)
s, e = call("POST", "/api/notes", {"child_id": kid["id"], "date": "2026-05-01", "category": "other", "title": "x"})
check("reject event before birth", s == 400, e)
s, ok = call("POST", "/api/measurements", {"child_id": kid["id"], "date": "2026-06-10", "weight_kg": 3.2})
check("measurement on the birth day is allowed", s == 201, ok)
s, e = call("PUT", f"/api/measurements/{ok['id']}", {"date": "2026-06-01"})
check("reject moving a record before birth", s == 400, e)
s, e = call("PUT", f"/api/children/{kid['id']}", {"birth_date": "2026-07-01"})
check("reject birth date after existing records", s == 400 and "2026-06-10" in e["error"], e)
s, tr = call("POST", "/api/treatments", {"child_id": kid["id"], "medicine": "X", "interval_hours": 8, "start_date": "2026-06-11", "start_time": "8"})
check("treatment start time '8' stored as 08:00", s == 201 and tr["start_time"] == "08:00", tr)
s, e = call("POST", "/api/treatment_doses", {"treatment_id": tr["id"], "date": "2026-06-01", "time": "9"})
check("reject treatment dose before birth", s == 400, e)
s, fr = call("POST", "/api/fever_readings", {"child_id": kid["id"], "date": "2026-06-12", "time": "21", "temperature_c": 38.1})
check("fever time '21' stored as 21:00", s == 201 and fr["time"] == "21:00", fr)
s, e = call("POST", "/api/fever_readings", {"child_id": kid["id"], "date": "2026-06-12", "time": "25", "temperature_c": 38.1})
check("reject hour 25", s == 400, e)
old = {"app": "kids-health-log", "children": [], "medicines": [{"id": 1, "name": "Thermometer", "form": "device"}, {"id": 2, "name": "Ibuprofen"}]}
s, imp_old = call("POST", "/api/import", old)
s, meds_old = call("GET", "/api/medicines")
check("old backup: supplies detected, kit assigned", s == 200 and {m["name"]: m["category"] for m in meds_old} == {"Thermometer": "supply", "Ibuprofen": "medicine"} and all(m["kit_id"] for m in meds_old), meds_old)
s, _ = call("POST", "/api/import", dump4)

# editable configuration
s, cfg = call("GET", "/api/config")
check("config served with all sections", s == 200 and {"settings", "cvi", "useful_numbers", "spain_schedule", "travel", "min_ages", "china_travel", "home_kit"} <= set(cfg["config"]) and cfg["errors"] == [], cfg.get("errors"))
cfg_dir = server.CONFIG_DIR
check("default config files copied to config folder", sorted(os.listdir(cfg_dir)) == sorted(cfg["files"]), os.listdir(cfg_dir))
check("comment keys are not served", not any(k.startswith("_") for k in cfg["config"]))
path = os.path.join(cfg_dir, "contacts.json")
original = open(path, encoding="utf-8").read()
data = json.loads(original)
data["useful_numbers"]["items"][0]["phone"] = "999"
open(path, "w", encoding="utf-8").write(json.dumps(data))
s, cfg2 = call("GET", "/api/config")
check("edited config applies without restart", cfg2["config"]["useful_numbers"]["items"][0]["phone"] == "999")
open(path, "w", encoding="utf-8").write(original.replace('"useful_numbers"', '"useful_numbers",', 1))
s, cfg3 = call("GET", "/api/config")
bad = [e for e in cfg3["errors"] if e["file"] == "contacts.json"]
check("broken JSON reported with line and default used", s == 200 and bad and "line" in bad[0]["error"] and cfg3["config"]["useful_numbers"]["items"][0]["phone"] == "112", cfg3["errors"])
open(os.path.join(cfg_dir, "extra.json"), "w").write('{"cvi": {}}')
s, cfg4 = call("GET", "/api/config")
check("duplicate key in another file reported and ignored", any(e["file"] == "extra.json" for e in cfg4["errors"]) and cfg4["config"]["cvi"].get("centres"), cfg4["errors"])
os.remove(os.path.join(cfg_dir, "extra.json"))
open(path, "w", encoding="utf-8").write(original)
os.remove(os.path.join(cfg_dir, "settings.json"))
server.init_config()
check("deleted config file restored from defaults on start", os.path.exists(os.path.join(cfg_dir, "settings.json")))

# leaflets and the CIMA lookup (network replaced by a fake that answers like cima.aemps.es)
FAKE_PDF = b"%PDF-1.4 fake leaflet"
CIMA_ITEM = {"nregistro": "49302", "nombre": "APIRETAL 100 mg/ml SOLUCION ORAL", "labtitular": "Laboratorios Ern S.A.",
             "comerc": True, "docs": [{"tipo": 1, "url": "https://cima.aemps.es/cima/pdfs/ft/49302/FT_49302.pdf"},
                                      {"tipo": 2, "url": "https://cima.aemps.es/cima/pdfs/p/49302/P_49302.pdf",
                                       "urlHtml": "https://cima.aemps.es/cima/dochtml/p/49302/P_49302.html"}]}
OLD_ITEM = {**CIMA_ITEM, "nregistro": "56301", "nombre": "APIRETAL NINOS 250mg SUPOSITORIOS", "comerc": False}
requested = []


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class FakeOpener:
    mode = "ok"

    def open(self, req, timeout=None):
        url = req.full_url
        requested.append(url)
        if FakeOpener.mode == "offline":
            raise urllib.error.URLError("Temporary failure in name resolution")
        if "/rest/medicamentos?" in url:
            return FakeResponse(json.dumps({"totalFilas": 2, "pagina": 1, "tamanioPagina": 25, "resultados": [OLD_ITEM, CIMA_ITEM]}).encode())
        if "/rest/medicamento?" in url:
            return FakeResponse(json.dumps(CIMA_ITEM).encode())
        if url.endswith(".pdf"):
            return FakeResponse(b"<html>error page</html>" if FakeOpener.mode == "html" else FAKE_PDF)
        raise urllib.error.HTTPError(url, 404, "Not found", {}, None)


real_build_opener = server.urllib.request.build_opener
server.urllib.request.build_opener = lambda *handlers: FakeOpener()

s, lf = call("POST", "/api/leaflets", {"name": "Apiretal", "dosing": "10-15 mg/kg every 4-6 h"})
check("create leaflet (no child needed)", s == 201 and lf["name"] == "Apiretal", lf)
s, found = call("GET", "/api/cima/search?name=apiretal")
check("CIMA search: marketed first, leaflet links kept",
      s == 200 and found["total"] == 2 and found["results"][0]["nregistro"] == "49302" and found["results"][0]["marketed"]
      and found["results"][0]["leaflet_pdf"].endswith("P_49302.pdf"), found)
check("CIMA search went only to cima.aemps.es over HTTPS", all(u.startswith("https://cima.aemps.es/") for u in requested), requested)
s, e = call("GET", "/api/cima/search?name=ap")
check("CIMA search needs 3 letters", s == 400, e)
s, got = call("POST", f"/api/leaflets/{lf['id']}/cima", {"nregistro": "49302"})
check("leaflet PDF downloaded and attached", s == 201 and got["attachment"]["mime"] == "application/pdf"
      and got["leaflet"]["nregistro"] == "49302" and got["leaflet"]["source_url"].endswith("P_49302.html"), got)
s, raw = call("GET", f"/api/attachments/{got['attachment']['id']}/file")
check("stored leaflet file is the PDF", s == 200 and raw == FAKE_PDF)
s, e = call("POST", f"/api/leaflets/{lf['id']}/cima", {"nregistro": "../../etc"})
check("reject strange registration number", s == 400, e)
s, e = call("POST", "/api/leaflets/9999/cima", {"nregistro": "49302"})
check("unknown leaflet -> 404", s == 404, e)
FakeOpener.mode = "html"
s, e = call("POST", f"/api/leaflets/{lf['id']}/cima", {"nregistro": "49302"})
check("non-PDF answer is refused", s == 502 and "PDF" in e["error"], e)
FakeOpener.mode = "offline"
s, e = call("GET", "/api/cima/search?name=apiretal")
check("no internet -> clear 502 message", s == 502 and "Could not reach cima.aemps.es" in e["error"], e)
FakeOpener.mode = "ok"
try:
    server.check_cima_url("https://evil.example.com/x.pdf")
    check("downloads outside cima.aemps.es refused", False)
except server.ValidationError:
    check("downloads outside cima.aemps.es refused", True)
try:
    server.check_cima_url("http://cima.aemps.es/x.pdf")
    check("plain HTTP refused", False)
except server.ValidationError:
    check("plain HTTP refused", True)
settings_path = os.path.join(server.CONFIG_DIR, "settings.json")
settings_text = open(settings_path, encoding="utf-8").read()
off = json.loads(settings_text)
off["settings"]["leaflets"]["cima_lookup"] = False
open(settings_path, "w", encoding="utf-8").write(json.dumps(off))
requested.clear()
s, e = call("GET", "/api/cima/search?name=apiretal")
s2, e2 = call("POST", f"/api/leaflets/{lf['id']}/cima", {"nregistro": "49302"})
check("lookup switched off: refused and nothing requested", s == 400 and s2 == 400 and not requested, (e, e2, requested))
open(settings_path, "w", encoding="utf-8").write(settings_text)
s, exp = call("GET", "/api/export")
check("leaflets and their PDF in the backup", any(l["id"] == lf["id"] for l in exp["leaflets"])
      and any(a["resource"] == "leaflets" and a["content_base64"] for a in exp["attachments"]))
s, _ = call("DELETE", f"/api/leaflets/{lf['id']}")
s, atts = call("GET", "/api/attachments?resource=leaflets")
check("deleting a leaflet deletes its files", s == 200 and atts == [], atts)
server.urllib.request.build_opener = real_build_opener


# rename a medicine everywhere
s, kid = call("POST", "/api/children", {"name": "Rena", "sex": "female", "birth_date": "2024-01-01"})
call("POST", "/api/fever_readings", {"child_id": kid["id"], "date": "2026-12-10", "time": "08:00", "medication": "Apirofreno", "dose": "4 ml"})
call("POST", "/api/fever_readings", {"child_id": kid["id"], "date": "2026-12-11", "time": "09:00", "medication": "Apirofreno ", "dose": "4 ml"})
call("POST", "/api/medicines", {"name": "Apirofreno", "category": "medicine"})
call("POST", "/api/leaflets", {"name": "Apirofreno"})
call("POST", "/api/fever_readings", {"child_id": kid["id"], "date": "2026-12-12", "time": "10:00", "medication": "Apirofreno 40 mg/ml", "dose": "4 ml"})
s, rn = call("POST", "/api/rename_medicine", {"from": "Apirofreno", "to": "Apirofeno"})
check("rename fixes the name in fevers, kits and leaflets", s == 200 and rn["updated"] == {"fever_readings": 2, "treatments": 0, "medicines": 1, "leaflets": 1}, rn)
s, fv = call("GET", f"/api/fever_readings?child_id={kid['id']}")
names = sorted(r["medication"] for r in fv if r["medication"] and r["medication"].startswith("Apiro"))
check("rename touches exact name only (other variants kept)", names == ["Apirofeno", "Apirofeno", "Apirofreno 40 mg/ml"], names)
s, e = call("POST", "/api/rename_medicine", {"from": "Nothing", "to": "X"})
check("rename of an unknown name is refused", s == 400, e)
s, e = call("POST", "/api/rename_medicine", {"from": "Apirofeno", "to": ""})
check("rename to an empty name is refused", s == 400, e)

# basic auth
server.APP_PASSWORD = "secret"
s, _ = call("GET", "/api/children")
check("auth required when password set", s == 401)
AUTH = None
s, h = call("GET", "/api/health")
check("health check open without password (no data)", s == 200 and h == {"status": "ok"}, h)
AUTH = "family:wrong"
s, _ = call("GET", "/api/children")
check("wrong password rejected", s == 401)
AUTH = "family:secret"
s, _ = call("GET", "/api/children")
check("right password accepted", s == 200)

passed = sum(ok for _, ok in results)
print(f"\n{passed}/{len(results)} checks passed")
sys.exit(0 if passed == len(results) else 1)
