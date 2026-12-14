package com.lafortalezaceramica.mictest;

import android.Manifest;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;

import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends AppCompatActivity {

    private static final int SAMPLE_RATE = 44100;
    private static final int PERMISO_MIC = 100;

    private ProgressBar barraIzq, barraDer;
    private TextView valorIzq, valorDer, estado;
    private Button botonEmpezar, botonGrabar, botonReproducir;

    private final AtomicBoolean escuchando = new AtomicBoolean(false);
    private Thread hiloEscucha;
    private short[] grabacion;
    private int mostrasGrabadas = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        barraIzq = findViewById(R.id.barraIzq);
        barraDer = findViewById(R.id.barraDer);
        valorIzq = findViewById(R.id.valorIzq);
        valorDer = findViewById(R.id.valorDer);
        estado = findViewById(R.id.estado);
        botonEmpezar = findViewById(R.id.botonEmpezar);
        botonGrabar = findViewById(R.id.botonGrabar);
        botonReproducir = findViewById(R.id.botonReproducir);

        botonEmpezar.setOnClickListener(v -> alternarEscucha());
        botonGrabar.setOnClickListener(v -> grabarCuatroSegundos());
        botonReproducir.setOnClickListener(v -> reproducirGrabacion());

        pedirPermiso();
    }

    private void pedirPermiso() {
        if (ActivityCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.RECORD_AUDIO}, PERMISO_MIC);
        }
    }

    private boolean tienePermiso() {
        return ActivityCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
    }

    private void alternarEscucha() {
        if (!tienePermiso()) {
            pedirPermiso();
            return;
        }
        if (escuchando.get()) {
            escuchando.set(false);
            botonEmpezar.setText("Empezar");
            estado.setText("Detenido.");
        } else {
            escuchando.set(true);
            botonEmpezar.setText("Detener");
            estado.setText("Escuchando... habla cerca de cada micrófono.");
            hiloEscucha = new Thread(this::escucharEnVivo);
            hiloEscucha.start();
        }
    }

    private void escucharEnVivo() {
        int minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT);
        if (minBuf <= 0) {
            runOnUiThread(() -> estado.setText("Este equipo no soporta captura estéreo del mic."));
            escuchando.set(false);
            return;
        }
        AudioRecord ar;
        try {
            ar = new AudioRecord(MediaRecorder.AudioSource.MIC, SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT, minBuf * 2);
        } catch (Exception e) {
            runOnUiThread(() -> estado.setText("No se pudo abrir el micrófono: " + e.getMessage()));
            escuchando.set(false);
            return;
        }
        if (ar.getState() != AudioRecord.STATE_INITIALIZED) {
            runOnUiThread(() -> estado.setText("El micrófono no se inicializó."));
            escuchando.set(false);
            ar.release();
            return;
        }
        short[] buf = new short[minBuf];
        ar.startRecording();
        while (escuchando.get()) {
            int leidos = ar.read(buf, 0, buf.length);
            if (leidos <= 0) continue;
            long sumaIzq = 0, sumaDer = 0;
            int pares = 0;
            for (int i = 0; i + 1 < leidos; i += 2) {
                sumaIzq += Math.abs((int) buf[i]);
                sumaDer += Math.abs((int) buf[i + 1]);
                pares++;
            }
            if (pares == 0) continue;
            final int nivelIzq = nivelPorcentaje(sumaIzq / pares);
            final int nivelDer = nivelPorcentaje(sumaDer / pares);
            runOnUiThread(() -> {
                barraIzq.setProgress(nivelIzq);
                barraDer.setProgress(nivelDer);
                valorIzq.setText(String.valueOf(nivelIzq));
                valorDer.setText(String.valueOf(nivelDer));
            });
        }
        ar.stop();
        ar.release();
    }

    private int nivelPorcentaje(long promedioAbs) {
        // 32767 = máximo valor posible de una muestra PCM de 16 bits.
        int nivel = (int) (promedioAbs * 100 / 32767);
        return Math.min(100, Math.max(0, nivel));
    }

    private void grabarCuatroSegundos() {
        if (!tienePermiso()) {
            pedirPermiso();
            return;
        }
        if (escuchando.get()) {
            escuchando.set(false);
            botonEmpezar.setText("Empezar");
        }
        botonGrabar.setEnabled(false);
        botonReproducir.setEnabled(false);
        estado.setText("Grabando 4 segundos...");
        new Thread(this::grabarEnHilo).start();
    }

    private void grabarEnHilo() {
        int minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord ar = new AudioRecord(MediaRecorder.AudioSource.MIC, SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT, minBuf * 4);
        if (ar.getState() != AudioRecord.STATE_INITIALIZED) {
            runOnUiThread(() -> {
                estado.setText("No se pudo grabar.");
                botonGrabar.setEnabled(true);
            });
            return;
        }
        int totalMuestras = SAMPLE_RATE * 2 * 4; // estéreo, 4 segundos
        short[] destino = new short[totalMuestras];
        ar.startRecording();
        int escritos = 0;
        while (escritos < totalMuestras) {
            int leidos = ar.read(destino, escritos, Math.min(minBuf, totalMuestras - escritos));
            if (leidos <= 0) break;
            escritos += leidos;
        }
        ar.stop();
        ar.release();
        grabacion = destino;
        mostrasGrabadas = escritos;
        runOnUiThread(() -> {
            estado.setText("Grabación lista. Toca Reproducir.");
            botonGrabar.setEnabled(true);
            botonReproducir.setEnabled(true);
        });
    }

    private void reproducirGrabacion() {
        if (grabacion == null || mostrasGrabadas <= 0) return;
        new Thread(() -> {
            int minBuf = AudioTrack.getMinBufferSize(SAMPLE_RATE,
                    AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT);
            AudioTrack at = new AudioTrack(AudioManager.STREAM_MUSIC, SAMPLE_RATE,
                    AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(minBuf, mostrasGrabadas * 2), AudioTrack.MODE_STATIC);
            at.write(grabacion, 0, mostrasGrabadas);
            at.play();
        }).start();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == PERMISO_MIC) {
            if (grantResults.length == 0 || grantResults[0] != PackageManager.PERMISSION_GRANTED) {
                Toast.makeText(this, "Sin permiso de micrófono no se puede probar.", Toast.LENGTH_LONG).show();
            }
        }
    }

    @Override
    protected void onDestroy() {
        escuchando.set(false);
        super.onDestroy();
    }
}
