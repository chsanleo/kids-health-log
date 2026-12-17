# Kids Health Log - Runbook

Step-by-step operations: install, daily running, phone access, backups, restore, updates,
moving to another computer, routine checks and troubleshooting. For what the app does and how
to use each tab, see [README.md](README.md).

All commands are run from the `kids-health-log` folder (the one with `docker-compose.yml`).

## Contents

1. [At a glance](#1-at-a-glance)
2. [First installation](#2-first-installation)
3. [Start, stop, status, logs](#3-start-stop-status-logs)
4. [Use it from phones at home](#4-use-it-from-phones-at-home)
5. [Backups](#5-backups)
6. [Restore](#6-restore)
7. [Update to a new version](#7-update-to-a-new-version)
8. [Move to another computer](#8-move-to-another-computer)
9. [Routine checks](#9-routine-checks)
10. [Troubleshooting](#10-troubleshooting)
11. [Keeping the code in Git](#11-keeping-the-code-in-git)
12. [Uninstall](#12-uninstall)

## 1. At a glance

| Item | Value |
|---|---|
| Address | http://localhost:8080 (this computer) |
| Container name | `kids-health-log` |
| Data folder | `./data/` (`kids.db` + `attachments/`) |
| Editable configuration | `./config/` (phones, calendars, travel, home kit, alert settings; README section 5) |
| Container settings | `docker-compose.yml` |
| Health check | http://localhost:8080/api/health → `{"status": "ok"}` |
| Backup script | `tools/backup.sh` |
| Internet needed | Only to build the image the first time (downloads `python:3.12-slim`). |

## 2. First installation

1. Install Docker:
   - Windows or Mac: Docker Desktop.
   - Linux: Docker Engine with the Compose plugin.
2. Unzip `kids-health-log.zip` where you want to keep it, for example `~/kids-health-log`.
   The data will live in the `data/` subfolder there.
3. **Linux only:** check your user id.
   ```bash
   id -u; id -g
   ```
   If either is not `1000`, put those numbers in `APP_UID` and `APP_GID` in
   `docker-compose.yml`. This makes the files in `data/` belong to you.
4. Build and start:
   ```bash
   docker compose up -d --build
   ```
   On Windows, the whole installation in PowerShell (Docker Desktop open):
   ```powershell
   Expand-Archive "$HOME\Downloads\kids-health-log.zip" -DestinationPath "$HOME"
   cd "$HOME\kids-health-log"
   docker compose up -d --build
   Start-Process "http://localhost:8080"
   ```
5. Open http://localhost:8080 and add your children (**Children & backup → + Add child**).
6. Make a first backup straight away (section 5) to check it works.

The container restarts by itself after a reboot (`restart: unless-stopped`) as long as Docker
starts with the computer (Docker Desktop: Settings → General → Start when you sign in).

## 3. Start, stop, status, logs

| Task | Command |
|---|---|
| Start (or apply changes to `docker-compose.yml`) | `docker compose up -d` |
| Stop (data is kept) | `docker compose down` |
| Restart | `docker compose restart` |
| Status (should say `healthy` after about a minute) | `docker compose ps` |
| Live logs (Ctrl+C to leave) | `docker compose logs -f` |
| Last 50 log lines | `docker compose logs --tail 50` |
| Is it answering? | `curl http://localhost:8080/api/health` |

A normal start prints:

```
Kids Health Log listening on :8080 (data=/data, basic auth disabled)
```

`basic auth enabled` means a password is set.

## 4. Use it from phones at home

1. Choose a long password.
2. Edit `docker-compose.yml`:
   ```yaml
       ports:
         - "8080:8080"
       environment:
         - APP_USER=family
         - APP_PASSWORD=your-long-password
   ```
3. Apply: `docker compose up -d`
4. Find the computer's address on your home network:
   - Windows: `ipconfig` → "IPv4 Address" (for example `192.168.1.20`).
   - Mac: `ipconfig getifaddr en0` (Wi-Fi).
   - Linux: `hostname -I` (first number).
5. On the phone, open `http://192.168.1.20:8080` (your number), enter `family` and the password.
6. Optional: browser menu → "Add to Home screen" to open it like an app.

Rules:
- Never forward port 8080 on your router and never expose it to the internet: the connection
  is plain HTTP.
- If the computer's address changes after a router restart, give it a fixed address (DHCP
  reservation) in the router.
- The firewall of the computer may ask to allow Docker on private networks: allow it only for
  private networks.

## 5. Backups

A backup has every record and every photo. Keep at least one copy **outside** this computer
(external disk, another computer, an encrypted cloud folder).

### 5.1 From the app (simplest)
**Children & backup → Download backup (JSON)**. The file is named
`kids-health-log-YYYY-MM-DD.json`.

### 5.2 With the script (Linux, Mac, or Windows with Git Bash/WSL; needs `curl`)
```bash
tools/backup.sh ./backups
```
- Keeps the newest 30 files by default (`KHL_KEEP=10 tools/backup.sh ./backups` to change).
- With a password: `KHL_PASSWORD=your-long-password tools/backup.sh ./backups`.
- Another address: `KHL_URL=http://192.168.1.20:8080 tools/backup.sh ./backups`.
- It checks that the download really is a Kids Health Log backup before saving it, and exits
  with an error (and keeps nothing new) if the password is wrong or the app is down.

### 5.3 Automatic nightly backup (Linux or Mac, cron)
`crontab -e` and add one line (change the paths; this runs at 03:15):
```
15 3 * * * cd /home/you/kids-health-log && KHL_PASSWORD=your-long-password tools/backup.sh /home/you/kids-backups >> /home/you/kids-backups/backup.log 2>&1
```
On Windows, Task Scheduler can run the same download every night with PowerShell:
```powershell
Invoke-WebRequest http://localhost:8080/api/export -OutFile "$HOME\kids-backups\kids-health-log-$(Get-Date -Format yyyy-MM-dd).json"
```
With a password, add the header:
```powershell
$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("family:your-long-password"))
Invoke-WebRequest http://localhost:8080/api/export -Headers @{ Authorization = "Basic $b64" } -OutFile "$HOME\kids-backups\kids-health-log-$(Get-Date -Format yyyy-MM-dd).json"
```
This command does not delete old files.

### 5.4 Copy of the data and config folders
With the app stopped (`docker compose down`), copy the whole `data/` folder, and `config/` if
you changed any setting. Start again afterwards. This is the fastest way for large photo
collections.

The JSON backup (5.1-5.3) contains records and photos, **not** the `config/` folder: if you
edited configuration files, keep a copy of `config/` too.

### 5.5 Test your backups
Every few months, restore the latest backup into a test copy (section 6.3) and check that the
children, records and a few photos are there. A backup that was never restored is not proven.

## 6. Restore

**Restoring replaces everything currently in the app.** Make a backup of the current state first.

### 6.1 From the app
**Children & backup → Restore from backup…**, choose the `.json` file, confirm. The app shows
how many children, measurements, readings, vaccines, events, medicines and attachments were restored.

### 6.2 From the command line
```bash
curl --fail -X POST -H "Content-Type: application/json" \
     --data-binary @backups/kids-health-log-2026-12-15_031500.json \
     http://localhost:8080/api/import
```
Add `-u family:your-long-password` if a password is set. The answer lists the counts restored.

Windows PowerShell:
```powershell
Invoke-RestMethod -Method Post -Uri "http://localhost:8080/api/import" -ContentType "application/json" -InFile "$HOME\kids-backups\kids-health-log-2026-12-16.json"
```

### 6.3 Restore into a test copy (without touching the real one)
```bash
mkdir -p /tmp/khl-test
DATA_DIR=/tmp/khl-test PORT=8099 python3 app/server.py
```
In another terminal, run the command of 6.2 against `http://localhost:8099`, then open
http://localhost:8099 to check. Stop with Ctrl+C and delete `/tmp/khl-test`.

### 6.4 From a copy of the data folder
```bash
docker compose down
mv data data-before-restore
cp -r /path/to/backup/data ./data
docker compose up -d
```

## 7. Update to a new version

1. Back up (section 5).
2. Stop: `docker compose down`
3. Replace every file of the app with the new version **except** the `data/` and `config/`
   folders. Keep your own `docker-compose.yml` settings (port, password, user id), or copy them
   into the new one. New configuration files that did not exist before are added to `config/`
   automatically; your edited files are never overwritten. If a new version changes the default
   content of a file you never edited and you want it, delete that file from `config/` and restart.
4. Build and start: `docker compose up -d --build`
5. Check: `docker compose ps` shows `healthy`, and the app opens with your data.

Database changes between versions are applied automatically when the app starts; old data is
kept. If something goes wrong, go back to the previous version's files and restore the backup
of step 1.

## 8. Move to another computer

1. On the old computer: `docker compose down`, then copy the whole `kids-health-log` folder
   (including `data/` and `config/`), or make a JSON backup and copy `config/`.
2. On the new computer: install Docker, place the folder, follow section 2 (step 3 on Linux).
3. If you used a JSON backup instead: install fresh, then restore (section 6.1).

## 9. Routine checks

| When | What |
|---|---|
| Once, after installing | **Reminders → Suggested reminders**: add "Download a backup" and "Review medicines at home" (monthly) and "Review vaccine guide data" (yearly) so the app reminds you of the rows below. |
| After every doctor or A&E visit | Add an **Event** with a photo of the report. |
| When a treatment is prescribed | **Treatments → + Treatment**; mark each dose with **✓ Given now** from the top bar. |
| When a new document arrives | **Documents**: number, expiry, photo. |
| After every vaccine | Record it in **Vaccines** with a photo of the health book page. |
| Monthly | **Home → Kits → only to review**: throw away expired items at the pharmacy collection point, replace what is missing in the kit. |
| 4 to 8 weeks before a trip | **Vaccines → Travel**: check the destination, ages and advice; call the vaccination centre. |
| Every few months | Test a restore (section 5.5). |
| Once a year (January) | Review the files in `config/` against their sources (below). |

### Yearly review of the reference data
The files in `config/` are a snapshot from 15 December 2026. Each section lists its sources:

1. `config/vaccines_spain.json`: compare `spain_schedule.items` with the new year's calendar of
   your autonomous community and of the Ministerio de Sanidad.
2. `config/travel.json`: open the CDC pages in `travel.vaccines.*.url`, `china_travel.sources`
   and `min_ages.source`; update the country lists in `travel.lists` (yellow fever, meningitis
   belt and polio change over time) and the fee in `china_travel.costs`.
3. `config/contacts.json`: open `cvi.official_url` and check the phone numbers of your province;
   check `useful_numbers`.
4. `config/home_kit.json`: check the AEP En Familia page in `home_kit.sources`.
5. `config/settings.json`: set `reference_data_retrieved` to the date of your review.

Edit with any text editor, save, reload the page. If something is wrong, the alert bar shows
the file, line and column, and **Settings → Children & backup → Configuration** lists the status
of every file. Check a file without the app:

- Windows: `Get-Content config\travel.json -Raw | ConvertFrom-Json | Out-Null` (no output = valid)
- Mac/Linux: `python3 -m json.tool config/travel.json > /dev/null && echo valid`

## 10. Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| Page does not open at http://localhost:8080 | Container not running | `docker compose ps`; if missing, `docker compose up -d`; read `docker compose logs --tail 50`. |
| `port is already allocated` when starting | Another program uses 8080 | Change the mapping to `"127.0.0.1:8081:8080"` and open http://localhost:8081. |
| Log says `ERROR: cannot write to the data folder ... or the config folder` | Wrong owner of `data/` or `config/` (Linux) | Set `APP_UID`/`APP_GID` to `id -u`/`id -g`, then `docker compose up -d`. The app fixes the owner of both folders on start. |
| Container keeps restarting | Error at start | `docker compose logs --tail 50` shows the reason. |
| `docker compose ps` says `unhealthy` | App not answering inside the container | `docker compose restart`; if it repeats, check the logs. |
| Phone cannot connect | Port bound to 127.0.0.1, firewall, or wrong address | Section 4: use `"8080:8080"`, allow Docker on private networks, check the computer's address. |
| Password prompt keeps coming back | Wrong user or password | User is `APP_USER` (default `family`). To reset: edit `APP_PASSWORD` in `docker-compose.yml`, `docker compose up -d`. |
| "Could not reach the server" in the page | App stopped or restarting | Wait a few seconds and reload; otherwise see the first row. |
| Ctrl+V does not attach a screenshot | Form not focused, or nothing image-like in the clipboard | Click inside the open form first, then Ctrl+V. Or save the screenshot and use **📷 Photo or file**. |
| iPhone photo rejected ("Only PNG, JPEG, WEBP, GIF images and PDF files") | Photo stored as HEIC | Take the photo from the app's **📷** button, or set iPhone Settings → Camera → Formats → Most Compatible. |
| "File is empty or larger than 15 MB" | Large PDF or file | Reduce the PDF, or attach a photo of the page instead. |
| Restore says "Not a kids-health-log export file" | Wrong file | Use a `kids-health-log-*.json` file from the app or `tools/backup.sh`. |
| A vaccine shows "not recorded" although it was given | Name or dose text differ | Open it from **Vaccines → Spain calendar → Record**, or edit the existing record so name and dose match exactly. |
| A treatment shows "due … days ago" | Doses not marked as given | Mark them with **Given at…**, or **Stop treatment** if it ended. Each next dose counts from the last dose recorded. |
| A notification set "Tomorrow 9:00" is not in the bar | It is scheduled for later | It appears at that date and time; until then it is under **Reminders → Upcoming**. |
| PDF report is cut or has page headers | Browser print settings | In the print dialog: printer "Save as PDF", paper A4, turn off "Headers and footers", keep "Background graphics" on. |
| A reminder does not appear | "Show from" is in the future, it is done, or it belongs to another child | **Reminders** lists them as "Upcoming" or "Done"; select **All** in the child chips. |
| Red line "Configuration file config/…: line N, column M" | Typo in that file (missing comma or quote) | Open the file at that line, fix it, reload. Meanwhile the app uses the default values for that file. To start over: delete the file and `docker compose restart`. |
| A change in `config/` does not show | Page not reloaded, or edited the copy in `app/config_defaults/` | Reload the page. Edit the files in `config/` (next to `data/`), not those inside `app/`. |
| "Could not reach cima.aemps.es" in Home → Leaflets | No internet, a VPN or exit node blocking it, or CIMA down | Check the internet connection on the computer running Docker, then try again. Meanwhile open the leaflet on the CIMA website, download it and attach it with **+ Add leaflet**. |
| "CIMA lookup is switched off" | `leaflets.cima_lookup` is `false` in `config/settings.json` | Set it to `true` and reload, or attach leaflets by hand. |
| Find in CIMA returns nothing | Brand written differently, or not authorised in Spain | Search by active ingredient (*paracetamol*, *ibuprofeno*), or attach a photo of the leaflet. |
| Growth chart has no curves | Child's sex or birth date missing or wrong | Edit the child in **Children & backup**. |
| A measurement is "outside the WHO age range" | Weight after 10 y, head after 5 y | Expected: there is no WHO reference beyond those ages. |

## 11. Keeping the code in Git

The project's `.gitignore` leaves out `data/`, `config/` and backup files, and the app also writes
`data/.gitignore` so the data folder is ignored even without the project's file. Before the
first commit, check with `git status` that nothing from `data/` or `config/` appears.

If data was committed before these files existed, stop tracking it (the files stay on disk):

```bash
git rm -r --cached data config
git commit -m "Stop tracking personal data"
```

If that commit was already pushed, the data is still in the repository's history. Removing it
needs a history rewrite (for example with `git filter-repo`) or deleting and recreating the
repository; meanwhile keep the repository private.

## 12. Uninstall

```bash
docker compose down
docker image rm kids-health-log:2.0
```
Then delete the `kids-health-log` folder. **This deletes `data/` and `config/`**: make and keep a backup first.

---

Author: chsanleo@gmail.com
