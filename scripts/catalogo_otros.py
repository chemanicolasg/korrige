"""Amplía el catálogo de cursos con programas oficiales que no están en los datos abiertos de la
Generalitat: Mossos d'Esquadra (DOGC), cuerpos del Estado, Justicia y Policía Nacional (BOE) y
Guardia Civil (su portal).

Cada fuente indica de qué documento oficial sale el programa y entre qué líneas está. Cuando se
publique una convocatoria nueva, se cambia el identificador del documento y se vuelve a ejecutar.

Uso:  python3 scripts/catalogo_otros.py <carpeta de trabajo>
      (escribe public/catalogo/extra.json y public/catalogo/g/<id>.json)
"""
import html, json, os, re, subprocess, sys

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "catalogo")


def boe_lines(ident, work):
    """Texto de una disposición del BOE, una línea por párrafo."""
    path = os.path.join(work, ident + ".html")
    if not os.path.exists(path) or os.path.getsize(path) < 5000:
        subprocess.run(["curl", "-sS", "-m", "90", "-o", path, "https://www.boe.es/diario_boe/txt.php?id=" + ident], check=True)
    s = open(path, encoding="utf-8", errors="replace").read()
    m = re.search(r'<div id="textoxslt">(.*?)</div>\s*</div>', s, re.S)
    t = re.sub(r"<br\s*/?>", "\n", m.group(1) if m else s)
    t = re.sub(r"</(p|h\d|li|tr|div)>", "\n", t)
    t = html.unescape(re.sub(r"<[^>]+>", "", t))
    return [re.sub(r"[ \t\xa0]+", " ", l).strip() for l in t.split("\n") if l.strip()]


def dogc_lines(document_id, work):
    """Texto de un documento del DOGC (PDF oficial), sin cabeceras ni pies de página."""
    pdf = os.path.join(work, f"dogc-{document_id}.pdf")
    if not os.path.exists(pdf) or os.path.getsize(pdf) < 5000:
        subprocess.run(["curl", "-sS", "-m", "90", "-L", "-A", "Mozilla/5.0", "-o", pdf,
                        f"https://portaldogc.gencat.cat/utilsEADOP/AppJava/PdfProviderServlet?documentId={document_id}&type=01&language=ca_ES"], check=True)
    subprocess.run(["pdftotext", "-layout", pdf, pdf[:-4] + ".txt"], check=True, stderr=subprocess.DEVNULL)
    noise = re.compile(r"Diari Oficial de la Generalitat|CVE-DOGC|ISSN \d|^\s*\(\d\d\.\d+\.\d+\)\s*$")
    return [l.strip() for l in open(pdf[:-4] + ".txt", encoding="utf-8", errors="replace").read().replace("\f", "\n").split("\n") if l.strip() and not noise.search(l)]


def between(lines, start, end):
    """Líneas que hay después de la primera que cumple «start» y antes de la siguiente que cumple «end»."""
    i = next(k for k, l in enumerate(lines) if re.search(start, l))
    j = next((k for k in range(i + 1, len(lines)) if re.search(end, lines[k])), len(lines))
    return lines[i + 1 : j]


def parse(lines, topic, section=None, multiline=False):
    """Partes y temas. «topic» captura (número, texto); «section», el título de una parte.
    En el BOE cada tema es un párrafo; en el DOGC (PDF) sigue en las líneas siguientes."""
    sections, cur, last = [], None, None
    for l in lines:
        m = re.match(topic, l)
        s = re.match(section, l) if section else None
        if m:
            if cur is None:
                cur = {"name": "", "topics": []}
                sections.append(cur)
            last = {"n": int(m.group(1)), "text": m.group(2).strip()}
            cur["topics"].append(last)
        elif s:
            cur = {"name": s.group(1).strip().rstrip(".:"), "topics": []}
            sections.append(cur)
            last = None
        elif multiline and last is not None:
            last["text"] = (last["text"] + " " + l).strip()
        elif multiline and cur is not None and not cur["topics"] and len(l) < 80:
            cur["name"] = (cur["name"] + " · " + l).strip(" ·")  # subtítulo de la parte
    return [s for s in sections if s["topics"]]


