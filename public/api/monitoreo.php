<?php
/**
 * Monitor de comunicacion de las 21 megas -> alertas por TELEGRAM.
 *
 * Como se corre en el servidor (Windows):
 *   Programador de tareas, cada 5 minutos:
 *     "C:\ruta\php\php.exe" "C:\ruta\...\api\monitoreo.php"
 *   o por URL (requiere 'secreto' en alertas.config.php):
 *     /api/monitoreo.php?clave=SECRETO
 *
 * Modos de prueba (CLI: `php monitoreo.php probar`):
 *   ?modo=probar   manda un mensaje de prueba
 *   ?modo=chatid   imprime el chat_id de quien le escribio al bot
 *   ?modo=estado   imprime el estado interno actual
 *   ?modo=dry      simulacro: evalua con datos reales pero NO envia nada
 *                   ni guarda estado (sirve para calibrar la regla)
 *
 * REGLA DE ALERTA (misma que la pagina /resumen):
 *   - Solo dentro del horario solar (06:00 a 19:30). Fuera de el no hay
 *     radiacion: nadie genera y "no contesta" no significa nada. Si hay
 *     algo en falla, la corrida nocturna solo sirve para avisar la
 *     RECUPERADA en cuanto vuelva.
 *   - Se compara la ULTIMA lectura de cada mega contra la ULTIMA de la
 *     planta, con un umbral que depende de cuanta potencia entrega la
 *     planta ahora (asi el atardecer no dispara falsas alarmas):
 *       planta a pleno (>= 25% del maximo del dia) -> 15 min
 *       algo genera (>= 2%)                        -> 45 min
 *       la planta ya paro                          -> 90 min
 *   - Hasta las 07:30 sigue amaneciendo: un 0 a esa hora no es falla.
 *   - Ademas avisa si la planta ENTERA deja de reportar mas de 45 min
 *     en el nucleo del dia (08:00 a 17:00), incluido el caso en que
 *     nadie devuelve ni un 0 con lectura.
 *
 * DEDUPLICACION: el estado vive en estado.alertas.php. Una falla avisa
 * una sola vez al aparecer, luego cada 'repetir_min' minutos, y manda el
 * aviso de RECUPERADA cuando vuelve.
 *
 * No toca la logica de Facturacion ni de Reportes: solo lee la API.
 *
 * COMPATIBILIDAD: PHP 5.4 a 8.x (sin tipos de dato, sin ??, sin declare).
 */

if (function_exists('set_time_limit')) {
    @set_time_limit(180);
}
if (function_exists('ini_set')) {
    @ini_set('max_execution_time', '180');
    @ini_set('display_errors', '0');
}

define('MON_API', 'https://api.iusasol.mx/v2.1/api/');
define('MON_TELEGRAM', 'https://api.telegram.org/');

/** Escribe una linea con hora (para CLI o log). */
function mon_log($texto)
{
    $hora = date('H:i:s');
    if (php_sapi_name() === 'cli') {
        echo '[' . $hora . '] ' . $texto . "\n";
    } else {
        error_log('[IUSASOL][alertas] ' . $texto);
    }
}

/** Imprime y termina (siempre texto plano). */
function mon_out($texto, $code = 200)
{
    if (php_sapi_name() !== 'cli' && !headers_sent()) {
        http_response_code($code);
        header('Content-Type: text/plain; charset=utf-8');
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: no-store');
    }
    echo $texto . "\n";
    exit;
}

// ===========================================================================
// Configuracion
// ===========================================================================

function mon_config()
{
    $porDefecto = array(
        'telegram_bot_token' => '',
        'telegram_chat_id' => '',
        'habilitado' => true,
        'secreto' => '',
        'inicio_solar' => 360,
        'fin_solar' => 1170,
        'gracia_amanecer' => 450,
        'umbral_estricto_min' => 15,
        'umbral_medio_min' => 45,
        'umbral_amplio_min' => 90,
        'repetir_min' => 30,
        'alerta_planta' => true,
        'simular_envio' => false,
        'prefijo' => 'IUSASOL',
    );
    $archivo = __DIR__ . '/alertas.config.php';
    if (is_file($archivo)) {
        $c = require $archivo;
        if (is_array($c)) {
            $porDefecto = array_merge($porDefecto, $c);
        }
    }
    return $porDefecto;
}

/** Comparacion que no filtra por tiempo (para el secreto por URL). */
function mon_igual($a, $b)
{
    $a = (string) $a;
    $b = (string) $b;
    if (strlen($a) !== strlen($b) || strlen($a) === 0) {
        return false;
    }
    $d = 0;
    $n = strlen($a);
    for ($i = 0; $i < $n; $i++) {
        $d |= ord($a[$i]) ^ ord($b[$i]);
    }
    return $d === 0;
}

// ===========================================================================
// Token de la API IUSASOL (mismo criterio que proxy.php)
// ===========================================================================

function mon_token_config()
{
    $archivo = __DIR__ . '/token.config.php';
    if (is_file($archivo)) {
        $c = require $archivo;
        if (is_array($c)) {
            return $c;
        }
    }
    return array();
}

