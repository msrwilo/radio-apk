package com.lafortalezaceramica.radio;

import android.app.Activity;
import android.view.View;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// La API web de pantalla completa (document.requestFullscreen) solo agranda
// el contenido de la página: la barra de estado y de navegación de Android
// se quedan encima. En la unidad del coche (Alduin) eso dejaba los botones
// táctiles del borde en un estado raro. Este complemento oculta o muestra
// de verdad esa barra, a la par del botón "fs" de app.js.
@CapacitorPlugin(name = "Pantalla")
public class PantallaPlugin extends Plugin {

    // Última petición de la página ("fs" o fullscreenchange). MainActivity la
    // vuelve a aplicar si Android reaparece la barra al recuperar el foco.
    private static volatile boolean activaActual = false;

    @PluginMethod
    public void completa(PluginCall call) {
        boolean activa = Boolean.TRUE.equals(call.getBoolean("activa", true));
        getActivity().runOnUiThread(() -> aplicar(getActivity(), activa));
        call.resolve();
    }

    static void reaplicar(Activity actividad) {
        if (activaActual) aplicar(actividad, true);
    }

    static void aplicar(Activity actividad, boolean activa) {
        activaActual = activa;
        View decor = actividad.getWindow().getDecorView();
        if (activa) {
            decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        } else {
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
    }
}
