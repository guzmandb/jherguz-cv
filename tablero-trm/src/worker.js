// ETL diario de la TRM: extrae de Datos Abiertos Colombia, valida y carga en D1.
// También expone GET /trm para que la página dibuje la serie.

const FUENTE = "https://www.datos.gov.co/resource/32sa-8pi3.json";
const ORIGEN_PERMITIDO = "https://jherguz.cv";
const DIAS_A_TRAER = 120; // margen para fines de semana y festivos

// --- E: extraer -----------------------------------------------------------
async function extraer() {
  const url = `${FUENTE}?$order=vigenciadesde DESC&$limit=${DIAS_A_TRAER}`;
  const resp = await fetch(url, { headers: { Accept: "application/json" } });
  if (!resp.ok) throw new Error(`La fuente respondió ${resp.status}`);
  return resp.json();
}

// --- T: transformar y revisar calidad -------------------------------------
// Cada registro trae valor (texto), vigenciadesde y vigenciahasta.
// Un registro que cubre varios días (fin de semana) se abre en un día por fila.
function transformar(registros) {
  const filas = new Map();
  let rechazadas = 0;

  for (const r of registros) {
    const valor = Number(r.valor);
    const desde = (r.vigenciadesde || "").slice(0, 10);
    const hasta = (r.vigenciahasta || desde).slice(0, 10);

    // Reglas de calidad: número válido, en un rango creíble y con fecha.
    const fechaOk = /^\d{4}-\d{2}-\d{2}$/.test(desde) && /^\d{4}-\d{2}-\d{2}$/.test(hasta);
    if (!fechaOk || !Number.isFinite(valor) || valor < 1000 || valor > 10000) {
      rechazadas++;
      continue;
    }

    for (let d = new Date(desde + "T00:00:00Z"); d <= new Date(hasta + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
      filas.set(d.toISOString().slice(0, 10), valor); // Map = sin repetidas
    }
  }
  return { filas: [...filas].map(([fecha, valor]) => ({ fecha, valor })), rechazadas };
}

// --- L: cargar ------------------------------------------------------------
async function cargar(env, filas) {
  const ahora = new Date().toISOString();
  const sentencia = env.DB.prepare(
    "INSERT INTO trm (fecha, valor, cargado_en) VALUES (?1, ?2, ?3) " +
    "ON CONFLICT(fecha) DO UPDATE SET valor = excluded.valor, cargado_en = excluded.cargado_en"
  );
  // batch = una sola ida a la base de datos para todas las filas
  if (filas.length) await env.DB.batch(filas.map((f) => sentencia.bind(f.fecha, f.valor, ahora)));
}

async function correrEtl(env) {
  const corridaEn = new Date().toISOString();
  let recibidas = 0, guardadas = 0, rechazadas = 0, estado = "ok";
  try {
    const crudos = await extraer();
    recibidas = crudos.length;
    const t = transformar(crudos);
    rechazadas = t.rechazadas;
    await cargar(env, t.filas);
    guardadas = t.filas.length;
  } catch (e) {
    estado = String(e.message || e).slice(0, 200);
  }
  await env.DB.prepare(
    "INSERT INTO ingestas (corrida_en, recibidas, guardadas, rechazadas, estado) VALUES (?1, ?2, ?3, ?4, ?5)"
  ).bind(corridaEn, recibidas, guardadas, rechazadas, estado).run();
}

// --- API para la página ---------------------------------------------------
function json(datos, status = 200) {
  return new Response(JSON.stringify(datos), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": ORIGEN_PERMITIDO,
      "Cache-Control": "public, max-age=3600", // la TRM cambia una vez al día
    },
  });
}

export default {
  // Lo dispara el Cron Trigger todos los días.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(correrEtl(env));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET") return json({ error: "Solo GET" }, 405);

    if (url.pathname === "/trm") {
      const dias = Math.min(Math.max(Number(url.searchParams.get("dias")) || 90, 7), 365);
      const serie = await env.DB.prepare(
        "SELECT fecha, valor FROM trm ORDER BY fecha DESC LIMIT ?1"
      ).bind(dias).all();
      const ultima = await env.DB.prepare(
        "SELECT corrida_en, guardadas, rechazadas, estado FROM ingestas ORDER BY id DESC LIMIT 1"
      ).first();
      return json({ serie: serie.results.reverse(), ultima_corrida: ultima });
    }
    return json({ error: "No existe" }, 404);
  },
};
