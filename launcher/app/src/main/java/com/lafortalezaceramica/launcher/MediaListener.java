package com.lafortalezaceramica.launcher;

import android.service.notification.NotificationListenerService;

/**
 * No hace nada por si mismo: Android solo deja leer las sesiones de audio activas
 * (que app suena, si esta en play o pausa) a quien es un "escucha de notificaciones".
 * Se activa una vez con: cmd notification allow_listener com.lafortalezaceramica.launcher/.MediaListener
 */
public class MediaListener extends NotificationListenerService {
}
