package com.lafortalezaceramica.radio;

import android.Manifest;
import android.app.ActivityManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.Locale;

// Complemento «SegundoPlano» (29 dic 2026): permisos para que la música siga con la app atrás o la pantalla apagada.
//   estado()          → { bateria, restringida, avisos, fabricante, oculta }
//   pedirAvisos()     → permiso de notificaciones (Android 13+): sin él no se ve el control de reproducción
//   pedirBateria()    → ventana de Android «¿Permitir que la app siempre se ejecute en segundo plano?»
//   abrirFabricante() → ajuste propio de la marca (inicio automático en Xiaomi, etc.); si no existe, la ficha de la app
// Del lado web lo usa segundo-plano.js.
@CapacitorPlugin(
    name = "SegundoPlano",
    permissions = @Permission(alias = "avisos", strings = { Manifest.permission.POST_NOTIFICATIONS })
)
public class SegundoPlanoPlugin extends Plugin {

    // Pantallas de cada marca, en orden de preferencia. No son API pública: se prueban y, si fallan, se abre la ficha de la app.
    private static final String[][] XIAOMI = {
        { "com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity" }
    };
    private static final String[][] OPPO = {
        { "com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity" },
        { "com.oplus.battery", "com.oplus.startupapp.view.StartupAppListActivity" }
    };
    private static final String[][] COCHE = {
        { "com.qf.carsettings", "com.qf.carsettings.activity.FactoryBackgroundWhiteListActivity" }
    };

    private boolean bateriaLibre() {
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return pm == null || pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    private boolean restringida() {
        if (Build.VERSION.SDK_INT < 28) return false;
        ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
        return am != null && am.isBackgroundRestricted();
    }

    private String fabricante() {
        try {
            getContext().getPackageManager().getPackageInfo("com.qf.carsettings", 0);
            return "coche";
        } catch (Exception ignorada) { /* no es la pantalla del coche */ }
        String m = (Build.MANUFACTURER + " " + Build.BRAND).toLowerCase(Locale.ROOT);
        if (m.contains("xiaomi") || m.contains("redmi") || m.contains("poco")) return "xiaomi";
        if (m.contains("oppo") || m.contains("realme") || m.contains("oneplus")) return "oppo";
        return "";
    }

    private JSObject datos() {
        JSObject o = new JSObject();
        o.put("bateria", bateriaLibre());
        o.put("restringida", restringida());
        o.put("avisos", Build.VERSION.SDK_INT < 33 || getPermissionState("avisos") == PermissionState.GRANTED);
        o.put("fabricante", fabricante());
        // Abierta por el launcher del coche solo para que suene: no es momento de preguntar nada.
        o.put("oculta", getActivity() instanceof MainActivity && ((MainActivity) getActivity()).estaOculta());
        return o;
    }

    @PluginMethod
    public void estado(PluginCall call) {
        call.resolve(datos());
    }

    @PluginMethod
    public void pedirAvisos(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("avisos") == PermissionState.GRANTED) {
            call.resolve(datos());
            return;
        }
        requestPermissionForAlias("avisos", call, "alPedirAvisos");
    }

    @PermissionCallback
    private void alPedirAvisos(PluginCall call) {
        if (call != null) call.resolve(datos());
    }

    @PluginMethod
    public void pedirBateria(PluginCall call) {
        // Con el segundo plano prohibido a mano, la ventana de Android no basta: se quita en la ficha de la app.
        Intent i = restringida() ? ficha()
            : new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getContext().getPackageName()));
        abrir(call, i);
    }

    @PluginMethod
    public void abrirFabricante(PluginCall call) {
        String f = fabricante();
        String[][] pantallas = "xiaomi".equals(f) ? XIAOMI : "oppo".equals(f) ? OPPO : "coche".equals(f) ? COCHE : new String[0][];
        for (String[] p : pantallas) {
            try {
                startActivityForResult(call, new Intent().setComponent(new ComponentName(p[0], p[1])), "alVolver");
                return;
            } catch (Exception ignorada) { /* esta versión no la tiene o no deja abrirla */ }
        }
        abrir(call, ficha());
    }

    private Intent ficha() {
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
    }

    private void abrir(PluginCall call, Intent i) {
        try {
            startActivityForResult(call, i, "alVolver");
        } catch (Exception e) {
            try {
                startActivityForResult(call, ficha(), "alVolver");
            } catch (Exception e2) {
                call.reject("Este equipo no tiene ese ajuste");
            }
        }
    }

    @ActivityCallback
    private void alVolver(PluginCall call, ActivityResult r) {
        if (call != null) call.resolve(datos());
    }
}