GC_URL = ("https://web.guardiacivil.es/pdflink/es/86a0ec60-fd87-11ef-8aca-6d0b3e4c7555/"
          "Procedimiento-de-ingreso-directo-en-la-Escala-de-Cabos-y-Guardias-de-la-Guardia-Civil.pdf?themeconfigpath=%2Fsites%2FguardiaCivil%2F.themeconfig")
# Formato de las preguntas, observado en los cuestionarios oficiales de 2022 a 2026
GC_STYLE = (
    "Formato del examen de conocimientos de la Guardia Civil: preguntas tipo test de 4 opciones con una sola correcta. "
    "El enunciado empieza nombrando la norma o la materia, como un título, y sigue con la pregunta: «Carta de las Naciones Unidas. Todo Miembro de las Naciones Unidas que haya violado repetidamente los Principios contenidos en esta Carta podrá ser expulsado de la Organización a recomendación…:», "
    "«Pacto Internacional de Derechos Civiles y Políticos. En relación con el Comité de Derechos Humanos, señale la proposición INCORRECTA.». "
    "Son muy frecuentes «Señale la proposición CORRECTA» y «Señale la proposición INCORRECTA», con esa palabra en mayúsculas. "
    "Las opciones reproducen casi literalmente el texto de la norma, y las que no son correctas cambian un solo dato (una cifra, un órgano, un plazo). "
    "Las cifras de las opciones se escriben con letra («Siete.», «Dieciocho.»). El examen oficial tiene 100 preguntas y 5 de reserva."
)


def guardia_civil(work):
    """Los 25 temas, tal como los relaciona el portal de la Guardia Civil (solo los títulos)."""
    pdf = os.path.join(work, "guardia-civil.pdf")
    if not os.path.exists(pdf) or os.path.getsize(pdf) < 5000:
        subprocess.run(["curl", "-sS", "-m", "90", "-L", "-A", "Mozilla/5.0", "-o", pdf, GC_URL], check=True)
    subprocess.run(["pdftotext", "-layout", pdf, pdf[:-4] + ".txt"], check=True, stderr=subprocess.DEVNULL)
    topics = []
    for l in (x.strip() for x in open(pdf[:-4] + ".txt", encoding="utf-8", errors="replace").read().split("\n")):
        m = re.match(r"^TEMA\s+(\d+)\.-\s*(.+)$", l)
        if m:
            topics.append({"n": int(m.group(1)), "text": m.group(2)})
        elif topics and l and l == l.upper() and re.search(r"[A-ZÁÉÍÓÚÑ]{4}", l) and len(topics) < 25:
            topics[-1]["text"] += " " + l  # título partido en dos líneas
    for t in topics:  # de MAYÚSCULAS a frase: «Derecho civil.», «Ministerio del Interior. Ministerio de Defensa.»
        text = re.sub(r"(^|\.\s+)(\w)", lambda m: m.group(1) + m.group(2).upper(), t["text"].lower())
        for w in ("Interior", "Defensa", "Unión Europea", "Guardia Civil"):
            text = re.sub(w, w, text, flags=re.I)
        t["text"] = text if text.endswith(".") else text + "."
    return [{"name": "", "topics": topics}]


AGE = "BOE-A-2026-24839"  # convocatoria conjunta de 24 de noviembre de 2026
AGE_RES = "Resolución de 24 de noviembre de 2026, de la Secretaría de Estado de Función Pública (BOE de 26 de noviembre de 2026)"
JUS = "BOE-A-2025-27053"  # Orden PJC/1549/2025, de 22 de diciembre
JUS_RES = "Orden PJC/1549/2025, de 22 de diciembre (BOE de 30 de diciembre de 2025)"
NUM, ROMAN, TEMA = r"^(\d{1,3})\.\s+(\S.*)$", r"^([IVX]{1,4}\.\s+\S.{2,90})$", r"^Tema\s+(\d{1,3})\.\s*(\S.*)$"


def age(anexo, title, ident, group):
    return dict(id=ident, title=title, body="Administración General del Estado", group=group, year="2026", part="Ingreso libre", resolution=AGE_RES,
                source=f"https://www.boe.es/diario_boe/txt.php?id={AGE}",
                load=lambda w: parse(between(between(boe_lines(AGE, w), rf"^ANEXO {anexo}$", r"^ANEXO [IVX]+$"), r"^\d+\.\s*Programa\.?$", r"^ANEXO "), NUM, ROMAN))


