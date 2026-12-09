package com.mobile.tools;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Настройки хранилища: смена PIN, выбор маскировки, доступ к папке, блокировка.
 */
public class SettingsActivity extends Activity {

    private static final int REQ_STORAGE = 101;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        if (Session.key == null) {
            finish();
            return;
        }
        setContentView(R.layout.activity_settings);

        findViewById(R.id.rowPin).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                showChangePinDialog();
            }
        });
        findViewById(R.id.rowDisguise).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                showDisguiseDialog();
            }
        });
        findViewById(R.id.rowLock).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                Session.lockAndClose(SettingsActivity.this);
            }
        });
        findViewById(R.id.storageBtn).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                openStorageSettings();
            }
        });
    }

    private long pausedAt = 0;

    private static final long AUTOLOCK_MS = 120000;

    @Override
    protected void onResume() {
        super.onResume();
        if (pausedAt > 0 && System.currentTimeMillis() - pausedAt > AUTOLOCK_MS) {
            Session.lockAndClose(this);
            return;
        }
        pausedAt = 0;
        if (Session.key == null) {
            if (!isFinishing()) {
                finish();
            }
            return;
        }
        updateStatus();
    }

    @Override
    protected void onPause() {
        pausedAt = System.currentTimeMillis();
        super.onPause();
    }

    private void updateStatus() {
        boolean ok = Session.storageWritable();

        TextView st = (TextView) findViewById(R.id.storageStatus);
        st.setText(ok ? R.string.storage_ok : R.string.storage_no);
        st.setTextColor(ok ? 0xFF2E7D32 : 0xFFC62828);

        findViewById(R.id.storageBtn).setVisibility(ok ? View.GONE : View.VISIBLE);
        findViewById(R.id.defaultPinHint)
                .setVisibility(Session.isDefaultPin(this) ? View.VISIBLE : View.GONE);

        String cur = Session.currentDisguise(this);
        String name = "";
        for (int i = 0; i < Session.DISGUISES.length; i++) {
            if (Session.DISGUISES[i][0].equals(cur)) {
                name = Session.DISGUISES[i][1];
            }
        }
        ((TextView) findViewById(R.id.disguiseValue)).setText(name);
    }

    private void openStorageSettings() {
        if (Session.storageWritable()) {
            updateStatus();
            return;
        }
        if (Build.VERSION.SDK_INT >= 23 && !Session.haveWritePermission(this)) {
            if (Build.VERSION.SDK_INT >= 23) {
                requestPermissions(new String[]{
                        Manifest.permission.WRITE_EXTERNAL_STORAGE,
                        Manifest.permission.READ_EXTERNAL_STORAGE
                }, REQ_STORAGE);
            }
            return;
        }
        Session.openStorageSettings(this);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_STORAGE) {
            updateStatus();
        }
    }

    // ---- Смена PIN ----

    private void showChangePinDialog() {
        LinearLayout ll = new LinearLayout(this);
        ll.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        ll.setPadding(pad, pad / 2, pad, 0);

        final EditText oldE = makePinField(R.string.old_pin);
        final EditText newE = makePinField(R.string.new_pin);
        final EditText repE = makePinField(R.string.repeat_pin);
        ll.addView(oldE);
        ll.addView(newE);
        ll.addView(repE);

        final AlertDialog dlg = new AlertDialog.Builder(this)
                .setTitle(R.string.row_pin)
                .setView(ll)
                .setPositiveButton(R.string.ok, null)
                .setNegativeButton(R.string.cancel, null)
                .create();
        dlg.setOnShowListener(new android.content.DialogInterface.OnShowListener() {
            public void onShow(android.content.DialogInterface d) {
                dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(new View.OnClickListener() {
                    public void onClick(View v) {
                        String oldPin = oldE.getText().toString().trim();
                        String newPin = newE.getText().toString().trim();
                        String repPin = repE.getText().toString().trim();
                        if (oldPin.length() < 4 || newPin.length() < 4) {
                            Toast.makeText(SettingsActivity.this, R.string.pin_wrong, Toast.LENGTH_SHORT).show();
                            return;
                        }
                        if (!newPin.equals(repPin)) {
                            Toast.makeText(SettingsActivity.this, R.string.pin_mismatch, Toast.LENGTH_SHORT).show();
                            return;
                        }
                        Session.changePin(SettingsActivity.this, oldPin, newPin, new Session.Callback() {
                            public void onSuccess() {
                                Toast.makeText(SettingsActivity.this, R.string.pin_changed, Toast.LENGTH_SHORT).show();
                                dlg.dismiss();
                                updateStatus();
                            }

                            public void onFail() {
                                Toast.makeText(SettingsActivity.this, R.string.pin_incorrect_old, Toast.LENGTH_SHORT).show();
                            }
                        });
                    }
                });
            }
        });
        dlg.show();
    }

    private EditText makePinField(int hintRes) {
        EditText e = new EditText(this);
        e.setHint(hintRes);
        e.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        int h = (int) (8 * getResources().getDisplayMetrics().density);
        lp.topMargin = h;
        e.setLayoutParams(lp);
        return e;
    }

    // ---- Маскировка ----

    private void showDisguiseDialog() {
        final String[] names = new String[Session.DISGUISES.length];
        String cur = Session.currentDisguise(this);
        int checked = 0;
        for (int i = 0; i < Session.DISGUISES.length; i++) {
            names[i] = Session.DISGUISES[i][1];
            if (Session.DISGUISES[i][0].equals(cur)) {
                checked = i;
            }
        }
        final int checkedIdx = checked;
        new AlertDialog.Builder(this)
                .setTitle(R.string.disguise_dialog_title)
                .setSingleChoiceItems(names, checked, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        if (which != checkedIdx) {
                            dialog.dismiss();
                            Session.applyDisguise(SettingsActivity.this, Session.DISGUISES[which][0]);
                        }
                    }
                })
                .setNegativeButton(R.string.cancel, null)
                .show();
    }
}
