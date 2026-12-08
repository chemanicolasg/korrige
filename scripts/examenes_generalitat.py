"""Convierte los exámenes oficiales de la Generalitat de Catalunya en un banco de preguntas.

Fuente: datos abiertos «Enunciats dels exàmens de les convocatòries per a l'accés a la funció
pública de la Generalitat de Catalunya» (conjunto 6p3u-9s8y). Cada examen tipo test se empareja
con su plantilla de corrección; solo se publican los que se leen sin dudas (numeración seguida,
las mismas opciones en todas las preguntas y una respuesta para cada una).

Uso:  python3 scripts/examenes_generalitat.py <csv exportado> <carpeta de trabajo>
      (descarga los PDF, los pasa a texto con pdftotext y escribe
       public/examenes/index.json y public/examenes/e/<id>.json)
"""
import collections, csv, difflib, json, os, re, subprocess, sys, urllib.parse

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "examenes")
Q = re.compile(r"^(\s*)(\d{1,3})\s*[.)]\s+(\S.*)$")
OPT = re.compile(r"^(\s*)([a-eA-E])\s*[.)]\s+(\S.*)$")
FOOT = re.compile(r"^\s*(\d{1,3}\s*/\s*\d{1,3}|\d{1,3}|Pàgina \d+.*)\s*$")
RESERVE = re.compile(r"preguntes\s+de\s+reserva", re.I)


def text_of(url, work):
    name = url.rsplit("/", 1)[-1]
    pdf = os.path.join(work, name)
    if not (os.path.exists(pdf) and os.path.getsize(pdf) > 1000):
        subprocess.run(["curl", "-sS", "-m", "90", "-o", pdf, url.rsplit("/", 1)[0] + "/" + urllib.parse.quote(name)], check=False)
    txt = pdf[:-4] + ".txt"
    if not os.path.exists(txt):
        subprocess.run(["pdftotext", "-layout", pdf, txt], check=False, stderr=subprocess.DEVNULL)
    return open(txt, encoding="utf-8", errors="replace").read() if os.path.exists(txt) else ""


def clean(parts):
    return re.sub(r"\s{2,}", " ", " ".join(p.strip() for p in parts if p.strip())).strip()


DATE = re.compile(r"\b\d{1,2}\s+(de\s+|d')\w+\s+de\s+\d{4}\s*$|\b\d{1,2}[/.]\d{1,2}[/.]\d{4}\s*$", re.I)


def lead(lines, first):
    """Planteamiento que precede a una pregunta. En la primera del examen se quita la portada
    (todo hasta la fecha); un texto corto es un rótulo («Preguntes pràctiques…»), no un planteamiento."""
    if first:
        cut = max((i for i, l in enumerate(lines[:40]) if DATE.search(l)), default=-1)
        lines = lines[cut + 1 :]
    text = clean(lines)
    return text if len(text) >= 150 else ""


def parse_test(text):
    """Bloques de preguntas del enunciado: [{reserve, questions: [{n, intro, enunciado, opciones}]}].

    Un bloque nuevo empieza cuando la numeración vuelve a 1 o tras «Preguntes de reserva».
    El texto que hay entre las opciones de una pregunta y la siguiente (el planteamiento de un
    supuesto o de una situación) se guarda como «intro» de la pregunta que viene después.
    """
    blocks, block, cur, target, intro, opt_indent, reserve = [], None, None, None, [], None, False
    for raw in text.replace("\f", "\n").split("\n"):
        if FOOT.match(raw) or not raw.strip():
            if not raw.strip() and cur is not None and cur["opciones"]:
                target = None  # una línea en blanco tras las opciones cierra la última
            continue
        if RESERVE.search(raw) and len(raw.strip()) < 60:
            reserve, block, cur, target, intro = True, None, None, None, []
            continue
        q, o = Q.match(raw), OPT.match(raw)
        expected = (block["questions"][-1]["n"] + 1) if block and block["questions"] else None
        if q and (int(q.group(2)) == expected or (int(q.group(2)) == 1 and (cur is None or cur["opciones"]))) and (cur is None or cur["opciones"]):
            n = int(q.group(2))
            if block is None or n == 1:
                block = {"reserve": reserve, "questions": []}
                blocks.append(block)
            cur = {"n": n, "intro": lead(intro, first=not blocks[0]["questions"] and block is blocks[0]), "stem": [q.group(3)], "opciones": []}
            block["questions"].append(cur)
            intro, target, opt_indent = [], cur["stem"], None
        elif o and cur is not None and (o.group(2).lower() == "abcde"[len(cur["opciones"])] if len(cur["opciones"]) < 5 else False):
            cur["opciones"].append([o.group(3)])
            target, opt_indent = cur["opciones"][-1], len(o.group(1))
        elif cur is not None and cur["opciones"] and (target is None or (opt_indent is not None and len(raw) - len(raw.lstrip()) < opt_indent)):
            intro.append(raw)  # texto a la izquierda de las opciones: planteamiento de lo que sigue
            target = None
        elif target is not None:
            target.append(raw)
        elif cur is None:
            intro.append(raw) if blocks or len(intro) < 400 else None
    for b in blocks:
        for x in b["questions"]:
            x["enunciado"] = clean(x.pop("stem"))
            x["opciones"] = [clean(o) for o in x["opciones"]]
    return blocks


