package com.mobile.tools;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.view.View;
import android.widget.TextView;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Маскировка «Часы». Скрытое открытие хранилища:
 * долгое нажатие на циферблат.
 */
public class ClockActivity extends Activity {

    private TextView dateView;
    private final Handler handler = new Handler();
    private final Runnable tick = new Runnable() {
        public void run() {
            updateDate();
            handler.postDelayed(this, 30000);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_clock);

        dateView = (TextView) findViewById(R.id.clockDate);
        View face = findViewById(R.id.clockFace);
        face.setOnLongClickListener(new View.OnLongClickListener() {
            public boolean onLongClick(View v) {
                startActivity(new Intent(ClockActivity.this, PinActivity.class));
                return true;
            }
        });
    }

    private void updateDate() {
        String pattern = "d MMMM yyyy, EEEE";
        dateView.setText(new SimpleDateFormat(pattern, Locale.getDefault()).format(new Date()));
    }

    @Override
    protected void onResume() {
        super.onResume();
        updateDate();
        handler.postDelayed(tick, 30000);
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(tick);
        super.onPause();
    }
}
