package com.lafortalezaceramica.launcher;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Binder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.RemoteException;
import android.os.SystemClock;
import android.util.Log;

import java.util.ArrayList;
import java.util.List;

/**
 * Mantiene la conexion con el CAN bus del coche (com.qf.vehicle) y con
 * Torque/OBD2 en un servicio en primer plano, independiente del ciclo de
 * vida de la Activity del launcher. Mientras se conduce, la Activity puede
 * quedar en segundo plano largo rato (navegando con Maps, usando otra app
 * del dock) y el sistema puede recortarle los Handler/bindService; un
 * servicio en primer plano aguanta mucho mas sin que el OEM lo mate.
 */
public class CocheDataService extends Service {

    private static final String TAG = "FortalezaLauncher";
    private static final String QF_VEHICLE_PKG = "com.qf.vehicle";
    private static final String QF_VEHICLE_SERVICE = "com.qf.vehicle.service.VehicleService";
    private static final String TORQUE_PKG = "org.prowl.torque";
    private static final String TORQUE_SERVICE = "org.prowl.torque.remote.TorqueService";
    private static final long TORQUE_POLL_MS = 2000;
    private static final String CANAL_ID = "coche_datos";
    private static final int NOTIF_ID = 1;

    public interface Listener {
        void onVelocidad(int kmh);
        void onTemperatura(float gradosC);
        void onEstadoCan(String texto);
        void onEstadoObd(String texto);
        /** Giro del coche segun el rumbo del GPS, en grados por segundo (positivo = a la derecha). */
        default void onGiro(float gradosPorSeg) { }
        /** Volante de -1 (todo a la izquierda) a 1 (todo a la derecha) y RPM del motor, del CAN. */
        default void onCan(float volante, int rpm) { }
    }

    public class LocalBinder extends Binder {
        CocheDataService getService() {
            return CocheDataService.this;
        }
    }

    private final IBinder binder = new LocalBinder();
    private final List<Listener> listeners = new ArrayList<>();
    private final Handler uiHandler = new Handler(Looper.getMainLooper());

    private volatile int ultimaVelocidad = 0;
    private volatile float ultimaTemperatura = Float.NaN;
    private volatile String ultimoEstadoCan = "Conectando con el coche...";
    private volatile String ultimoEstadoObd = "";

    private volatile long ultimoGpsMs = -100000;
    private float ultimoRumbo = Float.NaN;
    private long ultimoRumboNs = 0;
    private boolean gpsActivo = false;

    private final LocationListener gpsListener = new LocationListener() {
        @Override
        public void onLocationChanged(Location l) {
            // Igual que el original: m/s a km/h, y por debajo de 3 km/h es 0 (ruido del GPS).
            int kmh = (int) (l.getSpeed() * 3.6f);
            if (kmh <= 3) kmh = 0;
            ultimoGpsMs = SystemClock.elapsedRealtime();
            ultimaVelocidad = kmh;
            final int v = kmh;
            uiHandler.post(() -> notificarVelocidad(v));
            // Giro: cambio de rumbo entre dos lecturas (solo andando, que parado el rumbo es ruido)
            float giro = 0f;
            if (kmh >= 8 && l.hasBearing()) {
                long t = l.getElapsedRealtimeNanos();
                if (!Float.isNaN(ultimoRumbo) && t > ultimoRumboNs) {
                    float d = l.getBearing() - ultimoRumbo;
                    if (d > 180) d -= 360;
                    if (d < -180) d += 360;
                    giro = d / ((t - ultimoRumboNs) / 1e9f);
                    giro = Math.max(-45f, Math.min(45f, giro));
                }
                ultimoRumbo = l.getBearing();
                ultimoRumboNs = t;
            } else {
                ultimoRumbo = Float.NaN;
            }
            final float g = giro;
            if (SystemClock.elapsedRealtime() - ultimoGiroscopioMs > 2000) uiHandler.post(() -> { for (Listener x : listeners) x.onGiro(g); });
        }
        @Override public void onStatusChanged(String p, int s, android.os.Bundle e) { }
        @Override public void onProviderEnabled(String p) { }
        @Override public void onProviderDisabled(String p) { }
    };

    /** Idempotente: se vuelve a llamar cuando el usuario concede el permiso de ubicacion. */
    /** Reintenta cada 10 s hasta que el GPS quede activo (el permiso puede llegar despues de arrancar el servicio). */
    private final Runnable reintentoGps = new Runnable() {
        @Override
        public void run() {
            iniciarGps();
        }
    };

