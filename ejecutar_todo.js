/**
 * ejecutar_todo.js  –  Orquestador unificado: Garis + Scorpion
 *
 * Ejecuta ambos scrapers en paralelo y genera indice_combinado.json.
 * Los resultados se guardan junto al lanzador.
 */

const { spawn }                    = require('child_process');
const { join, resolve }            = require('path');
const { readFile, writeFile, mkdir, readdir } = require('fs/promises');
const { existsSync }               = require('fs');

// ─── Rutas absolutas de cada proyecto ─────────────────────────────────────
const SCORPION_DIR   = resolve(__dirname, 'Scorpion');
const HOMOLOGACION_DIR = resolve(__dirname, 'Homologacion');
const GARIS_DIR      = resolve(__dirname, 'Garis');

// Rutas de salida dentro del paquete
const SCORPION_OUT   = join(__dirname, "Promociones_Scorpion");
const GARIS_OUT      = join(__dirname, "Capturas_Garis");
const UNIFIED_OUT    = join(__dirname, "Promociones_Unificadas");

// Ejecutables
const NODE_GLOBAL    = process.execPath;
const PORTABLE_NODE  = join(SCORPION_DIR, 'runtime', 'node.exe');
const NODE_SCORPION  = existsSync(PORTABLE_NODE) ? PORTABLE_NODE : NODE_GLOBAL;

// ─── Helper: log con timestamp ─────────────────────────────────────────────
function log(msg) {
  const ts = new Date().toLocaleTimeString('es-MX');
  console.log(`[${ts}] ${msg}`);
}

// ─── Helper: ejecutar proceso externo ─────────────────────────────────────
function runProcess(exe, args, cwd, extraEnv = {}, idleMs = 0) {
  return new Promise((resolve) => {
    log(`Ejecutando: ${exe}`);
    log(`Argumentos: ${args.map(a => `"${a}"`).join(' ')}`);
    const child = spawn(exe, args, {
      cwd,
      env:   { ...process.env, ...extraEnv },
      stdio: idleMs ? ['inherit', 'pipe', 'pipe'] : 'inherit',
      shell: false,          // false evita que las rutas con espacios se partan
    });
    let timer;
    let timedOut = false;
    if (idleMs) {
      timer = setTimeout(() => {
        timedOut = true;
        log('Scorpion superó el límite sin actividad. Se continuará con las capturas guardadas.');
        if (process.platform === 'win32' && child.pid) {
          const stop = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
            stdio: 'ignore', windowsHide: true,
          });
          stop.on('error', () => child.kill());
          stop.on('exit', code => { if (code !== 0) child.kill(); });
          stop.unref();
        } else {
          child.kill('SIGKILL');
        }
      }, idleMs);
      for (const [stream, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
        stream.on('data', data => {
          if (!timedOut) timer.refresh();
          output.write(data);
        });
      }
    }
    child.on('close', (code) => {
      clearTimeout(timer);
      const result = timedOut ? 124 : (code ?? 1);
      log(`Código de salida: ${result}`);
      resolve(result);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      console.error(`[ERROR] No se pudo ejecutar el proceso: ${err.message}`);
      resolve(timedOut ? 124 : 1);
    });
  });
}

async function promptForGeminiKey() {
  if (process.env.GEMINI_API_KEY?.trim() || !process.stdin.isTTY) return;
  const { createInterface } = require('node:readline');
  const { Writable } = require('node:stream');
  const hidden = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const input = createInterface({ input: process.stdin, output: hidden, terminal: true, historySize: 0 });
  process.stdout.write('Pega tu clave de Gemini API y presiona Enter (no se muestra): ');
  const key = await new Promise(resolve => {
    input.once('line', resolve);
    input.once('close', () => resolve(''));
    input.once('SIGINT', () => input.close());
  });
  input.close();
  process.stdout.write('\n');
  if (!key.trim()) throw new Error('La clave de Gemini está vacía. Vuelve a abrir el lanzador para ingresarla.');
  process.env.GEMINI_API_KEY = key.trim();
}