function mon_token_cache()
{
    $archivo = __DIR__ . '/token.cache.json';
    if (!is_file($archivo)) {
        return null;
    }
    $d = json_decode((string) file_get_contents($archivo), true);
    if (is_array($d) && !empty($d['access_token'])) {
        return $d;
    }
    return null;
}

function mon_oauth_configurado()
{
    $c = mon_token_config();
    return !empty($c['client_id']) && !empty($c['client_secret']) && !empty($c['company_key']);
}

function mon_refresh_token()
{
    if (!mon_oauth_configurado() || !function_exists('curl_init')) {
        return null;
    }
    $c = mon_token_config();
    $campos = array(
        'client_id' => (string) $c['client_id'],
        'client_secret' => (string) $c['client_secret'],
        'company_key' => (string) $c['company_key'],
    );
    $cache = mon_token_cache();
    $refresh = '';
    if (is_array($cache) && !empty($cache['refresh_token'])) {
        $refresh = (string) $cache['refresh_token'];
    } elseif (!empty($c['refresh_token'])) {
        $refresh = (string) $c['refresh_token'];
    }
    if ($refresh !== '') {
        $campos['grant_type'] = 'refresh_token';
        $campos['refresh_token'] = $refresh;
    }

    $r = mon_http(MON_API . 'OAuth2/Token', '', http_build_query($campos), 20);
    if ($r[0] < 200 || $r[0] >= 300) {
        return null;
    }
    $resp = json_decode($r[1], true);
    if (!is_array($resp) || empty($resp['access_token'])) {
        return null;
    }
    $expira = isset($resp['expires_in']) ? (int) $resp['expires_in'] : 518400;
    @file_put_contents(
        __DIR__ . '/token.cache.json',
        json_encode(array(
            'access_token' => (string) $resp['access_token'],
            'refresh_token' => (string) (isset($resp['refresh_token']) ? $resp['refresh_token'] : $refresh),
            'expires_at' => time() + max(60, $expira),
        )),
        LOCK_EX
    );
    return (string) $resp['access_token'];
}

function mon_token()
{
    if (mon_oauth_configurado()) {
        $cache = mon_token_cache();
        if (is_array($cache) && (int) (isset($cache['expires_at']) ? $cache['expires_at'] : 0) > time() + 60) {
            return (string) $cache['access_token'];
        }
        $fresco = mon_refresh_token();
        if ($fresco !== null) {
            return $fresco;
        }
    }
    $c = mon_token_config();
    if (!empty($c['access_token'])) {
        return (string) $c['access_token'];
    }
    $env = getenv('IUSASOL_TOKEN');
    return is_string($env) ? $env : '';
}

// ===========================================================================
// HTTP (curl con respaldo en streams)
// ===========================================================================

/** @return array(int statusHttp, string cuerpo) */
function mon_http($url, $token, $post = null, $timeout = 30)
{
    $headers = array('Accept: application/json');
    if ($token !== '') {
        $headers[] = 'Authorization: Bearer ' . $token;
    }

    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_TIMEOUT, $timeout);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 10);
        curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
        curl_setopt($ch, CURLOPT_FOLLOWLOCATION, false);
        if ($post !== null) {
            curl_setopt($ch, CURLOPT_POST, true);
            curl_setopt($ch, CURLOPT_POSTFIELDS, $post);
        }
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        if ($body === false) {
            return array(0, $err !== '' ? $err : 'error de red');
        }
        return array($status, (string) $body);
    }

    $ctx = stream_context_create(array(
        'http' => array(
            'method' => $post !== null ? 'POST' : 'GET',
            'header' => implode("\r\n", $headers)
                . ($post !== null ? "\r\nContent-Type: application/x-www-form-urlencoded" : ''),
            'content' => $post !== null ? $post : '',
            'timeout' => $timeout,
            'ignore_errors' => true,
        ),
    ));
    $body = @file_get_contents($url, false, $ctx);
    if ($body === false) {
        return array(0, 'no se pudo conectar (revisa curl o allow_url_fopen)');
    }
    $status = 0;
    $lineas = isset($http_response_header) ? $http_response_header : array();
    foreach ($lineas as $line) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m)) {
            $status = (int) $m[1];
        }
    }
    return array($status, (string) $body);
}

/** GET a la API IUSASOL. @return array(int, string) */
function mon_api($path, $query, $token, $timeout = 30)
{
    $url = MON_API . $path;
    $qs = http_build_query($query);
    if ($qs !== '') {
        $url .= '?' . $qs;
    }
    return mon_http($url, $token, null, $timeout);
}

/**
 * Descarga los perfiles de 5 min de las 21 megas EN PARALELO.
 * @return array con 'ok' (HTTP 200 y cuerpo), 'status', 'profiles' (array|null)
 */
