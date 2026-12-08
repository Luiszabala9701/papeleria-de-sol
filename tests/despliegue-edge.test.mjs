import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  PROYECTO_PRUEBAS, REPOSITORIO, FUNCIONES, VERSION_CLI,
  comprobarContexto, configuracionSegura, argumentosDespliegue, desplegarPruebas,
} from '../scripts/desplegar-edge-pruebas.mjs';

const tokenFicticio = 'sbp_fc_token_sintetico_de_pruebas_no_es_una_credencial';
const contexto = {
  GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: REPOSITORIO, GITHUB_REF: 'refs/heads/pruebas',
  GITHUB_EVENT_NAME: 'push', SUPABASE_ACCESS_TOKEN: tokenFicticio,
};
const remotas = [{ slug: 'administracion', verify_jwt: true }, { slug: 'pedidos', verify_jwt: false }];

test('el despliegue sólo acepta GitHub Actions del repositorio y rama de pruebas', () => {
  assert.doesNotThrow(() => comprobarContexto(contexto));
  for (const cambio of [
    { GITHUB_REF: 'refs/heads/main' }, { GITHUB_REPOSITORY: 'otro/proyecto' },
    { GITHUB_EVENT_NAME: 'pull_request_target' }, { GITHUB_ACTIONS: 'false' },
    { SUPABASE_PROJECT_REF: 'proyecto-de-produccion' },
  ]) assert.throws(() => comprobarContexto({ ...contexto, ...cambio }), /bloqueado/);
});

test('se exige un secreto y se rechazan tokens Legacy y claves de la aplicación', () => {
  assert.throws(() => comprobarContexto({ ...contexto, SUPABASE_ACCESS_TOKEN: '' }), /SUPABASE_ACCESS_TOKEN_PRUEBAS/);
  for (const token of ['sbp_token_legacy_sintetico_de_prueba', 'eyJ_clave_de_la_aplicacion', tokenFicticio + '\n']) {
    assert.throws(() => comprobarContexto({ ...contexto, SUPABASE_ACCESS_TOKEN: token }), /token acotado/);
  }
});

test('la configuración preserva ambos valores de verify_jwt y cancela si falta información', () => {
  const configuracion = configuracionSegura(remotas);
  assert.deepEqual(configuracion.jwt, { administracion: true, pedidos: false });
  assert.match(configuracion.contenido, /\[functions.administracion\]\nverify_jwt = true/);
  assert.match(configuracion.contenido, /\[functions.pedidos\]\nverify_jwt = false/);
  assert.throws(() => configuracionSegura([{ slug: 'administracion' }, remotas[1]]), /sin cambiar su seguridad/);
  assert.throws(() => configuracionSegura([remotas[0]]), /sin cambiar su seguridad/);
  assert.throws(() => configuracionSegura([{ ...remotas[0], import_map: true }, remotas[1]]), /import map/);
});

test('el comando sólo publica cada función autorizada al destino fijo, nunca SQL, secretos o borrados', () => {
  for (const nombre of FUNCIONES) assert.deepEqual(argumentosDespliegue(nombre), [
    'functions', 'deploy', nombre, `--remote=${PROYECTO_PRUEBAS}`, '--use-api', '--yes',
  ]);
  assert.throws(() => argumentosDespliegue('otra-funcion'), /no autorizada/);
});