def justicia(letter, title, ident, group):
    return dict(id=ident, title=title, body="Administración de Justicia", group=group, year="2025", part="Turno libre", resolution=JUS_RES,
                source=f"https://www.boe.es/diario_boe/txt.php?id={JUS}",
                load=lambda w: parse(between(between(boe_lines(JUS, w), r"^ANEXO VI$", r"^ANEXO VII$"), rf"^VI\.\s*{letter}\)", r"^VI\.\s*[abc]\)"), TEMA))


SOURCES = [
    dict(id="mossos-escala-basica", title="Mossos d'Esquadra · Mosso/a (escala bàsica)", body="Generalitat de Catalunya · Departament d'Interior", group="C1", year="2017",
         part="Prova de coneixements", resolution="Resolució INT/1219/2017, de 29 de maig (DOGC núm. 7382, d'1.6.2017): temari vigent per a les convocatòries de mosso/a",
         source="https://dogc.gencat.cat/ca/document-del-dogc/?documentId=788502",
         load=lambda w: parse(between(dogc_lines(788502, w), r"^Annex$", r"^\(17\."), r"^Tema\s+[A-D]\.(\d{1,2})\s*(.*)$", r"^(Àmbit\s+[A-D])$", multiline=True)),
    age("I", "Cuerpo General Auxiliar de la Administración del Estado", "age-auxiliar-2026", "C2"),
    age("III", "Cuerpo General Administrativo de la Administración del Estado", "age-administrativo-2026", "C1"),
    age("VII", "Cuerpo de Gestión de la Administración Civil del Estado", "age-gestion-2026", "A2"),
    age("V", "Cuerpo de Técnicos Auxiliares de Informática de la Administración del Estado", "age-tai-2026", "C1"),
    age("IX", "Cuerpo de Gestión de Sistemas e Informática de la Administración del Estado", "age-gsi-2026", "A2"),
    justicia("a", "Cuerpo de Gestión Procesal y Administrativa", "justicia-gestion-2025", "A2"),
    justicia("b", "Cuerpo de Tramitación Procesal y Administrativa", "justicia-tramitacion-2025", "C1"),
    justicia("c", "Cuerpo de Auxilio Judicial", "justicia-auxilio-2025", "C2"),
    dict(id="guardia-civil-cabos-y-guardias", title="Guardia Civil · Escala de Cabos y Guardias", body="Ministerio del Interior", group="C1", year="2026", part="Ingreso directo",
         resolution="Resolución de 26 de junio de 2019, de la Dirección General de la Guardia Civil, y sus modificaciones (títulos de los 25 temas según el portal de la Guardia Civil)",
         source=GC_URL, instructions=GC_STYLE, load=guardia_civil),
    dict(id="policia-nacional-escala-basica-2026", title="Policía Nacional · Escala Básica (Policía)", body="Ministerio del Interior", group="C1", year="2026", part="Oposición libre",
         resolution="Resolución de 7 de julio de 2026, de la Dirección General de la Policía (BOE de 10 de julio de 2026)",
         source="https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-15055",
         load=lambda w: parse(between(boe_lines("BOE-A-2026-15055", w), r"^ANEXO I$", r"^ANEXO II$"), TEMA, r"^([A-C]\)\s+\S.{2,80})$")),
]


def main(work):
    os.makedirs(work, exist_ok=True)
    os.makedirs(os.path.join(OUT, "g"), exist_ok=True)
    index = []
    for src in SOURCES:
        sections = src.pop("load")(work)
        n = sum(len(s["topics"]) for s in sections)
        if len(sections) == 1:
            sections[0]["name"] = ""
        entry = {k: src[k] for k in ("id", "title", "part", "group", "year", "body")} | {"regime": "Funcionari", "topics": n}
        index.append(entry)
        extra = {"instructions": src["instructions"]} if src.get("instructions") else {}
        json.dump({**entry, **extra, "source": src["source"], "resolution": src["resolution"], "sections": sections},
                  open(os.path.join(OUT, "g", src["id"] + ".json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        print(f"{src['id']}: {n} temas ·", " | ".join(f"{s['name'][:28]} ({len(s['topics'])})" for s in sections))
    json.dump({"entries": index}, open(os.path.join(OUT, "extra.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main(sys.argv[1])