def parse_key(text):
    """Respuestas de la plantilla, por bloques: [{1: 'c', 2: 'a', …}, …]. Las anuladas quedan fuera."""
    pairs = re.findall(r"(?<![\w/.])(\d{1,3})\s*[.\-)]?\s+([A-Ea-e])(?![\w'’])", text)
    blocks, cur = [], {}
    for n, letter in pairs:
        n = int(n)
        if n in cur or (cur and n < max(cur) - 60):
            blocks.append(cur)
            cur = {}
        cur[n] = letter.lower()
    if cur:
        blocks.append(cur)
    return [b for b in blocks if len(b) >= 5]


def build(blocks, keys):
    """Preguntas con su respuesta, si enunciado y plantilla casan sin dudas; si no, None y el motivo."""
    main = [b for b in blocks if not b["reserve"] and len(b["questions"]) >= 5]
    if not main:
        return None, "sin preguntas reconocibles"
    out = []
    for b in main:
        qs = b["questions"]
        if [x["n"] for x in qs] != list(range(1, len(qs) + 1)):
            return None, "numeración con saltos"
        sizes = collections.Counter(len(x["opciones"]) for x in qs)
        size, hits = sizes.most_common(1)[0]
        if size not in (3, 4, 5) or hits < len(qs):
            return None, "opciones incompletas en alguna pregunta"
        key = next((k for k in keys if len(k) >= len(qs) * 0.9 and max(k) <= len(qs) + 12 and all(n in k for n in range(1, min(len(qs), 6)))), None)
        if key is None:
            return None, "plantilla sin emparejar"
        keys = [k for k in keys if k is not key]
        for x in qs:
            letter = key.get(x["n"])
            if letter is None or "abcde".index(letter) >= size:
                continue  # pregunta anulada: no se publica
            if len(x["enunciado"]) < 8 or any(len(o) < 1 for o in x["opciones"]):
                return None, "pregunta vacía"
            if len(x["enunciado"]) > 900 or any(len(o) > 600 for o in x["opciones"]) or len(x["intro"]) > 6000:
                continue  # texto de más: seguramente se ha pegado algo que no es de la pregunta
            out.append({"intro": x["intro"], "enunciado": x["enunciado"], "opciones": x["opciones"], "correcta": "abcde".index(letter)})
    return (out, "") if len(out) >= 5 else (None, "demasiado corto")


def main(csv_path, work):
    os.makedirs(work, exist_ok=True)
    os.makedirs(os.path.join(OUT, "e"), exist_ok=True)
    rows = list(csv.DictReader(open(csv_path, encoding="utf-8-sig")))
    base = lambda t: re.sub(r"\s*-\s*versió en lectura fàcil", "", re.sub(r"plantilla de correcció (del|de la) | \(corregida\)", "", t.lower())).strip()
    ident = lambda r: (r["Oferta"], r["Procés"], r["Torns"], r["Descripció"])
    keys = collections.defaultdict(list)
    for r in rows:
        if r["Tipus de prova"].lower().startswith("plantilla"):
            keys[(ident(r), base(r["Tipus de prova"]))].append(r)
    index, why, seen = [], collections.Counter(), set()
    for r in rows:
        kind = r["Tipus de prova"]
        if kind.lower().startswith("plantilla") or not re.search(r"test|supòsit", kind, re.I) or "lectura fàcil" in kind:
            continue
        url = r["Prova"].strip()
        cands = keys.get((ident(r), base(kind)))
        if not cands or not url.lower().endswith(".pdf") or url in seen:
            why["sin plantilla, enlace roto o repetido"] += 1
            continue
        seen.add(url)
        blocks = parse_test(text_of(url, work))
        result, reason = None, "plantilla ilegible"
        # si hay varias plantillas posibles (modelos A y B, turnos…), solo vale la que se llama como el
        # enunciado; si no se puede saber cuál es, el examen no se publica
        stem = lambda u: re.sub(r"pc|plantilla|resposta|correccio|de|def\d*|_|-|\.pdf", "", u.rsplit("/", 1)[-1].lower())
        ranked = sorted(cands, key=lambda k: difflib.SequenceMatcher(None, stem(url), stem(k["Prova"])).ratio(), reverse=True)
        score = lambda k: difflib.SequenceMatcher(None, stem(url), stem(k["Prova"])).ratio()
        distinct = {k["Prova"].strip() for k in cands}
        if len(distinct) > 1 and score(ranked[0]) - max(score(k) for k in ranked if k["Prova"].strip() != ranked[0]["Prova"].strip()) < 0.08:
            why["varias plantillas posibles"] += 1
            continue
        k = ranked[0]
        key_url = k["Prova"].strip()
        result, reason = build(blocks, parse_key(text_of(key_url, work)))
        if not result:
            why[reason] += 1
            continue
        eid = re.sub(r"[^a-z0-9]+", "-", url.rsplit("/", 1)[-1].lower().removesuffix(".pdf")).strip("-")
        entry = {"id": eid, "title": r["Descripció"].strip(), "kind": kind.strip(), "group": r["Subgrup"].strip(), "year": r["Oferta"].strip(), "shift": r["Torns"].strip(),
                 "date": r["Data DOGC"][:10], "questions": len(result), "practical": sum(1 for q in result if q["intro"])}
        index.append(entry)
        json.dump({**entry, "source": url, "key_source": key_url, "items": result}, open(os.path.join(OUT, "e", eid + ".json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    index.sort(key=lambda e: (e["year"], e["title"]), reverse=True)
    json.dump({"source": "Generalitat de Catalunya · dades obertes (Enunciats dels exàmens)", "entries": index}, open(os.path.join(OUT, "index.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"{len(index)} exámenes, {sum(e['questions'] for e in index)} preguntas")
    for reason, n in why.most_common():
        print(f"  descartados: {n} · {reason}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
