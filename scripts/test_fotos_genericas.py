#!/usr/bin/env python3
"""
Pruebas de scripts/fotos_genericas.py. Sin red: la fuente de Pexels es falsa e imagenes locales.

  python3 -m unittest scripts/test_fotos_genericas.py -v

La prueba de integracion necesita DATABASE_URL de una base DE PRUEBA (en la nube: activopos_cloud_tmp) y la variable
FOTOS_TEST_DB=1; si no estan, se salta. Crea un negocio ZZ propio y lo borra al final. Nunca toca 33, 55 ni 87.
"""
from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import unittest
from io import BytesIO
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fotos_genericas as fg  # noqa: E402

PROHIBIDOS = {33, 55, 87}


class EmparejamientoTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.E = fg.cargar_diccionario()

    def termino(self, nombre):
        e = fg.emparejar(nombre, self.E)
        return None if e is None else e.busqueda

    def test_mas_especifico_gana(self):
        self.assertEqual(self.termino('Brownie con Helado'), 'brownie with ice cream')
        self.assertEqual(self.termino('Brownie'), 'chocolate brownie')
        self.assertEqual(self.termino('Té Frío Sabor Variado'), 'iced tea glass')
        self.assertEqual(self.termino('Té (pequeño)'), 'cup of tea')

    def test_sin_acentos_y_mayusculas(self):
        self.assertEqual(self.termino('TEQUEÑOS DE QUESO'), 'fried cheese sticks')
        self.assertEqual(self.termino('Café Expreso'), 'espresso cup')
        self.assertEqual(self.termino('Ensalada César 250g'), 'caesar salad')

    def test_palabra_completa(self):
        self.assertEqual(self.termino('Agua Botella 600cc'), 'water bottle glass')
        self.assertEqual(self.termino('Aguacate'), 'avocado')      # "agua" no se come al aguacate
        self.assertIsNone(self.termino('Ketomate'))               # "tomate" no matchea dentro de otra palabra

    def test_marcas_como_generico(self):
        self.assertEqual(self.termino('Nestea'), 'iced tea glass')
        self.assertEqual(self.termino('Coca-Cola Lata'), 'soda can')
        self.assertEqual(self.termino('Polar Lata'), 'glass of beer')

    def test_sin_coincidencia_y_omitidos(self):
        self.assertIsNone(fg.emparejar('Gift Card Regalo', self.E))
        omitido = fg.emparejar('Delivery Zona 1', self.E)
        self.assertIsNotNone(omitido)
        self.assertIsNone(omitido.busqueda)

    def test_ninguna_busqueda_nombra_marca(self):
        marcas = ['nestea', 'coca', 'pepsi', 'polar', 'heineken', 'corona', 'gatorade', 'red bull', 'magnum', 'evian',
                  'budweiser', 'peroni', 'paulaner', 'lipton', 'old parr', 'blue label', 'malta']
        for e in self.E:
            if e.busqueda:
                for m in marcas:
                    self.assertNotIn(m, e.busqueda.lower(), f'la busqueda {e.busqueda!r} nombra la marca {m!r}')


def jpg(ancho, alto, color):
    from PIL import Image
    b = BytesIO()
    Image.new('RGB', (ancho, alto), color).save(b, 'JPEG')
    return b.getvalue()


class FuenteFalsa:
    """Misma interfaz que FuentePexels. Cuenta descargas para verificar la cache por termino."""
    def __init__(self):
        self.descargas = 0

    def buscar(self, termino):
        return fg.Foto(id=str(abs(hash(termino)) % 100000), fotografo='Prueba', url_pagina='https://example.invalid/p',
                       url_descarga='https://example.invalid/f.jpg')

    def descargar(self, foto):
        self.descargas += 1
        return jpg(1600, 1000, (200, 80, 40))


@unittest.skipUnless(os.environ.get('FOTOS_TEST_DB') == '1' and os.environ.get('DATABASE_URL'),
                     'integracion: requiere FOTOS_TEST_DB=1 y DATABASE_URL de una base de prueba')