// ─── Función principal ─────────────────────────────────────────────────────
async function main() {
  const [mode, ...homologationArgs] = process.argv.slice(2);
  const savedCaptures = mode === '--solo-homologar';
  await promptForGeminiKey();
  await mkdir(UNIFIED_OUT, { recursive: true });
  await mkdir(GARIS_OUT,   { recursive: true });
  await mkdir(SCORPION_OUT,{ recursive: true });

  const resumen = {
    fecha_ejecucion: new Date().toISOString(),
    garis:    { estado: 'no ejecutado', salida: GARIS_OUT },
    scorpion: { estado: 'no ejecutado', salida: SCORPION_OUT },
    indice_combinado: join(UNIFIED_OUT, 'indice_combinado.json'),
  };

  if (savedCaptures) {
    log('RECONSTRUYENDO EL ÍNDICE CON LAS CAPTURAS GUARDADAS');
    resumen.garis.estado = 'capturas_existentes';
    resumen.scorpion.estado = 'capturas_existentes';
  } else {
    const inactivity = Number(process.env.SCORPION_INACTIVIDAD_MS ?? 900000);
    if (!Number.isSafeInteger(inactivity) || inactivity < 1 || inactivity > 2147483647) {
      throw new Error('SCORPION_INACTIVIDAD_MS debe ser un entero positivo válido.');
    }
    log('INICIANDO GARIS Y SCORPION EN PARALELO');
    const [garisCode, scorpionCode] = await Promise.all([
      runProcess(NODE_GLOBAL, [join(GARIS_DIR, 'capturar.mjs'), '--salida', GARIS_OUT], GARIS_DIR),
      runProcess(NODE_SCORPION, [join(SCORPION_DIR, 'scraper.cjs')], SCORPION_DIR, {
        NODE_PATH: join(GARIS_DIR, 'node_modules'),
        PLAYWRIGHT_BROWSERS_PATH: join(SCORPION_DIR, 'runtime', 'browsers'),
        SCORPION_OUTPUT: SCORPION_OUT,
      }, inactivity),
    ]);
    resumen.garis.codigo_salida = garisCode;
    resumen.garis.estado =
      garisCode === 0 ? 'ok' :
      garisCode === 2 ? 'completado_con_advertencias' : 'error';
    resumen.scorpion.codigo_salida = scorpionCode;
    resumen.scorpion.estado =
      scorpionCode === 0 ? 'ok' :
      scorpionCode === 124 ? 'tiempo_de_inactividad_agotado' :
      scorpionCode === 2 ? 'completado_con_advertencias' : 'error';
  }

  let indexReady = false;
  // ── 3. ÍNDICE COMBINADO ───────────────────────────────────────────────────
  console.log('\n════════════════════════════════════════');
  log('  GENERANDO ÍNDICE COMBINADO');
  console.log('════════════════════════════════════════\n');

  try {
    // Leer índice de Garis
    let garisItems = [];
    try {
      const raw = await readFile(join(GARIS_OUT, 'indice.json'), 'utf8');
      const garisData = JSON.parse(raw);
      garisItems = (garisData.capturas || []).map(c => ({
        tienda:       'Garis',
        codigo:       c.codigo ?? c.identificador ?? null,
        articulo:     c.articulo ?? null,
        vista:        c.vista ?? null,
        vectores:     c.vectores ?? [],
        foto_cargada: c.foto_cargada ?? null,
        archivo:      c.archivo ? join(GARIS_OUT, c.archivo) : null,
        pagina:       c.pagina ?? null,
      }));
      log(`Garis: ${garisItems.length} ítems leídos del índice`);
    } catch (e) {
      log('Aviso: no se pudo leer el índice de Garis: ' + e.message);
    }

    try {
      const detalle = JSON.parse(await readFile(join(GARIS_OUT, 'indice_detalle.json'), 'utf8'));
      for (const ficha of detalle.fichas) {
        for (const file of ficha.archivos) {
          garisItems.push({
            tienda: 'Garis', codigo: ficha.codigo, articulo: ficha.articulo ?? ficha.titulo,
            vista: 'Detalle', vectores: [], archivo: join(GARIS_OUT, file),
            foto_cargada: ficha.foto_cargada ?? null, pagina: ficha.pagina ?? null,
          });
        }
      }
    } catch (e) {
      log('Aviso: no se pudo leer el índice de fichas de Garis: ' + e.message);
    }

    // Leer PNGs de Scorpion
    let scorpionItems = [];
    try {
      const files = await readdir(SCORPION_OUT, { withFileTypes: true });
      scorpionItems = files.filter(f => f.isFile() && /\.png$/i.test(f.name)).map(f => ({
        tienda: 'Scorpion', archivo: join(SCORPION_OUT, f.name), nombre: f.name,
      }));
      const bannerDir = join(SCORPION_OUT, 'Banners', 'Promocionales');
      const banners = await readdir(bannerDir, { withFileTypes: true }).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      for (const banner of banners) {
        if (banner.isFile() && /\.(png|jpe?g|webp)$/i.test(banner.name)) {
          scorpionItems.push({ tienda: 'Scorpion', vista: 'Volante', nombre: banner.name,
            archivo: join(bannerDir, banner.name) });
        }
      }
      log(`Scorpion: ${scorpionItems.length} imágenes encontradas`);
    } catch (e) {
      log('Aviso: no se pudo leer el directorio de Scorpion: ' + e.message);
    }

    const combinado = {
      fecha_generacion: new Date().toISOString(),
      resumen: {
        garis:    { total: garisItems.length,    estado: resumen.garis.estado },
        scorpion: { total: scorpionItems.length, estado: resumen.scorpion.estado },
      },
      items: [...garisItems, ...scorpionItems],
    };

    await writeFile(
      join(UNIFIED_OUT, 'indice_combinado.json'),
      JSON.stringify(combinado, null, 2),
      'utf8'
    );
    indexReady = true;
    log('Índice combinado guardado en: ' + join(UNIFIED_OUT, 'indice_combinado.json'));
  } catch (e) {
    log('Error generando índice combinado: ' + e.message);
  }

  const modelConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  let homologationCode = null;
  if (indexReady && modelConfigured) {
    log('INICIANDO EXTRACCIÓN Y HOMOLOGACIÓN');
    homologationCode = await runProcess(NODE_GLOBAL, [join(HOMOLOGACION_DIR, 'homologar.cjs'), ...homologationArgs], HOMOLOGACION_DIR);
  } else if (!modelConfigured) {
    log('Homologación pendiente: configura GEMINI_API_KEY para generar el Excel.');
  }
  resumen.homologacion = {
    estado: homologationCode === 0 ? 'ok' : homologationCode === 2 ? 'completado_con_advertencias'
      : homologationCode !== null ? 'error' : modelConfigured ? 'sin_indice' : 'sin_clave_api',
    codigo_salida: homologationCode,
  };

  // ── 4. RESUMEN FINAL ──────────────────────────────────────────────────────
  console.log('\n════════════════════════════════════════');
  log('  RESUMEN FINAL');
  console.log('════════════════════════════════════════');
  log(`Garis    → ${resumen.garis.estado.toUpperCase().padEnd(35)} (${GARIS_OUT})`);
  log(`Scorpion → ${resumen.scorpion.estado.toUpperCase().padEnd(35)} (${SCORPION_OUT})`);
  log(`Unificado → ${UNIFIED_OUT}`);

  await writeFile(
    join(UNIFIED_OUT, 'resumen_ejecucion.json'),
    JSON.stringify(resumen, null, 2),
    'utf8'
  );

  // Abrir carpeta unificada en el Explorador
  const { spawn: sp } = require('child_process');
  if (process.platform === 'win32') {
    const explorer = sp('explorer.exe', [UNIFIED_OUT], { detached: true, stdio: 'ignore' });
    explorer.on('error', error => log('Explorador: ' + error.message));
    explorer.unref();
  }

  if (savedCaptures) {
    process.exitCode = homologationCode ?? 1;
  } else {
    const scrapersOk = resumen.garis.codigo_salida === 0 && resumen.scorpion.codigo_salida === 0;
    process.exitCode = scrapersOk && indexReady && homologationCode === 0 ? 0 : 1;
  }
}

main().catch(err => {
  console.error('[ERROR CRÍTICO]', err.message);
  process.exitCode = 1;
});
