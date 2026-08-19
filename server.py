import json
import re
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen

PORT = 8080
HOUR_CACHE = {}
START_RE = re.compile(r"^\s*0?(\d{1,2}):00\s*[~～-]")


def parse_hours(payload):
    texts = []

    def walk(value):
        if isinstance(value, dict):
            desc = value.get("start_end_time_desc")
            if desc:
                texts.append(desc)
            for child in value.values():
                walk(child)
        elif isinstance(value, list):
            for child in value:
                walk(child)

    walk((payload or {}).get("open_hours"))
    starts = []
    for text in texts:
        match = START_RE.match(text)
        if match:
            starts.append(int(match.group(1)))
    return {"hours": texts[0] if texts else "", "openStarts": sorted(set(starts))}


def fetch_hours(place_id):
    if place_id in HOUR_CACHE:
        return HOUR_CACHE[place_id]
    req = Request(
        "https://place-api.map.kakao.com/places/panel3/" + place_id,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Accept": "application/json, text/plain, */*",
            "Origin": "https://place.map.kakao.com",
            "Referer": "https://place.map.kakao.com/" + place_id,
            "appVersion": "6.6.0",
            "pf": "PC",
        },
    )
    with urlopen(req, timeout=8) as res:
        data = json.loads(res.read().decode("utf-8"))
    result = parse_hours(data)
    HOUR_CACHE[place_id] = result
    return result


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/hours":
            place_id = (parse_qs(parsed.query).get("id") or [""])[0]
            if not place_id.isdigit():
                self.send_error(400)
                return
            try:
                body = json.dumps(fetch_hours(place_id)).encode("utf-8")
            except Exception:
                body = json.dumps({"hours": "", "openStarts": []}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        return SimpleHTTPRequestHandler.do_GET(self)

    def log_message(self, format, *args):
        if self.path.startswith("/hours"):
            SimpleHTTPRequestHandler.log_message(self, format, *args)


if __name__ == "__main__":
    print("http://localhost:%s" % PORT)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
