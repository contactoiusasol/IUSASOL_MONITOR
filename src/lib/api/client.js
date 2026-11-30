import axios from 'axios';

/**
 * Cliente central de la API IUSASOL.
 *
 * - En producción las peticiones van a /api/proxy.php (PHP en el servidor),
 *   donde vive el token: el JavaScript NUNCA lleva el token.
 * - En desarrollo, vite las reenvía a la API real con el token de
 *   VITE_IUSASOL_TOKEN (solo en .env.local, no se sube a git).
 *
 * Todas las respuestas validan el envelope { response: { code, message } }
 * que devuelve la API; los errores se lanzan como ApiError con mensaje
 * amigable en español.
 */

export class ApiError extends Error {
  constructor(message, { status = 0, code = null, trace = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.trace = trace;
  }
}

const client = axios.create({
  baseURL: '/api/',
  timeout: 30000,
});

client.interceptors.response.use(
  (response) => {
    const env = response.data && response.data.response;
    if (env && typeof env === 'object' && env.code !== undefined && Number(env.code) !== 200) {
      throw new ApiError(env.message || `Error de la API (código ${env.code})`, {
        status: response.status,
        code: env.code,
        trace: env.trace || null,
      });
    }
    return response;
  },
  (error) => {
    if (error instanceof ApiError) throw error;
    if (error.response) {
      const { status } = error.response;
      if (status === 401) throw new ApiError('La API rechazó la autorización (token inválido o expirado).', { status });
      if (status === 403) throw new ApiError('Acceso denegado por la API.', { status });
      if (status === 404) throw new ApiError('Endpoint no encontrado en la API.', { status });
      if (status >= 500) throw new ApiError('La API reportó un error interno.', { status });
      throw new ApiError(`Error de la API (HTTP ${status}).`, { status });
    }
    if (error.code === 'ECONNABORTED') {
      throw new ApiError('Tiempo de espera agotado al consultar la API.', { status: 0 });
    }
    throw new ApiError('Sin conexión con la API. Verifica tu red.', { status: 0 });
  }
);

/**
 * Caché en memoria para GET idempotentes: evita repetir la misma petición
 * (p. ej. la doble carga de las 21 megas al montar la página).
 * Clave: path+params. Guarda la PROMESA para deduplicar llamadas concurrentes.
 */
const cacheGet = new Map();
const CACHE_MAX = 200;

function limpiarCache() {
  if (cacheGet.size <= CACHE_MAX) return;
  // borra las entradas vencidas primero; si no bastan, las más antiguas
  for (const [k, v] of cacheGet) {
    if (v.exp <= Date.now()) cacheGet.delete(k);
  }
  while (cacheGet.size > CACHE_MAX) {
    const primera = cacheGet.keys().next().value;
    cacheGet.delete(primera);
  }
}

/**
 * GET a un endpoint de la API vía proxy.
 * @param {string} path - Ruta relativa, p. ej. 'Reports/ISOL/Meters'
 * @param {object} [params] - Query string
 * @param {object} [opts] - { timeout } en ms, { cacheTtl } en ms para cachear,
 *   { fresh } para saltarse la caché y forzar consulta nueva
 * @returns {Promise<object>} cuerpo JSON (response.code ya validado)
 */
export function apiGet(path, params = {}, opts = {}) {
  const ttl = Number(opts.cacheTtl) || 0;
  const clave = ttl > 0 ? `${path}?${JSON.stringify(params)}` : null;

  if (clave && !opts.fresh) {
    const hit = cacheGet.get(clave);
    if (hit && hit.exp > Date.now()) return hit.promesa;
  }

  const config = { params: { path, ...params } };
  if (opts.timeout != null) config.timeout = opts.timeout;

  const promesa = client.get('proxy.php', config).then((res) => res.data);

  if (clave) {
    cacheGet.set(clave, { exp: Date.now() + ttl, promesa });
    limpiarCache();
    // no dejar en caché un fallo (permitir reintento inmediato)
    promesa.catch(() => cacheGet.delete(clave));
  }

  return promesa;
}
