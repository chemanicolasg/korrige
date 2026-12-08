"""Añade al banco de exámenes oficiales las subpruebas de conocimientos de Mossos d'Esquadra
(mosso/a, escala bàsica) que publica el propio cuerpo con su plantilla de respuestas.

Fuente: https://mossos.gencat.cat/ca/els_mossos_desquadra/acces_al_cos/Mosso_a/models-i-respostes-de-la-1a-prova-danteriors-convocatories/
Cada PDF trae varios modelos con las mismas preguntas en distinto orden: solo se toma el primero.

Uso:  python3 scripts/examenes_mossos.py <carpeta de trabajo>
      (escribe public/examenes/extra.json y public/examenes/e/mossos-*.json)
"""
import html, json, os, re, subprocess, sys

sys.path.insert(0, os.path.dirname(__file__))
from examenes_generalitat import OUT, parse_test  # noqa: E402

PAGE = "https://mossos.gencat.cat/ca/els_mossos_desquadra/acces_al_cos/Mosso_a/models-i-respostes-de-la-1a-prova-danteriors-convocatories/index.html"
MODEL = re.compile(r"^\s*MODEL\s*0?(\d)\s*$", re.I)


def fetch(url, path):
    if not os.path.exists(path) or os.path.getsize(path) < 1000:
        subprocess.run(["curl", "-sS", "-m", "90", "-L", "-A", "Mozilla/5.0", "-o", path, url], check=True)
    return path


def first_model(text):
    """Texto del primer modelo (desde su rótulo hasta el siguiente modelo o la plantilla) y su número."""
    lines = text.replace("\f", "\n").split("\n")
    marks = [(i, int(MODEL.match(l).group(1))) for i, l in enumerate(lines) if MODEL.match(l)]
    if not marks:
        return "", None
    start, number = marks[0]
    end = next((i for i in range(start + 1, len(lines)) if MODEL.match(lines[i]) or re.search(r"PLANTILLA\s+SUBPROVA", lines[i])), len(lines))
    return "\n".join(lines[start + 1 : end]), number


def key_of(text, model):
    """Respuestas del modelo indicado. La plantilla puede ir en dos columnas (modelo 01 | modelo 02)
    o en una tabla aparte por modelo."""
    lines = text.replace("\f", "\n").split("\n")
    start = next((i for i, l in enumerate(lines) if re.search(r"PLANTILLA\s+SUBPROVA", l)), None)
    if start is None:
        return {}
    two = {}
    for l in lines[start:]:
        m = re.match(r"^\s*(\d{1,2})\s+([A-D])\s+(\d{1,2})\s+([A-D])\s*$", l)
        if m and m.group(1) == m.group(3):
            two[int(m.group(1))] = m.group(2).lower()  # la primera columna es el primer modelo
    if len(two) >= 20:
        return two
    # una tabla por modelo: la que sigue al rótulo «PLANTILLA … MODEL 0N»
    at = next((i for i, l in enumerate(lines) if re.search(rf"PLANTILLA.*MODEL\s*0?{model}\b", l, re.I)), start)
    one = {}
    for l in lines[at + 1 :]:
        if re.search(r"PLANTILLA|^\s*MODEL", l, re.I) and one:
            break
        m = re.match(r"^\s*(\d{1,2})\s+([A-D])\s*$", l)
        if m and int(m.group(1)) not in one:
            one[int(m.group(1))] = m.group(2).lower()
    if len(one) >= 20:
        return one
    # tabla compacta en varias columnas: «1B   26 A»
    packed = {}
    for l in lines[at + 1 :]:
        if re.search(r"PLANTILLA|^\s*MODEL", l, re.I) and packed:
            break
        if re.fullmatch(r"\s*(\d{1,2}\s*[A-D]\s*)+", l):
            for n, letter in re.findall(r"(\d{1,2})\s*([A-D])", l):
                packed.setdefault(int(n), letter.lower())
    return packed


def main(work):
    os.makedirs(work, exist_ok=True)
    os.makedirs(os.path.join(OUT, "e"), exist_ok=True)
    page = open(fetch(PAGE, os.path.join(work, "mossos.html")), encoding="utf-8", errors="replace").read()
    links = []
    for m in re.finditer(r'<a[^>]+href="([^"]+\.pdf)"', page, re.I):
        h = html.unescape(m.group(1))
        if re.search(r"coneix", h, re.I) and not re.search(r"idiom", h, re.I) and h not in links:
            links.append(h)
    index, seen = [], set()
    for n, h in enumerate(links):
        url = "https://mossos.gencat.cat" + h if h.startswith("/") else h
        pdf = fetch(url, os.path.join(work, f"mossos-{n}.pdf"))
        subprocess.run(["pdftotext", "-layout", pdf, pdf[:-4] + ".txt"], check=True, stderr=subprocess.DEVNULL)
        text = open(pdf[:-4] + ".txt", encoding="utf-8", errors="replace").read()
        call = re.search(r"\b46/(?:\d{3}/)?(\d{2})\b", text)
        if not call:  # si el documento no nombra la convocatoria, se toma del nombre del archivo («…-4617.pdf»)
            name = re.search(r"46(\d{2})\.pdf$", h)
            call = re.search(r"\b46/(\d{2})\b", f"46/{name.group(1)}") if name else None
        body, model = first_model(text)
        blocks = [b for b in parse_test(body) if len(b["questions"]) >= 10]
        key = key_of(text, model) if model else {}
        if not call or not blocks or not key:
            print("  omitido:", h.rsplit("/", 1)[-1][:60], "· sin preguntas o sin plantilla en el mismo documento")
            continue
        qs = blocks[0]["questions"]
        ok = [x["n"] for x in qs] == list(range(1, len(qs) + 1)) and all(len(x["opciones"]) == 4 for x in qs) and all(x["n"] in key for x in qs) and len(key) == len(qs)
        ident = "mossos-" + call.group(0).replace("/", "-")
        if not ok or ident in seen:
            print("  omitido:", h.rsplit("/", 1)[-1][:60], "· no casa con su plantilla" if not ok else "· convocatoria repetida")
            continue
        seen.add(ident)
        items = [{"intro": "", "enunciado": x["enunciado"], "opciones": [re.sub(r"\s+", " ", o) for o in x["opciones"]], "correcta": "abcd".index(key[x["n"]])} for x in qs]
        entry = {"id": ident, "title": "Mossos d'Esquadra · Mosso/a (escala bàsica)", "kind": f"Subprova de coneixements · convocatòria {call.group(0)}", "group": "C1",
                 "year": "20" + call.group(1), "shift": "Torn lliure", "date": "", "questions": len(items), "practical": 0}
        index.append(entry)
        json.dump({**entry, "source": url, "key_source": url, "items": items}, open(os.path.join(OUT, "e", ident + ".json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        print(f"{ident}: {len(items)} preguntas (modelo {model})")
    index.sort(key=lambda e: e["year"], reverse=True)
    json.dump({"entries": index}, open(os.path.join(OUT, "extra.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main(sys.argv[1])
