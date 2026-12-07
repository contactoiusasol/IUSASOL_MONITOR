import { Helmet } from 'react-helmet-async';
import {
  Box, Container, Typography, CircularProgress, TextField, Alert, Button,
  Stack, Card, Grid, Chip, ToggleButtonGroup, ToggleButton, Divider
} from '@mui/material';
import { useEffect, useRef, useState } from 'react';
// Registro selectivo de Chart.js: solo los tipos que usa esta pagina
import {
  Chart,
  BarController,
  BarElement,
  CategoryScale,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip
} from 'chart.js';
import { getDataForAllMegas } from 'src/lib/grafica21megas';
import { getServerDate, getToday } from 'src/lib/api/endpoints';
import {
  getDailyTotalsRange,
  getMonthlyTotalsYear,
  agregarDiarios,
  resumirDia,
  totalEnFecha,
  curvaAcumulada,
  shiftDays,
  cortoFecha,
  VENTANA_SOLAR_TXT
} from 'src/lib/resumen';
import { useNotify } from 'src/components/notify';

Chart.register(
  LineController,
  BarController,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Filler,
  Tooltip,
  Legend
);

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const ESTADOS = {
  ok: { label: 'OK', color: 'success' },
  'en-cero': { label: 'En cero', color: 'warning' },
  'sin-comunicacion': { label: 'Sin comunicación', color: 'error' },
  'fuera-horario': { label: 'Fuera de horario', color: 'default' },
  'sin-datos': { label: 'Sin datos', color: 'default' }
};

// Que significa cada estado del semaforo (se muestra como leyenda)
const LEYENDA = [
  { est: 'ok', txt: 'Contesta y acumula energia' },
  {
    est: 'sin-comunicacion',
    txt: `No contesta dentro del horario solar (${VENTANA_SOLAR_TXT})`
  },
  { est: 'en-cero', txt: 'Publica lecturas pero acumula 0 MWh' },
  {
    est: 'fuera-horario',
    txt: 'Fuera del horario solar: no hay radiacion, no se alerta'
  },
  { est: 'sin-datos', txt: 'La API no devolvio lecturas para esa fecha' }
];

const hoyLocal = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const Kpi = ({ titulo, valor, unidad, sub, color }) => (
  <Card sx={{ p: 2.5, height: '100%', boxShadow: 3 }}>
    <Typography variant="overline" sx={{ color: 'text.secondary', lineHeight: 1.2 }}>
      {titulo}
    </Typography>
    <Typography variant="h4" sx={{ fontWeight: 700, color: color || 'text.primary' }}>
      {valor}
      {unidad && (
        <Typography component="span" variant="h6" sx={{ ml: 0.5, fontWeight: 500 }}>
          {unidad}
        </Typography>
      )}
    </Typography>
    {sub && (
      <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.5 }}>
        {sub}
      </Typography>
    )}
  </Card>
);

