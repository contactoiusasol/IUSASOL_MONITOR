import { getFarmMeterProfiles } from './api/endpoints';
import { megaIds } from './grafica21megas';

/**
 * Datos para la vista "Resumen energetico".
 *
 * La API expone tres periodicidades en Reports/Farm/Meter/Profiles:
 *   0 -> perfiles de 5 min del dia (kWh)
 *   2 -> TOTALES DIARIOS del mes que contiene `date` (MWh): una sola
 *        peticion por mega devuelve 30 dias, ideal para tendencias
 *   3 -> TOTALES MENSUALES del anio que contiene `date` (GWh)
 *
 * Aprovechar periodicidad 2 y 3 evita lanzar 21 x 30 peticiones para
 * graficar un mes: bastan 21.
 */
export const PERIODICITY_5MIN = 0;
export const PERIODICITY_DIAS = 2;
export const PERIODICITY_MESES = 3;

const pad = (n) => String(n).padStart(2, '0');

/** Date -> 'YYYY-MM-DD' */
export const toDateString = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** 'YYYY-MM-DD' -> Date a mediodia (evita problemas de horario de verano) */
export const parseFecha = (s) => {
  const partes = String(s).split('-').map(Number);
  return new Date(partes[0], partes[1] - 1, partes[2], 12, 0, 0);
};

/** Desplaza una fecha en dias. */
export const shiftDays = (dateStr, n) => {
  const d = parseFecha(dateStr);
  d.setDate(d.getDate() + n);
  return toDateString(d);
};

/** Meses naturales distintos que cubre la ventana [desde, hasta] (inclusive). */
export const monthsInRange = (desde, hasta) => {
  const salida = [];
  const d = parseFecha(desde);
  const fin = parseFecha(hasta);
  while (d <= fin) {
    const inicioMes = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
    if (salida.indexOf(inicioMes) === -1) salida.push(inicioMes);
    d.setMonth(d.getMonth() + 1);
    d.setDate(1);
  }
  return salida;
};

/**
 * Minutos desde el inicio del dia de una marca de tiempo.
 * El punto de cierre (00:00 del dia siguiente) vale 1440.
 * @param {string} time - 'YYYY-MM-DDTHH:MM:SS'
 * @param {string} fecha - dia de referencia 'YYYY-MM-DD'
 */
export const minutosDelDia = (time, fecha) => {
  const dia = String(time || '').slice(0, 10);
  const hm = String(time || '').slice(11, 16).split(':');
  const h = Number(hm[0]) || 0;
  const m = Number(hm[1]) || 0;
  return dia === fecha ? h * 60 + m : 1440;
};

/**
 * Totales diarios (MWh) por mega para la ventana [desde, hasta].
 * Usa periodicidad 2: una peticion por mega y por mes involucrado.
 * @returns {Promise<Array<Array<{fecha: string, mwh: number}>>>} un array por mega.
 */
export const getDailyTotalsRange = async (desde, hasta, opts = {}) => {
  const meses = monthsInRange(desde, hasta);
  const tlm = { cacheTtl: 5 * 60 * 1000, ...opts };
  const porMes = await Promise.all(
    meses.map((mes) =>
      Promise.all(
        megaIds.map((id) =>
          getFarmMeterProfiles(
            { id, date: mes, periodicity: PERIODICITY_DIAS },
            tlm
          ).catch(() => null)
        )
      )
    )
  );

  const porMega = megaIds.map(() => []);
  porMes.forEach((respuestas) => {
    respuestas.forEach((data, i) => {
      if (!data || !data.profiles) return;
      data.profiles.forEach((p) => {
        const fecha = String(p.time || '').slice(0, 10);
        if (!fecha || fecha < desde || fecha > hasta) return;
        const mwh = parseFloat(p.channels && p.channels[0]) || 0;
        porMega[i].push({ fecha, mwh });
      });
    });
  });
  return porMega;
};

/**
 * Totales mensuales (GWh) por mega para el anio de `date`.
 * Usa periodicidad 3: una sola peticion por mega para todo el anio.
 * @returns {Promise<Array<Array<{mes: number, gwh: number}>>>} un array por mega
 *   (mes 0 = enero).
 */
export const getMonthlyTotalsYear = async (date, opts = {}) => {
  const anio = String(date).slice(0, 4);
  const tlm = { cacheTtl: 10 * 60 * 1000, ...opts };
  const settled = await Promise.allSettled(
    megaIds.map((id) =>
      getFarmMeterProfiles(
        { id, date: `${anio}-06-01`, periodicity: PERIODICITY_MESES },
        tlm
      )
    )
  );
  return settled.map((s) =>
    s.status === 'fulfilled' && s.value && s.value.profiles ? s.value.profiles : []
  );
};

