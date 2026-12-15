package com.lafortalezaceramica.launcher;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Actualizacion del launcher desde las versiones «launcher-N» de GitHub (msrwilo/radio-apk, repositorio publico).
 * Avisa con un boton en el dock cuando hay una mas nueva; al tocarlo baja la APK y abre el instalador de Android
 * (siempre pide un toque de confirmacion). La APK se firma siempre con la misma llave, asi que se instala encima.
 */
public class ActualizadorLauncher {

    public interface Aviso {
        void hayVersion(int numero);
        void mensaje(String texto);
    }

    private static final String API = "https://api.github.com/repos/msrwilo/radio-apk/releases?per_page=20";

    private final Activity actividad;
    private final Aviso aviso;
    private int numeroNuevo = 0;
    private String urlNueva = null;
    private String sha256Nuevo = null;
    private long ultimaRevision = 0;
    private boolean bajando = false;

    public ActualizadorLauncher(Activity actividad, Aviso aviso) {
        this.actividad = actividad;
        this.aviso = aviso;
    }

    private int versionActual() {
        try {
            PackageInfo p = actividad.getPackageManager().getPackageInfo(actividad.getPackageName(), 0);
            return (int) (Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode);
        } catch (Exception e) {
            return 0;
        }
    }

    /** Revisa GitHub como mucho cada 20 minutos, sin bloquear la pantalla. */
    public void revisar() {
        long ahora = System.currentTimeMillis();
        if (ahora - ultimaRevision < 20 * 60 * 1000L) return;
        ultimaRevision = ahora;
        new Thread(() -> {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(API).openConnection();
                c.setConnectTimeout(10000);
                c.setReadTimeout(15000);
                c.setRequestProperty("User-Agent", "FortalezaLauncher");
                c.setRequestProperty("Accept", "application/vnd.github+json");
                int codigo = c.getResponseCode();
                android.util.Log.i("Actualizador", "GitHub respondio " + codigo);
                if (codigo != 200) return;
                StringBuilder sb = new StringBuilder();
                try (InputStream in = c.getInputStream()) {
                    byte[] b = new byte[8192];
                    int n;
                    while ((n = in.read(b)) > 0) sb.append(new String(b, 0, n, "UTF-8"));
                }
                JSONArray lista = new JSONArray(sb.toString());
                int mejor = 0;
                String url = null, sha = null;
                for (int i = 0; i < lista.length(); i++) {
                    JSONObject r = lista.getJSONObject(i);
                    String tag = r.optString("tag_name", "");
                    if (!tag.startsWith("launcher-")) continue;
                    int n = Integer.parseInt(tag.substring(9));
                    if (n <= mejor) continue;
                    JSONArray as = r.optJSONArray("assets");
                    if (as == null) continue;
                    for (int j = 0; j < as.length(); j++) {
                        JSONObject a = as.getJSONObject(j);
                        if (a.optString("name", "").endsWith(".apk")) {
                            mejor = n;
                            url = a.optString("browser_download_url", null);
                            String d = a.optString("digest", "");
                            sha = d.startsWith("sha256:") ? d.substring(7) : null;
                        }
                    }
                }
                if (mejor > versionActual() && url != null && url.startsWith("https://")) {
                    numeroNuevo = mejor;
                    urlNueva = url;
                    sha256Nuevo = sha;
                    final int m = mejor;
                    actividad.runOnUiThread(() -> aviso.hayVersion(m));
                }
            } catch (Exception e) {
                // sin internet o GitHub no contesta: se reintenta en la siguiente revision
                android.util.Log.w("Actualizador", "No se pudo revisar GitHub", e);
                ultimaRevision = 0;
            }
        }).start();
    }

    /** Boton «Actualizar»: baja la APK y abre el instalador. */
    public void instalar() {
        if (urlNueva == null || bajando) return;
        if (Build.VERSION.SDK_INT >= 26 && !actividad.getPackageManager().canRequestPackageInstalls()) {
            aviso.mensaje("Permite instalar apps desde el launcher y vuelve a tocar Actualizar");
            actividad.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + actividad.getPackageName())));
            return;
        }
        bajando = true;
        aviso.mensaje("Bajando la version " + numeroNuevo + "...");
        final String url = urlNueva, esperado = sha256Nuevo;
        new Thread(() -> {
            File dir = new File(actividad.getCacheDir(), "actualizacion");
            dir.mkdirs();
            File destino = new File(dir, "launcher.apk");
            try {
                URL u = new URL(url);
                HttpURLConnection c = null;
                for (int i = 0; i < 5; i++) {
                    c = (HttpURLConnection) u.openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(30000);
                    c.setRequestProperty("User-Agent", "FortalezaLauncher");
                    int r = c.getResponseCode();
                    if (r >= 300 && r < 400) {
                        String loc = c.getHeaderField("Location");
                        c.disconnect();
                        if (loc == null || !loc.startsWith("https://")) throw new Exception("redireccion no valida");
                        u = new URL(loc);
                        continue;
                    }
                    if (r != 200) throw new Exception("GitHub respondio " + r);
                    break;
                }
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(destino)) {
                    byte[] b = new byte[65536];
                    int n;
                    while ((n = in.read(b)) > 0) {
                        out.write(b, 0, n);
                        md.update(b, 0, n);
                    }
                } finally {
                    c.disconnect();
                }
                StringBuilder hex = new StringBuilder();
                for (byte x : md.digest()) hex.append(String.format("%02x", x));
                if (esperado != null && !esperado.equalsIgnoreCase(hex.toString())) {
                    destino.delete();
                    throw new Exception("la APK no coincide con su SHA-256");
                }
                Uri uri = FileProvider.getUriForFile(actividad, actividad.getPackageName() + ".fileprovider", destino);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                actividad.runOnUiThread(() -> actividad.startActivity(i));
            } catch (Exception e) {
                actividad.runOnUiThread(() -> aviso.mensaje("No pude actualizar: " + e.getMessage()));
            } finally {
                bajando = false;
            }
        }).start();
    }
}
