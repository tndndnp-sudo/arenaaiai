package com.mobile.tools;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Menu;
import android.view.MenuItem;
import android.widget.EditText;
import android.widget.Toast;

import java.io.File;

/**
 * Редактор заметки: заголовок + текст, сохранение в зашифрованный файл *.exe.
 */
public class EditActivity extends Activity {

    private EditText titleView;
    private EditText bodyView;
    private File file;
    private boolean dirty = false;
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
        if (Session.key == null && !isFinishing()) {
            Session.lockAndClose(this);
        }
    }

    @Override
    protected void onPause() {
        pausedAt = System.currentTimeMillis();
        super.onPause();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        if (Session.key == null) {
            finish();
            return;
        }
        setContentView(R.layout.activity_edit);

        titleView = (EditText) findViewById(R.id.editTitle);
        bodyView = (EditText) findViewById(R.id.editBody);

        String path = getIntent().getStringExtra("path");
        if (path != null) {
            file = new File(path);
            try {
                String plain = Session.decryptText(NoteStore.readFile(file));
                if (plain == null) {
                    finish();
                    return;
                }
                int nl = plain.indexOf('\n');
                titleView.setText(nl >= 0 ? plain.substring(0, nl) : plain);
                bodyView.setText(nl >= 0 ? plain.substring(nl + 1) : "");
            } catch (Exception e) {
                finish();
                return;
            }
            setTitle(R.string.edit_existing);
        } else {
            file = null;
            setTitle(R.string.edit_new);
        }

        TextWatcher tw = new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            public void onTextChanged(CharSequence s, int start, int before, int count) {
            }

            public void afterTextChanged(Editable s) {
                dirty = true;
            }
        };
        titleView.addTextChangedListener(tw);
        bodyView.addTextChangedListener(tw);
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.menu_edit, menu);
        if (file == null) {
            menu.findItem(R.id.action_delete).setVisible(false);
        }
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        int id = item.getItemId();
        if (id == R.id.action_save) {
            save();
            return true;
        }
        if (id == R.id.action_delete) {
            confirmDelete();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    private void save() {
        if (Session.key == null) {
            finish();
            return;
        }
        String t = titleView.getText().toString().replace('\n', ' ').trim();
        String b = bodyView.getText().toString();
        if (t.length() == 0 && b.trim().length() == 0) {
            if (file != null) {
                NoteStore.delete(file);
            }
            dirty = false;
            finish();
            return;
        }
        if (t.length() == 0) {
            String first = b.trim().split("\n", 2)[0].trim();
            if (first.length() > 40) {
                first = first.substring(0, 40);
            }
            t = first.length() > 0 ? first : "Без названия";
        }
        try {
            if (file == null) {
                file = NoteStore.newFile();
            }
            NoteStore.writeFile(file, Session.encryptText(this, NoteStore.pack(t, b)));
            dirty = false;
            Toast.makeText(this, R.string.saved, Toast.LENGTH_SHORT).show();
            finish();
        } catch (Exception e) {
            Toast.makeText(this, R.string.save_error, Toast.LENGTH_LONG).show();
        }
    }

    private void confirmDelete() {
        new AlertDialog.Builder(this)
                .setMessage(getString(R.string.delete_confirm, titleView.getText().toString()))
                .setPositiveButton(R.string.menu_delete, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        if (file != null) {
                            NoteStore.delete(file);
                        }
                        dirty = false;
                        finish();
                    }
                })
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    @Override
    public void onBackPressed() {
        if (dirty) {
            new AlertDialog.Builder(this)
                    .setMessage(R.string.discard_confirm)
                    .setPositiveButton(R.string.discard_save, new DialogInterface.OnClickListener() {
                        public void onClick(DialogInterface dialog, int which) {
                            save();
                        }
                    })
                    .setNegativeButton(R.string.discard_discard, new DialogInterface.OnClickListener() {
                        public void onClick(DialogInterface dialog, int which) {
                            dirty = false;
                            finish();
                        }
                    })
                    .setNeutralButton(R.string.cancel, null)
                    .show();
        } else {
            super.onBackPressed();
        }
    }
}