    // ---- Giro desde el giroscopio de la pantalla: velocidad de giro alrededor de la vertical (da igual como este montada) ----
    private volatile long ultimoGiroscopioMs = -100000;
    private final float[] gravedad = new float[3];
    private boolean hayGravedad = false;
    private float giroSuave = 0f;
    private long ultimoEnvioGiroMs = 0, ultimoLogGiroMs = 0;
    private final android.hardware.SensorEventListener sensores = new android.hardware.SensorEventListener() {
        @Override
        public void onSensorChanged(android.hardware.SensorEvent e) {
            if (e.sensor.getType() == android.hardware.Sensor.TYPE_ACCELEROMETER) {
                if (!hayGravedad) { System.arraycopy(e.values, 0, gravedad, 0, 3); hayGravedad = true; }
                for (int i = 0; i < 3; i++) gravedad[i] += 0.02f * (e.values[i] - gravedad[i]); // pasa-bajos: quita las sacudidas
                return;
            }
            if (!hayGravedad) return;
            float n = (float) Math.sqrt(gravedad[0] * gravedad[0] + gravedad[1] * gravedad[1] + gravedad[2] * gravedad[2]);
            if (n < 1f) return;
            // giro alrededor de la vertical (positivo = a la izquierda); el rumbo del GPS crece a la derecha, por eso el signo
            float w = (float) Math.toDegrees(e.values[0] * gravedad[0] + e.values[1] * gravedad[1] + e.values[2] * gravedad[2]) / n;
            float giro = ultimaVelocidad >= 5 ? -w : 0f;
            giroSuave += 0.15f * (Math.max(-45f, Math.min(45f, giro)) - giroSuave);
            long ahora = SystemClock.elapsedRealtime();
            ultimoGiroscopioMs = ahora;
            if (ahora - ultimoEnvioGiroMs >= 60) {
                ultimoEnvioGiroMs = ahora;
                final float g = giroSuave;
                if (ahora - ultimoLogGiroMs > 2000) { ultimoLogGiroMs = ahora; Log.i("CocheData", "Giroscopio giro=" + g + " gradosPorSeg, " + ultimaVelocidad + " km/h, gravedad=" + gravedad[0] + "," + gravedad[1] + "," + gravedad[2]); }
                uiHandler.post(() -> { for (Listener x : listeners) x.onGiro(g); });
            }
        }
        @Override public void onAccuracyChanged(android.hardware.Sensor s, int a) { }
    };

    private void iniciarGiroscopio() {
        try {
            android.hardware.SensorManager sm = (android.hardware.SensorManager) getSystemService(SENSOR_SERVICE);
            android.hardware.Sensor gy = sm.getDefaultSensor(android.hardware.Sensor.TYPE_GYROSCOPE);
            android.hardware.Sensor ac = sm.getDefaultSensor(android.hardware.Sensor.TYPE_ACCELEROMETER);
            if (gy == null || ac == null) return;
            sm.registerListener(sensores, ac, android.hardware.SensorManager.SENSOR_DELAY_UI, uiHandler);
            sm.registerListener(sensores, gy, android.hardware.SensorManager.SENSOR_DELAY_GAME, uiHandler);
        } catch (Exception e) {
            Log.w("CocheData", "Giroscopio no disponible", e);
        }
    }

