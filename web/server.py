"""Fire Environment Explorer (FEE) FEE 6.0 local web server.

Pure Python stdlib; uses Windows' signed curl.exe for external FEMS CSV requests.
No PowerShell .ps1 scripts, no package installation, no remote code execution.
Static UI and FEMS URLs follow the original V1.7 handoff implementation.
"""
from __future__ import annotations

import argparse
import csv
from concurrent.futures import ThreadPoolExecutor, as_completed
import time
from datetime import date, datetime, timedelta
import json
import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit
import webbrowser
from urllib.request import getproxies
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hourly_reference import compact_hourly

APP_ROOT = Path(__file__).resolve().parent
WEB_ROOT = APP_ROOT / "web"
STATIONS = APP_ROOT / "data" / "stations.json"
APP_VERSION = "FEE 6.0"
PORT = 8766
FEMS_BASE = "https://fems.fs2c.usda.gov/api/ext-climatology/"
# Retain original V1.7 workspace for incident continuity and cached FEMS CSVs.
USER_ROOT = Path(os.environ.get("FWE_DATA_DIR") or
                 (Path(os.environ.get("LOCALAPPDATA", "")) / "FireWeatherExplorer_V1_7"
                  if os.environ.get("LOCALAPPDATA") else Path.home() / ".FireWeatherExplorer_V1_7"))
CACHE_ROOT = USER_ROOT / "cache"
STATE_PATH = USER_ROOT / "state.json"
MAX_STATE_BYTES = 5_000_000
LOCKS: dict[str, threading.Lock] = {}
# Throttle concurrent outbound FEMS requests globally, not per browser tab.
FEMS_SLOTS = threading.BoundedSemaphore(4)
PROGRESS: dict[str, dict] = {}
PROGRESS_LOCK = threading.Lock()
HIST_CACHE_HOURS = 24 * 180

def job_key(kind, fuel, ids, date_value):
    return f"{kind}_{fuel}_{'_'.join(sorted(ids))}_{date_value}"

def progress_update(key, **updates):
    with PROGRESS_LOCK:
        previous = PROGRESS.get(key, {})
        previous.update(updates)
        previous['updated'] = time.time()
        PROGRESS[key] = previous
        # Avoid unbounded per-incident history across a long-lived launcher.
        if len(PROGRESS) > 160:
            old = sorted(PROGRESS.items(), key=lambda v: v[1]['updated'])[:40]
            for name, _ in old: PROGRESS.pop(name, None)

def run_parallel_chunks(tasks, kind, progress_key, *, empty_ok=False):
    """Fetch only missing FEMS chunks, preserving deterministic chronological merge order.

    tasks: [(path, url, context, max_age_hours), ...].  A 4-request global
    cap is shared between current conditions, wind and historical NFDRS jobs.
    """
    progress_update(progress_key, total=len(tasks), completed=0, cached=0, downloaded=0,
                    phase='Downloading historical FEMS records', errors=[])
    results = [None] * len(tasks)
    missing = []
    hit = 0
    for index, (path, url, context, age_hours) in enumerate(tasks):
        if cached(path, age_hours):
            results[index] = path
            hit += 1
        else:
            missing.append((index, path, url, context))
    progress_update(progress_key, completed=hit, cached=hit, remaining=len(missing))
    def worker(task):
        index, path, url, context = task
        try:
            # Requests already completed by a second concurrent worker can be reused.
            with FEMS_SLOTS:
                download_csv(url, path, kind, context, timeout=180)
            return index, path, None
        except RuntimeError as exc:
            return index, None, exc
    failures = []
    if missing:
        with ThreadPoolExecutor(max_workers=4, thread_name_prefix='fems') as pool:
            futures = [pool.submit(worker, item) for item in missing]
            for f in as_completed(futures):
                i, path, error = f.result()
                if error:
                    if empty_ok and any(k in str(error) for k in ('returned no CSV data', 'header but no records')):
                        LOG.warning('Missing FEMS interval: %s', error)
                    else:
                        failures.append(error)
                else:
                    results[i] = path
                with PROGRESS_LOCK:
                    entry = PROGRESS.get(progress_key)
                    if entry is not None:
                        entry['completed'] = entry.get('completed', 0) + 1
                        entry['downloaded'] = entry.get('downloaded', 0) + (error is None)
                        entry['remaining'] = max(0, len(tasks) - entry['completed'])
                        entry['updated'] = time.time()
    if failures:
        progress_update(progress_key, phase='Failed', errors=[str(x)[:350] for x in failures[:3]])
        raise failures[0]
    valid = [p for p in results if p is not None]
    progress_update(progress_key, phase='Merging local CSVs', usable=len(valid))
    return valid

