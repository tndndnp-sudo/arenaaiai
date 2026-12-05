package com.pspwlk.mt;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/**
 * Receives Android PackageInstaller.Session commit callbacks for seamless in-app APK updates.
 */
public final class InstallResultReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    context.startActivity(confirm);
                } catch (Throwable ignored) {}
            }
            OtaInstaller.emitStatus("confirm", 100, "Подтвердите установку обновления Android");
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            OtaInstaller.emitStatus("done", 100, "Обновление успешно установлено!");
        } else {
            String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            OtaInstaller.emitStatus("error", 0, "Ошибка установки (" + status + "): " + (msg != null ? msg : "отменено"));
        }
    }
}
