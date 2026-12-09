package com.mobile.tools;

import android.app.Activity;
import android.content.Intent;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;

import java.util.Locale;

/**
 * Маскировка «Компас» (настоящий магнитный датчик).
 * Скрытое открытие хранилища: долгое нажатие на диск.
 */
public class CompassActivity extends Activity implements SensorEventListener {

    private CompassView view;
    private TextView degView;
    private SensorManager manager;
    private Sensor sensor;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_compass);

        view = (CompassView) findViewById(R.id.compassFace);
        degView = (TextView) findViewById(R.id.compassDeg);
        view.setOnLongClickListener(new View.OnLongClickListener() {
            public boolean onLongClick(View v) {
                startActivity(new Intent(CompassActivity.this, PinActivity.class));
                return true;
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        manager = (SensorManager) getSystemService(SENSOR_SERVICE);
        if (manager != null) {
            sensor = manager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
            if (sensor != null) {
                manager.registerListener(this, sensor, SensorManager.SENSOR_DELAY_UI);
            }
        }
    }

    @Override
    protected void onPause() {
        if (manager != null) {
            manager.unregisterListener(this);
        }
        super.onPause();
    }

    public void onSensorChanged(SensorEvent event) {
        float[] rot = new float[9];
        float[] orient = new float[3];
        SensorManager.getRotationMatrixFromVector(rot, event.values);
        SensorManager.getOrientation(rot, orient);
        float deg = (float) Math.toDegrees(orient[0]);
        if (deg < 0) {
            deg += 360f;
        }
        view.setAzimuth(deg);
        degView.setText(String.format(Locale.US, "%.0f°", deg));
    }

    public void onAccuracyChanged(Sensor sensor, int accuracy) {
    }
}
