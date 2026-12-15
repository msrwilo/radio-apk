package com.lafortalezaceramica.radio;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

// Complemento «Actualizador» (etapa U, 3 dic 2026): la APK se actualiza sola desde las versiones `apk-<n>` de GitHub.
// Del lado web lo usa actualizar.js. Android siempre pide un toque para instalar; eso no se puede saltar sin root.
// Diseño: WIKI de la radio, radio-backend.md §6 y radio-trd.md §9.
@CapacitorPlugin(name = "Actualizador")
public class ActualizadorPlugin extends Plugin {

    @PluginMethod
    public void version(PluginCall call) {
        try {
            PackageInfo p = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            long codigo = Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
            JSObject o = new JSObject();
            o.put("codigo", codigo);
            o.put("nombre", p.versionName);
            call.resolve(o);
        } catch (Exception e) {
            call.reject("No pude leer la versión de la app");
        }
    }

    // versionDe({ paquete }) → { codigo }; 0 si no esta instalado. Solo se permite preguntar por el launcher del coche.
    @PluginMethod
    public void versionDe(PluginCall call) {
        String paquete = call.getString("paquete", "");
        JSObject o = new JSObject();
        long codigo = 0;
        if ("com.lafortalezaceramica.launcher".equals(paquete)) {
            try {
                PackageInfo p = getContext().getPackageManager().getPackageInfo(paquete, 0);
                codigo = Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
            } catch (Exception e) {
                codigo = 0;
            }
        }
        o.put("codigo", codigo);
        call.resolve(o);
    }

    private File carpeta() {
        File d = new File(getContext().getCacheDir(), "actualizacion");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) md.update(b, 0, n);
        }
        StringBuilder s = new StringBuilder();
        for (byte x : md.digest()) s.append(String.format("%02x", x));
        return s.toString();
    }

    // descargar({ url, sha256, nombre }) → { ruta }. Si ya estaba bajada y su SHA-256 coincide, no la vuelve a bajar.
    @PluginMethod
    public void descargar(PluginCall call) {
        final String url = call.getString("url");
        final String esperado = call.getString("sha256", "").toLowerCase();
        final String nombre = call.getString("nombre", "radio.apk").replaceAll("[^A-Za-z0-9._-]", "_");
        if (url == null || !url.startsWith("https://") || esperado.length() != 64) {
            call.reject("Faltan la dirección o el SHA-256");
            return;
        }
        new Thread(() -> {
            File destino = new File(carpeta(), nombre);
            File parcial = new File(carpeta(), nombre + ".parcial");
            try {
                if (destino.exists() && sha256(destino).equals(esperado)) {
                    JSObject o = new JSObject();
                    o.put("ruta", destino.getAbsolutePath());
                    call.resolve(o);
                    return;
                }
                HttpURLConnection c = null;
                URL u = new URL(url);
                // GitHub redirige a su almacenamiento: se siguen hasta 5 saltos, solo por https.
                for (int i = 0; i < 5; i++) {
                    c = (HttpURLConnection) u.openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(30000);
                    c.setRequestProperty("User-Agent", "LaFortalezaRadio");
                    int r = c.getResponseCode();
                    if (r >= 300 && r < 400) {
                        String loc = c.getHeaderField("Location");
                        c.disconnect();
                        if (loc == null || !loc.startsWith("https://")) throw new Exception("redirección no válida");
                        u = new URL(loc);
                        continue;
                    }
                    if (r != 200) throw new Exception("GitHub respondió " + r);
                    break;
                }
                long total = c.getContentLengthLong();
                long bajado = 0;
                long ultimo = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(parcial)) {
                    byte[] b = new byte[65536];
                    int n;
                    while ((n = in.read(b)) > 0) {
                        out.write(b, 0, n);
                        bajado += n;
                        long t = System.currentTimeMillis();
                        if (t - ultimo > 400) {
                            ultimo = t;
                            JSObject a = new JSObject();
                            a.put("bajado", bajado);
                            a.put("total", total);
                            notifyListeners("avance", a);
                        }
                    }
                } finally {
                    c.disconnect();
                }
                String real = sha256(parcial);
                if (!real.equals(esperado)) {
                    parcial.delete();
                    call.reject("La APK bajada no coincide con su SHA-256");
                    return;
                }
                if (destino.exists()) destino.delete();
                if (!parcial.renameTo(destino)) throw new Exception("no pude guardar la APK");
                JSObject o = new JSObject();
                o.put("ruta", destino.getAbsolutePath());
                call.resolve(o);
            } catch (Exception e) {
                parcial.delete();
                call.reject("No pude bajar la versión nueva: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void puedeInstalar(PluginCall call) {
        JSObject o = new JSObject();
        o.put("permitido", Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(o);
    }

    // Abre el ajuste «Instalar apps desconocidas» de esta app; al volver dice si ya se permitió.
    @PluginMethod
    public void abrirPermiso(PluginCall call) {
        if (Build.VERSION.SDK_INT < 26) {
            puedeInstalar(call);
            return;
        }
        Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
        startActivityForResult(call, i, "alVolverDelPermiso");
    }

    @ActivityCallback
    private void alVolverDelPermiso(PluginCall call, ActivityResult r) {
        if (call == null) return;
        puedeInstalar(call);
    }

    // instalar({ ruta }): abre la ventana de Android «¿Actualizar esta app?». Solo acepta archivos de su propia carpeta.
    @PluginMethod
    public void instalar(PluginCall call) {
        String ruta = call.getString("ruta");
        File f = ruta == null ? null : new File(ruta);
        try {
            if (f == null || !f.exists() || !f.getCanonicalPath().startsWith(carpeta().getCanonicalPath())) {
                call.reject("No encuentro la APK bajada");
                return;
            }
            Uri u = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(u, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Android no abrió el instalador: " + e.getMessage());
        }
    }
}