function mon_descargar_perfiles($ids, $fecha, $token)
{
    $total = count($ids);
    $salida = array();
    for ($i = 0; $i < $total; $i++) {
        $salida[$i] = array('ok' => false, 'status' => 0, 'profiles' => null);
    }

    if (function_exists('curl_multi_init')) {
        $mh = curl_multi_init();
        $manejados = array();
        for ($i = 0; $i < $total; $i++) {
            $url = MON_API . 'Reports/Farm/Meter/Profiles?' . http_build_query(array(
                'id' => $ids[$i],
                'date' => $fecha,
                'periodicity' => 0,
            ));
            $ch = curl_init($url);
            curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
            curl_setopt($ch, CURLOPT_TIMEOUT, 60);
            curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 15);
            curl_setopt($ch, CURLOPT_FOLLOWLOCATION, false);
            curl_setopt($ch, CURLOPT_HTTPHEADER, array(
                'Authorization: Bearer ' . $token,
                'Accept: application/json',
            ));
            curl_multi_add_handle($mh, $ch);
            $manejados[$i] = $ch;
        }
        do {
            $estado = curl_multi_exec($mh, $corriendo);
            if ($corriendo) {
                curl_multi_select($mh, 1.0);
            }
        } while ($corriendo && $estado === CURLM_OK);

        foreach ($manejados as $i => $ch) {
            $cuerpo = curl_multi_getcontent($ch);
            $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $salida[$i] = mon_parse_perfil($status, is_string($cuerpo) ? $cuerpo : '');
            curl_multi_remove_handle($mh, $ch);
            curl_close($ch);
        }
        curl_multi_close($mh);
        return $salida;
    }

    // Respaldo secuencial.
    for ($i = 0; $i < $total; $i++) {
        $url = MON_API . 'Reports/Farm/Meter/Profiles?' . http_build_query(array(
            'id' => $ids[$i],
            'date' => $fecha,
            'periodicity' => 0,
        ));
        $r = mon_http($url, $token, null, 60);
        $salida[$i] = mon_parse_perfil($r[0], $r[1]);
    }
    return $salida;
}

function mon_parse_perfil($status, $cuerpo)
{
    $ok = ($status >= 200 && $status < 300 && $cuerpo !== '');
    if (!$ok) {
        return array('ok' => false, 'status' => $status, 'profiles' => null);
    }
    $data = json_decode($cuerpo, true);
    if (!is_array($data) || !isset($data['profiles']) || !is_array($data['profiles'])) {
        return array('ok' => false, 'status' => $status, 'profiles' => null);
    }
    return array('ok' => true, 'status' => $status, 'profiles' => $data['profiles']);
}

// ===========================================================================
// Telegram
// ===========================================================================

function mon_telegram_enviar($cfg, $texto)
{
    $token = (string) $cfg['telegram_bot_token'];
    $chat = (string) $cfg['telegram_chat_id'];
    if ($token === '' || $chat === '') {
        return false;
    }
    $url = MON_TELEGRAM . 'bot' . $token . '/sendMessage';
    $post = http_build_query(array(
        'chat_id' => $chat,
        'text' => $texto,
        'parse_mode' => 'HTML',
        'disable_web_page_preview' => 'true',
    ));
    $r = mon_http($url, '', $post, 20);
    if ($r[0] >= 200 && $r[0] < 300) {
        $j = json_decode($r[1], true);
        if (is_array($j) && isset($j['ok']) && $j['ok']) {
            return true;
        }
    }
    mon_log('Telegram fallo (HTTP ' . $r[0] . '): ' . substr($r[1], 0, 200));
    return false;
}

/**
 * Envia por Telegram o, en modo dry / con simular_envio, solo lo imprime
 * en el log. En dry NUNCA se manda nada ni se toca el estado.
 */
function mon_enviar($cfg, $texto, $dry)
{
    if ($dry) {
        mon_log('DRY (no se envio): ' . str_replace("\n", ' | ', strip_tags($texto)));
        return true;
    }
    if (!empty($cfg['simular_envio'])) {
        // Solo para pruebas: el mensaje no sale, pero el estado si avanza
        // (asi se puede validar la deduplicacion y los avisos de recuperacion).
        mon_log('SIMULADO (no se envio): ' . str_replace("\n", ' | ', strip_tags($texto)));
        return true;
    }
    return mon_telegram_enviar($cfg, $texto);
}

function mon_telegram_chat_id($cfg)
{
    $token = (string) $cfg['telegram_bot_token'];
    if ($token === '') {
        return '';
    }
    $r = mon_http(MON_TELEGRAM . 'bot' . $token . '/getUpdates', '', null, 20);
    if ($r[0] < 200 || $r[0] >= 300) {
        return '';
    }
    $j = json_decode($r[1], true);
    if (!is_array($j) || empty($j['result'])) {
        return '';
    }
    $ids = array();
    foreach ($j['result'] as $item) {
        if (isset($item['message']['chat']['id'])) {
            $id = (string) $item['message']['chat']['id'];
            $ids[$id] = $id;
        }
    }
    return implode(', ', array_values($ids));
}

// ===========================================================================
// Estado interno (archivo PHP: al abrirlo por HTTP no imprime nada)
// ===========================================================================

/**
 * Ubicaciones posibles del archivo de estado.
 *
 * La primera (junto al script) es la normal. Si el equipo bloquea la
 * escritura ahi (Controlled Folder Access de Defender, carpetas
 * sincronizadas, permisos), se usa una copia de respaldo en el temporal
 * del sistema: la lectura revisa ambas.
 *
 * @return array
 */
function mon_estado_archivos()
{
    $respaldo = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'iusasol_alertas';
    return array(
        __DIR__ . '/estado.alertas.php',
        $respaldo . DIRECTORY_SEPARATOR . 'estado.alertas.php',
    );
}

