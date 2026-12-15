package com.lafortalezaceramica.radio;

import android.content.Intent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Alduin (15 dic 2026): el sistema del coche no deja a otras apps capturar el audio que suena.
// La radio ya lo analiza con Web Audio, asi que le pasa el espectro al launcher con un broadcast
// dirigido solo a su paquete. Si el launcher no esta instalado, el aviso no llega a nadie.
@CapacitorPlugin(name = "Espectro")
public class EspectroPlugin extends Plugin {
    @PluginMethod
    public void enviar(PluginCall call) {
        Intent i = new Intent("com.lafortalezaceramica.ESPECTRO");
        i.setPackage("com.lafortalezaceramica.launcher");
        i.putExtra("sr", call.getInt("sr", 44100));
        i.putExtra("mags", call.getString("mags", ""));
        getContext().sendBroadcast(i);
        call.resolve();
    }

    // Ajustes de visuales (cambio automatico, orden aleatorio, calidad) para que el launcher los siga
    @PluginMethod
    public void ajustes(PluginCall call) {
        Intent i = new Intent("com.lafortalezaceramica.ESPECTRO_AJUSTES");
        i.setPackage("com.lafortalezaceramica.launcher");
        i.putExtra("auto", call.getInt("auto", 0));
        i.putExtra("random", call.getInt("random", 0));
        i.putExtra("quality", call.getString("quality", "auto"));
        getContext().sendBroadcast(i);
        call.resolve();
    }
}
