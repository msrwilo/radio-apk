package com.lafortalezaceramica.launcher;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.text.format.DateFormat;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.AdapterView;
import android.widget.GridView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity implements CocheDataService.Listener {

    private static final String TAG = "FortalezaLauncher";
    private static final String MAPS_PKG = "com.google.android.apps.maps";
    private static final long RELOJ_POLL_MS = 15_000;
    private static final int FAVORITOS_EN_DOCK = 6;
    private static final Pattern PATRON_NOMBRE_VIZ = Pattern.compile("Visualizador: (.+?) \\(");

    // paleta oscura (por defecto) y clara
    private static final int[] PALETA_OSCURA = {0xFF0D0B0A, 0xFF1A1613, 0xFFE3D4BD, 0xFFA48161, 0xFF665A4E, 0xFF2A241F};
    private static final int[] PALETA_CLARA  = {0xFFF4EEE4, 0xFFFFFFFF, 0xFF2B211A, 0xFF8A6A4E, 0xFF9C8E7C, 0xFFE7DCC9};
    // indices: 0 fondo, 1 panel/dock, 2 texto principal, 3 acento, 4 texto secundario, 5 boton dock

    private boolean modoOscuro = true;

    private View raiz;
    private View dock;
    private View vaultOverlay;
    private View bloqueCoche;
    private View panelVelocidad;
    private View tarjetaFechaHora;
    private View tarjetaAudioTemp;
    private View controlesVisualizador;
    private TextView textoVelocidad;
    private TextView textoEstadoCan;
    private TextView textoTemperatura;
    private TextView textoObd;
    private TextView textoHora;
    private TextView textoAmPm;
    private TextView textoFecha;
    private TextView textoNombreViz;
    private TextView botonTema, botonActualizar;
    private ActualizadorLauncher actualizador;
    private AppGridAdapter adaptadorApps;
    private TextView textoTitulo, textoArtista;
    private TextView botonCambiarVista;
    private TextView botonTodasApps;
    private TextView botonCerrarVault;
    private TextView botonAudioPrev;
    private TextView botonAudioPlay;
    private TextView botonAudioNext;
    private TextView botonVizAnterior;
    private TextView botonVizSiguiente;
    private LinearLayout dockFavoritos;
    private CarroAnimadoView carroAnimado;
    private WebView webVisualizador;
    private boolean mostrandoVisualizador = false;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());

    private CocheDataService servicioCoche;
    private boolean servicioConectado = false;
    private final ServiceConnection conexionServicioCoche = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            servicioCoche = ((CocheDataService.LocalBinder) binder).getService();
            servicioConectado = true;
            servicioCoche.addListener(MainActivity.this);
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            servicioCoche = null;
            servicioConectado = false;
        }
    };

    private final Runnable actualizarReloj = new Runnable() {
        @Override
        public void run() {
            Date ahora = new Date();
            textoHora.setText(DateFormat.format("h:mm", ahora));
            textoAmPm.setText(DateFormat.format("a", ahora).toString().toUpperCase());
            textoFecha.setText(DateFormat.format("yyyy-MM-dd", ahora) + "    " + DateFormat.format("EEE", ahora));
            uiHandler.postDelayed(this, RELOJ_POLL_MS);
        }
    };

    private int ultimaKmh = 0;
    private float ultimoGiro = 0f;

    private float ultimoVolante = 0f;
    private int ultimoRpm = 0;
    private long volanteMs = 0;

    @Override
    public void onCan(float volante, int rpm) {
        ultimoVolante = volante;
        ultimoRpm = rpm;
        volanteMs = android.os.SystemClock.elapsedRealtime();
        enviarEstadoViz();
    }

    @Override
    public void onGiro(float gradosPorSeg) {
        ultimoGiro = gradosPorSeg;
        enviarEstadoViz();
    }

    // La escena «Carretera» necesita los km/h y el modo claro/oscuro
    private void enviarEstadoViz() {
        if (!mostrandoVisualizador || webVisualizador == null) return;
        android.content.SharedPreferences a = getSharedPreferences("viz", MODE_PRIVATE);
        String q = a.getString("quality", "auto").replaceAll("[^a-z]", "");
        webVisualizador.evaluateJavascript("window.vizEstado&&window.vizEstado(" + ultimaKmh + "," + modoOscuro + "," + ultimoGiro + "," + (android.os.SystemClock.elapsedRealtime() - volanteMs < 3000 ? ultimoVolante : "null") + "," + ultimoRpm + "," + luzParaViz() + ");"
                + "window.vizAjustes&&window.vizAjustes(" + a.getInt("auto", 0) + "," + a.getInt("random", 0) + ",'" + q + "')", null);
    }

    @Override
    public void onVelocidad(int kmh) {
        uiHandler.post(() -> {
            textoVelocidad.setText(String.valueOf(kmh));
            carroAnimado.setVelocidad(kmh);
            ultimaKmh = kmh;
            enviarEstadoViz();
        });
    }

    @Override
    public void onTemperatura(float gradosC) {
        uiHandler.post(() -> textoTemperatura.setText(String.format("%.0f", gradosC)));
    }

    @Override
    public void onEstadoCan(String texto) {
        uiHandler.post(() -> textoEstadoCan.setText(texto));
    }

    @Override
    public void onEstadoObd(String texto) {
        uiHandler.post(() -> {
            textoObd.setText(texto);
            if (texto != null && texto.startsWith("No se encontro Torque")) abrirTorqueUnaVez();
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        iniciarServidorAudio();
        super.onCreate(savedInstanceState);
        mantenerDepuracion();
        setContentView(R.layout.activity_main);

        raiz = findViewById(R.id.raiz);
        dock = findViewById(R.id.dock);
        vaultOverlay = findViewById(R.id.vaultOverlay);
        bloqueCoche = findViewById(R.id.bloqueCoche);
        panelVelocidad = findViewById(R.id.panelVelocidad);
        tarjetaFechaHora = findViewById(R.id.tarjetaFechaHora);
        tarjetaAudioTemp = findViewById(R.id.tarjetaAudioTemp);
        controlesVisualizador = findViewById(R.id.controlesVisualizador);
        textoVelocidad = findViewById(R.id.textoVelocidad);
        textoEstadoCan = findViewById(R.id.textoEstadoCan);
        textoTemperatura = findViewById(R.id.textoTemperatura);
        textoObd = findViewById(R.id.textoObd);
        textoHora = findViewById(R.id.textoHora);
        textoAmPm = findViewById(R.id.textoAmPm);
        textoFecha = findViewById(R.id.textoFecha);
        textoNombreViz = findViewById(R.id.textoNombreViz);
        botonTema = findViewById(R.id.botonTema);
        botonActualizar = findViewById(R.id.botonActualizar);
        actualizador = new ActualizadorLauncher(this, new ActualizadorLauncher.Aviso() {
            @Override public void hayVersion(int numero) {
                botonActualizar.setText("\u2B06 Actualizar (" + numero + ")");
                botonActualizar.setVisibility(View.VISIBLE);
            }
            @Override public void mensaje(String texto) { Toast.makeText(MainActivity.this, texto, Toast.LENGTH_LONG).show(); }
        });
        botonActualizar.setOnClickListener(v -> actualizador.instalar());
        textoTitulo = findViewById(R.id.textoTitulo);
        textoArtista = findViewById(R.id.textoArtista);
        textoTitulo.setSelected(true); // para que corra el titulo largo
        botonCambiarVista = findViewById(R.id.botonCambiarVista);
        botonTodasApps = findViewById(R.id.botonTodasApps);
        botonCerrarVault = findViewById(R.id.botonCerrarVault);
        botonAudioPrev = findViewById(R.id.botonAudioPrev);
        botonAudioPlay = findViewById(R.id.botonAudioPlay);
        botonAudioNext = findViewById(R.id.botonAudioNext);
        botonVizAnterior = findViewById(R.id.botonVizAnterior);
        botonVizSiguiente = findViewById(R.id.botonVizSiguiente);
        dockFavoritos = findViewById(R.id.dockFavoritos);
        carroAnimado = findViewById(R.id.carroAnimado);
        webVisualizador = findViewById(R.id.webVisualizador);
        webVisualizador.getSettings().setJavaScriptEnabled(true);
        webVisualizador.getSettings().setDomStorageEnabled(true);
        webVisualizador.getSettings().setAllowFileAccess(true);
        webVisualizador.getSettings().setAllowFileAccessFromFileURLs(true);
        webVisualizador.getSettings().setAllowUniversalAccessFromFileURLs(true);
        webVisualizador.setWebViewClient(new android.webkit.WebViewClient() {
            @Override
            public void onPageFinished(android.webkit.WebView v, String url) {
                enviarEstadoViz();
                v.evaluateJavascript("window.vizSetInteractivo&&window.vizSetInteractivo(" + vizPantallaCompleta + ")", null);
            }
        });
        webVisualizador.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                String msg = cm.message();
                Log.d(TAG, "WebView: " + msg + " (" + cm.sourceId() + ":" + cm.lineNumber() + ")");
                Matcher m = PATRON_NOMBRE_VIZ.matcher(msg);
                if (m.find()) {
                    String nombre = m.group(1);
                    uiHandler.post(() -> textoNombreViz.setText(nombre));
                }
                return true;
            }
        });

        botonCambiarVista.setOnClickListener(v -> alternarVisualizador());
        findViewById(R.id.botonSalirCompleto).setOnClickListener(v -> { if (vizPantallaCompleta) { vizPantallaCompleta = false; aplicarPantallaCompleta(); } });
        textoNombreViz.setOnClickListener(v -> menuVisualizador());
        botonModo = findViewById(R.id.botonModo);
        botonModo.setOnClickListener(v -> {
            if (mapaAbierto || mapsVisible()) { mapaAbierto = false; mapaCompleto = false; cerrarMapa(); }
            else abrirMapaEnBloque();
            uiHandler.postDelayed(this::pintarBotonModo, 700);
        });
        pintarBotonModo();
        mostrarVisualizador();
        if (vizPantallaCompleta) aplicarPantallaCompleta();
        // Un toque en el visualizador esconde o muestra sus controles (el toque sigue llegando a la pagina)
        final float[] dedo = new float[3];
        webVisualizador.setOnTouchListener((v, ev) -> {
            switch (ev.getActionMasked()) {
                case android.view.MotionEvent.ACTION_DOWN: dedo[0] = ev.getX(); dedo[1] = ev.getY(); dedo[2] = ev.getEventTime(); break;
                case android.view.MotionEvent.ACTION_UP:
                    float d = (float) Math.hypot(ev.getX() - dedo[0], ev.getY() - dedo[1]);
                    if (d < 20 * getResources().getDisplayMetrics().density && ev.getEventTime() - dedo[2] < 500) {
                        boolean ver = controlesVisualizador.getVisibility() != View.VISIBLE;
                        controlesVisualizador.setVisibility(ver ? View.VISIBLE : View.GONE);
                        findViewById(R.id.botonSalirCompleto).setVisibility(ver && vizPantallaCompleta ? View.VISIBLE : View.GONE);
                    }
                    break;
            }
            return false;
        });
        botonTema.setOnClickListener(v -> alternarTema());
        botonTodasApps.setOnClickListener(v -> abrirVault());
        botonCerrarVault.setOnClickListener(v -> cerrarVault());
        vaultOverlay.setOnClickListener(v -> cerrarVault());
        panelVelocidad.setOnClickListener(v -> abrirMapaEnBloque());
        botonAudioPrev.setOnClickListener(v -> {
            if (controlador != null) controlador.getTransportControls().skipToPrevious();
            else enviarTeclaMedia(KeyEvent.KEYCODE_MEDIA_PREVIOUS);
        });
        tarjetaAudioTemp.setOnClickListener(v -> abrirAppQueSuena());
        botonAudioPlay.setOnClickListener(v -> alternarReproduccion());
        botonAudioNext.setOnClickListener(v -> {
            if (controlador != null) controlador.getTransportControls().skipToNext();
            else enviarTeclaMedia(KeyEvent.KEYCODE_MEDIA_NEXT);
        });
        botonVizAnterior.setOnClickListener(v -> webVisualizador.evaluateJavascript("window.vizAnterior && window.vizAnterior()", null));
        botonVizSiguiente.setOnClickListener(v -> webVisualizador.evaluateJavascript("window.vizSiguiente && window.vizSiguiente()", null));

        List<AppInfo> apps = cargarAppsInstaladas();
        construirDock(apps);

        GridView gridApps = findViewById(R.id.gridApps);
        AppGridAdapter adapter = new AppGridAdapter(this, apps);
        adaptadorApps = adapter;
        adapter.colorTexto = (modoOscuro ? PALETA_OSCURA : PALETA_CLARA)[2];
        gridApps.setAdapter(adapter);
        gridApps.setOnItemClickListener((AdapterView<?> parent, android.view.View view, int position, long id) -> {
            abrirApp(apps.get(position));
            cerrarVault();
        });
        gridApps.setOnItemLongClickListener((parent, view, position, id) -> { agregarAlDock(apps.get(position)); return true; });

        uiHandler.post(actualizarReloj);
        iniciarMedia();
        retomarAlArrancar();

        Intent servicioIntent = new Intent(this, CocheDataService.class);
        startForegroundService(servicioIntent);
        bindService(servicioIntent, conexionServicioCoche, Context.BIND_AUTO_CREATE);

        // La velocidad sale del GPS (como en el launcher original): hace falta el permiso.
        if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.ACCESS_FINE_LOCATION}, 7);
        } else if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, 8);
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permisos, int[] resultados) {
        super.onRequestPermissionsResult(code, permisos, resultados);
        // Reenvia el arranque para que el servicio active el GPS ya con permiso.
        startForegroundService(new Intent(this, CocheDataService.class));
        if (code == 7 && checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, 8);
        }
        if (code == 8 && mostrandoVisualizador) iniciarAnalizador();
    }

    private void abrirApp(AppInfo info) {
        if (info.component != null && MAPS_PKG.equals(info.component.getPackageName())) { // Maps va en el bloque del coche
            abrirMapaEnBloque();
            return;
        }
        Intent intent = new Intent(Intent.ACTION_MAIN);
        intent.addCategory(Intent.CATEGORY_LAUNCHER);
        intent.setComponent(info.component);
        // Tarea propia: sin esto la app se abre dentro de la tarea del launcher y se cierra rara.
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        long espera = 0;
        if (mapaAbierto) { // primero se oculta el mapa
            mapaAbierto = false; mapaCompleto = false;
            cerrarMapa();
            espera = 350;
        }
        uiHandler.postDelayed(() -> {
            enableFreeform(); // por si una vez se ocultaron las ventanas flotantes
            try {
                startActivity(intent);
            } catch (Exception e) {
                Toast.makeText(this, "No se pudo abrir " + info.label, Toast.LENGTH_SHORT).show();
            }
        }, espera);
    }

    // ---- Sesiones de audio (quien suena, play/pausa) ----
    private MediaSessionManager sesiones;
    private MediaController controlador;
    private final java.util.List<MediaController> vigilados = new java.util.ArrayList<>();
    private final MediaController.Callback alCambiarMedia = new MediaController.Callback() {
        @Override
        public void onPlaybackStateChanged(PlaybackState estado) {
            elegirControlador();
        }

        @Override
        public void onSessionDestroyed() {
            elegirControlador();
        }

        @Override
        public void onMetadataChanged(android.media.MediaMetadata m) {
            pintarPlay();
        }
    };

    private void iniciarMedia() {
        try {
            sesiones = (MediaSessionManager) getSystemService(Context.MEDIA_SESSION_SERVICE);
            ComponentName cn = new ComponentName(this, MediaListener.class);
            sesiones.addOnActiveSessionsChangedListener(lista -> elegirControlador(), cn, uiHandler);
            elegirControlador();
        } catch (SecurityException e) {
            Log.w("Launcher", "Sin acceso a las sesiones de audio (falta activar el escucha)", e);
        }
    }

    private static boolean suena(MediaController c) {
        PlaybackState st = c.getPlaybackState();
        return st != null && st.getState() == PlaybackState.STATE_PLAYING;
    }

    /** Se queda con la sesion que esta en play; si ninguna, con la primera. */
    private void elegirControlador() {
        if (sesiones == null) return;
        java.util.List<MediaController> lista;
        try {
            lista = sesiones.getActiveSessions(new ComponentName(this, MediaListener.class));
        } catch (SecurityException e) {
            return;
        }
        for (MediaController c : vigilados) c.unregisterCallback(alCambiarMedia);
        vigilados.clear();
        MediaController elegido = null;
        for (MediaController c : lista) {
            c.registerCallback(alCambiarMedia, uiHandler);
            vigilados.add(c);
            if (elegido == null || (suena(c) && !suena(elegido))) elegido = c;
        }
        controlador = elegido;
        pintarPlay();
    }

    private void pintarPlay() {
        boolean suena;
        if (controlador != null) {
            suena = suena(controlador);
        } else {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            suena = am != null && am.isMusicActive();
        }
        botonAudioPlay.setText(suena ? "II" : "\u25B6");
        pintarQueSuena();
        // Recuerda si sonaba al apagar el coche (solo play/pausa explicitos; STOPPED o sesion muerta no cuentan)
        if (controlador != null && arranqueMediaHecho) {
            PlaybackState st = controlador.getPlaybackState();
            if (st != null && (st.getState() == PlaybackState.STATE_PLAYING || st.getState() == PlaybackState.STATE_PAUSED)) {
                getSharedPreferences("media", MODE_PRIVATE).edit()
                        .putBoolean("sonaba", st.getState() == PlaybackState.STATE_PLAYING)
                        .putString("paquete", controlador.getPackageName()).apply();
            }
        }
    }

    private static boolean arranqueMediaHecho = false;

    /** Al encender el coche: si sonaba algo al apagarlo, lo retoma (la radio sigue sola con lo ultimo que sonaba). */
    private void retomarAlArrancar() {
        if (arranqueMediaHecho) return;
        uiHandler.postDelayed(new Runnable() { @Override public void run() {
            if (arranqueMediaHecho) return;
            if (torqueEnCurso) { uiHandler.postDelayed(this, 300); return; }
            arranqueMediaHecho = true;
            android.content.SharedPreferences pm = getSharedPreferences("media", MODE_PRIVATE);
            if (!pm.getBoolean("sonaba", false)) { if (torqueSinVolver) traerLauncher(); return; }
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am != null && am.isMusicActive()) { if (torqueSinVolver) traerLauncher(); return; }
            if (controlador != null) { controlador.getTransportControls().play(); if (torqueSinVolver) traerLauncher(); return; }
            Intent app = getPackageManager().getLaunchIntentForPackage(pm.getString("paquete", RADIO_PKG));
            if (app == null) { if (torqueSinVolver) traerLauncher(); return; }
            app.putExtra("oculto", true);
            app.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION
                    | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
            programarRegreso(16000);
            try { startActivity(app); overridePendingTransition(0, 0); } catch (Exception e) { return; }
            // Se asoma solo lo que tarda en empezar a sonar y se regresa al launcher.
            final long inicio = System.currentTimeMillis();
            uiHandler.postDelayed(new Runnable() {
                @Override public void run() {
                    AudioManager a2 = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                    long t = System.currentTimeMillis() - inicio;
                    if ((a2 != null && a2.isMusicActive() && t > 1000) || t > 14000) {
                        traerLauncher();
                    } else {
                        uiHandler.postDelayed(this, 300);
                    }
                }
            }, 500);
        } }, 1500);
    }

    /** Nombre de la cancion y artista (o album) de lo que suena; si no trae datos, el nombre de la app. */
    private void pintarQueSuena() {
        String titulo = "", detalle = "";
        if (controlador != null) {
            android.media.MediaMetadata m = controlador.getMetadata();
            if (m != null) {
                CharSequence t = m.getText(android.media.MediaMetadata.METADATA_KEY_TITLE);
                CharSequence ar = m.getText(android.media.MediaMetadata.METADATA_KEY_ARTIST);
                CharSequence al = m.getText(android.media.MediaMetadata.METADATA_KEY_ALBUM);
                if (t != null) titulo = t.toString();
                if (ar != null && ar.length() > 0) detalle = ar.toString();
                if (al != null && al.length() > 0) detalle = detalle.isEmpty() ? al.toString() : detalle + " \u00B7 " + al;
            }
            String app = "";
            try {
                PackageManager pm = getPackageManager();
                app = pm.getApplicationLabel(pm.getApplicationInfo(controlador.getPackageName(), 0)).toString();
            } catch (Exception ignored) {
            }
            if (titulo.isEmpty()) titulo = app;
            else if (detalle.isEmpty()) detalle = app;
        }
        if (!titulo.equals(textoTitulo.getText().toString())) textoTitulo.setText(titulo);
        textoArtista.setText(detalle);
    }

    /** Tocar la tarjeta de audio abre la app que esta sonando (o la radio si no hay ninguna). */
    private void abrirAppQueSuena() {
        try {
            if (controlador != null) {
                PendingIntent pi = controlador.getSessionActivity();
                if (pi != null) {
                    pi.send();
                    return;
                }
                Intent i = getPackageManager().getLaunchIntentForPackage(controlador.getPackageName());
                if (i != null) {
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                    return;
                }
            }
            Intent radio = getPackageManager().getLaunchIntentForPackage(RADIO_PKG);
            if (radio != null) {
                radio.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(radio);
            }
        } catch (Exception e) {
            Log.w("Launcher", "No se pudo abrir la app de audio", e);
        }
    }

    /** Oculta la ventana flotante del mapa, como el launcher original (QFApi.disableFreeformShow). */
    private void enableFreeform() {
        try {
            Class.forName("android.qf.os.QFApi").getMethod("enableFreeformShow").invoke(null);
        } catch (Throwable ignored) {
        }
    }

    private void cerrarMapa() {
        try {
            Class.forName("android.qf.os.QFApi").getMethod("disableFreeformShow", Context.class).invoke(null, this);
        } catch (Throwable t) {
            Log.w("Launcher", "No se pudo ocultar el mapa", t);
        }
    }

    // ---- Audio real para los visualizadores: la mezcla de salida del equipo, suene la app que suene ----
    // 29 dic 2026: el captador se habia descartado el 15 dic porque «llegaba en cero», pero ese dia el flujo de la
    // radio estaba en silencio digital. Ahora manda el captador; el espectro que envia la radio queda de respaldo.
    private android.media.audiofx.Visualizer analizador;
    private long ultimoSonido = 0;      // ultima vez que el captador trajo algo distinto de cero
    private int reaperturas = 0;

    private boolean captadorVivo() {
        return ultimoSonido != 0 && SystemClock.elapsedRealtime() - ultimoSonido < 1500;
    }

    private void iniciarAnalizador() {
        uiHandler.removeCallbacks(vigilarAnalizador);
        uiHandler.postDelayed(vigilarAnalizador, 4000);
        if (analizador != null) { // seguia enganchado, solo dormido
            try { analizador.setEnabled(true); return; } catch (Throwable t) { soltarAnalizador(); }
        }
        if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return;
        android.media.audiofx.Visualizer v = null;
        try {
            v = new android.media.audiofx.Visualizer(0); // 0 = la mezcla de salida
            v.setEnabled(false);
            int[] rango = android.media.audiofx.Visualizer.getCaptureSizeRange();
            v.setCaptureSize(Math.min(rango[1], 1024));
            v.setDataCaptureListener(new android.media.audiofx.Visualizer.OnDataCaptureListener() {
                @Override
                public void onWaveFormDataCapture(android.media.audiofx.Visualizer vis, byte[] w, int sr) { }

                @Override
                public void onFftDataCapture(android.media.audiofx.Visualizer vis, byte[] fft, int sr) {
                    if (vis != analizador || !mostrandoVisualizador) return;
                    boolean hay = false;
                    for (int k = 2; k < fft.length; k++) if (fft[k] > 1 || fft[k] < -1) { hay = true; break; }
                    if (!hay) return; // silencio: la pagina pasa sola al movimiento suave
                    if (!captadorVivo()) Log.i("Launcher", "Captador: llega sonido de la mezcla");
                    ultimoSonido = SystemClock.elapsedRealtime();
                    reaperturas = 0;
                    String b64 = android.util.Base64.encodeToString(fft, android.util.Base64.NO_WRAP);
                    // sr viene en milihertz
                    webVisualizador.evaluateJavascript("window.audioFft&&window.audioFft('" + b64 + "'," + (sr / 1000) + ")", null);
                }
            }, android.media.audiofx.Visualizer.getMaxCaptureRate(), false, true);
            v.setEnabled(true);
            analizador = v;
        } catch (Throwable t) {
            if (v != null) try { v.release(); } catch (Throwable ignored) { }
            Log.w("Launcher", "No se pudo abrir el analizador de audio", t);
        }
    }

    /**
     * El captador queda pegado a la salida que habia al abrirlo. Si otra app suena por otra salida (o el audio
     * se reinicia) llega en cero: con musica sonando y sin senal, se cierra y se abre de nuevo.
     */
    private final Runnable vigilarAnalizador = new Runnable() {
        @Override public void run() {
            if (!mostrandoVisualizador) return;
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            boolean suena = am != null && am.isMusicActive();
            if (suena && !captadorVivo()) {
                reaperturas++;
                // Tres intentos seguidos y luego uno por minuto: al soltarlo, una pista nueva podria irse por la via rapida.
                if (reaperturas > 3 && reaperturas % 15 != 0) { uiHandler.postDelayed(this, 4000); return; }
                Log.i("Launcher", "Captador en cero con musica; se reabre (" + reaperturas + ")");
                soltarAnalizador();
                iniciarAnalizador(); // vuelve a programar esta revision
                return;
            }
            uiHandler.postDelayed(this, 4000);
        }
    };

    // La radio manda su espectro por broadcast: respaldo por si el captador no trae senal
    private android.content.BroadcastReceiver receptorEspectro;

    private void iniciarServidorAudio() {
        if (receptorEspectro != null) return;
        receptorEspectro = new android.content.BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                if (!mostrandoVisualizador || captadorVivo()) return;
                String m = i.getStringExtra("mags");
                if (m == null || m.isEmpty()) return;
                webVisualizador.evaluateJavascript("window.audioMags&&window.audioMags('" + m + "'," + i.getIntExtra("sr", 44100) + ")", null);
            }
        };
        registerReceiver(receptorEspectro, new android.content.IntentFilter("com.lafortalezaceramica.ESPECTRO"));
        // Ajustes de visuales de la radio: se guardan y se pasan a la pagina
        registerReceiver(new android.content.BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                getSharedPreferences("viz", MODE_PRIVATE).edit()
                        .putInt("auto", i.getIntExtra("auto", 0))
                        .putInt("random", i.getIntExtra("random", 0))
                        .putString("quality", String.valueOf(i.getStringExtra("quality")))
                        .apply();
                enviarEstadoViz();
            }
        }, new android.content.IntentFilter("com.lafortalezaceramica.ESPECTRO_AJUSTES"));
    }

    /**
     * Con el launcher atras se duerme sin soltarlo: mientras siga enganchado, Android no da la via rapida a las pistas
     * nuevas (la radio la usa), y esa via se salta la mezcla donde escucha el captador.
     */
    private void detenerAnalizador() {
        uiHandler.removeCallbacks(vigilarAnalizador);
        if (analizador == null) return;
        try { analizador.setEnabled(false); } catch (Throwable t) { soltarAnalizador(); }
    }

    private void soltarAnalizador() {
        if (analizador == null) return;
        try { analizador.release(); } catch (Throwable ignored) { }
        analizador = null;
    }

    /**
     * El sistema del coche apaga las opciones de desarrollador y la depuracion al reiniciar.
     * Se vuelven a encender solas (hace falta el permiso WRITE_SECURE_SETTINGS, que se da una
     * sola vez por adb: pm grant com.lafortalezaceramica.launcher android.permission.WRITE_SECURE_SETTINGS).
     */
    private void mantenerDepuracion() {
        uiHandler.postDelayed(new Runnable() {
            @Override public void run() {
                try {
                    android.content.ContentResolver cr = getContentResolver();
                    if (android.provider.Settings.Global.getInt(cr, android.provider.Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) != 1) {
                        android.provider.Settings.Global.putInt(cr, android.provider.Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 1);
                    }
                    if (android.provider.Settings.Global.getInt(cr, android.provider.Settings.Global.ADB_ENABLED, 0) != 1) {
                        android.provider.Settings.Global.putInt(cr, android.provider.Settings.Global.ADB_ENABLED, 1);
                    }
                } catch (Throwable ignored) {
                }
                uiHandler.postDelayed(this, 20000);
            }
        }, 3000);
    }

    // ---- Torque: si el sistema no deja arrancarlo en segundo plano, se abre una vez como app ----
    private boolean torqueLanzado = false;
    private volatile boolean torqueEnCurso = false;
    private volatile boolean torqueSinVolver = false; // Torque quedo al frente: la radio (o el cierre) trae de vuelta el launcher

    /**
     * Red de seguridad: si el sistema congela al launcher mientras Torque o la radio estan al
     * frente, una alarma lo trae de vuelta. (Los temporizadores del launcher se detienen en segundo plano.)
     */
    private void programarRegreso(long ms) {
        try {
            android.app.AlarmManager al = (android.app.AlarmManager) getSystemService(Context.ALARM_SERVICE);
            Intent yo = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_NO_ANIMATION);
            PendingIntent pi = PendingIntent.getActivity(this, 7, yo, PendingIntent.FLAG_UPDATE_CURRENT);
            al.setExact(android.app.AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + ms, pi);
        } catch (Throwable t) {
            Log.w("Launcher", "No se pudo programar el regreso", t);
        }
    }

    private boolean radioPorVenir() {
        return !arranqueMediaHecho && getSharedPreferences("media", MODE_PRIVATE).getBoolean("sonaba", false);
    }

    private void traerLauncher() {
        torqueSinVolver = false;
        startActivity(new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                        | Intent.FLAG_ACTIVITY_NO_ANIMATION));
        overridePendingTransition(0, 0);
    }

    private void abrirTorqueUnaVez() {
        if (torqueLanzado) return;
        Intent i = getPackageManager().getLaunchIntentForPackage("org.prowl.torque");
        if (i == null) return;
        torqueLanzado = true;
        torqueEnCurso = true;
        programarRegreso(9000);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION
                | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
        try {
            startActivity(i);
            overridePendingTransition(0, 0);
        } catch (Exception e) {
            return;
        }
        // En cuanto Torque enlaza (o a los 6 s) se vuelve al launcher sin animacion: Torque
        // queda corriendo atras, sin que se note.
        final long inicio = System.currentTimeMillis();
        uiHandler.postDelayed(new Runnable() {
            @Override public void run() {
                if (servicioConectado) servicioCoche.reintentarTorque();
                boolean listo = servicioConectado && servicioCoche.torqueEnlazado();
                if (listo || System.currentTimeMillis() - inicio > 6000) {
                    torqueEnCurso = false;
                    if (radioPorVenir()) torqueSinVolver = true; // la radio entra enseguida y al final se regresa una sola vez
                    else traerLauncher();
                } else {
                    uiHandler.postDelayed(this, 300);
                }
            }
        }, 600);
    }

    private static final String RADIO_PKG = "com.lafortalezaceramica.radio";

    /**
     * Play/pausa. Si no suena nada, se manda la tecla; y si aun asi no suena (al encender
     * el coche el sistema cierra la radio y no queda sesion de audio a quien mandarle la
     * tecla), se abre la radio, que retoma sola lo ultimo que sonaba, y se regresa al launcher.
     */
    private void alternarReproduccion() {
        if (controlador != null) {
            PlaybackState st = controlador.getPlaybackState();
            if (st != null && st.getState() == PlaybackState.STATE_PLAYING) {
                controlador.getTransportControls().pause();
            } else {
                controlador.getTransportControls().play();
            }
            return;
        }
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        boolean sonaba = am != null && am.isMusicActive();
        enviarTeclaMedia(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE);
        if (sonaba) return; // era pausar
        uiHandler.postDelayed(() -> {
            AudioManager a = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (a != null && a.isMusicActive()) return;
            Intent radio = getPackageManager().getLaunchIntentForPackage(RADIO_PKG);
            if (radio == null) return;
            radio.putExtra("oculto", true);
            radio.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION
                    | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
            try {
                startActivity(radio);
                overridePendingTransition(0, 0);
            } catch (Exception e) {
                return;
            }
            // La radio solo se asoma lo que tarda en empezar a sonar; luego se regresa al launcher.
            final long inicio = System.currentTimeMillis();
            uiHandler.postDelayed(new Runnable() {
                @Override public void run() {
                    AudioManager a2 = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                    boolean suena = a2 != null && a2.isMusicActive();
                    long t = System.currentTimeMillis() - inicio;
                    if ((suena && t > 1200) || t > 14000) {
                        Intent yo = new Intent(MainActivity.this, MainActivity.class)
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                                        | Intent.FLAG_ACTIVITY_NO_ANIMATION);
                        startActivity(yo);
                        overridePendingTransition(0, 0);
                    } else {
                        uiHandler.postDelayed(this, 300);
                    }
                }
            }, 600);
        }, 1200);
    }

    private void enviarTeclaMedia(int keyCode) {
        AudioManager audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager == null) return;
        long ahora = SystemClock.uptimeMillis();
        audioManager.dispatchMediaKeyEvent(new KeyEvent(ahora, ahora, KeyEvent.ACTION_DOWN, keyCode, 0));
        audioManager.dispatchMediaKeyEvent(new KeyEvent(ahora, ahora, KeyEvent.ACTION_UP, keyCode, 0));
    }

    /**
     * Como el original (CustomLauncher.freeformStartActivity): Maps se abre como ventana
     * freeform justo encima del bloque del coche. Si el equipo no deja (la API es oculta),
     * se abre a pantalla completa. Si Maps ya esta abierto en freeform, tocar el bloque
     * lo pasa a pantalla completa, como hace el original con onNavi().
     */
    private TextView botonModo;

    /** Icono del boton: muestra a donde lleva (mapa si ves el visualizador; nota si ves el mapa). */
    private void pintarBotonModo() {
        if (botonModo == null) return;
        int[] p = modoOscuro ? PALETA_OSCURA : PALETA_CLARA;
        android.graphics.drawable.Drawable d = getDrawable(mapaAbierto || mapsVisible() ? R.drawable.ic_nota : R.drawable.ic_mapa).mutate();
        d.setTint(p[3]);
        botonModo.setText("");
        botonModo.setPadding(0, (int) (14 * getResources().getDisplayMetrics().density), 0, 0);
        botonModo.setCompoundDrawablesWithIntrinsicBounds(null, d, null, null);
        botonModo.setBackgroundColor(p[5]);
    }

    private static boolean mapaCompleto = false;

    private void abrirMapaEnBloque() { abrirMapa(false, false); }

    /** completo: la ventana de Maps ocupa todo lo de debajo de la barra; si no, solo el bloque del coche. */
    private void abrirMapa(boolean completo, boolean cambiando) {
        mapaCompleto = completo;
        PackageManager pm = getPackageManager();
        Intent intent = pm.getLaunchIntentForPackage(MAPS_PKG);
        if (intent == null) {
            Toast.makeText(this, "Google Maps no esta instalado", Toast.LENGTH_SHORT).show();
            return;
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        // Cambiar de bloque a pantalla completa (o al reves) necesita tarea nueva: una ventana flotante no se redimensiona al relanzar.
        if (cambiando) intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK);
        if (cambiando) { // la ROM recuerda los limites de la ultima ventana: se borran para que valgan los nuevos
            try { Class.forName("android.qf.os.QFApi").getMethod("clearLaunchParamsForPackages", String.class).invoke(null, MAPS_PKG); }
            catch (Throwable t) { Log.w("Launcher", "clearLaunchParams", t); }
        }
        try {
            android.app.ActivityOptions opciones = android.app.ActivityOptions.makeBasic();
            int[] pos = new int[2];
            bloqueCoche.getLocationOnScreen(pos);
            if (completo) {
                int[] arriba = new int[2];
                findViewById(R.id.contenedorPrincipal).getLocationOnScreen(arriba);
                android.util.DisplayMetrics dm = getResources().getDisplayMetrics();
                opciones.setLaunchBounds(new android.graphics.Rect(0, arriba[1], dm.widthPixels, dm.heightPixels));
            } else {
                opciones.setLaunchBounds(new android.graphics.Rect(
                        pos[0], pos[1], pos[0] + bloqueCoche.getWidth(), pos[1] + bloqueCoche.getHeight()));
            }
            // WINDOWING_MODE_FREEFORM = 5; setLaunchWindowingMode es API oculta.
            android.app.ActivityOptions.class
                    .getMethod("setLaunchWindowingMode", int.class).invoke(opciones, 5);
            enableFreeform();
            startActivity(intent, opciones.toBundle());
            mapaAbierto = true;
        } catch (Throwable t) {
            Log.w("Launcher", "Freeform no disponible, Maps a pantalla completa", t);
            try {
                startActivity(intent);
            } catch (Exception e) {
                Toast.makeText(this, "No se pudo abrir Maps", Toast.LENGTH_SHORT).show();
            }
        }
    }

    // ---- Dock editable (E6): se guarda en preferencias; apretado largo cambia, mueve o quita ----
    private static final int MAX_DOCK = 8;
    private List<AppInfo> todasLasApps = new ArrayList<>();
    private final List<String> favoritos = new ArrayList<>(); // ComponentName.flattenToString

    private AppInfo appPorClave(String clave) {
        for (AppInfo a : todasLasApps) if (a.component.flattenToString().equals(clave)) return a;
        return null;
    }

    private void cargarFavoritos() {
        favoritos.clear();
        android.content.SharedPreferences pref = getSharedPreferences("dock", MODE_PRIVATE);
        String guardado = pref.getString("lista", null);
        if (guardado != null) {
            for (String c : guardado.split("\\|")) if (!c.isEmpty() && appPorClave(c) != null) favoritos.add(c);
        } else {
            for (int i = 0; i < Math.min(FAVORITOS_EN_DOCK, todasLasApps.size()); i++) {
                favoritos.add(todasLasApps.get(i).component.flattenToString());
            }
            guardarFavoritos();
        }
    }

    private void guardarFavoritos() {
        getSharedPreferences("dock", MODE_PRIVATE).edit().putString("lista", android.text.TextUtils.join("|", favoritos)).apply();
    }

    private void construirDock(List<AppInfo> apps) {
        todasLasApps = apps;
        cargarFavoritos();
        pintarDock();
    }

    private void pintarDock() {
        dockFavoritos.removeAllViews();
        for (int i = 0; i < favoritos.size(); i++) {
            AppInfo info = appPorClave(favoritos.get(i));
            if (info == null) continue;
            final int posicion = i;
            ImageView icono = (ImageView) getLayoutInflater().inflate(R.layout.item_dock_icon, dockFavoritos, false);
            icono.setImageDrawable(info.icon);
            icono.setOnClickListener(v -> abrirApp(info));
            icono.setOnLongClickListener(v -> { menuDock(posicion, info); return true; });
            dockFavoritos.addView(icono);
        }
        if (favoritos.size() < MAX_DOCK) {
            TextView mas = new TextView(this);
            mas.setText("+");
            mas.setTextSize(30);
            mas.setGravity(android.view.Gravity.CENTER);
            mas.setTextColor((modoOscuro ? PALETA_OSCURA : PALETA_CLARA)[3]);
            mas.setBackgroundColor((modoOscuro ? PALETA_OSCURA : PALETA_CLARA)[5]);
            android.widget.LinearLayout.LayoutParams lp = new android.widget.LinearLayout.LayoutParams(64, 64);
            dockFavoritos.addView(mas, lp);
            mas.setOnClickListener(v -> elegirApp("Agregar al dock", this::agregarAlDock));
        }
    }

    private void menuDock(int posicion, AppInfo info) {
        java.util.List<String> op = new ArrayList<>();
        if (posicion > 0) op.add("Mover a la izquierda");
        if (posicion < favoritos.size() - 1) op.add("Mover a la derecha");
        op.add("Cambiar por otra app");
        op.add("Quitar del dock");
        new android.app.AlertDialog.Builder(this).setTitle(info.label)
                .setItems(op.toArray(new String[0]), (d, cual) -> {
                    String t = op.get(cual);
                    if (t.startsWith("Mover a la izq")) java.util.Collections.swap(favoritos, posicion, posicion - 1);
                    else if (t.startsWith("Mover a la der")) java.util.Collections.swap(favoritos, posicion, posicion + 1);
                    else if (t.startsWith("Quitar")) favoritos.remove(posicion);
                    else { elegirApp("Poner en su lugar", a -> { favoritos.set(posicion, a.component.flattenToString()); guardarFavoritos(); pintarDock(); }); return; }
                    guardarFavoritos();
                    pintarDock();
                }).show();
    }

    private interface AlElegir { void app(AppInfo a); }

    /** Lista de apps con su icono y nombre (para elegir cual poner en el dock). */
    private void elegirApp(String titulo, AlElegir alElegir) {
        final int fg = (modoOscuro ? PALETA_OSCURA : PALETA_CLARA)[2];
        android.widget.ListAdapter adaptador = new android.widget.BaseAdapter() {
            @Override public int getCount() { return todasLasApps.size(); }
            @Override public Object getItem(int i) { return todasLasApps.get(i); }
            @Override public long getItemId(int i) { return i; }
            @Override
            public View getView(int i, View v, ViewGroup parent) {
                android.widget.LinearLayout fila = new android.widget.LinearLayout(MainActivity.this);
                fila.setOrientation(android.widget.LinearLayout.HORIZONTAL);
                fila.setGravity(android.view.Gravity.CENTER_VERTICAL);
                fila.setPadding(24, 8, 24, 8);
                ImageView ic = new ImageView(MainActivity.this);
                ic.setImageDrawable(todasLasApps.get(i).icon);
                fila.addView(ic, new android.widget.LinearLayout.LayoutParams(56, 56));
                TextView t = new TextView(MainActivity.this);
                t.setText(todasLasApps.get(i).label);
                t.setTextSize(16);
                t.setTextColor(0xFFFFFFFF);
                t.setPadding(24, 0, 0, 0);
                fila.addView(t);
                return fila;
            }
        };
        new android.app.AlertDialog.Builder(this).setTitle(titulo)
                .setAdapter(adaptador, (d, cual) -> alElegir.app(todasLasApps.get(cual))).show();
    }

    /** Desde la boveda: apretado largo sobre una app la agrega al dock (si esta lleno, pregunta cual reemplazar). */
    private void agregarAlDock(AppInfo info) {
        String clave = info.component.flattenToString();
        if (favoritos.contains(clave)) {
            Toast.makeText(this, info.label + " ya esta en el dock", Toast.LENGTH_SHORT).show();
            return;
        }
        if (favoritos.size() < MAX_DOCK) {
            favoritos.add(clave);
            guardarFavoritos();
            pintarDock();
            Toast.makeText(this, info.label + " agregada al dock", Toast.LENGTH_SHORT).show();
            return;
        }
        final java.util.List<AppInfo> enDock = new ArrayList<>();
        for (String f : favoritos) { AppInfo a = appPorClave(f); if (a != null) enDock.add(a); }
        android.widget.ListAdapter adaptador = new android.widget.BaseAdapter() {
            @Override public int getCount() { return enDock.size(); }
            @Override public Object getItem(int i) { return enDock.get(i); }
            @Override public long getItemId(int i) { return i; }
            @Override
            public View getView(int i, View v, ViewGroup parent) {
                android.widget.LinearLayout fila = new android.widget.LinearLayout(MainActivity.this);
                fila.setGravity(android.view.Gravity.CENTER_VERTICAL);
                fila.setPadding(24, 8, 24, 8);
                ImageView ic = new ImageView(MainActivity.this);
                ic.setImageDrawable(enDock.get(i).icon);
                fila.addView(ic, new android.widget.LinearLayout.LayoutParams(56, 56));
                TextView t = new TextView(MainActivity.this);
                t.setText(enDock.get(i).label);
                t.setTextSize(16);
                t.setTextColor(0xFFFFFFFF);
                t.setPadding(24, 0, 0, 0);
                fila.addView(t);
                return fila;
            }
        };
        new android.app.AlertDialog.Builder(this).setTitle("El dock esta lleno. ¿A cuál reemplazo?")
                .setAdapter(adaptador, (d, cual) -> { favoritos.set(cual, clave); guardarFavoritos(); pintarDock(); }).show();
    }

    private void abrirVault() {
        vaultOverlay.setVisibility(View.VISIBLE);
    }

    private void cerrarVault() {
        vaultOverlay.setVisibility(View.GONE);
    }

    private static boolean mapaAbierto = false; // static: la actividad se recrea al abrir Maps en ventana

    // ---- Ajustes del visualizador (se abren tocando su nombre) ----
    private void guardarViz(String clave, Object valor) {
        android.content.SharedPreferences.Editor e = getSharedPreferences("viz", MODE_PRIVATE).edit();
        if (valor instanceof Integer) e.putInt(clave, (Integer) valor); else e.putString(clave, String.valueOf(valor));
        e.apply();
        enviarEstadoViz();
    }

    private void menuVisualizador() {
        android.content.SharedPreferences a = getSharedPreferences("viz", MODE_PRIVATE);
        final int[] tiempos = {0, 60, 180, 300, 900, -1};
        final String[] nombresTiempo = {"Apagado", "Cada 1 min", "Cada 3 min", "Cada 5 min", "Cada 15 min", "Al azar"};
        int auto = a.getInt("auto", 0);
        String tiempoTxt = "Apagado";
        for (int i = 0; i < tiempos.length; i++) if (tiempos[i] == auto) tiempoTxt = nombresTiempo[i];
        final String[] calidades = {"auto", "alta", "media", "baja", "ahorro"};
        final String[] nombresCalidad = {"Automática", "Alta", "Media", "Baja", "Ahorro (30 fps)"};
        String calTxt = a.getString("quality", "auto");
        for (int i = 0; i < calidades.length; i++) if (calidades[i].equals(calTxt)) calTxt = nombresCalidad[i];
        final String[] items = {
                "Elegir visualizador",
                "Cambio automático: " + tiempoTxt,
                "Orden: " + (a.getInt("random", 0) == 1 ? "aleatorio" : "en secuencia"),
                "Calidad: " + calTxt};
        new android.app.AlertDialog.Builder(this).setTitle("Visualizador").setItems(items, (d, cual) -> {
            if (cual == 0) {
                webVisualizador.evaluateJavascript("window.vizNombres&&window.vizNombres()", r -> {
                    try {
                        org.json.JSONArray arr = new org.json.JSONArray(new org.json.JSONTokener(r).nextValue().toString());
                        final String[] n = new String[arr.length()];
                        for (int i = 0; i < n.length; i++) n[i] = arr.getString(i);
                        new android.app.AlertDialog.Builder(this).setTitle("Elegir visualizador")
                                .setItems(n, (d2, i) -> webVisualizador.evaluateJavascript("window.vizIr(" + i + ")", null)).show();
                    } catch (Exception e) { Log.w("Launcher", "Sin lista de visualizadores", e); }
                });
            } else if (cual == 1) {
                new android.app.AlertDialog.Builder(this).setTitle("Cambio automático")
                        .setItems(nombresTiempo, (d2, i) -> guardarViz("auto", tiempos[i])).show();
            } else if (cual == 2) {
                new android.app.AlertDialog.Builder(this).setTitle("Orden")
                        .setItems(new String[]{"En secuencia", "Aleatorio"}, (d2, i) -> guardarViz("random", i)).show();
            } else {
                new android.app.AlertDialog.Builder(this).setTitle("Calidad")
                        .setItems(nombresCalidad, (d2, i) -> guardarViz("quality", calidades[i])).show();
            }
        }).show();
    }

    private static boolean vizPantallaCompleta = false;

    // Boton de pantalla completa: abre a pantalla completa lo que este en el bloque (Maps o el visualizador).
    /** Maps esta a la vista (en el bloque) aunque el launcher se haya recreado. */
    private boolean mapsVisible() {
        try {
            Object r = Class.forName("android.qf.os.QFApi").getMethod("isFreeformTask", Context.class, String.class).invoke(null, this, MAPS_PKG);
            if (r instanceof Boolean && (Boolean) r) return true;
        } catch (Throwable ignored) { }
        return false;
    }

    private void alternarVisualizador() {
        if (mapaAbierto || mapsVisible()) {
            // Con la vista de mapa, el boton solo abre la aplicacion de Maps (sin pedir pantalla completa)
            Intent im = getPackageManager().getLaunchIntentForPackage(MAPS_PKG);
            if (im != null) {
                im.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                try { startActivity(im); } catch (Exception e) { Log.w("Launcher", "No se pudo abrir Maps", e); }
            }
            return;
        }
        vizPantallaCompleta = !vizPantallaCompleta;
        aplicarPantallaCompleta();
    }

    private void aplicarPantallaCompleta() {
        findViewById(R.id.botonSalirCompleto).setVisibility(vizPantallaCompleta && controlesVisualizador.getVisibility() == View.VISIBLE ? View.VISIBLE : View.GONE);
        webVisualizador.evaluateJavascript("window.vizSetInteractivo&&window.vizSetInteractivo(" + vizPantallaCompleta + ")", null);
        int v = vizPantallaCompleta ? View.GONE : View.VISIBLE;
        findViewById(R.id.columnaDerecha).setVisibility(v);
        findViewById(R.id.dock).setVisibility(v);
        android.view.ViewGroup.MarginLayoutParams lp = (android.view.ViewGroup.MarginLayoutParams) bloqueCoche.getLayoutParams();
        int m = vizPantallaCompleta ? 0 : (int) (12 * getResources().getDisplayMetrics().density);
        lp.setMargins(m, m, m, m);
        bloqueCoche.setLayoutParams(lp);
        // Oculta tambien las barras del sistema (sin borde ni franja)
        getWindow().getDecorView().setSystemUiVisibility(vizPantallaCompleta
                ? (View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                   | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION)
                : View.SYSTEM_UI_FLAG_VISIBLE);
    }

    // El visualizador es la unica vista del bloque del coche (el auto estatico se quito el 15 dic 2026).
    private void mostrarVisualizador() {
        mostrandoVisualizador = true;
        if (webVisualizador.getUrl() == null) {
            webVisualizador.loadUrl("file:///android_asset/viz/index.html");
        }
        webVisualizador.onResume();
        webVisualizador.setVisibility(View.VISIBLE);
        controlesVisualizador.setVisibility(View.VISIBLE);
        panelVelocidad.setVisibility(View.GONE); // el velocimetro lo dibuja «Carretera»
        enviarEstadoViz();
        carroAnimado.detener();
        carroAnimado.setVisibility(View.GONE);
    }

    // ---- Claro de dia y oscuro de noche (amanecer y atardecer calculados con la ultima ubicacion) ----
    // El boton fija el modo hasta el siguiente amanecer o atardecer; entonces vuelve al automatico.
    private boolean manualActivo = false;
    private int diaAplicado = -1; // 1 dia, 0 noche, -1 sin saber
    private final Runnable tickTema = new Runnable() {
        @Override
        public void run() {
            actualizarTemaAutomatico();
            uiHandler.postDelayed(this, 30000);
        }
    };

    private void alternarTema() {
        modoOscuro = !modoOscuro;
        manualActivo = true;
        aplicarTema();
    }

    private boolean esDeDia() {
        double[] pos = ultimaUbicacion();
        java.util.Calendar u = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"));
        double ahoraMin = u.get(java.util.Calendar.HOUR_OF_DAY) * 60.0 + u.get(java.util.Calendar.MINUTE);
        if (pos != null) {
            int doy = u.get(java.util.Calendar.DAY_OF_YEAR);
            double g = 2 * Math.PI / 365 * (doy - 1);
            double eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
                    - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
            double dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
                    + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
            double lat = Math.toRadians(pos[0]);
            double c = Math.cos(Math.toRadians(90.833)) / (Math.cos(lat) * Math.cos(dec)) - Math.tan(lat) * Math.tan(dec);
            if (c >= -1 && c <= 1) {
                double ha = Math.toDegrees(Math.acos(c));
                double sale = ((720 - 4 * (pos[1] + ha) - eq) % 1440 + 1440) % 1440;
                double pone = ((720 - 4 * (pos[1] - ha) - eq) % 1440 + 1440) % 1440;
                return sale < pone ? (ahoraMin >= sale && ahoraMin < pone) : (ahoraMin >= sale || ahoraMin < pone);
            }
        }
        // Sin ubicacion conocida todavia: horario aproximado hora local, 7:00 a 19:00
        int h = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY);
        return h >= 7 && h < 19;
    }

    private double[] ultimaUbicacion() {
        android.content.SharedPreferences pref = getSharedPreferences("sol", MODE_PRIVATE);
        try {
            if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                android.location.LocationManager lm = getSystemService(android.location.LocationManager.class);
                android.location.Location mejor = null;
                for (String prov : new String[]{"gps", "network", "passive"}) {
                    android.location.Location l = lm.getLastKnownLocation(prov);
                    if (l != null && (mejor == null || l.getTime() > mejor.getTime())) mejor = l;
                }
                if (mejor != null) {
                    pref.edit().putFloat("lat", (float) mejor.getLatitude()).putFloat("lon", (float) mejor.getLongitude()).apply();
                }
            }
        } catch (Throwable ignored) {
        }
        if (!pref.contains("lat")) return null;
        return new double[]{pref.getFloat("lat", 0), pref.getFloat("lon", 0)};
    }

    /** 0 noche, 1 dia, con transicion suave de unos 12 grados de sol (amanecer y atardecer). Null si el modo esta fijado a mano. */
    private volatile double luzAuto = -1;

    private String luzParaViz() {
        if (manualActivo) return modoOscuro ? "0" : "1";
        if (luzAuto < 0) return "null";
        return String.format(java.util.Locale.US, "%.3f", luzAuto);
    }

    private double calcularLuz() {
        double[] pos = ultimaUbicacion();
        java.util.Calendar u = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"));
        double ahoraMin = u.get(java.util.Calendar.HOUR_OF_DAY) * 60.0 + u.get(java.util.Calendar.MINUTE);
        double elev;
        if (pos != null) {
            int doy = u.get(java.util.Calendar.DAY_OF_YEAR);
            double g = 2 * Math.PI / 365 * (doy - 1);
            double eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
                    - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
            double dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
                    + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
            double lat = Math.toRadians(pos[0]);
            double h = Math.toRadians((ahoraMin + eq + 4 * pos[1]) / 4 - 180);
            double sen = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h);
            elev = Math.toDegrees(Math.asin(Math.max(-1, Math.min(1, sen))));
        } else {
            java.util.Calendar l = java.util.Calendar.getInstance();
            double hora = l.get(java.util.Calendar.HOUR_OF_DAY) + l.get(java.util.Calendar.MINUTE) / 60.0;
            elev = 60 * Math.sin((hora - 6) / 12 * Math.PI); // aproximado: sale a las 6, se pone a las 18
        }
        double x = Math.max(0, Math.min(1, (elev + 6) / 12));
        return x * x * (3 - 2 * x);
    }

    private void actualizarTemaAutomatico() {
        luzAuto = calcularLuz();
        int dia = esDeDia() ? 1 : 0;
        if (dia != diaAplicado) {
            diaAplicado = dia;
            manualActivo = false; // paso un amanecer o un atardecer: se acaba lo fijado a mano
            modoOscuro = dia == 0;
            aplicarTema();
        }
    }

    private void aplicarTema() {
        int[] p = modoOscuro ? PALETA_OSCURA : PALETA_CLARA;
        int fondo = p[0], panel = p[1], textoPrincipal = p[2], acento = p[3], textoSecundario = p[4], botonDock = p[5];

        raiz.setBackgroundColor(fondo);
        dock.setBackgroundColor(panel);
        bloqueCoche.setBackgroundColor(panel);
        tarjetaFechaHora.setBackgroundColor(panel);
        tarjetaAudioTemp.setBackgroundColor(panel);

        textoVelocidad.setTextColor(textoPrincipal);
        textoTemperatura.setTextColor(textoPrincipal);
        textoHora.setTextColor(textoPrincipal);
        textoAmPm.setTextColor(acento);
        textoFecha.setTextColor(acento);
        textoEstadoCan.setTextColor(textoSecundario);
        textoObd.setTextColor(textoSecundario);

        botonAudioPrev.setTextColor(textoPrincipal);
        botonAudioNext.setTextColor(textoPrincipal);
        botonAudioPlay.setTextColor(fondo);
        botonAudioPlay.setBackgroundColor(acento);

        botonTema.setTextColor(acento);
        botonTema.setBackgroundColor(botonDock);
        botonTema.setText(modoOscuro ? "☀" : "☽");
        pintarBotonModo();
        botonCambiarVista.setTextColor(acento);
        botonCambiarVista.setBackgroundColor(botonDock);
        botonTodasApps.setTextColor(panel);
        botonTodasApps.setBackgroundColor(acento);
        carroAnimado.setModoOscuro(modoOscuro);
        textoTitulo.setTextColor(textoPrincipal);
        if (todasLasApps != null && !todasLasApps.isEmpty()) pintarDock();
        textoArtista.setTextColor(acento);
        if (adaptadorApps != null) {
            adaptadorApps.colorTexto = textoPrincipal;
            adaptadorApps.notifyDataSetChanged();
        }
        enviarEstadoViz();

        ViewGroup vaultPanel = (ViewGroup) ((ViewGroup) vaultOverlay).getChildAt(0);
        vaultPanel.setBackgroundColor(fondo);
        botonCerrarVault.setTextColor(textoPrincipal);
        botonCerrarVault.setBackgroundColor(panel);
    }

    private List<AppInfo> cargarAppsInstaladas() {
        List<AppInfo> apps = new ArrayList<>();
        PackageManager pm = getPackageManager();
        Intent intent = new Intent(Intent.ACTION_MAIN);
        intent.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> resolveInfos = pm.queryIntentActivities(intent, 0);
        String ownPackage = getPackageName();
        for (ResolveInfo ri : resolveInfos) {
            String pkg = ri.activityInfo.packageName;
            if (ownPackage.equals(pkg)) continue;
            String label = ri.loadLabel(pm).toString();
            ComponentName component = new ComponentName(pkg, ri.activityInfo.name);
            apps.add(new AppInfo(label, ri.loadIcon(pm), component));
        }
        Collections.sort(apps, Comparator.comparing(a -> a.label.toLowerCase()));
        return apps;
    }

    @Override
    protected void onResume() {
        super.onResume();
        actualizarTemaAutomatico();
        aplicarTema();
        actualizador.revisar();
        pintarBotonModo();
        uiHandler.removeCallbacks(tickTema);
        uiHandler.postDelayed(tickTema, 60000);
        if (mostrandoVisualizador) {
            webVisualizador.onResume();
            iniciarAnalizador();
        } else {
            carroAnimado.iniciar();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        uiHandler.removeCallbacks(tickTema);
        if (mostrandoVisualizador) {
            webVisualizador.onPause();
        }
        detenerAnalizador();
        carroAnimado.detener();
    }

    @Override
    public void onBackPressed() {
        if (vaultOverlay.getVisibility() == View.VISIBLE) {
            cerrarVault();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        uiHandler.removeCallbacks(actualizarReloj);
        detenerAnalizador();
        soltarAnalizador();
        if (servicioConectado) {
            servicioCoche.removeListener(this);
            unbindService(conexionServicioCoche);
            servicioConectado = false;
        }
        webVisualizador.destroy();
    }
}
