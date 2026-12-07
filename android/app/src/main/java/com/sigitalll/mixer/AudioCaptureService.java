
package com.sigitalll.mixer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.IBinder;
import android.util.Base64;

import java.util.concurrent.atomic.AtomicBoolean;

public class AudioCaptureService extends Service {

    public static final String ACTION_PCM =
            "com.sigitalll.mixer.BROWSER_PCM";

    public static final String EXTRA_PCM = "pcm";
    public static final String EXTRA_RESULT_CODE = "resultCode";
    public static final String EXTRA_RESULT_DATA = "resultData";

    private static final String CHANNEL_ID = "audio_capture_channel";
    private static final int NOTIFICATION_ID = 301;

    private MediaProjection projection;
    private AudioRecord audioRecord;
    private Thread captureThread;
    private final AtomicBoolean running = new AtomicBoolean(false);

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {

        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        if ("STOP".equals(intent.getAction())) {
            stopCapture();
            stopSelf();
            return START_NOT_STICKY;
        }

        startForeground(
                NOTIFICATION_ID,
                buildNotification(),
                android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
        );

        int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0);
        Intent resultData = intent.getParcelableExtra(EXTRA_RESULT_DATA);

        if (resultData == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        try {
            MediaProjectionManager manager =
                    (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);

            projection = manager.getMediaProjection(resultCode, resultData);

            if (projection == null) {
                stopSelf();
                return START_NOT_STICKY;
            }

            projection.registerCallback(
                    new MediaProjection.Callback() {
                        @Override
                        public void onStop() {
                            stopCapture();
                            stopSelf();
                        }
                    },
                    new android.os.Handler(getMainLooper())
            );

            startCapture();

        } catch (Exception error) {
            android.util.Log.e("AudioCapture", "Capture gagal", error);
            stopCapture();
            stopSelf();
        }

        return START_NOT_STICKY;
    }

    private void startCapture() throws Exception {

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            throw new IllegalStateException("Audio capture membutuhkan Android 10+");
        }

        AudioPlaybackCaptureConfiguration config =
                new AudioPlaybackCaptureConfiguration.Builder(projection)
                        .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                        .addMatchingUsage(AudioAttributes.USAGE_GAME)
                        .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                        .build();

        int sampleRate = 48000;

        AudioFormat format = new AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(sampleRate)
                .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
                .build();

        int minBuffer = AudioRecord.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_IN_STEREO,
                AudioFormat.ENCODING_PCM_16BIT
        );

        if (minBuffer <= 0) {
            throw new IllegalStateException("Buffer AudioRecord tidak valid");
        }

        int bufferSize = Math.max(minBuffer * 2, 19200);

        audioRecord = new AudioRecord.Builder()
                .setAudioFormat(format)
                .setBufferSizeInBytes(bufferSize)
                .setAudioPlaybackCaptureConfig(config)
                .build();

        if (audioRecord.getState() != AudioRecord.STATE_INITIALIZED) {
            throw new IllegalStateException("AudioRecord gagal diinisialisasi");
        }

        running.set(true);
        audioRecord.startRecording();

        captureThread = new Thread(() -> {
            // 100 ms audio: 4800 sampel per channel, PCM 16-bit stereo.
            byte[] buffer = new byte[4800 * 2 * 2];

            while (running.get()) {
                int count = audioRecord.read(
                        buffer,
                        0,
                        buffer.length,
                        AudioRecord.READ_BLOCKING
                );

                if (count > 0 && running.get()) {
                    byte[] chunk = new byte[count];
                    System.arraycopy(buffer, 0, chunk, 0, count);

                    String encoded = Base64.encodeToString(
                            chunk,
                            Base64.NO_WRAP
                    );

                    Intent broadcast = new Intent(ACTION_PCM);
                    broadcast.setPackage(getPackageName());
                    broadcast.putExtra(EXTRA_PCM, encoded);
                    sendBroadcast(broadcast);
                }
            }
        }, "BrowserAudioCapture");

        captureThread.start();
    }

    private Notification buildNotification() {
        return new Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("Audio Mixer")
                .setContentText("Audio browser sedang dikirim ke Channel 3")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .build();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Browser Audio Capture",
                    NotificationManager.IMPORTANCE_LOW
            );

            NotificationManager manager =
                    getSystemService(NotificationManager.class);

            manager.createNotificationChannel(channel);
        }
    }

    private void stopCapture() {
        running.set(false);

        if (audioRecord != null) {
            try {
                audioRecord.stop();
            } catch (Exception ignored) {}

            audioRecord.release();
            audioRecord = null;
        }

        if (captureThread != null) {
            captureThread.interrupt();
            captureThread = null;
        }

        if (projection != null) {
            projection.stop();
            projection = null;
        }

        stopForeground(STOP_FOREGROUND_REMOVE);
    }

    @Override
    public void onDestroy() {
        stopCapture();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
