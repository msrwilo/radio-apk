package com.lafortalezaceramica.radio;

import android.content.Context;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.BridgeActivity;

// Actividad principal: registra el complemento Musica y pone el cliente de WebView que sirve la música de la carpeta.
public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(MusicaPlugin.class);
        registerPlugin(ActualizadorPlugin.class);
        registerPlugin(PantallaPlugin.class);
        registerPlugin(EspectroPlugin.class);
        registerPlugin(SegundoPlanoPlugin.class);
        super.onCreate(savedInstanceState);
        bridge.setWebViewClient(new MusicaWebViewClient(bridge));
        // 24 nov 2026 (Wilo): la app arranca directo y la radio suena sin esperar un toque.
        bridge.getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        prepararAtras();
        if (getIntent() != null && getIntent().getBooleanExtra("oculto", false)) {
            ocultar();
            esconderCuandoSuene();
        } else {
            mostrar();
        }
    }

    private boolean oculta = false;

    boolean estaOculta() { return oculta; }

    /** «Atrás» cierra primero lo que esté abierto en la app y luego la manda al fondo: nunca la destruye (la música vive en su WebView). */
    private void prepararAtras() {
        getOnBackPressedDispatcher().addCallback(this, new androidx.activity.OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                android.webkit.WebView w = bridge != null ? bridge.getWebView() : null;
                if (w != null && w.canGoBack()) w.goBack();
                else moveTaskToBack(true);
            }
        });
    }

    /** Abierta por el launcher del coche solo para que suene: ventana transparente y sin tocar nada. */
    private void ocultar() {
        oculta = true;
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                | android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
        getWindow().getDecorView().setAlpha(0f);
    }

    /** Abierta por una persona: ventana normal y opaca. */
    private void mostrar() {
        oculta = false;
        getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                | android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(0xFF0D0B0A));
        getWindow().getDecorView().setAlpha(1f);
    }

    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (oculta && !intent.getBooleanExtra("oculto", false)) mostrar();
    }

    /** El launcher del coche abre la radio solo para que arranque la musica: en cuanto suena, se manda al fondo. */
    private void esconderCuandoSuene() {
        final Handler h = new Handler(Looper.getMainLooper());
        final long inicio = System.currentTimeMillis();
        h.postDelayed(new Runnable() {
            @Override public void run() {
                AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                long t = System.currentTimeMillis() - inicio;
                if ((am != null && am.isMusicActive()) || t > 12000) {
                    // Se manda al fondo trayendo al frente la pantalla de inicio (el launcher del coche).
                    try {
                        startActivity(new android.content.Intent(android.content.Intent.ACTION_MAIN)
                                .addCategory(android.content.Intent.CATEGORY_HOME)
                                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
                    } catch (Exception e) {
                        moveTaskToBack(true);
                    }
                } else {
                    h.postDelayed(this, 150);
                }
            }
        }, 300);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // Android vuelve a mostrar la barra del sistema cuando la ventana
        // recupera el foco (por ejemplo tras una notificación). Si seguíamos
        // en pantalla completa, se vuelve a ocultar.
        if (hasFocus) PantallaPlugin.reaplicar(this);
    }

    @Override
    public void onDestroy() {
        // Si la app se cierra de verdad, se quita la notificación de reproducción.
        if (isFinishing()) MusicaServicio.detener(this);
        super.onDestroy();
    }
}