/**
 * Agrega los totales diarios por mega en un total por fecha.
 *
 * override permite sustituir el valor de una fecha concreta: la API con
 * periodicidad 2 devuelve 0 para el dia en curso (el mes aun no cierra),
 * asi que el dia de hoy se reemplaza por su total real de 5 min.
 * @param {Array<Array<{fecha:string, mwh:number}>>} porMega
 * @param {string} desde
 * @param {string} hasta
 * @param {{fecha: string, mwh: number}|null} [override]
 * @returns {{fechas: string[], totales: number[], promedio: number,
 *   maxFecha: string|null, maxValor: number}}
 */
export const agregarDiarios = (porMega, desde, hasta, override = null) => {
  const mapa = new Map();
  porMega.forEach((arr) => {
    (arr || []).forEach(({ fecha, mwh }) => {
      mapa.set(fecha, (mapa.get(fecha) || 0) + mwh);
    });
  });
  if (override && override.fecha) {
    mapa.set(override.fecha, override.mwh);
  }

  const fechas = [];
  let d = parseFecha(desde);
  const fin = parseFecha(hasta);
  while (d <= fin) {
    fechas.push(toDateString(d));
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12, 0, 0);
  }

  const totales = fechas.map((f) => mapa.get(f) || 0);

  // Promedio solo sobre dias con datos (> 0): un dia sin publicar no
  // debe hundir el promedio.
  const conDatos = totales.filter((v) => v > 0);
  const promedio = conDatos.length
    ? conDatos.reduce((s, v) => s + v, 0) / conDatos.length
    : 0;

  let maxIdx = -1;
  totales.forEach((v, i) => {
    if (maxIdx === -1 || v > totales[maxIdx]) maxIdx = i;
  });

  return {
    fechas,
    totales,
    promedio,
    maxFecha: maxIdx >= 0 && totales[maxIdx] > 0 ? fechas[maxIdx] : null,
    maxValor: maxIdx >= 0 ? totales[maxIdx] : 0,
  };
};

/**
 * Resumen de un dia a partir de los perfiles de 5 min de las 21 megas.
 *
 * La API publica SIEMPRE los 289 intervalos del dia (los futuros llegan en
 * 0), asi que para saber hasta donde hay datos reales hace falta la hora
 * actual: sin ella el "corte" saldria 23:55 y la comparacion con ayer seria
 * "dia completo vs dia completo".
 *
 * @param {Array<Array>} allProfiles - de getDataForAllMegas()
 * @param {string} fecha - YYYY-MM-DD del dia resumido
 * @param {{hoy?: string, ahora?: string}} [opts] - hoy = fecha actual segun
 *   el servidor, ahora = fecha-hora ISO del servidor. Si faltan, el corte
 *   se infiere desde el ultimo intervalo con lectura > 0.
 */
export const resumirDia = (allProfiles, fecha, opts = {}) => {
  const hoy = opts.hoy || null;
  const ahora = opts.ahora || null;
  const porTiempo = new Map();

  const porMega = (allProfiles || []).map((profiles, i) => {
    let kwh = 0;
    let puntos = 0;
    let ultimo = null; // ultimo intervalo publicado (aunque este en 0)
    let ultimoConDatos = null; // ultimo intervalo con lectura > 0
    (profiles || []).forEach((p) => {
      const v = parseFloat(p.channels && p.channels[0]) || 0;
      kwh += v;
      puntos += 1;
      if (p.time) {
        const t = new Date(p.time).getTime();
        if (!Number.isNaN(t)) {
          if (ultimo === null || t > ultimo) ultimo = t;
          if (v > 0 && (ultimoConDatos === null || t > ultimoConDatos)) {
            ultimoConDatos = t;
          }
        }
        porTiempo.set(p.time, (porTiempo.get(p.time) || 0) + v);
      }
    });
    return {
      n: i + 1,
      mwh: kwh / 1000,
      puntos,
      ultimo,
      ultimoConDatos,
      estado: 'ok'
    };
  });

  // Solo los intervalos del dia consultado (sin el cierre del dia siguiente)
  const tiempos = Array.from(porTiempo.keys()).sort();
  const tiemposDia = tiempos.filter((t) => String(t).slice(0, 10) === fecha);
  const vacio = tiemposDia.length === 0;

  // ---- Corte: hasta donde hay datos reales ----
  let corte = 0;
  if (hoy && fecha < hoy) {
    corte = 1435; // dia completo (ultimo intervalo 23:55)
  } else if (hoy && fecha > hoy) {
    corte = 0; // fecha futura
  } else if (ahora) {
    // dia en curso: hora actual segun el servidor
    const d = new Date(ahora);
    if (!Number.isNaN(d.getTime())) corte = d.getHours() * 60 + d.getMinutes();
  }
  if (!corte && !vacio) {
    // Sin hora del servidor: ultimo instante con lectura > 0 de cualquier mega
    let maxLectura = null;
    porMega.forEach((m) => {
      if (m.ultimoConDatos && (maxLectura === null || m.ultimoConDatos > maxLectura)) {
        maxLectura = m.ultimoConDatos;
      }
    });
    if (maxLectura) {
      const ini = new Date(`${fecha}T00:00:00`).getTime();
      corte = Math.max(0, Math.min(1435, Math.round((maxLectura - ini) / 60000)));
    }
  }
  if (vacio) corte = 0;

  // ---- Curva acumulada (MWh) hasta el corte ----
  let acc = 0;
  const labels = [];
  const valores = [];
  const minutos = [];
  tiemposDia.forEach((t) => {
    const min = minutosDelDia(t, fecha);
    if (min > corte) return; // sin graficar intervalos futuros
    acc += porTiempo.get(t);
    labels.push(String(t).slice(11, 16));
    minutos.push(min);
    valores.push(acc / 1000);
  });
  const totalMwh = acc / 1000;

  const hh = Math.floor(corte / 60);
  const horaCorte = `${pad(hh)}:${pad(corte % 60)}`;

  // ---- Estados por mega ----
  const conDatos = porMega.filter((m) => m.ultimoConDatos);
  const maxUltimo = conDatos.length
    ? Math.max.apply(null, conDatos.map((m) => m.ultimoConDatos))
    : null;
  // Si NINGUN mega tiene lectura (de noche, o dia sin publicar) no hay base
  // para hablar de perdida de comunicacion: no se alerta.
  const hayLecturas = maxUltimo !== null;
  const diaCompleto = hoy ? fecha < hoy : false;
  const alertas = [];
  porMega.forEach((m) => {
    if (m.puntos === 0) {
      m.estado = 'sin-datos';
    } else if (hayLecturas && !m.ultimoConDatos) {
      // Los demas tienen lecturas y esta mega ninguna
      m.estado = 'sin-comunicacion';
    } else if (
      hayLecturas &&
      m.ultimoConDatos &&
      maxUltimo - m.ultimoConDatos > 10 * 60 * 1000
    ) {
      m.estado = 'sin-comunicacion';
    } else if (m.mwh <= 0 && (hayLecturas || diaCompleto)) {
      m.estado = 'en-cero';
    } else {
      m.estado = 'ok';
    }
    if (m.estado !== 'ok') alertas.push(m.n);
  });

  return {
    labels,
    valores,
    minutos,
    totalMwh,
    porMega,
    alertas,
    vacio,
    corte,
    horaCorte,
  };
};