async function escenario(opciones = {}) {
  const temporal = await mkdtemp(path.join(os.tmpdir(), 'papeleria-ci-test-'));
  const comandos = [];
  const solicitudes = [];
  let consultaMetadata = 0;
  const ejecutar = async (archivo, args, configuracion = {}) => {
    assert.equal(archivo, 'supabase');
    comandos.push({ args, cwd: configuracion.cwd });
    if (args[0] === '--version') return { stdout: VERSION_CLI + '\n' };
    assert.equal(configuracion.env.SUPABASE_ACCESS_TOKEN, tokenFicticio);
    const directorio = configuracion.cwd;
    const contenido = await readFile(path.join(directorio, 'supabase/config.toml'), 'utf8');
    assert.ok(!contenido.includes(tokenFicticio));
    assert.deepEqual((await readdir(path.join(directorio, 'supabase'))).sort(), ['config.toml', 'functions']);
    const codigo = await readFile(path.join(directorio, 'supabase/functions/administracion/operaciones-pedidos.ts'), 'utf8');
    assert.match(codigo, /export async function gestionarAccionComercial/);
    if (opciones.fallarCli) throw new Error('Salida privada que contiene ' + tokenFicticio);
    return { stdout: '' };
  };
  const fetchImpl = async (url, init) => {
    solicitudes.push({ url, method: init.method || 'GET' });
    assert.equal(init.redirect, 'error');
    if (url.startsWith('https://api.supabase.com/')) {
      assert.equal(url, `https://api.supabase.com/v1/projects/${PROYECTO_PRUEBAS}/functions`);
      assert.equal(init.headers.Authorization, `Bearer ${tokenFicticio}`);
      consultaMetadata += 1;
      return Response.json(opciones.cambiarJwt && consultaMetadata === 2
        ? [{ ...remotas[0], verify_jwt: false }, remotas[1]] : remotas);
    }
    assert.ok(url.startsWith(`https://${PROYECTO_PRUEBAS}.supabase.co/functions/v1/`));
    assert.equal(init.headers.Authorization, undefined, 'el token de gestión nunca se envía a las funciones');
    assert.equal(init.method, 'OPTIONS', 'la comprobación no crea pedidos ni envía correos');
    return opciones.fallarArranque ? Response.json({ code: 'BOOT_ERROR' }, { status: 503 })
      : new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': 'https://papeleria-de-sol-pruebas.netlify.app' } });
  };
  try {
    let resultado; let error;
    try { resultado = await desplegarPruebas({ entorno: { ...contexto, RUNNER_TEMP: temporal }, ejecutar, fetchImpl, esperar: async () => {} }); }
    catch (fallo) { error = fallo; }
    assert.deepEqual(await readdir(temporal), [], 'se elimina sólo la copia temporal creada por el despliegue');
    return { resultado, error, comandos, solicitudes };
  } finally {
    assert.equal(path.dirname(temporal), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temporal).startsWith('papeleria-ci-test-'));
    await rm(temporal, { recursive: true, force: true });
  }
}

test('el recorrido publica las dos funciones, preserva JWT y verifica arranque sin ejecutar SQL', async () => {
  const { resultado, error, comandos, solicitudes } = await escenario();
  assert.equal(error, undefined);
  assert.deepEqual(resultado, { proyecto: PROYECTO_PRUEBAS, funciones: ['administracion', 'pedidos'] });
  assert.equal(comandos.filter(c => c.args[0] === 'functions').length, 2);
  assert.deepEqual(solicitudes.map(s => s.method), ['GET', 'GET', 'OPTIONS', 'OPTIONS']);
});

test('un error del CLI no filtra el token ni sigue con la segunda función', async () => {
  const { error, comandos } = await escenario({ fallarCli: true });
  assert.match(error.message, /No pudo publicarse administracion/);
  assert.ok(!error.message.includes(tokenFicticio));
  assert.equal(comandos.filter(c => c.args[0] === 'functions').length, 1);
});

test('se detectan cambios inesperados de JWT y errores de arranque tras publicar', async () => {
  assert.match((await escenario({ cambiarJwt: true })).error.message, /JWT.*cambió inesperadamente/);
  const arranque = await escenario({ fallarArranque: true });
  assert.match(arranque.error.message, /no superó.*arranque/);
  assert.equal(arranque.solicitudes.filter(s => s.method === 'OPTIONS').length, 3);
});

test('una rama no autorizada se rechaza antes de ejecutar comandos o usar el token', async () => {
  let llamadas = 0;
  await assert.rejects(desplegarPruebas({
    entorno: { ...contexto, GITHUB_REF: 'refs/heads/main' },
    ejecutar: async () => { llamadas += 1; }, fetchImpl: async () => { llamadas += 1; },
  }), /bloqueado/);
  assert.equal(llamadas, 0);
});

test('el workflow está restringido a pruebas, valida antes de desplegar y usa herramientas fijadas', async () => {
  const workflow = await readFile(new URL('../.github/workflows/edge-functions-pruebas.yml', import.meta.url), 'utf8');
  assert.match(workflow, /branches: \[pruebas\]/);
  assert.match(workflow, /needs: validar/);
  assert.match(workflow, /contents: read/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.doesNotMatch(workflow, /pull_request|schedule:|--no-verify-jwt|--prune|db push|secrets set|windows-|macos-/);
  const usos = [...workflow.matchAll(/uses: ([^\s]+)/g)].map(m => m[1]);
  assert.equal(usos.length, 4);
  usos.forEach(uso => assert.match(uso, /^actions\/(?:checkout|setup-node)@[a-f0-9]{40}$/));
  assert.equal((workflow.match(/secrets\.SUPABASE_ACCESS_TOKEN_PRUEBAS/g) || []).length, 1);
  assert.ok(workflow.indexOf('secrets.SUPABASE_ACCESS_TOKEN_PRUEBAS') > workflow.indexOf('\n  desplegar:'));
  assert.match(workflow, /sha256sum --check --status/);
  assert.doesNotMatch(workflow.slice(0, workflow.indexOf('\n  desplegar:')), /SUPABASE_ACCESS_TOKEN/);
});
