package com.attendify.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        AttendifyOtaPlugin.prepareBootBundle(this);
        registerPlugin(AttendifySecurityPlugin.class);
        registerPlugin(AttendifyLocationPlugin.class);
        registerPlugin(AttendifyOtaPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        createAttendifyNotificationChannels();
    }

    private void createAttendifyNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;

        NotificationChannel attendanceChannel = new NotificationChannel(
            "attendify_attendance",
            "Live Attendance & Check-In",
            NotificationManager.IMPORTANCE_HIGH
        );
        attendanceChannel.setDescription("Live PresenceGuard check-in windows and attendance confirmations.");

        NotificationChannel alertsChannel = new NotificationChannel(
            "attendify_alerts",
            "Shortage & Security Alerts",
            NotificationManager.IMPORTANCE_HIGH
        );
        alertsChannel.setDescription("Attendance shortage warnings, device approvals, and account alerts.");

        NotificationChannel noticesChannel = new NotificationChannel(
            "attendify_announcements",
            "Timetable & Announcements",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        noticesChannel.setDescription("Timetable updates, leave workflow updates, and institutional notices.");

        nm.createNotificationChannel(attendanceChannel);
        nm.createNotificationChannel(alertsChannel);
        nm.createNotificationChannel(noticesChannel);
    }
}
