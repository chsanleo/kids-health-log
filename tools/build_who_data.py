"""Build app/static/who_lms.json from the WHO LMS tables shipped in the rcpchgrowth wheel.

Author: chsanleo@gmail.com

The WHO tables themselves are published by the World Health Organization:
  - WHO Child Growth Standards 2006 (0-5 years)
  - WHO Growth Reference 2007 (5-19 years)

Usage:
    pip download rcpchgrowth==4.6.6 --no-deps -d /tmp/rc
    python tools/build_who_data.py /tmp/rc/rcpchgrowth-4.6.6-py3-none-any.whl app/static/who_lms.json
"""
import json
import sys
import zipfile

BASE = "rcpchgrowth/data_tables/who/"
MEASURES = {"weight": "weight", "height": "height", "head": "ofc"}
WEEK_YEARS = 7 / 365.25


def load(zf, name):
    return json.loads(zf.read(BASE + name))["measurement"]


def downsample(rows, step_years):
    """Keep one row every step_years, always keeping the last row."""
    out, next_age = [], None
    for row in rows:
        age = row["decimal_age"]
        if next_age is None or age >= next_age - 1e-9:
            out.append(row)
            next_age = age + step_years
    if out[-1] is not rows[-1]:
        out.append(rows[-1])
    return out


def main(wheel_path, out_path):
    with zipfile.ZipFile(wheel_path) as zf:
        infants = load(zf, "who_infants.json")          # 0-2 y (recumbent length)
        children = load(zf, "who_children.json")        # 2-5 y (standing height)
        older = load(zf, "who_2007_children.json")      # 5-19 y (weight up to 10 y)

    result = {
        "source": "WHO Child Growth Standards 2006 (0-5 y) and WHO Growth Reference 2007 (5-19 y); "
                  "LMS tables as distributed in rcpchgrowth 4.6.6",
        "tables": {},
    }
    for key, src in MEASURES.items():
        result["tables"][key] = {}
        for sex in ("male", "female"):
            rows = list(infants[src][sex]) + list(children[src][sex])
            rows = [r for r in rows if r["decimal_age"] <= 5.0]
            rows = downsample(rows, WEEK_YEARS)
            later = older.get(src, {}).get(sex, []) if isinstance(older.get(src), dict) else []
            rows += [r for r in later if r["decimal_age"] > 5.0]
            result["tables"][key][sex] = [
                [round(r["decimal_age"], 5), r["L"], r["M"], r["S"]] for r in rows
            ]
            print(f"{key:6s} {sex:6s} rows={len(rows):4d} "
                  f"age={rows[0]['decimal_age']:.2f}-{rows[-1]['decimal_age']:.2f}")

    with open(out_path, "w") as fh:
        json.dump(result, fh, separators=(",", ":"))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
