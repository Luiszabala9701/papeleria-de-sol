import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readdir, copyFile, writeFile, rm, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROYECTO_PRUEBAS = 'sutyznqxbmawwrxbnddr';
export const REPOSITORIO = 'Luiszabala9701/papeleria-de-sol';
export const FUNCIONES = Object.freeze(['administracion', 'pedidos']);
export const VERSION_CLI = '3.5.0';
const API_FUNCIONES = `https://api.supabase.com/v1/projects/${PROYECTO_PRUEBAS}/functions`;
const ORIGEN_PRUEBAS = 'https://papeleria-de-sol-pruebas.netlify.app';
const ejecutarArchivo = promisify(execFile);

export function comprobarContexto(entorno) {
  if (entorno.GITHUB_ACTIONS !== 'true' || entorno.GITHUB_REPOSITORY !== REPOSITORIO
    || entorno.GITHUB_REF !== 'refs/heads/pruebas'
    || !['push', 'workflow_dispatch'].includes(entorno.GITHUB_EVENT_NAME)) {
    throw new Error('Despliegue bloqueado: sólo GitHub Actions, este repositorio y la rama pruebas están autorizados.');
  }
  if (entorno.SUPABASE_PROJECT_REF && entorno.SUPABASE_PROJECT_REF !== PROYECTO_PRUEBAS) {
    throw new Error('Despliegue bloqueado: el destino no coincide con Supabase de pruebas.');
  }
  if (!entorno.SUPABASE_ACCESS_TOKEN) {
    throw new Error('Falta configurar SUPABASE_ACCESS_TOKEN_PRUEBAS en los secretos de GitHub Actions. No pegues el token en el código ni en el chat.');
  }
  if (!entorno.SUPABASE_ACCESS_TOKEN.startsWith('sbp_fc') || entorno.SUPABASE_ACCESS_TOKEN.length < 24
    || /\s/.test(entorno.SUPABASE_ACCESS_TOKEN)) {
    throw new Error('Usá un token acotado de Supabase, limitado a este proyecto y a Edge Functions. No se admiten tokens Legacy ni claves de la aplicación.');
  }
}

export function configuracionSegura(funcionesRemotas) {
  if (!Array.isArray(funcionesRemotas)) throw new Error('No se pudo verificar la configuración remota.');
  const jwt = {};
  const bloques = ['project_id = "papeleria-de-sol-pruebas"'];
  for (const nombre of FUNCIONES) {
    const coincidencias = funcionesRemotas.filter(f => (f.slug || f.name) === nombre);
    const remota = coincidencias[0];
    if (coincidencias.length !== 1 || typeof remota.verify_jwt !== 'boolean') {
      throw new Error(`No se pudo confirmar verify_jwt de ${nombre}. Se cancela sin cambiar su seguridad.`);
    }
    if (remota.import_map === true || remota.import_map_path) {
      throw new Error(`La función ${nombre} tiene un import map remoto que requiere revisión antes de automatizarla.`);
    }
    jwt[nombre] = remota.verify_jwt;
    bloques.push(`[functions.${nombre}]\nverify_jwt = ${remota.verify_jwt}\nentrypoint = "./functions/${nombre}/index.ts"`);
  }
  return { contenido: bloques.join('\n\n') + '\n', jwt };
}

export function argumentosDespliegue(nombre) {
  if (!FUNCIONES.includes(nombre)) throw new Error('Función no autorizada para este despliegue.');
  return ['functions', 'deploy', nombre, `--remote=${PROYECTO_PRUEBAS}`, '--use-api', '--yes'];
}

async function leerFunciones(token, fetchImpl) {
  let respuesta;
  try {
    respuesta = await fetchImpl(API_FUNCIONES, {
      headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(20000),
    });
  } catch { throw new Error('No se pudo contactar con la API de Supabase de pruebas.'); }
  if (!respuesta.ok) throw new Error(`Supabase rechazó la consulta de funciones (HTTP ${respuesta.status}). Revisá vigencia, proyecto y permiso Edge Functions del token.`);
  try { return await respuesta.json(); }
  catch { throw new Error('Supabase devolvió metadatos inválidos. No se publica nada sin verificar la seguridad.'); }
}

async function copiarCodigo(origen, destino) {
  await mkdir(destino, { recursive: true });
  const entradas = await readdir(origen, { withFileTypes: true });
  for (const entrada of entradas) {
    if (entrada.isSymbolicLink()) throw new Error('No se permiten enlaces simbólicos en las funciones a desplegar.');
    if (entrada.name.startsWith('.env') || /(?:secret|credential)/i.test(entrada.name)) {
      throw new Error('Se detectó un archivo potencialmente privado dentro de las funciones. Revisalo antes de publicar.');
    }
    if (entrada.isDirectory()) await copiarCodigo(path.join(origen, entrada.name), path.join(destino, entrada.name));
    else if (/\.(?:ts|js|json|jsonc|lock)$/.test(entrada.name)) await copyFile(path.join(origen, entrada.name), path.join(destino, entrada.name));
  }
}

