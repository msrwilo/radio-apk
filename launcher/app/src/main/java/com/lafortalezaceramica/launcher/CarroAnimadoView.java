package com.lafortalezaceramica.launcher;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.util.AttributeSet;
import android.view.View;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.Enumeration;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * La escena del coche del launcher original: el coche de espaldas sobre la
 * carretera. No esta dibujada: son 13 imagenes (una fija y 12 cuadros con las
 * rayas corridas) que el launcher original cambia una tras otra. Aqui se hace
 * igual, con el mismo ritmo: parado se ve la fija; en marcha se ciclan los 12
 * cuadros y la velocidad solo acorta el tiempo entre cuadros
 * (50 - v/10 hasta 60 km/h, 50 - v/6 hasta 90, 50 - v/5 hasta 120, 25 ms despues).
 *
 * Las imagenes son del fabricante del coche, asi que NO van en este repositorio:
 * la primera vez se copian del APK del launcher original que ya trae el equipo
 * (RUTA_APK_ORIGINAL) a la carpeta privada de esta app. Si ese APK no existe,
 * la vista se queda lisa y la velocidad se sigue mostrando.
 */
public class CarroAnimadoView extends View {

    private static final String RUTA_APK_ORIGINAL =
            "/system/priv-app/QF_Launcher_Undercurrent/QF_Launcher_Undercurrent.apk";
    // Carpeta de recursos dentro del APK original para pantalla 1280x720 / 160 dpi.
    private static final String CARPETA_OSCURO = "res/drawable-mdpi-v4/";
    private static final String CARPETA_CLARO = "res/drawable-night-mdpi-v8/";
    private static final int CUADROS = 12;
    private static final int VELOCIDAD_MINIMA_ANIM = 5;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Rect destino = new Rect();
    private Bitmap fijo;
    private Bitmap[] cuadros = new Bitmap[CUADROS];
    private boolean oscuro = true;
    private boolean cargado = false;
    private int velocidadKmh = 0;
    private int cuadroActual = 0;
    private boolean animando = false;
    private boolean extrayendo = false;

    private final Runnable siguienteCuadro = new Runnable() {
        @Override
        public void run() {
            if (!animando || velocidadKmh <= VELOCIDAD_MINIMA_ANIM) return;
            cuadroActual = (cuadroActual + 1) % CUADROS;
            invalidate();
            handler.postDelayed(this, retardoMs(velocidadKmh));
        }
    };

    public CarroAnimadoView(Context context) {
        super(context);
    }

    public CarroAnimadoView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    /** Mismos tramos que el launcher original. */
    static int retardoMs(int v) {
        if (v <= 60) return 50 - v / 10;
        if (v <= 90) return 50 - v / 6;
        if (v <= 120) return 50 - v / 5;
        return 25;
    }

    public void setModoOscuro(boolean oscuro) {
        if (this.oscuro != oscuro || !cargado) {
            this.oscuro = oscuro;
            cargarTema();
        }
    }

    public void setVelocidad(int kmh) {
        boolean estabaMoviendo = velocidadKmh > VELOCIDAD_MINIMA_ANIM;
        velocidadKmh = kmh;
        boolean mueve = kmh > VELOCIDAD_MINIMA_ANIM;
        if (animando) {
            if (mueve && !estabaMoviendo) {
                handler.removeCallbacks(siguienteCuadro);
                handler.post(siguienteCuadro);
            } else if (!mueve && estabaMoviendo) {
                handler.removeCallbacks(siguienteCuadro);
                invalidate();
            }
        }
    }

    public void iniciar() {
        animando = true;
        if (!cargado) cargarTema();
        handler.removeCallbacks(siguienteCuadro);
        if (velocidadKmh > VELOCIDAD_MINIMA_ANIM) handler.post(siguienteCuadro);
        invalidate();
    }

    public void detener() {
        animando = false;
        handler.removeCallbacks(siguienteCuadro);
    }

    private File carpetaLocal(boolean esOscuro) {
        return new File(getContext().getFilesDir(), "coche/" + (esOscuro ? "oscuro" : "claro"));
    }

    private void cargarTema() {
        final boolean esOscuro = oscuro;
        final File dir = carpetaLocal(esOscuro);
        if (!new File(dir, "fijo.png").exists()) {
            extraerDelOriginal();
            return;
        }
        new Thread(() -> {
            Bitmap nuevoFijo = BitmapFactory.decodeFile(new File(dir, "fijo.png").getAbsolutePath());
            Bitmap[] nuevos = new Bitmap[CUADROS];
            for (int i = 0; i < CUADROS; i++) {
                nuevos[i] = BitmapFactory.decodeFile(new File(dir, (i + 1) + ".png").getAbsolutePath());
            }
            handler.post(() -> {
                if (esOscuro != oscuro) return; // cambio de tema mientras cargaba
                fijo = nuevoFijo;
                cuadros = nuevos;
                cargado = true;
                invalidate();
            });
        }).start();
    }

    /** Copia las imagenes del APK original (solo lectura) a la carpeta propia. */
    private void extraerDelOriginal() {
        if (extrayendo) return;
        extrayendo = true;
        final File base = new File(getContext().getFilesDir(), "coche");
        new Thread(() -> {
            try (ZipFile zip = new ZipFile(RUTA_APK_ORIGINAL)) {
                copiar(zip, CARPETA_OSCURO, new File(base, "oscuro"));
                copiar(zip, CARPETA_CLARO, new File(base, "claro"));
            } catch (Exception e) {
                android.util.Log.w("CarroAnimado", "No se pudieron sacar las imagenes del launcher original", e);
            }
            handler.post(() -> {
                extrayendo = false;
                if (new File(carpetaLocal(oscuro), "fijo.png").exists()) cargarTema();
            });
        }).start();
    }

    private void copiar(ZipFile zip, String carpetaZip, File destinoDir) throws Exception {
        destinoDir.mkdirs();
        Enumeration<? extends ZipEntry> entradas = zip.entries();
        while (entradas.hasMoreElements()) {
            ZipEntry e = entradas.nextElement();
            String n = e.getName();
            if (!n.startsWith(carpetaZip)) continue;
            String archivo = n.substring(carpetaZip.length());
            String salida;
            if (archivo.equals("ic_navi_widget_bg.png")) {
                salida = "fijo.png";
            } else if (archivo.startsWith("style1_line_") && archivo.endsWith(".png")) {
                salida = archivo.substring("style1_line_".length());
            } else {
                continue;
            }
            File f = new File(destinoDir, salida + ".tmp");
            try (InputStream in = zip.getInputStream(e); FileOutputStream out = new FileOutputStream(f)) {
                byte[] buf = new byte[65536];
                int r;
                while ((r = in.read(buf)) > 0) out.write(buf, 0, r);
            }
            f.renameTo(new File(destinoDir, salida));
        }
    }

    @Override
    protected void onDraw(Canvas canvas) {
        Bitmap b = (animando && velocidadKmh > VELOCIDAD_MINIMA_ANIM) ? cuadros[cuadroActual] : fijo;
        if (b == null) b = fijo;
        if (b == null) return;
        // centerCrop: llenar el bloque sin deformar la escena.
        float escala = Math.max((float) getWidth() / b.getWidth(), (float) getHeight() / b.getHeight());
        int w = Math.round(b.getWidth() * escala);
        int h = Math.round(b.getHeight() * escala);
        int x = (getWidth() - w) / 2;
        int y = (getHeight() - h) / 2;
        destino.set(x, y, x + w, y + h);
        canvas.drawBitmap(b, null, destino, null);
    }
}
