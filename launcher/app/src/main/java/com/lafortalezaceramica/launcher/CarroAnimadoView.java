package com.lafortalezaceramica.launcher;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.Shader;
import android.util.AttributeSet;
import android.view.Choreographer;
import android.view.View;

import java.io.InputStream;

/**
 * La escena del coche, al estilo del launcher original: el coche de espaldas
 * (un Honda City 2017, imagen propia en assets/coche/honda_city.png) sobre una
 * carretera en perspectiva cuyas rayas corren hacia el fondo. Parado, las rayas
 * se quedan quietas; en marcha corren mas rapido cuanto mas rapido va el coche.
 * La carretera se dibuja por codigo, asi que no hay imagenes de terceros.
 */
public class CarroAnimadoView extends View implements Choreographer.FrameCallback {

    private static final int VELOCIDAD_MINIMA_ANIM = 5;
    private static final int RAYAS = 7;

    private final Paint pintura = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path camino = new Path();
    private final Rect destino = new Rect();
    private Bitmap coche;
    private Bitmap cocheNoche;
    private boolean oscuro = true;
    private int velocidadKmh = 0;
    private float fase = 0f;
    private boolean animando = false;
    private long ultimoNs = 0;

    public CarroAnimadoView(Context context) {
        super(context);
        cargarCoche();
    }

    public CarroAnimadoView(Context context, AttributeSet attrs) {
        super(context, attrs);
        cargarCoche();
    }

    private void cargarCoche() {
        try (InputStream in = getContext().getAssets().open("coche/honda_city.png")) {
            coche = BitmapFactory.decodeStream(in);
        } catch (Exception e) {
            android.util.Log.w("CarroAnimado", "No se pudo cargar el coche", e);
        }
        try (InputStream in = getContext().getAssets().open("coche/honda_city_noche.png")) {
            cocheNoche = BitmapFactory.decodeStream(in);
        } catch (Exception e) {
            android.util.Log.w("CarroAnimado", "No se pudo cargar el coche de noche", e);
        }
    }

    public void setModoOscuro(boolean oscuro) {
        this.oscuro = oscuro;
        invalidate();
    }

    public void setVelocidad(int kmh) {
        velocidadKmh = kmh;
    }

    public void iniciar() {
        if (animando) return;
        animando = true;
        ultimoNs = 0;
        Choreographer.getInstance().postFrameCallback(this);
    }

    public void detener() {
        animando = false;
        Choreographer.getInstance().removeFrameCallback(this);
    }

    @Override
    public void doFrame(long ns) {
        if (!animando) return;
        if (ultimoNs != 0 && velocidadKmh > VELOCIDAD_MINIMA_ANIM) {
            float dt = (ns - ultimoNs) / 1e9f;
            // ciclos de raya por segundo: 0.5 a 20 km/h, ~3 a 140 km/h
            float ciclos = 0.3f + velocidadKmh * 0.02f;
            fase = (fase + ciclos * dt) % 1f;
            invalidate();
        }
        ultimoNs = ns;
        Choreographer.getInstance().postFrameCallback(this);
    }

    @Override
    protected void onDraw(Canvas c) {
        final int w = getWidth(), h = getHeight();
        if (w == 0 || h == 0) return;

        // Cielo
        int arriba = oscuro ? 0xFF0B1426 : 0xFFEAF0F8;
        int horizonte = oscuro ? 0xFF2A3D63 : 0xFFD3DEEC;
        pintura.setShader(new LinearGradient(0, 0, 0, h * 0.40f, arriba, horizonte, Shader.TileMode.CLAMP));
        c.drawRect(0, 0, w, h, pintura);
        pintura.setShader(null);

        // Carretera en perspectiva
        final float hy = h * 0.36f;                 // horizonte
        final float vx = w / 2f;                    // punto de fuga
        final float anchoBase = w * 1.05f;          // ancho de la carretera abajo
        camino.reset();
        camino.moveTo(vx - 6, hy);
        camino.lineTo(vx + 6, hy);
        camino.lineTo(vx + anchoBase / 2f, h);
        camino.lineTo(vx - anchoBase / 2f, h);
        camino.close();
        int asfaltoLejos = oscuro ? 0xFF1B2745 : 0xFFC6D3E4;
        int asfaltoCerca = oscuro ? 0xFF0E1630 : 0xFFAEBED3;
        pintura.setShader(new LinearGradient(0, hy, 0, h, asfaltoLejos, asfaltoCerca, Shader.TileMode.CLAMP));
        c.drawPath(camino, pintura);
        pintura.setShader(null);

        // Rayas de los carriles (izquierda y derecha del coche), corriendo hacia abajo
        pintura.setColor(oscuro ? 0xFFDCE6F7 : 0xFFFFFFFF);
        for (int lado = -1; lado <= 1; lado += 2) {
            for (int k = 0; k < RAYAS; k++) {
                float t0 = (k + fase) / RAYAS;
                float t1 = t0 + 0.5f / RAYAS;
                if (t1 > 1f) t1 = 1f;
                float y0 = hy + (h - hy) * t0 * t0;
                float y1 = hy + (h - hy) * t1 * t1;
                float semi0 = 6 + (anchoBase / 2f - 6) * t0 * t0;
                float semi1 = 6 + (anchoBase / 2f - 6) * t1 * t1;
                float x0 = vx + lado * semi0 * 0.62f, x1 = vx + lado * semi1 * 0.62f;
                float g0 = 1 + 7f * t0 * t0, g1 = 1 + 7f * t1 * t1;
                camino.reset();
                camino.moveTo(x0 - g0 / 2, y0);
                camino.lineTo(x0 + g0 / 2, y0);
                camino.lineTo(x1 + g1 / 2, y1);
                camino.lineTo(x1 - g1 / 2, y1);
                camino.close();
                pintura.setAlpha((int) (60 + 195 * t0));
                c.drawPath(camino, pintura);
            }
        }
        pintura.setAlpha(255);

        // El coche, centrado y pegado abajo
        if (coche != null) {
            float alto = h * 0.50f;
            float ancho = alto * coche.getWidth() / coche.getHeight();
            int x = Math.round((w - ancho) / 2f);
            int yb = Math.round(h * 0.985f);
            // Sombra suave en el piso, para que el coche se funda con la carretera
            float cx = w / 2f, cy = yb - alto * 0.04f, rx = ancho * 0.62f, ry = alto * 0.10f;
            c.save();
            c.translate(cx, cy);
            c.scale(1f, ry / rx);
            pintura.setShader(new RadialGradient(0, 0, rx,
                    new int[]{oscuro ? 0xCC000000 : 0x77000000, 0x00000000}, new float[]{0.35f, 1f},
                    Shader.TileMode.CLAMP));
            c.drawCircle(0, 0, rx, pintura);
            pintura.setShader(null);
            c.restore();
            destino.set(x, Math.round(yb - alto), Math.round(x + ancho), yb);
            c.drawBitmap(oscuro && cocheNoche != null ? cocheNoche : coche, null, destino, pintura);
        }
    }
}
