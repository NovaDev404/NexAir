#!/usr/bin/env python3
"""Safely inspect a NexAir RemotePairing plist without exposing secrets by default."""

import base64
import datetime
import json
import plistlib
import re
import sys
from pathlib import Path

SENSITIVE_KEY = re.compile(
    r"(private|secret|token|certificate|cert|key|escrow|irk|hostid|systembuid|"
    r"serial|udid|identifier|nonce|signature|password)",
    re.IGNORECASE,
)


def convert(value, reveal, parent_key=""):
    if not reveal and SENSITIVE_KEY.search(parent_key):
        return "[REDACTED]"

    if isinstance(value, dict):
        return {str(key): convert(item, reveal, str(key)) for key, item in value.items()}
    if isinstance(value, list):
        return [convert(item, reveal, parent_key) for item in value]
    if isinstance(value, bytes):
        return {
            "$type": "data",
            "length": len(value),
            "base64": base64.b64encode(value).decode("ascii") if reveal else "[REDACTED]",
        }
    if isinstance(value, datetime.datetime):
        return value.isoformat()
    if isinstance(value, plistlib.UID):
        return {"$type": "uid", "value": value.data}
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def main():
    if len(sys.argv) != 4:
        raise SystemExit("Usage: read_pairing_record.py FILE DATA_ROOT REVEAL")

    record_path = Path(sys.argv[1]).resolve()
    data_root = Path(sys.argv[2]).resolve()
    reveal = sys.argv[3] == "1"

    if data_root not in record_path.parents:
        raise SystemExit("Record path is outside the configured private data directory.")
    if not record_path.is_file() or record_path.stat().st_size > 2 * 1024 * 1024:
        raise SystemExit("Pairing record is missing or exceeds the 2 MB inspection limit.")

    with record_path.open("rb") as handle:
        parsed = plistlib.load(handle)

    print(json.dumps(convert(parsed, reveal), indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
