package com.mobile.tools;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.animation.Animation;
import android.view.animation.TranslateAnimation;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.GridView;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Экран ввода PIN-кода (открывается скрытым жестом из маскировок).
 */
public class PinActivity extends Activity {

    private static final String[] KEYS = {
            "1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "←"
    };

    private final StringBuilder buf = new StringBuilder();
    private TextView dots;
    private Button okBtn;
    private int fails = 0;
    private long cooldownUntil = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        setContentView(R.layout.activity_pin);

        dots = (TextView) findViewById(R.id.pinDots);
        okBtn = (Button) findViewById(R.id.pinOk);

        GridView keypad = (GridView) findViewById(R.id.keypad);
        keypad.setAdapter(new ArrayAdapter<String>(this, R.layout.cell_key, R.id.keyLabel, KEYS));
        keypad.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            public void onItemClick(AdapterView<?> parent, View view, int position, long id) {
                String k = KEYS[position];
                if (k.equals("C")) {
                    buf.setLength(0);
                } else if (k.equals("←")) {
                    if (buf.length() > 0) {
                        buf.deleteCharAt(buf.length() - 1);
                    }
                } else if (buf.length() < 12) {
                    buf.append(k);
                }
                render();
            }
        });

        okBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                attempt();
            }
        });

        render();
    }

    private void render() {
        StringBuilder sb = new StringBuilder();
        int n = buf.length();
        for (int i = 0; i < 12; i++) {
            sb.append(i < n ? "●" : "○");
        }
        dots.setText(sb);
    }

    private void attempt() {
        if (System.currentTimeMillis() < cooldownUntil) {
            return;
        }
        String pin = buf.toString();
        if (pin.length() < 4) {
            shake();
            return;
        }
        final String thePin = pin;
        Session.unlock(this, thePin, true, new Session.Callback() {
            public void onSuccess() {
                startActivity(new Intent(PinActivity.this, VaultActivity.class));
                finish();
            }

            public void onFail() {
                fails++;
                buf.setLength(0);
                render();
                shake();
                if (fails >= 5) {
                    fails = 0;
                    startCooldown(15000);
                }
            }
        });
    }

    private void startCooldown(long ms) {
        cooldownUntil = System.currentTimeMillis() + ms;
        okBtn.setEnabled(false);
        new android.os.CountDownTimer(ms, 500) {
            public void onTick(long remaining) {
                int sec = (int) (remaining / 1000) + 1;
                okBtn.setText(getString(R.string.pin_cooldown, sec));
            }

            public void onFinish() {
                okBtn.setEnabled(true);
                okBtn.setText(R.string.ok);
            }
        }.start();
    }

    private void shake() {
        Toast.makeText(this, R.string.pin_wrong, Toast.LENGTH_SHORT).show();
        Animation a = new TranslateAnimation(-14, 14, -10, 10);
        a.setDuration(60);
        a.setRepeatMode(Animation.REVERSE);
        a.setRepeatCount(5);
        dots.startAnimation(a);
    }
}
