package com.lafortalezaceramica.launcher;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.util.AttributeSet;
import android.view.Choreographer;
import android.view.View;

/**
 * El coche visto de atras sobre una carretera que corre hacia el fondo,
 * como en el launcher original (en vez de solo un numero suelto). La
 * velocidad de las franjas de la carretera depende de la velocidad real
 * del coche; en 0 sigue habiendo un movimiento lento para que no se vea
 * muerta la pantalla.
 */
public class CarroAnimadoView extends View implements Choreographer.FrameCallback {

    private final Paint pintura = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float fase = 0f;
    private int velocidadKmh = 0;
    private boolean animando = false;
    private long ultimoFrameNs = 0;
    private int colorAcento = 0xFFA48161;
    private int colorCarroceria = 0xFFE3D4BD;

    public CarroAnimadoView(Context context) {
        super(context);
    }

    public CarroAnimadoView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    public void setVelocidad(int kmh) {
        this.velocidadKmh = kmh;
    }

    public void setColores(int acento, int carroceria) {
        this.colorAcento = acento;
        // un poco mas apagado que el texto, para que el numero de velocidad nunca
        // se confunda con la carroceria si quedan cerca
        this.colorCarroceria = Color.rgb(
                (int) (Color.red(carroceria) * 0.78f),
                (int) (Color.green(carroceria) * 0.78f),
                (int) (Color.blue(carroceria) * 0.78f));
        invalidate();
    }

    public void iniciar() {
        if (animando) return;
        animando = true;
        ultimoFrameNs = 0;
        Choreographer.getInstance().postFrameCallback(this);
    }

    public void detener() {
        animando = false;
        Choreographer.getInstance().removeFrameCallback(this);
    }

    @Override
    public void doFrame(long frameTimeNanos) {
        if (!animando) return;
        if (ultimoFrameNs != 0) {
            float dt = (frameTimeNanos - ultimoFrameNs) / 1_000_000_000f;
            // minimo ritmo de reposo + lo que sume la velocidad real (tope para que no se vea como rayo)
            float kmhEfectivo = Math.min(velocidadKmh, 140);
            float avance = (18f + kmhEfectivo * 2.2f) * dt;
            fase = (fase + avance) % 400f;
            invalidate();
        }
        ultimoFrameNs = frameTimeNanos;
        Choreographer.getInstance().postFrameCallback(this);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int w = getWidth(), h = getHeight();
        if (w == 0 || h == 0) return;
        float horizonte = h * 0.32f;
        float centroX = w / 2f;

        dibujarCarretera(canvas, w, h, horizonte, centroX);
        dibujarCoche(canvas, w, h, centroX);
    }

    private void dibujarCarretera(Canvas canvas, int w, int h, float horizonte, float centroX) {
        pintura.setShader(new LinearGradient(0, horizonte, 0, h,
                Color.argb(255, 20, 18, 16), Color.argb(255, 8, 7, 6), Shader.TileMode.CLAMP));
        pintura.setStyle(Paint.Style.FILL);
        canvas.drawRect(0, horizonte, w, h, pintura);
        pintura.setShader(null);

        // franjas que convergen hacia un punto de fuga, moviendose hacia la camara
        int franjas = 7;
        for (int i = 0; i < franjas; i++) {
            float t = ((i * (400f / franjas)) + fase) % 400f / 400f; // 0 (lejos) .. 1 (cerca)
            float anchoLejos = w * 0.015f;
            float anchoCerca = w * 0.16f;
            float ancho = anchoLejos + (anchoCerca - anchoLejos) * t * t;
            float y = horizonte + (h - horizonte) * t * t;
            float alto = Math.max(2f, (h - horizonte) * 0.012f + t * 10f);
            int alfa = (int) (90 + 140 * t);
            pintura.setColor(Color.argb(Math.min(230, alfa), (colorAcento >> 16) & 0xFF, (colorAcento >> 8) & 0xFF, colorAcento & 0xFF));
            canvas.drawRoundRect(centroX - ancho / 2, y, centroX + ancho / 2, y + alto, alto / 2, alto / 2, pintura);
        }
    }

    private void dibujarCoche(Canvas canvas, int w, int h, float centroX) {
        float anchoCoche = w * 0.17f;
        float altoCoche = anchoCoche * 0.62f;
        float baseY = h * 0.985f;
        float topY = baseY - altoCoche;

        // sombra
        pintura.setShader(null);
        pintura.setColor(Color.argb(90, 0, 0, 0));
        canvas.drawOval(centroX - anchoCoche * 0.42f, baseY - altoCoche * 0.06f,
                centroX + anchoCoche * 0.42f, baseY + altoCoche * 0.12f, pintura);

        // carroceria (trasera del coche)
        RectF cuerpo = new RectF(centroX - anchoCoche / 2, topY, centroX + anchoCoche / 2, baseY - altoCoche * 0.08f);
        float radio = anchoCoche * 0.10f;
        pintura.setColor(colorCarroceria);
        canvas.drawRoundRect(cuerpo, radio, radio, pintura);

        // techo
        float techoAncho = anchoCoche * 0.62f;
        RectF techo = new RectF(centroX - techoAncho / 2, topY - altoCoche * 0.32f, centroX + techoAncho / 2, topY + altoCoche * 0.18f);
        canvas.drawRoundRect(techo, radio * 0.8f, radio * 0.8f, pintura);

        // vidrio trasero
        float vidrioAncho = techoAncho * 0.82f;
        RectF vidrio = new RectF(centroX - vidrioAncho / 2, topY - altoCoche * 0.20f, centroX + vidrioAncho / 2, topY + altoCoche * 0.12f);
        pintura.setColor(0xFF2A2420);
        canvas.drawRoundRect(vidrio, radio * 0.6f, radio * 0.6f, pintura);

        // luces traseras
        pintura.setColor(0xFFB33B2E);
        float luzW = anchoCoche * 0.10f, luzH = altoCoche * 0.14f;
        float luzY = topY + altoCoche * 0.30f;
        canvas.drawRoundRect(centroX - anchoCoche / 2 + anchoCoche * 0.04f, luzY,
                centroX - anchoCoche / 2 + anchoCoche * 0.04f + luzW, luzY + luzH, 6, 6, pintura);
        canvas.drawRoundRect(centroX + anchoCoche / 2 - anchoCoche * 0.04f - luzW, luzY,
                centroX + anchoCoche / 2 - anchoCoche * 0.04f, luzY + luzH, 6, 6, pintura);

        // placa
        pintura.setColor(0xFF4A4038);
        float placaW = anchoCoche * 0.22f, placaH = altoCoche * 0.10f;
        canvas.drawRoundRect(centroX - placaW / 2, baseY - altoCoche * 0.18f,
                centroX + placaW / 2, baseY - altoCoche * 0.18f + placaH, 4, 4, pintura);

        // llantas asomando
        pintura.setColor(0xFF161310);
        float llantaR = anchoCoche * 0.085f;
        canvas.drawCircle(centroX - anchoCoche * 0.40f, baseY - altoCoche * 0.05f, llantaR, pintura);
        canvas.drawCircle(centroX + anchoCoche * 0.40f, baseY - altoCoche * 0.05f, llantaR, pintura);
    }
}
