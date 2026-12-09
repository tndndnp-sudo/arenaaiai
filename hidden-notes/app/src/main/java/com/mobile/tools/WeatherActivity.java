package com.mobile.tools;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * Маскировка «Погода» (офлайн-карточка, без разрешений и сети).
 * Скрытое открытие хранилища: долгое нажатие на температуру.
 */
public class WeatherActivity extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_weather);

        TextView temp = (TextView) findViewById(R.id.weatherTemp);
        temp.setOnLongClickListener(new View.OnLongClickListener() {
            public boolean onLongClick(View v) {
                startActivity(new Intent(WeatherActivity.this, PinActivity.class));
                return true;
            }
        });

        // Названия ближайших дней недели — от текущей даты
        SimpleDateFormat df = new SimpleDateFormat("EEE", Locale.getDefault());
        Calendar c = Calendar.getInstance();
        int[] nameIds = {R.id.d1n, R.id.d2n, R.id.d3n, R.id.d4n};
        for (int i = 0; i < nameIds.length; i++) {
            TextView t = (TextView) findViewById(nameIds[i]);
            t.setText(df.format(c.getTime()));
            c.add(Calendar.DAY_OF_MONTH, 1);
        }

        TextView updated = (TextView) findViewById(R.id.weatherUpdated);
        String time = new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date());
        updated.setText(getString(R.string.weather_updated) + " " + time);
    }
}