class IntegracionTest(unittest.TestCase):
    NOMBRES = ['ZZ Tomate', 'ZZ Aguacate', 'ZZ Agua Botella 600cc', 'ZZ Brownie', 'ZZ Brownie con Helado', 'ZZ Nestea',
               'ZZ Tequeños', 'ZZ Papas Fritas', 'ZZ Café con Leche', 'ZZ Jugo de Fresa',
               'ZZ Refresco Con Foto Real', 'ZZ Gift Card Sin Coincidencia']

    def setUp(self):
        self.assertIn('cloud_tmp', os.environ['DATABASE_URL'], 'la integracion solo corre contra la base temporal de la nube')
        self.tmp = Path(tempfile.mkdtemp())
        self._raiz, self._salida = fg.RAIZ, fg.SALIDA
        fg.RAIZ, fg.SALIDA = self.tmp, self.tmp / 'scripts' / 'salida'
        self.conn = fg.conectar(os.environ['DATABASE_URL'])
        with self.conn.cursor() as c:
            c.execute("INSERT INTO businesses (name, updated_at) VALUES ('ZZ Fotos Genericas', NOW(3))")
            self.bid = c.lastrowid
            self.assertNotIn(self.bid, PROHIBIDOS)
            c.execute("INSERT INTO users (business_id, name, email, password, role, updated_at)"
                      " VALUES (%s, 'ZZ Admin Fotos', %s, 'x', 'admin', NOW(3))", (self.bid, f'zz-fotos-{self.bid}@prueba.invalid'))
            self.ids = {}
            for n in self.NOMBRES:
                img = json.dumps(['/storage/tenants/x/products/real.webp']) if 'Foto Real' in n else None
                c.execute("INSERT INTO products (business_id, name, images, active, updated_at) VALUES (%s, %s, %s, 1, NOW(3))",
                          (self.bid, n, img))
                self.ids[n] = c.lastrowid
            # Un inactivo sin foto: no es elegible.
            c.execute("INSERT INTO products (business_id, name, images, active, updated_at) VALUES (%s, 'ZZ Agua Inactiva', '', 0, NOW(3))",
                      (self.bid,))
            self.inactivo = c.lastrowid
        self.conn.commit()

    def tearDown(self):
        with self.conn.cursor() as c:
            c.execute('DELETE FROM activity_logs WHERE business_id = %s', (self.bid,))
            c.execute('DELETE FROM products WHERE business_id = %s', (self.bid,))
            c.execute('DELETE FROM users WHERE business_id = %s', (self.bid,))
            c.execute('DELETE FROM businesses WHERE id = %s', (self.bid,))
        self.conn.commit()
        self.conn.close()
        fg.RAIZ, fg.SALIDA = self._raiz, self._salida
        shutil.rmtree(self.tmp, ignore_errors=True)

    def images(self):
        self.conn.commit()  # ver el estado confirmado actual
        with self.conn.cursor() as c:
            c.execute('SELECT id, images FROM products WHERE business_id = %s', (self.bid,))
            return {r['id']: r['images'] for r in c.fetchall()}

    def correr(self, *extra):
        lineas = []
        fuente = FuenteFalsa()
        rc = fg.ejecutar(['--negocio', str(self.bid), *extra], fuente_factory=lambda: fuente, salida=lineas.append)
        return rc, lineas, fuente

    def test_simulacion_no_escribe(self):
        antes = self.images()
        rc, lineas, fuente = self.correr()
        self.assertEqual(rc, 0)
        self.assertEqual(self.images(), antes)
        self.assertEqual(fuente.descargas, 0)
        self.assertFalse((self.tmp / 'storage').exists())
        self.assertTrue(any('Con foto: 10 de 11' in l for l in lineas), lineas)

    def test_aplicar_reverso_e_idempotencia(self):
        from PIL import Image
        antes = self.images()
        rc, lineas, fuente = self.correr('--aplicar')
        self.assertEqual(rc, 0, lineas)
        despues = self.images()

        con_foto_real = self.ids['ZZ Refresco Con Foto Real']
        sin_match = self.ids['ZZ Gift Card Sin Coincidencia']
        self.assertEqual(despues[con_foto_real], antes[con_foto_real])     # intacto
        self.assertIsNone(despues[sin_match])                              # sin coincidencia: omitido
        self.assertEqual(despues[self.inactivo], '')                       # inactivo: no elegible
        cambiados = [pid for pid in despues if despues[pid] != antes[pid]]
        self.assertEqual(len(cambiados), 10)
        for pid in cambiados:
            rutas = json.loads(despues[pid])
            self.assertEqual(len(rutas), 1)
            self.assertRegex(rutas[0], rf'^/storage/tenants/{self.bid}/products/[0-9a-f-]{{36}}\.webp$')
            archivo = self.tmp / rutas[0].lstrip('/')
            self.assertTrue(archivo.exists())
            with Image.open(archivo) as im:
                self.assertEqual((im.format, im.size), ('WEBP', (900, 900)))
        # cache por termino: 10 productos, cada uno con termino distinto en este set -> 10 descargas como maximo
        self.assertLessEqual(fuente.descargas, 10)

        with self.conn.cursor() as c:
            c.execute("SELECT new_values FROM activity_logs WHERE business_id = %s AND action = 'generic_photos_applied'", (self.bid,))
            logs = c.fetchall()
        self.assertEqual(len(logs), 1)
        self.assertEqual(sorted(json.loads(logs[0]['new_values'])['productos']), sorted(cambiados))

        creditos = fg.SALIDA / 'fotos_genericas_creditos.csv'
        self.assertTrue(creditos.exists())

        # Segunda corrida: 0 elegibles con coincidencia (solo quedan sin-coincidencia), nada cambia.
        rc2, lineas2, fuente2 = self.correr('--aplicar')
        self.assertEqual(rc2, 0)
        self.assertEqual(self.images(), despues)
        self.assertEqual(fuente2.descargas, 0)
        self.assertTrue(any('Con foto: 0 de 1' in l for l in lineas2), lineas2)

        # SQL inverso: deja la DB como estaba; lista los archivos creados.
        reversos = sorted(fg.SALIDA.glob(f'fotos_genericas_{self.bid}_*.sql'))
        self.assertEqual(len(reversos), 1)
        texto = reversos[0].read_text(encoding='utf-8')
        self.assertEqual(texto.count('-- ARCHIVO '), 10)
        with self.conn.cursor() as c:
            for sent in [s.strip() for s in '\n'.join(l for l in texto.splitlines() if not l.startswith('--')).split(';')]:
                if sent:
                    c.execute(sent)
        self.conn.commit()
        self.assertEqual(self.images(), antes)

    def test_solo_y_max(self):
        rc, lineas, _ = self.correr('--solo', 'brownie,agua', '--aplicar')
        self.assertEqual(rc, 0)
        cambiados = [n for n, pid in self.ids.items() if self.images()[pid] not in (None, '') and 'Foto Real' not in n]
        self.assertEqual(sorted(cambiados), ['ZZ Agua Botella 600cc', 'ZZ Brownie', 'ZZ Brownie con Helado'])
        rc, lineas, _ = self.correr('--max', '2')
        self.assertTrue(any('elegibles (activos y sin foto): 2' in l for l in lineas), lineas)


class SinClaveTest(unittest.TestCase):
    def test_sin_clave_usa_openverse_y_filtra(self):
        # Sin claves ya no se detiene: la fuente por defecto es Openverse (dominio publico).
        self.assertTrue(issubclass(fg.FuenteOpenverse, fg.FuentePexels))
        self.assertTrue(fg.NO_FOTO.search('Strawberry milkshake png sticker'))
        self.assertTrue(fg.MARCAS.search('Lipton ice tea tin can'))
        self.assertIsNone(fg.MARCAS.search('Lemon iced tea'))


class WebpTest(unittest.TestCase):
    def test_recorte_central_900(self):
        from PIL import Image
        for w, h in [(1600, 1000), (1000, 1600), (1200, 1200), (400, 300)]:
            with Image.open(BytesIO(fg.a_webp_cuadrado(jpg(w, h, (10, 20, 30))))) as im:
                self.assertEqual((im.format, im.size), ('WEBP', (900, 900)))


if __name__ == '__main__':
    unittest.main()
