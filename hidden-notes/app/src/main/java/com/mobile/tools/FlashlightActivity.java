package com.mobile.tools;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;

/**
 * Маскировка «Фонарик» (яркая подсветка экрана, без разрешений).
 * Скрытое открытие хранилища: долгое нажатие на кнопку.
 */
public class FlashlightActivity extends Activity {

    private boolean on = false;
    private View root;
    private Button toggle;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_flashlight);

        root = findViewById(R.id.flashRoot);
        toggle = (Button) findViewById(R.id.flashToggle);
        toggle.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                on = !on;
                apply();
            }
        });
        toggle.setOnLongClickListener(new View.OnLongClickListener() {
            public boolean onLongClick(View v) {
                startActivity(new Intent(FlashlightActivity.this, PinActivity.class));
                return true;
            }
        });
    }

    private void apply() {
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        if (on) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            lp.screenBrightness = 1f;
            root.setBackgroundColor(0xFFFFFFFF);
            toggle.setText(R.string.flash_on);
            toggle.setTextColor(0xFF212121);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            lp.screenBrightness = -1f;
            root.setBackgroundColor(0xFF000000);
            toggle.setText(R.string.flash_off);
            toggle.setTextColor(0xFFB0BEC5);
        }
        getWindow().setAttributes(lp);
    }

    @Override
    public void onBackPressed() {
        if (on) {
            on = false;
            apply();
        }
        super.onBackPressed();
    }
}