function mon_estado_vacio($fecha)
{
    return array(
        'fecha' => $fecha,
        'megas' => array(),
        'planta' => array('estado' => 'ok', 'desde' => 0, 'ultimo_aviso' => 0),
    );
}

function mon_leer_estado($fecha)
{
    $estado = mon_estado_vacio($fecha);
    foreach (mon_estado_archivos() as $archivo) {
        if (!is_file($archivo)) {
            continue;
        }
        // Si el archivo esta corrupto, el include lanza un error: se
        // atrapa (PHP 7/8) y se ignora ese archivo en vez de morir.
        $r = null;
        try {
            $r = @include $archivo;
        } catch (Exception $e) {
            $r = null;
        } catch (Throwable $e) {
            $r = null;
        }
        if (is_array($r) && isset($r['fecha']) && $r['fecha'] === $fecha) {
            $estado = $r;
            break;
        }
    }
    if (!isset($estado['megas']) || !is_array($estado['megas'])) {
        $estado['megas'] = array();
    }
    if (!isset($estado['planta']) || !is_array($estado['planta'])) {
        $estado['planta'] = array('estado' => 'ok', 'desde' => 0, 'ultimo_aviso' => 0);
    }
    return $estado;
}

function mon_escribir_estado($estado)
{
    $php = "<?php\n"
        . "// Estado interno del monitor de alertas IUSASOL. No editar a mano.\n"
        . "// Si este archivo se abre directamente por HTTP no imprime nada.\n"
        . 'return ' . var_export($estado, true) . ";\n";

    // En Windows, despues de cualquier require/include el LOCK_EX deja de
    // funcionar ("Exclusive locks are not supported"), asi que se escribe
    // en un temporal y se renombra: el archivo nunca queda a medias.
    // Si el equipo bloquea la escritura en la carpeta del sitio (Defender
    // Controlled Folder Access), se usa el temporal del sistema.
    foreach (mon_estado_archivos() as $archivo) {
        $dir = dirname($archivo);
        if (!is_dir($dir)) {
            @mkdir($dir, 0777, true);
        }
        $tmp = $archivo . '.nuevo';
        $ok = @file_put_contents($tmp, $php);
        if ($ok !== false) {
            if (!@rename($tmp, $archivo)) {
                $ok = @file_put_contents($archivo, $php);
                @unlink($tmp);
            }
        }
        if ($ok !== false) {
            return true;
        }
    }
    mon_log('AVISO: no se pudo escribir el estado de alertas en ninguna ubicacion.');
    return false;
}
// Utilidades de tiempo
// ===========================================================================

function mon_minuto_de($time, $fecha)
{
    $t = (string) $time;
    if (strlen($t) < 16 || substr($t, 0, 10) !== $fecha) {
        return null;
    }
    $h = (int) substr($t, 11, 2);
    $m = (int) substr($t, 14, 2);
    return $h * 60 + $m;
}

function mon_hhmm($min)
{
    $min = (int) $min;
    return sprintf('%02d:%02d', (int) floor($min / 60), $min % 60);
}

function mon_fecha_legible($fecha)
{
    $p = explode('-', (string) $fecha);
    if (count($p) !== 3) {
        return $fecha;
    }
    return $p[2] . '/' . $p[1] . '/' . $p[0];
}

// ===========================================================================
// Mensajes
// ===========================================================================

/** Linea "Ultima lectura" compartida (si no hay lectura, lo dice). */
function mon_linea_ultima($min, $minuto)
{
    if ($min === null) {
        return 'Sin lecturas de hoy' . "\n";
    }
    $rezago = max(0, $minuto - $min);
    return 'Ultima lectura: ' . mon_hhmm($min) . ' (' . $rezago . ' min sin contestar)' . "\n";
}

function mon_msg_alerta($n, $fecha, $min, $minuto, $mwh, $umbral, $prefijo)
{
    return '<b>' . $prefijo . ' &#9888;&#65039; SIN COMUNICACION - MEGA #' . $n . '</b>' . "\n"
        . mon_fecha_legible($fecha) . ' ' . mon_hhmm($minuto) . "\n"
        . mon_linea_ultima($min, $minuto)
        . 'Acumulado de hoy: ' . number_format($mwh, 2) . ' MWh' . "\n"
        . 'Horario solar 06:00 a 19:30 - umbral ' . (int) $umbral . ' min';
}

function mon_msg_recuperada($n, $fecha, $desde, $hasta, $mwh, $prefijo)
{
    $duracion = max(0, $hasta - $desde);
    return '<b>' . $prefijo . ' &#9989; RECUPERADA - MEGA #' . $n . '</b>' . "\n"
        . mon_fecha_legible($fecha) . ' ' . mon_hhmm($hasta) . "\n"
        . 'Estuvo sin comunicacion ' . $duracion . ' min (' . mon_hhmm($desde) . ' a ' . mon_hhmm($hasta) . ')' . "\n"
        . 'Acumulado de hoy: ' . number_format($mwh, 2) . ' MWh';
}