/**
 * Total de una mega en una fecha, desde los totales diarios ya descargados.
 * @returns {number|null} null si ningun mega tiene datos de esa fecha
 */
export const totalEnFecha = (porMega, fecha) => {
  let total = 0;
  let alguno = false;
  (porMega || []).forEach((arr) => {
    const hit = (arr || []).find((x) => x.fecha === fecha);
    if (hit) {
      alguno = true;
      total += hit.mwh;
    }
  });
  return alguno ? total : null;
};

/**
 * Acumulado de un conjunto de perfiles de 5 min hasta `corteMin` minutos
 * del dia. Se usa para comparar "hoy hasta las X" contra "ayer hasta las X".
 * @param {Array<Array>} perfiles - de getDataForAllMegas()
 * @param {string} fecha - dia al que pertenecen los perfiles
 * @param {number} corteMin - 1440 = dia completo
 * @returns {number} MWh
 */
export const acumuladoHasta = (perfiles, fecha, corteMin) => {
  let kwh = 0;
  (perfiles || []).forEach((profiles) => {
    (profiles || []).forEach((p) => {
      if (minutosDelDia(p.time, fecha) <= corteMin) {
        kwh += parseFloat(p.channels && p.channels[0]) || 0;
      }
    });
  });
  return kwh / 1000;
};

/** 'YYYY-MM-DD' -> 'DD/MM' para etiquetas de eje. */
export const cortoFecha = (f) => {
  const partes = String(f).split('-');
  return `${partes[2]}/${partes[1]}`;
};
/**
 * Curva acumulada (MWh) de un conjunto de perfiles de 5 min.
 * @param {Array<Array>} perfiles - de getDataForAllMegas()
 * @param {string} fecha - dia de referencia
 * @returns {{labels: string[], valores: number[], minutos: number[]}}
 *   `minutos` son los minutos del dia de cada punto (1440 = cierre),
 *   util para alinear la curva de ayer contra la de hoy.
 */
export const curvaAcumulada = (perfiles, fecha) => {
  const porTiempo = new Map();
  (perfiles || []).forEach((profiles) => {
    (profiles || []).forEach((p) => {
      if (!p || !p.time) return;
      const v = parseFloat(p.channels && p.channels[0]) || 0;
      porTiempo.set(p.time, (porTiempo.get(p.time) || 0) + v);
    });
  });
  const tiempos = Array.from(porTiempo.keys()).sort();
  let acc = 0;
  const labels = [];
  const valores = [];
  const minutos = [];
  const primerDia = String(tiempos[0] || fecha).slice(0, 10);
  tiempos.forEach((t) => {
    acc += porTiempo.get(t);
    const dia = String(t).slice(0, 10);
    labels.push(dia === primerDia ? String(t).slice(11, 16) : '24:00');
    minutos.push(minutosDelDia(t, fecha));
    valores.push(acc / 1000);
  });
  return { labels, valores, minutos };
};