const ResumenPage = () => {
  const notify = useNotify();

  const acumCanvasRef = useRef(null);
  const acumChartRef = useRef(null);
  const tendCanvasRef = useRef(null);
  const tendChartRef = useRef(null);
  const anualCanvasRef = useRef(null);
  const anualChartRef = useRef(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedDate, setSelectedDate] = useState(hoyLocal);
  const [todayServer, setTodayServer] = useState(selectedDate);
  const [ventana, setVentana] = useState(30);

  const [dia, setDia] = useState(null); // resumirDia()
  const [diarios, setDiarios] = useState(null); // agregarDiarios()
  const [ayer, setAyer] = useState(null); // { valor, fecha, curva }
  const [anual, setAnual] = useState(null); // totales mensuales GWh
  const [cargandoAyer, setCargandoAyer] = useState(false);
  const [cargandoAnual, setCargandoAnual] = useState(false);
  const [ultimaAct, setUltimaAct] = useState(null); // hora de la ultima carga

  const mountedRef = useRef(true);
  const initializedRef = useRef(false);
  const userPickedRef = useRef(false);
  const selectedDateRef = useRef(selectedDate);
  const todayRef = useRef(todayServer);
  const ultimaRefrescoRef = useRef(0); // evita refrescos demasiado seguidos
  todayRef.current = todayServer;
  selectedDateRef.current = selectedDate;

  /**
   * Carga principal (fase A): perfiles de 5 min del dia (para la curva
   * acumulada y el semaforo) + totales diarios del mes (para la tendencia).
   * La fase B (comparacion con ayer y grafica anual) corre en segundo plano
   * y nunca bloquea el primer pintado.
   */
  const load = async (date, opts = {}) => {
    setLoading(true);
    setError(null);
    try {
      const desde = shiftDays(date, -29);
      const [perfiles, porMegaDiarios, servidor] = await Promise.all([
        getDataForAllMegas(date, opts.fresh ? { fresh: true } : {}),
        // Los totales diarios cambian poco: con su TTL de 5 min alcanza,
        // asi el "Actualizar ahora" no dispara 63 peticiones.
        getDailyTotalsRange(desde, date),
        getServerDate().catch(() => null)
      ]);
      // Hora del SERVIDOR: la API publica los 289 intervalos del dia aunque
      // aun no existan, y sin la hora real el corte saldria 23:55.
      const ahoraServidor = servidor || null;
      const hoySegunServidor = ahoraServidor
        ? String(ahoraServidor).slice(0, 10)
        : todayRef.current;

      if (!mountedRef.current) return;

      const resumen = resumirDia(perfiles, date, {
        hoy: hoySegunServidor,
        ahora: ahoraServidor
      });
      // La periodicidad 2 devuelve 0 para el dia en curso: se sustituye por
      // el total real de 5 min para que la ultima barra no salga en cero.
      const agregado = agregarDiarios(
        porMegaDiarios,
        desde,
        date,
        resumen.vacio ? null : { fecha: date, mwh: resumen.totalMwh }
      );
      setDia(resumen);
      setDiarios(agregado);
      setUltimaAct(new Date());

      if (resumen.vacio) {
        setAyer(null);
        setError(
          `No hay datos de las 21 megas para ${date}. Puede que la API aun no publique informacion para ese dia.`
        );
        setLoading(false);
        return;
      }

      // --- Comparacion con el dia anterior ---
      const ayerFecha = shiftDays(date, -1);
      if (date === todayRef.current) {
        // Dia parcial: hay que comparar "hoy hasta las X" contra
        // "ayer hasta las X", lo cual necesita los perfiles de 5 min de ayer.
        setCargandoAyer(true);
        getDataForAllMegas(ayerFecha)
          .then((perfilesAyer) => {
            if (!mountedRef.current) return;
            const curva = curvaAcumulada(perfilesAyer, ayerFecha);
            let valor = 0;
            curva.minutos.forEach((m, i) => {
              if (m <= resumen.corte) valor = curva.valores[i];
            });
            setAyer({ valor, fecha: ayerFecha, curva });
          })
          .catch(() => {
            if (!mountedRef.current) return;
            const total = totalEnFecha(porMegaDiarios, ayerFecha);
            setAyer(
              total === null
                ? null
                : { valor: total, fecha: ayerFecha, curva: null }
            );
          })
          .finally(() => setCargandoAyer(false));
      } else {
        // Dia completo contra dia completo (los totales diarios ya estan)
        const total = totalEnFecha(porMegaDiarios, ayerFecha);
        setAyer(
          total === null ? null : { valor: total, fecha: ayerFecha, curva: null }
        );
      }

      // --- Fase B: produccion mensual del anio (periodicidad 3) ---
      setCargandoAnual(true);
      getMonthlyTotalsYear(date)
        .then((datos) => {
          if (mountedRef.current) setAnual(datos);
        })
        .catch(() => {})
        .finally(() => setCargandoAnual(false));
    } catch (err) {
      if (!mountedRef.current) return;
      setError(
        'No se pudieron obtener los datos de la API. Intenta de nuevo en unos minutos.'
      );
      notify('Error al cargar el resumen energetico', 'error');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  // ---------------------------------------------------------------
  // Grafica 1: acumulado total de las 21 megas (MWh) durante el dia
  // ---------------------------------------------------------------
  useEffect(() => {
    if (!acumCanvasRef.current) return undefined;
    if (acumChartRef.current) {
      acumChartRef.current.destroy();
      acumChartRef.current = null;
    }
    if (!dia || dia.vacio) return undefined;

    const datasets = [
      {
        label: `Acumulado ${selectedDate}`,
        data: dia.valores,
        borderColor: 'hsl(198, 100%, 45%)',
        backgroundColor: 'hsl(198, 100%, 45%, 0.25)',
        fill: true,
        tension: 0.2,
        pointRadius: 0,
        borderWidth: 2
      }
    ];

    // Curva de ayer alineada minuto a minuto (solo si est disponible)
    if (ayer && ayer.curva) {
      const alineada = dia.minutos.map((min) => {
        let v = null;
        for (let i = 0; i < ayer.curva.minutos.length; i++) {
          if (ayer.curva.minutos[i] <= min) v = ayer.curva.valores[i];
          else break;
        }
        return v;
      });
      datasets.push({
        label: `Ayer ${ayer.fecha}`,
        data: alineada,
        borderColor: 'hsl(0, 0%, 45%)',
        borderDash: [6, 4],
        fill: false,
        tension: 0.2,
        pointRadius: 0,
        borderWidth: 2
      });
    }

    acumChartRef.current = new Chart(acumCanvasRef.current.getContext('2d'), {
      type: 'line',
      data: { labels: dia.labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'top' } },
        scales: {
          x: { title: { display: true, text: 'Hora' } },
          y: {
            title: { display: true, text: 'MWh acumulados' },
            beginAtZero: true
          }
        }
      }
    });
    return () => {
      if (acumChartRef.current) {
        acumChartRef.current.destroy();
        acumChartRef.current = null;
      }
    };
  }, [dia, ayer, selectedDate]);

  // ---------------------------------------------------------------
  // Grafica 2: tendencia diaria (7 o 30 dias) + linea de promedio
  // ---------------------------------------------------------------
  useEffect(() => {
    if (!tendCanvasRef.current) return undefined;
    if (tendChartRef.current) {
      tendChartRef.current.destroy();
      tendChartRef.current = null;
    }
    if (!diarios || !diarios.fechas.length) return undefined;

    const n = Math.min(ventana, diarios.fechas.length);
    const fechas = diarios.fechas.slice(-n);
    const totales = diarios.totales.slice(-n);
    const promedio =
      totales.filter((v) => v > 0).reduce((s, v) => s + v, 0) /
      Math.max(1, totales.filter((v) => v > 0).length);

    tendChartRef.current = new Chart(tendCanvasRef.current.getContext('2d'), {
      type: 'bar',
      data: {
        labels: fechas.map(cortoFecha),
        datasets: [
          {
            type: 'bar',
            label: 'Total diario (MWh)',
            data: totales,
            backgroundColor: 'hsl(198, 100%, 45%)'
          },
          {
            type: 'line',
            label: `Promedio (${promedio.toFixed(1)} MWh)`,
            data: totales.map(() => promedio),
            borderColor: 'hsl(0, 0%, 40%)',
            borderDash: [6, 4],
            pointRadius: 0,
            borderWidth: 2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'top' } },
        scales: {
          x: { title: { display: true, text: 'Fecha' } },
          y: {
            title: { display: true, text: 'MWh al dia' },
            beginAtZero: true
          }
        }
      }
    });
    return () => {
      if (tendChartRef.current) {
        tendChartRef.current.destroy();
        tendChartRef.current = null;
      }
    };
  }, [diarios, ventana]);

  // ---------------------------------------------------------------
  // Grafica 3: produccion mensual del anio (GWh)
  // ---------------------------------------------------------------
  useEffect(() => {
    if (!anualCanvasRef.current) return undefined;
    if (anualChartRef.current) {
      anualChartRef.current.destroy();
      anualChartRef.current = null;
    }
    if (!anual) return undefined;

    const totales = new Array(12).fill(0);
    anual.forEach((arr) => {
      (arr || []).forEach((p) => {
        const mes = Number(String(p.time || '').slice(5, 7)) - 1;
        if (mes >= 0 && mes < 12) {
          totales[mes] += parseFloat(p.channels && p.channels[0]) || 0;
        }
      });
    });

    anualChartRef.current = new Chart(anualCanvasRef.current.getContext('2d'), {
      type: 'bar',
      data: {
        labels: MESES,
        datasets: [
          {
            label: 'Produccion mensual (GWh)',
            data: totales,
            backgroundColor: MESES.map((_, i) => `hsl(${i * 30}, 70%, 50%)`)
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: {
            title: { display: true, text: 'GWh al mes' },
            beginAtZero: true
          }
        }
      }
    });
    return () => {
      if (anualChartRef.current) {
        anualChartRef.current.destroy();
        anualChartRef.current = null;
      }
    };
  }, [anual]);

  // --- Carga inicial: fecha del servidor, luego datos ---
  useEffect(() => {
    mountedRef.current = true;
    getToday()
      .then((serverToday) => {
        if (!mountedRef.current) return;
        initializedRef.current = true;
        if (serverToday) {
          setTodayServer(serverToday);
          todayRef.current = serverToday;
          if (!userPickedRef.current && serverToday !== selectedDateRef.current) {
            selectedDateRef.current = serverToday;
            setSelectedDate(serverToday);
            return;
          }
        }
        load(selectedDateRef.current);
      })
      .catch(() => {
        if (!mountedRef.current) return;
        initializedRef.current = true;
        load(selectedDateRef.current);
      });
    return () => {
      mountedRef.current = false;
      if (acumChartRef.current) acumChartRef.current.destroy();
      if (tendChartRef.current) tendChartRef.current.destroy();
      if (anualChartRef.current) anualChartRef.current.destroy();
    };
  }, []);

  // --- Cambio de fecha por el usuario ---
  useEffect(() => {
    if (!initializedRef.current) return;
    load(selectedDate);
  }, [selectedDate]);

  // --- Actualizacion automatica cada 5 minutos mientras se esta viendo ---
  // El "ping" al medidor es la lectura de la API: se repite cada 5 min solo
  // si la pestana esta visible, y al volver a la pestana se refresca al
  // momento (con 1 min de minimo para no martillear la API).
  useEffect(() => {
    const refrescar = () => {
      const ahora = Date.now();
      if (ahora - ultimaRefrescoRef.current < 60000) return;
      ultimaRefrescoRef.current = ahora;
      const hoy = todayRef.current;
      if (selectedDateRef.current !== hoy) {
        selectedDateRef.current = hoy;
        setSelectedDate(hoy);
      } else {
        load(hoy, { fresh: true });
      }
    };
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') refrescar();
    }, 1000 * 60 * 5);
    const alVolver = () => {
      if (document.visibilityState === 'visible') refrescar();
    };
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener('focus', alVolver);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', alVolver);
      window.removeEventListener('focus', alVolver);
    };
  }, []);

  const exportChartPNG = (ref, filename) => {
    if (!ref || !ref.current) return;
    try {
      const url = ref.current.toBase64Image();
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      notify('Grafica exportada correctamente', 'success');
    } catch (e) {
      notify('Error al exportar la grafica', 'error');
    }
  };

  // --- Derivados para los KPIs ---
  const totalDia = dia ? dia.totalMwh : 0;
  const deltaPct =
    ayer && ayer.valor > 0 ? ((totalDia - ayer.valor) / ayer.valor) * 100 : null;
  const activas = dia
    ? dia.porMega.filter((m) => m.estado === 'ok').length
    : 0;
  const alertas = dia ? dia.alertas : [];
  const fueraHorario = dia
    ? dia.porMega.filter((m) => m.estado === 'fuera-horario').length
    : 0;
  const subActivas = alertas.length
    ? `Alerta: ${alertas.map((n) => `#${n}`).join(', ')}`
    : activas === 21
      ? 'Todas comunicando y generando'
      : fueraHorario === 21
        ? `Fuera del horario solar (${VENTANA_SOLAR_TXT})`
        : 'Sin fallas detectadas';

  return (
    <>
      <Helmet>
        <title>Resumen | IUSASOL</title>
      </Helmet>
      <Box sx={{ flexGrow: 1, py: 8 }}>
        <Container maxWidth="xl">
          <Typography variant="h4" sx={{ mb: 0.5 }}>
            Resumen energetico
          </Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary', mb: 2 }}>
            Total recibido de las 21 megas de la central fotovoltaica, su
            tendencia y el estado de comunicacion de cada medidor.
          </Typography>

          <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', mb: 3, flexWrap: 'wrap' }}>
            <TextField
              label="Fecha"
              type="date"
              value={selectedDate}
              onChange={(e) => {
                userPickedRef.current = true;
                setSelectedDate(e.target.value);
              }}
              InputLabelProps={{ shrink: true }}
              size="small"
            />
            <Button
              variant="contained"
              size="small"
              onClick={() => load(selectedDate, { fresh: true })}
            >
              Actualizar ahora
            </Button>
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {ultimaAct
                ? `Ultima lectura: ${ultimaAct.toLocaleTimeString('es-MX')}`
                : 'Cargando primera lectura'}
              {' · revision automatica cada 5 min con la pestana abierta'}
            </Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={ventana}
              onChange={(_e, v) => v && setVentana(v)}
            >
              <ToggleButton value={7}>7 dias</ToggleButton>
              <ToggleButton value={30}>30 dias</ToggleButton>
            </ToggleButtonGroup>
            {selectedDate !== todayServer && (
              <Alert severity="info">
                Viendo una fecha pasada; la vista volvera a la fecha actual en
                la proxima actualizacion automatica (cada 5 minutos).
              </Alert>
            )}
          </Box>

          {loading && !dia && (
            <Box sx={{ display: 'flex', justifyContent: 'center', mt: 6 }}>
              <CircularProgress />
            </Box>
          )}
          {error && (
            <Box sx={{ mb: 2 }}>
              <Alert severity="error">{error}</Alert>
            </Box>
          )}

          {dia && !dia.vacio && (
            <>
              {/* ---------------- KPIs ---------------- */}
              <Grid container spacing={2} sx={{ mb: 3 }}>
                <Grid item xs={12} sm={6} md={3}>
                  <Kpi
                    titulo="Acumulado del dia"
                    valor={totalDia.toFixed(2)}
                    unidad="MWh"
                    sub={
                      selectedDate === todayServer
                        ? `Parcial hasta las ${dia.horaCorte}`
                        : 'Dia completo (21 megas)'
                    }
                    color="primary.main"
                  />
                </Grid>
                <Grid item xs={12} sm={6} md={3}>
                  <Kpi
                    titulo={
                      cargandoAyer
                        ? 'vs. dia anterior'
                        : ayer && ayer.curva
                          ? 'vs. ayer mismo horario'
                          : 'vs. dia anterior'
                    }
                    valor={
                      cargandoAyer
                        ? '...'
                        : deltaPct === null
                          ? 'N/D'
                          : `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}`
                    }
                    unidad={deltaPct === null ? '' : '%'}
                    sub={
                      ayer
                        ? `Anterior: ${ayer.valor.toFixed(2)} MWh (${cortoFecha(ayer.fecha)})`
                        : 'Sin datos del dia anterior'
                    }
                    color={
                      deltaPct === null
                        ? 'text.secondary'
                        : deltaPct >= 0
                          ? 'success.main'
                          : 'error.main'
                    }
                  />
                </Grid>
                <Grid item xs={12} sm={6} md={3}>
                  <Kpi
                    titulo={`Promedio ultimos ${Math.min(ventana, 30)} dias`}
                    valor={
                      diarios ? diarios.promedio.toFixed(2) : '--'
                    }
                    unidad="MWh/dia"
                    sub={
                      diarios && diarios.maxFecha
                        ? `Maximo: ${diarios.maxValor.toFixed(1)} MWh (${cortoFecha(diarios.maxFecha)})`
                        : 'Sin datos suficientes'
                    }
                  />
                </Grid>
                <Grid item xs={12} sm={6} md={3}>
                  <Kpi
                    titulo="Megas activas"
                    valor={`${activas}/21`}
                    sub={subActivas}
                    color={alertas.length ? 'warning.main' : 'success.main'}
                  />
                </Grid>
              </Grid>

              {/* ---------------- Curva acumulada ---------------- */}
              <Box sx={{ mb: 4 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Typography variant="h6" sx={{ mb: 1, flex: 1 }}>
                    Acumulado total de las 21 megas (MWh)
                  </Typography>
                  <Button
                    variant="outlined"
                    size="small"
                    onClick={() =>
                      exportChartPNG(acumChartRef, `acumulado-${selectedDate}.png`)
                    }
                  >
                    Exportar PNG
                  </Button>
                </Box>
                <Box sx={{ height: 400 }}>
                  <canvas
                    ref={acumCanvasRef}
                    style={{ width: '100%', height: '100%' }}
                  />
                </Box>
              </Box>

              {/* ---------------- Tendencia + Anual ---------------- */}
              <Grid container spacing={3}>
                <Grid item xs={12} lg={7}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography variant="h6" sx={{ mb: 1, flex: 1 }}>
                      Tendencia diaria ({ventana} dias)
                    </Typography>
                    <Button
                      variant="outlined"
                      size="small"
                      onClick={() =>
                        exportChartPNG(
                          tendChartRef,
                          `tendencia-${ventana}d-${selectedDate}.png`
                        )
                      }
                    >
                      PNG
                    </Button>
                  </Box>
                  <Box sx={{ height: 320 }}>
                    <canvas
                      ref={tendCanvasRef}
                      style={{ width: '100%', height: '100%' }}
                    />
                  </Box>
                </Grid>
                <Grid item xs={12} lg={5}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography variant="h6" sx={{ mb: 1, flex: 1 }}>
                      Produccion mensual del año(GWh)
                    </Typography>
                    <Button
                      variant="outlined"
                      size="small"
                      onClick={() =>
                        exportChartPNG(anualChartRef, `mensual-${selectedDate}.png`)
                      }
                    >
                      PNG
                    </Button>
                  </Box>
                  <Box sx={{ height: 320 }}>
                    {cargandoAnual && !anual ? (
                      <Box
                        sx={{
                          display: 'flex',
                          justifyContent: 'center',
                          alignItems: 'center',
                          height: '100%'
                        }}
                      >
                        <CircularProgress size={28} />
                      </Box>
                    ) : (
                      <canvas
                        ref={anualCanvasRef}
                        style={{ width: '100%', height: '100%' }}
                      />
                    )}
                  </Box>
                </Grid>
              </Grid>

              {/* ---------------- Semaforo ---------------- */}
              <Divider sx={{ my: 4 }} />
              <Typography variant="h6" sx={{ mb: 0.5 }}>
                Semaforo de las 21 megas
              </Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary', mb: 1 }}>
                {`Estado de comunicacion y generacion de cada medidor en la fecha seleccionada. Horario solar ${VENTANA_SOLAR_TXT}: dentro de esa ventana el medidor debe contestar (se revisa cada 5 minutos); fuera de ella no se alerta.`}
              </Typography>
              <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 2 }}>
                {LEYENDA.map((l) => (
                  <Box
                    key={l.est}
                    sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}
                  >
                    <Chip
                      label={ESTADOS[l.est].label}
                      color={ESTADOS[l.est].color}
                      size="small"
                      variant="outlined"
                    />
                    <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                      {l.txt}
                    </Typography>
                  </Box>
                ))}
              </Box>
              <Grid container spacing={1.5}>
                {dia.porMega.map((m) => {
                  const est = ESTADOS[m.estado] || ESTADOS['sin-datos'];
                  return (
                    <Grid item xs={6} sm={4} md={3} lg={2} key={m.n}>
                      <Card
                        variant="outlined"
                        sx={{
                          p: 1.5,
                          borderColor:
                            est.color === 'error'
                              ? 'error.main'
                              : est.color === 'warning'
                                ? 'warning.main'
                                : 'divider'
                        }}
                      >
                        <Box
                          sx={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            mb: 0.5
                          }}
                        >
                          <Typography variant="subtitle2">MEGA #{m.n}</Typography>
                          <Chip label={est.label} color={est.color} size="small" />
                        </Box>
                        <Typography variant="h6" sx={{ fontWeight: 600 }}>
                          {m.mwh.toFixed(2)}
                          <Typography
                            component="span"
                            variant="caption"
                            sx={{ ml: 0.5 }}
                          >
                            MWh
                          </Typography>
                        </Typography>
                        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                          {m.puntos > 0
                            ? `${((m.mwh / Math.max(totalDia, 0.001)) * 100).toFixed(1)}% del total`
                            : 'Sin lecturas'}
                        </Typography>
                      </Card>
                    </Grid>
                  );
                })}
              </Grid>
            </>
          )}
        </Container>
      </Box>
    </>
  );
};

export default ResumenPage;