"""Compact historical FEMS hourly NFDRS without sending multi-year raw CSVs to browser.

No synthetic values, daily substitutions, timestamp interpolation, or partial-station
averages. One record is kept only if every selected station contributes a valid
observed hourly ERC and BI pair at exactly the same UTC minute.
"""
from __future__ import annotations
import csv
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import re


def norm(value):
    return re.sub(r'[^A-Z0-9]', '', str(value or '').upper())


def number(value):
    try:
        result = float(str(value).replace(',', '').strip())
        return result if math.isfinite(result) and result > -9990 else None
    except (ValueError, TypeError):
        return None


def normalize_timestamp(value):
    raw = str(value or '').strip()
    if not raw:
        return None
    try:
        iso = raw.replace('Z', '+00:00').replace('z', '+00:00')
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo:
            dt = dt.astimezone(timezone.utc)
        return dt.strftime('%Y-%m-%dT%H:%M')
    except ValueError:
        for fmt in ('%m/%d/%Y %H:%M:%S', '%m/%d/%Y %H:%M', '%Y-%m-%d %H:%M:%S'):
            try:
                return datetime.strptime(raw, fmt).strftime('%Y-%m-%dT%H:%M')
            except ValueError:
                continue
    return None


def compact_hourly(path: Path, selected_ids: list[str], fuel: str, station_file: Path,
                   calendar_year: int | None = None):
    ids = set(selected_ids)
    station_names = {}
    for row in json.loads(station_file.read_text(encoding='utf-8')):
        if str(row.get('id')) in ids:
            station_names[norm(row.get('name'))] = str(row['id'])
    sums = {}
    counts = {'raw': 0, 'badTimestamp': 0, 'otherStations': 0, 'otherFuel': 0,
              'forecast': 0, 'invalidERC': 0, 'invalidBI': 0, 'qaExcluded': 0,
              'outsideYear': 0, 'duplicate': 0, 'incompleteGroups': 0, 'completeGroups': 0}
    columns = []
    with path.open('r', encoding='utf-8-sig', errors='replace', newline='') as handle:
        reader = csv.DictReader(handle)
        columns = reader.fieldnames or []
        aliases = {norm(k): k for k in columns}
        def cell(row, *keys):
            for k in keys:
                found = aliases.get(norm(k))
                if found and row.get(found) not in (None, ''):
                    return str(row[found]).strip()
            return ''
        for row in reader:
            counts['raw'] += 1
            station_id = cell(row, 'StationId', 'StationID', 'station_id').replace('.0', '')
            if station_id not in ids:
                station_id = station_names.get(norm(cell(row, 'StationName', 'station_name')), '')
            if station_id not in ids:
                counts['otherStations'] += 1
                continue
            row_fuel = cell(row, 'fuelModelType', 'fuelModel', 'FuelModel')
            if row_fuel and row_fuel.upper() != fuel.upper():
                counts['otherFuel'] += 1
                continue
            typ = cell(row, 'NFDRType', 'nfdrType', 'DataType', 'ObservationType').upper()
            if typ and typ not in ('O', 'OBSERVED', 'OBSERVATION'):
                counts['forecast'] += 1
                continue
            qa = cell(row, 'NFDRQAFlag', 'nfdrQaFlag', 'qualityCode')
            if qa and qa not in ('0', '0.0'):
                counts['qaExcluded'] += 1
                continue
            stamp = normalize_timestamp(cell(row, 'ObservationTime', 'observationTime', 'DateTime', 'Time'))
            if not stamp:
                counts['badTimestamp'] += 1
                continue
            if calendar_year is not None and not stamp.startswith(f'{calendar_year:04d}-'):
                counts['outsideYear'] += 1
                continue
            erc = number(cell(row, 'ERC', 'energyReleaseComponent'))
            bi = number(cell(row, 'BI', 'burningIndex'))
            if erc is None:
                counts['invalidERC'] += 1
                continue
            if bi is None:
                counts['invalidBI'] += 1
                continue
            station_map = sums.setdefault(stamp, {})
            if station_id in station_map:
                counts['duplicate'] += 1
            station_map[station_id] = (erc, bi)
    hours = []
    for stamp, stations in sorted(sums.items()):
        if len(stations) != len(ids):
            counts['incompleteGroups'] += 1
            continue
        erc = sum(values[0] for values in stations.values()) / len(ids)
        bi = sum(values[1] for values in stations.values()) / len(ids)
        hours.append([stamp, round(erc, 7), round(bi, 7)])
    counts['completeGroups'] = len(hours)
    return {'hours': hours, 'counts': counts, 'columns': columns[:50],
            'stationIds': sorted(ids), 'fuelModel': fuel, 'calendarYear': calendar_year,
            'source': 'FEMS historical hourly NFDRS observations'}


def csv_hourly_date(row: dict):
    """Extract the UTC date from authentic FEMS hourly rows using shared parser.

    Historical POR cache files may use several timestamp column aliases and
    ISO or month/day/year formats. Reuse the same parser as SFDI aggregation
    so cached observations are not silently discarded due to date formatting.
    """
    from datetime import date as _date
    normalized = {norm(k): v for k, v in row.items()}
    value = next((normalized.get(norm(k)) for k in
                  ('ObservationTime', 'ObservationDateTime', 'DateTime', 'Time')
                  if normalized.get(norm(k))), None)
    timestamp = normalize_timestamp(value)
    if timestamp is None:
        return None
    try:
        return _date.fromisoformat(timestamp[:10])
    except ValueError:
        return None
