"""Genera el catálogo de programas oficiales (temarios) de la Generalitat de Catalunya.

Fuente: datos abiertos «Temaris dels processos de selecció de la Generalitat de Catalunya»
(https://analisi.transparenciacatalunya.cat, conjunto 5cfm-pzaw). Cada fila apunta a un PDF con
el programa: «Tema N» y sus epígrafes. Aquí se convierten a JSON para que, al crear un curso,
la academia elija la oposición y se monten solos sus temas.

Uso:  python3 scripts/catalogo_generalitat.py <csv exportado> <carpeta de trabajo>
      (descarga los PDF a la carpeta de trabajo, los pasa a texto con pdftotext y escribe
       public/catalogo/index.json y public/catalogo/g/<id>.json)
"""
import csv, json, os, re, subprocess, sys, urllib.parse

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "catalogo")
TEMA = re.compile(r"^\s*Tema\s+(\d+)\s*\.?\s*$")
PART = re.compile(r"^\s*(Part\s+(comuna|general|específica)[^\n]{0,120}|Bloc\s+[IVX\d]+[^\n]{0,100})$", re.I)
NOISE = re.compile(r"^\s*(\d+\s*/\s*\d+|\d{1,3})\s*$")  # pies de página


def fetch(url, work):
    name = url.rsplit("/", 1)[-1]
    pdf = os.path.join(work, name)
    if not (os.path.exists(pdf) and os.path.getsize(pdf) > 1000):
        subprocess.run(["curl", "-sS", "-m", "60", "-o", pdf, url.rsplit("/", 1)[0] + "/" + urllib.parse.quote(name)], check=False)
    if not os.path.exists(pdf) or open(pdf, "rb").read(4) != b"%PDF":
        return None
    txt = pdf[:-4] + ".txt"
    subprocess.run(["pdftotext", "-layout", pdf, txt], check=False, stderr=subprocess.DEVNULL)
    return open(txt, encoding="utf-8", errors="replace").read() if os.path.exists(txt) else None


def join(lines):
    """Une las líneas de un párrafo partido por el PDF (y las palabras cortadas con guion)."""
    text = " ".join(l.strip() for l in lines if l.strip())
    return re.sub(r"\s{2,}", " ", text).strip()


HEADER = re.compile(r"^\s*(Temari\s+d|[IVX]{1,5}\.\s+\S)")
DOGC = re.compile(r"Diari Oficial de la Generalitat|CVE-DOGC|ISSN \d|http://www\.gencat\.cat/dogc", re.I)


def parse(text):
    """Devuelve [{name, topics: [{n, text}]}]: las partes del programa y sus temas.

    Una parte empieza con «Part comuna/general/específica…», con el título de otro temario dentro
    del mismo PDF («Temari de la categoria…») o con un bloque en números romanos («II. Dret
    administratiu…»); estos dos últimos solo cuentan si a continuación viene el «Tema 1».
    Si la numeración vuelve a empezar sin título, también se abre una parte nueva.
    """
    lines = [l for l in text.replace("\f", "\n").split("\n") if not NOISE.match(l) and not DOGC.search(l)]
    sections, cur, topic = [], None, None

    def opens_part(i):
        """Líneas del título (1 a 3) si en i empieza una parte seguida de «Tema 1»; si no, 0."""
        for k in range(1, 4):
            rest = [l for l in lines[i + k : i + k + 6] if l.strip()]
            if rest and TEMA.match(rest[0]) and int(TEMA.match(rest[0]).group(1)) == 1:
                return k if all(l.strip() and not TEMA.match(l) for l in lines[i : i + k]) else 0
        return 0

    i = 0
    while i < len(lines):
        raw = lines[i]
        m = TEMA.match(raw)
        if m:
            n = int(m.group(1))
            if cur is None or (n == 1 and cur["topics"]):
                cur = {"name": "", "topics": []}
                sections.append(cur)
            topic = {"n": n, "lines": []}
            cur["topics"].append(topic)
        elif PART.match(raw) and len(raw.strip()) < 140:
            cur = {"name": raw.strip().rstrip(".:"), "topics": []}
            sections.append(cur)
            topic = None
        elif HEADER.match(raw) and opens_part(i):
            k = opens_part(i)
            cur = {"name": join(lines[i : i + k]).rstrip(".:"), "topics": []}
            sections.append(cur)
            topic = None
            i += k - 1
        elif topic is not None:
            topic["lines"].append(raw)
        i += 1
    out = []
    for s in sections:
        topics = [{"n": t["n"], "text": join(t["lines"])} for t in s["topics"]]
        topics = [t for t in topics if len(t["text"]) > 5]
        if topics:
            out.append({"name": s["name"], "topics": topics})
    return out