function mon_msg_recordatorio($n, $fecha, $min, $minuto, $mwh, $prefijo)
{
    $silencio = ($min === null) ? 'Sin lecturas de hoy' : mon_hhmm($min);
    $rezago = ($min === null) ? '' : ' (desde las ' . mon_hhmm($min) . ')';
    return '<b>' . $prefijo . ' &#8987; SIGUE SIN COMUNICACION - MEGA #' . $n . '</b>' . "\n"
        . mon_fecha_legible($fecha) . ' ' . mon_hhmm($minuto) . "\n"
        . 'Ultima lectura: ' . $silencio . $rezago . "\n"
        . 'Acumulado de hoy: ' . number_format($mwh, 2) . ' MWh';
}

function mon_msg_sindatos($n, $fecha, $minuto, $prefijo)
{
    return '<b>' . $prefijo . ' &#128270; SIN DATOS - MEGA #' . $n . '</b>' . "\n"
        . mon_fecha_legible($fecha) . ' ' . mon_hhmm($minuto) . "\n"
        . 'Esa mega no devolvio lecturas mientras las demas si reportan.';
}

function mon_msg_planta($fecha, $minPlanta, $minuto, $prefijo, $sinLecturas = false)
{
    $silencio = max(0, $minuto - $minPlanta);
    $linea = $sinLecturas
        ? 'Ninguna de las 21 megas reporta lecturas desde antes de las ' . mon_hhmm($minPlanta)
        : 'Ninguna de las 21 megas genera desde las ' . mon_hhmm($minPlanta);
    return '<b>' . $prefijo . ' &#128680; PLANTA SIN COMUNICACION</b>' . "\n"
        . mon_fecha_legible($fecha) . ' ' . mon_hhmm($minuto) . "\n"
        . $linea . ' (' . $silencio . ' min)' . "\n"
        . 'Revisa el enlace de comunicacion de la central.';
}

function mon_msg_planta_recuperada($fecha, $minuto, $prefijo)
{
    return '<b>' . $prefijo . ' &#9989; PLANTA RECUPERADA</b>' . "\n"
        . mon_fecha_legible($fecha) . ' ' . mon_hhmm($minuto) . "\n"
        . 'Las 21 megas volvieron a reportar.';
}

function mon_msg_prueba($cfg)
{
    return '<b>' . $cfg['prefijo'] . ' &#9989; Alertas configuradas correctamente</b>' . "\n"
        . 'Monitor de las 21 megas activo cada 5 min.' . "\n"
        . 'Horario solar 06:00 a 19:30.';
}

// ===========================================================================
// Medidores (mismos IDs que src/lib/grafica21megas.js)
// ===========================================================================

function mon_mega_ids()
{
    return array(
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURoPlIMgd9PF_hdg9svnATlk',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURpXm2c-VQBeK_s05Wb4IqGL',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURr9lsFj1WUCyxscRAMrzD9T',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURrgUNTYRX9XOSJXKUVKmVM9',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURr95Wg81Un44wKngWWnLb3Q',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURq-Bby7KqfdJ1nMZc3cbaI4',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURor5FX_1QZk-EQYiSzeHFif',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURq7bpgzxPAnMXXTKGX9e3ON',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURoNJXkC2IuQCeKr5Wvm8PH_',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURpfCDdXqBWi_kTt-HlLH517',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURqCNz8NP9-wQiPRi-l2LyKw',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURqB55FNn8_wITSmcmyUhE1p',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURqZV8klUt1yARO0rKz7AFu0',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURocRDqTjJCnBYVDbrBDqJdf',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURrjntPx7ZCPgdM4QI3n4RCw',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURo8j4evZ58OKsj-Lktb28e0',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURrNZfknBsxoibC-9dZ6o3gE',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURoZA6xFeZZh72NyKtGvj_oa',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURoMjZLEgvi7noC0H19YfLVL',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURrvepQJPEBaKXzNScqK_J_R',
        '1yhkHn92S_uK8n65m9mfVLpgeX7vuCn-3NzLrz1cURqcb6WDHglD-W7OyNJZ6xfQ',
    );
}

// ===========================================================================
// Programa principal
// ===========================================================================

$cfg = mon_config();
$esCli = (php_sapi_name() === 'cli');
$modo = '';

if ($esCli) {
    if (isset($argv[1])) {
        $modo = strtolower((string) $argv[1]);
    }
} else {
    $clave = isset($_GET['clave']) ? (string) $_GET['clave'] : '';
    $esperada = (string) $cfg['secreto'];
    if ($esperada === '' || !mon_igual($esperada, $clave)) {
        mon_out('Prohibido.', 403);
    }
    if (isset($argv) && is_array($argv) && isset($argv[1])) {
        $modo = strtolower((string) $argv[1]);
    }
    if ($modo === '' && isset($_GET['modo'])) {
        $modo = strtolower((string) $_GET['modo']);
    }
    if ($modo === '' && isset($_GET['probar'])) {
        $modo = 'probar';
    }
    if ($modo === '' && isset($_GET['chatid'])) {
        $modo = 'chatid';
    }
    if ($modo === '' && isset($_GET['estado'])) {
        $modo = 'estado';
    }
}

// --- Modos de prueba -------------------------------------------------------
if ($modo === 'chatid') {
    if ((string) $cfg['telegram_bot_token'] === '') {
        mon_out('Falta telegram_bot_token en alertas.config.php', 500);
    }
    $ids = mon_telegram_chat_id($cfg);
    mon_out($ids === ''
        ? 'Sin mensajes todavia: escribe algo a tu bot y vuelve a entrar.'
        : 'chat_id: ' . $ids . "\nCopia este valor en telegram_chat_id.");
}

