<?php
/**
 * Plantilla de configuracion de las ALERTAS por Telegram.
 *
 * Copia este archivo como alertas.config.php y coloca tus datos reales.
 * alertas.config.php esta excluido de git y se niega con 403 si se abre
 * directamente por HTTP (igual que token.config.php).
 *
 * Como conseguir el bot y el chat_id:
 *   1. En Telegram habla con @BotFather -> /newbot -> copia el TOKEN.
 *   2. Manda un mensaje a tu bot nuevo.
 *   3. Abre  https://api.telegram.org/bot<TOKEN>/getUpdates
 *      y busca "chat":{"id":123456789 -> ese es el CHAT_ID.
 *      (tambien puedes entrar a /api/monitoreo.php?clave=SECRETO&chatid=1
 *       y te lo imprime)
 */

// Se abre directamente (no via require desde monitoreo.php) -> 403.
if (
    isset($_SERVER['SCRIPT_FILENAME'])
    && realpath($_SERVER['SCRIPT_FILENAME']) !== false
    && realpath($_SERVER['SCRIPT_FILENAME']) === realpath(__FILE__)
) {
    http_response_code(403);
    exit;
}

return array(
    // --- Telegram -------------------------------------------------------
    'telegram_bot_token' => '',   // 123456:ABC-DEF...
    'telegram_chat_id'   => '',   // -1001234567890 o 123456789

    // --- Activacion -----------------------------------------------------
    'habilitado' => true,         // false = el monitor no manda nada
    'secreto'    => '',           // clave para llamarlo por URL (obligatoria
                                  // si NO se usa el Programador de tareas)

    // --- Regla de alerta (igual que la pagina /resumen) -----------------
    'inicio_solar'       => 360,  // 06:00  (minutos desde las 00:00)
    'fin_solar'          => 1170, // 19:30
    'gracia_amanecer'    => 450,  // 07:30: antes de eso un 0 no es falla
    'umbral_estricto_min'=> 15,   // planta a pleno: 15 min sin contestar
    'umbral_medio_min'   => 45,   // nubes / atardecer
    'umbral_amplio_min'  => 90,   // la planta ya paro de generar

    // --- Comportamiento -------------------------------------------------
    'repetir_min'     => 30,      // reavisa cada 30 min mientras siga caida
                                   // (0 = solo avisa al cambiar de estado)
    'alerta_planta'   => true,    // avisar si la planta ENTERA deja de
                                   // reportar mas de 45 min (08:00-17:00)
    'simular_envio'   => false,   // true = no manda nada por Telegram pero
                                  // el monitor corre completo (para calibrar)
    'prefijo'         => 'IUSASOL',
);
