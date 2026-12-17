package com.lafortalezaceramica.launcher;

import android.app.Notification;
import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.Icon;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Escucha de notificaciones. Hace dos cosas:
 * 1) Android solo deja leer las sesiones de audio activas a quien es "escucha de notificaciones".
 *    Se activa una vez con: cmd notification allow_listener com.lafortalezaceramica.launcher/.MediaListener
 * 2) Avisos de giro de Google Maps: el aviso emergente del sistema de esta unidad pone TODA la
 *    pantalla en negro. Se apaga (heads_up_notifications_enabled=0) y aqui se dibuja una tarjeta
 *    propia, semitransparente, arriba a la izquierda, que se quita sola a los 6 s.
 *    Necesita: appops set com.lafortalezaceramica.launcher SYSTEM_ALERT_WINDOW allow
 */
public class MediaListener extends NotificationListenerService {
    private static final String MAPS = "com.google.android.apps.maps";
    private final Handler h = new Handler(Looper.getMainLooper());
    private WindowManager wm;
    private View tarjeta;
    private String ultimoTexto = "";
    private String ultimaCalle = "";
    private int ultimoNivel = -1;
    private final Runnable quitar = this::quitarTarjeta;

    @Override public void onListenerConnected() {
        try { Settings.Global.putInt(getContentResolver(), "heads_up_notifications_enabled", 0); } catch (Exception ignored) { }
    }

    @Override public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null || !MAPS.equals(sbn.getPackageName())) return;
        Notification n = sbn.getNotification();
        if (n == null || !Notification.CATEGORY_NAVIGATION.equals(n.category)) return;
        CharSequence t = n.extras.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence x = n.extras.getCharSequence(Notification.EXTRA_TEXT);
        String titulo = t == null ? "" : t.toString();
        String texto = x == null ? "" : x.toString();
        // Avisar cuando cambia la maniobra (otra calle/instruccion) o la distancia cruza 500, 200 o 100 m.
        int metros = metros(titulo);
        int nivel = metros < 0 ? -1 : metros <= 100 ? 3 : metros <= 200 ? 2 : metros <= 500 ? 1 : 0;
        boolean cambioCalle = !texto.equals(ultimaCalle);
        boolean cruzo = nivel > ultimoNivel && ultimoNivel >= 0;
        ultimaCalle = texto;
        if (cambioCalle) ultimoNivel = nivel; else if (nivel > ultimoNivel) ultimoNivel = nivel;
        if (!(cambioCalle || cruzo)) return;
        if ((titulo + texto).equals(ultimoTexto)) return;
        ultimoTexto = titulo + texto;
        final Icon icono = n.getLargeIcon() != null ? n.getLargeIcon() : n.getSmallIcon();
        final String tt = titulo, tx = texto;
        h.post(() -> mostrar(tt, tx, icono));
    }

    private static int metros(String s) {
        try {
            String d = s.toLowerCase().replace(",", ".");
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("([0-9]+(?:\\.[0-9]+)?)\\s*(km|m)\\b").matcher(d);
            if (!m.find()) return -1;
            double v = Double.parseDouble(m.group(1));
            return (int) ("km".equals(m.group(2)) ? v * 1000 : v);
        } catch (Exception e) { return -1; }
    }

    private void mostrar(String titulo, String texto, Icon icono) {
        try {
            if (!Settings.canDrawOverlays(this)) return;
            quitarTarjeta();
            if (wm == null) wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
            float d = getResources().getDisplayMetrics().density;
            LinearLayout fila = new LinearLayout(this);
            fila.setOrientation(LinearLayout.HORIZONTAL);
            fila.setGravity(Gravity.CENTER_VERTICAL);
            int p = (int) (14 * d);
            fila.setPadding(p, (int) (10 * d), p, (int) (10 * d));
            GradientDrawable fondo = new GradientDrawable();
            fondo.setColor(0xD8043B3D); // verde azulado de Maps, ~85% opaco
            fondo.setCornerRadius(14 * d);
            fila.setBackground(fondo);
            if (icono != null) {
                ImageView im = new ImageView(this);
                im.setImageIcon(icono);
                im.setColorFilter(Color.WHITE);
                fila.addView(im, new LinearLayout.LayoutParams((int) (44 * d), (int) (44 * d)));
            }
            LinearLayout col = new LinearLayout(this);
            col.setOrientation(LinearLayout.VERTICAL);
            col.setPadding((int) (12 * d), 0, 0, 0);
            TextView a = new TextView(this);
            a.setText(titulo); a.setTextColor(Color.WHITE); a.setTextSize(22); a.setTypeface(Typeface.DEFAULT_BOLD);
            TextView b = new TextView(this);
            b.setText(texto); b.setTextColor(0xFFE0F0F0); b.setTextSize(16); b.setMaxLines(2);
            col.addView(a); col.addView(b);
            fila.addView(col);
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                (int) (520 * d), WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                    | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.TOP | Gravity.START;
            lp.x = (int) (12 * d);
            lp.y = (int) (84 * d / 1.0f * 0.5f);
            wm.addView(fila, lp);
            tarjeta = fila;
            h.removeCallbacks(quitar);
            h.postDelayed(quitar, 6000);
        } catch (Exception ignored) { }
    }

    private void quitarTarjeta() {
        if (tarjeta != null && wm != null) {
            try { wm.removeView(tarjeta); } catch (Exception ignored) { }
        }
        tarjeta = null;
    }
}
