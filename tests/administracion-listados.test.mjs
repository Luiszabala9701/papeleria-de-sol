import test from 'node:test';
import assert from 'node:assert/strict';
import { coincideBusquedaAdmin, siguientesEstadosPreparacion, estadoVigenciaCupon, crearCacheListados } from '../src/servicios/administracion-listados.js';
import { mensajeErrorInicioSesion } from '../src/servicios/errores-administracion.js';
import { gestionarAccionComercial, imagenArticuloAdministracion } from '../supabase/functions/administracion/operaciones-pedidos.ts';

test('buscar 50 usa el diseño/SKU y nunca UUID, precio, descripción, imagen ni fecha', () => {
  assert.equal(coincideBusquedaAdmin({ nombre: 'Sticker #50', sku: 'ST-0050' }, '50'), true);
  assert.equal(coincideBusquedaAdmin({ nombre: 'Sticker #500', sku: 'ST-0500' }, '50'), false);
  assert.equal(coincideBusquedaAdmin({ nombre: 'Sticker #104', sku: 'ST-0104', id: 'uuid-50', precio: 50, descripcion: '50 cm', imagenes: [{ url_publica: '/50.webp' }] }, '50'), false);
  assert.equal(coincideBusquedaAdmin({ nombre: 'Sticker #500', sku: 'ST-0500' }, 'sticker #50'), false);
  assert.equal(coincideBusquedaAdmin({ nombre: 'Llavero acrílico', sku: 'PF-0001' }, 'acrilico'), true);
  assert.equal(coincideBusquedaAdmin({ nombre: 'Llavero', sku: 'PF-0001' }, 'pf-0001'), true);
});

test('el menú ofrece sólo los estados posteriores y ninguno en pedidos listos, archivados o cancelados', () => {
  assert.deepEqual(siguientesEstadosPreparacion({ estado_preparacion: 'en_preparacion' }), ['listo']);
  assert.deepEqual(siguientesEstadosPreparacion({ estado_preparacion: 'listo' }), []);
  assert.deepEqual(siguientesEstadosPreparacion({ estado_preparacion: 'no_iniciada', archivado_en: '2026-12-08' }), []);
  assert.deepEqual(siguientesEstadosPreparacion({ estado_preparacion: 'no_iniciada', estado_comercial: 'cancelado' }), []);
  assert.ok(siguientesEstadosPreparacion({ estado_preparacion: 'en_diseno' }).includes('en_preparacion'));
});

test('la vigencia de un cupón distingue vencido, programado, inactivo y activo, incluido el instante límite', () => {
  const ahora = Date.parse('2026-12-08T15:00:00Z');
  assert.equal(estadoVigenciaCupon({ activo: true, vence_en: '2026-10-08' }, ahora), 'Vencido');
  assert.equal(estadoVigenciaCupon({ activo: true, vence_en: '2026-12-08T15:00:00Z' }, ahora), 'Vencido');
  assert.equal(estadoVigenciaCupon({ activo: true, inicia_en: '2026-12-09' }, ahora), 'Programado');
  assert.equal(estadoVigenciaCupon({ activo: false }, ahora), 'Inactivo');
  assert.equal(estadoVigenciaCupon({ activo: true }, ahora), 'Activo');
});

test('credenciales inválidas usan un mensaje genérico en español sin ocultar los errores de conexión', () => {
  assert.equal(mensajeErrorInicioSesion({ code: 'invalid_credentials', message: 'Invalid login credentials' }), 'Correo electrónico o contraseña incorrectos.');
  assert.equal(mensajeErrorInicioSesion({ message: 'No pudimos conectar con administración.' }), 'No pudimos conectar con administración.');
});

test('la caché deduplica solicitudes, caduca, se limpia y no conserva errores ni respuestas de una sesión anterior', async () => {
  let ahora = 0;
  const cache = crearCacheListados({ vigenciaMs: 10, reloj: () => ahora });
  let llamadas = 0;
  const cargar = async () => ++llamadas;
  assert.deepEqual(await Promise.all([cache.obtener('a', cargar), cache.obtener('a', cargar)]), [1, 1]);
  assert.equal(await cache.obtener('a', cargar), 1);
  ahora = 11;
  assert.equal(await cache.obtener('a', cargar), 2);
  let resolver;
  const pendiente = cache.obtener('b', () => new Promise(resolve => { resolver = resolve; }));
  await Promise.resolve();
  cache.limpiar(); resolver('sesión anterior'); await pendiente;
  assert.equal(await cache.obtener('b', () => 'sesión nueva'), 'sesión nueva');
  await assert.rejects(cache.obtener('error', async () => { throw new Error('red'); }), /red/);
  assert.equal(await cache.obtener('error', () => 'recuperado'), 'recuperado');
});

