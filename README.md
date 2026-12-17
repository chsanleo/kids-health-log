# Kids Health Log

**A private health book for your children, running on your own computer.**

Kids Health Log replaces the paper health book and the scattered notes: growth with WHO
percentiles, fevers hour by hour, treatments with dose reminders, vaccines, events (doctor
visits, teeth, tummy aches...), foods and allergies, documents, the medicines you have at home,
and a PDF report to take to the paediatrician.

- **Private**: one Docker container on your computer. No account, no cloud, no internet needed
  after installing (the only exception is the optional **Find in CIMA** button in Home → Leaflets).
  Your data is a folder you can copy.
- **Simple**: a web page you open in the browser of your computer or phone.
- **Editable**: phone numbers, calendars, travel data and alert settings are plain JSON files
  in a `config/` folder.

> It is a record-keeping tool. Percentiles, calendars and lists are references to discuss with
> your paediatrician or vaccination centre, not medical advice.

**Operations** (install, phone access, backups, updates, troubleshooting): **[RUNBOOK.md](RUNBOOK.md)**.

## Contents

1. [Quick start](#1-quick-start)
2. [A five-minute tour](#2-a-five-minute-tour)
3. [What is in each section](#3-what-is-in-each-section)
4. [How to do common things](#4-how-to-do-common-things)
5. [Configuration](#5-configuration)
6. [Your data](#6-your-data)
7. [Privacy and security](#7-privacy-and-security)
8. [Reference data and sources](#8-reference-data-and-sources)
9. [Limitations](#9-limitations)
10. [For developers](#10-for-developers)

## 1. Quick start

You need **Docker**: Docker Desktop on Windows or Mac, Docker Engine with Compose on Linux.
Internet is used once, to download the Python base image while building.

**Windows (PowerShell)**, with Docker Desktop open:

```powershell
Expand-Archive "$HOME\Downloads\kids-health-log.zip" -DestinationPath "$HOME"
cd "$HOME\kids-health-log"
docker compose up -d --build
Start-Process "http://localhost:8080"
```

**Mac or Linux (terminal):**

```bash
unzip kids-health-log.zip -d ~ && cd ~/kids-health-log
docker compose up -d --build
```

Then open **http://localhost:8080**. On Linux, if `id -u` is not `1000`, see RUNBOOK section 2.

Two folders appear next to `docker-compose.yml`:

- `data/`: your records and photos. **Back it up** (RUNBOOK section 5).
- `config/`: editable settings ([section 5](#5-configuration)).

Stop with `docker compose down`, start again with `docker compose up -d`. Data is kept.

## 2. A five-minute tour

1. **Settings → Children & backup → + Add child**: name, sex (selects the WHO boys or girls
   curves) and birth date.
2. **Calendar**: click today → **+ Weight / height**. The percentile appears at once.
3. **Growth**: the child's curve over the WHO P3-P97 lines. **Compare** puts all children together.
4. **Health → Fever → + Reading now**: time and temperature, medicine and amount.
5. Press **🔔 + Notification** (top right) → **Now** → write something → Save. It stays at the
   top of every screen until you press **Done**.
6. **Vaccines → Travel**: type a country, e.g. `Thailand`, and see what to ask at the vaccination
   centre and whether each child is old enough.
7. **Report** → untick what you do not want → **Generate PDF**.

The chips at the top (**All**, or a child's name) filter every screen by child.

## 3. What is in each section

The top bar has seven sections; those with several screens show them in a second row. Each
section remembers the last screen you used.

| Section | Screen | What you get |
|---|---|---|
| **Calendar** | Calendar | Month view of everything; click a day to see and add records. |
| **Growth** | Growth | WHO curves per child (weight, length/height, head) and the percentile of every measurement. |
| | Compare | All children on the same charts, in values and in percentile position (so a boy and a girl can be compared). |
| | Timeline | Growth percentile crossed with fever days, medicine doses, vaccines and events; illness episodes with weight before and after; monthly counts. |
| **Health** | Fever | Readings by hour (temperature, medicine, amount, notes), daily chart, time since the previous dose. |
| | Treatments | Medicines with a schedule (e.g. every 8 h for 7 days): next dose, **✓ Given now**, history. |
| | Events | Doctor visits, A&E, illnesses, teeth, dentist, eyes, hearing, nursery/school absences, milestones... |
| | Foods | Foods introduced and reactions; grid of the 14 EU allergens. |
| **Vaccines** | Vaccines given | Every vaccine given or scheduled, with lot, place and photo. |
| | Spain calendar | The 2026 calendar and the status of each child's doses. |
| | Travel | Vaccines by world region or country, minimum ages per child, China in detail, vaccination centres (Valencia first). |
| **Home** | Kits | Several kits (home, car, grandparents...), each with its medicines and its supplies (thermometer, plasters, gauze...) in separate lists, expiry warnings, and the recommended kit checked per kit. |
| | Leaflets | Every medicine used in fevers or treatments or kept in a kit, with a dose summary and the official leaflet (downloaded from CIMA, or your own photo or PDF). |
| | Documents | Passports, ID, visas, health cards... with expiry warnings and photo. |
| | Reminders | Your own notifications and the automatic alerts. |
| **Report** | Report (PDF) | Per child and period; you choose the sections. |
| **Settings** | Children & backup | Children, useful phone numbers, configuration status, backup, restore, CSV. |

**Everywhere:** photos and PDFs on any record (file, phone camera, or **Ctrl+V** to paste a
screenshot), and the **alert bar** at the top.

## 4. How to do common things

### Weight, height, head circumference
Calendar → day → **+ Weight / height**, or **Growth → + Measurement**. One value is enough.

### A fever
**Health → Fever → + Reading now** (today and the current time), or Calendar → day →
**+ Fever reading**. One line per moment. "Since previous dose" shows the time since the last
dose of the same medicine for that child.

### A treatment with a schedule
**Health → Treatments → + Treatment**: medicine, dose, every N hours, first dose date and time,
number of days (empty = until you stop it). The next dose counts from the last dose given. When
a dose is due, the top bar shows it with **✓ Given now**. **Given at…** records another time or a
note; **Stop treatment** ends it early.

### An event (visit, tooth, tummy ache, absence)
**Health → Events → + Event**. Type, title, date; optional time; **Until** for things lasting
several days. For check-ups (dentist, eyes, hearing) choose **Remind me to repeat it** (6 or 12
months) and a reminder is created to appear before that date.

### Foods and allergies
**Health → Foods → + Food**: food, allergen it contains (if any), reaction and details. The
allergen grid turns green (tried, no reaction) or red (reaction).

### Vaccines
- From the health book: **Vaccines → Vaccines given → + Add**, with a photo of the page.
- What is due: **Vaccines → Spain calendar**. Each dose shows *given*, *scheduled*,
  *not recorded* (date passed, nothing entered) or *upcoming*. **Record** fills the form;
  **Add N upcoming as scheduled** puts future doses on the calendar.
- Doses match by exact name and dose text (e.g. `Hexavalent (DTPa-IPV-Hib-HB)`, `1 of 3`).

### Before a trip
**Vaccines → Travel**: type the country in English or pick a region. You get the vaccines to
consider, whether each child is old enough (or from which date), country flags (yellow fever,
meningitis belt, wild polio, Japanese or tick-borne encephalitis) and the vaccination centres.
Ask for an appointment 4 to 8 weeks before travelling.

### Kits: medicines and supplies
**Home → Kits.** You can have several kits: **+ New kit** (e.g. *Car*, *Grandparents*); the
first one, *Home*, is created automatically. Pick a kit with its chip, or **All kits**.
Each kit has two lists:

- **Medicines → + Medicine**: name, active ingredient, strength, quantity, expiry, opened on and
  "use within N days" (leaflet), and the child it is for.
- **Supplies and devices → + Supply**: thermometer, plasters, gauze, saline vials... (name,
  quantity, expiry if it has one).

Each medicine has a sheet icon next to its name: **📄** opens its leaflet in Home → Leaflets;
**📄+** (faded) means it has none yet and takes you to its card to find it in CIMA or add a
photo. A medicine and a leaflet are linked by the first word of their names (*Apiretal* and
*APIRETAL 100 mg/ml SOLUCION ORAL* go together).

The recommended kit on the right is checked against the selected kit, split into medicines and
supplies; **+ Add** fills the form for that kit. **only to review** shows what is expired or
about to. A kit can only be deleted when it is empty, and there is always at least one.

### Leaflets (dose tables at a glance)
**Home → Leaflets** lists, without typing anything, every medicine you have written in a fever
reading or a treatment, or keep in a kit. Names that start with the same word count as one
medicine (*Apiretal* and *Apiretal 100 mg/ml*). Medicines without a leaflet come first.

- **🔎 Find in CIMA** searches the medicine on [CIMA](https://cima.aemps.es/cima/publico/home.html),
  the database of the Spanish medicines agency (AEMPS). Each result has **View** (official
  leaflet page) and **Save leaflet**, which downloads the official leaflet PDF and keeps it here.
  If nothing is found, try the active ingredient (e.g. *paracetamol*).
- **+ Add leaflet** takes a photo of the paper leaflet, a PDF or a pasted screenshot, like any
  other form.
- **Doses at a glance**: copy the leaflet's dosing table (weight or age → dose, interval, maximum
  per day). It is shown in large text on the card, so you do not have to open the PDF.

Children's doses usually depend on weight. If the paediatrician gave you a different dose, that
one counts: write it in **Notes**.

- **💊 Add to a kit** opens the kit item form with the name (and the CIMA registration number,
  if the leaflet came from CIMA) already filled in; pick the kit and add expiry and quantity.
  **In kit: Home** on the card opens that kit.
- **Drag a photo or PDF onto a card** to attach it to that medicine's leaflet (created if it
  does not exist yet).
- **✎ Rename** next to a name fixes a typo everywhere at once: every fever reading, treatment,
  kit item and leaflet written with exactly that name. Other spellings (*Apiretal 100 mg/ml*)
  keep theirs; rename them too if needed.

**Find in CIMA** is the only part of the app that goes online, and only when you press it. To
turn it off, set `"leaflets": {"cima_lookup": false}` in `config/settings.json`.

### Documents
**Home → Documents → + Document**: type, holder, number, dates and a photo.

### Notifications and reminders
**🔔 + Notification** on any screen, or **Home → Reminders**. Quick buttons: **Now**,
**Tonight 20:00**, **Tomorrow 9:00**, **In 1 week**, **In 1 month**, or any date and time; optional
due date and repeat (weekly, monthly, yearly). In the bar: **Done** (or **Done → next** for
repeating ones), **Tomorrow**, **+1 week**, **Edit**.

The bar also shows **automatic alerts**: medicines expired or close to expiry, documents close
to expiry, scheduled vaccines due or overdue, treatment doses due, and configuration errors.
**Open** goes to the record, **Hide N days** silences it. The bar refreshes every minute while
the page is open. These alerts appear inside the app; it does not send phone notifications.

### Dates and times
- Records cannot be dated before the child's birth date (measurements on the birth day are
  fine). The date picker stops at the birth date, and the server refuses earlier dates. Changing
  a child's birth date to after existing records is refused too.
- Times use the browser's own time field (`--:--`). An empty time field shows `00:00` when you
  click it, so typing only the hour is enough: `21` gives 21:00. Leaving it without typing
  anything empties it again.

### Photos, screenshots, PDFs
In any form: **📷 Photo or file** (camera on a phone), drag files from the computer onto the
open form, or copy a screenshot and press **Ctrl+V** (Cmd+V on Mac). Large photos are reduced
automatically. 📎 in tables shows how many attachments a record has.

Clicking a photo or PDF opens it in a viewer over the page: **‹ ›** or the arrow keys go
through the other files of the same record, **Esc** or a click outside closes it, and **Open in
new tab** (or Ctrl+click) opens it in its own tab.

### PDF report
**Report** opens a window with everything ticked: choose child and period, untick sections,
**Generate PDF**, and pick **Save as PDF** in the print dialog (turn off "Headers and footers").
**Preview** shows the result without printing.

### Read the Timeline
- Top: weight (solid line, filled dots) and height (dashed, hollow dots) as WHO percentile.
- Lanes: fever days by maximum temperature, medicine doses (blue: fever readings; green:
  treatments), vaccines (faded = scheduled), events (bar = several days).
- *Illness episodes and weight*: fever days of 38 °C or more (or with a dose) and illness events
  less than 3 days apart form one episode; it shows the last weighing up to 60 days before and
  the first up to 60 days after. It places records side by side; it does not prove cause.

## 5. Configuration

### 5.1 Editable files (`config/`)

On first start the app copies its default files into `config/`. **Edit them with any text
editor, save, and reload the page**: no restart or rebuild is needed.

| File | What it contains | Used in |
|---|---|---|
| `contacts.json` | Useful phone numbers (`useful_numbers`) and International Vaccination Centres (`cvi`: list, province shown first, notes) | Settings; Vaccines → Travel |
| `vaccines_spain.json` | Spain childhood calendar (`spain_schedule`): vaccines, ages in months, notes, sources | Vaccines → Spain calendar |
| `travel.json` | Regions, vaccines to consider, country lists and flags (`travel`), minimum ages (`min_ages`), China detail (`china_travel`) | Vaccines → Travel |
| `home_kit.json` | Recommended kit (`home_kit`); each item has `type`: `medicine` or `supply` | Home → Kits |
| `settings.json` | Alert days, colours, photo size, default travel region, suggested reminders (`settings`) | Everywhere |

Rules:

- Each file is one JSON object `{ ... }`. Keys starting with `_` (like `_help`) are comments.
- Use a plain text editor (Notepad, VS Code, TextEdit in plain-text mode); keep the quotes and commas.
- **If a file has an error**, the app keeps working with the default values for that file and
  shows a red line in the alert bar with the file, line and column. **Settings → Children &
  backup → Configuration** shows the status of every file.
- **To go back to the original** of a file, delete it and restart (`docker compose restart`).
- A key may be defined in only one file.
- Check a file before reloading:
  - Windows: `Get-Content config\contacts.json -Raw | ConvertFrom-Json | Out-Null`
    (no output = valid).
  - Mac/Linux: `python3 -m json.tool config/contacts.json > /dev/null && echo valid`.

### 5.2 `settings.json`

| Key | Default | Meaning |
|---|---|---|
| `alerts.medicine_expiry_warning_days` | 60 | Medicine shown amber in the list this many days before it ends. |
| `alerts.medicine_expiry_alert_days` | 30 | Medicine appears in the alert bar this many days before it ends. |
| `alerts.vaccine_alert_days` | 7 | Scheduled vaccine appears in the bar this many days before. |
| `alerts.document_expiry_warning_days` | 180 | Document shown amber this many days before expiry. |
| `alerts.document_expiry_alert_days` | 90 | Document appears in the bar this many days before expiry. |
| `alerts.treatment_dose_alert_minutes` | 30 | Treatment dose appears in the bar this many minutes before it is due. |
| `alerts.checkup_reminder_days_before` | 14 | "Remind me to repeat it" appears this many days before the date. |
| `alerts.hide_alert_days` | 30 | Days that **Hide** silences an automatic alert. |
| `travel_default_region` | `east_asia` | Region opened first in Vaccines → Travel (a key of `travel.regions`). |
| `child_colours` | 6 colours | Colours given to new children (each child's colour can also be changed in its form). |
| `max_photo_side_px` | 2000 | Larger photos are reduced to this size before saving. |
| `leaflets.cima_lookup` | `true` | `false` hides **Find in CIMA** and the server refuses any lookup: the app never goes online. |
| `suggested_reminders` | 5 items | Buttons under Home → Reminders → Suggested reminders (`title`, `repeat`, `text`). |
| `reference_data_retrieved` | `2026-12-15` | Date shown next to the sources; update it when you review the data. |

### 5.3 Examples

**Change a phone number** (`config/contacts.json`): each centre is
`[community, province, city, centre, phone, email]`.

```json
["Comunitat Valenciana", "Valencia", "Valencia", "Sanidad Exterior (Plaza Temple 1)", "963 079 700", "comunicaciones_sanidad.valencia@correo.gob.es"]
```

**Show another province first** (`config/contacts.json`): `"priority_province": "Alicante"`.

**Add a useful number** (`config/contacts.json` → `useful_numbers.items`):

```json
{"name": "Paediatrician (private)", "phone": "600 000 000", "note": "Mon-Fri 9-14"}
```

**Warn earlier about expiring medicines** (`config/settings.json`):
`"medicine_expiry_alert_days": 45`.

**Use your community's vaccine ages** (`config/vaccines_spain.json`): edit `ages_months`,
e.g. `[2, 4, 11]`. Keep the vaccine names if you already recorded doses with them.

### 5.4 Container settings (`docker-compose.yml`)

| Variable | Default | Meaning |
|---|---|---|
| `APP_PASSWORD` | empty | Empty = no password. Set it before opening the app to phones (RUNBOOK section 4). |
| `APP_USER` | `family` | User name for the password prompt. |
| `APP_UID`, `APP_GID` | `1000` | Owner of the files in `data/` and `config/` (Linux: `id -u`, `id -g`). |
| `ports` | `127.0.0.1:8080:8080` | Only this computer. `8080:8080` opens it to the home network. |

Apply changes with `docker compose up -d`.

## 6. Your data

- `data/kids.db`: SQLite database with every record.
- `data/attachments/`: photos and PDFs.
- `data/.gitignore`: written by the app so that Git never includes this folder, even if the
  project's own `.gitignore` is missing.
- `config/`: your settings (not part of the JSON backup: copy the folder too).

Nothing is stored inside the container, so rebuilding or deleting it does not lose data. A
database from an older version is upgraded automatically on start.

Backups: **Settings → Children & backup → Download backup** (records and photos in one JSON
file), `tools/backup.sh`, or a copy of the folders. Details and restore: RUNBOOK sections 5-6.

## 7. Privacy and security

- The page loads no external scripts, fonts or images. External addresses are only the source
  links, which open if you click them.
- The server makes one kind of outbound connection, and only when you press **Find in CIMA** or
  **Save leaflet** in Home → Leaflets: HTTPS requests to `cima.aemps.es` carrying the medicine
  name or registration number, never your children's data. Downloads from any other address are
  refused, redirects included. `leaflets.cima_lookup: false` turns it off.
- By default only this computer can open the app (`127.0.0.1`).
- For phones at home: set `APP_PASSWORD` and open the port to the home network (RUNBOOK
  section 4). The connection is plain HTTP: never forward the port on your router.
- `/api/health` answers without password and returns only `{"status": "ok"}`, for Docker's
  health check.
- Backups contain everything, photos included: keep them like the paper health book.

## 8. Reference data and sources

| Data | Source | Where |
|---|---|---|
| Growth curves | WHO Child Growth Standards 2006 (0-5 y), WHO Growth Reference 2007 (5-19 y); LMS tables from `rcpchgrowth` 4.6.6 | `app/static/who_lms.json` |
| Spain calendar 2026 | Consejo Interterritorial del SNS (approved 12 Dec 2025); exact ages from the Castilla-La Mancha 2026 technical document | `config/vaccines_spain.json` |
| Travel: regions, country lists, minimum ages | CDC Yellow Book 2026 disease chapters and family travel chapter | `config/travel.json` |
| China detail, CVI fee (19.46 EUR, tasa 058 of 10 Dec 2025) | CDC Yellow Book 2026; Ministerio de Sanidad | `config/travel.json` |
| Vaccination centres | Ministerio de Sanidad list (extracted 14 Dec 2026); Delegación del Gobierno (Valencia); BOE-A-2024-21114 | `config/contacts.json` |
| Poison information phone | Ministerio de Justicia | `config/contacts.json` |
| Home kit | AEP En Familia (revised 8 Jul 2025); Comunidad de Madrid | `config/home_kit.json` |
| 14 allergens | Regulation (EU) No 1169/2011, Annex II | `app/static/app.js` (`ALLERGENS`) |

Each item links to its source inside the app. Calendars, fees and phone numbers change: review
the `config/` files once a year (RUNBOOK section 9).

Percentiles use the LMS method: `z = ((x / M)^L - 1) / (L * S)` (or `ln(x / M) / S` when L = 0),
percentile = normal CDF of z. From 0 to 2 years the WHO curve is recumbent length and from
2 years standing height (about 0.7 cm lower), so a small step at 24 months is normal.

## 9. Limitations

- Not medical advice; the paediatrician and the vaccination centre decide.
- Vaccine ages differ by autonomous community; the defaults are Castilla-La Mancha's (editable).
- Travel minimum ages are those of US-licensed products (CDC); Spanish leaflets may differ.
  Travel risk often covers only part of a country; polio and cholera areas change often.
- Vaccination centre phones were extracted automatically; confirm them before calling.
- One shared login, no per-person accounts or change history.
- Alerts appear inside the app; no push notifications.
- Find in CIMA covers medicines authorised in Spain. The dose summary is what you copy from the
  leaflet; the app does not read the PDF.
- WHO references end at 10 years (weight), 5 years (head) and 19 years (height).

## 10. For developers

### Layout

```
kids-health-log/
├── Dockerfile                 Python 3.12-slim, no extra packages
├── docker-compose.yml         Port, password, user id, data and config folders
├── README.md / RUNBOOK.md
├── app/
│   ├── server.py              HTTP server + JSON API + SQLite + config loader (standard library only)
│   ├── config_defaults/       Default config files, copied to config/ on first start
│   └── static/                index.html, app.js (screens, SVG charts, forms), style.css, who_lms.json
├── tools/
│   ├── backup.sh              Download a backup and keep the newest N
│   └── build_who_data.py      Regenerate who_lms.json
└── tests/
    ├── test_app.py            API, attachments, backup/restore, migration, config, password
    └── test_growth_math.js    Percentile maths against WHO values
```

### API

| Method and path | Purpose |
|---|---|
| `GET /api/<table>` | List rows. Tables: `children`, `measurements`, `fever_readings`, `vaccines`, `notes` (events), `kits`, `medicines` (`category`: `medicine` or `supply`; `kit_id`), `reminders`, `dismissals`, `treatments`, `treatment_doses`, `foods`, `documents`, `leaflets`. Filters: `child_id`, `treatment_id`; `from`, `to` (YYYY-MM-DD) on dated tables. |
| `POST /api/<table>` · `PUT /api/<table>/<id>` · `DELETE /api/<table>/<id>` | Create, update some fields, delete (deleting a record deletes its attachments; deleting a child deletes its records). |
| `GET/POST /api/attachments?resource=&row_id=` | List or upload (raw body, `Content-Type`, `X-Filename`; PNG, JPEG, WEBP, GIF or PDF, max 15 MB). |
| `GET /api/attachments/<id>/file` · `DELETE /api/attachments/<id>` | Download or delete a file. |
| `GET /api/cima/search?name=` | Search CIMA by name (at least 3 letters). Returns `results` with `nregistro`, `name`, `holder`, `marketed`, `leaflet_pdf`, `leaflet_html`; 502 if CIMA cannot be reached. |
| `POST /api/rename_medicine` | Body `{"from": "...", "to": "..."}`: replaces that exact medicine name in fever readings, treatments, kit items and leaflets; returns the counts per table. |
| `POST /api/leaflets/<id>/cima` | Body `{"nregistro": "..."}`: downloads that medicine's leaflet PDF from CIMA and attaches it to the leaflet. |
| `GET /api/config` | Merged configuration, file list and errors. |
| `GET /api/export` · `POST /api/import` | Full backup with photos / restore (**replaces all data**). |
| `GET /api/export.csv?table=` | CSV of one table. |
| `GET /api/health` | `{"status": "ok"}`, no password needed. |

### Run and test without Docker

Python 3 (tested with 3.13; the image uses 3.12) and Node.js for the maths test:

```bash
DATA_DIR=./data CONFIG_DIR=./config PORT=8080 python3 app/server.py
python3 tests/test_app.py          # uses temporary folders
node tests/test_growth_math.js
```

Regenerate the WHO file:

```bash
pip download rcpchgrowth==4.6.6 --no-deps -d /tmp/rc
python3 tools/build_who_data.py /tmp/rc/rcpchgrowth-4.6.6-py3-none-any.whl app/static/who_lms.json
```

---

Author: chsanleo@gmail.com