if ($modo === 'estado') {
    $fecha = date('Y-m-d');
    $e = mon_leer_estado($fecha);
    $lineas = array('fecha: ' . $e['fecha']);
    if (empty($e['megas'])) {
        $lineas[] = 'sin megas en falla registradas';
    }
    foreach ($e['megas'] as $n => $m) {
        $lineas[] = 'mega #' . $n . ': ' . $m['estado']
            . ($m['desde'] > 0 ? ' desde ' . mon_hhmm($m['desde']) : '');
    }
    $lineas[] = 'planta: ' . $e['planta']['estado'];
    mon_out(implode("\n", $lineas));
}

if ($modo === 'probar') {
    if ((string) $cfg['telegram_bot_token'] === '' || (string) $cfg['telegram_chat_id'] === '') {
        mon_out('Faltan telegram_bot_token o telegram_chat_id en alertas.config.php', 500);
    }
    if (mon_telegram_enviar($cfg, mon_msg_prueba($cfg))) {
        mon_out('Mensaje de prueba enviado. Revisa Telegram.');
    }
    mon_out('Telegram rechazo el mensaje: revisa el token y el chat_id.', 500);
}

// --- Vigilancia normal -----------------------------------------------------
$dry = ($modo === 'dry' || $modo === 'simulacro');
if (empty($cfg['habilitado']) && !$dry) {
    mon_out('Alertas deshabilitadas (habilitado = false en alertas.config.php).');
}
if (!$dry && empty($cfg['simular_envio'])
    && ((string) $cfg['telegram_bot_token'] === '' || (string) $cfg['telegram_chat_id'] === '')) {
    mon_out('Falta configurar Telegram: copia alertas.config.example.php como alertas.config.php.', 500);
}

$token = mon_token();
if ($token === '') {
    mon_out('Token de la API IUSASOL no configurado (falta api/token.config.php).', 500);
}

// 1) Fecha y hora segun el SERVIDOR de la API (no el del reloj local).
$r = mon_api('Server/date', array(), $token, 20);
$datos = json_decode($r[1], true);
$ahoraIso = (is_array($datos) && isset($datos['server']['date'])) ? (string) $datos['server']['date'] : '';
if ($ahoraIso === '' || strlen($ahoraIso) < 16) {
    // Sin hora fiable no se evalua nada (asi no se mandan falsos avisos).
    mon_log('No se pudo obtener Server/date (HTTP ' . $r[0] . '). Se omite esta corrida.');
    mon_out('sin hora del servidor');
}
$fecha = substr($ahoraIso, 0, 10);
$minuto = ((int) substr($ahoraIso, 11, 2)) * 60 + (int) substr($ahoraIso, 14, 2);

$estado = mon_leer_estado($fecha);
$prevMegas = $estado['megas'];
$prevPlanta = $estado['planta'];

// 2) Fuera del horario solar NO se juzga (no hay radiacion: nadie genera).
//    Solo se sigue corriendo si quedo algo en falla, para poder mandar el
//    aviso de RECUPERADA en cuanto vuelva; si no hay nada pendiente ni se
//    gastan llamadas a la API.
$enVentana = ($minuto >= (int) $cfg['inicio_solar'] && $minuto <= (int) $cfg['fin_solar']);
$pendiente = ($prevPlanta['estado'] === 'sin-comunicacion');
foreach ($prevMegas as $pm) {
    if (isset($pm['estado']) && $pm['estado'] === 'sin-comunicacion') {
        $pendiente = true;
    }
}
if (!$enVentana && !$pendiente) {
    mon_log('Fuera del horario solar (' . mon_hhmm($minuto) . '). Nada que vigilar.');
    mon_out('fuera del horario solar');
}

// 3) Descarga de las 21 megas.
$ids = mon_mega_ids();
$crudos = mon_descargar_perfiles($ids, $fecha, $token);
$okTotal = 0;
foreach ($crudos as $c) {
    if ($c['ok']) {
        $okTotal++;
    }
}
if ($okTotal === 0) {
    // La API no contesto: no hay nada confiable, no se toca el estado.
    mon_log('La API no devolvio perfiles (HTTP ' . $crudos[0]['status'] . '). Se omite esta corrida.');
    mon_out('sin datos de la API');
}

// 4) Resumen por mega + curva de la planta.
$porMega = array();
$porTiempo = array();
$hayLecturas = false;
$minPlanta = null;