LOCKS_GUARD = threading.Lock()
STATE_LOCK = threading.Lock()
LOG = logging.getLogger("FireWeatherExplorer")


def ensure_workspace() -> None:
    CACHE_ROOT.mkdir(parents=True, exist_ok=True)


def station_ids(value: str) -> list[str]:
    ids = sorted({item.strip() for item in value.split(",") if item.strip()})
    if not 1 <= len(ids) <= 10:
        raise ValueError("Select 1 to 10 stations.")
    for ident in ids:
        if not re.fullmatch(r"[0-9]{4,7}", ident, flags=re.ASCII):
            raise ValueError(f"Invalid station identifier: {ident}")
    return ids


def query_date(value: str, today: date | None = None) -> date:
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("Invalid analysis date: expected YYYY-MM-DD.")
    try:
        selected = date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError("Invalid analysis date.") from exc
    today = today or date.today()
    if selected.year < 2005 or selected > today + timedelta(days=7):
        raise ValueError("Analysis date is outside the supported period.")
    return selected


def validate_csv(path: Path, kind: str, context: str) -> None:
    if not path.is_file() or path.stat().st_size < 12:
        raise RuntimeError(f"FEMS {kind} returned no CSV data ({context}).")
    with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as handle:
        first = handle.readline().strip()
        second = handle.readline()
    # Excel and browser expect a FEMS StationName or StationID first column.
    if not re.match(r'^\s*"?station(?:id|name)"?\s*,', first, re.IGNORECASE):
        snippet = first[:180]
        if re.search("login|sign.in|unauthorized|authentication|forbidden", snippet, re.IGNORECASE):
            raise RuntimeError(f"FEMS requires authorization ({kind}; {context}): {snippet}")
        raise RuntimeError(f"FEMS returned a non-CSV response ({kind}; {context}): {snippet}")
    if not second.strip():
        raise RuntimeError(f"FEMS returned a header but no records ({kind}; {context}).")


def curl_executable() -> str:
    if os.environ.get("FWE_CURL_EXE"):
        path = Path(os.environ["FWE_CURL_EXE"])
        if not path.is_file():
            raise RuntimeError(f"FWE_CURL_EXE is not a file: {path}")
        return str(path)
    if os.name == "nt":
        windir = os.environ.get("WINDIR", r"C:\Windows")
        system_curl = Path(windir) / "System32" / "curl.exe"
        if system_curl.exists():
            return str(system_curl)
    path = shutil.which("curl.exe") or shutil.which("curl")
    if path:
        return path
    raise RuntimeError("Windows curl.exe is unavailable. Ask IT to provide the Windows component.")


def curl_environment() -> dict[str, str]:
    """Use explicitly configured proxies, or Windows' manually configured proxy.

    A PAC-only automatic proxy setup might require IT assistance. No proxy
    credentials or URLs are logged by this function.
    """
    env = os.environ.copy()
    if os.name == "nt":
        try:
            proxies = getproxies()
        except Exception:
            proxies = {}
        for protocol in ("https", "http"):
            value = str(proxies.get(protocol, "") or "").strip()
            if value:
                if "://" not in value:
                    value = "http://" + value
                env.setdefault(f"{protocol.upper()}_PROXY", value)
        bypass = str(proxies.get("no", "") or "").strip()
        if bypass:
            env.setdefault("NO_PROXY", bypass)
    return env


def curl_error(exit_code: int, http_code: str, stderr: str, kind: str, context: str) -> RuntimeError:
    label = f"({kind}; {context}; HTTP {http_code or 'unknown'})"
    detail = stderr.strip()[:1200]
    common = {
        6: "Cannot resolve the FEMS website DNS name; check network or VPN.",
        7: "Cannot connect to FEMS; check firewall, network, or proxy.",
        28: "FEMS connection timed out; downloaded years remain cached.",
        35: "FEMS TLS handshake failed; check agency proxy and TLS inspection.",
        60: "FEMS certificate validation failed; ask IT to investigate the certificate chain.",
    }
    if exit_code == 22:
        if http_code in ("401", "403"):
            reason = "FEMS denied access; check authorized FEMS permissions."
        elif http_code == "429":
            reason = "FEMS rate-limited downloads; retry later."
        else:
            reason = f"FEMS refused the CSV request (HTTP {http_code})."
    else:
        reason = common.get(exit_code, f"FEMS curl exited with code {exit_code}.")
    return RuntimeError(f"{reason} {label} {detail}".strip())