def norm(s):
    return re.sub(r"[^a-z0-9]+", " ", s.lower().replace("’", "'")).strip()


def own_sections(sections, row):
    """Un PDF puede traer varios temarios seguidos: se queda con el de la fila (por su escala o cuerpo)."""
    several = [s for s in sections if s["name"].lower().startswith("temari d")]
    if len(several) < 2:
        if len(sections) == 1:
            sections[0]["name"] = ""
        return sections
    # el que más palabras comparte con la escala y el cuerpo de la fila, si gana con claridad
    words = {w for w in norm(row["Escala"] + " " + row["Cos"]).split() if len(w) > 3 and w != "n"}
    scored = sorted(((len(words & set(norm(x["name"]).split())), i) for i, x in enumerate(several)), reverse=True)
    if words and scored[0][0] > 0 and scored[0][0] > scored[1][0]:
        return [{"name": "", "topics": several[scored[0][1]]["topics"]}]
    return sections


def main(csv_path, work):
    os.makedirs(work, exist_ok=True)
    os.makedirs(os.path.join(OUT, "g"), exist_ok=True)
    rows = list(csv.DictReader(open(csv_path, encoding="utf-8-sig")))
    index, skipped, seen = [], [], set()
    for r in rows:
        url = r["Document del temari"].strip()
        ident = re.sub(r"[^a-z0-9]+", "-", url.rsplit("/", 1)[-1].lower().removesuffix(".pdf")).strip("-")
        if not url.lower().endswith(".pdf") or ident in seen:
            skipped.append((url, "enlace roto o repetido"))
            continue
        text = fetch(url, work)
        sections = own_sections(parse(text), r) if text else []
        n = sum(len(s["topics"]) for s in sections)
        if n < 3:
            skipped.append((url, "sin temas reconocibles"))
            continue
        # el mismo programa publicado en dos documentos (dos procesos) solo aparece una vez
        same = (r["Cos"], r["Escala"], r["Part del temari"], r["Any"], json.dumps(sections, sort_keys=True))
        if same in seen:
            skipped.append((url, "idéntico a otro"))
            continue
        seen.add(same)
        seen.add(ident)
        cos, escala = r["Cos"].strip(), r["Escala"].strip()
        title = cos if cos and cos != "N/A" else escala
        if escala and escala != "N/A" and escala.lower() not in title.lower():
            title += " · " + escala
        entry = {
            "id": ident,
            "title": title,
            "part": r["Part del temari"].strip(),
            "group": r["Subgrup"].strip() if r["Subgrup"].strip() != "N/A" else r["Grup"].strip(),
            "year": r["Any"].strip(),
            "regime": r["Règim jurídic"].strip(),
            "topics": n,
        }
        index.append(entry)
        json.dump({**entry, "source": url, "resolution": r["Títol resolució"].strip(), "resolution_url": r["Enllaç resolució"].strip(), "sections": sections},
                  open(os.path.join(OUT, "g", ident + ".json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    index.sort(key=lambda e: (e["title"].lower(), e["part"], e["year"]))
    json.dump({"source": "Generalitat de Catalunya · dades obertes (Temaris dels processos de selecció)", "entries": index},
              open(os.path.join(OUT, "index.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"{len(index)} programas, {sum(e['topics'] for e in index)} temas; omitidos {len(skipped)}")
    for s in skipped:
        print("  omitido:", s[0][-60:], "·", s[1])


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