function clienteDePrueba(valores = {}) {
  const llamadas = [];
  return { llamadas, from(tabla) {
    const consulta = {};
    for (const metodo of ['select', 'eq', 'not', 'is', 'order', 'range', 'ilike', 'gte', 'lte', 'gt', 'or', 'in', 'limit']) {
      consulta[metodo] = (...args) => { llamadas.push({ tabla, metodo, args }); return consulta; };
    }
    const resultado = () => ({ data: valores[tabla] ?? [], count: (valores[tabla] || []).length, error: null });
    consulta.single = consulta.maybeSingle = async () => resultado();
    consulta.then = (resolve, reject) => Promise.resolve(resultado()).then(resolve, reject);
    return consulta;
  } };
}

const contexto = (accion, cuerpo, cliente) => ({ accion, cuerpo, cliente, usuarioId: 'admin', urlSitio: '' });
const id = '00000000-0000-4000-8000-000000000001';

test('listar pedidos sólo carga columnas de la tabla y busca #7 sin perder precisión numérica', async () => {
  const cliente = clienteDePrueba();
  await gestionarAccionComercial(contexto('listar_pedidos', { busqueda: '#7' }, cliente));
  const seleccion = cliente.llamadas.find(x => x.metodo === 'select').args[0];
  assert.doesNotMatch(seleccion, /notas_internas|observaciones_cliente|direccion_entrega/);
  assert.ok(cliente.llamadas.some(x => x.metodo === 'eq' && x.args[0] === 'numero' && x.args[1] === '7'));
});

test('las fotos antiguas usan primero la variante, luego la foto general, nunca otra variante o producto', async () => {
  const imagenes = [
    { producto_id: 'p', variante_id: 'otra', url_publica: '/otra.webp', es_principal: true },
    { producto_id: 'otro-producto', variante_id: 'v', url_publica: '/ajeno.webp' },
    { producto_id: 'p', variante_id: null, url_publica: '/general.webp' },
    { producto_id: 'p', variante_id: 'v', url_publica: '/variante.webp' },
  ];
  assert.equal(imagenArticuloAdministracion({ producto_id: 'p', variante_id: 'v' }, imagenes), '/variante.webp');
  assert.equal(imagenArticuloAdministracion({ producto_id: 'p', variante_id: 'sin-foto' }, imagenes), '/general.webp');
  assert.equal(imagenArticuloAdministracion({ producto_id: 'sin-foto' }, imagenes), null);
  const cliente = clienteDePrueba({ pedidos: { id }, pedido_items: [{ producto_id: 'p', variante_id: 'v', subtotal_centavos: 12300 }], imagenes });
  const respuesta = await gestionarAccionComercial(contexto('obtener_pedido', { id }, cliente));
  assert.equal(respuesta.datos.items[0].imagen_url_snapshot, '/variante.webp');
  assert.equal(respuesta.datos.items[0].subtotal_centavos, 12300);
  assert.ok(!cliente.llamadas.some(x => ['update', 'insert'].includes(x.metodo)));
});

test('imprimir no consulta historial, pagos, reembolsos, reservas ni fotografías', async () => {
  const cliente = clienteDePrueba({ pedidos: { id }, pedido_items: [{ producto_id: 'p' }] });
  await gestionarAccionComercial(contexto('obtener_pedido', { id, solo_impresion: true }, cliente));
  assert.deepEqual([...new Set(cliente.llamadas.map(x => x.tabla))], ['pedidos', 'pedido_items', 'pedido_cupones']);
});

test('los filtros de cupones tienen en cuenta la fecha y no sólo el booleano activo', async () => {
  for (const estado of ['activos', 'vencidos', 'programados', 'inactivos']) {
    const cliente = clienteDePrueba();
    await gestionarAccionComercial(contexto('listar_cupones', { estado }, cliente));
    if (estado === 'activos') assert.ok(cliente.llamadas.some(x => x.metodo === 'or' && x.args[0].includes('vence_en.gt.')));
    if (estado === 'vencidos') assert.ok(cliente.llamadas.some(x => x.metodo === 'lte' && x.args[0] === 'vence_en'));
    if (estado === 'programados') assert.ok(cliente.llamadas.some(x => x.metodo === 'gt' && x.args[0] === 'inicia_en'));
    if (estado === 'inactivos') assert.ok(cliente.llamadas.some(x => x.metodo === 'eq' && x.args[0] === 'activo' && x.args[1] === false));
  }
});