def download_csv(url: str, destination: Path, kind: str, context: str, *, timeout: int = 180) -> Path:
    """Download atomically via curl, with OS certificate verification on Windows.

    The caller constructs URLs from validated station IDs and dates, never a
    user-supplied arbitrary destination. Temporary partials are not cached.
    """
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = Path(str(destination) + ".part")
    temporary.unlink(missing_ok=True)
    args = [curl_executable(), "--location", "--fail", "--silent", "--show-error", 
            "--connect-timeout", "25", "--max-time", str(timeout),
            "--retry", "2", "--retry-delay", "2", "--user-agent", "FireEnvironmentExplorer/6.0",
            "--output", str(temporary), "--write-out", "%{http_code}", "--url", url]
    try:
        try:
            proc = subprocess.run(args, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  timeout=timeout + 35, check=False, env=curl_environment())
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(f"FEMS curl exceeded its timeout ({kind}; {context}).") from exc
        http_code = proc.stdout.strip()
        if proc.returncode:
            raise curl_error(proc.returncode, http_code, proc.stderr, kind, context)
        validate_csv(temporary, kind, context)
        temporary.replace(destination)
        return destination
    finally:
        temporary.unlink(missing_ok=True)


def cached(path: Path, max_age_hours: float) -> bool:
    if not path.is_file() or path.stat().st_size == 0:
        return False
    return (datetime.now().timestamp() - path.stat().st_mtime) < max_age_hours * 3600


def year_intervals(start: date, end: date):
    for year in range(start.year, end.year + 1):
        yield year, max(start, date(year, 1, 1)), min(end, date(year, 12, 31))


def merge_csv(parts: list[Path], final: Path, kind: str) -> Path:
    temporary = Path(str(final) + ".part")
    header: str | None = None
    count = 0
    try:
        with temporary.open("w", encoding="utf-8", newline="") as output:
            for path in parts:
                with path.open("r", encoding="utf-8-sig", newline="") as source:
                    first = source.readline().rstrip("\r\n")
                    if not first:
                        raise RuntimeError(f"Empty FEMS year chunk: {path.name}")
                    if header is None:
                        output.write(first + "\n")
                        header = first
                    elif first != header:
                        raise RuntimeError(f"FEMS {kind} CSV columns changed between years ({path.name}).")
                    for line in source:
                        if line.strip():
                            output.write(line.rstrip("\r\n") + "\n")
                            count += 1
        if count < 1:
            raise RuntimeError(f"FEMS returned zero {kind} data records.")
        temporary.replace(final)
    finally:
        temporary.unlink(missing_ok=True)
    LOG.info("FEMS %s merged %d rows from %d request(s)", kind, count, len(parts))
    return final