async function comprobarArranque(nombre, fetchImpl, esperar) {
  for (let intento = 0; intento < 3; intento += 1) {
    try {
      const respuesta = await fetchImpl(`https://${PROYECTO_PRUEBAS}.supabase.co/functions/v1/${nombre}`, {
        method: 'OPTIONS', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { Origin: ORIGEN_PRUEBAS, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,apikey,content-type,x-client-info' },
      });
      if (respuesta.status === 204 && respuesta.headers.get('access-control-allow-origin') === ORIGEN_PRUEBAS) return;
    } catch { /* Arranque en frío o fallo transitorio: reintento acotado, sin datos ni pagos. */ }
    if (intento < 2) await esperar(2000 * (intento + 1));
  }
  throw new Error(`${nombre} no superó la comprobación de arranque/CORS. Revisá sus Logs en el proyecto de pruebas; no se enviaron pedidos ni correos.`);
}

export async function desplegarPruebas({
  entorno = process.env, raiz = process.cwd(), fetchImpl = fetch,
  ejecutar = ejecutarArchivo, esperar = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  comprobarContexto(entorno);
  const { stdout } = await ejecutar('supabase', ['--version'], { timeout: 15000 });
  const version = stdout.trim().replace(/^supabase(?: cli)?\s+/i, '').replace(/^v/, '');
  if (version !== VERSION_CLI) throw new Error(`La versión de Supabase CLI debe ser ${VERSION_CLI}.`);
  const fuentes = path.join(raiz, 'supabase', 'functions');
  const carpetas = await readdir(fuentes, { withFileTypes: true });
  if (carpetas.some(c => c.isSymbolicLink() || c.isDirectory() && !FUNCIONES.includes(c.name))) {
    throw new Error('Hay funciones o directorios nuevos. Revisá explícitamente su incorporación al despliegue de pruebas.');
  }
  const configuracion = configuracionSegura(await leerFunciones(entorno.SUPABASE_ACCESS_TOKEN, fetchImpl));
  if (!entorno.RUNNER_TEMP || !path.isAbsolute(entorno.RUNNER_TEMP)) throw new Error('Falta un directorio temporal seguro del ejecutor.');
  const temporal = await mkdtemp(path.join(entorno.RUNNER_TEMP, 'papeleria-edge-pruebas-'));
  try {
    for (const nombre of FUNCIONES) await copiarCodigo(path.join(fuentes, nombre), path.join(temporal, 'supabase', 'functions', nombre));
    await writeFile(path.join(temporal, 'supabase', 'config.toml'), configuracion.contenido);
    for (const nombre of FUNCIONES) {
      try {
        await ejecutar('supabase', argumentosDespliegue(nombre), {
          cwd: temporal, env: entorno, timeout: 180000, maxBuffer: 2 * 1024 * 1024,
        });
      } catch { throw new Error(`No pudo publicarse ${nombre}. Revisá el token y los Logs de Supabase de pruebas. No se muestra la salida privada del comando.`); }
    }
    const posteriores = configuracionSegura(await leerFunciones(entorno.SUPABASE_ACCESS_TOKEN, fetchImpl));
    for (const nombre of FUNCIONES) {
      if (posteriores.jwt[nombre] !== configuracion.jwt[nombre]) throw new Error(`La configuración JWT de ${nombre} cambió inesperadamente. Revisá el proyecto de pruebas antes de continuar.`);
      await comprobarArranque(nombre, fetchImpl, esperar);
    }
    return { proyecto: PROYECTO_PRUEBAS, funciones: [...FUNCIONES] };
  } finally {
    // Sólo el directorio único creado por este proceso, nunca el checkout ni RUNNER_TEMP completo.
    if (path.dirname(temporal) === path.resolve(entorno.RUNNER_TEMP) && path.basename(temporal).startsWith('papeleria-edge-pruebas-')) {
      await rm(temporal, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const resultado = await desplegarPruebas();
    console.log(`Publicadas y verificadas: ${resultado.funciones.join(', ')}. Destino: Supabase de pruebas.`);
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,
      '## Edge Functions de pruebas\n\nPublicadas y verificadas administracion y pedidos. Sin SQL, cambios de secretos ni despliegue en producción.\n');
  } catch (error) {
    console.error(error.message);
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,
      '## Despliegue de pruebas pendiente\n\n' + error.message + '\n\nGuía: docs/ajustes-checkout-20261109.md, sección Despliegue automático.\n');
    process.exitCode = 1;
  }
}
