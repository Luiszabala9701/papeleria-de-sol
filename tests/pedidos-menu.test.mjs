import test from 'node:test';
import assert from 'node:assert/strict';
import { inicializarModuloComercial } from '../src/scripts/administracion/pedidos-cupones.js';

function nodo(etiqueta = 'div') {
  return {
    etiqueta, children: [], listeners: {}, dataset: {}, style: {}, atributos: {}, textContent: '',
    append(...hijos) { this.children.push(...hijos); },
    replaceChildren(...hijos) { this.children = hijos; },
    addEventListener(tipo, funcion) { (this.listeners[tipo] ||= []).push(funcion); },
    setAttribute(clave, valor) { this.atributos[clave] = valor; },
    focus() { this.enfocado = true; },
    querySelector(selector) { return this.children.find(hijo => hijo.etiqueta === selector); },
    getBoundingClientRect() {
      return this.etiqueta === 'summary'
        ? { right: 1010, top: 800, bottom: 836, width: 36, height: 36 }
        : { width: 280, height: this.children.length * 42 + 16 };
    },
  };
}
const recorrer = raiz => [raiz, ...raiz.children.flatMap(recorrer)];

test('la fila sólo expone Ver detalle y tres puntos; el menú avanza sin retroceder y respeta Escape', async () => {
  const anteriores = { document: globalThis.document, window: globalThis.window, FormData: globalThis.FormData };
  const selectores = Object.fromEntries([
    '[data-lista-pedidos]', '[data-filtros-pedidos]', '[data-estado-pedidos]',
    '[data-pedidos-pagina]', '[data-pedidos-anterior]', '[data-pedidos-siguiente]',
  ].map(selector => [selector, nodo()]));
  const documento = nodo();
  documento.createElement = nodo;
  documento.querySelector = selector => selectores[selector] || null;
  documento.querySelectorAll = selector => selector === '[data-menu-pedido][open]'
    ? recorrer(selectores['[data-lista-pedidos]']).filter(el => el.dataset.menuPedido && el.open) : [];
  globalThis.document = documento;
  globalThis.window = { innerWidth: 1024, innerHeight: 900, addEventListener() {} };
  globalThis.FormData = class { *[Symbol.iterator]() {} };
  const pedido = { id: 'orden', numero: 7, cliente_nombre: 'Prueba', cliente_correo: 'prueba@example.test',
    estado_preparacion: 'en_preparacion', estado_financiero: 'sin_cobro', estado_comercial: 'confirmado', creado_en: '2026-12-08' };
  const llamadas = [];
  try {
    const modulo = inicializarModuloComercial({ notificar() {}, invocar: async (accion, cuerpo) => {
      llamadas.push({ accion, cuerpo });
      if (accion === 'listar_pedidos') return { filas: [{ ...pedido }], total: 1 };
      if (accion === 'actualizar_estado_pedido') { pedido.estado_preparacion = cuerpo.valor; return {}; }
      throw new Error(`No se esperaba ${accion}`);
    } });
    await modulo.cargar('pedidos');
    const fila = selectores['[data-lista-pedidos]'].children[0];
    const grupo = fila.children.at(-1).children[0];
    assert.equal(grupo.children.length, 2);
    assert.equal(grupo.children[0].textContent, 'Ver detalle');
    const menu = grupo.children[1];
    assert.equal(menu.children[0].textContent, '⋮');
    const acciones = menu.children[1].children;
    assert.deepEqual(acciones.map(b => b.textContent), ['Imprimir', 'Marcar como empaquetado y listo', 'Gestionar pago', 'Archivar']);
    assert.ok(recorrer(fila).some(el => el.textContent === 'Por cobrar'));
    menu.open = true; menu.listeners.toggle[0]();
    assert.equal(menu.children[1].style.left, '730px');
    assert.ok(parseInt(menu.children[1].style.top) < 800, 'si no cabe abajo, el menú se abre arriba');
    documento.listeners.keydown[0]({ key: 'Escape' });
    assert.equal(menu.open, false);
    assert.equal(menu.children[0].enfocado, true);
    await acciones[1].listeners.click[0]();
    const filaLista = selectores['[data-lista-pedidos]'].children[0];
    const menuListo = filaLista.children.at(-1).children[0].children[1];
    assert.deepEqual(menuListo.children[1].children.map(b => b.textContent), ['Imprimir', 'Gestionar pago', 'Archivar']);
    assert.equal(llamadas.filter(x => x.accion === 'actualizar_estado_pedido').length, 1);
    assert.equal(llamadas.some(x => x.accion === 'aprobar_transferencia'), false);
    modulo.limpiar();
    assert.equal(selectores['[data-lista-pedidos]'].children.length, 0);
  } finally { Object.assign(globalThis, anteriores); }
});