    private void iniciarGps() {
        if (!gpsActivo) { uiHandler.removeCallbacks(reintentoGps); uiHandler.postDelayed(reintentoGps, 10000); }
        if (gpsActivo) return;
        if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) return;
        try {
            LocationManager lm = getSystemService(LocationManager.class);
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, gpsListener, Looper.getMainLooper());
            gpsActivo = true;
        } catch (Exception e) {
            Log.w("CocheData", "GPS no disponible", e);
        }
    }

    private volatile float volante = 0f;
    private volatile int rpm = 0;
    private volatile long ultimoVolanteMs = 0;
    private int contadorVolante = 0, contadorRpm = 0, contadorCrudo = 0, contadorPaquetes = 0;
    private CanbusFeatureClient canbusClient;
    private TorqueClient torqueClient;

    private final CanbusCallback canbusCallback = new CanbusCallback() {
        @Override
        public void onGetSrcData(byte[] d) {
            if (++contadorCrudo % 20 == 1) {
                StringBuilder sb = new StringBuilder();
                for (int i = 0; d != null && i < Math.min(d.length, 24); i++) sb.append(String.format("%02x ", d[i]));
                Log.i("CocheData", "Trama cruda (" + (d == null ? 0 : d.length) + "): " + sb);
            }
        }

        @Override
        public void onGetPackedData(byte[] data) {
            if (++contadorPaquetes % 20 == 1 && data != null && data.length > 2) {
                Log.i("CocheData", "Paquete tipo " + data[1] + " de " + data.length + " bytes");
            }
            if (data == null || data.length < 10) return;
            if (data[0] == (byte) 0x98 && data[1] == 6) { // SwcAngle: angulo del volante
                int ang = (data[3] & 0xFF) | ((data[4] & 0x7F) << 8);
                if ((data[4] & 0x80) != 0) ang = -ang;
                int rango = (data[5] & 0xFF) | ((data[6] & 0xFF) << 8);
                if (rango <= 0) rango = 5200;
                volante = Math.max(-1f, Math.min(1f, ang / (float) rango));
                ultimoVolanteMs = SystemClock.elapsedRealtime();
                if (++contadorVolante % 20 == 1) Log.i("CocheData", "Volante crudo " + ang + " rango " + rango + " -> " + volante);
                uiHandler.post(() -> { for (Listener x : listeners) x.onCan(volante, rpm); });
                return;
            }
            if (data[0] != (byte) 0x98 || data[1] != 2) return; // no es CarbodyState
            if (data.length > 11) {
                rpm = ((data[10] & 0xFF) << 8) | (data[11] & 0xFF);
                if (++contadorRpm % 50 == 1) Log.i("CocheData", "RPM " + rpm);
                uiHandler.post(() -> { for (Listener x : listeners) x.onCan(volante, rpm); });
            }
            final int velocidad = ((data[8] & 0xFF) << 8) | (data[9] & 0xFF);
            // El launcher original saca los km/h del GPS; el CAN queda de respaldo
            // por si el GPS lleva mas de 5 s sin dar posicion.
            if (SystemClock.elapsedRealtime() - ultimoGpsMs < 5000) return;
            ultimaVelocidad = velocidad;
            uiHandler.post(() -> notificarVelocidad(velocidad));
        }
    };

    private final ServiceConnection canbusConnection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder service) {
            canbusClient = new CanbusFeatureClient(service);
            try {
                canbusClient.initCanbusSdkConfig((byte) 0, "QFApp", "832ded976b28e7ee81a688a4f4095331");
                canbusClient.addCarbodyStateCallBack(canbusCallback);
                try { canbusClient.addCanbusRawDataCallBack(canbusCallback); } catch (Exception e) { Log.w("CocheData", "Sin tramas crudas", e); }
                try { for (byte q : new byte[]{1, 2, 3, 32}) canbusClient.queryCanbusData(q); } catch (Exception e) { Log.w("CocheData", "Sin consulta", e); }
                try { canbusClient.addSwcAngleCallBack(canbusCallback); } catch (Exception e) { Log.w("CocheData", "Sin angulo del volante", e); }
                ultimoEstadoCan = "Conectado al coche";
                uiHandler.post(() -> notificarEstadoCan(ultimoEstadoCan));
            } catch (RemoteException e) {
                Log.e(TAG, "Error al conectar con el CAN bus", e);
                ultimoEstadoCan = "Sin datos del coche";
                uiHandler.post(() -> notificarEstadoCan(ultimoEstadoCan));
            }
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            canbusClient = null;
            ultimoEstadoCan = "Se perdio la conexion con el coche";
            uiHandler.post(() -> notificarEstadoCan(ultimoEstadoCan));
            uiHandler.postDelayed(CocheDataService.this::conectarConElCoche, 3000);
        }
    };

    private final Runnable sondeoObd2 = new Runnable() {
        @Override
        public void run() {
            if (torqueClient != null) {
                try {
                    boolean conectado = torqueClient.isConnectedToECU();
                    Log.i(TAG, "Torque conectadoECU=" + conectado);
                    if (conectado) {
                        double[] valores = null;
                        for (String id : new String[]{"05", "0x05", "0x0105", "0105"}) {
                            double[] v = torqueClient.getPIDValuesAsDouble(new String[]{id});
                            Log.i(TAG, "Torque PID " + id + "=" + (v == null ? "null" : java.util.Arrays.toString(v)));
                            if (v != null && v.length >= 1 && v[0] > 0) { valores = v; break; }
                        }
                        Log.i(TAG, "Torque PID 0x0105=" + (valores == null ? "null" : java.util.Arrays.toString(valores)));
                        if (valores != null && valores.length >= 1 && valores[0] > 0) {
                            final float temp = (float) valores[0];
                            ultimaTemperatura = temp;
                            ultimoEstadoObd = "OBD2 conectado";
                            uiHandler.post(() -> {
                                notificarTemperatura(temp);
                                notificarEstadoObd(ultimoEstadoObd);
                            });
                        }
                    } else {
                        ultimoEstadoObd = "OBD2 sin conexion al motor";
                        uiHandler.post(() -> notificarEstadoObd(ultimoEstadoObd));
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
            uiHandler.postDelayed(CocheDataService.this::conectarConTorque, 3000);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        iniciarPrimerPlano();
        conectarConElCoche();
        conectarConTorque();
        iniciarGps();
        iniciarGiroscopio();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        iniciarGps();
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return binder;
    }

    private void iniciarPrimerPlano() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            NotificationChannel canal = new NotificationChannel(CANAL_ID, "Datos del coche",
                    NotificationManager.IMPORTANCE_MIN);
            canal.setShowBadge(false);
            nm.createNotificationChannel(canal);
        }
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CANAL_ID)
                : new Notification.Builder(this);
        Notification notificacion = builder
                .setContentTitle("La Fortaleza")
                .setContentText("Leyendo velocidad y temperatura del coche")
                .setSmallIcon(android.R.drawable.sym_def_app_icon)
                .setOngoing(true)
                .build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notificacion, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIF_ID, notificacion);
        }
    }

    private void conectarConElCoche() {
        if (canbusClient != null) return;
        Intent intent = new Intent();
        intent.setClassName(QF_VEHICLE_PKG, QF_VEHICLE_SERVICE);
        intent.setAction("com.qf.vehicle.service.ACTION_CAN_SERVICE");
        try {
            boolean bound = bindService(intent, canbusConnection, Context.BIND_AUTO_CREATE);
            if (!bound) {
                ultimoEstadoCan = "No se encontro el servicio del coche";
                uiHandler.post(() -> notificarEstadoCan(ultimoEstadoCan));
                uiHandler.postDelayed(this::conectarConElCoche, 3000);
            }
        } catch (SecurityException e) {
            Log.e(TAG, "Sin permiso para conectar con el servicio del coche", e);
            ultimoEstadoCan = "Sin permiso para leer el coche";
            uiHandler.post(() -> notificarEstadoCan(ultimoEstadoCan));
        }
    }

    private void conectarConTorque() {
        if (torqueClient != null) return;
        Intent intent = new Intent();
        intent.setClassName(TORQUE_PKG, TORQUE_SERVICE);
        try {
            boolean bound = bindService(intent, torqueConnection, Context.BIND_AUTO_CREATE);
            if (!bound) {
                // El sistema del coche no deja arrancar Torque en segundo plano; la pantalla lo abre
                // una vez como app y aqui se reintenta cada 15 s hasta que enlace.
                try { unbindService(torqueConnection); } catch (Exception ignored) { }
                ultimoEstadoObd = "No se encontro Torque";
                uiHandler.post(() -> notificarEstadoObd(ultimoEstadoObd));
                uiHandler.postDelayed(this::conectarConTorque, 15000);
            }
        } catch (Exception e) {
            Log.e(TAG, "No se pudo conectar con Torque", e);
            ultimoEstadoObd = "Sin acceso a Torque";
            uiHandler.post(() -> notificarEstadoObd(ultimoEstadoObd));
        }
    }

    public boolean torqueEnlazado() { return torqueClient != null; }

    /** La pantalla ya abrio Torque: se vuelve a intentar enlazar ya. */
    public void reintentarTorque() {
        uiHandler.removeCallbacks(this::conectarConTorque);
        conectarConTorque();
    }

    public void addListener(Listener l) {
        listeners.add(l);
        // le mandamos de inmediato lo ultimo que sabemos, sin esperar al proximo dato
        l.onEstadoCan(ultimoEstadoCan);
        if (!ultimoEstadoObd.isEmpty()) l.onEstadoObd(ultimoEstadoObd);
        l.onVelocidad(ultimaVelocidad);
        if (!Float.isNaN(ultimaTemperatura)) l.onTemperatura(ultimaTemperatura);
    }

    public void removeListener(Listener l) {
        listeners.remove(l);
    }

    private void notificarVelocidad(int kmh) {
        for (Listener l : listeners) l.onVelocidad(kmh);
    }

    private void notificarTemperatura(float c) {
        for (Listener l : listeners) l.onTemperatura(c);
    }

    private void notificarEstadoCan(String texto) {
        for (Listener l : listeners) l.onEstadoCan(texto);
    }

    private void notificarEstadoObd(String texto) {
        for (Listener l : listeners) l.onEstadoObd(texto);
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        uiHandler.removeCallbacks(sondeoObd2);
        try { ((android.hardware.SensorManager) getSystemService(SENSOR_SERVICE)).unregisterListener(sensores); } catch (Exception ignored) { }
        try {
            getSystemService(LocationManager.class).removeUpdates(gpsListener);
        } catch (Exception ignored) {
        }
        try {
            unbindService(canbusConnection);
        } catch (Exception ignored) {
        }
        try {
            unbindService(torqueConnection);
        } catch (Exception ignored) {
        }
    }
}