for ($i = 0; $i < count($ids); $i++) {
    $n = $i + 1;
    $c = $crudos[$i];
    if (!$c['ok']) {
        $porMega[$n] = array('estado' => 'sin-evaluar', 'mwh' => 0.0, 'min' => null);
        continue;
    }
    $kwh = 0.0;
    $ultimo = null;
    $puntos = 0;
    foreach ($c['profiles'] as $p) {
        if (!isset($p['time'])) {
            continue;
        }
        $t = (string) $p['time'];
        if (substr($t, 0, 10) !== $fecha) {
            continue;
        }
        $v = 0.0;
        if (isset($p['channels']) && isset($p['channels'][0])) {
            $v = (float) $p['channels'][0];
        }
        $kwh += $v;
        $puntos++;
        $m = mon_minuto_de($t, $fecha);
        if ($m !== null && $v > 0 && ($ultimo === null || $m > $ultimo)) {
            $ultimo = $m;
        }
        if (!isset($porTiempo[$t])) {
            $porTiempo[$t] = 0.0;
        }
        $porTiempo[$t] += $v;
    }
    if ($ultimo !== null) {
        $hayLecturas = true;
        if ($minPlanta === null || $ultimo > $minPlanta) {
            $minPlanta = $ultimo;
        }
    }
    $porMega[$n] = array(
        'estado' => ($puntos > 0 ? 'ok' : 'sin-datos'),
        'mwh' => $kwh / 1000,
        'min' => $ultimo,
        'puntos' => $puntos,
    );
}

// 5) Umbral adaptativo: que tanto esta entregando la planta AHORA.
$pico = 0.0;
$sumaReciente = 0.0;
$nReciente = 0;
foreach ($porTiempo as $t => $v) {
    $m = mon_minuto_de($t, $fecha);
    if ($m === null || $m > $minuto) {
        continue;
    }
    if ($v > $pico) {
        $pico = $v;
    }
    if ($m > $minuto - 15) {
        $sumaReciente += $v;
        $nReciente++;
    }
}
$razon = ($pico > 0 && $nReciente > 0) ? ($sumaReciente / $nReciente) / $pico : 0.0;
if ($razon >= 0.25) {
    $umbral = (int) $cfg['umbral_estricto_min'];
} elseif ($razon >= 0.02) {
    $umbral = (int) $cfg['umbral_medio_min'];
} else {
    $umbral = (int) $cfg['umbral_amplio_min'];
}

// 6) Estado deseado de cada mega (misma regla que la pagina /resumen).
$gracia = (int) $cfg['gracia_amanecer'];
$diaArrancado = ($minuto >= $gracia);
$deseado = array();
foreach ($porMega as $n => $m) {
    if ($m['estado'] === 'sin-evaluar') {
        $deseado[$n] = 'sin-evaluar';
        continue;
    }
    if ((int) $m['puntos'] === 0) {
        // La API no devolvio puntos para esa mega.
        $deseado[$n] = 'sin-datos';
    } elseif ($m['mwh'] <= 0 && $hayLecturas && $diaArrancado) {
        // La planta genero y esta mega acumula 0: no llego nada de ella.
        $deseado[$n] = 'sin-comunicacion';
    } elseif ($m['mwh'] <= 0) {
        // Aun no genera (amanecer) o nadie genero todavia.
        $deseado[$n] = 'en-cero';
    } elseif ($minPlanta !== null && $m['min'] !== null
        && ($minPlanta - $m['min']) > $umbral) {
        // Rezago contra la ultima generacion de la planta: no contesta.
        $deseado[$n] = 'sin-comunicacion';
    } else {
        $deseado[$n] = 'ok';
    }
}

// 7) Comparar contra el estado anterior y avisar SOLO los cambios.
$nuevoMegas = array();
$nuevas = array();
$recuperadas = array();

foreach ($deseado as $n => $d) {
    if ($d === 'sin-evaluar') {
        // Fallo puntual de la API para esa mega: no se juzga, no se toca.
        $nuevoMegas[$n] = isset($prevMegas[$n])
            ? $prevMegas[$n]
            : array('estado' => 'ok', 'desde' => 0, 'ultimo_aviso' => 0);
        continue;
    }
    $prev = isset($prevMegas[$n])
        ? $prevMegas[$n]
        : array('estado' => 'ok', 'desde' => 0, 'ultimo_aviso' => 0);
    $prevEstado = $prev['estado'];
    // Una mega que no devolvio puntos solo se considera falla si las
    // demas si reportan (si nadie reporta, eso es tema de la planta).
    $esFallo = ($d === 'sin-comunicacion')
        || ($d === 'sin-datos' && $hayLecturas);
    $prevFallo = ($prevEstado === 'sin-comunicacion' || $prevEstado === 'sin-datos');
    $mwh = $porMega[$n]['mwh'];
    $min = $porMega[$n]['min'];
    $texto = null;
    $desde = $prev['desde'];
    $aviso = $prev['ultimo_aviso'];

    if ($esFallo && !$prevFallo) {
        if (!$enVentana) {
            // Fuera del horario solar no se juzga: se conserva el estado
            // anterior para no marcar fallas de noche.
            $nuevoMegas[$n] = $prev;
            continue;
        }
        $texto = ($d === 'sin-comunicacion')
            ? mon_msg_alerta($n, $fecha, $min, $minuto, $mwh, $umbral, $cfg['prefijo'])
            : mon_msg_sindatos($n, $fecha, $minuto, $cfg['prefijo']);
        $desde = $minuto; // minutos segun el reloj de la API
        $aviso = time();  // epoch solo para medir el intervalo de reaviso
        $nuevas[] = $n;
    } elseif ($esFallo) {
        $repetir = (int) $cfg['repetir_min'];
        if ($enVentana && $repetir > 0 && time() - (int) $aviso >= $repetir * 60) {
            $texto = ($d === 'sin-comunicacion')
                ? mon_msg_recordatorio($n, $fecha, $min, $minuto, $mwh, $cfg['prefijo'])
                : mon_msg_sindatos($n, $fecha, $minuto, $cfg['prefijo']);
            $aviso = time();
        }
    } elseif (!$esFallo && $prevFallo) {
        $texto = mon_msg_recuperada(
            $n,
            $fecha,
            ($desde > 0 ? (int) $desde : $minuto),
            $minuto,
            $mwh,
            $cfg['prefijo']
        );
        $recuperadas[] = $n;
        $desde = 0;
        $aviso = 0;
    } else {
        $desde = 0;
        $aviso = 0;
    }

    if ($texto === null || mon_enviar($cfg, $texto, $dry)) {
        $nuevoMegas[$n] = array('estado' => $d, 'desde' => $desde, 'ultimo_aviso' => $aviso);
    } else {
        // Fallo al enviar: se conserva el estado anterior para reintentar.
        $nuevoMegas[$n] = $prev;
    }
}

