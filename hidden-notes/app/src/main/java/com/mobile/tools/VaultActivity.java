package com.mobile.tools;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AdapterView;
import android.widget.BaseAdapter;
import android.widget.ImageButton;
import android.widget.ListView;
import android.widget.PopupMenu;
import android.widget.ProgressBar;
import android.widget.SearchView;
import android.widget.TextView;
import android.widget.Toast;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Хранилище заметок: список из /storage/emulated/0/Uploaded/*.exe.
 * Открывается только после ввода PIN; автоблокировка через 2 минуты в фоне.
 */
public class VaultActivity extends Activity {

    private static final int REQ_STORAGE = 100;
    private static final long AUTOLOCK_MS = 120000;

    private ListView list;
    private TextView empty;
    private ProgressBar progress;
    private View permPanel;
    private ImageButton fab;

    private final List<NoteStore.Note> all = new ArrayList<NoteStore.Note>();
    private final List<NoteStore.Note> shown = new ArrayList<NoteStore.Note>();
    private NoteAdapter adapter;

    private String query = "";
    private boolean storageOk = false;
    private boolean askedStorage = false;
    private boolean loading = false;
    private boolean loadedOnce = false;
    private long pausedAt = 0;

    private final SimpleDateFormat dateFmt = new SimpleDateFormat("dd.MM.yyyy HH:mm", Locale.getDefault());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        if (Session.key == null) {
            finish();
            return;
        }
        setContentView(R.layout.activity_vault);

        list = (ListView) findViewById(R.id.list);
        empty = (TextView) findViewById(R.id.empty);
        progress = (ProgressBar) findViewById(R.id.progress);
        permPanel = findViewById(R.id.permPanel);
        fab = (ImageButton) findViewById(R.id.fab);

        adapter = new NoteAdapter();
        list.setAdapter(adapter);