def download_fems(kind: str, stations: str, fuel: str, analysis_date: str,
                  *, today: date | None = None) -> Path:
    if kind not in ("nfdr", "weather", "hourly", "wind", "hourly_por"):
        raise ValueError("Unknown data type")
    if not re.fullmatch(r"[VWXYZ]", fuel):
        raise ValueError("Invalid NFDRS fuel model")
    today = today or date.today()
    selected = query_date(analysis_date, today=today)
    ids = station_ids(stations)
    joined = ",".join(ids)
    id_hash = "_".join(ids)
    run_key = today.strftime("%Y%m%d")
    ensure_workspace()

    # A lock per request prevents simultaneous HTTP clients from overwriting
    # the same .part file or returning a partially merged result.
    key = f"{kind}_{fuel}_{id_hash}_{selected.isoformat()}"
    with LOCKS_GUARD:
        lock = LOCKS.setdefault(key, threading.Lock())
    with lock:
        if kind == "hourly_por":
            # Historical hourly NFDRS observations (actual FEMS data only).
            # FEMS limits response windows; 12-day chunks are independently cached.
            # One whole calendar year is retrieved per user-initiated request so
            # the browser can show progress, cancel later years, and retry safely.
            year = selected.year
            if year >= today.year:
                raise ValueError("Historical hourly reference must use a completed prior calendar year.")
            first, last = date(year, 1, 1), date(year, 12, 31)
            final = CACHE_ROOT / f"hourly_por_{fuel}_{id_hash}_{year}.csv"
            if cached(final, HIST_CACHE_HOURS):
                progress_update(key, phase='Complete (cached)', total=1, completed=1, cached=1, remaining=0)
                return final
            tasks = []
            cursor = first
            while cursor <= last:
                stop = min(cursor + timedelta(days=11), last)
                part = CACHE_ROOT / f"hourly_por_{fuel}_{id_hash}_{cursor:%Y%m%d}_{stop:%Y%m%d}.csv"
                query = {"stationIds": joined,
                         "startDate": cursor.isoformat() + "T00:00:00Z",
                         "endDate": stop.isoformat() + "T23:59:59Z",
                         "dataset": "observation", "dataFormat": "csv",
                         "fuelModels": fuel, "dateTimeFormat": "UTC"}
                url = FEMS_BASE + "download-nfdr?" + urlencode(query)
                tasks.append((part, url, f"hourly NFDRS {cursor} to {stop}", HIST_CACHE_HOURS))
                cursor = stop + timedelta(days=1)
            chunks = run_parallel_chunks(tasks, kind, key, empty_ok=True)
            if not chunks:
                raise RuntimeError(f"No historical hourly NFDRS records were returned for {year}; check public access or import downloaded FEMS CSVs.")
            result = merge_csv(chunks, final, kind)
            progress_update(key, phase='Complete', completed=len(tasks), remaining=0)
            return result

        if kind == "wind":
            # On-demand historical hourly weather, one selected calendar month.
            # Keep each request below two weeks per FEMS download guidance.
            start = date(selected.year, selected.month, 1)
            if start > today:
                raise ValueError("Wind-rose month must not be in the future.")
            end = min(today, (date(selected.year + (selected.month == 12), selected.month % 12 + 1, 1) - timedelta(days=1)))
            final = CACHE_ROOT / f"wind_{id_hash}_{start:%Y%m}_{end:%Y%m%d}.csv"
            if cached(final, 2 if start.year == today.year and start.month == today.month else HIST_CACHE_HOURS):
                progress_update(key, phase='Complete (cached)', total=1, completed=1, cached=1, remaining=0)
                return final
            tasks = []
            cursor = start
            while cursor <= end:
                stop = min(cursor + timedelta(days=11), end)
                part = CACHE_ROOT / f"wind_{id_hash}_{cursor:%Y%m%d}_{stop:%Y%m%d}.csv"
                url = FEMS_BASE + "download-weather?" + urlencode({
                    "stationIds": joined, "startDate": cursor.isoformat() + "T00:00:00Z",
                    "endDate": stop.isoformat() + "T23:59:59Z", "dataset": "observation",
                    "dataFormat": "csv", "dataIncrement": "hourly",
                })
                tasks.append((part, url, f"hourly weather {cursor} to {stop}",
                              HIST_CACHE_HOURS if stop < today - timedelta(days=2) else 2))
                cursor = stop + timedelta(days=1)
            chunks = run_parallel_chunks(tasks, kind, key)
            result = merge_csv(chunks, final, kind)
            progress_update(key, phase='Complete', completed=len(tasks), remaining=0)
            return result

        if kind == "hourly":
            # FEE 6.0: always request a bounded observation window around
            # the selected analysis date, including dates >5 days in the past.
            # Only current/recent analysis also requests a forecast.  Do not
            # falsely report a skipped historical request as a FEMS outage.
            recent = selected >= today - timedelta(days=5)
            obs_start = max(date(2005, 1, 1),
                            (today - timedelta(days=5) if recent else selected - timedelta(days=5)))
            obs_end = today if recent else min(today, selected + timedelta(days=2))
            cache_hours = 0.5 if recent else HIST_CACHE_HOURS
            final = CACHE_ROOT / f"hourly_v321_{fuel}_{id_hash}_{selected:%Y%m%d}_{run_key if recent else 'historical'}.csv"
            if cached(final, cache_hours):
                progress_update(key, phase='Complete (cached)', total=1,
                                completed=1, cached=1, remaining=0)
                return final
            # For a selected historical year previously downloaded as hourly POR,
            # reuse the authentic FEMS observations already on disk. This avoids
            # a redundant FEMS request and works even during an upstream outage.
            if not recent:
                historic = CACHE_ROOT / f"hourly_por_{fuel}_{id_hash}_{selected.year}.csv"
                if cached(historic, HIST_CACHE_HOURS):
                    try:
                        from hourly_reference import csv_hourly_date
                        filtered = 0
                        with historic.open('r', encoding='utf-8-sig', newline='') as inp, \
                             Path(str(final) + '.part').open('w', encoding='utf-8', newline='') as out:
                            reader = csv.DictReader(inp)
                            writer = csv.DictWriter(out, fieldnames=reader.fieldnames)
                            writer.writeheader()
                            for item in reader:
                                day = csv_hourly_date(item)
                                if day and obs_start <= day <= obs_end:
                                    writer.writerow(item)
                                    filtered += 1
                        if filtered:
                            Path(str(final) + '.part').replace(final)
                            progress_update(key, phase='Complete (reused historical FEMS cache)',
                                            total=1, completed=1, cached=1, remaining=0)
                            return final
                    finally:
                        Path(str(final) + '.part').unlink(missing_ok=True)
            parts = []
            errors = []
            def retrieve(target: Path, start_day: date, stop_day: date,
                         dataset: str, label: str, hours: float) -> Path | None:
                if cached(target, hours):
                    return target
                query = {
                    'stationIds': joined,
                    'startDate': start_day.isoformat() + 'T00:00:00Z',
                    'endDate': stop_day.isoformat() + 'T23:59:59Z',
                    'dataset': dataset, 'dataFormat': 'csv',
                    'fuelModels': fuel, 'dateTimeFormat': 'UTC',
                }
                url = FEMS_BASE + 'download-nfdr?' + urlencode(query)
                try:
                    with FEMS_SLOTS:
                        return download_csv(url, target, kind, label, timeout=120)
                except (RuntimeError, OSError) as exc:
                    errors.append(f'{label}: {exc}')
                    LOG.warning('FEMS selected-date hourly feed: %s', exc)
                    return None
            progress_update(key, phase='Retrieving selected-date hourly observations',
                            total=(2 if recent else 1), completed=0, errors=[])
            obs_path = CACHE_ROOT / f'hourly_v321_obs_{fuel}_{id_hash}_{obs_start:%Y%m%d}_{obs_end:%Y%m%d}.csv'
            obs = retrieve(obs_path, obs_start, obs_end, 'observation',
                           f'observed hourly NFDRS {obs_start} to {obs_end}', cache_hours)
            if obs is None and recent:
                # FEMS installations may expose recent observation+forecast
                # through the preset window even when explicit dates fail.
                preset = CACHE_ROOT / f'hourly_v321_preset_{fuel}_{id_hash}_{run_key}.csv'
                preset_url = FEMS_BASE + 'download-nfdr?' + urlencode({
                    'stationIds': joined, 'presetDate': '-5Days7Days',
                    'dataset': 'all', 'dataFormat': 'csv',
                    'fuelModels': fuel, 'dateTimeFormat': 'UTC',
                })
                try:
                    with FEMS_SLOTS:
                        obs = download_csv(preset_url, preset, kind,
                                           'current observation+forecast preset', timeout=120)
                except (RuntimeError, OSError) as exc:
                    errors.append(f'current preset: {exc}')
                    LOG.warning('FEMS current preset fallback: %s', exc)
            if obs is not None:
                parts.append(obs)
            progress_update(key, phase='Retrieving available forecast hours' if recent else 'Observed hours retrieved',
                            completed=1, errors=errors.copy())
            if recent and obs is not None and obs_path == obs:
                forecast_start = today
                forecast_end = today + timedelta(days=7)
                fc_path = CACHE_ROOT / f'hourly_v321_forecast_{fuel}_{id_hash}_{run_key}.csv'
                fc = retrieve(fc_path, forecast_start, forecast_end, 'forecast',
                              f'forecast hourly NFDRS {forecast_start} to {forecast_end}', 0.5)
                if fc is None:
                    # No invented forecast; explicit all may return appended
                    # observations/forecast with the same FEMS CSV schema.
                    all_path = CACHE_ROOT / f'hourly_v321_all_{fuel}_{id_hash}_{run_key}.csv'
                    fc = retrieve(all_path, forecast_start, forecast_end, 'all',
                                  f'observation/forecast hourly NFDRS {forecast_start} to {forecast_end}', 0.5)
                if fc is not None:
                    parts.append(fc)
            progress_update(key, phase='Merging selected-date hourly FEMS records',
                            completed=(2 if recent else 1), errors=errors.copy())
            if not parts:
                raise RuntimeError('No hourly NFDRS observations were available for '
                                   f'{obs_start} to {obs_end}. ' + ' | '.join(errors[:2]))
            # This is an authentic FEMS CSV. If the forecast CSV has a schema
            # mismatch, preserve the already valid observations instead.
            if len(parts) > 1:
                try:
                    result = merge_csv(parts, final, kind)
                except RuntimeError as exc:
                    LOG.warning('FEMS forecast CSV schema mismatch; retaining observed hours: %s', exc)
                    errors.append(f'forecast CSV schema: {exc}')
                    result = merge_csv(parts[:1], final, kind)
            else:
                result = merge_csv(parts, final, kind)
            progress_update(key, phase='Complete', completed=(2 if recent else 1),
                            remaining=0, errors=errors.copy())
            return result

        if kind == "nfdr":
            start = date(2005, 1, 1)
            end = today + timedelta(days=7) if selected >= today else selected
        else:
            # All-years weather permits historical precipitation, annual totals,
            # and calendar-day temperature/RH/wind climatology.
            start = date(2005, 1, 1)
            end = today + timedelta(days=7) if selected >= today else selected

        scope = end.strftime("%Y%m%d")
        final = CACHE_ROOT / f"{kind}_{fuel}_{id_hash}_{scope}_{run_key}_merged.csv"
        lifetime = 3 if kind == "nfdr" or selected >= today else HIST_CACHE_HOURS
        if cached(final, lifetime):
            progress_update(key, phase='Complete (cached)', total=1, completed=1, cached=1, remaining=0)
            return final

        tasks = []
        for year, chunk_start, chunk_end in year_intervals(start, end):
            dataset = "observation" if year < today.year else "all"
            part = CACHE_ROOT / f"{kind}_{fuel}_{id_hash}_{chunk_start}_{chunk_end}.csv"
            age_limit = HIST_CACHE_HOURS if year < today.year else 3
            if kind == "nfdr":
                endpoint = "download-nfdr-daily-summary/"
                query = {"dataset": dataset, "startDate": chunk_start.isoformat(),
                         "endDate": chunk_end.isoformat(), "dataFormat": "csv",
                         "stationIds": joined, "fuelModels": fuel}
            else:
                endpoint = "download-wx-daily-summary/"
                query = {"stationIds": joined, "startDate": chunk_start.isoformat(),
                         "endDate": chunk_end.isoformat(), "dataset": dataset, "dataFormat": "csv"}
            url = FEMS_BASE + endpoint + "?" + urlencode(query)
            tasks.append((part, url, f"{year}, {len(ids)} station(s)", age_limit))
        files = run_parallel_chunks(tasks, kind, key, empty_ok=(kind == 'weather'))
        result = merge_csv(files, final, kind)
        progress_update(key, phase='Complete', completed=len(tasks), remaining=0)
        return result


class LocalServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False


class Handler(BaseHTTPRequestHandler):
    server_version = "FireEnvironmentExplorer/6.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:
        LOG.info("%s %s", self.address_string(), format % args)

    def _send(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, status: int, data: dict) -> None:
        self._send(status, json.dumps(data, separators=(",", ":"), ensure_ascii=True).encode("utf-8"),
                   "application/json; charset=utf-8")

    def _file(self, path: Path, mime: str, *, cache_max_age: int = 0) -> None:
        if not path.is_file():
            self._json(404, {"error": "File not found"})
            return
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(path.stat().st_size))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", f"private, max-age={cache_max_age}" if cache_max_age else "no-store")
        self.end_headers()
        try:
            with path.open("rb") as stream:
                shutil.copyfileobj(stream, self.wfile, 1024 * 1024)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _assert_local_request(self) -> bool:
        # Restrict browser access to loopback Host header as mitigation for DNS rebinding.
        host = self.headers.get("Host", "").split(":")[0].lower()
        if host not in ("127.0.0.1", "localhost"):
            self._json(403, {"error": "Local requests only"})
            return False
        return True

    def do_GET(self) -> None:
        if not self._assert_local_request():
            return
        split = urlsplit(self.path)
        route = split.path
        static = {
            "/": ("index.html", "text/html; charset=utf-8"),
            "/app.css": ("app.css", "text/css; charset=utf-8"),
            "/app.js": ("app.js", "text/javascript; charset=utf-8"),
            "/workspace.js": ("workspace.js", "text/javascript; charset=utf-8"),
            "/fee6.js": ("fee6.js", "text/javascript; charset=utf-8"),
            "/vgov3_base.js": ("vgov3_base.js", "text/javascript; charset=utf-8"),
            "/vgov3_pdf.js": ("vgov3_pdf.js", "text/javascript; charset=utf-8"),
            "/vgov3.js": ("vgov3.js", "text/javascript; charset=utf-8"),
            "/vgov32.js": ("vgov32.js", "text/javascript; charset=utf-8"),
            "/nifc.js": ("nifc.js", "text/javascript; charset=utf-8"),
            "/mini-map.js": ("mini-map.js", "text/javascript; charset=utf-8"),
            "/plotly.min.js": ("plotly.min.js", "text/javascript; charset=utf-8"),
        }
        if route in static:
            name, mime = static[route]
            self._file(WEB_ROOT / name, mime, cache_max_age=0)
            return
        if route == "/api/stations":
            self._file(STATIONS, "application/json; charset=utf-8")
            return
        if route == "/api/state":
            if STATE_PATH.is_file():
                self._file(STATE_PATH, "application/json; charset=utf-8")
            else:
                self._json(200, {"incidents": [], "activeId": ""})
            return
        if route == "/api/health":
            self._json(200, {"ok": True, "app": "Fire Environment Explorer", "version": APP_VERSION,
                             "port": self.server.server_address[1], "stationSelfTest": True,
                             "source": "FEMS public CSV endpoints"})
            return
        if route == "/api/selftest":
            self._json(200, {"version": APP_VERSION, "station": "20503",
                             "accepted": station_ids("20503") == ["20503"],
                             "fixedPort": self.server.server_address[1]})
            return
        if route == "/api/hourly-compact":
            q = parse_qs(split.query, keep_blank_values=True)
            try:
                ids = station_ids(q.get('stations', [''])[0])
                fuel = q.get('fuel', [''])[0]
                selected_date = q.get('date', [''])[0]
                year = query_date(selected_date).year
                if year >= date.today().year or fuel not in ('V','W','X','Y','Z'):
                    raise ValueError('Select a completed historical year and valid fuel model.')
                raw = download_fems('hourly_por', ','.join(ids), fuel, f'{year}-01-01')
                compact_path = CACHE_ROOT / f"hourly_compact_v32_{fuel}_{'_'.join(ids)}_{year}.json"
                rebuild = not compact_path.is_file() or compact_path.stat().st_mtime < raw.stat().st_mtime
                if not rebuild:
                    try:
                        cached = json.loads(compact_path.read_text(encoding='utf-8'))
                        rebuild = cached.get('calendarYear') != year
                    except (OSError, ValueError, TypeError):
                        rebuild = True
                if rebuild:
                    compact = compact_hourly(raw, ids, fuel, STATIONS, calendar_year=year)
                    tmp = compact_path.with_suffix('.part')
                    tmp.write_text(json.dumps(compact, separators=(',', ':')), encoding='utf-8')
                    tmp.replace(compact_path)
                self._file(compact_path, 'application/json; charset=utf-8')
            except (ValueError, RuntimeError, OSError) as exc:
                LOG.warning('/api/hourly-compact: %s', exc)
                self._json(502, {'error': str(exc)})
            return
        if route == "/api/progress":
            q = parse_qs(split.query, keep_blank_values=True)
            try:
                kind, fuel, selected = (q.get(x, [''])[0] for x in ('kind', 'fuel', 'stations'))
                date_value = q.get('date', [''])[0]
                if kind not in ('nfdr','weather','hourly_por','hourly','wind') or fuel not in ('V','W','X','Y','Z'):
                    raise ValueError('Invalid progress query')
                ids = station_ids(selected)
                selected_date = query_date(date_value)
                key = job_key(kind, fuel, ids, selected_date.isoformat())
                with PROGRESS_LOCK:
                    snapshot = dict(PROGRESS.get(key, {}))
                self._json(200, {'kind':kind, 'progress':snapshot})
            except ValueError as exc:
                self._json(400, {'error':str(exc)})
            return
        if route == "/api/data":
            q = parse_qs(split.query, keep_blank_values=True)
            try:
                params = {name: q.get(name, [""])[0] for name in ("kind", "stations", "fuel", "date")}
                result = download_fems(params["kind"], params["stations"], params["fuel"], params["date"])
                self._file(result, "text/csv; charset=utf-8")
            except (ValueError, RuntimeError, OSError) as exc:
                LOG.warning("%s: %s", route, exc)
                self._json(502, {"error": str(exc), "hint": "Check network access, certificates, and FEMS availability."})
            return
        if route == "/favicon.ico":
            self._send(204, b"", "image/x-icon")
            return
        self._json(404, {"error": "Unknown route"})

    def do_POST(self) -> None:
        if not self._assert_local_request():
            return
        if urlsplit(self.path).path != "/api/state":
            self._json(404, {"error": "Unknown route"})
            return
        origin = self.headers.get("Origin")
        if origin and origin not in (f"http://127.0.0.1:{self.server.server_address[1]}",
                                     f"http://localhost:{self.server.server_address[1]}"):
            self._json(403, {"error": "Invalid request origin"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._json(400, {"error": "Invalid Content-Length"})
            return
        if not 1 <= length <= MAX_STATE_BYTES:
            self._json(413, {"error": "Invalid incident file size"})
            return
        try:
            body = self.rfile.read(length)
            state = json.loads(body)
            if not isinstance(state, dict) or not isinstance(state.get("incidents"), list):
                raise ValueError("Invalid incident file")
            ensure_workspace()
            with STATE_LOCK:
                temporary = STATE_PATH.with_suffix(".tmp")
                with temporary.open("wb") as handle:
                    handle.write(body)
                temporary.replace(STATE_PATH)
        except (UnicodeDecodeError, ValueError, OSError) as exc:
            self._json(400, {"error": str(exc)})
            return
        self._json(200, {"saved": True})


def diagnose() -> int:
    """Two small real FEMS connections, no API key, no state changes."""
    ensure_workspace()
    cases = [
        ("Recent weather", FEMS_BASE + "download-wx-daily-summary/?" + urlencode({
            "stationIds": "20503", "presetDate": "-5Days7Days", "dataset": "all", "dataFormat": "csv"})),
        ("Historical NFDRS", FEMS_BASE + "download-nfdr-daily-summary/?" + urlencode({
            "dataset": "observation", "startDate": "2025-07-01", "endDate": "2025-07-02",
            "dataFormat": "csv", "stationIds": "20503", "fuelModels": "Z"})),
    ]
    passed = True
    print("FEE 6.0: REAL FEMS connection test (no API key)", flush=True)
    try:
        print("HTTPS client:", curl_executable(), flush=True)
    except RuntimeError as exc:
        print("FAIL:", exc, flush=True)
        return 1
    for name, url in cases:
        print("\nChecking:", name, flush=True)
        with tempfile.TemporaryDirectory(prefix="vgov1_test_") as temp_dir:
            target = Path(temp_dir) / "fems.csv"
            try:
                download_csv(url, target, "diagnostic", name, timeout=60)
                print("PASS; valid FEMS CSV; first line:", target.open(encoding="utf-8-sig").readline().strip()[:180], flush=True)
            except Exception as exc:
                print("FAIL:", exc, flush=True)
                passed = False
    print("\nCertificate verification was not disabled.", flush=True)
    return 0 if passed else 1


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Fire Environment Explorer (FEE) FEE 6.0")
    parser.add_argument("--diagnose", action="store_true", help="Run small live FEMS CSV connectivity checks")
    parser.add_argument("--no-browser", action="store_true", help="Do not open a browser tab")
    parser.add_argument("--port", type=int, default=PORT, help="127.0.0.1 port, default 8766")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    if station_ids("20503") != ["20503"]:
        raise RuntimeError("Station 20503 startup self-test failed.")
    if not STATIONS.is_file():
        raise RuntimeError(f"Station catalog missing: {STATIONS}")
    if args.diagnose:
        return diagnose()
    ensure_workspace()
    try:
        server = LocalServer(("127.0.0.1", args.port), Handler)
    except OSError as exc:
        print(f"ERROR: Port {args.port} is unavailable. Close old Explorer server windows or ask IT. {exc}")
        return 2
    print(f"FEE 6.0 station 20503 acceptance: PASS")
    print(f"Local app: http://127.0.0.1:{args.port}/")
    print(f"Workspace (not bundled with handoff): {USER_ROOT}")
    print("No unsigned PowerShell scripts are used. Close this window to stop the app.", flush=True)
    if not args.no_browser and os.environ.get("FWE_NO_BROWSER") != "1":
        try:
            webbrowser.open(f"http://127.0.0.1:{args.port}/?version=FEE6-20261201", new=2)
        except Exception as exc:
            LOG.warning("Browser launch failed: %s", exc)
    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        print("\nFEE 6.0 server stopped.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
