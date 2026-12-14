package com.lafortalezaceramica.launcher;

import android.app.Activity;
import android.app.ActivityOptions;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Rect;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.RemoteException;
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

public class MainActivity extends Activity {

    private static final String TAG = "FortalezaLauncher";
    private static final String QF_VEHICLE_PKG = "com.qf.vehicle";
    private static final String QF_VEHICLE_SERVICE = "com.qf.vehicle.service.VehicleService";
    private static final String TORQUE_PKG = "org.prowl.torque";
    private static final String TORQUE_SERVICE = "org.prowl.torque.remote.TorqueService";
    private static final String MAPS_PKG = "com.google.android.apps.maps";
    private static final long TORQUE_POLL_MS = 2000;
    private static final long RELOJ_POLL_MS = 15_000;
    private static final int FAVORITOS_EN_DOCK = 6;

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
    private TextView textoVelocidad;
    private TextView textoEstadoCan;
    private TextView textoTemperatura;
    private TextView textoObd;
    private TextView textoHora;
    private TextView textoAmPm;
    private TextView textoFecha;
    private TextView botonTema;
    private TextView botonCambiarVista;
    private TextView botonTodasApps;
    private TextView botonCerrarVault;
    private TextView botonAudioPrev;
    private TextView botonAudioPlay;
    private TextView botonAudioNext;
    private LinearLayout dockFavoritos;
    private WebView webVisualizador;
    private boolean mostrandoVisualizador = false;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());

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

    private CanbusFeatureClient canbusClient;
    private final CanbusCallback canbusCallback = new CanbusCallback() {
        @Override
        public void onGetPackedData(byte[] data) {
            if (data == null || data.length < 10) return;
            if (data[0] != (byte) 0x98 || data[1] != 2) return; // no es CarbodyState
            final int velocidad = ((data[8] & 0xFF) << 8) | (data[9] & 0xFF);
            uiHandler.post(() -> textoVelocidad.setText(String.valueOf(velocidad)));
        }
    };

    private final ServiceConnection canbusConnection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder service) {
            canbusClient = new CanbusFeatureClient(service);
            try {
                canbusClient.initCanbusSdkConfig((byte) 0, "QFApp", "832ded976b28e7ee81a688a4f4095331");
                canbusClient.addCarbodyStateCallBack(canbusCallback);
                textoEstadoCan.setText("Conectado al coche");
            } catch (RemoteException e) {
                Log.e(TAG, "Error al conectar con el CAN bus", e);
                textoEstadoCan.setText("Sin datos del coche");
            }
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            canbusClient = null;
            textoEstadoCan.setText("Se perdio la conexion con el coche");
            // el coche sigue andando: reintentamos la conexion sola
            uiHandler.postDelayed(MainActivity.this::conectarConElCoche, 3000);
        }
    };

    private TorqueClient torqueClient;
    private final Runnable sondeoObd2 = new Runnable() {
        @Override
        public void run() {
            if (torqueClient != null) {
                try {
                    boolean conectado = torqueClient.isConnectedToECU();
                    if (conectado) {
                        double[] valores = torqueClient.getPIDValuesAsDouble(new String[]{"0x0105"});
                        if (valores != null && valores.length >= 1) {
                            final double temp = valores[0];
                            uiHandler.post(() -> {
                                textoTemperatura.setText(String.format("%.0f", temp));
                                textoObd.setText("OBD2 conectado");
                            });
                        }
                    } else {
                        uiHandler.post(() -> textoObd.setText("OBD2 sin conexion al motor"));
                    }
                } catch (RemoteException e) {
                    Log.e(TAG, "Error leyendo Torque/OBD2", e);
                }
            }
            uiHandler.postDelayed(this, TORQUE_POLL_MS);
        }
    };

    private final ServiceConnection torqueConnection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder service) {
            torqueClient = new TorqueClient(service);
            uiHandler.post(sondeoObd2);
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            torqueClient = null;
            uiHandler.postDelayed(MainActivity.this::conectarConTorque, 3000);
        }
    };

    private void conectarConTorque() {
        Intent intent = new Intent();
        intent.setClassName(TORQUE_PKG, TORQUE_SERVICE);
        try {
            boolean bound = bindService(intent, torqueConnection, Context.BIND_AUTO_CREATE);
            if (!bound) {
                textoObd.setText("No se encontro Torque");
            }
        } catch (Exception e) {
            Log.e(TAG, "No se pudo conectar con Torque", e);
            textoObd.setText("Sin acceso a Torque");
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        raiz = findViewById(R.id.raiz);
        dock = findViewById(R.id.dock);
        vaultOverlay = findViewById(R.id.vaultOverlay);
        bloqueCoche = findViewById(R.id.bloqueCoche);
        panelVelocidad = findViewById(R.id.panelVelocidad);
        tarjetaFechaHora = findViewById(R.id.tarjetaFechaHora);
        tarjetaAudioTemp = findViewById(R.id.tarjetaAudioTemp);
        textoVelocidad = findViewById(R.id.textoVelocidad);
        textoEstadoCan = findViewById(R.id.textoEstadoCan);
        textoTemperatura = findViewById(R.id.textoTemperatura);
        textoObd = findViewById(R.id.textoObd);
        textoHora = findViewById(R.id.textoHora);
        textoAmPm = findViewById(R.id.textoAmPm);
        textoFecha = findViewById(R.id.textoFecha);
        botonTema = findViewById(R.id.botonTema);
        botonCambiarVista = findViewById(R.id.botonCambiarVista);
        botonTodasApps = findViewById(R.id.botonTodasApps);
        botonCerrarVault = findViewById(R.id.botonCerrarVault);
        botonAudioPrev = findViewById(R.id.botonAudioPrev);
        botonAudioPlay = findViewById(R.id.botonAudioPlay);
        botonAudioNext = findViewById(R.id.botonAudioNext);
        dockFavoritos = findViewById(R.id.dockFavoritos);
        webVisualizador = findViewById(R.id.webVisualizador);
        webVisualizador.getSettings().setJavaScriptEnabled(true);
        webVisualizador.getSettings().setDomStorageEnabled(true);
        webVisualizador.getSettings().setAllowFileAccess(true);
        webVisualizador.getSettings().setAllowFileAccessFromFileURLs(true);
        webVisualizador.getSettings().setAllowUniversalAccessFromFileURLs(true);
        webVisualizador.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                Log.d(TAG, "WebView: " + cm.message() + " (" + cm.sourceId() + ":" + cm.lineNumber() + ")");
                return true;
            }
        });

        botonCambiarVista.setOnClickListener(v -> alternarVisualizador());
        botonTema.setOnClickListener(v -> alternarTema());
        botonTodasApps.setOnClickListener(v -> abrirVault());
        botonCerrarVault.setOnClickListener(v -> cerrarVault());
        vaultOverlay.setOnClickListener(v -> cerrarVault());
        panelVelocidad.setOnClickListener(v -> abrirMapaEnBloque());
        botonAudioPrev.setOnClickListener(v -> enviarTeclaMedia(KeyEvent.KEYCODE_MEDIA_PREVIOUS));
        botonAudioPlay.setOnClickListener(v -> enviarTeclaMedia(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE));
        botonAudioNext.setOnClickListener(v -> enviarTeclaMedia(KeyEvent.KEYCODE_MEDIA_NEXT));

        List<AppInfo> apps = cargarAppsInstaladas();
        construirDock(apps);

        GridView gridApps = findViewById(R.id.gridApps);
        AppGridAdapter adapter = new AppGridAdapter(this, apps);
        gridApps.setAdapter(adapter);
        gridApps.setOnItemClickListener((AdapterView<?> parent, android.view.View view, int position, long id) -> {
            abrirApp(apps.get(position));
            cerrarVault();
        });

        uiHandler.post(actualizarReloj);
        conectarConElCoche();
        conectarConTorque();
    }

    private void abrirApp(AppInfo info) {
        Intent intent = new Intent(Intent.ACTION_MAIN);
        intent.addCategory(Intent.CATEGORY_LAUNCHER);
        intent.setComponent(info.component);
        try {
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, "No se pudo abrir " + info.label, Toast.LENGTH_SHORT).show();
        }
    }

    private void enviarTeclaMedia(int keyCode) {
        AudioManager audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager == null) return;
        long ahora = SystemClock.uptimeMillis();
        audioManager.dispatchMediaKeyEvent(new KeyEvent(ahora, ahora, KeyEvent.ACTION_DOWN, keyCode, 0));
        audioManager.dispatchMediaKeyEvent(new KeyEvent(ahora, ahora, KeyEvent.ACTION_UP, keyCode, 0));
    }

    private void abrirMapaEnBloque() {
        PackageManager pm = getPackageManager();
        Intent intent = pm.getLaunchIntentForPackage(MAPS_PKG);
        if (intent == null) {
            Toast.makeText(this, "Google Maps no esta instalado", Toast.LENGTH_SHORT).show();
            return;
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        try {
            Rect limites = new Rect();
            bloqueCoche.getGlobalVisibleRect(limites);
            ActivityOptions opciones = ActivityOptions.makeBasic();
            opciones.setLaunchBounds(limites);
            startActivity(intent, opciones.toBundle());
        } catch (Exception e) {
            Log.e(TAG, "No se pudo abrir Maps en modo ventana, se abre normal", e);
            try {
                startActivity(intent);
            } catch (Exception e2) {
                Toast.makeText(this, "No se pudo abrir Maps", Toast.LENGTH_SHORT).show();
            }
        }
    }

    private void construirDock(List<AppInfo> apps) {
        dockFavoritos.removeAllViews();
        int cuantos = Math.min(FAVORITOS_EN_DOCK, apps.size());
        for (int i = 0; i < cuantos; i++) {
            AppInfo info = apps.get(i);
            ImageView icono = (ImageView) getLayoutInflater().inflate(R.layout.item_dock_icon, dockFavoritos, false);
            icono.setImageDrawable(info.icon);
            icono.setOnClickListener(v -> abrirApp(info));
            dockFavoritos.addView(icono);
        }
    }

    private void abrirVault() {
        vaultOverlay.setVisibility(View.VISIBLE);
    }

    private void cerrarVault() {
        vaultOverlay.setVisibility(View.GONE);
    }

    private void alternarVisualizador() {
        mostrandoVisualizador = !mostrandoVisualizador;
        if (mostrandoVisualizador) {
            if (webVisualizador.getUrl() == null) {
                webVisualizador.loadUrl("file:///android_asset/viz/index.html");
            }
            webVisualizador.onResume();
            webVisualizador.setVisibility(View.VISIBLE);
        } else {
            webVisualizador.onPause();
            webVisualizador.setVisibility(View.GONE);
        }
    }

    private void alternarTema() {
        modoOscuro = !modoOscuro;
        aplicarTema();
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
        botonCambiarVista.setTextColor(acento);
        botonCambiarVista.setBackgroundColor(botonDock);
        botonTodasApps.setTextColor(panel);
        botonTodasApps.setBackgroundColor(acento);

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

    private void conectarConElCoche() {
        Intent intent = new Intent();
        intent.setClassName(QF_VEHICLE_PKG, QF_VEHICLE_SERVICE);
        intent.setAction("com.qf.vehicle.service.ACTION_CAN_SERVICE");
        try {
            boolean bound = bindService(intent, canbusConnection, Context.BIND_AUTO_CREATE);
            if (!bound) {
                textoEstadoCan.setText("No se encontro el servicio del coche");
                uiHandler.postDelayed(this::conectarConElCoche, 3000);
            }
        } catch (SecurityException e) {
            Log.e(TAG, "Sin permiso para conectar con el servicio del coche", e);
            textoEstadoCan.setText("Sin permiso para leer el coche");
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        aplicarTema();
        if (canbusClient == null) {
            conectarConElCoche();
        }
        if (torqueClient == null) {
            conectarConTorque();
        }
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
        uiHandler.removeCallbacks(sondeoObd2);
        uiHandler.removeCallbacks(actualizarReloj);
        try {
            unbindService(canbusConnection);
        } catch (Exception ignored) {
        }
        try {
            unbindService(torqueConnection);
        } catch (Exception ignored) {
        }
        webVisualizador.destroy();
    }
}
