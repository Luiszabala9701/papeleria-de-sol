import { ESTADOS_PREPARACION } from './seguimiento-pedido.js';

export function normalizarBusquedaAdmin(valor) {
  return String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

export function coincideBusquedaAdmin(registro, termino, recurso = 'productos') {
  const consulta = normalizarBusquedaAdmin(termino);
  if (!consulta) return true;
  // Un número de diseño se busca en el nombre/SKU, nunca en UUID, fotos o fechas.
  if (recurso === 'productos' && /^#?\d+$/.test(consulta)) {
    const numero = consulta.replace(/^#?0*/, '') || '0';
    const patronNombre = new RegExp(`(?:^|[^0-9])0*${numero}(?![0-9])`);
    const patronSku = new RegExp(`(?:^|[-_])0*${numero}$`);
    return patronNombre.test(registro.nombre || '') || patronSku.test(registro.sku || '')
      || (registro.variantes || []).some(variante => patronSku.test(variante.sku || ''));
  }
  const valores = recurso === 'productos'
    ? [registro.nombre, registro.sku, registro.categoria?.nombre,
      ...(registro.variantes || []).flatMap(variante => [variante.nombre, variante.sku])]
    : [registro.nombre, registro.clave, registro.titulo, registro.slug];
  const texto = normalizarBusquedaAdmin(valores.filter(Boolean).join(' ')).replace(/[#_-]/g, ' ');
  return consulta.replace(/[#_-]/g, ' ').split(/\s+/).every(palabra => /^\d+$/.test(palabra)
    ? new RegExp(`(?:^|[^0-9])0*${palabra.replace(/^0+/, '') || '0'}(?![0-9])`).test(texto)
    : texto.includes(palabra));
}

export function siguientesEstadosPreparacion(pedido) {
  if (pedido.archivado_en || ['cancelado', 'finalizado'].includes(pedido.estado_comercial)) return [];
  const orden = Object.keys(ESTADOS_PREPARACION);
  const indice = orden.indexOf(pedido.estado_preparacion);
  return indice < 0 ? [] : orden.slice(indice + 1);
}

export function estadoVigenciaCupon(cupon, ahora = Date.now()) {
  if (cupon.vence_en && new Date(cupon.vence_en).getTime() <= ahora) return 'Vencido';
  if (!cupon.activo) return 'Inactivo';
  if (cupon.inicia_en && new Date(cupon.inicia_en).getTime() > ahora) return 'Programado';
  return 'Activo';
}

// Sólo memoria de esta sesión. Las escrituras, Actualizar y cerrar sesión la vacían.
export function crearCacheListados({ vigenciaMs = 10000, maximo = 20, reloj = Date.now } = {}) {
  const datos = new Map();
  const pendientes = new Map();
  let version = 0;
  return {
    limpiar() { version += 1; datos.clear(); pendientes.clear(); },
    async obtener(clave, cargar) {
      const existente = datos.get(clave);
      if (existente && existente.hasta > reloj()) return existente.valor;
      if (pendientes.has(clave)) return pendientes.get(clave);
      const actual = version;
      const promesa = Promise.resolve().then(cargar).then(valor => {
        if (version === actual) {
          datos.delete(clave);
          datos.set(clave, { valor, hasta: reloj() + vigenciaMs });
          while (datos.size > maximo) datos.delete(datos.keys().next().value);
        }
        return valor;
      }).finally(() => { if (pendientes.get(clave) === promesa) pendientes.delete(clave); });
      pendientes.set(clave, promesa);
      return promesa;
    },
  };
}