        list.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            public void onItemClick(AdapterView<?> parent, View view, int position, long id) {
                openNote(shown.get(position));
            }
        });
        list.setOnItemLongClickListener(new AdapterView.OnItemLongClickListener() {
            public boolean onItemLongClick(AdapterView<?> parent, View view, int position, long id) {
                showItemMenu(view, shown.get(position));
                return true;
            }
        });
        fab.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startActivity(new Intent(VaultActivity.this, EditActivity.class));
            }
        });
        findViewById(R.id.permBtn).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                requestStorage();
            }
        });

        ensureStorage();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pausedAt > 0 && System.currentTimeMillis() - pausedAt > AUTOLOCK_MS) {
            Session.lockAndClose(this);
            return;
        }
        pausedAt = 0;
        if (Session.key == null) {
            finish();
            return;
        }
        if (storageOk) {
            if (loadedOnce) {
                loadNotes();
            }
        } else if (permPanel.getVisibility() == View.VISIBLE) {
            ensureStorage();
        }
    }

    @Override
    protected void onPause() {
        pausedAt = System.currentTimeMillis();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (isFinishing()) {
            Session.lock();
        }
        super.onDestroy();
    }

    // ---- Хранилище / разрешения ----

    private void ensureStorage() {
        if (Session.storageWritable()) {
            onStorageOk();
            return;
        }
        if (Build.VERSION.SDK_INT >= 23 && !Session.haveWritePermission(this)) {
            if (!askedStorage) {
                askedStorage = true;
                doRequestPermissions();
                return;
            }
            showPermPanel();
            return;
        }
        if (Build.VERSION.SDK_INT >= 30 && !Session.isAllFilesAccess()) {
            showPermPanel();
            return;
        }
        showPermPanel();
    }

    private void requestStorage() {
        if (Session.storageWritable()) {
            onStorageOk();
            return;
        }
        if (Build.VERSION.SDK_INT >= 23 && !Session.haveWritePermission(this)) {
            doRequestPermissions();
            return;
        }
        Session.openStorageSettings(this);
    }

    private void doRequestPermissions() {
        if (Build.VERSION.SDK_INT >= 23) {
            requestPermissions(new String[]{
                    Manifest.permission.WRITE_EXTERNAL_STORAGE,
                    Manifest.permission.READ_EXTERNAL_STORAGE
            }, REQ_STORAGE);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_STORAGE) {
            ensureStorage();
        }
    }

    private void showPermPanel() {
        storageOk = false;
        permPanel.setVisibility(View.VISIBLE);
        fab.setVisibility(View.GONE);
        progress.setVisibility(View.GONE);
        updateEmpty();
    }

    private void onStorageOk() {
        storageOk = true;
        permPanel.setVisibility(View.GONE);
        fab.setVisibility(View.VISIBLE);
        loadNotes();
    }

    // ---- Заметки ----

    private void loadNotes() {
        if (Session.key == null) {
            finish();
            return;
        }
        loading = true;
        progress.setVisibility(View.VISIBLE);
        updateEmpty();
        new Thread(new Runnable() {
            public void run() {
                final List<NoteStore.Note> res = NoteStore.loadAll();
                runOnUiThread(new Runnable() {
                    public void run() {
                        loading = false;
                        loadedOnce = true;
                        progress.setVisibility(View.GONE);
                        if (Session.key == null) {
                            finish();
                            return;
                        }
                        all.clear();
                        all.addAll(res);
                        applyFilter();
                    }
                });
            }
        }).start();
    }

    private void applyFilter() {
        shown.clear();
        String q = query.toLowerCase(Locale.getDefault());
        for (int i = 0; i < all.size(); i++) {
            NoteStore.Note n = all.get(i);
            if (q.length() == 0
                    || n.title.toLowerCase(Locale.getDefault()).indexOf(q) >= 0
                    || n.body.toLowerCase(Locale.getDefault()).indexOf(q) >= 0) {
                shown.add(n);
            }
        }
        adapter.notifyDataSetChanged();
        updateEmpty();
    }

    private void updateEmpty() {
        boolean showEmpty = shown.isEmpty() && !loading && storageOk;
        empty.setVisibility(showEmpty ? View.VISIBLE : View.GONE);
        empty.setText(query.length() == 0 ? R.string.empty_list : R.string.no_results);
    }

    private void openNote(NoteStore.Note note) {
        Intent i = new Intent(this, EditActivity.class);
        i.putExtra("path", note.file.getAbsolutePath());
        startActivity(i);
    }

    private void shareNote(NoteStore.Note note) {
        Intent i = new Intent(Intent.ACTION_SEND);
        i.setType("text/plain");
        i.putExtra(Intent.EXTRA_SUBJECT, note.title);
        i.putExtra(Intent.EXTRA_TEXT, note.title + "\n" + note.body);
        startActivity(Intent.createChooser(i, getString(R.string.menu_share)));
    }

    private void confirmDelete(final NoteStore.Note note) {
        new AlertDialog.Builder(this)
                .setMessage(getString(R.string.delete_confirm, note.title))
                .setPositiveButton(R.string.menu_delete, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        NoteStore.delete(note.file);
                        Toast.makeText(VaultActivity.this, R.string.deleted, Toast.LENGTH_SHORT).show();
                        loadNotes();
                    }
                })
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void showItemMenu(View anchor, final NoteStore.Note note) {
        PopupMenu pm = new PopupMenu(this, anchor);
        pm.getMenu().add(0, 1, 0, getString(R.string.menu_edit));
        pm.getMenu().add(0, 2, 0, getString(R.string.menu_share));
        pm.getMenu().add(0, 3, 0, getString(R.string.menu_delete));
        pm.setOnMenuItemClickListener(new PopupMenu.OnMenuItemClickListener() {
            public boolean onMenuItemClick(MenuItem item) {
                int id = item.getItemId();
                if (id == 1) {
                    openNote(note);
                    return true;
                }
                if (id == 2) {
                    shareNote(note);
                    return true;
                }
                if (id == 3) {
                    confirmDelete(note);
                    return true;
                }
                return false;
            }
        });
        pm.show();
    }

    // ---- Меню ----

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.menu_vault, menu);
        MenuItem searchItem = menu.findItem(R.id.action_search);
        SearchView sv = (SearchView) searchItem.getActionView();
        if (sv != null) {
            sv.setQueryHint(getString(R.string.action_search));
            sv.setOnQueryTextListener(new SearchView.OnQueryTextListener() {
                public boolean onQueryTextSubmit(String text) {
                    return true;
                }

                public boolean onQueryTextChange(String text) {
                    query = text == null ? "" : text.trim().toLowerCase(Locale.getDefault());
                    applyFilter();
                    return true;
                }
            });
        }
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        int id = item.getItemId();
        if (id == R.id.action_settings) {
            startActivity(new Intent(this, SettingsActivity.class));
            return true;
        }
        if (id == R.id.action_lock) {
            Session.lockAndClose(this);
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    // ---- Адаптер списка ----

    private class NoteAdapter extends BaseAdapter {

        public int getCount() {
            return shown.size();
        }

        public Object getItem(int position) {
            return shown.get(position);
        }

        public long getItemId(int position) {
            return position;
        }

        public View getView(int position, View convertView, ViewGroup parent) {
            View row = convertView;
            Holder h;
            if (row == null) {
                row = getLayoutInflater().inflate(R.layout.row_note, parent, false);
                h = new Holder();
                h.title = (TextView) row.findViewById(R.id.noteTitle);
                h.date = (TextView) row.findViewById(R.id.noteDate);
                h.preview = (TextView) row.findViewById(R.id.notePreview);
                row.setTag(h);
            } else {
                h = (Holder) row.getTag();
            }
            NoteStore.Note n = shown.get(position);
            h.title.setText(n.title);
            h.date.setText(dateFmt.format(new Date(n.modified)));
            String p = n.body.replace('\n', ' ').trim();
            if (p.length() > 100) {
                p = p.substring(0, 100) + "…";
            }
            h.preview.setText(p);
            h.preview.setVisibility(p.length() == 0 ? View.GONE : View.VISIBLE);
            return row;
        }
    }

    private static class Holder {
        TextView title;
        TextView date;
        TextView preview;
    }
}