// 8) Alerta de planta completa (la ENTERA dejo de reportar/generar).
$nuevaPlanta = $prevPlanta;
$silencio = null;
$desdePlanta = 0;
if ($hayLecturas && $minPlanta !== null) {
    $silencio = max(0, $minuto - $minPlanta);
    $desdePlanta = $minPlanta;
} elseif (!$hayLecturas && $diaArrancado) {
    // Nadie devolvio ni un 0 con lectura: silencio total de la central.
    $silencio = max(0, $minuto - $gracia);
    $desdePlanta = $gracia;
}
$nucleo = ($minuto >= 480 && $minuto <= 1020); // 08:00 a 17:00
$plantaFallo = (!empty($cfg['alerta_planta']) && $enVentana && $nucleo
    && $silencio !== null && $silencio > 45 && $razon < 0.02);
$prevPlantaFallo = ($prevPlanta['estado'] === 'sin-comunicacion');
$textoPlanta = null;

if ($plantaFallo && !$prevPlantaFallo) {
    $textoPlanta = mon_msg_planta($fecha, $desdePlanta, $minuto, $cfg['prefijo'], !$hayLecturas);
    $nuevaPlanta = array('estado' => 'sin-comunicacion', 'desde' => $minuto, 'ultimo_aviso' => time());
} elseif ($plantaFallo) {
    $repetir = (int) $cfg['repetir_min'];
    if ($repetir > 0 && time() - (int) $prevPlanta['ultimo_aviso'] >= $repetir * 60) {
        $textoPlanta = mon_msg_planta($fecha, $desdePlanta, $minuto, $cfg['prefijo'], !$hayLecturas);
        $nuevaPlanta = array(
            'estado' => 'sin-comunicacion',
            'desde' => (int) $prevPlanta['desde'],
            'ultimo_aviso' => time(),
        );
    } else {
        $nuevaPlanta = $prevPlanta;
    }
} elseif ($prevPlantaFallo) {
    $textoPlanta = mon_msg_planta_recuperada($fecha, $minuto, $cfg['prefijo']);
    $nuevaPlanta = array('estado' => 'ok', 'desde' => 0, 'ultimo_aviso' => 0);
} else {
    $nuevaPlanta = array('estado' => 'ok', 'desde' => 0, 'ultimo_aviso' => 0);
}

if ($textoPlanta !== null && !mon_enviar($cfg, $textoPlanta, $dry)) {
    // Fallo al enviar: se conserva el estado anterior para reintentar.
    $nuevaPlanta = $prevPlanta;
}

if ($dry) {
    // Simulacro: no se guarda nada, solo se reporta lo que se detectaria.
    $lineas = array('DRY ' . mon_hhmm($minuto));
    foreach ($deseado as $n => $d) {
        $lineas[] = '  mega #' . $n . ': ' . $d;
    }
    $lineas[] = '  planta: ' . ($plantaFallo ? 'sin-comunicacion' : 'ok')
        . ($silencio === null ? '' : ' (silencio ' . $silencio . ' min)')
        . ' | umbral ' . $umbral . ' min (razon ' . round($razon, 3) . ')';
    mon_out(implode("\n", $lineas));
}

$estado['megas'] = $nuevoMegas;
$estado['planta'] = $nuevaPlanta;
$estado['fecha'] = $fecha;
mon_escribir_estado($estado);

$enFalla = array();
foreach ($nuevoMegas as $n => $m) {
    if ($m['estado'] === 'sin-comunicacion' || $m['estado'] === 'sin-datos') {
        $enFalla[] = '#' . $n;
    }
}

$resumen = 'corrida ' . mon_hhmm($minuto)
    . ' | megas evaluadas ' . ($okTotal) . '/' . count($ids)
    . ' | umbral ' . $umbral . ' min (razon ' . round($razon, 3) . ')'
    . ($nuevas ? ' | NUEVAS: ' . implode(',', $nuevas) : '')
    . ($recuperadas ? ' | RECUPERADAS: ' . implode(',', $recuperadas) : '')
    . ($enFalla ? ' | en falla: ' . implode(',', $enFalla) : ' | sin fallas');
mon_log($resumen);
mon_out($resumen);
