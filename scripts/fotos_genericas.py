#!/usr/bin/env python3
"""
Fotos genericas para productos SIN foto (ayuda de arranque: lo que ya tiene foto real NO se toca nunca).

Uso:
  python3 scripts/fotos_genericas.py --negocio 55                      # simulacion: solo imprime la tabla
  python3 scripts/fotos_genericas.py --negocio 55 --aplicar            # descarga, guarda WebP y escribe products.images
  python3 scripts/fotos_genericas.py --negocio 55 --solo "brownie,agua" --max 50

Que hace:
  1. Lee DATABASE_URL (variable de entorno, o .env.production.local > .env.local > .env.production > .env, como Next).
  2. Toma los productos ACTIVOS del negocio con images NULL / '' / '[]'.
  3. Empareja cada nombre (minusculas, sin acentos) con scripts/data/fotos_genericas.json: gana la PRIMERA entrada.
  4. Busca en Pexels (PEXELS_API_KEY) la primera foto horizontal o cuadrada de buena resolucion. Una busqueda por termino.
  5. --aplicar: recorta al centro 1:1, guarda 900x900 WebP q82 en storage/tenants/<id>/products/<uuid>.webp (misma ruta que
     /api/upload/image), escribe products.images en UNA transaccion, deja el SQL inverso en scripts/salida/ y un ActivityLog.

Parametros que Carlos puede tocar sin romper nada: LADO, CALIDAD, MIN_LADO_FUENTE (abajo) y el diccionario JSON.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import unicodedata
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from io import BytesIO
from pathlib import Path
from typing import Callable, Optional
from urllib.parse import unquote, urlparse

RAIZ = Path(__file__).resolve().parent.parent          # raiz del proyecto (donde corre la app)
DICCIONARIO = RAIZ / 'scripts' / 'data' / 'fotos_genericas.json'
SALIDA = RAIZ / 'scripts' / 'salida'
LADO = 900                 # px del WebP final (cuadrado)
CALIDAD = 82               # calidad WebP
MIN_LADO_FUENTE = 900      # la foto de Pexels debe medir al menos esto en su lado corto
PEXELS_URL = 'https://api.pexels.com/v1/search'


# ── Emparejamiento ─────────────────────────────────────────────────────────────

def normalizar(texto: str) -> str:
    """Minusculas, sin acentos ni enie, espacios simples."""
    sin_acentos = ''.join(c for c in unicodedata.normalize('NFKD', texto) if not unicodedata.combining(c))
    return re.sub(r'\s+', ' ', sin_acentos.lower()).strip()


@dataclass
class Entrada:
    patron: str
    busqueda: Optional[str]
    nota: str
    regex: re.Pattern = field(repr=False, default=None)  # type: ignore[assignment]


def cargar_diccionario(ruta: Path = DICCIONARIO) -> list[Entrada]:
    datos = json.loads(ruta.read_text(encoding='utf-8'))
    entradas = []
    for e in datos['entradas']:
        entradas.append(Entrada(e['patron'], e.get('busqueda'), e.get('nota', ''), re.compile(e['patron'])))
    return entradas


def emparejar(nombre: str, entradas: list[Entrada]) -> Optional[Entrada]:
    """Primera entrada cuyo patron coincide. None = sin coincidencia. busqueda None = omitido a proposito."""
    n = normalizar(nombre)
    for e in entradas:
        if e.regex.search(n):
            return e
    return None


# ── Fuente de fotos (Pexels). Los tests inyectan una fuente falsa con la misma interfaz. ─────────

@dataclass
class Foto:
    id: str
    fotografo: str
    url_pagina: str
    url_descarga: str


class FuentePexels:
    def __init__(self, clave: str, cache_dir: Path):
        import requests  # solo hace falta con red
        self._requests = requests
        self._clave = clave
        self._cache = cache_dir
        self._cache.mkdir(parents=True, exist_ok=True)

    def _ruta(self, termino: str, ext: str) -> Path:
        return self._cache / (re.sub(r'[^a-z0-9]+', '-', termino.lower()).strip('-') + ext)

    def buscar(self, termino: str) -> Optional[Foto]:
        """Primera foto horizontal o cuadrada con lado corto >= MIN_LADO_FUENTE. Cachea el resultado por termino."""
        meta = self._ruta(termino, '.json')
        if meta.exists():
            d = json.loads(meta.read_text(encoding='utf-8'))
            return Foto(**d) if d else None
        r = self._requests.get(PEXELS_URL, headers={'Authorization': self._clave},
                               params={'query': termino, 'per_page': 30}, timeout=20)
        r.raise_for_status()
        foto = None
        for p in r.json().get('photos', []):
            if p['width'] >= p['height'] and p['height'] >= MIN_LADO_FUENTE:
                # h=1200: la API de Pexels redimensiona; el lado corto queda en 1200 y el recorte 1:1 sale limpio.
                foto = Foto(str(p['id']), p.get('photographer', ''), p.get('url', ''),
                            p['src']['original'] + '?auto=compress&cs=tinysrgb&h=1200')
                break
        meta.write_text(json.dumps(foto.__dict__ if foto else None), encoding='utf-8')
        return foto

    def descargar(self, foto: Foto) -> bytes:
        archivo = self._cache / f'pexels-{foto.id}.jpg'
        if archivo.exists():
            return archivo.read_bytes()
        r = self._requests.get(foto.url_descarga, timeout=60)
        r.raise_for_status()
        archivo.write_bytes(r.content)
        return r.content


PIXABAY_URL = 'https://pixabay.com/api/'


class FuentePixabay(FuentePexels):
    """Pixabay (licencia de contenido: uso comercial sin atribucion obligatoria). Misma interfaz que Pexels.
    Se descarga y se guarda en el servidor (Pixabay no permite enlazar sus URLs de forma permanente)."""
    def buscar(self, termino: str) -> Optional[Foto]:
        meta = self._ruta('pixabay-' + termino, '.json')
        if meta.exists():
            d = json.loads(meta.read_text(encoding='utf-8'))
            return Foto(**d) if d else None
        r = self._requests.get(PIXABAY_URL, params={'key': self._clave, 'q': termino, 'image_type': 'photo',
                               'safesearch': 'true', 'per_page': 30}, timeout=20)
        r.raise_for_status()
        foto = None
        for h in r.json().get('hits', []):
            if h.get('imageWidth', 0) >= h.get('imageHeight', 1) and h.get('imageHeight', 0) >= MIN_LADO_FUENTE:
                foto = Foto('px' + str(h['id']), h.get('user', ''), h.get('pageURL', ''), h['largeImageURL'])
                break
        meta.write_text(json.dumps(foto.__dict__ if foto else None), encoding='utf-8')
        return foto


OPENVERSE_URL = 'https://api.openverse.org/v1/images/'
# Solo dominio publico (CC0/PDM): uso comercial sin atribucion. Solo bancos de foto de producto (StockSnap, rawpixel).
NO_FOTO = re.compile(r'\b(png|sticker|clipart|illustration|vector|icon|drawing|cartoon|mockup|logo|template|psd)\b', re.I)
MARCAS = re.compile(r'\b(lipton|coca|pepsi|nestea|nestle|starbucks|heineken|corona|polar|red bull|gatorade|fanta|sprite|'
                    r'oreo|nutella|kitkat|mcdonald|burger king|kfc|subway|heinz|kellogg)\b', re.I)
MIN_LADO_OPENVERSE = 600   # sus URLs entregan ~1000 px de ancho; el WebP sale igual a 900x900


class FuenteOpenverse(FuentePexels):
    """Openverse (WordPress): sin clave, sin registro. Fuente por defecto cuando no hay --carpeta ni claves."""
    def __init__(self, cache_dir: Path):
        super().__init__('', cache_dir)

    def buscar(self, termino: str) -> Optional[Foto]:
        meta = self._ruta('openverse-' + termino, '.json')
        if meta.exists():
            d = json.loads(meta.read_text(encoding='utf-8'))
            return Foto(**d) if d else None
        r = self._requests.get(OPENVERSE_URL, params={'q': termino, 'license': 'cc0,pdm', 'category': 'photograph',
                               'source': 'stocksnap,rawpixel', 'page_size': 20},
                               headers={'User-Agent': 'ActivoPOS-fotos-genericas/1.0'}, timeout=20)
        r.raise_for_status()
        foto = None
        for h in r.json().get('results', []):
            ancho, alto, titulo = h.get('width') or 0, h.get('height') or 0, h.get('title') or ''
            if ancho < alto or alto < MIN_LADO_OPENVERSE or NO_FOTO.search(titulo) or MARCAS.search(titulo):
                continue
            foto = Foto('ov-' + h['id'][:12], h.get('creator') or '', h.get('foreign_landing_url') or '', h['url'])
            break
        meta.write_text(json.dumps(foto.__dict__ if foto else None), encoding='utf-8')
        return foto

    def descargar(self, foto: Foto) -> bytes:
        # StockSnap responde 403 al User-Agent por defecto de requests.
        archivo = self._cache / f'{foto.id}.jpg'
        if archivo.exists():
            return archivo.read_bytes()
        r = self._requests.get(foto.url_descarga, headers={'User-Agent': 'Mozilla/5.0 (ActivoPOS fotos genericas)'}, timeout=60)
        r.raise_for_status()
        archivo.write_bytes(r.content)
        return r.content


class FuenteCarpeta:
    """Fotos propias en una carpeta del servidor, sin internet. El NOMBRE del archivo dice a que productos va:
    'brownie.jpg', 'brownie con helado.jpg', 'agua.png'. Gana el nombre mas largo que aparezca como palabras
    completas en el nombre del producto (sin acentos ni mayusculas)."""
    por_producto = True

    def __init__(self, carpeta: Path):
        exts = {'.jpg', '.jpeg', '.png', '.webp'}
        self._archivos = sorted(((normalizar(f.stem), f) for f in Path(carpeta).iterdir()
                                 if f.is_file() and f.suffix.lower() in exts), key=lambda t: -len(t[0]))
        if not self._archivos:
            raise SystemExit(f'La carpeta {carpeta} no tiene .jpg/.png/.webp. No se hizo nada.')

    def buscar_producto(self, nombre: str) -> Optional[Foto]:
        n = normalizar(nombre)
        for stem, f in self._archivos:
            if re.search(r'\b' + re.escape(stem) + r'\b', n):
                return Foto('carpeta:' + f.name, 'propia', str(f), str(f))
        return None

    def buscar(self, termino: str) -> Optional[Foto]:
        return None

    def descargar(self, foto: Foto) -> bytes:
        return Path(foto.url_descarga).read_bytes()


def a_webp_cuadrado(datos: bytes) -> bytes:
    """Recorte central 1:1 -> LADO x LADO -> WebP CALIDAD."""
    from PIL import Image, ImageOps
    img = ImageOps.exif_transpose(Image.open(BytesIO(datos))).convert('RGB')
    img = ImageOps.fit(img, (LADO, LADO), method=Image.LANCZOS, centering=(0.5, 0.5))
    out = BytesIO()
    img.save(out, 'WEBP', quality=CALIDAD, method=6)
    return out.getvalue()


# ── Base de datos ──────────────────────────────────────────────────────────────

def leer_database_url() -> str:
    """Variable de entorno primero; luego los .env en el orden de precedencia de Next."""
    if os.environ.get('DATABASE_URL'):
        return os.environ['DATABASE_URL']
    for nombre in ('.env.production.local', '.env.local', '.env.production', '.env'):
        ruta = RAIZ / nombre
        if not ruta.exists():
            continue
        for linea in ruta.read_text(encoding='utf-8').splitlines():
            m = re.match(r'^\s*(?:export\s+)?DATABASE_URL\s*=\s*(.*)$', linea)
            if m:
                return m.group(1).strip().strip('"').strip("'")
    raise SystemExit('No encontre DATABASE_URL (ni en el entorno ni en .env*). No se hizo nada.')


def conectar(url: str):
    import pymysql
    u = urlparse(url)
    return pymysql.connect(host=u.hostname or '127.0.0.1', port=u.port or 3306, user=unquote(u.username or ''),
                           password=unquote(u.password or ''), database=u.path.lstrip('/').split('?')[0],
                           charset='utf8mb4', autocommit=False, cursorclass=pymysql.cursors.DictCursor)


SQL_ELEGIBLES = """
SELECT id, name, images FROM products
WHERE business_id = %s AND active = 1 AND (images IS NULL OR TRIM(images) IN ('', '[]'))
ORDER BY id
"""


# ── Flujo principal ────────────────────────────────────────────────────────────

def sql_literal(valor: Optional[str]) -> str:
    if valor is None:
        return 'NULL'
    return "'" + valor.replace('\\', '\\\\').replace("'", "''") + "'"


def igualar_dueno(ruta: Path, referencia: Path) -> None:
    """Si corre como root, deja carpeta/archivo con el dueno de storage/tenants (el usuario de PM2 debe poder escribir)."""
    if hasattr(os, 'geteuid') and os.geteuid() == 0 and referencia.exists():
        st = referencia.stat()
        os.chown(ruta, st.st_uid, st.st_gid)


def ejecutar(argv: list[str], fuente_factory: Optional[Callable[[], object]] = None, salida=print) -> int:
    ap = argparse.ArgumentParser(description='Fotos genericas para productos sin foto.')
    ap.add_argument('--negocio', type=int, required=True, help='business_id')
    ap.add_argument('--aplicar', action='store_true', help='escribe archivos y DB (sin esto: simulacion)')
    ap.add_argument('--solo', default='', help='palabras separadas por coma: solo productos cuyo nombre contenga alguna (palabra completa)')
    ap.add_argument('--max', type=int, default=0, help='maximo de productos a procesar (0 = todos)')
    ap.add_argument('--carpeta', default='', help='fotos propias: archivos nombrados como el producto (brownie.jpg, agua.png); sin internet')
    args = ap.parse_args(argv)

    if fuente_factory is None:
        pixabay = os.environ.get('PIXABAY_API_KEY', '').strip()
        pexels = os.environ.get('PEXELS_API_KEY', '').strip()
        if args.carpeta:
            carpeta = Path(args.carpeta)
            fuente_factory = lambda: FuenteCarpeta(carpeta)  # noqa: E731
        elif pixabay:
            fuente_factory = lambda: FuentePixabay(pixabay, SALIDA / 'cache_pixabay')  # noqa: E731
        elif pexels:
            fuente_factory = lambda: FuentePexels(pexels, SALIDA / 'cache_pexels')  # noqa: E731
        else:
            # Sin clave: Openverse, dominio publico.
            fuente_factory = lambda: FuenteOpenverse(SALIDA / 'cache_openverse')  # noqa: E731

    entradas = cargar_diccionario()
    conn = conectar(leer_database_url())
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT id, name FROM businesses WHERE id = %s', (args.negocio,))
            negocio = cur.fetchone()
            if not negocio:
                salida(f'El negocio {args.negocio} no existe. No se hizo nada.')
                return 1
            cur.execute(SQL_ELEGIBLES, (args.negocio,))
            productos = cur.fetchall()

        if args.solo:
            # Palabra completa ("agua" no trae "Aguacate"), sin acentos ni mayusculas.
            palabras = [re.compile(r'\b' + re.escape(normalizar(w)) + r'\b') for w in args.solo.split(',') if w.strip()]
            productos = [p for p in productos if any(w.search(normalizar(p['name'])) for w in palabras)]
        if args.max > 0:
            productos = productos[:args.max]

        salida(f"Negocio {negocio['id']} - {negocio['name']} | elegibles (activos y sin foto): {len(productos)}"
               f" | modo: {'APLICAR' if args.aplicar else 'simulacion'}")
        if not productos:
            salida('Nada que hacer.')
            return 0

        fuente = fuente_factory()
        plan = []   # (producto, entrada, foto)
        for p in productos:
            if getattr(fuente, 'por_producto', False):
                # Carpeta propia: el nombre del archivo manda, no el diccionario.
                foto = fuente.buscar_producto(p['name'])
                if foto is None:
                    salida(f"  #{p['id']:<6} {p['name'][:42]:<42} -> (ningun archivo de la carpeta coincide)")
                    continue
                salida(f"  #{p['id']:<6} {p['name'][:42]:<42} -> usaria {foto.id}")
                plan.append((p, Entrada(patron='carpeta', busqueda=foto.id, nota='carpeta propia'), foto))
                continue
            e = emparejar(p['name'], entradas)
            if e is None or e.busqueda is None:
                salida(f"  #{p['id']:<6} {p['name'][:42]:<42} -> {'(sin coincidencia)' if e is None else '(omitido: ' + e.nota + ')'}")
                continue
            foto = fuente.buscar(e.busqueda)
            if foto is None:
                salida(f"  #{p['id']:<6} {p['name'][:42]:<42} -> {e.busqueda!r}: la fuente no tiene foto apta, se omite")
                continue
            salida(f"  #{p['id']:<6} {p['name'][:42]:<42} -> {e.busqueda!r}: usaria foto {foto.id} ({foto.fotografo})")
            plan.append((p, e, foto))

        salida(f'Con foto: {len(plan)} de {len(productos)}')
        if not args.aplicar or not plan:
            if not args.aplicar:
                salida('Simulacion: no se descargo ni se escribio nada. Agrega --aplicar para hacerlo.')
            return 0
        return aplicar(conn, negocio, plan, fuente, salida)
    finally:
        conn.close()


def aplicar(conn, negocio: dict, plan: list, fuente, salida) -> int:
    bid = negocio['id']
    tenants = RAIZ / 'storage' / 'tenants'
    carpeta = tenants / str(bid) / 'products'
    if not carpeta.exists():
        carpeta.mkdir(parents=True, mode=0o755)
        igualar_dueno(carpeta.parent, tenants)
        igualar_dueno(carpeta, tenants)

    creados: list[Path] = []
    cambios: list[tuple[int, Optional[str], str]] = []   # (id, images_previo, images_nuevo)
    webp_por_foto: dict[str, bytes] = {}
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE business_id = %s AND role = 'admin' ORDER BY id LIMIT 1", (bid,))
            admin = cur.fetchone()
            if not admin:
                salida('El negocio no tiene usuario admin para la bitacora (ActivityLog). No se hizo nada.')
                return 1
            for p, _e, foto in plan:
                if foto.id not in webp_por_foto:
                    webp_por_foto[foto.id] = a_webp_cuadrado(fuente.descargar(foto))
                archivo = carpeta / f'{uuid.uuid4()}.webp'
                archivo.write_bytes(webp_por_foto[foto.id])
                archivo.chmod(0o644)
                igualar_dueno(archivo, tenants)
                creados.append(archivo)
                nuevo = json.dumps([f'/storage/tenants/{bid}/products/{archivo.name}'])
                # Condicion: solo si sigue sin foto (si alguien subio una entre la lectura y aqui, no se pisa).
                n = cur.execute(
                    "UPDATE products SET images = %s, updated_at = NOW(3) WHERE id = %s AND business_id = %s"
                    " AND (images IS NULL OR TRIM(images) IN ('', '[]'))", (nuevo, p['id'], bid))
                if n != 1:
                    archivo.unlink()
                    creados.pop()
                    continue
                cambios.append((p['id'], p['images'], nuevo))
            cur.execute(
                "INSERT INTO activity_logs (business_id, user_id, action, model_type, model_id, reason, old_values, new_values, created_at)"
                " VALUES (%s, %s, 'generic_photos_applied', 'Product', NULL, %s, %s, %s, NOW(3))",
                (bid, admin['id'], 'Fotos genericas (scripts/fotos_genericas.py) en productos sin foto',
                 json.dumps({'images': 'vacio'}),
                 json.dumps({'automatico': True, 'productos': [c[0] for c in cambios], 'fuente': 'pexels',
                             'fotos': sorted({f.id for _p, _e, f in plan})})))
        reverso = escribir_reverso(bid, cambios, creados)   # antes del commit: si falla, no queda un cambio sin su deshacer
        conn.commit()
    except BaseException:
        conn.rollback()
        for a in creados:
            a.unlink(missing_ok=True)
        raise
    escribir_creditos([f for _p, _e, f in plan], [e.busqueda for _p, e, _f in plan])
    salida(f'Aplicado: {len(cambios)} productos con foto generica. Deshacer: {reverso.relative_to(RAIZ)}')
    return 0


def escribir_reverso(bid: int, cambios: list, creados: list[Path]) -> Path:
    SALIDA.mkdir(parents=True, exist_ok=True)
    ruta = SALIDA / f"fotos_genericas_{bid}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.sql"
    lineas = [f'-- Deshacer fotos genericas del negocio {bid} ({datetime.now().isoformat(timespec="seconds")}).',
              '-- Solo revierte filas que siguen con la foto generica (si el dueno ya subio una real, no se toca).',
              'START TRANSACTION;']
    for pid, previo, nuevo in cambios:
        lineas.append(f'UPDATE products SET images = {sql_literal(previo)} WHERE id = {pid} AND business_id = {bid}'
                      f' AND images = {sql_literal(nuevo)};')
    lineas.append('COMMIT;')
    lineas.append(f'-- Archivos creados ({len(creados)}). Borrarlos desde la raiz del proyecto con:')
    if creados:
        lineas.append('-- rm -f ' + ' '.join(str(a.relative_to(RAIZ)) for a in creados))
    for a in creados:
        lineas.append(f'-- ARCHIVO {a.relative_to(RAIZ)}')
    ruta.write_text('\n'.join(lineas) + '\n', encoding='utf-8')
    return ruta


def escribir_creditos(fotos: list[Foto], terminos: list[str]) -> None:
    ruta = SALIDA / 'fotos_genericas_creditos.csv'
    vistos = set()
    if ruta.exists():
        with ruta.open(encoding='utf-8') as f:
            vistos = {fila['pexels_id'] for fila in csv.DictReader(f)}
    nuevo = not ruta.exists()
    with ruta.open('a', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        if nuevo:
            w.writerow(['pexels_id', 'fotografo', 'url_origen', 'termino', 'fecha'])
        for foto, termino in zip(fotos, terminos):
            if foto.id in vistos:
                continue
            vistos.add(foto.id)
            w.writerow([foto.id, foto.fotografo, foto.url_pagina, termino, datetime.now().date().isoformat()])


if __name__ == '__main__':
    sys.exit(ejecutar(sys.argv[1:]))
