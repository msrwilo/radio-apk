package com.lafortalezaceramica.launcher;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.RemoteException;
import android.util.Log;
import android.view.View;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.AdapterView;
import android.widget.GridView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

public class MainActivity extends Activity {

    private static final String TAG = "FortalezaLauncher";
    private static final String QF_VEHICLE_PKG = "com.qf.vehicle";
    private static final String QF_VEHICLE_SERVICE = "com.qf.vehicle.service.VehicleService";
    private static final String TORQUE_PKG = "org.prowl.torque";
    private static final String TORQUE_SERVICE = "org.prowl.torque.remote.TorqueService";
    private static final long TORQUE_POLL_MS = 2000;

    private TextView textoVelocidad;
    private TextView textoEstadoCan;
    private TextView textoRpm;
    private TextView textoGasolina;
    private TextView textoKilometraje;
    private TextView textoTemperatura;
    private TextView textoObd;
    private View panelDatos;
    private WebView webVisualizador;
    private boolean mostrandoVisualizador = false;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());

    private CanbusFeatureClient canbusClient;
    private final CanbusCallback canbusCallback = new CanbusCallback() {
        @Override
        public void onGetPackedData(byte[] data) {
            if (data == null || data.length < 19) return;
            if (data[0] != (byte) 0x98 || data[1] != 2) return; // no es CarbodyState
            final int velocidad = ((data[8] & 0xFF) << 8) | (data[9] & 0xFF);
            final int rpm = ((data[10] & 0xFF) << 8) | (data[11] & 0xFF);
            final float gasolina = (((data[12] & 0xFF) << 8) | (data[13] & 0xFF)) / 10.0f;
            final float kilometraje = ((((data[16] & 0xFF) << 16) | ((data[17] & 0xFF) << 8) | (data[18] & 0xFF))) / 10.0f;
            uiHandler.post(() -> {
                textoVelocidad.setText(String.valueOf(velocidad));
                textoRpm.setText(String.valueOf(rpm));
                textoGasolina.setText(String.format("%.1f", gasolina));
                textoKilometraje.setText(String.format("%.0f km", kilometraje));
            });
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
                        double[] valores = torqueClient.getPIDValuesAsDouble(
                                new String[]{"0x0105", "0x0104", "0x0111"});
                        if (valores != null && valores.length >= 3) {
                            final double temp = valores[0];
                            final double carga = valores[1];
                            final double acelerador = valores[2];
                            uiHandler.post(() -> {
                                textoTemperatura.setText(String.format("%.0f", temp));
                                textoObd.setText(String.format("Motor %.0f%% · Acel %.0f%%", carga, acelerador));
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

        textoVelocidad = findViewById(R.id.textoVelocidad);
        textoEstadoCan = findViewById(R.id.textoEstadoCan);
        textoRpm = findViewById(R.id.textoRpm);
        textoGasolina = findViewById(R.id.textoGasolina);
        textoKilometraje = findViewById(R.id.textoKilometraje);
        textoTemperatura = findViewById(R.id.textoTemperatura);
        textoObd = findViewById(R.id.textoObd);
        panelDatos = findViewById(R.id.panelDatos);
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

        View botonCambiarVista = findViewById(R.id.botonCambiarVista);
        botonCambiarVista.setOnClickListener(v -> alternarVisualizador());

        GridView gridApps = findViewById(R.id.gridApps);
        List<AppInfo> apps = cargarAppsInstaladas();
        AppGridAdapter adapter = new AppGridAdapter(this, apps);
        gridApps.setAdapter(adapter);
        gridApps.setOnItemClickListener((AdapterView<?> parent, android.view.View view, int position, long id) -> {
            AppInfo info = apps.get(position);
            Intent intent = new Intent(Intent.ACTION_MAIN);
            intent.addCategory(Intent.CATEGORY_LAUNCHER);
            intent.setComponent(info.component);
            try {
                startActivity(intent);
            } catch (Exception e) {
                Toast.makeText(this, "No se pudo abrir " + info.label, Toast.LENGTH_SHORT).show();
            }
        });

        conectarConElCoche();
        conectarConTorque();
    }

    private void alternarVisualizador() {
        mostrandoVisualizador = !mostrandoVisualizador;
        if (mostrandoVisualizador) {
            if (webVisualizador.getUrl() == null) {
                webVisualizador.loadUrl("file:///android_asset/viz/index.html");
            }
            webVisualizador.onResume();
            webVisualizador.setVisibility(View.VISIBLE);
            panelDatos.setVisibility(View.GONE);
        } else {
            webVisualizador.onPause();
            webVisualizador.setVisibility(View.GONE);
            panelDatos.setVisibility(View.VISIBLE);
        }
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
            }
        } catch (SecurityException e) {
            Log.e(TAG, "Sin permiso para conectar con el servicio del coche", e);
            textoEstadoCan.setText("Sin permiso para leer el coche");
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        uiHandler.removeCallbacks(sondeoObd2);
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
